//! Measuring a drive or folder: every folder and file becomes a Node, folders hold their children
//! biggest first. Folders are read side by side on all CPU cores (rayon), so a whole drive takes
//! seconds to a minute instead of many minutes.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use rayon::prelude::*;

pub struct Node {
    pub name: Box<str>,
    pub size: u64,
    /// last changed, seconds since 1970 (0 for folders)
    pub mtime: i64,
    pub files: u32,
    pub dir: bool,
    /// a folder Windows wouldn't let us open
    pub locked: bool,
    /// already sent to the Recycle Bin from inside the app
    pub gone: bool,
    pub kids: Vec<Node>,
}

#[derive(Default)]
pub struct Progress {
    pub cancel: AtomicBool,
    pub files: AtomicU64,
    pub bytes: AtomicU64,
    pub current: Mutex<String>,
}

// Windows file attributes we care about
#[cfg(windows)]
const CLOUD_ONLY: u32 = 0x0040_0000 /* recall on data access */ | 0x0004_0000 /* recall on open */ | 0x1000 /* offline */;

pub fn measure(root: &Path, p: &Progress) -> Node {
    let name = root.to_string_lossy().trim_end_matches('\\').to_string();
    walk(root, name.into(), p, 0)
}

/// The whole PC: every drive measured side by side, under one "This PC" box. Each drive keeps its
/// name as "C:\\" so joining names onto an empty path gives real paths like C:\Users.
pub fn measure_all(drives: &[PathBuf], p: &Progress) -> Node {
    let kids: Vec<Node> = drives
        .par_iter()
        .map(|d| {
            let mut n = measure(d, p);
            n.name = d.to_string_lossy().into();
            n
        })
        .collect();
    let mut root = Node { name: "This PC".into(), size: 0, mtime: 0, files: 0, dir: true, locked: false, gone: false, kids };
    for k in &root.kids {
        root.size += k.size;
        root.files += k.files;
    }
    root.kids.sort_unstable_by(|a, b| b.size.cmp(&a.size));
    root
}

fn walk(path: &Path, name: Box<str>, p: &Progress, depth: u32) -> Node {
    let mut node = Node { name, size: 0, mtime: 0, files: 0, dir: true, locked: false, gone: false, kids: Vec::new() };
    if p.cancel.load(Ordering::Relaxed) || depth > 64 {
        return node;
    }
    let rd = match fs::read_dir(path) {
        Ok(r) => r,
        Err(_) => {
            node.locked = true;
            return node;
        }
    };
    let mut subdirs: Vec<(PathBuf, Box<str>)> = Vec::new();
    let mut added = 0u64;
    for e in rd.flatten() {
        let Ok(ft) = e.file_type() else { continue };
        // junctions and shortcuts-to-folders point at things measured elsewhere: skip them, or they'd count twice
        if ft.is_symlink() {
            continue;
        }
        let name: Box<str> = e.file_name().to_string_lossy().into();
        if ft.is_dir() {
            subdirs.push((e.path(), name));
            continue;
        }
        let Ok(md) = e.metadata() else { continue };
        let mut size = md.len();
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            // OneDrive files kept only online take no room on this computer
            if md.file_attributes() & CLOUD_ONLY != 0 {
                size = 0;
            }
        }
        let mtime = md.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0);
        node.size += size;
        node.files += 1;
        added += size;
        node.kids.push(Node { name, size, mtime, files: 1, dir: false, locked: false, gone: false, kids: Vec::new() });
    }
    p.files.fetch_add(node.files as u64, Ordering::Relaxed);
    p.bytes.fetch_add(added, Ordering::Relaxed);
    if let Ok(mut c) = p.current.try_lock() {
        *c = path.to_string_lossy().into_owned();
    }
    let dirs: Vec<Node> = subdirs.into_par_iter().map(|(sp, n)| walk(&sp, n, p, depth + 1)).collect();
    for d in dirs {
        node.size += d.size;
        node.files += d.files;
        node.kids.push(d);
    }
    node.kids.sort_unstable_by(|a, b| b.size.cmp(&a.size));
    node.kids.shrink_to_fit();
    node
}

/// Follow a route (child numbers from the top) down the tree.
pub fn at<'a>(root: &'a Node, route: &[u32]) -> Option<&'a Node> {
    let mut n = root;
    for &i in route {
        n = n.kids.get(i as usize)?;
    }
    Some(n)
}

/// The full path of the thing at a route.
pub fn path_of(root_path: &Path, root: &Node, route: &[u32]) -> Option<PathBuf> {
    let mut path = root_path.to_path_buf();
    let mut n = root;
    for &i in route {
        n = n.kids.get(i as usize)?;
        path.push(&*n.name);
    }
    Some(path)
}

/// Mark something as gone and take its size off every folder above it.
pub fn mark_gone(root: &mut Node, route: &[u32]) {
    let Some(target) = at(root, route) else { return };
    if target.gone {
        return;
    }
    let (size, files) = (target.size, target.files);
    let mut n = root;
    n.size = n.size.saturating_sub(size);
    n.files = n.files.saturating_sub(files);
    for &i in route {
        n = &mut n.kids[i as usize];
        n.size = n.size.saturating_sub(size);
        n.files = n.files.saturating_sub(files);
    }
    n.gone = true;
    n.kids = Vec::new();
}

/// Every file (not folder) that passes `keep`, with its route; for the Big files / Old files lists.
pub fn collect_files(root: &Node, keep: &dyn Fn(&Node) -> bool, out: &mut Vec<(Vec<u32>, u64, i64)>) {
    fn go(n: &Node, route: &mut Vec<u32>, keep: &dyn Fn(&Node) -> bool, out: &mut Vec<(Vec<u32>, u64, i64)>) {
        for (i, k) in n.kids.iter().enumerate() {
            if k.gone {
                continue;
            }
            route.push(i as u32);
            if k.dir {
                go(k, route, keep, out);
            } else if keep(k) {
                out.push((route.clone(), k.size, k.mtime));
            }
            route.pop();
        }
    }
    go(root, &mut Vec::new(), keep, out);
}
