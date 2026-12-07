//! Junk: the places Windows and apps fill with throwaway files (temporary files, caches, crash
//! reports…). Each kind is a list of folders; cleaning removes the files inside them, never the
//! folders the apps expect to find. Files that are in use are skipped, not forced.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::Serialize;

pub struct Source {
    pub label: String,
    pub path: PathBuf,
    /// only files whose names start with this (for the thumbnail cache)
    pub prefix: Option<&'static str>,
    /// only files whose names end with one of these
    pub exts: &'static [&'static str],
    /// leave files newer than this alone (programs may still be using fresh temporary files)
    pub min_age_days: u64,
    /// look in folders inside too
    pub deep: bool,
}

pub struct Kind {
    pub id: &'static str,
    pub name: &'static str,
    pub about: &'static str,
    /// ticked when the page opens
    pub picked: bool,
    /// to the Recycle Bin (things you might want back) instead of removed for good
    pub recycle: bool,
    pub sources: Vec<Source>,
}

#[derive(Serialize)]
pub struct PlaceOut {
    pub label: String,
    pub path: String,
    pub size: u64,
    pub files: u64,
}

#[derive(Serialize)]
pub struct KindOut {
    pub id: &'static str,
    pub name: &'static str,
    pub about: &'static str,
    pub picked: bool,
    pub recycle: bool,
    pub size: u64,
    pub files: u64,
    pub places: Vec<PlaceOut>,
}

fn var(name: &str) -> PathBuf {
    env::var_os(name).map(PathBuf::from).unwrap_or_default()
}

fn src(label: impl Into<String>, path: PathBuf) -> Source {
    Source { label: label.into(), path, prefix: None, exts: &[], min_age_days: 0, deep: true }
}

/// Every browser profile folder (Default, Profile 1…) inside a Chromium-style "User Data" folder.
fn chromium_profiles(user_data: &Path) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(user_data) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().into_owned();
            if n == "Default" || n.starts_with("Profile ") || n == "Guest Profile" {
                out.push((n, e.path()));
            }
        }
    }
    out
}

pub fn kinds() -> Vec<Kind> {
    let local = var("LOCALAPPDATA");
    let roaming = var("APPDATA");
    let home = var("USERPROFILE");
    let windir = env::var_os("WINDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let progdata = env::var_os("ProgramData").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));

    // ---- browser caches (the saved copies of web pages; logins, history and bookmarks are not touched)
    let mut browser = Vec::new();
    let chromiums: [(&str, PathBuf); 5] = [
        ("Chrome", local.join(r"Google\Chrome\User Data")),
        ("Edge", local.join(r"Microsoft\Edge\User Data")),
        ("Brave", local.join(r"BraveSoftware\Brave-Browser\User Data")),
        ("Vivaldi", local.join(r"Vivaldi\User Data")),
        ("Opera", roaming.join(r"Opera Software\Opera Stable")),
    ];
    for (who, ud) in chromiums {
        let profiles = if who == "Opera" { vec![("".to_string(), ud.clone())] } else { chromium_profiles(&ud) };
        for (prof, pdir) in profiles {
            let tag = if prof.is_empty() || prof == "Default" { who.to_string() } else { format!("{who} · {prof}") };
            for sub in ["Cache", "Code Cache", "GPUCache"] {
                let p = pdir.join(sub);
                if p.exists() {
                    browser.push(src(format!("{tag} — {sub}"), p));
                }
            }
        }
    }
    for base in [local.join(r"Mozilla\Firefox\Profiles"), local.join(r"Waterfox\Profiles"), local.join(r"LibreWolf\Profiles")] {
        if let Ok(rd) = fs::read_dir(&base) {
            for e in rd.flatten() {
                let p = e.path().join("cache2");
                if p.exists() {
                    let who = base.parent().and_then(|x| x.file_name()).map(|x| x.to_string_lossy().into_owned()).unwrap_or_default();
                    browser.push(src(format!("{who} — {}", e.file_name().to_string_lossy()), p));
                }
            }
        }
    }

    // ---- thumbnail and icon caches (Windows makes them again when it needs them)
    let explorer = local.join(r"Microsoft\Windows\Explorer");
    let thumbs = vec![
        Source { prefix: Some("thumbcache_"), deep: false, ..src("Picture thumbnails", explorer.clone()) },
        Source { prefix: Some("iconcache_"), deep: false, ..src("Icon cache", explorer) },
    ];

    // ---- old installers sitting in Downloads
    let installers = vec![Source {
        exts: &[".exe", ".msi", ".msix", ".msixbundle", ".appx"],
        min_age_days: 30,
        deep: false,
        ..src("Downloads", home.join("Downloads"))
    }];

    let all = vec![
        Kind {
            id: "temp",
            name: "Temporary files",
            about: "Files programs made while working and forgot to remove. Ones from the last day are left alone.",
            picked: true,
            recycle: false,
            sources: vec![
                Source { min_age_days: 1, ..src("Your temporary folder", var("TEMP")) },
                Source { min_age_days: 1, ..src("Windows temporary folder", windir.join("Temp")) },
            ],
        },
        Kind {
            id: "browser",
            name: "Browser caches",
            about: "Saved copies of websites, so pages open faster. They come back as you browse. Logins, history and bookmarks stay.",
            picked: true,
            recycle: false,
            sources: browser,
        },
        Kind {
            id: "shader",
            name: "Graphics caches",
            about: "Shaders your graphics card saved for games and apps. They're rebuilt the next time each game runs.",
            picked: true,
            recycle: false,
            sources: vec![
                src("DirectX", local.join("D3DSCache")),
                src("NVIDIA DirectX", local.join(r"NVIDIA\DXCache")),
                src("NVIDIA OpenGL", local.join(r"NVIDIA\GLCache")),
                src("AMD DirectX", local.join(r"AMD\DxCache")),
                src("AMD Vulkan", local.join(r"AMD\VkCache")),
            ],
        },
        Kind {
            id: "crash",
            name: "Crash reports",
            about: "Memory dumps and error reports saved when an app crashed.",
            picked: true,
            recycle: false,
            sources: vec![
                src("Crash dumps", local.join("CrashDumps")),
                src("Your error reports", local.join(r"Microsoft\Windows\WER")),
                src("Error reports (all users)", progdata.join(r"Microsoft\Windows\WER")),
            ],
        },
        Kind {
            id: "thumbs",
            name: "Thumbnail cache",
            about: "Little previews of your pictures and videos. Windows makes them again when you open a folder.",
            picked: true,
            recycle: false,
            sources: thumbs,
        },
        Kind {
            id: "update",
            name: "Windows Update leftovers",
            about: "Update files already installed. Most need WinSweep to be run as administrator to remove.",
            picked: true,
            recycle: false,
            sources: vec![
                src("Update downloads", windir.join(r"SoftwareDistribution\Download")),
                src("Delivery Optimization", windir.join(r"ServiceProfiles\NetworkService\AppData\Local\Microsoft\Windows\DeliveryOptimization\Cache")),
            ],
        },
        Kind {
            id: "dev",
            name: "Developer caches",
            about: "Downloaded packages kept by npm, pip, yarn and cargo. Projects download them again when they need them, which can be slow.",
            picked: false,
            recycle: false,
            sources: vec![
                src("npm", local.join("npm-cache")),
                src("pip", local.join(r"pip\cache")),
                src("yarn", local.join(r"Yarn\Cache")),
                src("cargo downloads", home.join(r".cargo\registry\cache")),
            ],
        },
        Kind {
            id: "installers",
            name: "Old installers",
            about: "Setup files in Downloads older than a month. The apps are already installed. They go to the Recycle Bin.",
            picked: false,
            recycle: true,
            sources: installers,
        },
    ];
    all.into_iter().filter(|k| !k.sources.is_empty()).collect()
}

fn wanted(s: &Source, name: &str, md: &fs::Metadata, now: SystemTime) -> bool {
    let lower = name.to_ascii_lowercase();
    if let Some(p) = s.prefix {
        if !lower.starts_with(p) {
            return false;
        }
    }
    if !s.exts.is_empty() && !s.exts.iter().any(|e| lower.ends_with(e)) {
        return false;
    }
    if s.min_age_days > 0 {
        let age = md.modified().ok().and_then(|m| now.duration_since(m).ok()).unwrap_or(Duration::ZERO);
        if age < Duration::from_secs(s.min_age_days * 86_400) {
            return false;
        }
    }
    true
}

/// Visit every file a source covers.
fn each_file(s: &Source, f: &mut dyn FnMut(&Path, &fs::Metadata)) {
    let now = SystemTime::now();
    let mut stack = vec![s.path.clone()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                if s.deep {
                    stack.push(e.path());
                }
                continue;
            }
            let Ok(md) = e.metadata() else { continue };
            if wanted(s, &e.file_name().to_string_lossy(), &md, now) {
                f(&e.path(), &md);
            }
        }
    }
}

pub fn measure(k: &Kind) -> KindOut {
    let mut places = Vec::new();
    for s in &k.sources {
        let (mut size, mut files) = (0u64, 0u64);
        each_file(s, &mut |_, md| {
            size += md.len();
            files += 1;
        });
        if files > 0 {
            places.push(PlaceOut { label: s.label.clone(), path: s.path.to_string_lossy().into_owned(), size, files });
        }
    }
    places.sort_by(|a, b| b.size.cmp(&a.size));
    KindOut {
        id: k.id,
        name: k.name,
        about: k.about,
        picked: k.picked,
        recycle: k.recycle,
        size: places.iter().map(|p| p.size).sum(),
        files: places.iter().map(|p| p.files).sum(),
        places,
    }
}

/// Remove the files a kind covers. Returns (bytes freed, files removed, files skipped because they were in use or protected).
pub fn clean(k: &Kind) -> (u64, u64, u64) {
    let (mut freed, mut done, mut skipped) = (0u64, 0u64, 0u64);
    let mut to_recycle = Vec::new();
    for s in &k.sources {
        let mut list = Vec::new();
        each_file(s, &mut |p, md| list.push((p.to_path_buf(), md.len())));
        for (p, size) in list {
            if k.recycle {
                to_recycle.push((p, size));
            } else if fs::remove_file(&p).is_ok() {
                freed += size;
                done += 1;
            } else {
                skipped += 1;
            }
        }
        if !k.recycle && s.deep {
            remove_empty_dirs(&s.path, true);
        }
    }
    if !to_recycle.is_empty() {
        let paths: Vec<PathBuf> = to_recycle.iter().map(|(p, _)| p.clone()).collect();
        crate::win::recycle(&paths);
        for (p, size) in to_recycle {
            if p.exists() {
                skipped += 1;
            } else {
                freed += size;
                done += 1;
            }
        }
    }
    (freed, done, skipped)
}

/// Tidy away folders left empty inside a cache (but keep the cache folder itself).
fn remove_empty_dirs(dir: &Path, top: bool) {
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            if e.file_type().map(|t| t.is_dir() && !t.is_symlink()).unwrap_or(false) {
                remove_empty_dirs(&e.path(), false);
            }
        }
    }
    if !top {
        let _ = fs::remove_dir(dir); // only works when it's empty
    }
}
