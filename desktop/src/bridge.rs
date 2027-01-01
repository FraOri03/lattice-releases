//! `Lattice --mcp <app>`: how an AI app of this computer works in Lattice (47.11).
//!
//! The app starts this and talks to it on its standard input and output, a message
//! a line, as it does with any local MCP server. Each one goes to Lattice's own
//! server (docs/mcp.md) with the access token made for that app, and the answer
//! comes back. The token is encrypted by the system and is read here: it is in no file
//! of the app's. There is no window, and nothing of the page is started.

use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use reqwest::{header, StatusCode};
use serde_json::{json, Value};

/// The apps there is a button for, by the names the page has for them.
pub const APPS: [&str; 3] = ["chatgpt", "claude", "qwen"];
/// A deck or a film may take the server a while.
const ANSWER: Duration = Duration::from_secs(300);
const CONNECT: Duration = Duration::from_secs(15);

/// Which app started the program this way.
pub fn asked_by(mut args: impl Iterator<Item = String>) -> Option<String> {
    args.find(|word| word == "--mcp")?;
    Some(args.next().unwrap_or_default())
}

pub fn token_file(folder: &std::path::Path, app: &str) -> PathBuf {
    folder.join(format!("mcp-{app}"))
}

/// What the page handed over for an app: `id`, which is how the server lists the
/// token, and `secret`, which goes nowhere but to that server.
pub fn token(folder: &std::path::Path, app: &str, part: &str) -> Option<String> {
    if !APPS.contains(&app) {
        return None;
    }
    let kept = std::fs::read(token_file(folder, app)).ok()?;
    let said: Value = serde_json::from_slice(&crate::os::sealed(&kept, b"", false)?).ok()?;
    Some(said[part].as_str()?.to_owned())
}

struct Line {
    client: reqwest::Client,
    folder: PathBuf,
    app: String,
    /// Where Lattice's MCP server is.
    server: String,
    /// Which version of the protocol the two agreed on, once they have.
    version: Mutex<Option<String>>,
}

pub fn client() -> Option<reqwest::Client> {
    #[allow(deprecated)] // the one the updater puts there
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder().connect_timeout(CONNECT).timeout(ANSWER).redirect(reqwest::redirect::Policy::none()).build().ok()
}

/// One message of an app that is not started this way (`qwen`), and what it said the two agreed on.
pub async fn once(client: &reqwest::Client, folder: &std::path::Path, app: &str, server: &str, version: Option<String>, message: &str) -> Option<Value> {
    let line = Line { client: client.clone(), folder: folder.to_owned(), app: app.to_owned(), server: server.to_owned(), version: Mutex::new(version) };
    line.pass(message).await
}

/// Until the app closes its end.
pub fn run(folder: PathBuf, app: String, server: String) {
    let Some(client) = client() else { return };
    let line = Arc::new(Line { client, folder, app, server, version: Mutex::default() });
    let mut asked = Vec::new();
    for message in std::io::stdin().lock().lines() {
        let Ok(message) = message else { break };
        if message.trim().is_empty() {
            continue;
        }
        let known = line.agreed().is_some();
        let one = {
            let line = line.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(answer) = line.pass(&message).await {
                    let mut out = std::io::stdout().lock();
                    // in one go: an answer is a line, and two are never mixed
                    let _ = out.write_all(format!("{answer}\n").as_bytes()).and_then(|()| out.flush());
                }
            })
        };
        if known {
            asked.retain(|one: &tauri::async_runtime::JoinHandle<()>| !one.inner().is_finished());
            asked.push(one);
        } else {
            // the greeting settles what the rest is sent with
            let _ = tauri::async_runtime::block_on(one);
        }
    }
    for one in asked {
        let _ = tauri::async_runtime::block_on(one);
    }
}

impl Line {
    fn agreed(&self) -> Option<String> {
        self.version.lock().unwrap_or_else(|broken| broken.into_inner()).clone()
    }

    /// One message there, and its answer back if it wants one.
    async fn pass(&self, message: &str) -> Option<Value> {
        let said: Value = serde_json::from_str(message).unwrap_or_default();
        let id = said.get("id").filter(|_| said["method"].is_string()).cloned();
        let answer = match self.ask(message).await {
            Ok(answer) => answer,
            Err(why) => id.as_ref().map(|id| json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": why } })),
        };
        if said["method"] == "initialize" {
            if let Some(version) = answer.as_ref().and_then(|answer| answer["result"]["protocolVersion"].as_str()) {
                *self.version.lock().unwrap_or_else(|broken| broken.into_inner()) = Some(version.to_owned());
            }
        }
        // what was only told is not answered
        answer.filter(|_| id.is_some())
    }

    /// `Err` is for the person: the app shows it.
    async fn ask(&self, message: &str) -> Result<Option<Value>, String> {
        const AGAIN: &str = "In Lattice, open Settings, AI and API keys, and connect this app again.";
        // read each time: connecting again is enough, and the app stays open
        let token = token(&self.folder, &self.app, "secret").ok_or_else(|| format!("This app is not connected to Lattice. {AGAIN}"))?;
        let mut asked = self
            .client
            .post(&self.server)
            .bearer_auth(token)
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::ACCEPT, "application/json, text/event-stream");
        if let Some(version) = self.agreed() {
            asked = asked.header("mcp-protocol-version", version);
        }
        let answer = asked.body(message.to_owned()).send().await.map_err(|_| "Lattice's server cannot be reached.".to_owned())?;
        let status = answer.status();
        if status == StatusCode::UNAUTHORIZED {
            return Err(format!("The permission this app had in Lattice has ended or was taken away. {AGAIN}"));
        }
        let body = answer.bytes().await.map_err(|_| "The line to Lattice's server broke off.".to_owned())?;
        match serde_json::from_slice::<Value>(&body) {
            Ok(said) if status.is_success() => Ok(Some(said).filter(|said| !said.is_null())),
            // refused, in the protocol's own words
            Ok(said) => Err(said["error"]["message"].as_str().or(said["error"].as_str()).unwrap_or("Lattice's server refused.").to_owned()),
            Err(_) if status.is_success() && body.is_empty() => Ok(None),
            Err(_) => Err(format!("Lattice's server answered {}.", status.as_u16())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::net::TcpListener;

    #[test]
    fn it_is_started_with_the_name_of_an_app() {
        let by = |line: &str| asked_by(line.split(' ').map(str::to_owned));
        assert_eq!(by("Lattice.exe --mcp claude"), Some("claude".into()));
        assert_eq!(by("Lattice.exe"), None);
        assert_eq!(by("Lattice.exe --mcp"), Some(String::new()));
        let nowhere = std::env::temp_dir();
        assert!(token(&nowhere, "../session", "id").is_none() && token(&nowhere, "", "id").is_none(), "no other file is read");
    }

    #[test]
    fn a_message_goes_with_the_token_and_the_answer_comes_back() {
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
        let folder = std::env::temp_dir().join(format!("lattice-bridge-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/mcp", server.local_addr().unwrap());
        let answers = [
            ("200 OK", r#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18"}}"#),
            ("202 Accepted", ""),
            ("401 Unauthorized", r#"{"jsonrpc":"2.0","error":{"code":-32000,"message":"no"},"id":null}"#),
            ("429 Too Many Requests", r#"{"jsonrpc":"2.0","error":{"code":-32000,"message":"Too many."},"id":null}"#),
        ];
        let heard = std::thread::spawn(move || {
            answers.map(|(status, body)| {
                let (mut line, _) = server.accept().unwrap();
                let mut asked = vec![0; 8192];
                let mut end = 0;
                while !String::from_utf8_lossy(&asked[..end]).ends_with('}') {
                    end += line.read(&mut asked[end..]).unwrap();
                }
                write!(line, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
                String::from_utf8_lossy(&asked[..end]).to_lowercase()
            })
        });
        let line = Line { client: reqwest::Client::new(), folder: folder.clone(), app: "claude".into(), server: address, version: Mutex::default() };
        let pass = |message: &str| tauri::async_runtime::block_on(line.pass(message));
        let why = |answer: Option<Value>| answer.unwrap()["error"]["message"].as_str().unwrap().to_owned();

        assert!(why(pass(r#"{"jsonrpc":"2.0","id":0,"method":"initialize"}"#)).contains("not connected"));
        std::fs::write(token_file(&folder, "claude"), crate::os::sealed(br#"{"id":"one","secret":"lat_secret"}"#, b"", true).unwrap()).unwrap();
        assert_eq!(pass(r#"{"jsonrpc":"2.0","id":1,"method":"initialize"}"#).unwrap()["id"], 1);
        assert_eq!(pass(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#), None);
        assert!(why(pass(r#"{"jsonrpc":"2.0","id":"a","method":"tools/list"}"#)).contains("taken away"));
        assert_eq!(why(pass(r#"{"jsonrpc":"2.0","id":3,"method":"tools/list"}"#)), "Too many.");
        let heard = heard.join().unwrap();
        assert!(heard.iter().all(|asked| asked.contains("authorization: bearer lat_secret")));
        assert!(!heard[0].contains("mcp-protocol-version") && heard[1].contains("mcp-protocol-version: 2025-06-18"));
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
