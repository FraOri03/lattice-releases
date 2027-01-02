//! What the program asks of Windows. `mac.rs` answers the same questions there.

use std::ffi::OsStr;
use std::fs;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::MetadataExt;
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::time::Duration;

use tauri::webview::PlatformWebview;
use tauri::{AppHandle, WebviewWindow, WebviewWindowBuilder, Wry};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Profile2, ICoreWebView2Settings4, ICoreWebView2_13, COREWEBVIEW2_BROWSING_DATA_KINDS_GENERAL_AUTOFILL,
};
use webview2_com::{ClearBrowsingDataCompletedHandler, WindowCloseRequestedEventHandler};
use windows::core::{w, Interface, HSTRING, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, LocalFree, ERROR_CANCELLED, ERROR_SUCCESS, HANDLE, HLOCAL, HWND};
use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
use windows::Win32::Storage::FileSystem::{
    GetDiskFreeSpaceExW, GetLogicalDrives, GetVolumeInformationW, ReplaceFileW, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_SYSTEM, REPLACE_FILE_FLAGS,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
};
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32};
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectBasicAccountingInformation, JobObjectExtendedLimitInformation, QueryInformationJobObject,
    SetInformationJobObject, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows::Win32::System::Registry::{RegCloseKey, RegOpenKeyExW, HKEY, HKEY_CLASSES_ROOT, KEY_READ};
use windows::Win32::System::Threading::{OpenThread, ResumeThread, TerminateProcess, CREATE_NO_WINDOW, CREATE_SUSPENDED, THREAD_SUSPEND_RESUME};
use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
use windows::Win32::UI::Shell::{FileOpenDialog, FileSaveDialog, IFileDialog, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH};
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SHUTTINGDOWN};

/// The address of the page. The vault belongs to it: it can never change.
pub const ORIGIN: &str = "http://lattice.localhost";
/// What the server is told this is.
pub const AGENT: &str = "Windows NT 10.0; Win64; x64";

/// Before there was a way to sign in, every page was told that its user had chosen
/// to do without (`AccountProvider`'s key). That was nobody's choice: ask, once.
pub const SCRIPT: &str = "if (top === self && location.hostname === 'lattice.localhost') {
  try {
    if (!localStorage.getItem('lattice-program-asks')) {
      localStorage.removeItem('lattice-login-skipped')
      localStorage.setItem('lattice-program-asks', '1')
    }
  } catch {}
}";

/* ---------------- windows ---------------- */

pub fn prepare(builder: WebviewWindowBuilder<'_, Wry, AppHandle>) -> WebviewWindowBuilder<'_, Wry, AppHandle> {
    builder
}

pub fn dress(window: &WebviewWindow) -> tauri::Result<()> {
    let closed = window.clone();
    window.with_webview(move |webview| {
        if let Err(error) = remember_nothing_typed(&webview) {
            eprintln!("what is typed in fields will be remembered: {error}");
        }
        if let Err(error) = close_with_the_page(&webview, closed) {
            eprintln!("a window its page closes will stay: {error}");
        }
    })
}

/// `window.close()` ends the page and leaves its frame on screen, empty: take that away too.
fn close_with_the_page(webview: &PlatformWebview, window: WebviewWindow) -> webview2_com::Result<()> {
    let handler = WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
        crate::end(&window);
        Ok(())
    }));
    let mut token = 0;
    unsafe { webview.controller().CoreWebView2()?.add_WindowCloseRequested(&handler, &mut token)? };
    Ok(())
}

/// Edge keeps what is typed in fields to suggest it again, in clear and whatever the
/// page says: the titles of an encrypted vault too. The program is no place to fill in forms.
fn remember_nothing_typed(webview: &PlatformWebview) -> windows::core::Result<()> {
    let settings = unsafe { webview.controller().CoreWebView2()?.Settings()? };
    unsafe { settings.cast::<ICoreWebView2Settings4>()?.SetIsGeneralAutofillEnabled(false) }
}

/// Have it forget what earlier versions let it keep. Whether it did.
pub fn forget_typed(window: &WebviewWindow, patience: Duration) -> bool {
    let (done, wait) = std::sync::mpsc::channel();
    let asked = window.with_webview(move |webview| {
        let told = done.clone();
        let handler = ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
            let _ = told.send(result.is_ok());
            Ok(())
        }));
        let ask = || unsafe {
            let profile = webview.controller().CoreWebView2()?.cast::<ICoreWebView2_13>()?.Profile()?;
            profile.cast::<ICoreWebView2Profile2>()?.ClearBrowsingData(COREWEBVIEW2_BROWSING_DATA_KINDS_GENERAL_AUTOFILL, &handler)
        };
        if ask().is_err() {
            let _ = done.send(false);
        }
    });
    asked.is_ok() && wait.recv_timeout(patience).unwrap_or(false)
}

/* ---------------- secrets ---------------- */

/// Encrypt for this user of this PC, or read back what was. `bound` has to be the same both times.
pub fn sealed(bytes: &[u8], bound: &[u8], seal: bool) -> Option<Vec<u8>> {
    let blob = |bytes: &[u8]| Some(CRYPT_INTEGER_BLOB { cbData: bytes.len().try_into().ok()?, pbData: bytes.as_ptr().cast_mut() });
    let (input, with) = (blob(bytes)?, blob(bound)?);
    let with = (!bound.is_empty()).then_some(&with as *const _);
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        let done = if seal {
            CryptProtectData(&input, None, with, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, None, with, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        };
        done.ok()?;
        let given = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let answer = given.to_vec();
        given.fill(0);
        LocalFree(Some(HLOCAL(output.pbData.cast())));
        Some(answer)
    }
}

/* ---------------- other apps ---------------- */

/// Where programs keep what is theirs.
pub fn local_data() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
}

/// Whether an app is here: Windows knows it by the address that opens it.
pub fn has_app(scheme: &str, _name: &str) -> bool {
    let mut key = HKEY::default();
    let found = unsafe { RegOpenKeyExW(HKEY_CLASSES_ROOT, &HSTRING::from(scheme), None, KEY_READ, &mut key) } == ERROR_SUCCESS;
    if found {
        let _ = unsafe { RegCloseKey(key) };
    }
    found
}

pub fn open_app(scheme: &str, _name: &str) -> bool {
    tauri_plugin_opener::open_url(format!("{scheme}://"), None::<&str>).is_ok()
}

/// Whether a program will still be where it is tomorrow.
pub fn stays(_program: &Path) -> bool {
    true
}

/// Whether an installer put this program where it is: it leaves beside it what takes it away.
pub fn is_installed() -> bool {
    std::env::current_exe().is_ok_and(|program| program.with_file_name("uninstall.exe").is_file())
}

/// Whether the PC is being turned off, or its user is signing out: Windows ends what is started now.
pub fn is_shutting_down() -> bool {
    unsafe { GetSystemMetrics(SM_SHUTTINGDOWN) != 0 }
}

/* ---------------- files ---------------- */

/// `name:stream` is another content of the same file.
pub fn is_a_name(name: &str) -> bool {
    !name.contains(':')
}

/// What Explorer hides, `.git` among it.
pub fn is_hidden(_name: &OsStr, facts: &fs::Metadata) -> bool {
    facts.file_attributes() & (FILE_ATTRIBUTE_HIDDEN.0 | FILE_ATTRIBUTE_SYSTEM.0) != 0
}

/// Put a file in another's place, which keeps its permissions and the day it was made.
pub fn swap(file: &Path, with: &Path) -> std::io::Result<()> {
    let wide = |path: &Path| path.as_os_str().encode_wide().chain([0]).collect::<Vec<u16>>();
    let (to, from) = (wide(file), wide(with));
    let swapped = unsafe { ReplaceFileW(PCWSTR(to.as_ptr()), PCWSTR(from.as_ptr()), PCWSTR::null(), REPLACE_FILE_FLAGS(0), None, None) };
    // a disk that has no such call, as some on the network
    swapped.or_else(|_| fs::rename(with, file).map_err(Into::into)).map_err(|error: windows::core::Error| std::io::Error::from(error))
}

/// What the user is asked to pick.
pub enum Ask<'a> {
    Folder,
    /// A project in a file, to open.
    Open,
    /// Where to put one, and the name it starts with.
    Save(&'a str),
}

/// Windows' own window for picking a folder or a file. `None` when it was closed without.
pub fn pick(window: &WebviewWindow, ask: Ask) -> Result<Option<PathBuf>, String> {
    let window = window.clone();
    let (folder, name) = (matches!(ask, Ask::Folder), if let Ask::Save(name) = ask { Some(crate::ocs::file_name(name)) } else { None });
    // it wants a thread of its own, set up its way
    std::thread::spawn(move || unsafe {
        let ready = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let picked = (|| {
            let kind = if name.is_some() { &FileSaveDialog } else { &FileOpenDialog };
            let dialog: IFileDialog = CoCreateInstance(kind, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(dialog.GetOptions()? | FOS_FORCEFILESYSTEM | if folder { FOS_PICKFOLDERS } else { Default::default() })?;
            if !folder {
                dialog.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: w!("Lattice (*.ocs)"), pszSpec: w!("*.ocs") }])?;
                dialog.SetDefaultExtension(w!("ocs"))?;
            }
            if let Some(name) = &name {
                dialog.SetFileName(&HSTRING::from(name.as_str()))?;
            }
            dialog.Show(window.hwnd().ok().map(|own| HWND(own.0)))?;
            let name = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let path = name.to_string();
            CoTaskMemFree(Some(name.0 as *const _));
            Ok(path.ok().map(PathBuf::from))
        })();
        if ready.is_ok() {
            CoUninitialize();
        }
        match picked {
            Err(error) if error == windows::core::Error::from(ERROR_CANCELLED) => Ok(None),
            picked => picked.map_err(|error: windows::core::Error| error.message()),
        }
    })
    .join()
    .unwrap_or_else(|_| Err("the window did not open".into()))
}

/* ---------------- Drive's folder ---------------- */

/// A letter of a name as Google's program writes it on a disk, where some are not allowed.
pub fn on_disk(letter: char) -> char {
    if letter < ' ' || r#"<>:"/\|?*"#.contains(letter) { '_' } else { letter }
}

/// Where "My Drive" may be: on the disk Google's program makes, or in the user's
/// own folder when it keeps whole copies there.
pub fn drive_roots() -> Vec<PathBuf> {
    let letters = unsafe { GetLogicalDrives() };
    let disks = (0..26u8).filter(|bit| letters & (1 << bit) != 0).map(|bit| format!("{}:\\", (b'A' + bit) as char));
    let drives = disks.filter(|disk| label(disk).as_deref() == Some("Google Drive")).map(PathBuf::from);
    drives.chain(std::env::var_os("USERPROFILE").map(PathBuf::from)).collect()
}

/// Windows asks nobody before a program looks in a folder of its user.
pub fn may_look(_name: &OsStr) -> bool {
    true
}

fn label(disk: &str) -> Option<String> {
    let disk: Vec<u16> = disk.encode_utf16().chain([0]).collect();
    let mut name = [0; 64];
    unsafe { GetVolumeInformationW(PCWSTR(disk.as_ptr()), Some(&mut name), None, None, None, None) }.ok()?;
    let end = name.iter().position(|letter| *letter == 0)?;
    Some(String::from_utf16_lossy(&name[..end]))
}

/// The room left on the disk a folder is on.
pub fn free(folder: &Path) -> Option<u64> {
    let mut free = 0;
    unsafe { GetDiskFreeSpaceExW(&HSTRING::from(folder), Some(&mut free), None, None) }.ok()?;
    Some(free)
}

/* ---------------- ComfyUI ---------------- */

pub fn comfy_desktop() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|folder| PathBuf::from(folder).join("Comfy Desktop"))
}

/// Where Python is in an environment, and in a folder it was put in whole.
pub const PYTHON: [&str; 2] = ["Scripts/python.exe", "python.exe"];

/// A process and all it starts. They end when this does, and so when Lattice ends, however it ends.
pub struct Job(HANDLE);
// a handle to a job is good on any thread
unsafe impl Send for Job {}

impl Job {
    /// Start a program in one, out of sight.
    pub fn start(command: &mut Command) -> std::io::Result<Self> {
        // held until it is in the job, or what it starts first would be out of it
        let child = command.creation_flags(CREATE_NO_WINDOW.0 | CREATE_SUSPENDED.0).spawn()?;
        Ok(Self::around(&child).inspect_err(|_| {
            let _ = unsafe { TerminateProcess(HANDLE(child.as_raw_handle()), 1) };
        })?)
    }

    /// Put a process that has not run yet in one, and let it run.
    fn around(child: &Child) -> windows::core::Result<Self> {
        let job = Job(unsafe { CreateJobObjectW(None, PCWSTR::null()) }?);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        unsafe {
            SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size_of_val(&limits) as u32)?;
            AssignProcessToJobObject(job.0, HANDLE(child.as_raw_handle()))?;
        }
        resume(child.id())?;
        Ok(job)
    }

    fn count(&self) -> u32 {
        let mut facts = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        let read = unsafe { QueryInformationJobObject(Some(self.0), JobObjectBasicAccountingInformation, (&raw mut facts).cast(), size_of_val(&facts) as u32, None) };
        read.map_or(0, |()| facts.ActiveProcesses)
    }

    pub fn is_alive(&self) -> bool {
        self.count() > 0
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

/// Let a process made suspended run: it has one thread, which only a list of all of them gives.
fn resume(process: u32) -> windows::core::Result<()> {
    unsafe {
        let list = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0)?;
        let mut thread = THREADENTRY32 { dwSize: size_of::<THREADENTRY32>() as u32, ..Default::default() };
        let mut next = Thread32First(list, &mut thread);
        while next.is_ok() && thread.th32OwnerProcessID != process {
            next = Thread32Next(list, &mut thread);
        }
        let _ = CloseHandle(list);
        next?;
        let thread = OpenThread(THREAD_SUSPEND_RESUME, false, thread.th32ThreadID)?;
        ResumeThread(thread);
        CloseHandle(thread)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn what_a_job_starts_ends_with_it() {
        // a program that starts another, as Python's own does in an environment
        let mut child = Command::new("cmd").args(["/c", "ping -n 60 127.0.0.1 >nul"]).creation_flags(CREATE_NO_WINDOW.0 | CREATE_SUSPENDED.0).spawn().unwrap();
        let job = Job::around(&child).unwrap();
        let by = Instant::now() + Duration::from_secs(10);
        while job.count() < 2 && Instant::now() < by {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(job.count() >= 2, "both are in it");
        assert!(child.try_wait().unwrap().is_none() && job.is_alive());
        drop(job);
        assert!(child.wait().is_ok());
    }
}
