// Only used when the page is opened in a plain browser (to work on the design without building the app).
// Pretends to be the Rust side with a made-up drive.

const GB = 1024 ** 3, MB = 1024 ** 2;
const now = Date.now() / 1000, day = 86400;
const f = (name, size, ageDays = 40) => ({ name, size, mtime: Math.round(now - ageDays * day), dir: false, files: 1, kids: [] });
const d = (name, kids) => ({ name, dir: true, kids, mtime: 0 });

const tree = d("C:", [
  d("Users", [d("Sam", [
    d("Videos", [d("Captures", [f("Minecraft 2026-11-02 19-44-10.mp4", 3.8 * GB, 35), f("Minecraft 2026-10-28 20-11-52.mp4", 2.1 * GB, 40), f("Roblox 2026-09-14 17-03-21.mp4", 1.4 * GB, 84)]), f("DJI_0412.MP4", 4.2 * GB, 420), f("DJI_0413.MP4", 2.7 * GB, 420), f("holiday-edit-final-v3.mp4", 640 * MB, 210)]),
    d("Downloads", [f("Blender-4.3-windows-x64.msi", 380 * MB, 120), f("rufus-4.6.exe", 1.6 * MB, 300), f("Win11_24H2_EnglishInternational_x64.iso", 5.6 * GB, 520), f("ChromeSetup.exe", 10 * MB, 400), f("photos-backup-2024.zip", 3.1 * GB, 600), f("unity-hub.exe", 95 * MB, 160)]),
    d("Pictures", [d("Camera Roll", Array.from({ length: 40 }, (_, i) => f(`IMG_20${24 + (i % 2)}0${(i % 9) + 1}_${1000 + i * 37}.jpg`, (2 + (i % 5)) * MB, 300 + i * 3))), d("Screenshots", Array.from({ length: 25 }, (_, i) => f(`Screenshot 2026-1${i % 2}-${10 + i} 2${i % 4}${i % 6}${i % 10}.png`, (0.4 + (i % 3) * 0.3) * MB, i * 6)))]),
    d("Documents", [d("Drawings", [f("dragon-sketch.kra", 48 * MB, 3), f("fox-lineart.kra", 12 * MB, 2)]), f("tax-return-2025.pdf", 6 * MB, 90)]),
    d("AppData", [d("Local", [d("Google", [d("Chrome", [f("Cache_data_0", 1.2 * GB, 1)])]), d("Temp", [f("~DF4A21.tmp", 220 * MB, 12), f("setup_log_8812.txt", 2 * MB, 30)]), d("npm-cache", [f("_cacache index", 900 * MB, 15)])]), d("Roaming", [d("discord", [f("Cache", 400 * MB, 2)])])]),
    d("Code", [d("game-engine", [d("target", [f("game.exe", 18 * MB, 1), f("deps.rlib", 2.4 * GB, 1)])]), d("website", [f("obj-x86_64.zip", 6.2 * GB, 30)])]),
  ])]),
  d("Program Files", [d("Blender Foundation", [f("blender.exe", 260 * MB, 120)]), d("Steam", [d("steamapps", [d("common", [d("Some Racing Game", [f("data0.pak", 38 * GB, 500), f("data1.pak", 11 * GB, 500)]), d("Puzzle Island", [f("assets.bundle", 4.4 * GB, 200)])])])])]),
  d("Windows", [d("System32", [f("ntoskrnl.exe", 12 * MB, 50), f("drivers.bin", 6 * GB, 50)]), d("WinSxS", [f("components.bin", 9 * GB, 60)])]),
  f("pagefile.sys", 12 * GB, 0),
  f("hiberfil.sys", 6.4 * GB, 0),
]);

(function size(n) {
  if (!n.dir) return n.size;
  n.size = n.kids.reduce((s, k) => s + size(k), 0);
  n.files = n.kids.reduce((s, k) => s + (k.files || 0), 0);
  n.kids.sort((a, b) => b.size - a.size);
  return n.size;
})(tree);

// a second drive, for "Map whole PC"
const gDrive = d("G:\\", [d("Steam Library", [f("shooter-data.pak", 61 * GB, 90), f("open-world.ucas", 44 * GB, 200)]), d("Backups", [f("phone-backup-2025.zip", 38 * GB, 500)]), d("Code", [d("node_modules", [f("cache.bin", 4 * GB, 10)])])]);
(function size(n) { if (!n.dir) return n.size; n.size = n.kids.reduce((s, k) => s + size(k), 0); n.files = n.kids.reduce((s, k) => s + (k.files || 0), 0); n.kids.sort((a, b) => b.size - a.size); return n.size; })(gDrive);
let root = tree, rootPath = "C:";
function wholePc() {
  const c = { ...tree, name: "C:\\" };
  root = { name: "This PC", dir: true, kids: [c, gDrive].sort((a, b) => b.size - a.size), size: c.size + gDrive.size, files: c.files + gDrive.files };
  rootPath = "";
}
const at = route => route.reduce((n, i) => n.kids[i], root);
const join = (p, name) => (!p ? name : p.endsWith("\\") ? p + name : p + "\\" + name);
const pathOf = route => { let n = root, p = rootPath; for (const i of route) { n = n.kids[i]; p = join(p, n.name); } return p; };
const protectedPath = p => /^[A-Z]:\\?$/.test(p) || /^C:(\\(Windows|Program Files|ProgramData)(\\|$)|\\(pagefile|hiberfil)\.sys$)/i.test(p) || p === "C:";

const handlers = {};
export function listen(ev, fn) { handlers[ev] = fn; }
const emit = (ev, p) => handlers[ev] && handlers[ev](p);

export async function invoke(cmd, a) {
  await new Promise(r => setTimeout(r, 60));
  switch (cmd) {
    case "drives": return [
      { path: "C:\\", label: "", total: 476 * GB, free: 61 * GB, kind: "fixed" },
      { path: "E:\\", label: "SANDISK", total: 58 * GB, free: 21 * GB, kind: "removable" },
      { path: "G:\\", label: "Projects", total: 931 * GB, free: 402 * GB, kind: "fixed" },
    ];
    case "places": return ["Your folder", "Downloads", "Desktop", "Documents", "Pictures", "Videos", "App data"].map(n => ({ name: n, path: "C:\\Users\\Sam\\" + n }));
    case "scan_start": {
      if (a.path === "*") wholePc(); else { root = tree; rootPath = "C:"; }
      let files = 0;
      const t = setInterval(() => { files += 41233; emit("scan-progress", { files, bytes: files * 1.9 * MB, current: "C:\\Users\\Sam\\AppData\\Local\\Packages\\Microsoft.WindowsStore_8wekyb3d8bbwe\\LocalCache", secs: files / 60000 }); }, 140);
      setTimeout(() => { clearInterval(t); emit("scan-done", { cancelled: false, size: root.size, files: root.files, secs: 3.2, root: a.path === "*" ? "This PC" : "C:\\", arg: a.path }); }, 1500);
      return;
    }
    case "scan_stop": return;
    case "children": {
      const n = at(a.route), p = pathOf(a.route);
      const crumbs = [{ name: root.name, route: [] }];
      a.route.forEach((_, i) => crumbs.push({ name: at(a.route.slice(0, i + 1)).name, route: a.route.slice(0, i + 1) }));
      return {
        path: p || root.name, size: n.size, files: n.files, route: a.route, crumbs, rest_count: 0, rest_size: 0,
        items: n.kids.filter(k => !k.gone && k.size).map((k, i) => ({ i: n.kids.indexOf(k), name: k.name, size: k.size, files: k.files, dir: k.dir, mtime: k.mtime, locked: false, protected: protectedPath(p + "\\" + k.name), careful: /\\AppData\\/i.test(p + "\\"), inner: k.dir ? k.kids.slice(0, 30).map((c, ci) => ({ i: ci, name: c.name, size: c.size, dir: c.dir })) : [] })),
      };
    }
    case "file_list": {
      const out = [];
      (function go(n, route) { n.kids.forEach((k, i) => { const r = [...route, i]; if (k.gone) return; if (k.dir) go(k, r); else if (a.which === "big" ? k.size >= 50 * MB : k.size >= 10 * MB && k.mtime < now - 365 * day && k.mtime > 0) { const p = pathOf(r); out.push({ route: r, name: k.name, folder: p.slice(0, p.lastIndexOf("\\")), size: k.size, mtime: k.mtime, protected: protectedPath(p), careful: /\\AppData\\/i.test(p) }); } }); })(root, []);
      return out.sort((x, y) => y.size - x.size);
    }
    case "remove": {
      let freed = 0;
      for (const r of a.routes) { const n = at(r); n.gone = true; freed += n.size; let up = root; up.size -= n.size; for (const i of r.slice(0, -1)) { up = up.kids[i]; up.size -= n.size; } }
      return { freed, removed: a.routes.length, failed: [], refused: [] };
    }
    case "junk_scan": return {
      bin: { size: 2.3 * GB, items: 148 },
      kinds: [
        { id: "temp", name: "Temporary files", about: "Files programs made while working and forgot to remove. Ones from the last day are left alone.", picked: true, recycle: false, size: 1.84 * GB, files: 6211, places: [{ label: "Your temporary folder", path: "C:\\Users\\Sam\\AppData\\Local\\Temp", size: 1.62 * GB, files: 5980 }, { label: "Windows temporary folder", path: "C:\\Windows\\Temp", size: 0.22 * GB, files: 231 }] },
        { id: "browser", name: "Browser caches", about: "Saved copies of websites, so pages open faster. They come back as you browse. Logins, history and bookmarks stay.", picked: true, recycle: false, size: 1.31 * GB, files: 18044, places: [{ label: "Chrome — Cache", path: "C:\\Users\\Sam\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cache", size: 0.98 * GB, files: 15020 }, { label: "Edge — Code Cache", path: "C:\\Users\\Sam\\AppData\\Local\\Microsoft\\Edge\\User Data\\Default\\Code Cache", size: 0.33 * GB, files: 3024 }] },
        { id: "shader", name: "Graphics caches", about: "Shaders your graphics card saved for games and apps. They're rebuilt the next time each game runs.", picked: true, recycle: false, size: 612 * MB, files: 341, places: [{ label: "NVIDIA DirectX", path: "C:\\Users\\Sam\\AppData\\Local\\NVIDIA\\DXCache", size: 612 * MB, files: 341 }] },
        { id: "crash", name: "Crash reports", about: "Memory dumps and error reports saved when an app crashed.", picked: true, recycle: false, size: 288 * MB, files: 12, places: [{ label: "Crash dumps", path: "C:\\Users\\Sam\\AppData\\Local\\CrashDumps", size: 288 * MB, files: 12 }] },
        { id: "thumbs", name: "Thumbnail cache", about: "Little previews of your pictures and videos. Windows makes them again when you open a folder.", picked: true, recycle: false, size: 141 * MB, files: 9, places: [] },
        { id: "update", name: "Windows Update leftovers", about: "Update files already installed. Most need WinSweep to be run as administrator to remove.", picked: true, recycle: false, size: 0, files: 0, places: [] },
        { id: "dev", name: "Developer caches", about: "Downloaded packages kept by npm, pip, yarn and cargo. Projects download them again when they need them, which can be slow.", picked: false, recycle: false, size: 2.9 * GB, files: 40122, places: [] },
        { id: "installers", name: "Old installers", about: "Setup files in Downloads older than a month. The apps are already installed. They go to the Recycle Bin.", picked: false, recycle: true, size: 487 * MB, files: 4, places: [] },
      ],
    };
    case "junk_clean": return { freed: 3.9 * GB, removed: 24311, skipped: 212 };
    default: return null;
  }
}
