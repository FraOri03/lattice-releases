//! The server, and who is signed in to it (docs/desktop.md).
//!
//! The page asks `/api/` for what the site would, and the program passes it on.
//! The session is the program's: the page never sees it, and on the disk it is
//! encrypted by the system for this user of this PC. An answer that is written as it
//! is read, a model's, reaches the page the same way, piece by piece.
//!
//! Google signs nobody in inside a program, so that happens in the user's own
//! browser: Lattice opens there, whoever is signed in says yes, and a code comes
//! back on an address of this PC, good once and only with a secret that never
//! left here (`api/_lib/programSignIn.ts`).

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::http::{header, HeaderMap, HeaderName, Method, Request, Response, StatusCode};
use tauri::{AppHandle, Manager};

use crate::os::{self, sealed};
use crate::vault;

/// Another one, for the tests (`e2e/desktop-signin.mjs`), is chosen when the program is built.
const OTHER_SITE: Option<&str> = option_env!("LATTICE_DESKTOP_SITE");
pub const SITE: &str = match OTHER_SITE {
    Some(site) => site,
    None => "https://lattice-apps.com",
};
const COOKIE: &str = "lattice_session";
/// A model may think for minutes before the last word of its answer.
const ANSWER: Duration = Duration::from_secs(330);
/// A file is as long as the line makes it.
const FILE: Duration = Duration::from_secs(60 * 60);
const CONNECT: Duration = Duration::from_secs(10);
/// How long the browser has: somebody may have an e-mail to wait for there.
const SIGN_IN: Duration = Duration::from_secs(15 * 60);

#[derive(Clone, Copy, Default)]
enum Phase {
    #[default]
    Quiet,
    Waiting,
    Done,
    Failed,
}

#[derive(Default)]
struct State {
    session: Option<String>,
    /// Which sign-in is going on: the answer to an earlier one is not taken.
    attempt: u64,
    phase: Phase,
    /// The answers still being written, by the name the page has for each. One the
    /// page is waiting on is out of its place, which is kept.
    streams: HashMap<u64, Kept>,
    named: u64,
}

struct Kept {
    answer: Option<reqwest::Response>,
    asked: Instant,
}

pub struct Server {
    client: reqwest::Client,
    state: Mutex<State>,
}

fn state(app: &AppHandle) -> MutexGuard<'_, State> {
    app.state::<Server>().inner().state.lock().unwrap_or_else(|broken| broken.into_inner())
}

/// Read who was signed in, before the page asks.
pub fn start(app: &AppHandle) -> Result<(), reqwest::Error> {
    // the updater puts one in place when it first looks, which may be later or never
    #[allow(deprecated)] // the one the updater puts there
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .user_agent(format!("Lattice/{} ({})", option_env!("LATTICE_DESKTOP_BUILD").unwrap_or("0"), os::AGENT))
        .connect_timeout(CONNECT)
        .timeout(ANSWER)
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let session = crate::data_folder(app)
        .and_then(|folder| std::fs::read(folder.join("session")).ok())
        .and_then(|kept| sealed(&kept, b"", false))
        .and_then(|session| String::from_utf8(session).ok());
    app.manage(Server { client, state: Mutex::new(State { session, ..State::default() }) });
    Ok(())
}

/* ---------------- the session ---------------- */

/// What a `Set-Cookie` does to the session: nothing, a new one, or none any more.
fn told(headers: &HeaderMap) -> Option<Option<String>> {
    headers.get_all(header::SET_COOKIE).iter().find_map(|cookie| {
        let (name, value) = cookie.to_str().ok()?.split(';').next()?.split_once('=')?;
        (name.trim() == COOKIE).then(|| Some(value.trim().to_owned()).filter(|value| !value.is_empty()))
    })
}

fn keep(app: &AppHandle, session: Option<String>) {
    let mut now = state(app);
    if let Some(file) = crate::data_folder(app).map(|folder| folder.join("session")) {
        let done = match session.as_ref().and_then(|session| sealed(session.as_bytes(), b"", true)) {
            Some(kept) => std::fs::write(file, kept),
            None => std::fs::remove_file(file),
        };
        if let (Err(error), Some(_)) = (done, &session) {
            eprintln!("who is signed in will be asked again next time: {error}");
        }
    }
    // not for a guest, whom the server tells so at every question
    if session.is_none() && now.session.is_some() {
        vault::forget(app);
    }
    now.session = session;
}

/// Signed out here, whether or not the server could be told.
pub fn forget(app: &AppHandle) {
    keep(app, None);
    vault::forget(app);
}

/* ---------------- what the page asks ---------------- */

/// A page of another site, in a frame of ours, asks nothing in the user's name.
pub fn is_from_us(method: &Method, headers: &HeaderMap) -> bool {
    let said = |name: &str| headers.get(name).map(|value| value.to_str().unwrap_or("?"));
    method != Method::OPTIONS
        && said("origin").is_none_or(|origin| origin == os::ORIGIN)
        && said("sec-fetch-site").is_none_or(|from| matches!(from, "same-origin" | "none"))
}

/// Between the page and the program, or between the program and the server, and no further.
fn stays(name: &HeaderName) -> bool {
    let name = name.as_str();
    matches!(
        name,
        "host" | "origin" | "referer" | "cookie" | "set-cookie" | "user-agent" | "connection" | "keep-alive" | "transfer-encoding"
            | "te" | "upgrade" | "content-length" | "accept-encoding" | "content-encoding" | "strict-transport-security"
    ) || name.starts_with("sec-")
        || name.starts_with("access-control-")
}

fn passed(headers: &HeaderMap) -> HeaderMap {
    headers.iter().filter(|(name, _)| !stays(name)).map(|(name, value)| (name.clone(), value.clone())).collect()
}

fn refuse(status: StatusCode, why: &str) -> Response<Vec<u8>> {
    let mut response = Response::new(json!({ "error": why }).to_string().into_bytes());
    *response.status_mut() = status;
    response.headers_mut().insert(header::CONTENT_TYPE, "application/json".parse().expect("a header"));
    response
}

/// Pass a request on to the server, with the session, and its answer back, without.
pub async fn forward(app: AppHandle, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    if !is_from_us(request.method(), request.headers()) {
        return refuse(StatusCode::FORBIDDEN, "This request came from another site.");
    }
    let address = format!("{SITE}{}", request.uri().path_and_query().map_or("/", |path| path.as_str()));
    let session = state(&app).session.clone();
    let mut asked = app.state::<Server>().client.request(request.method().clone(), address).headers(passed(request.headers()));
    if let Some(session) = &session {
        asked = asked.header(header::COOKIE, format!("{COOKIE}={session}"));
    }
    let answer = match asked.body(request.into_body()).send().await {
        Ok(answer) => answer,
        Err(error) => {
            eprintln!("the server cannot be reached: {error}");
            return refuse(StatusCode::SERVICE_UNAVAILABLE, "Lattice's server cannot be reached.");
        }
    };
    if let Some(told) = told(answer.headers()) {
        // an answer to who was here before does not sign out who is here now
        if told.is_some() || state(&app).session == session {
            keep(&app, told);
        }
    }
    if answer.status() == StatusCode::UPGRADE_REQUIRED {
        crate::updates::too_old(&app);
    }
    if is_a_stream(answer.headers()) {
        let mut response = Response::new(Vec::new());
        (*response.status_mut(), *response.headers_mut()) = (answer.status(), passed(answer.headers()));
        let mut now = state(&app);
        now.named += 1;
        let name = now.named;
        // a page that was reloaded reads nothing more, and does not say so
        now.streams.retain(|_, kept| kept.answer.is_none() || kept.asked.elapsed() < FORGOTTEN);
        now.streams.insert(name, Kept { answer: Some(answer), asked: Instant::now() });
        response.headers_mut().insert(STREAM, name.into());
        return response;
    }
    whole(answer).await
}

/// An answer as the page gets it, once it has all come.
async fn whole(answer: reqwest::Response) -> Response<Vec<u8>> {
    let (status, headers) = (answer.status(), passed(answer.headers()));
    match answer.bytes().await {
        Ok(body) => {
            let mut response = Response::new(body.to_vec());
            (*response.status_mut(), *response.headers_mut()) = (status, headers);
            response
        }
        Err(_) => refuse(StatusCode::SERVICE_UNAVAILABLE, "Lattice's server cannot be reached."),
    }
}

/* ---------------- what the page cannot do from its address ---------------- */

/// The page is given an answer whole, so one that is written as it is read is
/// kept here, and this header says under which name to ask for its pieces.
const STREAM: &str = "x-lattice-stream";
/// A page asks for the next piece as soon as it has one.
const FORGOTTEN: Duration = Duration::from_secs(60);
/// Where a request to the bucket is going (`src/desktop/net.ts`).
const TO: &str = "x-lattice-to";

fn is_a_stream(headers: &HeaderMap) -> bool {
    headers.get(header::CONTENT_TYPE).and_then(|kind| kind.to_str().ok()).is_some_and(|kind| kind.starts_with("text/event-stream"))
}

/// What takes its time and is not the server's.
pub fn is_relayed(path: &str) -> bool {
    path == "/program/bucket" || path.starts_with("/program/stream/")
}

pub async fn relay(app: AppHandle, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    if !is_from_us(request.method(), request.headers()) || !request.headers().contains_key(crate::FROM_LATTICE) {
        return refuse(StatusCode::NOT_FOUND, "Nothing is here.");
    }
    let Some(name) = request.uri().path().strip_prefix("/program/stream/") else { return bucket(app, request).await };
    let Ok(name) = name.parse() else { return refuse(StatusCode::NOT_FOUND, "Nothing is here.") };
    if request.method() == Method::DELETE {
        state(&app).streams.remove(&name);
        return empty(StatusCode::NO_CONTENT);
    }
    piece(&app, name).await
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

/// The next piece of an answer, as soon as there is one; no content when that was all.
async fn piece(app: &AppHandle, name: u64) -> Response<Vec<u8>> {
    let Some(mut answer) = state(app).streams.get_mut(&name).and_then(|kept| kept.answer.take()) else {
        return refuse(StatusCode::NOT_FOUND, "This answer is over.");
    };
    let read = answer.chunk().await;
    let mut now = state(app);
    match read {
        Ok(Some(piece)) => {
            // given up on while it was waited for, it has no place to go back to
            if let Some(kept) = now.streams.get_mut(&name) {
                *kept = Kept { answer: Some(answer), asked: Instant::now() };
            }
            Response::new(piece.to_vec())
        }
        Ok(None) => {
            now.streams.remove(&name);
            empty(StatusCode::NO_CONTENT)
        }
        Err(error) => {
            eprintln!("an answer broke off: {error}");
            now.streams.remove(&name);
            refuse(StatusCode::BAD_GATEWAY, "The answer broke off.")
        }
    }
}

/// The bucket of Lattice's files, and the site the tests bring.
fn is_the_bucket(url: &tauri::Url) -> bool {
    (url.scheme() == "https" && url.host_str().is_some_and(|host| host.ends_with(".backblazeb2.com")))
        || OTHER_SITE.is_some_and(|site| url.as_str().starts_with(&format!("{site}/")))
}

/// The bucket answers pages of the site's address alone, so what a page of ours
/// was signed to put or to get there goes through here.
async fn bucket(app: AppHandle, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let to = request.headers().get(TO).and_then(|to| to.to_str().ok()).and_then(|to| to.parse::<tauri::Url>().ok());
    let Some(to) = to.filter(is_the_bucket) else { return refuse(StatusCode::FORBIDDEN, "This is not Lattice's bucket.") };
    let mut headers = passed(request.headers());
    headers.remove(TO);
    headers.remove(crate::FROM_LATTICE);
    let asked = app.state::<Server>().client.request(request.method().clone(), to).headers(headers).timeout(FILE);
    match asked.body(request.into_body()).send().await {
        Ok(answer) => whole(answer).await,
        Err(error) => {
            // not the address, which is as good as a key while it lasts
            eprintln!("the bucket cannot be reached: {}", error.without_url());
            refuse(StatusCode::SERVICE_UNAVAILABLE, "The bucket cannot be reached.")
        }
    }
}

/* ---------------- signing in through the browser ---------------- */

fn secret() -> Option<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).ok()?;
    Some(URL_SAFE_NO_PAD.encode(bytes))
}

/// What the browser is shown of a secret: enough to make a code for it, not to use one.
fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier))
}

pub fn view(app: &AppHandle) -> Value {
    let now = state(app);
    let phase = match now.phase {
        Phase::Quiet => "quiet",
        Phase::Waiting => "waiting",
        Phase::Done => "done",
        Phase::Failed => "failed",
    };
    json!({ "attempt": now.attempt, "phase": phase })
}

/// Open the browser and wait for it, in the place of any earlier time.
pub fn sign_in(app: &AppHandle) -> Option<Value> {
    let listener = TcpListener::bind("127.0.0.1:0").ok()?;
    listener.set_nonblocking(true).ok()?;
    let port = listener.local_addr().ok()?.port();
    let (verifier, name) = (secret()?, secret()?);
    let attempt = {
        let mut now = state(app);
        now.attempt += 1;
        now.phase = Phase::Waiting;
        now.attempt
    };
    let address = format!("{SITE}/#program={}.{port}.{name}", challenge(&verifier));
    let waiting = app.clone();
    std::thread::spawn(move || {
        let done = wait(&waiting, &listener, attempt, &name, &verifier);
        let mut now = state(&waiting);
        if now.attempt == attempt {
            now.phase = if done { Phase::Done } else { Phase::Failed };
        }
    });
    if OTHER_SITE.is_some() {
        // the test reads it, and brings a browser of its own
        println!("{address}");
    } else {
        crate::open_in_browser(&address.parse().ok()?);
    }
    Some(view(app))
}

fn wait(app: &AppHandle, listener: &TcpListener, attempt: u64, name: &str, verifier: &str) -> bool {
    let end = Instant::now() + SIGN_IN;
    while Instant::now() < end && state(app).attempt == attempt {
        let Ok((mut browser, _)) = listener.accept() else {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        };
        let Some(code) = heard(&mut browser).and_then(|line| code_in(&line, name)) else {
            let _ = browser.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            continue;
        };
        // the first answer with our name on it is the only one: nobody listens after it
        let done = redeem(app, &code, verifier);
        let said = if done { "done" } else { "failed" };
        let _ = write!(browser, "HTTP/1.1 303 See Other\r\nLocation: {SITE}/#program={said}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        if done {
            if let Some(window) = app.get_webview_window(crate::MAIN) {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }
        return done;
    }
    false
}

/// The first line of what a browser asks.
fn heard(browser: &mut TcpStream) -> Option<String> {
    browser.set_nonblocking(false).ok()?;
    browser.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    let (mut text, mut piece) = (Vec::new(), [0u8; 1024]);
    while !text.windows(4).any(|end| end == b"\r\n\r\n") && text.len() < 16 * 1024 {
        match browser.read(&mut piece) {
            Ok(read) if read > 0 => text.extend_from_slice(&piece[..read]),
            _ => break,
        }
    }
    String::from_utf8_lossy(&text).lines().next().map(str::to_owned)
}

/// The code, from an answer that names this sign-in.
fn code_in(line: &str, name: &str) -> Option<String> {
    let query = line.strip_prefix("GET /?")?.split(' ').next()?;
    let value = |key: &str| query.split('&').find_map(|pair| pair.strip_prefix(key)?.strip_prefix('='));
    (value("state")? == name).then(|| value("code").map(str::to_owned))?
}

fn redeem(app: &AppHandle, code: &str, verifier: &str) -> bool {
    let body = json!({ "action": "program-redeem", "code": code, "verifier": verifier }).to_string();
    let asked = app.state::<Server>().client.post(format!("{SITE}/api/session")).header(header::CONTENT_TYPE, "application/json").body(body);
    // `send` sets its timer when it is called, which takes the runtime
    match tauri::async_runtime::block_on(async { asked.send().await }) {
        Ok(answer) => match told(answer.headers()).flatten().filter(|_| answer.status().is_success()) {
            Some(session) => {
                keep(app, Some(session));
                true
            }
            None => false,
        },
        Err(error) => {
            eprintln!("the server cannot be reached: {error}");
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(list: &[(&'static str, &'static str)]) -> HeaderMap {
        list.iter().map(|(name, value)| (HeaderName::from_static(name), value.parse().unwrap())).collect()
    }

    #[test]
    fn the_session_is_what_the_server_says_and_the_page_never_hears_it() {
        let said = |cookie| told(&headers(&[("set-cookie", cookie)]));
        assert_eq!(said("lattice_session=abc-_1; Path=/; HttpOnly"), Some(Some("abc-_1".into())));
        assert_eq!(said("lattice_session=; Path=/; Max-Age=0"), Some(None));
        assert_eq!(said("other=1; Path=/"), None);
        let page = passed(&headers(&[("set-cookie", "lattice_session=abc"), ("content-type", "application/json"), ("cookie", "x=1")]));
        assert_eq!(page.keys().map(HeaderName::as_str).collect::<Vec<_>>(), ["content-type"]);
    }

    #[test]
    fn only_lattice_asks_in_the_users_name() {
        let from = |list: &[(&'static str, &'static str)]| is_from_us(&Method::POST, &headers(list));
        assert!(from(&[]));
        assert!(from(&[("origin", os::ORIGIN), ("sec-fetch-site", "same-origin")]));
        assert!(!from(&[("origin", "https://evil.example")]));
        assert!(!from(&[("origin", "null")]));
        assert!(!from(&[("sec-fetch-site", "cross-site")]));
        assert!(!is_from_us(&Method::OPTIONS, &headers(&[])));
    }

    #[test]
    fn only_the_bucket_is_reached_through_here() {
        let to = |address: &str| is_the_bucket(&address.parse().unwrap());
        assert!(to("https://lattice.s3.eu-central-003.backblazeb2.com/a?X-Amz-Signature=1"));
        assert!(!to("http://lattice.s3.eu-central-003.backblazeb2.com/a"));
        assert!(!to("https://backblazeb2.com.evil.example/a"));
        assert!(!to("https://evilbackblazeb2.com/a"));
        assert!(!to("http://127.0.0.1:8188/a"));
        assert!(is_relayed("/program/bucket") && is_relayed("/program/stream/4") && !is_relayed("/program/update"));
    }

    #[test]
    fn a_models_answer_is_read_as_it_is_written() {
        assert!(is_a_stream(&headers(&[("content-type", "text/event-stream; charset=utf-8")])));
        assert!(!is_a_stream(&headers(&[("content-type", "application/json")])));
        assert!(!is_a_stream(&headers(&[])));
    }

    #[test]
    fn an_answer_nobody_asked_for_is_not_one() {
        let line = |query: &str| format!("GET /?{query} HTTP/1.1");
        assert_eq!(code_in(&line("code=c1&state=mine"), "mine"), Some("c1".into()));
        assert_eq!(code_in(&line("state=mine&code=c1"), "mine"), Some("c1".into()));
        assert_eq!(code_in(&line("code=c1&state=other"), "mine"), None);
        assert_eq!(code_in(&line("code=c1"), "mine"), None);
        assert_eq!(code_in("GET /favicon.ico HTTP/1.1", "mine"), None);
        assert_eq!(code_in("POST /?code=c1&state=mine HTTP/1.1", "mine"), None);
    }

    #[test]
    fn the_browser_is_shown_what_the_server_will_check() {
        // RFC 7636, appendix B
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert_eq!(secret().unwrap().len(), 43);
        assert_ne!(secret(), secret());
    }
}
