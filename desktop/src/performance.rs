//! How hard this PC is working, and how much of it is Lattice (47.6).
//!
//! The figures are the ones Task Manager reads: Windows' own performance
//! counters for the processor and the graphics cards, the memory and disk calls
//! for the rest. What a PC does not say is `None`, never a zero. Nothing is
//! kept, sent or written, and nothing runs between one question and the next.

use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW, PDH_CSTATUS_NEW_DATA,
    PDH_CSTATUS_VALID_DATA, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY,
    PDH_MORE_DATA,
};
use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX2};
use windows::Win32::System::SystemInformation::{GetSystemInfo, GlobalMemoryStatusEx, MEMORYSTATUSEX, SYSTEM_INFO};
use windows::Win32::System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

/// `PDH_FMT_NOCAP100`, which the bindings leave out: a sum over cores or engines may pass 100.
const NUMBER: PDH_FMT = PDH_FMT(PDH_FMT_DOUBLE.0 | 0x8000);
/// A rate needs two looks. After this long without one, the last is too old to measure from.
const STALE: Duration = Duration::from_secs(10);
const FIRST_LOOK: Duration = Duration::from_millis(300);
/// Asked again sooner than this, the same answer is given: a reading costs something.
const AT_MOST: Duration = Duration::from_millis(900);
/// A card with less memory of its own than this works in the PC's.
const OWN_MEMORY: u64 = 512 << 20;

struct Counters {
    query: PDH_HQUERY,
    cpu: PDH_HCOUNTER,
    engines: PDH_HCOUNTER,
    dedicated: PDH_HCOUNTER,
    shared: PDH_HCOUNTER,
    our_dedicated: PDH_HCOUNTER,
    our_shared: PDH_HCOUNTER,
}

struct Card {
    luid: String,
    name: String,
    dedicated: u64,
    shared: u64,
}

struct Reader {
    counters: Option<Counters>,
    cards: Vec<Card>,
    cores: f64,
    looked: Option<Instant>,
    /// Processor time each of our processes had used at the last look.
    times: HashMap<u32, u64>,
    last: Option<(Instant, Value)>,
}
// PDH handles may be used from any thread, one at a time: the mutex sees to that
unsafe impl Send for Reader {}

static READER: Mutex<Option<Reader>> = Mutex::new(None);

/// What was read last, for a window nobody can see: the PC is left alone.
pub fn last() -> Value {
    let reader = READER.lock().unwrap_or_else(|broken| broken.into_inner());
    reader.as_ref().and_then(|reader| reader.last.as_ref()).map_or(Value::Null, |(_, value)| value.clone())
}

/// One reading. It may take a third of a second the first time: never on the window's thread.
pub fn read() -> Value {
    let mut reader = READER.lock().unwrap_or_else(|broken| broken.into_inner());
    reader.get_or_insert_with(Reader::new).read()
}

impl Reader {
    fn new() -> Self {
        let mut system = SYSTEM_INFO::default();
        unsafe { GetSystemInfo(&mut system) };
        Reader {
            counters: open_counters(),
            cards: cards().unwrap_or_default(),
            cores: f64::from(system.dwNumberOfProcessors.max(1)),
            looked: None,
            times: HashMap::new(),
            last: None,
        }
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
        let since = self.looked.replace(Instant::now()).map(|at| at.elapsed());
        let ours = our_processes();

        let mut spent = 0;
        let mut memory = None;
        let mut times = HashMap::new();
        for &pid in &ours {
            let Some((time, bytes)) = process(pid) else { continue };
            // a process seen for the first time has no "since": it counts from the next look
            spent += time.saturating_sub(*self.times.get(&pid).unwrap_or(&time));
            times.insert(pid, time);
            memory = Some(memory.unwrap_or(0) + bytes);
        }
        self.times = times;
        let our_cpu = since.map(|since| (spent as f64 / 1e7 / since.as_secs_f64() / self.cores).min(1.0));

        let collected = self.counters.as_ref().filter(|c| unsafe { PdhCollectQueryData(c.query) } == 0);
        let list = |pick: fn(&Counters) -> PDH_HCOUNTER| collected.and_then(|c| values(pick(c)));
        let cpu = list(|c| c.cpu).and_then(|v| v.first().map(|(_, load)| (load / 100.0).clamp(0.0, 1.0)));
        let engines = list(|c| c.engines);
        let (dedicated, shared) = (list(|c| c.dedicated), list(|c| c.shared));
        let (our_dedicated, our_shared) = (list(|c| c.our_dedicated), list(|c| c.our_shared));

        // a laptop's card can be listed twice under one name; the copy never holds anything
        let holds = |card: &Card| dedicated.as_ref().map_or(0, |m| sum(m, &card.luid, None));
        let copy = |card: &&Card| holds(card) == 0 && self.cards.iter().any(|other| other.name == card.name && holds(other) > 0);
        let gpus: Vec<Value> = self
            .cards
            .iter()
            .filter(|card| !copy(card))
            .map(|card| {
                let own = card.dedicated >= OWN_MEMORY;
                let (all, mine) = if own { (&dedicated, &our_dedicated) } else { (&shared, &our_shared) };
                json!({
                    "name": card.name,
                    "load": engines.as_ref().map(|e| busiest(e, &card.luid, None)),
                    "lattice": engines.as_ref().map(|e| busiest(e, &card.luid, Some(&ours))),
                    "used": all.as_ref().map(|m| sum(m, &card.luid, None)),
                    "latticeUsed": mine.as_ref().map(|m| sum(m, &card.luid, Some(&ours))),
                    "total": if own { card.dedicated } else { card.shared },
                    "own": own,
                })
            })
            .collect();
        json!({
            "cpu": cpu,
            "latticeCpu": our_cpu,
            "memory": physical_memory(),
            "latticeMemory": memory,
            "gpus": gpus,
            "disk": disk(),
        })
    }
}

fn open_counters() -> Option<Counters> {
    let mut query = PDH_HQUERY::default();
    if unsafe { PdhOpenQueryW(PCWSTR::null(), 0, &mut query) } != 0 {
        return None;
    }
    // one a PC does not have stays empty, and its values are never found
    let add = |path: PCWSTR| {
        let mut counter = PDH_HCOUNTER::default();
        unsafe { PdhAddEnglishCounterW(query, path, 0, &mut counter) };
        counter
    };
    Some(Counters {
        query,
        cpu: add(w!(r"\Processor Information(_Total)\% Processor Utility")),
        engines: add(w!(r"\GPU Engine(*)\Utilization Percentage")),
        dedicated: add(w!(r"\GPU Adapter Memory(*)\Dedicated Usage")),
        shared: add(w!(r"\GPU Adapter Memory(*)\Shared Usage")),
        our_dedicated: add(w!(r"\GPU Process Memory(*)\Dedicated Usage")),
        our_shared: add(w!(r"\GPU Process Memory(*)\Shared Usage")),
    })
}

/// Every instance of a counter and its value.
fn values(counter: PDH_HCOUNTER) -> Option<Vec<(String, f64)>> {
    if counter.is_invalid() {
        return None;
    }
    let (mut size, mut count) = (0, 0);
    if unsafe { PdhGetFormattedCounterArrayW(counter, NUMBER, &mut size, &mut count, None) } != PDH_MORE_DATA {
        return None;
    }
    // the names are written after the items, in the same room: whole items keep it aligned
    let each = std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>();
    let mut room = vec![PDH_FMT_COUNTERVALUE_ITEM_W::default(); size as usize / each + 1];
    if unsafe { PdhGetFormattedCounterArrayW(counter, NUMBER, &mut size, &mut count, Some(room.as_mut_ptr())) } != 0 {
        return None;
    }
    let good = |item: &&PDH_FMT_COUNTERVALUE_ITEM_W| {
        matches!(item.FmtValue.CStatus, PDH_CSTATUS_VALID_DATA | PDH_CSTATUS_NEW_DATA)
    };
    Some(
        room[..count as usize]
            .iter()
            .filter(good)
            .map(|item| unsafe { (item.szName.to_string().unwrap_or_default(), item.FmtValue.Anonymous.doubleValue) })
            .collect(),
    )
}

/// The process an instance is about: `pid_1234_luid_0x…_phys_0_eng_3_engtype_3D`.
fn pid_of(instance: &str) -> Option<u32> {
    instance.strip_prefix("pid_")?.split('_').next()?.parse().ok()
}

fn is_about(instance: &str, luid: &str, pids: Option<&HashSet<u32>>) -> bool {
    instance.to_ascii_lowercase().contains(luid) && pids.is_none_or(|pids| pid_of(instance).is_some_and(|pid| pids.contains(&pid)))
}

/// A card is as busy as the busiest of its engines, as Task Manager has it.
fn busiest(engines: &[(String, f64)], luid: &str, pids: Option<&HashSet<u32>>) -> f64 {
    let mut each: HashMap<&str, f64> = HashMap::new();
    for (instance, load) in engines.iter().filter(|(instance, _)| is_about(instance, luid, pids)) {
        *each.entry(instance.split_once("_luid_").map_or("", |(_, engine)| engine)).or_default() += load;
    }
    (each.into_values().fold(0.0, f64::max) / 100.0).clamp(0.0, 1.0)
}

fn sum(memory: &[(String, f64)], luid: &str, pids: Option<&HashSet<u32>>) -> u64 {
    memory.iter().filter(|(instance, _)| is_about(instance, luid, pids)).map(|(_, bytes)| *bytes as u64).sum()
}

fn cards() -> windows::core::Result<Vec<Card>> {
    let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1()? };
    let mut cards: Vec<Card> = Vec::new();
    for index in 0.. {
        let Ok(adapter) = (unsafe { factory.EnumAdapters1(index) }) else { break };
        let about = unsafe { adapter.GetDesc1()? };
        let luid = format!("luid_0x{:08x}_0x{:08x}", about.AdapterLuid.HighPart, about.AdapterLuid.LowPart);
        if about.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 || cards.iter().any(|card| card.luid == luid) {
            continue;
        }
        let end = about.Description.iter().position(|&letter| letter == 0).unwrap_or(about.Description.len());
        cards.push(Card {
            luid,
            name: String::from_utf16_lossy(&about.Description[..end]).trim().to_owned(),
            dedicated: about.DedicatedVideoMemory as u64,
            shared: about.SharedSystemMemory as u64,
        });
    }
    // the card with the most memory of its own is the one people mean
    cards.sort_by_key(|card| std::cmp::Reverse(card.dedicated));
    Ok(cards)
}

fn physical_memory() -> Option<Value> {
    let mut status = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    unsafe { GlobalMemoryStatusEx(&mut status) }.ok()?;
    Some(json!({ "used": status.ullTotalPhys - status.ullAvailPhys, "total": status.ullTotalPhys }))
}

/// The disk the work is kept on.
fn disk() -> Option<Value> {
    let folder = std::env::var("LOCALAPPDATA").ok()?;
    let wide: Vec<u16> = folder.encode_utf16().chain([0]).collect();
    let (mut free, mut total) = (0, 0);
    unsafe { GetDiskFreeSpaceExW(PCWSTR(wide.as_ptr()), Some(&mut free), Some(&mut total), None) }.ok()?;
    Some(json!({ "name": folder.get(..2), "free": free, "total": total }))
}

/// This program and every process it started: the pages run in WebView2's.
fn our_processes() -> HashSet<u32> {
    let mut parents = Vec::new();
    unsafe {
        if let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
            let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
            while more {
                parents.push((entry.th32ProcessID, entry.th32ParentProcessID));
                more = Process32NextW(snapshot, &mut entry).is_ok();
            }
            let _ = CloseHandle(snapshot);
        }
    }
    family(std::process::id(), &parents)
}

fn family(first: u32, parents: &[(u32, u32)]) -> HashSet<u32> {
    let mut found = HashSet::from([first]);
    let mut waiting = vec![first];
    while let Some(parent) = waiting.pop() {
        for &(child, _) in parents.iter().filter(|(_, of)| *of == parent) {
            if found.insert(child) {
                waiting.push(child);
            }
        }
    }
    found
}

/// Processor time used so far, in tenths of a microsecond, and memory nobody else shares.
fn process(pid: u32) -> Option<(u64, u64)> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let read = time_and_memory(handle);
        let _ = CloseHandle(handle);
        read
    }
}

unsafe fn time_and_memory(handle: HANDLE) -> Option<(u64, u64)> {
    let [mut created, mut exited, mut kernel, mut user] = [FILETIME::default(); 4];
    GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user).ok()?;
    let ticks = |time: FILETIME| u64::from(time.dwHighDateTime) << 32 | u64::from(time.dwLowDateTime);
    let mut memory = PROCESS_MEMORY_COUNTERS_EX2::default();
    let size = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX2>() as u32;
    GetProcessMemoryInfo(handle, (&raw mut memory).cast::<c_void>().cast::<PROCESS_MEMORY_COUNTERS>(), size).ok()?;
    Some((ticks(kernel) + ticks(user), memory.PrivateWorkingSetSize as u64))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CARD: &str = "luid_0x00000000_0x0000d1f3";

    #[test]
    fn a_card_is_as_busy_as_its_busiest_engine() {
        let engine = |pid: u32, engine: u32, load: f64| (format!("pid_{pid}_luid_0x00000000_0x0000D1F3_phys_0_eng_{engine}_engtype_3D"), load);
        let engines = [engine(7, 0, 20.0), engine(8, 0, 15.0), engine(8, 1, 30.0), ("pid_7_luid_0x00000000_0x00000001_phys_0_eng_0_engtype_3D".into(), 99.0)];
        assert_eq!(busiest(&engines, CARD, None), 0.35);
        assert_eq!(busiest(&engines, CARD, Some(&HashSet::from([8]))), 0.3);
        assert_eq!(busiest(&engines, CARD, Some(&HashSet::from([9]))), 0.0);
    }

    #[test]
    fn a_family_is_everything_started_from_the_first() {
        // 5 started itself, as a reused number may seem to
        let parents = [(2, 1), (3, 2), (4, 9), (5, 5), (1, 0)];
        assert_eq!(family(1, &parents), HashSet::from([1, 2, 3]));
    }

    #[test]
    fn this_pc_answers() {
        let reading = read();
        assert!(reading["cpu"].as_f64().is_some_and(|load| (0.0..=1.0).contains(&load)), "{reading}");
        assert!(reading["memory"]["used"].as_u64() < reading["memory"]["total"].as_u64());
        assert!(reading["latticeMemory"].as_u64().is_some_and(|bytes| bytes > 0));
        println!("{reading:#}");
    }
}
