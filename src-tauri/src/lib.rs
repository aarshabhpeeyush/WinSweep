//! WinSweep desktop app (Rust + Tauri): measures drives and folders, shows them as a box map,
//! finds junk, and sends what you pick to the Recycle Bin. The page (public/) calls the commands below.

mod junk;
mod scan;
mod win;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

struct Measured {
    root: PathBuf,
    tree: scan::Node,
}

#[derive(Default)]
struct App {
    measured: Mutex<Option<Measured>>,
    progress: Mutex<Arc<scan::Progress>>,
    busy: AtomicBool,
}

// ---------------------------------------------------------------- places to measure

#[tauri::command]
fn drives() -> Vec<win::Drive> {
    win::drives()
}

#[derive(Serialize)]
struct Place {
    name: &'static str,
    path: String,
}

#[tauri::command]
fn places() -> Vec<Place> {
    let home = PathBuf::from(std::env::var_os("USERPROFILE").unwrap_or_default());
    let mut out = vec![Place { name: "Your folder", path: home.to_string_lossy().into_owned() }];
    for (name, sub) in [("Downloads", "Downloads"), ("Desktop", "Desktop"), ("Documents", "Documents"), ("Pictures", "Pictures"), ("Videos", "Videos"), ("App data", r"AppData\Local")] {
        let p = home.join(sub);
        if p.is_dir() {
            out.push(Place { name, path: p.to_string_lossy().into_owned() });
        }
    }
    out
}

// ---------------------------------------------------------------- measuring

#[tauri::command]
fn scan_start(app: AppHandle, state: State<'_, App>, path: String) -> Result<(), String> {
    // "*" = the whole PC: every internal drive (USB sticks, discs and network drives are left out)
    let whole_pc = path == "*";
    let drives: Vec<PathBuf> = if whole_pc { win::drives().into_iter().filter(|d| d.kind == "fixed").map(|d| PathBuf::from(d.path)).collect() } else { Vec::new() };
    let root = if whole_pc { PathBuf::new() } else { PathBuf::from(&path) };
    if whole_pc && drives.is_empty() {
        return Err("WinSweep couldn't find any drives.".into());
    }
    if !whole_pc && !root.is_dir() {
        return Err(format!("{path} isn't a folder WinSweep can open."));
    }
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err("Already measuring.".into());
    }
    let progress = Arc::new(scan::Progress::default());
    *state.progress.lock().unwrap() = progress.clone();

    // tell the page how it's going, a few times a second
    let (app2, p2) = (app.clone(), progress.clone());
    let started = Instant::now();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(140));
        let st = app2.state::<App>();
        if !st.busy.load(Ordering::SeqCst) {
            break;
        }
        let current = p2.current.lock().map(|c| c.clone()).unwrap_or_default();
        let _ = app2.emit("scan-progress", json!({
            "files": p2.files.load(Ordering::Relaxed),
            "bytes": p2.bytes.load(Ordering::Relaxed),
            "current": current,
            "secs": started.elapsed().as_secs_f64(),
        }));
    });

    std::thread::spawn(move || {
        let tree = if whole_pc { scan::measure_all(&drives, &progress) } else { scan::measure(&root, &progress) };
        let cancelled = progress.cancel.load(Ordering::SeqCst);
        let st = app.state::<App>();
        let summary = json!({ "cancelled": cancelled, "size": tree.size, "files": tree.files, "secs": started.elapsed().as_secs_f64(), "root": if whole_pc { "This PC".to_string() } else { root.to_string_lossy().into_owned() }, "arg": path });
        if !cancelled {
            *st.measured.lock().unwrap() = Some(Measured { root, tree });
        }
        st.busy.store(false, Ordering::SeqCst);
        let _ = app.emit("scan-done", summary);
    });
    Ok(())
}

#[tauri::command]
fn scan_stop(state: State<'_, App>) {
    state.progress.lock().unwrap().cancel.store(true, Ordering::SeqCst);
}

// ---------------------------------------------------------------- what's inside a folder (for the box map)

#[derive(Serialize)]
struct Mini {
    /// its place in the folder, so the page can open it directly
    i: u32,
    name: String,
    size: u64,
    dir: bool,
}

#[derive(Serialize)]
struct Item {
    i: u32,
    name: String,
    size: u64,
    files: u32,
    dir: bool,
    mtime: i64,
    locked: bool,
    protected: bool,
    /// inside AppData: removing it can reset or break an app
    careful: bool,
    /// the biggest things inside (folders only), drawn as smaller boxes inside the box
    inner: Vec<Mini>,
}

#[derive(Serialize)]
struct Crumb {
    name: String,
    route: Vec<u32>,
}

#[derive(Serialize)]
struct View {
    path: String,
    size: u64,
    files: u32,
    route: Vec<u32>,
    crumbs: Vec<Crumb>,
    items: Vec<Item>,
    rest_count: u32,
    rest_size: u64,
}

fn careful(p: &Path) -> bool {
    p.to_string_lossy().to_ascii_lowercase().contains(r"\appdata\")
}

#[tauri::command]
fn children(state: State<'_, App>, route: Vec<u32>) -> Result<View, String> {
    let g = state.measured.lock().unwrap();
    let m = g.as_ref().ok_or("Nothing measured yet.")?;
    let node = scan::at(&m.tree, &route).ok_or("That folder isn't there any more.")?;
    let here = scan::path_of(&m.root, &m.tree, &route).unwrap_or_default();

    let mut crumbs = vec![Crumb { name: m.tree.name.to_string(), route: vec![] }];
    let mut n = &m.tree;
    for (depth, &i) in route.iter().enumerate() {
        n = &n.kids[i as usize];
        crumbs.push(Crumb { name: n.name.to_string(), route: route[..=depth].to_vec() });
    }

    const SHOWN: usize = 160;
    let live: Vec<(usize, &scan::Node)> = node.kids.iter().enumerate().filter(|(_, k)| !k.gone && k.size > 0).collect();
    let items = live
        .iter()
        .take(SHOWN)
        .map(|&(i, k)| {
            let p = here.join(&*k.name);
            Item {
                i: i as u32,
                name: k.name.to_string(),
                size: k.size,
                files: k.files,
                dir: k.dir,
                mtime: k.mtime,
                locked: k.locked,
                protected: win::protected(&p),
                careful: careful(&p),
                inner: k.kids.iter().enumerate().filter(|(_, c)| !c.gone && c.size > 0).take(30).map(|(ci, c)| Mini { i: ci as u32, name: c.name.to_string(), size: c.size, dir: c.dir }).collect(),
            }
        })
        .collect();
    let rest: Vec<_> = live.iter().skip(SHOWN).collect();
    Ok(View {
        path: if here.as_os_str().is_empty() { m.tree.name.to_string() } else { here.to_string_lossy().into_owned() },
        size: node.size,
        files: node.files,
        route,
        crumbs,
        items,
        rest_count: rest.len() as u32,
        rest_size: rest.iter().map(|(_, k)| k.size).sum(),
    })
}

// ---------------------------------------------------------------- big and old files

#[derive(Serialize)]
struct FileRow {
    route: Vec<u32>,
    name: String,
    folder: String,
    size: u64,
    mtime: i64,
    protected: bool,
    careful: bool,
}

#[tauri::command]
fn file_list(state: State<'_, App>, which: String) -> Result<Vec<FileRow>, String> {
    let g = state.measured.lock().unwrap();
    let m = g.as_ref().ok_or("Nothing measured yet.")?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let year_ago = now - 365 * 86_400;
    let mut found = Vec::new();
    match which.as_str() {
        "big" => scan::collect_files(&m.tree, &|n| n.size >= 50 << 20, &mut found),
        _ => scan::collect_files(&m.tree, &|n| n.size >= 10 << 20 && n.mtime > 0 && n.mtime < year_ago, &mut found),
    }
    found.sort_unstable_by(|a, b| b.1.cmp(&a.1));
    found.truncate(300);
    Ok(found
        .into_iter()
        .map(|(route, size, mtime)| {
            let p = scan::path_of(&m.root, &m.tree, &route).unwrap_or_default();
            FileRow {
                name: p.file_name().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default(),
                folder: p.parent().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default(),
                protected: win::protected(&p),
                careful: careful(&p),
                route,
                size,
                mtime,
            }
        })
        .collect())
}

// ---------------------------------------------------------------- removing (always to the Recycle Bin)

#[derive(Serialize)]
struct Removed {
    freed: u64,
    removed: u32,
    failed: Vec<String>,
    refused: Vec<String>,
}

#[tauri::command(async)]
fn remove(state: State<'_, App>, routes: Vec<Vec<u32>>) -> Result<Removed, String> {
    let mut routes = routes;
    routes.sort_by_key(|r| r.len());
    // work out the paths first (if a folder and something inside it are both picked, the folder is enough)
    let mut picked: Vec<(Vec<u32>, PathBuf, u64)> = Vec::new();
    let mut refused = Vec::new();
    {
        let g = state.measured.lock().unwrap();
        let m = g.as_ref().ok_or("Nothing measured yet.")?;
        for r in routes {
            if r.is_empty() || picked.iter().any(|(pr, _, _)| r.starts_with(pr)) {
                continue;
            }
            let (Some(node), Some(path)) = (scan::at(&m.tree, &r), scan::path_of(&m.root, &m.tree, &r)) else { continue };
            if node.gone {
                continue;
            }
            if win::protected(&path) {
                refused.push(path.to_string_lossy().into_owned());
                continue;
            }
            picked.push((r, path, node.size));
        }
    }
    let paths: Vec<PathBuf> = picked.iter().map(|(_, p, _)| p.clone()).collect();
    win::recycle(&paths);
    let mut out = Removed { freed: 0, removed: 0, failed: vec![], refused };
    let mut g = state.measured.lock().unwrap();
    let m = g.as_mut().ok_or("Nothing measured yet.")?;
    for (r, p, size) in picked {
        if p.exists() {
            out.failed.push(p.to_string_lossy().into_owned());
        } else {
            scan::mark_gone(&mut m.tree, &r);
            out.freed += size;
            out.removed += 1;
        }
    }
    Ok(out)
}

#[tauri::command]
fn reveal_route(state: State<'_, App>, route: Vec<u32>) {
    let g = state.measured.lock().unwrap();
    if let Some(m) = g.as_ref() {
        if let Some(p) = scan::path_of(&m.root, &m.tree, &route).filter(|p| !p.as_os_str().is_empty()) {
            win::reveal(&p);
        }
    }
}

#[tauri::command]
fn reveal_path(path: String) {
    win::reveal(Path::new(&path));
}

// ---------------------------------------------------------------- junk

#[tauri::command(async)]
fn junk_scan() -> serde_json::Value {
    let kinds: Vec<junk::KindOut> = junk::kinds().iter().map(junk::measure).collect();
    let (bin, bin_items) = win::bin_size();
    json!({ "kinds": kinds, "bin": { "size": bin, "items": bin_items } })
}

#[tauri::command(async)]
fn junk_clean(ids: Vec<String>, bin: bool) -> serde_json::Value {
    let (mut freed, mut removed, mut skipped) = (0u64, 0u64, 0u64);
    for k in junk::kinds().iter().filter(|k| ids.iter().any(|i| i == k.id)) {
        let (f, r, s) = junk::clean(k);
        freed += f;
        removed += r;
        skipped += s;
    }
    if bin {
        let (size, items) = win::bin_size();
        if win::empty_bin() {
            freed += size;
            removed += items;
        }
    }
    json!({ "freed": freed, "removed": removed, "skipped": skipped })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .manage(App::default())
        .invoke_handler(tauri::generate_handler![drives, places, scan_start, scan_stop, children, file_list, remove, reveal_route, reveal_path, junk_scan, junk_clean])
        .run(tauri::generate_context!())
        .expect("WinSweep couldn't start");
}
