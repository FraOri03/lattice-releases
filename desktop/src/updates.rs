//! A newer Lattice, found, offered and put in place (47.7).
//!
//! What is newer is said by the build number alone, minutes since a fixed day:
//! the version names a task, and goes back when an older one is worked on. The
//! number travels as the version's build part (`0.47.7+1040123`) and the package
//! is signed together with it, so an old one cannot be passed off as new.
//!
//! Nobody has to do anything: it is fetched on its own and goes in when Lattice is
//! closed, or the next time it is opened if it ended in some other way. Settings,
//! Program has it ask first, or not look at all.
//!
//! Nothing is installed while there is a page to lose: the windows are left as
//! when they are closed, and the installer starts after the last one is gone.

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

use crate::MAIN;

/// After the window is up, and then as often as somebody may leave it open.
const FIRST: Duration = Duration::from_secs(8);
const EVERY: Duration = Duration::from_secs(4 * 60 * 60);
/// After a look that came to nothing, as on a PC that is not on the network yet: twice as long each time, up to `EVERY`.
const AGAIN: Duration = Duration::from_secs(5 * 60);
const ANSWER: Duration = Duration::from_secs(30);
const DOWNLOAD: Duration = Duration::from_secs(30 * 60);

/// This build's number, the same the page inside it shows. 0 when nobody gave it one: never updated.
fn this_build() -> u64 {
    option_env!("LATTICE_DESKTOP_BUILD").and_then(|number| number.parse().ok()).unwrap_or(0)
}

/// Whether this one can be updated: it has a number, and it is where an installer put it.
/// The installer of another would go over the Lattice installed on this PC, and not over it.
fn possible() -> bool {
    this_build() != 0 && crate::os::is_installed()
}

fn number(version: &str) -> Option<u64> {
    version.split_once('+')?.1.parse().ok()
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Mode {
    /// Say there is one, and wait for an answer.
    Ask,
    /// Fetch it, and put it in place when Lattice is closed.
    #[default]
    Auto,
    Never,
}

impl Mode {
    fn from(name: &str) -> Option<Self> {
        match name {
            "ask" => Some(Mode::Ask),
            "auto" => Some(Mode::Auto),
            "never" => Some(Mode::Never),
            _ => None,
        }
    }
    fn name(self) -> &'static str {
        match self {
            Mode::Ask => "ask",
            Mode::Auto => "auto",
            Mode::Never => "never",
        }
    }
}

/// Where the newest one found stands.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Phase {
    /// None, or none anybody has to be told about.
    #[default]
    Quiet,
    Offered,
    Downloading,
    /// Here and verified: it goes in when the program ends.
    Ready,
    Failed,
}

#[derive(Default)]
struct State {
    mode: Mode,
    /// The one the user does not want to hear of again.
    skipped: u64,
    phase: Phase,
    offer: Option<Update>,
    package: Option<Vec<u8>>,
    /// Whether Lattice opens again after it, as somebody who pressed "Update now" expects.
    reopen: bool,
    /// The server no longer works with this one: said whatever was chosen about updates.
    old: bool,
    /// Whether the last look got an answer.
    reached: Option<bool>,
    got: u64,
    size: Option<u64>,
}

#[derive(Default)]
pub struct Updates(Mutex<State>);

fn state(app: &AppHandle) -> MutexGuard<'_, State> {
    app.state::<Updates>().inner().0.lock().unwrap_or_else(|broken| broken.into_inner())
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    Some(crate::data_folder(app)?.join("updates.json"))
}

fn remember(app: &AppHandle, state: &State) {
    let kept = json!({ "mode": state.mode.name(), "skipped": state.skipped }).to_string();
    if let Some(Err(error)) = file(app).map(|file| std::fs::write(file, kept)) {
        eprintln!("the choice about updates was not kept: {error}");
    }
}

/// Where one that is ready waits, for a Lattice that is not closed but ended, with its PC or by force.
fn waiting(app: &AppHandle) -> Option<PathBuf> {
    Some(crate::data_folder(app)?.join("update"))
}

/// The package first: without what says of whom it is, it is nothing.
fn keep(app: &AppHandle, offer: &Update, package: &[u8]) {
    let Some(folder) = waiting(app) else { return };
    let kept = std::fs::create_dir_all(&folder)
        .and_then(|()| std::fs::write(folder.join("package"), package))
        .and_then(|()| std::fs::write(folder.join("release.json"), offer.raw_json.to_string()));
    if let Err(error) = kept {
        eprintln!("the update waits only until the program ends: {error}");
    }
}

fn forget(app: &AppHandle) {
    if let Some(folder) = waiting(app).filter(|folder| folder.exists()) {
        if let Err(error) = std::fs::remove_dir_all(folder) {
            eprintln!("the update that waited is still there: {error}");
        }
    }
}

/// Put in place the one that was waiting, before there is a window. It is taken away
/// first: one that does not go in is tried once, and never keeps Lattice from opening.
fn take_up(app: &AppHandle) {
    let Some(folder) = waiting(app) else { return };
    let kept = std::fs::read(folder.join("release.json")).ok().zip(std::fs::read(folder.join("package")).ok());
    forget(app);
    let Some((release, package)) = kept.filter(|_| !folder.exists()) else { return };
    let Ok(release) = serde_json::from_slice(&release) else { return };
    // nobody vouches for what was on the disk: the signature is checked again, with the number in it
    match updater(app).and_then(|updater| updater.restore_update(release)) {
        Ok(Some(offer)) => put_in_place(offer, &package, true),
        Ok(None) => {}
        Err(error) => eprintln!("the update that waited is no good: {error}"),
    }
}

/// On Windows this ends the program when the installer has started; on a Mac it is all done here.
fn put_in_place(offer: Update, package: &[u8], reopen: bool) {
    match offer.restart_after_install(reopen).install(package) {
        Err(error) => eprintln!("the update did not start: {error}"),
        #[cfg(target_os = "macos")]
        Ok(()) if reopen => {
            crate::os::open_again();
            std::process::exit(0);
        }
        Ok(()) => {}
    }
}

fn updater(app: &AppHandle) -> tauri_plugin_updater::Result<Updater> {
    app.updater_builder()
        .timeout(ANSWER)
        .version_comparator(|_, release| number(&release.version.to_string()).is_some_and(|there| there > this_build()))
        .build()
}

/// How long until the next look, after one that came to something or not.
fn rest(before: Duration, done: bool) -> Duration {
    match done {
        true => EVERY,
        false if before >= EVERY => AGAIN,
        false => (before * 2).min(EVERY),
    }
}

/// Read what was chosen before, and look now and then from here on.
pub fn start(app: &AppHandle) {
    let kept: Value = file(app).and_then(|file| std::fs::read(file).ok()).and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default();
    {
        let mut state = state(app);
        state.mode = kept["mode"].as_str().and_then(Mode::from).unwrap_or_default();
        state.skipped = kept["skipped"].as_u64().unwrap_or(0);
    }
    if !possible() {
        return;
    }
    take_up(app);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FIRST);
        let mut wait = EVERY;
        loop {
            let mut done = true;
            if state(&app).mode != Mode::Never {
                look(&app, false);
                let now = state(&app);
                done = now.reached == Some(true) && now.phase != Phase::Failed;
            }
            wait = rest(wait, done);
            std::thread::sleep(wait);
        }
    });
}

/// Tell the page there is something new to ask about.
fn tell(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.eval("dispatchEvent(new Event('lattice-update'))");
    }
}

/// Look for a newer one. `asked`: somebody pressed the button, so a skipped one counts too.
fn look(app: &AppHandle, asked: bool) {
    if matches!(state(app).phase, Phase::Downloading) {
        return;
    }
    let found = updater(app).and_then(|updater| tauri::async_runtime::block_on(updater.check()));
    let mut now = state(app);
    now.reached = Some(found.is_ok());
    let found = match found {
        Ok(found) => found,
        // no network is no news; the next look will say
        Err(error) => {
            eprintln!("no answer about updates: {error}");
            None
        }
    };
    if let Some(mut offer) = found {
        let there = number(&offer.version).unwrap_or(0);
        let known = now.offer.as_ref().and_then(|offer| number(&offer.version)) == Some(there);
        let again = now.mode == Mode::Auto && now.phase == Phase::Failed;
        if (asked || there != now.skipped) && (asked || !known || again) && !(known && now.phase == Phase::Ready) {
            offer.timeout = Some(DOWNLOAD);
            now.offer = Some(offer);
            now.package = None;
            now.phase = Phase::Offered;
            // where the server refuses this one, somebody is waiting for it: they say when
            if now.mode == Mode::Auto && !now.old {
                drop(now);
                if asked {
                    // whoever pressed has an answer now, and sees it come
                    let app = app.clone();
                    std::thread::spawn(move || fetch(&app, false));
                } else {
                    fetch(app, false);
                }
                return;
            }
        }
    }
    drop(now);
    tell(app);
}

/// The server refused this program for its age (`api/_lib/program.ts`): look for its successor, once.
pub fn too_old(app: &AppHandle) {
    if std::mem::replace(&mut state(app).old, true) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if possible() {
            look(&app, true);
        } else {
            tell(&app);
        }
    });
}

/// Bring the offered one here. It is kept only if its signature is ours and names its version.
fn fetch(app: &AppHandle, reopen: bool) {
    let offer = {
        let mut now = state(app);
        if now.phase == Phase::Downloading {
            return;
        }
        let Some(offer) = now.offer.clone() else { return };
        (now.phase, now.got, now.size, now.reopen) = (Phase::Downloading, 0, None, reopen);
        offer
    };
    tell(app);
    let counting = app.clone();
    let count = move |bytes: usize, size: Option<u64>| {
        let mut now = state(&counting);
        now.got += bytes as u64;
        now.size = size;
    };
    let package = tauri::async_runtime::block_on(offer.download(count, || {}));
    let close_now = {
        let mut now = state(app);
        match package {
            Ok(package) => {
                // whoever took the choice back while it came has it offered, as the others do
                if now.mode == Mode::Auto || now.reopen {
                    keep(app, &offer, &package);
                    now.package = Some(package);
                    now.phase = Phase::Ready;
                } else {
                    now.phase = Phase::Offered;
                }
            }
            Err(error) => {
                eprintln!("the update was not taken: {error}");
                (now.phase, now.reopen) = (Phase::Failed, false);
            }
        }
        // "Update now" may have been pressed while it was coming on its own
        now.phase == Phase::Ready && now.reopen
    };
    tell(app);
    if close_now {
        close(app);
    }
}

/// Close the way the X does: the page may still have something to ask or to write.
fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.close();
    }
}

/// The last window is gone and its work written: put the new one in place, if there is one.
pub fn finish(app: &AppHandle) {
    // an installer started now would be cut off halfway: what is ready waits on the disk for the next time
    if crate::os::is_shutting_down() {
        return;
    }
    let (offer, package, reopen) = {
        let mut now = state(app);
        (now.offer.take(), now.package.take(), now.reopen)
    };
    if let (Some(offer), Some(package)) = (offer, package) {
        forget(app);
        put_in_place(offer, &package, reopen);
    }
}

/// What the page asks, by the name of what was pressed.
pub fn answer(app: &AppHandle, press: &str) -> Option<Value> {
    match press {
        "check" if possible() => look(app, true),
        "check" => {}
        "install" => {
            let ready = {
                let mut now = state(app);
                now.reopen = true;
                now.phase == Phase::Ready
            };
            if ready {
                close(app);
            } else {
                let app = app.clone();
                std::thread::spawn(move || fetch(&app, true));
            }
        }
        // until Lattice is opened again: a look finds the same one and says nothing
        "later" => state(app).phase = Phase::Quiet,
        "skip" => {
            let mut now = state(app);
            now.skipped = now.offer.as_ref().and_then(|offer| number(&offer.version)).unwrap_or(now.skipped);
            now.phase = Phase::Quiet;
            remember(app, &now);
        }
        mode => {
            let mut now = state(app);
            now.mode = Mode::from(mode)?;
            // one fetched to go in by itself stays out for somebody who took that back
            if now.mode != Mode::Auto && now.phase == Phase::Ready && !now.reopen {
                (now.package, now.phase) = (None, Phase::Offered);
                forget(app);
            }
            remember(app, &now);
            if now.mode == Mode::Auto && now.phase == Phase::Offered {
                let app = app.clone();
                std::thread::spawn(move || fetch(&app, false));
            }
        }
    }
    Some(view(app))
}

pub fn view(app: &AppHandle) -> Value {
    let now = state(app);
    let phase = match now.phase {
        Phase::Quiet => "quiet",
        Phase::Offered => "offered",
        Phase::Downloading => "downloading",
        Phase::Ready => "ready",
        Phase::Failed => "failed",
    };
    json!({
        "possible": possible(),
        "mode": now.mode.name(),
        "phase": phase,
        "old": now.old,
        "reached": now.reached,
        "version": now.offer.as_ref().map(|offer| offer.version.split('+').next()),
        "news": now.offer.as_ref().map(|offer| &offer.raw_json["news"]),
        "done": now.size.filter(|size| *size > 0).map(|size| (now.got as f64 / size as f64).min(1.0)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_number_says_which_is_newer_and_the_version_does_not() {
        assert_eq!(number("0.30.16-r7+1040124"), Some(1_040_124));
        assert!(number("0.30.16+1040124") > number("0.45.3+1036800"));
        assert_eq!(number("0.47.7"), None);
        assert_eq!(number("0.47.7+soon"), None);
    }

    #[test]
    fn whoever_chose_nothing_is_kept_up_to_date() {
        assert_eq!(Mode::default(), Mode::Auto);
    }

    #[test]
    fn a_look_that_came_to_nothing_is_tried_again_soon_and_then_less_and_less() {
        let first = rest(EVERY, false);
        assert_eq!(first, AGAIN);
        assert_eq!(rest(first, false), AGAIN * 2);
        assert_eq!(rest(EVERY * 2 / 3, false), EVERY);
        assert_eq!(rest(first, true), EVERY);
    }

    #[test]
    fn a_choice_reads_back_as_it_was_written() {
        for mode in [Mode::Ask, Mode::Auto, Mode::Never] {
            assert_eq!(Mode::from(mode.name()), Some(mode));
        }
        assert_eq!(Mode::from("format-the-disk"), None);
    }
}
