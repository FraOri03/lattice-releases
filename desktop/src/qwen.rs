//! The address of this PC at which Qwen works in Lattice (47.11).
//!
//! Qwen starts no program but `npx` and `uvx`, so `bridge` is not for it. It does ask a
//! server at an address, and leaves out the token its own settings have a place for
//! (seen in 1.0.3). It asks from this PC, though: this answers it there, and passes
//! each message on with the token, which stays sealed as the other apps' do.
//!
//! The address has a key in it, which is good on this PC only, only while Lattice is
//! open, and only until Qwen is disconnected.

use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::json;
use sha2::{Digest, Sha256};

use crate::bridge;
use crate::door::{head, Head};

const APP: &str = "qwen";
/// Always the first when it is free: Qwen keeps the address it was given.
const PORTS: std::ops::Range<u16> = 47199..47209;
const PATIENCE: Duration = Duration::from_secs(10);
/// More than Lattice's server takes in one message.
const MESSAGE: usize = 8 * 1024 * 1024;

/// Which port it is open at, once it is.
#[derive(Default)]
pub struct Desk(Mutex<Option<u16>>);

impl Desk {
    /// Open it if Qwen is connected and it is not open yet.
    pub fn open(&self, folder: &Path, server: String) {
        let mut port = self.0.lock().unwrap_or_else(|broken| broken.into_inner());
        if port.is_none() && key(folder).is_some() {
            *port = listen(folder.to_owned(), server).ok();
        }
    }

    /// What Qwen is given to paste.
    pub fn address(&self, folder: &Path) -> Option<String> {
        let port = (*self.0.lock().unwrap_or_else(|broken| broken.into_inner()))?;
        Some(format!("http://127.0.0.1:{port}/mcp/{}", key(folder)?))
    }
}

/// Another with each token, and nothing can be told of the token from it.
fn key(folder: &Path) -> Option<String> {
    let secret = bridge::token(folder, APP, "secret")?;
    Some(Sha256::digest(format!("lattice on this pc, for qwen: {secret}")).iter().map(|byte| format!("{byte:02x}")).collect())
}

fn listen(folder: PathBuf, server: String) -> io::Result<u16> {
    let client = bridge::client().ok_or(io::ErrorKind::Other)?;
    let taken = |port| TcpListener::bind(("127.0.0.1", port));
    let listener = PORTS.map(taken).find_map(Result::ok).map_or_else(|| taken(0), Ok)?;
    let port = listener.local_addr()?.port();
    let desk = Arc::new((client, folder, server));
    std::thread::spawn(move || {
        for from in listener.incoming().flatten() {
            let desk = desk.clone();
            std::thread::spawn(move || {
                let (client, folder, server) = &*desk;
                let _ = answer(from, port, client, folder, server);
            });
        }
    });
    Ok(port)
}

/// `None` if the message may go on, or why it does not.
fn refused(asked: &Head, port: u16, key: Option<&str>) -> Option<&'static str> {
    // a site says where it is from, and another name for this PC is not this one's
    if asked.get("origin").is_some() || asked.get("host") != Some(format!("127.0.0.1:{port}").as_str()) {
        return Some("403 Forbidden");
    }
    let mut words = asked.first.split(' ');
    let (method, path) = (words.next(), words.next());
    if key.is_none() || path.and_then(|path| path.strip_prefix("/mcp/")) != key {
        return Some("404 Not Found");
    }
    // no stream to listen on, and no session to end: as Lattice's server says
    (method != Some("POST")).then_some("405 Method Not Allowed")
}

fn answer(mut from: TcpStream, port: u16, client: &reqwest::Client, folder: &Path, server: &str) -> io::Result<()> {
    from.set_read_timeout(Some(PATIENCE))?;
    let mut asked = head(&mut from)?;
    if let Some(status) = refused(&asked, port, key(folder).as_deref()) {
        let why = json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32000, "message": "This app is not connected to Lattice. In Lattice, open Settings, AI and API keys, and connect this app again." } });
        return say(&mut from, status, &why.to_string());
    }
    let length = asked.get("content-length").and_then(|length| length.parse::<usize>().ok()).filter(|length| *length <= MESSAGE);
    let Some(length) = length else { return say(&mut from, "413 Content Too Large", "") };
    let mut message = std::mem::take(&mut asked.rest);
    let left = length.saturating_sub(message.len());
    Read::by_ref(&mut from).take(left as u64).read_to_end(&mut message)?;
    let version = asked.get("mcp-protocol-version").map(str::to_owned);
    let message = String::from_utf8_lossy(&message);
    let said = tauri::async_runtime::block_on(bridge::once(client, folder, APP, server, version, &message));
    match said {
        Some(said) => say(&mut from, "200 OK", &said.to_string()),
        None => say(&mut from, "202 Accepted", ""),
    }
}

/// The last thing said. One who was refused may still be sending: closed with something unread,
/// the connection is cut, and the answer is lost with it.
fn say(to: &mut TcpStream, status: &str, body: &str) -> io::Result<()> {
    write!(to, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())?;
    // none of these has to work: on a Mac they fail when the other has already gone
    let _ = to.set_read_timeout(Some(PATIENCE));
    let _ = to.shutdown(Shutdown::Write);
    let _ = io::copy(&mut Read::by_ref(to).take(MESSAGE as u64), &mut io::sink());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::door::knock;

    #[test]
    fn it_answers_qwen_and_nobody_else() {
        let folder = std::env::temp_dir().join(format!("lattice-qwen-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        // Lattice's server, which repeats who asked
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/mcp", server.local_addr().unwrap());
        std::thread::spawn(move || {
            for mut one in server.incoming().flatten() {
                let asked = head(&mut one).unwrap();
                let said = json!({ "jsonrpc": "2.0", "id": 1, "result": { "who": asked.get("authorization"), "version": asked.get("mcp-protocol-version") } });
                say(&mut one, "200 OK", &said.to_string()).unwrap();
            }
        });

        let desk = Desk::default();
        desk.open(&folder, address.clone());
        assert_eq!(desk.address(&folder), None, "shut until Qwen is connected");
        let connect = |secret: &str| {
            let token = json!({ "id": "one", "secret": secret }).to_string();
            std::fs::write(bridge::token_file(&folder, APP), crate::os::sealed(token.as_bytes(), b"", true).unwrap()).unwrap();
        };
        connect("lat_secret");
        desk.open(&folder, address);
        let given = desk.address(&folder).unwrap();
        assert!(!given.contains("lat_secret"));
        let (host, path) = given.strip_prefix("http://").unwrap().split_once('/').unwrap();
        let port: u16 = host.rsplit(':').next().unwrap().parse().unwrap();

        let ask = |first: &str, more: &str, body: &str| {
            let mut to = knock(port).unwrap();
            write!(to, "{first} HTTP/1.1\r\n{more}Content-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            let mut said = String::new();
            to.read_to_string(&mut said).unwrap();
            said
        };
        let post = format!("POST /{path}");
        let from = format!("Host: {host}\r\nmcp-protocol-version: 2025-06-18\r\n");
        let said = ask(&post, &from, r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#);
        assert!(said.starts_with("HTTP/1.1 200") && said.contains("Bearer lat_secret") && said.contains("2025-06-18"), "{said}");
        assert!(ask(&post, &from, r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).starts_with("HTTP/1.1 202"));

        assert!(ask(&format!("GET /{path}"), &from, "").starts_with("HTTP/1.1 405"));
        assert!(ask("POST /mcp/guess", &from, "{}").starts_with("HTTP/1.1 404"));
        assert!(ask(&post, &format!("{from}Origin: https://evil.example\r\n"), "{}").starts_with("HTTP/1.1 403"));
        assert!(ask(&post, &format!("Host: evil.example:{port}\r\n"), "{}").starts_with("HTTP/1.1 403"));

        // what comes after the refusal does not take it away
        let mut slow = knock(port).unwrap();
        write!(slow, "POST /mcp/guess HTTP/1.1\r\n{from}Content-Length: 2\r\n\r\n").unwrap();
        std::thread::sleep(Duration::from_millis(200));
        slow.write_all(b"{}").unwrap();
        std::thread::sleep(Duration::from_millis(200));
        let mut said = String::new();
        slow.read_to_string(&mut said).unwrap();
        assert!(said.contains("not connected to Lattice"), "{said}");

        connect("lat_another");
        assert_ne!(desk.address(&folder).unwrap(), given);
        assert!(ask(&post, &from, "{}").starts_with("HTTP/1.1 404"), "the address of before is no longer good");
        std::fs::remove_dir_all(&folder).unwrap();
        assert!(ask(&post, &from, "{}").contains("not connected to Lattice"));
        assert_eq!(desk.address(&folder), None);
    }
}
