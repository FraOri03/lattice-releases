//! A newer Lattice, found, offered and put in place (47.7).
//!
//! What is newer is said by the build number alone, minutes since a fixed day:
//! the version names a task, and goes back when an older one is worked on. The
//! number travels as the version's build part (`0.47.7+1040123`) and the package
//! is signed together with it, so an old one cannot be passed off as new.
//!
//! Nothing is installed while there is a page to lose: the windows are left as
//! when they are closed, and the installer starts after the last one is gone.

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::MAIN;

/// After the window is up, and then as often as somebody may leave it open.
const FIRST: Duration = Duration::from_secs(8);
const EVERY: Duration = Duration::from_secs(4 * 60 * 60);
const ANSWER: Duration = Duration::from_secs(30);
const DOWNLOAD: Duration = Duration::from_secs(30 * 60);

/// This build's number, the same the page inside it shows. 0 when nobody gave it one: never updated.
fn this_build() -> u64 {
    option_env!("LATTICE_DESKTOP_BUILD").and_then(|number| number.parse().ok()).unwrap_or(0)
}

fn number(version: &str) -> Option<u64> {
    version.split_once('+')?.1.parse().ok()
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Mode {
    /// Say there is one, and wait for an answer.
    #[default]
    Ask,
    /// Fetch it, and put it in place when Lattice is closed.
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

/// Read what was chosen before, and look now and then from here on.
pub fn start(app: &AppHandle) {
    let kept: Value = file(app).and_then(|file| std::fs::read(file).ok()).and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default();
    {
        let mut state = state(app);
        state.mode = kept["mode"].as_str().and_then(Mode::from).unwrap_or_default();
        state.skipped = kept["skipped"].as_u64().unwrap_or(0);
    }
    if this_build() == 0 {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FIRST);
        loop {
            if state(&app).mode != Mode::Never {
                look(&app, false);
            }
            std::thread::sleep(EVERY);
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
    let found = app
        .updater_builder()
        .timeout(ANSWER)
        .version_comparator(|_, release| number(&release.version.to_string()).is_some_and(|there| there > this_build()))
        .build()
        .and_then(|updater| tauri::async_runtime::block_on(updater.check()));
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
            if now.mode == Mode::Auto && !asked {
                drop(now);
                fetch(app, false);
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
        if this_build() != 0 {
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
        (now.phase, now.got, now.size) = (Phase::Downloading, 0, None);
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
    let ready = {
        let mut now = state(app);
        match package {
            Ok(package) => {
                now.package = Some(package);
                now.reopen = reopen;
                now.phase = Phase::Ready;
            }
            Err(error) => {
                eprintln!("the update was not taken: {error}");
                now.phase = Phase::Failed;
            }
        }
        now.phase == Phase::Ready
    };
    tell(app);
    if ready && reopen {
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
    let (offer, package, reopen) = {
        let mut now = state(app);
        (now.offer.take(), now.package.take(), now.reopen)
    };
    if let (Some(offer), Some(package)) = (offer, package) {
        // on Windows this ends the program when the installer has started; on a Mac it is all done here
        match offer.restart_after_install(reopen).install(package) {
            Err(error) => eprintln!("the update did not start: {error}"),
            #[cfg(target_os = "macos")]
            Ok(()) if reopen => crate::os::open_again(),
            Ok(()) => {}
        }
    }
}

/// What the page asks, by the name of what was pressed.
pub fn answer(app: &AppHandle, press: &str) -> Option<Value> {
    match press {
        "check" => look(app, true),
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
        "possible": this_build() != 0,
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
    fn a_choice_reads_back_as_it_was_written() {
        for mode in [Mode::Ask, Mode::Auto, Mode::Never] {
            assert_eq!(Mode::from(mode.name()), Some(mode));
        }
        assert_eq!(Mode::from("format-the-disk"), None);
    }
}
