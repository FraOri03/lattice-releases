//! The ComfyUI of this PC, started and stopped by Lattice (47.10).
//!
//! Comfy Desktop writes down where it put ComfyUI and how it starts it; Lattice
//! starts it the same way, with the user's models, custom nodes and folders, only
//! out of sight. One that is open already is worked with as it is and never
//! stopped. Whichever it is, the page reaches it through `door`.
//!
//! Nothing of this happens before the user said yes.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::http::{Method, Request};
use tauri::{AppHandle, Manager, Url};
use crate::door::{self, Behind};
use crate::models::Models;
use crate::os::{self, Job};

/// Left alone this long, it gives the memory and the graphics card back.
const IDLE: Duration = Duration::from_secs(10 * 60);
const LOOK: Duration = Duration::from_secs(5);
/// Where one that is open is looked for, besides where Comfy Desktop says: ComfyUI's own, and the first Comfy Desktop's.
const USUAL: [u16; 2] = [8188, 8000];

/// A ComfyUI on the disk, and how it is started.
#[derive(Clone, Debug, PartialEq)]
struct Install {
    id: String,
    name: String,
    root: PathBuf,
    main: PathBuf,
    python: PathBuf,
    args: Vec<String>,
    /// Folders of models, the one new ones go in first.
    models: Vec<PathBuf>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Phase {
    #[default]
    Stopped,
    Starting,
    Running,
    /// Stopped by itself, to start again by itself.
    Asleep,
    /// Somebody else's, open already.
    Outside,
    Failed,
}

impl Phase {
    fn name(self) -> &'static str {
        match self {
            Phase::Stopped => "stopped",
            Phase::Starting => "starting",
            Phase::Running => "running",
            Phase::Asleep => "asleep",
            Phase::Outside => "outside",
            Phase::Failed => "failed",
        }
    }
    fn is_up(self) -> bool {
        matches!(self, Phase::Running | Phase::Outside)
    }
}

/// What the user chose, kept beside the page's data.
#[derive(Clone, Debug, Default, PartialEq)]
struct Kept {
    /// `None` before there was an answer.
    use_it: Option<bool>,
    /// Which one, when there are more.
    id: Option<String>,
    /// A folder picked by hand.
    folder: Option<PathBuf>,
}

impl Kept {
    fn read(text: &str) -> Self {
        let value: Value = serde_json::from_str(text).unwrap_or_default();
        let text = |key: &str| value[key].as_str().map(str::to_owned);
        Self { use_it: value["use"].as_bool(), id: text("id"), folder: text("folder").map(PathBuf::from) }
    }
    fn write(&self) -> String {
        json!({ "use": self.use_it, "id": self.id, "folder": self.folder }).to_string()
    }
}

struct State {
    kept: Option<Kept>,
    phase: Phase,
    /// Where it listens, or will.
    port: u16,
    /// Which start this is, for whoever watches over an earlier one to leave.
    turn: u64,
    job: Option<Job>,
    why: String,
    door: Option<u16>,
    following: usize,
    used: Instant,
}

pub struct Comfy {
    state: Mutex<State>,
    /// Held by whoever is starting it: two that ask at once start one.
    waking: Mutex<()>,
    models: Models,
}

impl Default for Comfy {
    fn default() -> Self {
        let state = State { kept: None, phase: Phase::Stopped, port: 0, turn: 0, job: None, why: String::new(), door: None, following: 0, used: Instant::now() };
        Self { state: Mutex::new(state), waking: Mutex::default(), models: Models::default() }
    }
}

fn state(app: &AppHandle) -> MutexGuard<'_, State> {
    app.state::<Comfy>().inner().state.lock().unwrap_or_else(|broken| broken.into_inner())
}

fn file(app: &AppHandle, name: &str) -> Option<PathBuf> {
    Some(crate::data_folder(app)?.join(name))
}

fn kept(app: &AppHandle) -> Kept {
    let read = || Kept::read(&file(app, "comfy.json").and_then(|file| fs::read_to_string(file).ok()).unwrap_or_default());
    state(app).kept.get_or_insert_with(read).clone()
}

fn choose(app: &AppHandle, change: impl FnOnce(&mut Kept)) {
    let mut now = kept(app);
    change(&mut now);
    if let Some(Err(error)) = file(app, "comfy.json").map(|file| fs::write(file, now.write())) {
        eprintln!("the choice about ComfyUI was not kept: {error}");
    }
    state(app).kept = Some(now);
}

/* ---------------- what the page asks ---------------- */

pub fn answer(app: &AppHandle, window: &str, name: &str, request: &Request<Vec<u8>>) -> Option<Value> {
    let url = Url::parse(&request.uri().to_string()).ok()?;
    let asked = |key: &str| url.query_pairs().find(|(name, _)| name == key).map(|(_, value)| value.into_owned());
    match (request.method(), name) {
        (&Method::GET, "comfy") => {}
        (&Method::POST, "comfy/yes") => {
            choose(app, |kept| kept.use_it = Some(true));
            open_the_door(app);
        }
        (&Method::POST, "comfy/no") => {
            choose(app, |kept| kept.use_it = Some(false));
            rest(app, Phase::Stopped);
        }
        (&Method::POST, "comfy/wake") => wake(app),
        (&Method::POST, "comfy/stop") => rest(app, Phase::Stopped),
        (&Method::POST, "comfy/choose") => {
            let id = asked("id")?;
            choose(app, |kept| kept.id = Some(id));
            rest(app, Phase::Stopped);
        }
        (&Method::POST, "comfy/pick") => {
            let picked = os::pick(&app.get_webview_window(window)?, os::Ask::Folder).ok()?;
            let Some(folder) = picked else { return Some(view(app)) };
            if in_folder(&folder).is_none() {
                return Some(json!({ "none": folder }));
            }
            choose(app, |kept| (kept.folder, kept.id) = (Some(folder.clone()), Some(id_of(&folder))));
            rest(app, Phase::Stopped);
        }
        (&Method::POST, "comfy/bring") => {
            let folder = chosen(app)?.models.first()?.clone();
            let done = app.clone();
            app.state::<Comfy>().models.bring(&asked("name")?, &folder, move || tell(&done))?;
        }
        (&Method::POST, "comfy/cancel") => app.state::<Comfy>().models.cancel(&asked("name")?),
        _ => return None,
    }
    Some(view(app))
}

fn view(app: &AppHandle) -> Value {
    let (kept, all) = (kept(app), installs(app));
    let one = pick_of(&all, &kept).cloned();
    let models = one.as_ref().map(|one| app.state::<Comfy>().models.view(&one.models));
    let now = state(app);
    json!({
        "use": kept.use_it,
        "address": now.door.filter(|_| kept.use_it == Some(true)).map(|port| format!("http://127.0.0.1:{port}")),
        "phase": now.phase.name(),
        "why": now.why,
        "found": all.iter().map(|one| json!({ "id": one.id, "name": one.name, "path": one.root })).collect::<Vec<_>>(),
        "chosen": one.as_ref().map(|one| &one.id),
        "folder": one.as_ref().and_then(|one| one.models.first()),
        "models": models,
    })
}

/// Tell every page that something changed.
fn tell(app: &AppHandle) {
    for window in app.webview_windows().into_values() {
        let _ = window.eval("dispatchEvent(new Event('lattice-comfy'))");
    }
}

/* ---------------- where it is ---------------- */

fn installs(app: &AppHandle) -> Vec<Install> {
    // a walk brings its own, so that it never meets the real one
    let desktop = match std::env::var_os("LATTICE_COMFY_DESKTOP") {
        Some(folder) => Some(PathBuf::from(folder)),
        None => os::comfy_desktop(),
    };
    let mut all = desktop.map(|folder| of_comfy_desktop(&folder)).unwrap_or_default();
    if let Some(one) = kept(app).folder.as_deref().and_then(in_folder) {
        if !all.iter().any(|known| known.main == one.main) {
            all.push(one);
        }
    }
    all
}

fn pick_of<'a>(all: &'a [Install], kept: &Kept) -> Option<&'a Install> {
    all.iter().find(|one| Some(&one.id) == kept.id.as_ref()).or_else(|| all.first())
}

fn chosen(app: &AppHandle) -> Option<Install> {
    pick_of(&installs(app), &kept(app)).cloned()
}

/// What Comfy Desktop put on this PC, the one it opened last first.
fn of_comfy_desktop(folder: &Path) -> Vec<Install> {
    let read = |name: &str| fs::read(folder.join(name)).ok().and_then(|text| serde_json::from_slice::<Value>(&text).ok()).unwrap_or_default();
    let (list, settings) = (read("installations.json"), read("settings.json"));
    let shared = |key: &str| settings[key].as_str().map(PathBuf::from).filter(|folder| folder.is_dir());
    let mut found: Vec<(u64, Install)> = Vec::new();
    for one in list.as_array().into_iter().flatten() {
        let (Some(id), Some(root)) = (one["id"].as_str(), one["installPath"].as_str().map(PathBuf::from)) else { continue };
        let Some((main, python)) = started_with(&root) else { continue };
        let mut args = words(one["launchArgs"].as_str().unwrap_or_default());
        let mut add = |flag: &str, path: PathBuf| args.extend([flag.to_owned(), path.display().to_string()]);
        let paths = folder.join("instance-model-paths").join(format!("{id}.yaml"));
        let mut models = vec![main.with_file_name("models")];
        if paths.is_file() {
            add("--extra-model-paths-config", paths);
            let shared = settings["modelsDirs"].as_array().into_iter().flatten().filter_map(|folder| folder.as_str().map(PathBuf::from));
            models.splice(0..0, shared.filter(|folder| folder.is_dir()));
        }
        for (flag, key) in [("--input-directory", "inputDir"), ("--output-directory", "outputDir")] {
            if let Some(folder) = shared(key) {
                add(flag, folder);
            }
        }
        let name = one["name"].as_str().unwrap_or("ComfyUI").to_owned();
        let last = one["lastLaunchedAt"].as_u64().unwrap_or(0);
        found.push((last, Install { id: id.into(), name, root, main, python, args, models }));
    }
    found.sort_by_key(|(last, _)| std::cmp::Reverse(*last));
    found.into_iter().map(|(_, one)| one).collect()
}

/// A folder picked by hand: ComfyUI's own, or the one the portable version comes in.
fn in_folder(folder: &Path) -> Option<Install> {
    let (main, python) = started_with(folder)?;
    let name = folder.file_name().map_or("ComfyUI".into(), |name| name.to_string_lossy().into_owned());
    let models = vec![main.with_file_name("models")];
    Some(Install { id: id_of(folder), name, root: folder.into(), main, python, args: Vec::new(), models })
}

fn id_of(folder: &Path) -> String {
    format!("folder:{}", folder.display())
}

/// ComfyUI's program in a folder, and the Python that was put there for it.
fn started_with(root: &Path) -> Option<(PathBuf, PathBuf)> {
    let is_comfy = |main: &PathBuf| main.is_file() && main.with_file_name("comfy").is_dir();
    let main = [root.join("ComfyUI").join("main.py"), root.join("main.py")].into_iter().find(is_comfy)?;
    let beside = main.parent()?;
    let in_venv = [".venv", "venv", ".env", "env"].map(|name| beside.join(name).join(os::PYTHON[0]));
    let of_root = ["python_embeded", "standalone-env"].map(|name| root.join(name).join(os::PYTHON[1]));
    let python = in_venv.into_iter().chain(of_root).find(|python| python.is_file())?;
    Some((main, python))
}

/// A line of arguments as they were typed, quotes included.
fn words(line: &str) -> Vec<String> {
    let (mut all, mut word, mut quoted) = (Vec::new(), None::<String>, false);
    for letter in line.chars() {
        match letter {
            '"' => {
                quoted = !quoted;
                word.get_or_insert_default();
            }
            letter if letter.is_whitespace() && !quoted => all.extend(word.take()),
            letter => word.get_or_insert_default().push(letter),
        }
    }
    all.extend(word);
    all
}

/// Its own arguments, but where it listens and to whom, which here is Lattice's business.
fn without_the_address(args: &[String]) -> Vec<String> {
    const OURS: [&str; 8] =
        ["--port", "--listen", "--enable-cors-header", "--auto-launch", "--disable-auto-launch", "--windows-standalone-build", "--tls-keyfile", "--tls-certfile"];
    let mut dropping = false;
    let keep = |word: &&String| {
        if word.starts_with("--") {
            dropping = OURS.contains(&word.split('=').next().unwrap_or(word));
        }
        !dropping
    };
    args.iter().filter(keep).cloned().collect()
}

/* ---------------- one that is open already ---------------- */

/// The port of a ComfyUI somebody else started.
fn outside(args: &[String]) -> Option<u16> {
    let theirs = args.iter().position(|word| word == "--port").and_then(|at| args.get(at + 1)?.parse().ok());
    // Comfy Desktop leaves a file named after the port each one has
    let folder = os::comfy_desktop().map(|folder| folder.join("port-locks"));
    let named = folder.into_iter().filter_map(|folder| fs::read_dir(folder).ok()).flatten().flatten();
    let named = named.filter_map(|file| file.file_name().to_string_lossy().chars().filter(char::is_ascii_digit).collect::<String>().parse().ok());
    let mut ports: Vec<u16> = theirs.into_iter().chain(named).chain(USUAL).collect();
    if let Ok(only) = std::env::var("LATTICE_COMFY_PORT") {
        ports = only.parse().into_iter().collect();
    }
    ports.into_iter().find(|port| is_comfy(*port))
}

/// Whether it is ComfyUI that answers there: it says what system it runs on, and with which devices.
fn is_comfy(port: u16) -> bool {
    asks(port, "/system_stats").is_some_and(|said| said["system"].is_object() && said["devices"].is_array())
}

/// Whether it has something to do. One that does not say is not disturbed.
fn is_busy(port: u16) -> bool {
    let waits = |said: &Value, list: &str| said[list].as_array().is_none_or(|list| !list.is_empty());
    asks(port, "/queue").is_none_or(|said| waits(&said, "queue_running") || waits(&said, "queue_pending"))
}

fn asks(port: u16, path: &str) -> Option<Value> {
    let mut comfy = door::knock(port).ok()?;
    comfy.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    // the old protocol, which answers in one piece and hangs up
    write!(comfy, "GET {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\n\r\n").ok()?;
    let mut said = Vec::new();
    comfy.take(8 << 20).read_to_end(&mut said).ok()?;
    let body = said.windows(4).position(|end| end == b"\r\n\r\n")? + 4;
    serde_json::from_slice(&said[body..]).ok()
}

/* ---------------- starting and stopping ---------------- */

/// The program is up: if the user said yes some other day, the page finds its address ready.
pub fn start(app: &AppHandle) {
    if kept(app).use_it == Some(true) {
        open_the_door(app);
    }
}

struct Room(AppHandle);

impl Behind for Room {
    fn port(&self) -> Option<u16> {
        let now = state(&self.0);
        now.phase.is_up().then_some(now.port)
    }
    fn gone(&self, port: u16) {
        let mut now = state(&self.0);
        // ours is watched over; the other one was closed by whoever opened it
        if now.phase == Phase::Outside && now.port == port {
            now.phase = Phase::Stopped;
            drop(now);
            tell(&self.0);
        }
    }
    fn used(&self, following: bool) {
        let mut now = state(&self.0);
        now.used = Instant::now();
        if following {
            now.following += 1;
        }
    }
    fn left(&self) {
        let mut now = state(&self.0);
        now.used = Instant::now();
        now.following = now.following.saturating_sub(1);
    }
}

fn open_the_door(app: &AppHandle) {
    let mut now = state(app);
    if now.door.is_none() {
        now.door = door::open(Arc::new(Room(app.clone()))).inspect_err(|error| eprintln!("no way to ComfyUI: {error}")).ok();
    }
}

/// Have one at hand: the one that is open, or this program's own. It says at once
/// that it is starting, and the page is told when it is there.
fn wake(app: &AppHandle) {
    let comfy = app.state::<Comfy>();
    let _one = comfy.waking.lock().unwrap_or_else(|broken| broken.into_inner());
    // one look for both: two in a line would wait for each other
    let (phase, port) = {
        let now = state(app);
        (now.phase, now.port)
    };
    if kept(app).use_it != Some(true) || matches!(phase, Phase::Starting | Phase::Running) || (phase == Phase::Outside && is_comfy(port)) {
        return;
    }
    let one = chosen(app);
    if let Some(port) = outside(one.as_ref().map_or(&[], |one| &one.args)) {
        let mut now = state(app);
        (now.phase, now.port, now.why) = (Phase::Outside, port, String::new());
        drop(now);
        tell(app);
        return;
    }
    let Some(one) = one else {
        state(app).phase = Phase::Stopped;
        return;
    };
    let log = file(app, "comfy.log");
    let started = free_port().and_then(|port| Ok((port, launch(&one, port, log.as_deref())?)));
    let mut now = state(app);
    now.turn += 1;
    match started {
        Ok((port, job)) => {
            (now.phase, now.port, now.why, now.job) = (Phase::Starting, port, String::new(), Some(job));
            (now.used, now.following) = (Instant::now(), 0);
            let (app, turn) = (app.clone(), now.turn);
            std::thread::spawn(move || watch(&app, turn, port, log.as_deref()));
        }
        Err(error) => (now.phase, now.why) = (Phase::Failed, error.to_string()),
    }
    drop(now);
    tell(app);
}

/// Stop ours, if it is ours; one that was open already is only let go.
fn rest(app: &AppHandle, as_: Phase) {
    let mut now = state(app);
    now.turn += 1;
    (now.phase, now.why, now.following) = (as_, String::new(), 0);
    // what was started ends with its job
    let job = now.job.take();
    drop(now);
    drop(job);
    tell(app);
}

/// The program ends, and what it started with it.
pub fn finish(app: &AppHandle) {
    state(app).job = None;
}

/// Say when it answers, when it ended by itself, and when nobody needs it any more.
fn watch(app: &AppHandle, turn: u64, port: u16, log: Option<&Path>) {
    loop {
        let starting = state(app).phase == Phase::Starting;
        std::thread::sleep(if starting { Duration::from_millis(500) } else { LOOK });
        let answers = starting && is_comfy(port);
        let mut now = state(app);
        if now.turn != turn {
            return;
        }
        if now.job.as_ref().is_none_or(|job| !job.is_alive()) {
            now.job = None;
            now.turn += 1;
            (now.phase, now.why) = (Phase::Failed, log.map(last_words).unwrap_or_default());
            drop(now);
            tell(app);
            return;
        }
        if answers {
            (now.phase, now.used) = (Phase::Running, Instant::now());
            drop(now);
            tell(app);
            continue;
        }
        let idle = now.phase == Phase::Running && now.following == 0 && now.used.elapsed() > idle_after();
        drop(now);
        // work somebody left it with is finished first
        if idle && !is_busy(port) {
            rest(app, Phase::Asleep);
            return;
        }
    }
}

fn idle_after() -> Duration {
    std::env::var("LATTICE_COMFY_IDLE").ok().and_then(|seconds| seconds.parse().ok()).map_or(IDLE, Duration::from_secs)
}

fn free_port() -> std::io::Result<u16> {
    Ok(TcpListener::bind("127.0.0.1:0")?.local_addr()?.port())
}

fn launch(one: &Install, port: u16, log: Option<&Path>) -> std::io::Result<Job> {
    let said = |log: &Path| -> std::io::Result<(Stdio, Stdio)> {
        let file = File::create(log)?;
        Ok((file.try_clone()?.into(), file.into()))
    };
    let (out, err) = log.map_or_else(|| Ok((Stdio::null(), Stdio::null())), said)?;
    let mut command = Command::new(&one.python);
    command
        .current_dir(&one.root)
        .arg("-s")
        .arg(&one.main)
        .args(without_the_address(&one.args))
        .args(["--listen", "127.0.0.1", "--port", &port.to_string(), "--disable-auto-launch"])
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUNBUFFERED", "1")
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err);
    Job::start(&mut command)
}

/// The last thing it said, which in Python is what went wrong.
fn last_words(log: &Path) -> String {
    let text = String::from_utf8_lossy(&fs::read(log).unwrap_or_default()).into_owned();
    text.lines().rev().map(str::trim).find(|line| !line.is_empty()).unwrap_or_default().chars().take(300).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str, files: &[&str]) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("lattice-comfy-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        for file in files {
            fs::create_dir_all(folder.join(file).parent().unwrap()).unwrap();
            fs::write(folder.join(file), "").unwrap();
        }
        folder
    }

    #[test]
    fn it_is_started_as_comfy_desktop_does_but_for_where_it_listens() {
        let args = words(r#"--enable-manager --port 8189 --enable-cors-header https://lattice-apps.com --listen --preview-method auto --front-end-root "C:\my files" --port=1"#);
        assert_eq!(args[7..], ["auto", "--front-end-root", r"C:\my files", "--port=1"]);
        assert_eq!(without_the_address(&args), ["--enable-manager", "--preview-method", "auto", "--front-end-root", r"C:\my files"]);
        assert_eq!(words(r#"  a  "" "#), ["a", ""]);
    }

    #[test]
    fn comfy_desktops_list_is_read() {
        let [whole, own, second] = [("one/standalone-env", 1), ("one/ComfyUI/.venv", 0), ("two/venv", 0)].map(|(at, which)| format!("{at}/{}", os::PYTHON[which]));
        let desktop = folder(
            "desktop",
            &["one/ComfyUI/main.py", "one/ComfyUI/comfy/x", &whole, &own, "two/main.py", "two/comfy/x", &second, "gone/readme", "models/x", "out/x", "instance-model-paths/a.yaml"],
        );
        let at = |path: &str| desktop.join(path);
        let list = json!([
            { "id": "b", "name": "Two", "installPath": at("two"), "lastLaunchedAt": 1 },
            { "id": "a", "name": "One", "installPath": at("one"), "lastLaunchedAt": 2, "launchArgs": "--enable-manager" },
            { "id": "c", "name": "Not finished", "installPath": at("gone") },
            { "id": "cloud", "name": "Comfy Cloud", "sourceId": "cloud" },
        ]);
        fs::write(at("installations.json"), list.to_string()).unwrap();
        fs::write(at("settings.json"), json!({ "modelsDirs": [at("models")], "outputDir": at("out"), "inputDir": at("none") }).to_string()).unwrap();
        let found = of_comfy_desktop(&desktop);
        assert_eq!(found.iter().map(|one| one.name.as_str()).collect::<Vec<_>>(), ["One", "Two"]);
        let text = |path: &str| at(path).display().to_string();
        assert_eq!(found[0].python, at(&own));
        let paths = desktop.join("instance-model-paths").join("a.yaml").display().to_string();
        assert_eq!(found[0].args, ["--enable-manager", "--extra-model-paths-config", &paths, "--output-directory", &text("out")]);
        assert_eq!(found[0].models, [at("models"), at("one/ComfyUI/models")]);
        assert_eq!(found[1].models, [at("two/models")], "its own folder alone, without the shared ones");

        assert_eq!(pick_of(&found, &Kept::default()).unwrap().id, "a");
        assert_eq!(pick_of(&found, &Kept { id: Some("b".into()), ..Kept::default() }).unwrap().id, "b");
        assert!(in_folder(&at("two")).is_some() && in_folder(&at("gone")).is_none());
        fs::remove_dir_all(&desktop).unwrap();
    }

    #[test]
    fn a_choice_is_kept() {
        let kept = Kept { use_it: Some(true), id: Some("a".into()), folder: Some(r"C:\ComfyUI".into()) };
        assert_eq!(Kept::read(&kept.write()), kept);
        assert_eq!(Kept::read("not json"), Kept::default());
    }

    #[test]
    fn what_went_wrong_is_the_last_thing_said() {
        let folder = folder("log", &["comfy.log"]);
        let log = folder.join("comfy.log");
        fs::write(&log, "Traceback:\n  File x\nModuleNotFoundError: No module named 'torch'\n\n").unwrap();
        assert_eq!(last_words(&log), "ModuleNotFoundError: No module named 'torch'");
        assert_eq!(last_words(&folder.join("none")), "");
        fs::remove_dir_all(&folder).unwrap();
    }
}
