//! Projects as files: `.ocs`, saved and opened where the user says (47.4,
//! docs/ocs-format.md).
//!
//! The page reaches a file only after the user picked it in the system's own
//! window or opened it from Explorer or Finder. What is in it is the page's to
//! know: here it is bytes, a piece at a time, since a film does not fit in one
//! answer.
//!
//! A file is never written where it is. The new one grows beside it, is put on the
//! disk, and takes its place in one move: if the power goes there is the old file or
//! the new one, and never half of one.

use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde_json::{json, Value};
use tauri::http::{Method, Request, StatusCode};
use tauri::{AppHandle, Manager, Url};

use crate::folders::{plain, refuse, say, stamp, No, Said};
use crate::os::{self, Ask};

const EXT: &str = "ocs";
/// How many files the page may go back to. Far more than it shows: one that falls
/// off could not be saved any more without being picked again.
const KNOWN: usize = 200;
const SHOWN: usize = 10;
/// The most one answer holds. The page asks for 8 MB.
const PIECE: u64 = 16 << 20;
/// What a program that was stopped left beside a file is taken away after this long.
const LEFT_OVER: Duration = Duration::from_secs(60 * 60);

/// The file that is growing beside the one it will replace.
struct Growing {
    file: File,
    beside: PathBuf,
    target: PathBuf,
    /// The content it replaces; nothing when there is no file there yet.
    seen: Option<String>,
    size: u64,
}

#[derive(Default)]
struct Desk {
    /// Picked lately, the last one first. Read from the disk the first time.
    known: Option<Vec<String>>,
    /// Opened from outside, and not yet taken by the page.
    asked: Vec<String>,
    growing: HashMap<u64, Growing>,
    turn: u64,
}

#[derive(Default)]
pub struct Files(Mutex<Desk>);

impl Files {
    fn with<T>(&self, app: &AppHandle, act: impl FnOnce(&mut Desk) -> T) -> T {
        let list = crate::data_folder(app).map(|folder| folder.join("files.json"));
        let mut desk = self.0.lock().unwrap_or_else(|broken| broken.into_inner());
        if desk.known.is_none() {
            let text = list.as_ref().and_then(|list| fs::read_to_string(list).ok()).unwrap_or_default();
            desk.known = Some(serde_json::from_str(&text).unwrap_or_default());
        }
        let before = desk.known.clone();
        let said = act(&mut desk);
        if desk.known != before {
            if let Some(Err(error)) = list.map(|list| fs::write(list, json!(desk.known).to_string())) {
                eprintln!("the list of files was not kept: {error}");
            }
        }
        said
    }
}

impl Desk {
    fn list(&mut self) -> &mut Vec<String> {
        self.known.get_or_insert_default()
    }

    fn knows(&mut self, path: &str) -> Result<PathBuf, No> {
        if self.list().iter().any(|known| known == path) { Ok(path.into()) } else { Err(No::Outside) }
    }

    fn note(&mut self, path: &str) {
        let list = self.list();
        list.retain(|known| known != path);
        list.insert(0, path.into());
        list.truncate(KNOWN);
    }

    /// Begin a file beside `target`, which has to be the one that was seen, or not there.
    fn begin(&mut self, target: PathBuf, seen: Option<String>) -> Result<u64, No> {
        same(&target, seen.as_deref())?;
        // the page was loaded again in the middle of a save, and starts another
        let old: Vec<u64> = self.growing.iter().filter(|(_, job)| job.target == target).map(|(id, _)| *id).collect();
        old.into_iter().for_each(|id| self.give_up(id));
        let name = target.file_name().ok_or(No::Outside)?.to_string_lossy().into_owned();
        sweep(&target, &name);
        self.turn += 1;
        let beside = target.with_file_name(format!(".{name}.{}-{}.lattice", std::process::id(), self.turn));
        let file = File::create(&beside)?;
        self.growing.insert(self.turn, Growing { file, beside, target, seen, size: 0 });
        Ok(self.turn)
    }

    fn grow(&mut self, id: u64, bytes: &[u8]) -> Result<(), No> {
        let job = self.growing.get_mut(&id).ok_or(No::Gone)?;
        let written = job.file.write_all(bytes);
        job.size += bytes.len() as u64;
        if written.is_err() {
            self.give_up(id);
        }
        Ok(written?)
    }

    /// Put it in the other's place, if it is whole and the other is still the one that was seen.
    fn finish(&mut self, id: u64, size: u64) -> Result<String, No> {
        let job = self.growing.remove(&id).ok_or(No::Gone)?;
        let Growing { file, beside, target, seen, size: written } = job;
        let done = (|| {
            if written != size {
                return Err(No::Failed("a piece is missing".into()));
            }
            file.sync_all()?;
            drop(file);
            same(&target, seen.as_deref())?;
            if seen.is_some() { os::swap(&target, &beside)? } else { fs::rename(&beside, &target)? }
            Ok(stamp(&fs::metadata(&target)?))
        })();
        if done.is_err() {
            let _ = fs::remove_file(&beside);
        }
        done
    }

    fn give_up(&mut self, id: u64) {
        if let Some(job) = self.growing.remove(&id) {
            drop(job.file);
            let _ = fs::remove_file(job.beside);
        }
    }
}

/// Whether what is there is what was seen, and can be written over.
fn same(target: &Path, seen: Option<&str>) -> Result<(), No> {
    let facts = match fs::metadata(target) {
        Err(error) if error.kind() == ErrorKind::NotFound && seen.is_none() => return Ok(()),
        facts => facts?,
    };
    if !facts.is_file() || seen != Some(&stamp(&facts)) {
        return Err(No::Changed);
    }
    if facts.permissions().readonly() { Err(No::Failed("read-only".into())) } else { Ok(()) }
}

/// Take away what a save that was cut off left beside a file, long ago enough to be nobody's.
fn sweep(target: &Path, name: &str) {
    let start = format!(".{name}.");
    let left = target.parent().and_then(|folder| fs::read_dir(folder).ok()).into_iter().flatten().flatten().filter(|entry| {
        let file = entry.file_name();
        let middle = file.to_str().and_then(|file| file.strip_prefix(&start)?.strip_suffix(".lattice"));
        let ours = middle.is_some_and(|middle| !middle.is_empty() && middle.bytes().all(|b| b.is_ascii_digit() || b == b'-'));
        let old = || entry.metadata().and_then(|facts| facts.modified()).is_ok_and(|at| SystemTime::now().duration_since(at).is_ok_and(|age| age > LEFT_OVER));
        ours && old()
    });
    for entry in left {
        let _ = fs::remove_file(entry.path());
    }
}

fn is_ocs(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case(EXT))
}

/// A file as the page knows it.
fn view(path: &str) -> Value {
    let facts = fs::metadata(path).ok().filter(fs::Metadata::is_file);
    let name = Path::new(path).file_name().map_or_else(|| path.to_owned(), |name| name.to_string_lossy().into_owned());
    json!({ "path": path, "name": name, "stamp": facts.as_ref().map(stamp), "size": facts.map(|facts| facts.len()) })
}

fn text_of(path: PathBuf) -> Result<String, No> {
    path.into_os_string().into_string().map_err(|_| No::Failed("its name is not text".into()))
}

/// Everything under `/program/ocs`.
pub fn answer(app: &AppHandle, window: &str, name: &str, request: &Request<Vec<u8>>) -> Option<Said> {
    let url = Url::parse(&request.uri().to_string()).ok()?;
    let asked = |key: &str| url.query_pairs().find(|(name, _)| name == key).map(|(_, value)| value.into_owned()).unwrap_or_default();
    match about(app, window, request.method(), name.strip_prefix("ocs")?.trim_start_matches('/'), asked, request.body()) {
        Err(no) => Some(refuse(&no)),
        Ok(said) => said,
    }
}

fn about(app: &AppHandle, window: &str, method: &Method, what: &str, asked: impl Fn(&str) -> String, body: &[u8]) -> Result<Option<Said>, No> {
    let files = app.state::<Files>();
    let path = asked("path");
    let number = |key: &str| asked(key).parse::<u64>().map_err(|_| No::Outside);
    let known = || files.with(app, |desk| desk.knows(&path));
    Ok(Some(match (method, what) {
        (&Method::GET, "") => {
            let recent: Vec<String> = files.with(app, |desk| desk.list().iter().take(SHOWN).cloned().collect());
            say(&recent.iter().map(|path| view(path)).collect::<Vec<_>>().into())
        }
        (&Method::GET, "file") => known().map(|_| say(&view(&path)))?,
        // what was opened from Explorer or Finder: said once
        (&Method::POST, "asked") => {
            let asked = files.with(app, |desk| std::mem::take(&mut desk.asked));
            say(&asked.iter().map(|path| view(path)).collect::<Vec<_>>().into())
        }
        (&Method::POST, "pick" | "place") => {
            let Some(window) = app.get_webview_window(window) else { return Ok(None) };
            let name = asked("name");
            let picked = os::pick(&window, if what == "pick" { Ask::Open } else { Ask::Save(&name) }).map_err(No::Failed)?;
            let Some(mut picked) = picked else { return Ok(Some(say(&Value::Null))) };
            if !is_ocs(&picked) {
                if what == "pick" {
                    return Err(No::Outside);
                }
                // it was asked about the name that was written, and not about this one
                picked.as_mut_os_string().push(format!(".{EXT}"));
                if picked.exists() {
                    return Err(No::Changed);
                }
            }
            let path = text_of(picked)?;
            files.with(app, |desk| desk.note(&path));
            say(&view(&path))
        }
        (&Method::POST, "used") => {
            known()?;
            files.with(app, |desk| desk.note(&path));
            say(&Value::Null)
        }
        (&Method::POST, "forget") => {
            files.with(app, |desk| desk.list().retain(|known| *known != path));
            say(&Value::Null)
        }
        (&Method::POST, "show") => {
            tauri_plugin_opener::reveal_item_in_dir(known()?).map_err(|error| No::Failed(error.to_string()))?;
            say(&Value::Null)
        }
        (&Method::GET, "read") => {
            let bytes = read(&known()?, &asked("stamp"), number("from")?, number("size")?)?;
            (StatusCode::OK, "application/octet-stream".into(), bytes)
        }
        (&Method::POST, "begin") => {
            let target = known()?;
            let seen = Some(asked("stamp")).filter(|stamp| !stamp.is_empty());
            say(&json!({ "id": files.with(app, |desk| desk.begin(target, seen))? }))
        }
        (&Method::POST, "part") => {
            let id = number("id")?;
            files.with(app, |desk| desk.grow(id, body))?;
            say(&Value::Null)
        }
        (&Method::POST, "end") => {
            let (id, size) = (number("id")?, number("size")?);
            say(&json!({ "stamp": files.with(app, |desk| desk.finish(id, size))? }))
        }
        (&Method::POST, "drop") => {
            let id = number("id")?;
            files.with(app, |desk| desk.give_up(id));
            say(&Value::Null)
        }
        _ => return Ok(None),
    }))
}

/// A piece of a file that is still the one the page began to read.
fn read(path: &Path, seen: &str, from: u64, size: u64) -> Result<Vec<u8>, No> {
    let mut file = File::open(path)?;
    if stamp(&file.metadata()?) != seen {
        return Err(No::Changed);
    }
    if size > PIECE {
        return Err(No::TooBig);
    }
    file.seek(SeekFrom::Start(from))?;
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(size).read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// The files among what the program was started with: a double click, or "Open with".
pub fn among(args: impl IntoIterator<Item = String>, from: &Path) -> Vec<PathBuf> {
    let files = args.into_iter().map(|arg| from.join(arg)).filter(|path| is_ocs(path) && path.is_file());
    files.filter_map(|path| path.canonicalize().ok()).map(|path| plain(&path)).collect()
}

/// Hand files to the page, which takes them when it is ready (`src/desktop/ocsFiles.ts`).
pub fn ask_for(app: &AppHandle, paths: Vec<PathBuf>) {
    let paths: Vec<String> = paths.into_iter().filter_map(|path| text_of(path).ok()).collect();
    if paths.is_empty() {
        return;
    }
    app.state::<Files>().with(app, |desk| {
        for path in paths {
            desk.note(&path);
            desk.asked.retain(|asked| *asked != path);
            desk.asked.push(path);
        }
    });
    if let Some(window) = app.get_webview_window(crate::MAIN) {
        let _ = window.eval("window.latticeOpens?.()");
    }
}

/// The program goes: what was being written is not, and the files are as they were.
pub fn finish(app: &AppHandle) {
    let files = app.state::<Files>();
    let mut desk = files.0.lock().unwrap_or_else(|broken| broken.into_inner());
    let ids: Vec<u64> = desk.growing.keys().copied().collect();
    ids.into_iter().for_each(|id| desk.give_up(id));
}

/// The name a save begins with: one the page made, and never a way to another folder.
pub fn file_name(name: &str) -> String {
    let name = Path::new(name).file_name().and_then(OsStr::to_str).unwrap_or_default();
    if !name.is_empty() && os::is_a_name(name) { name.into() } else { format!("Lattice.{EXT}") }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("lattice-ocs-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }
    fn names(folder: &Path) -> Vec<String> {
        fs::read_dir(folder).unwrap().map(|entry| entry.unwrap().file_name().into_string().unwrap()).collect()
    }
    fn seen(file: &Path) -> Option<String> {
        Some(stamp(&fs::metadata(file).unwrap()))
    }

    #[test]
    fn a_save_that_is_cut_off_leaves_the_file_as_it_was() {
        let folder = folder("cut");
        let file = folder.join("a.ocs");
        fs::write(&file, "the old one").unwrap();
        let mut desk = Desk::default();
        let id = desk.begin(file.clone(), seen(&file)).unwrap();
        desk.grow(id, b"half of the new").unwrap();
        // the power goes: nothing more is done, and the old file is whole
        assert_eq!(fs::read(&file).unwrap(), b"the old one");
        // and a save that says it wrote more than it did is not one
        assert!(matches!(desk.finish(id, 100), Err(No::Failed(_))));
        assert_eq!(fs::read(&file).unwrap(), b"the old one");
        assert_eq!(names(&folder), ["a.ocs"]);

        let id = desk.begin(file.clone(), seen(&file)).unwrap();
        desk.grow(id, b"the ").unwrap();
        desk.grow(id, b"new one").unwrap();
        let stamp = desk.finish(id, 11).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"the new one");
        assert_eq!(Some(stamp), seen(&file));
        assert_eq!(names(&folder), ["a.ocs"]);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn nothing_is_written_over_what_somebody_else_wrote() {
        let folder = folder("changed");
        let file = folder.join("a.ocs");
        let mut desk = Desk::default();
        // a new file, where there is none
        let id = desk.begin(file.clone(), None).unwrap();
        desk.grow(id, b"one").unwrap();
        desk.finish(id, 3).unwrap();
        // one that is there, and was not seen
        assert_eq!(desk.begin(file.clone(), None), Err(No::Changed));
        // changed while the new one was being written
        let id = desk.begin(file.clone(), seen(&file)).unwrap();
        desk.grow(id, b"two").unwrap();
        fs::write(&file, "theirs, longer").unwrap();
        assert_eq!(desk.finish(id, 3), Err(No::Changed));
        assert_eq!(fs::read(&file).unwrap(), b"theirs, longer");
        // gone: what was seen is not there any more, and it is not made again by surprise
        let before = seen(&file);
        fs::remove_file(&file).unwrap();
        assert_eq!(desk.begin(file.clone(), before), Err(No::Gone));
        assert!(names(&folder).is_empty());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_what_is_ours_and_old_is_swept_away() {
        let folder = folder("sweep");
        let file = folder.join("a.ocs");
        for name in ["a.ocs", ".a.ocs.12-1.lattice", ".a.ocs.13-1.lattice", ".a.ocs.mine.lattice", ".b.ocs.12-1.lattice"] {
            fs::write(folder.join(name), "x").unwrap();
        }
        let old = SystemTime::now() - 2 * LEFT_OVER;
        for name in [".a.ocs.12-1.lattice", ".a.ocs.mine.lattice", ".b.ocs.12-1.lattice"] {
            File::options().write(true).open(folder.join(name)).unwrap().set_modified(old).unwrap();
        }
        let mut desk = Desk::default();
        let id = desk.begin(file.clone(), seen(&file)).unwrap();
        desk.give_up(id);
        let mut left = names(&folder);
        left.sort();
        assert_eq!(left, [".a.ocs.13-1.lattice", ".a.ocs.mine.lattice", ".b.ocs.12-1.lattice", "a.ocs"]);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_piece_is_of_the_file_it_began_with() {
        let folder = folder("read");
        let file = folder.join("a.ocs");
        fs::write(&file, "0123456789").unwrap();
        let first = seen(&file).unwrap();
        assert_eq!(read(&file, &first, 3, 4).unwrap(), b"3456");
        assert_eq!(read(&file, &first, 8, 100).unwrap(), b"89");
        assert_eq!(read(&file, &first, 0, PIECE + 1), Err(No::TooBig));
        fs::write(&file, "another, longer").unwrap();
        assert_eq!(read(&file, &first, 3, 4), Err(No::Changed));
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_files_of_ours_are_opened_from_outside() {
        let folder = folder("args");
        for name in ["One.OCS", "b.txt"] {
            fs::write(folder.join(name), "x").unwrap();
        }
        let args = ["Lattice.exe", "--flag", "One.OCS", "b.txt", "none.ocs"].map(String::from);
        let found = among(args, &folder);
        assert_eq!(found.len(), 1);
        assert!(found[0].ends_with("One.OCS") && !found[0].to_string_lossy().starts_with(r"\\?\"));
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_file_is_known_after_it_was_picked_and_until_it_is_forgotten() {
        let mut desk = Desk::default();
        assert_eq!(desk.knows("a"), Err(No::Outside));
        desk.note("a");
        for n in 0..KNOWN - 1 {
            desk.note(&n.to_string());
        }
        assert!(desk.knows("a").is_ok());
        desk.note("a");
        desk.note("one more");
        assert!(desk.knows("a").is_ok() && desk.knows("0").is_err());
    }

    #[test]
    fn a_name_that_begins_a_save_is_only_a_name() {
        assert_eq!(file_name("Spring 2027.ocs"), "Spring 2027.ocs");
        assert_eq!(file_name("../../x.ocs"), "x.ocs");
        assert_eq!(file_name(""), "Lattice.ocs");
    }
}
