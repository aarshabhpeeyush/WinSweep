//! The Windows bits: drives and how full they are, the Recycle Bin, and "show in File Explorer".

use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Serialize)]
pub struct Drive {
    pub path: String,
    pub label: String,
    pub total: u64,
    pub free: u64,
    pub kind: &'static str,
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
pub fn drives() -> Vec<Drive> {
    use windows_sys::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};
    let mut out = Vec::new();
    let mask = unsafe { GetLogicalDrives() };
    for i in 0..26u32 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let root = format!("{}:\\", (b'A' + i as u8) as char);
        let w = wide(&root);
        let kind = match unsafe { GetDriveTypeW(w.as_ptr()) } {
            2 => "removable",
            3 => "fixed",
            4 => "network",
            5 => "disc",
            _ => continue,
        };
        let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
        if unsafe { GetDiskFreeSpaceExW(w.as_ptr(), &mut avail, &mut total, &mut free) } == 0 || total == 0 {
            continue; // an empty card reader or disc drive
        }
        let mut name = [0u16; 261];
        let ok = unsafe { GetVolumeInformationW(w.as_ptr(), name.as_mut_ptr(), name.len() as u32, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), 0) };
        let label = if ok != 0 { String::from_utf16_lossy(&name[..name.iter().position(|&c| c == 0).unwrap_or(0)]) } else { String::new() };
        out.push(Drive { path: root, label, total, free, kind });
    }
    out
}

/// Send things to the Recycle Bin, all in one go. If something is too big for the Recycle Bin,
/// Windows itself asks before removing it for good (that's the "nuke warning").
#[cfg(windows)]
pub fn recycle(paths: &[PathBuf]) -> bool {
    use windows_sys::Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW};
    if paths.is_empty() {
        return true;
    }
    // the shell wants COM ready on this thread (harmless if it already is)
    unsafe { windows_sys::Win32::System::Com::CoInitializeEx(std::ptr::null(), windows_sys::Win32::System::Com::COINIT_APARTMENTTHREADED as u32) };
    // a list of paths, each ending in \0, with one more \0 at the end
    let mut from: Vec<u16> = Vec::new();
    for p in paths {
        from.extend(p.as_os_str().to_string_lossy().encode_utf16());
        from.push(0);
    }
    from.push(0);
    let mut op = SHFILEOPSTRUCTW {
        hwnd: std::ptr::null_mut(),
        wFunc: FO_DELETE as u32,
        pFrom: from.as_ptr(),
        pTo: std::ptr::null(),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING | FOF_NOERRORUI) as u16,
        fAnyOperationsAborted: 0,
        hNameMappings: std::ptr::null_mut(),
        lpszProgressTitle: std::ptr::null(),
    };
    let r = unsafe { SHFileOperationW(&mut op) };
    r == 0 && op.fAnyOperationsAborted == 0
}

/// How much is in the Recycle Bin on every drive: (bytes, items).
#[cfg(windows)]
pub fn bin_size() -> (u64, u64) {
    use windows_sys::Win32::UI::Shell::{SHQueryRecycleBinW, SHQUERYRBINFO};
    let mut info = SHQUERYRBINFO { cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32, i64Size: 0, i64NumItems: 0 };
    if unsafe { SHQueryRecycleBinW(std::ptr::null(), &mut info) } == 0 {
        (info.i64Size.max(0) as u64, info.i64NumItems.max(0) as u64)
    } else {
        (0, 0)
    }
}

#[cfg(windows)]
pub fn empty_bin() -> bool {
    use windows_sys::Win32::UI::Shell::{SHEmptyRecycleBinW, SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND};
    unsafe { SHEmptyRecycleBinW(std::ptr::null_mut(), std::ptr::null(), SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND) == 0 }
}

pub fn reveal(path: &Path) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let p = path.to_string_lossy();
        // explorer wants /select,"C:\folder\file" written exactly like that, so the argument is passed as-is
        let arg = if path.parent().is_none() { format!("\"{p}\"") } else { format!("/select,\"{p}\"") };
        let _ = std::process::Command::new("explorer.exe").raw_arg(arg).spawn();
    }
}

/// Places Windows needs to keep running. WinSweep never removes anything in here.
pub fn protected(path: &Path) -> bool {
    let s = path.to_string_lossy().to_ascii_lowercase();
    let s = s.trim_end_matches('\\');
    if s.len() <= 2 {
        return true; // a whole drive
    }
    let rest = &s[2..]; // without "c:"
    const DIRS: [&str; 9] = [
        r"\windows",
        r"\program files",
        r"\program files (x86)",
        r"\programdata",
        r"\$recycle.bin",
        r"\system volume information",
        r"\recovery",
        r"\boot",
        r"\$winreagent",
    ];
    const FILES: [&str; 5] = [r"\pagefile.sys", r"\hiberfil.sys", r"\swapfile.sys", r"\dumpstack.log.tmp", r"\bootmgr"];
    DIRS.iter().any(|d| rest == *d || rest.starts_with(&format!("{d}\\"))) || FILES.contains(&rest)
}
