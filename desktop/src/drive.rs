//! The folder Google Drive for desktop keeps on this PC (47.9).
//!
//! The page has Drive's own word on every file it wants, checksum included, and
//! asks here for the bytes before downloading them. Nothing is written: a file
//! made here would belong to Google's program, and the site could not see it.
//!
//! Only the folder called Lattice is read, found here and never named by the
//! page, and only after the user said yes.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Url};

use crate::os;

/// What a look round the disks is good for: Google's program may start after this one.
const LOOK_AGAIN: Duration = Duration::from_secs(60);
/// The most that is read at once: the page asks for the rest.
const PIECE: u64 = 8 << 20;

#[derive(Default)]
struct State {
    /// What the user answered, `None` before they did. Read from the disk once.
    chosen: Option<Option<bool>>,
    found: Option<(Instant, Vec<PathBuf>)>,
}

#[derive(Default)]
pub struct Drive(Mutex<State>);

fn state(app: &AppHandle) -> MutexGuard<'_, State> {
    app.state::<Drive>().inner().0.lock().unwrap_or_else(|broken| broken.into_inner())
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    Some(crate::data_folder(app)?.join("drive.json"))
}

fn chosen(app: &AppHandle) -> Option<bool> {
    *state(app).chosen.get_or_insert_with(|| {
        let kept: Value = serde_json::from_str(&fs::read_to_string(file(app)?).ok()?).ok()?;
        kept["use"].as_bool()
    })
}

fn folders(app: &AppHandle) -> Vec<PathBuf> {
    if let Some((_, found)) = state(app).found.as_ref().filter(|(at, _)| at.elapsed() < LOOK_AGAIN) {
        return found.clone();
    }
    let found = look();
    state(app).found = Some((Instant::now(), found.clone()));
    found
}

/// What the page shows: the folder, and whether it is read.
pub fn view(app: &AppHandle) -> Value {
    let folder = folders(app).first().map(|folder| folder.display().to_string());
    json!({ "folder": folder, "use": chosen(app) })
}

pub fn choose(app: &AppHandle, answer: &str) -> Option<Value> {
    let yes = match answer {
        "yes" => true,
        "no" => false,
        _ => return None,
    };
    state(app).chosen = Some(Some(yes));
    if let Some(Err(error)) = file(app).map(|file| fs::write(file, json!({ "use": yes }).to_string())) {
        eprintln!("the choice about Drive's folder was not kept: {error}");
    }
    Some(view(app))
}

/// A piece of a file: `?in=projects&in=Name&in=project.json&size=…&from=…`.
/// Nothing when there is none of that size: the page downloads it instead.
pub fn piece(app: &AppHandle, uri: &str) -> Option<Vec<u8>> {
    if chosen(app) != Some(true) {
        return None;
    }
    let (names, size, from) = asked(uri)?;
    folders(app).iter().find_map(|folder| read(folder, &names, size, from))
}

fn asked(uri: &str) -> Option<(Vec<String>, u64, u64)> {
    let (mut names, mut size, mut from) = (Vec::new(), None, None);
    for (key, value) in Url::parse(uri).ok()?.query_pairs() {
        match &*key {
            "in" => names.push(on_disk(&value)?),
            "size" => size = value.parse().ok(),
            "from" => from = value.parse().ok(),
            _ => {}
        }
    }
    (!names.is_empty()).then_some((names, size?, from?))
}

/// A name as Google's program writes it on a disk. What comes out is one name,
/// never a way to somewhere else.
fn on_disk(name: &str) -> Option<String> {
    let name: String = name.chars().map(os::on_disk).collect();
    (!name.trim_matches(['.', ' ']).is_empty()).then_some(name)
}

fn read(folder: &Path, names: &[String], size: u64, from: u64) -> Option<Vec<u8>> {
    let path = names.iter().fold(folder.to_path_buf(), |path, name| path.join(name));
    let facts = fs::metadata(&path).ok()?;
    if !facts.is_file() || facts.len() != size || from >= size {
        return None;
    }
    let length = PIECE.min(size - from);
    let mut file = File::open(&path).ok()?;
    file.seek(SeekFrom::Start(from)).ok()?;
    let mut bytes = Vec::with_capacity(length as usize);
    file.take(length).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 == length).then_some(bytes)
}

/// Every Lattice folder of a Drive on this PC.
fn look() -> Vec<PathBuf> {
    // a walk brings its own, so that it never meets the real one
    if let Some(folder) = std::env::var_os("LATTICE_DRIVE_FOLDER") {
        return Some(PathBuf::from(folder)).filter(|folder| is_lattices(folder)).into_iter().collect();
    }
    os::drive_roots().iter().flat_map(|root| within(root)).collect()
}

/// "My Drive" has a name in every language: look in all there is.
fn within(root: &Path) -> Vec<PathBuf> {
    let children = fs::read_dir(root).into_iter().flatten().flatten();
    children.filter(|child| os::may_look(&child.file_name())).map(|child| child.path().join("Lattice")).filter(|folder| is_lattices(folder)).collect()
}

/// Its name is a common word: a project in it is what says it is ours.
fn is_lattices(folder: &Path) -> bool {
    let projects = fs::read_dir(folder.join("projects")).into_iter().flatten().flatten();
    projects.into_iter().any(|project| project.path().join("project.json").is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| on_disk(name).expect("a name")).collect()
    }

    #[test]
    fn a_name_is_never_a_way_out() {
        for way in ["", ".", "..", " ", "...", ". ."] {
            assert_eq!(on_disk(way), None, "{way:?}");
        }
        assert!(!on_disk("../../secret").unwrap().contains('/'));
        #[cfg(windows)]
        for (name, kept) in [(r"..\..\secret", ".._.._secret"), ("C:/x", "C__x"), ("a.json:stream", "a.json_stream"), ("Tesi: è finita?", "Tesi_ è finita_")] {
            assert_eq!(on_disk(name).as_deref(), Some(kept));
        }
    }

    #[test]
    fn a_question_is_read_whole_or_not_at_all() {
        let start = "http://lattice.localhost/program/drive/file?";
        let whole = asked(&format!("{start}in=projects&in=Video%20Tesi&in=a.png&size=10&from=8"));
        assert_eq!(whole, Some((names(&["projects", "Video Tesi", "a.png"]), 10, 8)));
        for part in ["size=10&from=0", "in=a&from=0", "in=a&size=x&from=0", "in=..&in=a&size=1&from=0"] {
            assert_eq!(asked(&format!("{start}{part}")), None, "{part}");
        }
    }

    #[test]
    fn it_finds_its_folder_and_reads_only_what_was_asked() {
        let home = std::env::temp_dir().join(format!("lattice-drive-{}", std::process::id()));
        let lattice = home.join("Il mio Drive").join("Lattice");
        let project = lattice.join("projects").join(on_disk("Tesi: uno").unwrap());
        fs::create_dir_all(&project).unwrap();
        fs::create_dir_all(home.join("Other").join("Lattice").join("projects")).unwrap();
        assert!(within(&home).is_empty(), "no project, not ours");
        fs::write(project.join("project.json"), "0123456789").unwrap();
        assert_eq!(within(&home), [lattice.clone()]);

        let file = names(&["projects", "Tesi: uno", "project.json"]);
        assert_eq!(read(&lattice, &file, 10, 0).as_deref(), Some(&b"0123456789"[..]));
        assert_eq!(read(&lattice, &file, 10, 7).as_deref(), Some(&b"789"[..]));
        assert_eq!(read(&lattice, &file, 11, 0), None, "another content");
        assert_eq!(read(&lattice, &file, 10, 10), None, "past the end");
        assert_eq!(read(&lattice, &names(&["projects"]), 0, 0), None, "a folder");
        fs::remove_dir_all(&home).unwrap();
    }
}
