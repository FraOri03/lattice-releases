//! The way from Lattice's page to the ComfyUI of this PC (47.10).
//!
//! ComfyUI answers a page of another address only when it was started with a flag
//! that names that page, and then it stops checking who else asks. This door asks
//! in its own name, so whichever ComfyUI is behind it needs no flag, and it opens
//! for Lattice's page and for ComfyUI's own inside it: to any other site it is shut.
//!
//! One question for each connection: an answer ends where its connection does.

use std::io::{self, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::Arc;
use std::time::Duration;

/// Always the same when it is free: ComfyUI's page keeps its open tabs by address.
const PORTS: std::ops::Range<u16> = 47188..47198;
const HEAD: usize = 64 * 1024;
const PATIENCE: Duration = Duration::from_secs(10);
const LOCAL: Duration = Duration::from_millis(400);

/// What the door asks of who opened it.
pub trait Behind: Send + Sync + 'static {
    /// Where ComfyUI listens now.
    fn port(&self) -> Option<u16>;
    /// Nobody was there after all.
    fn gone(&self, port: u16);
    /// It was asked for something, or a page began to follow what it does.
    fn used(&self, following: bool);
    /// A page stopped following it.
    fn left(&self);
}

/// Open it, and say at which port.
pub fn open(behind: Arc<dyn Behind>) -> io::Result<u16> {
    let taken = |port| TcpListener::bind(("127.0.0.1", port));
    let listener = PORTS.map(taken).find_map(Result::ok).map_or_else(|| taken(0), Ok)?;
    let port = listener.local_addr()?.port();
    std::thread::spawn(move || {
        for page in listener.incoming().flatten() {
            let behind = behind.clone();
            std::thread::spawn(move || {
                let _ = pass(page, port, &*behind);
            });
        }
    });
    Ok(port)
}

pub fn knock(port: u16) -> io::Result<TcpStream> {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), LOCAL)
}

pub struct Head {
    pub first: String,
    headers: Vec<(String, String)>,
    /// What came along with it, already part of the body.
    pub rest: Vec<u8>,
}

impl Head {
    pub fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(key, _)| key.eq_ignore_ascii_case(name)).map(|(_, value)| value.as_str())
    }

    fn without(&self, dropped: impl Fn(&str) -> bool) -> String {
        let kept = self.headers.iter().filter(|(name, _)| !dropped(&name.to_ascii_lowercase()));
        kept.fold(format!("{}\r\n", self.first), |text, (name, value)| text + name + ": " + value + "\r\n")
    }

    /// Turned into a conversation, which has no end of its own.
    fn is_socket(&self) -> bool {
        self.get("upgrade").is_some_and(|to| to.eq_ignore_ascii_case("websocket"))
    }
}

pub fn head(from: &mut TcpStream) -> io::Result<Head> {
    let (mut bytes, mut piece) = (Vec::new(), [0u8; 8192]);
    let end = loop {
        if let Some(end) = bytes.windows(4).position(|end| end == b"\r\n\r\n") {
            break end;
        }
        let read = from.read(&mut piece)?;
        if read == 0 || bytes.len() > HEAD {
            return Err(io::ErrorKind::InvalidData.into());
        }
        bytes.extend_from_slice(&piece[..read]);
    };
    let rest = bytes.split_off(end + 4);
    let text = String::from_utf8_lossy(&bytes);
    let mut lines = text.split("\r\n").filter(|line| !line.is_empty());
    let first = lines.next().ok_or(io::ErrorKind::InvalidData)?.to_owned();
    let headers = lines.filter_map(|line| line.split_once(':')).map(|(name, value)| (name.trim().to_owned(), value.trim().to_owned())).collect();
    Ok(Head { first, headers, rest })
}

/// Lattice's page, ComfyUI's own page inside it, or a picture Lattice shows.
fn may_ask(asked: &Head, door: u16) -> bool {
    let own = format!("127.0.0.1:{door}");
    // a name of somebody else's that leads to this PC is not this door's
    if asked.get("host") != Some(own.as_str()) {
        return false;
    }
    if let Some(origin) = asked.get("origin") {
        return origin == crate::os::ORIGIN || origin.strip_prefix("http://") == Some(own.as_str());
    }
    let reads = asked.first.starts_with("GET ") || asked.first.starts_with("HEAD ");
    let from_lattice = asked.get("referer").is_some_and(|page| page.strip_prefix(crate::os::ORIGIN).is_some_and(|rest| rest.starts_with('/')));
    let near = asked.get("sec-fetch-site").is_none_or(|from| matches!(from, "same-origin" | "none"));
    // a frame says nothing of who holds it: `frame-ancestors`, below, is what keeps others out
    let page = asked.get("sec-fetch-mode") == Some("navigate");
    reads && (near || from_lattice || page)
}

/// What lets Lattice's page read an answer, and no other site show it.
fn opened() -> String {
    let lattice = crate::os::ORIGIN;
    format!("Access-Control-Allow-Origin: {lattice}\r\nVary: Origin\r\nContent-Security-Policy: frame-ancestors {lattice}\r\n")
}

fn pass(mut page: TcpStream, door: u16, behind: &dyn Behind) -> io::Result<()> {
    page.set_read_timeout(Some(PATIENCE))?;
    let asked = head(&mut page)?;
    if !may_ask(&asked, door) {
        return page.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    if asked.first.starts_with("OPTIONS ") {
        let headers = asked.get("access-control-request-headers").unwrap_or("content-type");
        return write!(
            page,
            "HTTP/1.1 204 No Content\r\n{}Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE\r\nAccess-Control-Allow-Headers: {headers}\r\nAccess-Control-Allow-Private-Network: true\r\nConnection: close\r\n\r\n",
            opened()
        );
    }
    // no answer at all is what a page takes for "not running"
    let Some(port) = behind.port() else { return Ok(()) };
    let mut comfy = knock(port).inspect_err(|_| behind.gone(port))?;
    let _ = (page.set_nodelay(true), comfy.set_nodelay(true));
    let follows = asked.is_socket();
    let works = follows || !asked.first.starts_with("GET ");
    if works {
        behind.used(follows);
    }
    let done = carry(&mut page, &mut comfy, &asked, port, follows);
    let _ = (page.shutdown(Shutdown::Both), comfy.shutdown(Shutdown::Both));
    if follows {
        behind.left();
    }
    done
}

fn carry(page: &mut TcpStream, comfy: &mut TcpStream, asked: &Head, port: u16, follows: bool) -> io::Result<()> {
    let ends = |name: &str| !follows && matches!(name, "connection" | "keep-alive");
    let mut question = asked.without(|name| ends(name) || matches!(name, "host" | "origin" | "referer") || name.starts_with("sec-fetch-"));
    question += &format!("Host: 127.0.0.1:{port}\r\n{}\r\n", if follows { "" } else { "Connection: close\r\n" });
    comfy.write_all(question.as_bytes())?;
    comfy.write_all(&asked.rest)?;

    // what the page still has to say, until it leaves
    let (mut from, mut to) = (page.try_clone()?, comfy.try_clone()?);
    from.set_read_timeout(None)?;
    std::thread::spawn(move || {
        let _ = io::copy(&mut from, &mut to);
        let _ = to.shutdown(Shutdown::Both);
    });

    let said = head(comfy)?;
    let mut answer = said.without(|name| ends(name) || name.starts_with("access-control-"));
    answer += &format!("{}{}\r\n", opened(), if follows { "" } else { "Connection: close\r\n" });
    page.write_all(answer.as_bytes())?;
    page.write_all(&said.rest)?;
    io::copy(comfy, page)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::os::ORIGIN;
    use std::sync::Mutex;

    fn asks(first: &str, headers: &[(&str, &str)]) -> Head {
        let headers = headers.iter().map(|(name, value)| (name.to_string(), value.to_string())).collect();
        Head { first: first.into(), headers, rest: Vec::new() }
    }

    #[test]
    fn it_opens_for_lattice_and_for_comfyui_inside_it() {
        let host = ("Host", "127.0.0.1:47188");
        let may = |first: &str, more: &[(&str, &str)]| may_ask(&asks(first, &[&[host], more].concat()), 47188);
        assert!(may("POST /prompt HTTP/1.1", &[("Origin", ORIGIN)]));
        assert!(may("GET /ws HTTP/1.1", &[("Origin", "http://127.0.0.1:47188")]));
        assert!(may("GET / HTTP/1.1", &[("Sec-Fetch-Site", "cross-site"), ("Sec-Fetch-Mode", "navigate")]));
        assert!(may("GET /view HTTP/1.1", &[("Sec-Fetch-Site", "cross-site"), ("Referer", &format!("{ORIGIN}/"))]));
        assert!(may("GET /a.js HTTP/1.1", &[("Sec-Fetch-Site", "same-origin")]));

        assert!(!may("POST /prompt HTTP/1.1", &[("Origin", "https://evil.example")]));
        assert!(!may("POST /prompt HTTP/1.1", &[("Origin", "null")]));
        assert!(!may("POST /prompt HTTP/1.1", &[]), "a form that says nothing of itself");
        assert!(!may("GET /view HTTP/1.1", &[("Sec-Fetch-Site", "cross-site"), ("Referer", &format!("{ORIGIN}.evil.example/"))]));
        assert!(!may("GET /ws HTTP/1.1", &[("Origin", "http://127.0.0.1:8188")]));
        // another name for this PC
        assert!(!may_ask(&asks("GET / HTTP/1.1", &[("Host", "evil.example:47188")]), 47188));
    }

    struct Room {
        port: Mutex<Option<u16>>,
        used: Mutex<Vec<bool>>,
    }
    impl Behind for Room {
        fn port(&self) -> Option<u16> {
            *self.port.lock().unwrap()
        }
        fn gone(&self, _: u16) {
            *self.port.lock().unwrap() = None;
        }
        fn used(&self, following: bool) {
            self.used.lock().unwrap().push(following);
        }
        fn left(&self) {}
    }

    fn ask(door: u16, text: &str) -> String {
        let mut page = knock(door).unwrap();
        page.write_all(text.replace("HOST", &format!("Host: 127.0.0.1:{door}")).as_bytes()).unwrap();
        let mut said = Vec::new();
        let _ = page.read_to_end(&mut said);
        String::from_utf8_lossy(&said).into_owned()
    }

    #[test]
    fn it_asks_in_its_own_name_and_lets_lattice_read_the_answer() {
        // a ComfyUI that repeats what it was asked, and lets another page in
        let comfy = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = comfy.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut one in comfy.incoming().flatten() {
                let asked = head(&mut one).unwrap();
                let mut body = asked.rest.clone();
                let length = asked.get("content-length").map_or(0, |length| length.parse().unwrap());
                while body.len() < length {
                    let mut piece = [0; 64];
                    let read = one.read(&mut piece).unwrap();
                    body.extend_from_slice(&piece[..read]);
                }
                let text = asked.without(|_| false) + &String::from_utf8(body).unwrap();
                write!(one, "HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: https://lattice-apps.com\r\nContent-Length: {}\r\n\r\n{text}", text.len()).unwrap();
            }
        });
        let room = Arc::new(Room { port: Mutex::new(Some(port)), used: Mutex::default() });
        let door = open(room.clone()).unwrap();

        let said = ask(door, &format!("POST /prompt HTTP/1.1\r\nHOST\r\nOrigin: {ORIGIN}\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 5\r\n\r\nhello"));
        let (head, body) = said.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("HTTP/1.1 200 OK") && head.contains(&format!("Access-Control-Allow-Origin: {ORIGIN}")));
        assert!(!head.contains("lattice-apps.com") && head.contains(&format!("frame-ancestors {ORIGIN}")));
        assert!(body.starts_with("POST /prompt") && body.ends_with("hello") && body.contains(&format!("Host: 127.0.0.1:{port}")));
        assert!(!body.contains("Origin") && !body.contains("Sec-Fetch"));

        assert!(ask(door, "GET / HTTP/1.1\r\nHOST\r\n\r\n").contains("200 OK"));
        assert_eq!(*room.used.lock().unwrap(), [false], "looking is not working");
        assert!(ask(door, "POST / HTTP/1.1\r\nHOST\r\nOrigin: https://evil.example\r\n\r\n").starts_with("HTTP/1.1 403"));
        assert!(ask(door, &format!("OPTIONS / HTTP/1.1\r\nHOST\r\nOrigin: {ORIGIN}\r\n\r\n")).contains("204"));

        *room.port.lock().unwrap() = Some(1);
        assert_eq!(ask(door, "GET / HTTP/1.1\r\nHOST\r\n\r\n"), "");
        assert_eq!(room.port(), None, "and it is known to be gone");
    }
}
