//! What the program asks of macOS. `windows.rs` answers the same questions there.

use std::ffi::{CString, OsStr};
use std::fs;
use std::os::macos::fs::MetadataExt;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use objc2_app_kit::NSWorkspace;
use objc2_foundation::{NSString, NSURL};
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use security_framework::passwords::{get_generic_password, set_generic_password};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::webview::DownloadEvent;
use tauri::{AppHandle, Manager, WebviewWindow, WebviewWindowBuilder, Wry};

/// The address of the page. The vault belongs to it: it can never change.
pub const ORIGIN: &str = "lattice://localhost";
/// What the server is told this is. Every browser says "Intel", on any Mac.
pub const AGENT: &str = "Macintosh; Intel Mac OS X 10_15_7";

/// In a program WebKit does nothing at `window.close()` and `window.print()`: the
/// page asks for them here instead. What it asks for stays in the page (`asked`).
pub const SCRIPT: &str = "if (/^(blob:)?lattice:/.test(location.href) || location.href === 'about:blank') {
  const ask = (what) => {
    (window.latticeAsks ??= []).push(what)
    void fetch('lattice://localhost/program/window', { method: 'POST', headers: { 'x-lattice-program': '1' } }).catch(() => {})
  }
  window.close = () => ask('close')
  window.print = () => ask('print')
}";

/// Do what a page asked of its window. WebKit answers a window in the name of the one
/// that opened it, so a request does not say whose it is: each page is asked. Taken
/// at its word, the request of a small window would close the whole program.
pub fn asked(app: &AppHandle, patience: Duration) {
    let late = Instant::now() + patience;
    while Instant::now() < late {
        for window in app.webview_windows().into_values() {
            let (told, heard) = std::sync::mpsc::channel();
            let _ = window.eval_with_callback("window.latticeAsks?.shift() ?? null", move |what| drop(told.send(what)));
            match heard.recv_timeout(Duration::from_secs(1)).as_deref() {
                Ok(r#""close""#) => return crate::end(&window),
                Ok(r#""print""#) => return drop(window.print()),
                _ => {}
            }
        }
        // a page that is not there yet has no answer
        std::thread::sleep(Duration::from_millis(100));
    }
}

/* ---------------- windows ---------------- */

const QUIT: &str = "quit";

/// The menu bar. A Mac needs it: Cmd+C and the others are its entries.
pub fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let line = || PredefinedMenuItem::separator(app);
    // the system's own would end the program without leaving the page first
    let quit = MenuItem::with_id(app, QUIT, "Quit Lattice", true, Some("Cmd+Q"))?;
    let lattice = Submenu::with_items(app, "Lattice", true, &[
        &PredefinedMenuItem::about(app, None, None)?,
        &line()?,
        &PredefinedMenuItem::services(app, None)?,
        &line()?,
        &PredefinedMenuItem::hide(app, None)?,
        &PredefinedMenuItem::hide_others(app, None)?,
        &PredefinedMenuItem::show_all(app, None)?,
        &line()?,
        &quit,
    ])?;
    let edit = Submenu::with_items(app, "Edit", true, &[
        &PredefinedMenuItem::undo(app, None)?,
        &PredefinedMenuItem::redo(app, None)?,
        &line()?,
        &PredefinedMenuItem::cut(app, None)?,
        &PredefinedMenuItem::copy(app, None)?,
        &PredefinedMenuItem::paste(app, None)?,
        &PredefinedMenuItem::select_all(app, None)?,
    ])?;
    let window = Submenu::with_items(app, "Window", true, &[
        &PredefinedMenuItem::minimize(app, None)?,
        &PredefinedMenuItem::maximize(app, None)?,
        &PredefinedMenuItem::fullscreen(app, None)?,
        &line()?,
        &PredefinedMenuItem::close_window(app, None)?,
    ])?;
    Menu::with_items(app, &[&lattice, &edit, &window])
}

/// Quitting is closing the main window: its page is left first.
pub fn pressed(app: &AppHandle, entry: &str) {
    if entry == QUIT {
        match app.get_webview_window(crate::MAIN) {
            Some(window) => drop(window.close()),
            None => app.exit(0),
        }
    }
}

/// WebKit throws a download away unless somebody takes it. It goes in Downloads,
/// and Finder shows it: nothing else would say that it is there.
pub fn prepare(builder: WebviewWindowBuilder<'_, Wry, AppHandle>) -> WebviewWindowBuilder<'_, Wry, AppHandle> {
    let going: Mutex<Vec<(String, PathBuf)>> = Mutex::default();
    builder.on_download(move |_, event| {
        let mut going = going.lock().unwrap_or_else(|broken| broken.into_inner());
        match event {
            DownloadEvent::Requested { url, destination } => going.push((url.to_string(), destination.clone())),
            DownloadEvent::Finished { url, success, .. } => {
                if let Some(at) = going.iter().position(|(from, _)| *from == url.as_str()) {
                    let (_, file) = going.remove(at);
                    if !success {
                        eprintln!("a file was not saved: {}", file.display());
                    } else if let Err(error) = tauri_plugin_opener::reveal_item_in_dir(&file) {
                        eprintln!("the file is in Downloads, and Finder did not open: {error}");
                    }
                }
            }
            _ => {}
        }
        true
    })
}

pub fn dress(_window: &WebviewWindow) -> tauri::Result<()> {
    Ok(())
}

/// WebKit keeps nothing of what is typed in the fields of a program.
pub fn forget_typed(_window: &WebviewWindow, _patience: Duration) -> bool {
    true
}

/// Open Lattice again once this one is gone: only one runs at a time.
pub fn open_again() {
    let Some(app) = std::env::current_exe().ok().and_then(|exe| {
        exe.ancestors().find(|path| path.extension() == Some(OsStr::new("app"))).map(Path::to_owned)
    }) else {
        return;
    };
    let when_gone = r#"while kill -0 "$0" 2>/dev/null; do sleep 0.1; done; open "$1""#;
    if let Err(error) = Command::new("/bin/sh").args(["-c", when_gone, &std::process::id().to_string()]).arg(app).spawn() {
        eprintln!("Lattice does not open again by itself: {error}");
    }
}

/* ---------------- secrets ---------------- */

/// macOS asks the user before it gives a program what another one made, and the call waits for
/// the answer. The tests and the walk are other programs: each has a key of its own.
const SERVICE: &str = if cfg!(test) {
    "LatticeTests"
} else if cfg!(feature = "probe") {
    "LatticeWalk"
} else {
    "Lattice"
};
const ACCOUNT: &str = "This Mac";
/// `errSecItemNotFound`
const NOT_THERE: i32 = -25300;

/// The one key the Keychain keeps for Lattice, made the first time something is sealed.
/// One the user did not allow to be read is not replaced: what it sealed would be lost.
fn key(make: bool) -> Option<LessSafeKey> {
    static READ: Mutex<Option<[u8; 32]>> = Mutex::new(None);
    let mut read = READ.lock().unwrap_or_else(|broken| broken.into_inner());
    if read.is_none() {
        *read = Some(match get_generic_password(SERVICE, ACCOUNT) {
            Ok(kept) => kept.try_into().ok()?,
            Err(error) if error.code() == NOT_THERE && make => {
                let mut new = [0; 32];
                getrandom::fill(&mut new).ok()?;
                set_generic_password(SERVICE, ACCOUNT, &new).ok()?;
                new
            }
            Err(error) => {
                eprintln!("the Keychain gave no key: {error}");
                return None;
            }
        });
    }
    Some(LessSafeKey::new(UnboundKey::new(&AES_256_GCM, read.as_ref()?).ok()?))
}

/// Encrypt for this user of this Mac, or read back what was. `bound` has to be the same both times.
pub fn sealed(bytes: &[u8], bound: &[u8], seal: bool) -> Option<Vec<u8>> {
    let key = key(seal)?;
    if seal {
        let mut nonce = [0; NONCE_LEN];
        getrandom::fill(&mut nonce).ok()?;
        let mut kept = bytes.to_vec();
        key.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(bound), &mut kept).ok()?;
        return Some([&nonce[..], &kept].concat());
    }
    let (nonce, kept) = bytes.split_at_checked(NONCE_LEN)?;
    let mut kept = kept.to_vec();
    let opened = key.open_in_place(Nonce::try_assume_unique_for_key(nonce).ok()?, Aad::from(bound), &mut kept).ok()?;
    Some(opened.to_vec())
}

/* ---------------- other apps ---------------- */

/// Where programs keep what is theirs.
pub fn local_data() -> Option<PathBuf> {
    std::env::home_dir().map(|home| home.join("Library/Application Support"))
}

/// Where an app is: macOS knows it by the address that opens it, and one that has
/// none is looked for where apps are put.
fn app(scheme: &str, name: &str) -> Option<PathBuf> {
    let address = NSURL::URLWithString(&NSString::from_str(&format!("{scheme}://")));
    let known = address.and_then(|address| NSWorkspace::sharedWorkspace().URLForApplicationToOpenURL(&address)).and_then(|app| app.path());
    known.map(|path| PathBuf::from(path.to_string())).or_else(|| {
        let folders = [Some(PathBuf::from("/Applications")), std::env::home_dir().map(|home| home.join("Applications"))];
        folders.into_iter().flatten().map(|folder| folder.join(format!("{name}.app"))).find(|app| app.is_dir())
    })
}

pub fn has_app(scheme: &str, name: &str) -> bool {
    app(scheme, name).is_some()
}

pub fn open_app(scheme: &str, name: &str) -> bool {
    app(scheme, name).is_some_and(|app| Command::new("/usr/bin/open").arg(app).status().is_ok_and(|done| done.success()))
}

/// Whether a program will still be where it is tomorrow. One opened from its disk image
/// is not, nor is one just downloaded: macOS runs that from a place made up for the
/// occasion. Neither place can be written to.
pub fn stays(program: &Path) -> bool {
    disk(program).is_some_and(|disk| disk.f_flags & libc::MNT_RDONLY as u32 == 0)
}

/// An update goes over the very program that asked for it, wherever that is.
pub fn is_installed() -> bool {
    true
}

/// Nothing is started to put an update in place here: the program does it itself, and macOS waits for it.
pub fn is_shutting_down() -> bool {
    false
}

/* ---------------- files ---------------- */

pub fn is_a_name(_name: &str) -> bool {
    true
}

/// What Finder hides: the names with a dot, and what is marked so.
pub fn is_hidden(name: &OsStr, facts: &fs::Metadata) -> bool {
    name.as_bytes().starts_with(b".") || facts.st_flags() & libc::UF_HIDDEN != 0
}

/// Put a file in another's place, with its permissions, its tags and whatever else is written on it.
pub fn swap(file: &Path, with: &Path) -> std::io::Result<()> {
    fs::set_permissions(with, fs::metadata(file)?.permissions())?;
    let path = |path: &Path| CString::new(path.as_os_str().as_bytes());
    let (from, to) = (path(file)?, path(with)?);
    // a disk that keeps none of it, as some on the network, has nothing to lose
    unsafe { libc::copyfile(from.as_ptr(), to.as_ptr(), std::ptr::null_mut(), libc::COPYFILE_ACL | libc::COPYFILE_XATTR) };
    fs::rename(with, file)
}

/// What the user is asked to pick.
pub enum Ask<'a> {
    Folder,
    /// A project in a file, to open.
    Open,
    /// Where to put one, and the name it starts with.
    Save(&'a str),
}

/// The system's own window for picking a folder or a file. `None` when it was closed without.
pub fn pick(window: &WebviewWindow, ask: Ask) -> Result<Option<PathBuf>, String> {
    let (folder, name) = (matches!(ask, Ask::Folder), if let Ask::Save(name) = ask { Some(crate::ocs::file_name(name)) } else { None });
    let (done, wait) = std::sync::mpsc::channel();
    let own = window.clone();
    // it opens from the main thread alone, and is waited for on this one
    let opened = window.run_on_main_thread(move || {
        let dialog = rfd::AsyncFileDialog::new().set_parent(&own);
        let files = |dialog: rfd::AsyncFileDialog| dialog.add_filter("Lattice", &["ocs"]);
        // three futures, of three types
        let asked: std::pin::Pin<Box<dyn std::future::Future<Output = Option<rfd::FileHandle>> + Send>> = match name {
            Some(name) => Box::pin(files(dialog).set_file_name(name).save_file()),
            None if folder => Box::pin(dialog.pick_folder()),
            None => Box::pin(files(dialog).pick_file()),
        };
        tauri::async_runtime::spawn(async move {
            let _ = done.send(asked.await.map(|picked| picked.path().to_owned()));
        });
    });
    opened.map_err(|error| error.to_string())?;
    wait.recv().map_err(|_| "the window did not open".into())
}

/* ---------------- Drive's folder ---------------- */

/// A letter of a name as it is on a disk: Finder's `/` is written `:`.
pub fn on_disk(letter: char) -> char {
    if letter == '/' { ':' } else { letter }
}

/// Where "My Drive" may be: with what macOS keeps for every cloud, one folder an
/// account, or in the user's own when Google's program keeps whole copies there.
pub fn drive_roots() -> Vec<PathBuf> {
    let Some(home) = std::env::home_dir() else { return Vec::new() };
    let clouds = fs::read_dir(home.join("Library/CloudStorage")).into_iter().flatten().flatten();
    let drives = clouds.filter(|cloud| cloud.file_name().as_bytes().starts_with(b"GoogleDrive-")).map(|cloud| cloud.path());
    drives.chain([home.clone()]).collect()
}

/// macOS asks the user before a program looks in these: not for a guess.
pub fn may_look(name: &OsStr) -> bool {
    let asked_for = ["Desktop", "Documents", "Downloads", "Library", "Movies", "Music", "Pictures"];
    !name.as_bytes().starts_with(b".") && !asked_for.iter().any(|folder| name == OsStr::new(folder))
}

/// What macOS says of the disk a path is on.
fn disk(path: &Path) -> Option<libc::statfs> {
    let path = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut facts = std::mem::MaybeUninit::<libc::statfs>::uninit();
    (unsafe { libc::statfs(path.as_ptr(), facts.as_mut_ptr()) } == 0).then(|| unsafe { facts.assume_init() })
}

/// The room left on the disk a folder is on.
pub fn free(folder: &Path) -> Option<u64> {
    let facts = disk(folder)?;
    Some(facts.f_bavail * u64::from(facts.f_bsize))
}

/* ---------------- ComfyUI ---------------- */

pub fn comfy_desktop() -> Option<PathBuf> {
    std::env::home_dir().map(|home| home.join("Library/Application Support/Comfy Desktop"))
}

/// Where Python is in an environment, and in a folder it was put in whole.
pub const PYTHON: [&str; 2] = ["bin/python", "bin/python3"];

/// A process and all it starts. They end when this does, and so when Lattice ends, however it ends.
pub struct Job {
    child: Mutex<Child>,
    watch: Option<Child>,
}

impl Job {
    pub fn start(command: &mut Command) -> std::io::Result<Self> {
        let child = command.process_group(0).spawn()?;
        let group = child.id() as i32;
        // nobody ends a group when who started it is gone: something in the group looks, and ends it
        let look = r#"while kill -0 "$0" 2>/dev/null; do sleep 2; done; kill -KILL 0"#;
        let mut watch = Command::new("/bin/sh");
        watch.args(["-c", look, &std::process::id().to_string()]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        let watch = watch.process_group(group).spawn().inspect_err(|error| eprintln!("nobody watches over ComfyUI: {error}")).ok();
        Ok(Self { child: Mutex::new(child), watch })
    }

    pub fn is_alive(&self) -> bool {
        let mut child = self.child.lock().unwrap_or_else(|broken| broken.into_inner());
        matches!(child.try_wait(), Ok(None))
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        let child = self.child.get_mut().unwrap_or_else(|broken| broken.into_inner());
        unsafe { libc::killpg(child.id() as i32, libc::SIGKILL) };
        let _ = child.wait();
        if let Some(watch) = &mut self.watch {
            let _ = watch.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_a_job_starts_ends_with_it() {
        let note = std::env::temp_dir().join(format!("lattice-job-{}", std::process::id()));
        // a program that starts another, and says which
        let job = Job::start(Command::new("/bin/sh").args(["-c", r#"sleep 60 & echo $! > "$0"; wait"#]).arg(&note)).unwrap();
        let other = loop {
            match fs::read_to_string(&note).ok().and_then(|text| text.trim().parse::<i32>().ok()) {
                Some(other) => break other,
                None => std::thread::sleep(Duration::from_millis(50)),
            }
        };
        let lives = || unsafe { libc::kill(other, 0) } == 0;
        assert!(job.is_alive() && lives());
        drop(job);
        let by = std::time::Instant::now() + Duration::from_secs(5);
        while lives() && std::time::Instant::now() < by {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(!lives());
        fs::remove_file(note).unwrap();
    }

    #[test]
    fn an_app_is_found_by_its_address_or_its_name() {
        assert!(has_app("http", "Nobody"));
        assert!(!has_app("lattice-nobody", "Nobody"));
        // Safari is there on every Mac
        assert!(has_app("lattice-nobody", "Safari"));
    }

    #[test]
    fn a_program_stays_where_it_can_be_replaced() {
        assert!(stays(&std::env::temp_dir()));
        // the system's own disk is sealed
        assert!(!stays(Path::new("/")) && !stays(Path::new("/nowhere/at/all")));
    }

    #[test]
    fn there_is_room_on_the_disk() {
        assert!(free(Path::new("/")).is_some_and(|bytes| bytes > 0));
        assert_eq!(free(Path::new("/nowhere/at/all")), None);
    }
}
