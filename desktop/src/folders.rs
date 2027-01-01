//! The folder on this PC a workspace works in, and the files in it (47.8).
//!
//! The page reaches a folder only after the user picked it in the system's own
//! window, and nothing outside it: every path is resolved, links included, and
//! has to end up inside. It can list, read, and write over a file that is there
//! and has not changed since it was read. It cannot make, rename or delete one.

use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use serde_json::{json, Value};
use tauri::http::{Method, Request, StatusCode};
use tauri::{AppHandle, Manager, Url};

use crate::os::{self, Ask};

/// How many folders the list of recent ones holds.
const RECENT: usize = 8;
/// What the app takes in as one file (`MAX_IMPORT_BYTES`).
const TOO_BIG: u64 = 200 << 20;

/// Which folder each workspace has, and the ones picked lately. Beside the
/// page's data and not in it: a path belongs to this PC, and to be in here is
/// what lets the page in.
#[derive(Clone, Debug, Default, PartialEq)]
struct Kept {
    links: BTreeMap<String, String>,
    recent: Vec<String>,
}

impl Kept {
    fn read(text: &str) -> Self {
        let value: Value = serde_json::from_str(text).unwrap_or_default();
        let text = |value: &Value| value.as_str().map(str::to_owned);
        Self {
            links: value["links"].as_object().into_iter().flatten().filter_map(|(id, path)| Some((id.clone(), text(path)?))).collect(),
            recent: value["recent"].as_array().into_iter().flatten().filter_map(text).collect(),
        }
    }

    fn write(&self) -> String {
        json!({ "links": self.links, "recent": self.recent }).to_string()
    }

    fn knows(&self, path: &str) -> bool {
        self.recent.iter().chain(self.links.values()).any(|known| known == path)
    }

    fn link(&mut self, workspace: &str, path: &str) {
        self.links.insert(workspace.into(), path.into());
        self.recent.retain(|known| known != path);
        self.recent.insert(0, path.into());
        self.recent.truncate(RECENT);
    }

    /// Take a folder off the list. One a workspace still has stays reachable.
    fn forget(&mut self, path: &str) {
        self.recent.retain(|known| known != path);
    }

    fn view(&self) -> Value {
        let folder = |path: &String| {
            let name = Path::new(path).file_name().map_or(path.clone(), |name| name.to_string_lossy().into_owned());
            json!({ "path": path, "name": name, "here": Path::new(path).is_dir() })
        };
        let links: serde_json::Map<String, Value> = self.links.iter().map(|(id, path)| (id.clone(), folder(path))).collect();
        json!({ "links": links, "recent": self.recent.iter().map(folder).collect::<Vec<_>>() })
    }
}

#[derive(Default)]
pub struct Folders(Mutex<Option<Kept>>);

impl Folders {
    fn with<T>(&self, app: &AppHandle, act: impl FnOnce(&mut Kept) -> T) -> T {
        let file = file(app);
        let mut held = self.0.lock().unwrap_or_else(|broken| broken.into_inner());
        let kept = held.get_or_insert_with(|| {
            let text = file.as_ref().and_then(|file| fs::read_to_string(file).ok());
            Kept::read(&text.unwrap_or_default())
        });
        let before = kept.clone();
        let said = act(kept);
        if *kept != before {
            if let Some(Err(error)) = file.map(|file| fs::write(file, kept.write())) {
                eprintln!("the folders were not kept: {error}");
            }
        }
        said
    }
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    Some(crate::data_folder(app)?.join("folders.json"))
}

/// Why a question about a file gets no for an answer.
#[derive(Debug, PartialEq)]
pub enum No {
    /// Not in a folder the user picked.
    Outside,
    Gone,
    /// It is not the file that was read: writing now would undo what somebody else did.
    Changed,
    TooBig,
    /// In use, read-only, a disk that is full: in the system's words.
    Failed(String),
}

impl From<std::io::Error> for No {
    fn from(error: std::io::Error) -> Self {
        match error.kind() {
            ErrorKind::NotFound | ErrorKind::NotADirectory => Self::Gone,
            _ => Self::Failed(error.to_string()),
        }
    }
}

impl No {
    fn status(&self) -> StatusCode {
        match self {
            Self::Outside => StatusCode::FORBIDDEN,
            Self::Gone => StatusCode::GONE,
            Self::Changed => StatusCode::CONFLICT,
            Self::TooBig => StatusCode::PAYLOAD_TOO_LARGE,
            Self::Failed(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}

/// Where a path inside a folder really is.
fn inside(root: &Path, path: &str) -> Result<PathBuf, No> {
    let path = Path::new(path);
    let plain = path.components().all(|part| match part {
        Component::Normal(name) => os::is_a_name(&name.to_string_lossy()),
        _ => false,
    });
    if !plain {
        return Err(No::Outside);
    }
    let root = root.canonicalize()?;
    let real = root.join(path).canonicalize()?;
    if real.starts_with(&root) { Ok(real) } else { Err(No::Outside) }
}

/// What tells one content of a file from the next.
pub fn stamp(facts: &fs::Metadata) -> String {
    let changed = facts.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).unwrap_or_default();
    format!("{}-{}", changed.as_nanos(), facts.len())
}

/// What is in a folder. What Explorer and Finder hide is hidden here too.
fn list(folder: &Path) -> Result<Value, No> {
    let mut found = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let Ok(mut facts) = entry.metadata() else { continue };
        if os::is_hidden(&entry.file_name(), &facts) {
            continue;
        }
        if facts.file_type().is_symlink() {
            let Ok(target) = fs::metadata(entry.path()) else { continue };
            facts = target;
        }
        // a name that is not text could not be asked for again
        let Ok(name) = entry.file_name().into_string() else { continue };
        found.push(json!({ "name": name, "folder": facts.is_dir() }));
    }
    Ok(found.into())
}

fn read(file: &Path) -> Result<(String, Vec<u8>), No> {
    let facts = fs::metadata(file)?;
    if facts.len() > TOO_BIG {
        return Err(No::TooBig);
    }
    // the stamp first: what changes in between is seen as a change, not missed
    Ok((stamp(&facts), fs::read(file)?))
}

/// Write over a file that is still the one that was read. It is written beside
/// and then swapped, so nobody finds half of it.
fn write(file: &Path, seen: &str, bytes: &[u8]) -> Result<String, No> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|broken| broken.into_inner());
    let facts = fs::metadata(file)?;
    if !facts.is_file() || stamp(&facts) != seen {
        return Err(No::Changed);
    }
    if facts.permissions().readonly() {
        return Err(No::Failed("read-only".into()));
    }
    let name = file.file_name().ok_or(No::Outside)?.to_string_lossy();
    let beside = file.with_file_name(format!(".{name}.{}.lattice", std::process::id()));
    let swapped = write_whole(&beside, bytes).and_then(|()| os::swap(file, &beside));
    if swapped.is_err() {
        let _ = fs::remove_file(&beside);
    }
    swapped?;
    Ok(stamp(&fs::metadata(file)?))
}

fn write_whole(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut file = fs::File::create(file)?;
    file.write_all(bytes)?;
    file.sync_all()
}

/// An answer: its status, what it is, and it. A file says which content it is beside its type.
pub type Said = (StatusCode, String, Vec<u8>);

pub fn say(value: &Value) -> Said {
    (StatusCode::OK, "application/json".into(), value.to_string().into_bytes())
}

pub fn refuse(no: &No) -> Said {
    let why = if let No::Failed(why) = no { why.as_str() } else { "" };
    (no.status(), "application/json".into(), json!({ "why": why }).to_string().into_bytes())
}

/// Everything under `/program/folders` and `/program/files`.
pub fn answer(app: &AppHandle, window: &str, name: &str, request: &Request<Vec<u8>>) -> Option<Said> {
    let url = Url::parse(&request.uri().to_string()).ok()?;
    let asked = |key: &str| url.query_pairs().find(|(name, _)| name == key).map(|(_, value)| value.into_owned()).unwrap_or_default();
    let said = match name.split_once('/').unwrap_or((name, "")) {
        ("folders", what) => of_folders(app, window, request.method(), what, asked),
        ("files", what) => of_files(app, request.method(), what, asked, request.body()),
        _ => return None,
    };
    match said {
        Err(no) => Some(refuse(&no)),
        Ok(said) => said,
    }
}

fn of_folders(app: &AppHandle, window: &str, method: &Method, what: &str, asked: impl Fn(&str) -> String) -> Result<Option<Said>, No> {
    let folders = app.state::<Folders>();
    let (workspace, path) = (asked("workspace"), asked("path"));
    match (method, what) {
        (&Method::GET, "") => {}
        (&Method::POST, "pick") if !workspace.is_empty() => {
            let Some(window) = app.get_webview_window(window) else { return Ok(None) };
            if let Some(path) = os::pick(&window, Ask::Folder).map_err(No::Failed)? {
                let path = path.into_os_string().into_string().map_err(|_| No::Failed("its name is not text".into()))?;
                folders.with(app, |kept| kept.link(&workspace, &path));
            }
        }
        // only one that was picked before
        (&Method::POST, "use") if !workspace.is_empty() => folders.with(app, |kept| {
            if !kept.knows(&path) {
                return Err(No::Outside);
            }
            kept.link(&workspace, &path);
            Ok(())
        })?,
        (&Method::POST, "none") => folders.with(app, |kept| drop(kept.links.remove(&workspace))),
        (&Method::POST, "forget") => folders.with(app, |kept| kept.forget(&path)),
        _ => return Ok(None),
    }
    let kept = folders.with(app, |kept| kept.clone());
    Ok(Some(say(&kept.view())))
}

fn of_files(app: &AppHandle, method: &Method, what: &str, asked: impl Fn(&str) -> String, body: &[u8]) -> Result<Option<Said>, No> {
    let (root, path) = (asked("root"), asked("path"));
    if !app.state::<Folders>().with(app, |kept| kept.knows(&root)) {
        return Err(No::Outside);
    }
    let root = Path::new(&root);
    Ok(Some(match (method, what) {
        (&Method::GET, "list") => say(&list(&inside(root, &path)?)?),
        (&Method::GET, "read") => {
            let (stamp, bytes) = read(&inside(root, &path)?)?;
            (StatusCode::OK, format!("application/octet-stream; stamp={stamp}"), bytes)
        }
        (&Method::POST, "write") => say(&json!({ "stamp": write(&inside(root, &path)?, &asked("stamp"), body)? })),
        // many at once, and null for one that is not there
        (&Method::POST, "stamps") => {
            let paths: Vec<Value> = serde_json::from_slice(body).unwrap_or_default();
            let of = |path: &Value| inside(root, path.as_str()?).ok().and_then(|file| fs::metadata(file).ok()).map(|facts| stamp(&facts));
            say(&paths.iter().map(of).collect::<Vec<_>>().into())
        }
        (&Method::POST, "show") => {
            let shown = tauri_plugin_opener::reveal_item_in_dir(plain(&inside(root, &path)?));
            shown.map_err(|error| No::Failed(error.to_string()))?;
            say(&Value::Null)
        }
        _ => return Ok(None),
    }))
}

/// A resolved path as Explorer writes it.
pub fn plain(path: &Path) -> PathBuf {
    let text = path.as_os_str().to_string_lossy();
    match text.strip_prefix(r"\\?\UNC\") {
        Some(rest) => format!(r"\\{rest}").into(),
        None => text.strip_prefix(r"\\?\").map_or_else(|| path.to_owned(), |rest| OsStr::new(rest).into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    /// A folder with a file in it, and a secret beside it.
    fn picked(name: &str) -> PathBuf {
        let around = std::env::temp_dir().join(format!("lattice-folders-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&around);
        fs::create_dir_all(around.join("picked/src")).unwrap();
        fs::write(around.join("picked/src/a.txt"), "one").unwrap();
        fs::write(around.join("secret.txt"), "no").unwrap();
        around.join("picked")
    }

    #[test]
    fn nothing_outside_the_folder_is_reached() {
        let root = picked("outside");
        assert!(inside(&root, "").is_ok());
        assert!(inside(&root, "src/a.txt").is_ok());
        let secret = root.parent().unwrap().join("secret.txt");
        let elsewhere: &[&str] = if cfg!(windows) { &[r"src\..\..\secret.txt", r"\Windows", "C:", "src/a.txt:hidden"] } else { &["/etc"] };
        for path in [&["../secret.txt", "src/../../secret.txt", secret.to_str().unwrap()], elsewhere].concat() {
            assert_eq!(inside(&root, path), Err(No::Outside), "{path}");
        }
        assert_eq!(inside(&root, "src/none.txt"), Err(No::Gone));
        // a junction needs no administrator, and leads out all the same
        #[cfg(windows)]
        assert!(Command::new("cmd").args(["/c", "mklink", "/J"]).arg(root.join("out")).arg(root.parent().unwrap()).output().unwrap().status.success());
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.parent().unwrap(), root.join("out")).unwrap();
        assert_eq!(inside(&root, "out/secret.txt"), Err(No::Outside));
        if cfg!(windows) { fs::remove_dir(root.join("out")) } else { fs::remove_file(root.join("out")) }.unwrap();
        fs::remove_dir_all(root.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_file_is_written_only_over_the_one_that_was_read() {
        let root = picked("write");
        let file = inside(&root, "src/a.txt").unwrap();
        let (seen, bytes) = read(&file).unwrap();
        assert_eq!(bytes, b"one");
        let next = write(&file, &seen, b"two, longer").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"two, longer");
        assert_ne!(seen, next);
        assert_eq!(write(&file, &seen, b"three"), Err(No::Changed));
        assert_eq!(fs::read(&file).unwrap(), b"two, longer");
        // nothing is left beside it, whether it went well or not
        assert_eq!(fs::read_dir(root.join("src")).unwrap().count(), 1);

        let mut rights = fs::metadata(&file).unwrap().permissions();
        rights.set_readonly(true);
        fs::set_permissions(&file, rights.clone()).unwrap();
        assert!(matches!(write(&file, &next, b"three"), Err(No::Failed(_))));
        #[allow(clippy::permissions_set_readonly_false)]
        rights.set_readonly(false);
        fs::set_permissions(&file, rights).unwrap();
        fs::remove_file(&file).unwrap();
        assert_eq!(write(&file, &next, b"three"), Err(No::Gone));
        assert!(!file.exists());
        fs::remove_dir_all(root.parent().unwrap()).unwrap();
    }

    #[test]
    fn what_the_system_hides_is_not_listed() {
        let root = picked("list");
        fs::create_dir(root.join(".git")).unwrap();
        fs::write(root.join("hidden"), "").unwrap();
        fs::write(root.join(".env"), "").unwrap();
        for name in [".git", "hidden"] {
            let (how, mark) = if cfg!(windows) { ("attrib", "+h") } else { ("chflags", "hidden") };
            assert!(Command::new(how).arg(mark).arg(root.join(name)).status().unwrap().success());
        }
        let found = list(&root).unwrap();
        let names: Vec<_> = found.as_array().unwrap().iter().map(|entry| entry["name"].as_str().unwrap()).collect();
        // a dot hides a name from Finder, and not from Explorer
        let seen: &[&str] = if cfg!(windows) { &[".env", "src"] } else { &["src"] };
        assert_eq!(names, seen);
        fs::remove_dir_all(root.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_folder_is_known_while_it_is_listed_or_a_workspace_has_it() {
        let mut kept = Kept::default();
        kept.link("ws_a", r"C:\one");
        for n in 0..RECENT {
            kept.link("ws_b", &format!(r"C:\{n}"));
        }
        assert_eq!(kept.recent.len(), RECENT);
        assert!(kept.knows(r"C:\one") && !kept.recent.contains(&r"C:\one".to_owned()));
        kept.links.remove("ws_a");
        assert!(!kept.knows(r"C:\one"));
        kept.forget(r"C:\7");
        assert!(kept.knows(r"C:\7") && kept.recent[0] == r"C:\6");
        assert_eq!(Kept::read(&kept.write()), kept);
        assert_eq!(Kept::read("not json"), Kept::default());
    }
}
