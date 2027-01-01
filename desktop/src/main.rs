//! Lattice in a window of its own (docs/desktop.md).
//!
//! The program carries the web build inside it and answers for it at an address
//! of its own (`os::ORIGIN`), so nothing is fetched to open a tool. That address
//! is where the vault is kept (localStorage and IndexedDB belong to an address):
//! changing it would leave everybody's work behind.
//!
//! The page is given no way to call into this program: no command is registered
//! and no capability is granted. What the program tells it, it tells at addresses
//! of its own under `/program/`, which no other site can read.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod apps;
mod bridge;
mod comfy;
mod door;
mod drive;
mod folders;
mod models;
mod ocs;
#[cfg_attr(windows, path = "os/windows.rs")]
#[cfg_attr(target_os = "macos", path = "os/mac.rs")]
mod os;
#[cfg_attr(target_os = "macos", path = "performance_mac.rs")]
mod performance;
mod qwen;
mod server;
mod updates;
mod vault;

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use tauri::http::{header, Method, Request, Response, StatusCode};
use tauri::webview::{Color, NewWindowFeatures, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const SCHEME: &str = "lattice";
const MAIN: &str = "main";

/// How long a page may take to answer before its window closes without it.
const PATIENCE: Duration = Duration::from_secs(5);
/// What a page that was left still has to write.
const LAST_WRITES: Duration = Duration::from_millis(300);
/// How long the files of a folder have to be saved before the page is left, and how often it is asked.
const LAST_SAVES: Duration = Duration::from_secs(3);
const ASK_EVERY: Duration = Duration::from_millis(50);
/// A project being saved in a file is given longer: there can be a film in it.
const LAST_FILE: Duration = Duration::from_secs(10 * 60);

/// The headers the site is served with, from the one place they are written.
fn site_headers() -> &'static [(String, String)] {
    static HEADERS: OnceLock<Vec<(String, String)>> = OnceLock::new();
    HEADERS.get_or_init(|| parse_headers(include_str!("../../vercel.json")))
}

fn parse_headers(config: &str) -> Vec<(String, String)> {
    let config: serde_json::Value = serde_json::from_str(config).expect("vercel.json is JSON");
    let everywhere = config["headers"]
        .as_array()
        .and_then(|rules| rules.iter().find(|rule| rule["source"] == "/(.*)"))
        .expect("vercel.json has headers for every address");
    let text = |value: &serde_json::Value| value.as_str().expect("a header is text").to_owned();
    everywhere["headers"]
        .as_array()
        .expect("headers are a list")
        .iter()
        .map(|header| (text(&header["key"]), text(&header["value"])))
        .collect()
}

/// What an address inside the program is.
#[derive(Debug, PartialEq)]
enum Answer {
    File(String),
    /// The server's functions, for `server` to ask.
    Server,
    /// Something the program itself says, by name.
    Program(String),
    Missing,
}

fn answer(path: &str, files: &HashSet<String>) -> Answer {
    if path == "/api" || path.starts_with("/api/") {
        Answer::Server
    } else if let Some(name) = path.strip_prefix("/program/") {
        Answer::Program(name.into())
    } else if path == "/" {
        Answer::File("/index.html".into())
    // the files are in the program: there is nothing for the service worker to keep
    } else if path != "/sw.js" && files.contains(path) {
        Answer::File(path.into())
    } else {
        Answer::Missing
    }
}

fn answer_is_the_servers(request: &Request<Vec<u8>>) -> bool {
    answer(request.uri().path(), &HashSet::new()) == Answer::Server
}

/// Where this program's own files are: beside the page's data, wherever that was put.
fn data_folder(app: &AppHandle) -> Option<PathBuf> {
    put_elsewhere().or_else(|| app.path().app_local_data_dir().ok())
}

fn put_elsewhere() -> Option<PathBuf> {
    if cfg!(windows) { std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").map(PathBuf::from) } else { None }
}

/// A page of another site, in a frame of ours, cannot send this header without
/// asking first, and is never told yes.
const FROM_LATTICE: &str = "x-lattice-program";

fn program(app: &AppHandle, window: &str, name: &str, request: &Request<Vec<u8>>) -> Option<serde_json::Value> {
    if !request.headers().contains_key(FROM_LATTICE) {
        return None;
    }
    match (request.method(), name) {
        (&Method::GET, "performance") if is_minimized(app, window) => Some(performance::last()),
        (&Method::GET, "performance") => Some(performance::read()),
        (&Method::GET, "update") => Some(updates::view(app)),
        (&Method::GET, "sign-in") => Some(server::view(app)),
        (&Method::GET, "drive") => Some(drive::view(app)),
        (&Method::POST, "drive/yes" | "drive/no") => drive::choose(app, name.strip_prefix("drive/")?),
        (&Method::POST, "sign-in") => server::sign_in(app),
        (&Method::POST, "sign-out") => {
            server::forget(app);
            Some(server::view(app))
        }
        (_, comfy) if comfy == "comfy" || comfy.starts_with("comfy/") => comfy::answer(app, window, comfy, request),
        (_, apps) if apps == "apps" || apps.starts_with("apps/") => apps::answer(app, apps, request),
        // what WebKit does not do by itself (`os/mac.rs`)
        #[cfg(target_os = "macos")]
        (&Method::POST, "window") => {
            os::asked(app, PATIENCE);
            Some(serde_json::Value::Null)
        }
        (&Method::POST, press) => updates::answer(app, press.strip_prefix("update/")?),
        _ => None,
    }
}

/// A minimised page is not told it is out of sight, as a browser's would be.
fn is_minimized(app: &AppHandle, window: &str) -> bool {
    app.get_webview_window(window).is_some_and(|window| window.is_minimized().unwrap_or(false))
}

fn respond(app: &AppHandle, window: &str, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    static FILES: OnceLock<HashSet<String>> = OnceLock::new();
    let resolver = app.asset_resolver();
    let files = FILES.get_or_init(|| {
        let slashed = |name: &str| format!("/{}", name.trim_start_matches('/'));
        resolver.iter().map(|(name, _)| slashed(&name)).collect()
    });

    let (status, mime, body) = match answer(request.uri().path(), files) {
        Answer::File(name) => match resolver.get(name) {
            Some(asset) => (StatusCode::OK, asset.mime_type, asset.bytes),
            None => (StatusCode::NOT_FOUND, "text/plain".into(), Vec::new()),
        },
        // a file's bytes, not JSON
        Answer::Program(name) if name == "drive/file" => {
            let ours = request.method() == Method::GET && request.headers().contains_key(FROM_LATTICE);
            match ours.then(|| drive::piece(app, &request.uri().to_string())).flatten() {
                Some(bytes) => (StatusCode::OK, "application/octet-stream".into(), bytes),
                None => (StatusCode::NOT_FOUND, "text/plain".into(), Vec::new()),
            }
        }
        Answer::Program(name) if name.starts_with("folders") || name.starts_with("files/") => {
            let ours = request.headers().contains_key(FROM_LATTICE);
            let said = if ours { folders::answer(app, window, &name, request) } else { None };
            said.unwrap_or((StatusCode::NOT_FOUND, "text/plain".into(), Vec::new()))
        }
        Answer::Program(name) if name == "ocs" || name.starts_with("ocs/") => {
            let ours = request.headers().contains_key(FROM_LATTICE);
            let said = if ours { ocs::answer(app, window, &name, request) } else { None };
            said.unwrap_or((StatusCode::NOT_FOUND, "text/plain".into(), Vec::new()))
        }
        Answer::Program(name) if name.starts_with("vault-key/") => {
            let ours = server::is_from_us(request.method(), request.headers()) && request.headers().contains_key(FROM_LATTICE);
            let said = if ours { vault::answer(app, &name, request) } else { None };
            said.unwrap_or((StatusCode::NOT_FOUND, "text/plain".into(), Vec::new()))
        }
        // the web view's memory of what was typed: titles, in clear, beside a vault that is now encrypted
        Answer::Program(name) if name == "typed/forget" => {
            let ours = server::is_from_us(request.method(), request.headers()) && request.headers().contains_key(FROM_LATTICE);
            if ours && request.method() == Method::POST && app.get_webview_window(window).is_some_and(|window| os::forget_typed(&window, PATIENCE)) {
                (StatusCode::OK, "application/json".into(), b"null".to_vec())
            } else {
                (StatusCode::NOT_FOUND, "text/plain".into(), Vec::new())
            }
        }
        Answer::Program(name) => match program(app, window, &name, request) {
            Some(said) => (StatusCode::OK, "application/json".into(), said.to_string().into_bytes()),
            None => (StatusCode::NOT_FOUND, "text/plain".into(), Vec::new()),
        },
        Answer::Server | Answer::Missing => (StatusCode::NOT_FOUND, "text/plain".into(), Vec::new()),
    };
    let mut response = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "no-cache");
    for (name, value) in site_headers() {
        response = response.header(name, value);
    }
    response.body(body).expect("the headers are valid")
}

/// Whether an address is Lattice's own; anything else is for the browser.
fn is_ours(url: &Url) -> bool {
    match url.scheme() {
        "about" | "blob" | "data" => true,
        "http" => os::ORIGIN.strip_prefix("http://").is_some_and(|host| url.host_str() == Some(host)),
        scheme => scheme == SCHEME,
    }
}

fn open_in_browser(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        if let Err(error) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
            eprintln!("could not open the browser: {error}");
        }
    }
}

/// Open a window of Lattice, which closes the way a browser closes a tab.
fn open(app: &AppHandle, label: &str, url: WebviewUrl, features: Option<NewWindowFeatures>) -> tauri::Result<WebviewWindow> {
    let opener = app.clone();
    let left = Arc::new(AtomicBool::new(false));
    let leaving = left.clone();
    let mut builder = WebviewWindowBuilder::new(app, label, url)
        .title("Lattice")
        .background_color(Color(27, 27, 31, 255))
        .initialization_script(os::SCRIPT)
        // the board takes files dropped on it, which this handler would swallow
        .disable_drag_drop_handler()
        .on_navigation(|url| {
            let ours = is_ours(url);
            if !ours {
                open_in_browser(url);
            }
            ours
        })
        .on_new_window(move |url, features| {
            static OPENED: AtomicUsize = AtomicUsize::new(0);
            if !is_ours(&url) {
                open_in_browser(&url);
                return NewWindowResponse::Deny;
            }
            let label = format!("window-{}", OPENED.fetch_add(1, Ordering::Relaxed));
            let blank = WebviewUrl::External("about:blank".parse().expect("an address"));
            match open(&opener, &label, blank, Some(features)) {
                Ok(window) => NewWindowResponse::Create { window },
                Err(error) => {
                    eprintln!("could not open a window: {error}");
                    NewWindowResponse::Deny
                }
            }
        })
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(if title.is_empty() { "Lattice" } else { &title });
        })
        .on_page_load(move |window, load| {
            // `leave` got its blank page: nothing of Lattice is on screen any more
            if load.event() == PageLoadEvent::Finished && load.url().scheme() == "about" && leaving.load(Ordering::SeqCst) {
                std::thread::spawn(move || {
                    std::thread::sleep(LAST_WRITES);
                    end(&window);
                });
            }
        });
    builder = match features {
        Some(features) => builder.window_features(features),
        None => builder.inner_size(1440.0, 900.0).min_inner_size(1024.0, 640.0).center(),
    };
    let window = os::prepare(builder).build()?;
    os::dress(&window)?;
    let closing = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            leave(&closing, &left);
        }
    });
    Ok(window)
}

/// Take a window away. The others were opened from the main one and go with it:
/// the program would run on behind them, and starting it again would show nothing.
fn end(window: &WebviewWindow) {
    if window.label() == MAIN {
        for other in window.app_handle().webview_windows().into_values().filter(|other| other.label() != MAIN) {
            let _ = other.close();
        }
    }
    let _ = window.destroy();
}

/// Leave the page before its window goes, so it can ask about work it has not
/// saved, and write the rest. A page that does not answer is not waited for.
fn leave(window: &WebviewWindow, left: &Arc<AtomicBool>) {
    let answered = Arc::new(AtomicBool::new(false));
    if ask_to_leave(window, left, &answered, Instant::now() + LAST_SAVES).is_err() {
        end(window);
        return;
    }
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(PATIENCE);
        if !answered.load(Ordering::SeqCst) {
            end(&window);
        }
    });
}

/// Ask the page whether files on the disk are still being saved (`src/desktop/diskFiles.ts`, `ocsFiles.ts`),
/// again until they are not or it is too late, and then leave it.
fn ask_to_leave(window: &WebviewWindow, left: &Arc<AtomicBool>, answered: &Arc<AtomicBool>, late: Instant) -> tauri::Result<()> {
    let (heard, page, left) = (answered.clone(), window.clone(), left.clone());
    window.eval_with_callback("window.latticeIsInFile?.() ? 'file' : window.latticeIsSaving?.() ?? false", move |saving| {
        heard.store(true, Ordering::SeqCst);
        let until = match saving.as_str() {
            "\"file\"" => Some(late + LAST_FILE),
            "true" => Some(late),
            _ => None,
        };
        if until.is_some_and(|until| Instant::now() < until) {
            let (page, left, heard) = (page.clone(), left.clone(), heard.clone());
            std::thread::spawn(move || {
                std::thread::sleep(ASK_EVERY);
                let _ = ask_to_leave(&page, &left, &heard, late);
            });
            return;
        }
        left.store(true, Ordering::SeqCst);
        let _ = page.eval("location.replace('about:blank')");
    })
}

/// Run a walk's own script in the page, say what came of it and close: on a Mac
/// nothing can look into the page from outside (`e2e/desktop-mac.mjs`). The page says
/// more after every question, and it is told at once: what came before it stopped is not lost.
#[cfg(feature = "probe")]
fn probe(window: &WebviewWindow) {
    let Some(script) = std::env::var_os("LATTICE_PROBE").and_then(|file| std::fs::read_to_string(file).ok()) else { return };
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(PATIENCE);
        let _ = window.eval(script);
        let end = Instant::now() + 12 * PATIENCE;
        let (mut last, mut over) = (String::new(), false);
        while !over && Instant::now() < end {
            std::thread::sleep(10 * ASK_EVERY);
            let (told, heard) = std::sync::mpsc::channel();
            let _ = window.eval_with_callback("window.latticeProbe ?? null", move |said| drop(told.send(said)));
            // what a page says comes as JSON, and this is a text of JSON
            let said = heard.recv_timeout(PATIENCE).ok().and_then(|said| serde_json::from_str::<Option<String>>(&said).ok()).flatten();
            if let Some(said) = said.filter(|said| *said != last) {
                println!("PROBE {said}");
                over = serde_json::from_str::<serde_json::Value>(&said).is_ok_and(|said| said["over"] == true);
                last = said;
            }
        }
        if !over {
            eprintln!("the page did not get to the end, at {:?}", window.url().map(String::from));
        }
        let _ = window.close();
    });
}

fn main() {
    let context = tauri::generate_context!();
    // an AI app started it, to talk to: no window
    if let Some(by) = bridge::asked_by(std::env::args()) {
        // `data_folder`, for a program that has not started
        let beside_the_page = || os::local_data().map(|folder| folder.join(&context.config().identifier));
        if let Some(folder) = put_elsewhere().or_else(beside_the_page) {
            bridge::run(folder, by, format!("{}/mcp", server::SITE));
        }
        return;
    }
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(os::menu).on_menu_event(|app, event| os::pressed(app, &event.id().0));
    builder
        .plugin(tauri_plugin_single_instance::init(|app, args, from| {
            if let Some(window) = app.get_webview_window(MAIN) {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            ocs::ask_for(app, ocs::among(args.into_iter().skip(1), from.as_ref()));
        }))
        .register_asynchronous_uri_scheme_protocol(SCHEME, |context, request, answer| {
            let (app, window) = (context.app_handle().clone(), context.webview_label().to_owned());
            if answer_is_the_servers(&request) {
                tauri::async_runtime::spawn(async move { answer.respond(server::forward(app, request).await) });
                return;
            }
            if server::is_relayed(request.uri().path()) {
                tauri::async_runtime::spawn(async move { answer.respond(server::relay(app, request).await) });
                return;
            }
            // a reading of the PC takes its time: the window does not wait for it
            tauri::async_runtime::spawn_blocking(move || answer.respond(respond(&app, &window, &request)));
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .manage(drive::Drive::default())
        .manage(folders::Folders::default())
        .manage(ocs::Files::default())
        .manage(comfy::Comfy::default())
        .manage(vault::Open::default())
        .manage(qwen::Desk::default())
        .setup(|app| {
            // the web view makes it on Windows, and nobody on a Mac
            if let Some(folder) = data_folder(app.handle()) {
                std::fs::create_dir_all(folder)?;
            }
            server::start(app.handle())?;
            updates::start(app.handle());
            comfy::start(app.handle());
            apps::start(app.handle());
            ocs::ask_for(app.handle(), ocs::among(std::env::args().skip(1), &std::env::current_dir().unwrap_or_default()));
            let start = format!("{SCHEME}://localhost/").parse()?;
            let _window = open(app.handle(), MAIN, WebviewUrl::CustomProtocol(start), None)?;
            #[cfg(feature = "probe")]
            probe(&_window);
            Ok(())
        })
        .build(context)
        .expect("Lattice could not start")
        .run(|app, event| match event {
            RunEvent::Exit => {
                comfy::finish(app);
                ocs::finish(app);
                updates::finish(app);
            }
            // a Mac says it this way, also to a program that is open already
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => {
                let paths = urls.iter().filter_map(|url| url.to_file_path().ok()).filter_map(|path| path.into_os_string().into_string().ok());
                ocs::ask_for(app, ocs::among(paths, std::path::Path::new("/")));
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_is_a_file_the_server_or_nothing() {
        let files: HashSet<String> = ["/index.html", "/sw.js", "/assets/a.js"].map(String::from).into();
        let file = |name: &str| Answer::File(name.into());
        assert_eq!(answer("/", &files), file("/index.html"));
        assert_eq!(answer("/assets/a.js", &files), file("/assets/a.js"));
        // never the page under another file's name
        assert_eq!(answer("/assets/gone.js", &files), Answer::Missing);
        assert_eq!(answer("/sw.js", &files), Answer::Missing);
        assert_eq!(answer("/api/session", &files), Answer::Server);
        assert_eq!(answer("/program/performance", &files), Answer::Program("performance".into()));
    }

    #[test]
    fn only_lattice_opens_in_the_window() {
        let ours = |url: &str| is_ours(&url.parse().unwrap());
        assert!(ours(&format!("{}/?p=1", os::ORIGIN)));
        assert_eq!(ours("http://lattice.localhost/"), cfg!(windows));
        assert!(ours("lattice://localhost/"));
        assert!(ours("about:blank"));
        assert!(!ours("https://lattice.localhost.example.com/"));
        assert!(!ours("http://localhost:8188/"));
        assert!(!ours("file:///C:/Windows/"));
    }

    #[test]
    fn the_sites_headers_come_along() {
        let policy = site_headers().iter().find(|(name, _)| name == "Content-Security-Policy");
        assert!(policy.is_some_and(|(_, value)| value.starts_with("default-src 'self'")));
    }
}
