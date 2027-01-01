//! How hard this Mac is working, and how much of it is Lattice (47.6).
//!
//! The same figures `performance.rs` reads from Windows, from the calls Activity
//! Monitor uses. What a Mac does not say is `None`, never a zero: for now that is
//! the graphics card. Nothing is kept, sent or written, and nothing runs between
//! one question and the next.

use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use sysinfo::{CpuRefreshKind, Disks, MemoryRefreshKind, Pid, ProcessRefreshKind, ProcessesToUpdate, RefreshKind, System};

/// A rate needs two looks. After this long without one, the last is too old to measure from.
const STALE: Duration = Duration::from_secs(10);
const FIRST_LOOK: Duration = Duration::from_millis(300);
/// Asked again sooner than this, the same answer is given: a reading costs something.
const AT_MOST: Duration = Duration::from_millis(900);

struct Reader {
    system: System,
    looked: Option<Instant>,
    last: Option<(Instant, Value)>,
}

static READER: Mutex<Option<Reader>> = Mutex::new(None);

/// What was read last, for a window nobody can see: the Mac is left alone.
pub fn last() -> Value {
    let reader = READER.lock().unwrap_or_else(|broken| broken.into_inner());
    reader.as_ref().and_then(|reader| reader.last.as_ref()).map_or(Value::Null, |(_, value)| value.clone())
}

/// One reading. It may take a third of a second the first time: never on the window's thread.
pub fn read() -> Value {
    let mut reader = READER.lock().unwrap_or_else(|broken| broken.into_inner());
    if reader.is_none() {
        *reader = Reader::new();
    }
    reader.as_mut().map_or(Value::Null, Reader::read)
}

impl Reader {
    fn new() -> Option<Self> {
        let what = RefreshKind::nothing().with_cpu(CpuRefreshKind::nothing().with_usage()).with_memory(MemoryRefreshKind::nothing().with_ram());
        Some(Reader { system: System::new_with_specifics(what).ok()?, looked: None, last: None })
    }

    fn read(&mut self) -> Value {
        if let Some((_, value)) = self.last.as_ref().filter(|(at, _)| at.elapsed() < AT_MOST) {
            return value.clone();
        }
        if self.looked.is_none_or(|at| at.elapsed() > STALE) {
            self.look();
            std::thread::sleep(FIRST_LOOK);
        }
        let value = self.look();
        self.last = Some((Instant::now(), value.clone()));
        value
    }

    fn look(&mut self) -> Value {
        self.looked = Some(Instant::now());
        self.system.refresh_cpu_usage();
        self.system.refresh_memory_specifics(MemoryRefreshKind::nothing().with_ram());
        let what = ProcessRefreshKind::nothing().with_cpu().with_memory();
        self.system.refresh_processes_specifics(ProcessesToUpdate::All, true, what);
        let cores = self.system.cpus().len().max(1) as f64;
        let ours: Vec<_> = self.system.processes().values().filter(|process| is_ours(process.pid())).collect();
        json!({
            "cpu": (f64::from(self.system.global_cpu_usage()) / 100.0).clamp(0.0, 1.0),
            "latticeCpu": (ours.iter().map(|process| f64::from(process.cpu_usage())).sum::<f64>() / 100.0 / cores).clamp(0.0, 1.0),
            "memory": { "used": self.system.used_memory(), "total": self.system.total_memory() },
            "latticeMemory": ours.iter().map(|process| process.memory()).sum::<u64>(),
            "gpus": [],
            "disk": disk(),
        })
    }
}

/// This program, and the processes WebKit runs its pages in. The system starts
/// those, not we: it is asked, as Activity Monitor does, on whose account each runs.
fn is_ours(pid: Pid) -> bool {
    type Responsible = unsafe extern "C" fn(libc::pid_t) -> libc::pid_t;
    let ours = std::process::id();
    pid.as_u32() == ours || {
        // it is in no header, so it may be gone one day: then only our own process counts
        let found = unsafe { libc::dlsym(libc::RTLD_DEFAULT, c"responsibility_get_pid_responsible_for_pid".as_ptr()) };
        !found.is_null() && unsafe { std::mem::transmute::<*mut libc::c_void, Responsible>(found)(pid.as_u32() as _) } == ours as libc::pid_t
    }
}

/// The disk the work is kept on.
fn disk() -> Option<Value> {
    let home = std::env::home_dir()?;
    let disks = Disks::new_with_refreshed_list().ok()?;
    let holds = |at: &Path| home.starts_with(at);
    let disk = disks.iter().filter(|disk| holds(disk.mount_point())).max_by_key(|disk| disk.mount_point().as_os_str().len())?;
    Some(json!({ "name": disk.name().to_string_lossy(), "free": disk.available_space(), "total": disk.total_space() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_mac_answers() {
        let reading = read();
        println!("{reading:#}");
        assert!(reading["cpu"].as_f64().is_some_and(|load| (0.0..=1.0).contains(&load)), "{reading}");
        assert!(reading["memory"]["used"].as_u64() < reading["memory"]["total"].as_u64());
        assert!(reading["latticeMemory"].as_u64().is_some_and(|bytes| bytes > 0));
        assert!(reading["disk"]["total"].as_u64().is_some_and(|bytes| bytes > 0));
    }
}
