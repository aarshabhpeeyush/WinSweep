// WinSweep — the page. Talks to the Rust side through Tauri's invoke(); in a plain browser
// (for working on the design) it uses mock.js instead.

const T = window.__TAURI__;
const mock = T ? null : await import("./mock.js");
const api = (cmd, args = {}) => (T ? T.core.invoke(cmd, args) : mock.invoke(cmd, args));
const listen = (ev, fn) => (T ? T.event.listen(ev, e => fn(e.payload)) : mock.listen(ev, fn));

// ------------------------------------------------------------------ little helpers
const $ = s => document.querySelector(s);
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function icon(name) { return el("i", "ic ic-" + name); }
function bytes(n) {
  if (n < 1024) return n + " B";
  const u = ["KB", "MB", "GB", "TB"];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)) + " " + u[i];
}
// paths cut from the left (direction: rtl) need left-to-right marks so "C:\" doesn't show as ":C"
const ltr = t => "\u200E" + t + "\u200E";
const num = n => n.toLocaleString("en-GB");
const date = s => (s ? new Date(s * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");
function ago(s) {
  if (!s) return "";
  const d = (Date.now() / 1000 - s) / 86400;
  if (d < 1) return "today";
  if (d < 60) return Math.round(d) + " days ago";
  if (d < 730) return Math.round(d / 30.4) + " months ago";
  return (d / 365).toFixed(1).replace(".0", "") + " years ago";
}

// What a file is, by its ending, and its gel colours [light, body, rim]
const KINDS = [
  ["video", "Videos", /\.(mp4|mkv|mov|avi|webm|m4v|wmv|mts|m2ts|flv)$/i, ["#dcc4ff", "#8b5cf6", "#4c2a99"]],
  ["picture", "Pictures", /\.(png|jpe?g|gif|webp|heic|bmp|tiff?|raw|cr2|cr3|nef|arw|dng|psd|kra|xcf)$/i, ["#ffd0e6", "#e0408f", "#8a1a50"]],
  ["audio", "Audio", /\.(mp3|wav|flac|m4a|aac|ogg|opus|wma)$/i, ["#ffc6b0", "#ef6a3a", "#8f3010"]],
  ["archive", "Archives", /\.(zip|7z|rar|tar|gz|tgz|xz|bz2|cab)$/i, ["#ffe39a", "#f0a417", "#9a6200"]],
  ["disk", "Disk images", /\.(iso|img|vhdx?|vmdk|vdi|wim|esd)$/i, ["#ffb3a6", "#d9483b", "#8c1f15"]],
  ["program", "Programs", /\.(exe|msi|msix|appx|dll|sys|appimage|apk)$/i, ["#c8f59a", "#46a51f", "#23620c"]],
  ["document", "Documents", /\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|odt|epub)$/i, ["#fff1a6", "#cdb62b", "#736308"]],
  ["game", "Game data", /\.(pak|vpk|bsa|ba2|ucas|utoc|bundle|assets|forge|rpf|bin)$/i, ["#a6f0e4", "#14a08c", "#085a4e"]],
];
const OTHER = ["other", "Everything else", null, ["#cfd7e0", "#7d8a99", "#46515e"]];
const FOLDER_GELS = [
  ["#9ad3ff", "#2f86d6", "#16508a"],
  ["#aebfff", "#4a6fe0", "#26399a"],
  ["#93d8ff", "#1b8fcf", "#0c4f78"],
  ["#c1b5ff", "#6b55e0", "#3a2a99"],
  ["#9cc6ff", "#3a74c4", "#1d4378"],
  ["#9ee8ff", "#2aa3c9", "#0f5a73"],
];
const kindOf = name => KINDS.find(k => k[2].test(name)) || OTHER;
function paint(n, [l, c, d]) { n.style.setProperty("--l", l); n.style.setProperty("--c", c); n.style.setProperty("--d", d); return n; }
const gelFor = (item, idx) => (item.dir ? FOLDER_GELS[idx % FOLDER_GELS.length] : kindOf(item.name)[3]);

function toast(title, small, good = true) {
  const t = el("div", "toast");
  const tk = el("span", "tick" + (good ? " on" : ""));
  tk.append(icon("tick"));
  const w = el("div");
  w.append(el("b", "", title));
  if (small) w.append(el("small", "", small));
  t.append(tk, w);
  $("#toasts").append(t);
  setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 320); }, 5200);
}

// A gel question sheet. Resolves true when the main button is pressed.
function ask({ title, body, yes, danger = false, no = "Cancel" }) {
  return new Promise(done => {
    const sheet = $("#sheet");
    sheet.textContent = "";
    const head = el("div", "sheet-head");
    head.append(el("b", "", title));
    const b = el("div", "sheet-body");
    for (const part of [].concat(body)) b.append(typeof part === "string" ? el("p", "", part) : part);
    const foot = el("div", "sheet-foot");
    const cancel = el("button", "btn", no);
    const go = el("button", "btn primary" + (danger ? " danger" : ""), yes);
    foot.append(cancel, go);
    sheet.append(head, b, foot);
    $("#veil").hidden = false;
    const close = v => { $("#veil").hidden = true; document.removeEventListener("keydown", key); done(v); };
    const key = e => { if (e.key === "Escape") close(false); if (e.key === "Enter") close(true); };
    document.addEventListener("keydown", key);
    cancel.onclick = () => close(false);
    go.onclick = () => close(true);
    setTimeout(() => go.focus(), 30);
  });
}

// ------------------------------------------------------------------ state
const S = {
  page: "home",
  drives: [],
  places: [],
  junk: null,          // { kinds, bin }
  junkBusy: false,
  junkOff: new Set(),  // kinds the person unticked
  junkOn: new Set(),   // kinds ticked that start unticked
  junkOpen: new Set(),
  measured: null,      // { root, size, files, secs }
  scanning: null,      // { root, files, bytes, current, secs }
  view: null,          // what's in the folder being looked at
  hover: null,
  picked: new Map(),   // route key → { route, name, size, path, careful, dir }
  lists: {},           // big / old
  listKind: { big: "all", old: "all" },
};
const keyOf = route => route.join("/");

// ------------------------------------------------------------------ pages
const PAGES = {
  home: { title: "Overview", draw: drawHome },
  map: { title: "Space map", draw: drawMap },
  junk: { title: "Junk", draw: drawJunk },
  big: { title: "Big files", draw: () => drawList("big") },
  old: { title: "Old files", draw: () => drawList("old") },
};

function go(page) {
  S.page = page;
  document.querySelectorAll(".nav button").forEach(b => b.classList.toggle("on", b.dataset.page === page));
  draw();
}

function draw() {
  const p = PAGES[S.page];
  $("#title").textContent = p.title;
  $("#sub").textContent = "";
  $("#bandTools").textContent = "";
  const page = $("#page");
  page.textContent = "";
  page.className = "page";
  p.draw(page);
  drawSide();
  drawTray();
}

function drawSide() {
  const m = S.measured;
  $("#sideMeasured").hidden = !m;
  if (m) {
    $("#sideRoot").textContent = m.root;
    $("#sideRoot").title = m.root;
    $("#sideSize").textContent = `${bytes(m.size)} · ${num(m.files)} files`;
  }
  $("#navMap").textContent = S.scanning ? "…" : m ? bytes(m.size) : "";
  $("#navJunk").textContent = S.junk ? bytes(junkTotal()) : "";
}

function drawTray() {
  const n = S.picked.size;
  $("#tray").hidden = n === 0;
  if (!n) return;
  const size = [...S.picked.values()].reduce((s, p) => s + p.size, 0);
  $("#trayCount").textContent = n === 1 ? "1 thing ticked" : `${n} things ticked`;
  $("#traySize").textContent = bytes(size);
}

// ------------------------------------------------------------------ overview
function drawHome(page) {
  const sys = (S.drives.find(d => d.path.toUpperCase().startsWith("C")) || {}).path;
  $("#sub").textContent = S.drives.length ? `${S.drives.length} drive${S.drives.length > 1 ? "s" : ""} · ${bytes(S.drives.reduce((s, d) => s + d.free, 0))} free in total` : "";

  page.append(el("h2", "", "Drives"));
  page.append(wholePcCard(sys));
  const grid = el("div", "drives");
  for (const d of S.drives) {
    const used = d.total - d.free, f = used / d.total;
    const card = el("div", "drive");
    const ic = el("div", "drive-icon" + (d.path === sys ? " sys" : ""));
    ic.append(icon("drive"));
    const name = el("b", "", `${d.label || (d.kind === "removable" ? "USB drive" : "Local Disk")} (${d.path.slice(0, 2)})`);
    const meta = el("div", "meta");
    meta.append(el("span", "mono", bytes(used)), document.createTextNode(" used of "), el("span", "mono", bytes(d.total)));
    const btn = el("button", "btn primary", "Map it");
    btn.onclick = () => measure(d.path);
    const meter = el("div", "meter " + (f > 0.9 ? "full" : f > 0.75 ? "warn" : "ok"));
    const bar = el("i");
    bar.style.width = Math.max(4, f * 100) + "%";
    meter.append(bar);
    const free = el("div", "free");
    free.append(el("span", "", Math.round(f * 100) + "% full"), el("span", "mono", bytes(d.free) + " free"));
    card.append(ic, name, btn, meta, meter, free);
    grid.append(card);
  }
  page.append(grid);

  page.append(el("h2", "", "Junk"));
  const jc = el("div", "junk-card");
  if (!S.junk) {
    jc.append(el("div", "big-num mono", "…"), el("div", "what", "Looking through temporary files, caches and crash reports…"));
  } else {
    const t = junkTotal();
    const what = el("div", "what");
    const top = S.junk.kinds.filter(k => k.size > 0 && k.picked).sort((a, b) => b.size - a.size).slice(0, 3);
    what.append(el("b", "", "Safe to clear: "), document.createTextNode(top.length ? top.map(k => `${k.name.toLowerCase()} ${bytes(k.size)}`).join(", ") : "nothing much right now"));
    const b = el("button", "btn primary big", "Review junk");
    b.onclick = () => go("junk");
    jc.append(el("div", "big-num mono", bytes(t)), what, b);
  }
  page.append(jc);

  page.append(el("h2", "", "Map a folder"));
  page.append(placePicker());
}

// The whole PC in one go: every internal drive, measured together and shown on one map
function wholePcCard(sys) {
  const fixed = S.drives.filter(d => d.kind === "fixed");
  const total = fixed.reduce((s, d) => s + d.total, 0), used = fixed.reduce((s, d) => s + d.total - d.free, 0);
  const card = el("div", "drive whole");
  const ic = el("div", "drive-icon sys");
  ic.append(icon("home"));
  const name = el("b", "", "Whole PC");
  const meta = el("div", "meta");
  meta.append(el("span", "mono", bytes(used)), document.createTextNode(` used of `), el("span", "mono", bytes(total)), document.createTextNode(` on ${fixed.length} drive${fixed.length === 1 ? "" : "s"} (${fixed.map(d => d.path.slice(0, 2)).join(" ")})`));
  const btn = el("button", "btn primary", "Map whole PC");
  btn.onclick = () => measure("*");
  // one bar, a coloured piece for each drive's used space
  const meter = el("div", "meter split");
  let x = 0;
  fixed.forEach((d, i) => {
    const seg = paint(el("i"), FOLDER_GELS[i % FOLDER_GELS.length]);
    seg.style.left = (x / total) * 100 + "%";
    seg.style.width = Math.max(0.6, ((d.total - d.free) / total) * 100) + "%";
    seg.title = `${d.path.slice(0, 2)} · ${bytes(d.total - d.free)} used`;
    x += d.total;
    meter.append(seg);
  });
  const free = el("div", "free");
  const keys = el("span", "keys");
  fixed.forEach((d, i) => { const k = el("span"); k.append(paint(el("i"), FOLDER_GELS[i % FOLDER_GELS.length]), document.createTextNode(d.path.slice(0, 2))); keys.append(k); });
  free.append(keys, el("span", "mono", bytes(total - used) + " free"));
  card.append(ic, name, btn, meta, meter, free);
  return card;
}

function placePicker() {
  const wrap = el("div");
  wrap.style.cssText = "display:flex;flex-direction:column;gap:10px";
  const row = el("div", "places");
  for (const p of S.places) {
    const b = el("button", "place");
    b.append(el("i"), document.createTextNode(p.name));
    b.title = p.path;
    b.onclick = () => measure(p.path);
    row.append(b);
  }
  const other = el("div", "pick-other");
  const input = el("input", "field");
  input.placeholder = "Or type a folder, like D:\\Games";
  input.spellcheck = false;
  const b = el("button", "btn", "Map");
  b.onclick = () => input.value.trim() && measure(input.value.trim());
  input.onkeydown = e => e.key === "Enter" && b.click();
  other.append(input, b);
  wrap.append(row, other);
  return wrap;
}

// ------------------------------------------------------------------ measuring
async function measure(path) {
  if (S.scanning) return;
  if (S.picked.size && !(await ask({ title: "Measure again?", body: "Your ticks will be cleared.", yes: "Measure" }))) return;
  S.picked.clear();
  S.lists = {};
  S.view = null;
  const label = path === "*" ? "This PC" : path;
  S.scanning = { root: label, files: 0, bytes: 0, current: label, secs: 0 };
  go("map");
  try {
    await api("scan_start", { path });
  } catch (e) {
    S.scanning = null;
    draw();
    toast("Couldn't measure that", String(e), false);
  }
}

listen("scan-progress", p => {
  if (!S.scanning) return;
  Object.assign(S.scanning, p);
  if (S.page === "map") {
    const c = $(".busy .count");
    if (c) {
      c.firstChild.textContent = num(p.files);
      $(".busy .bytes").textContent = `${bytes(p.bytes)} so far · ${p.secs.toFixed(0)} s`;
      $(".busy .path").textContent = ltr(p.current);
    }
  }
});

listen("scan-done", async r => {
  const root = S.scanning?.root;
  S.scanning = null;
  if (r.cancelled) { draw(); return toast("Stopped measuring", root); }
  S.measured = { root: r.root, arg: r.arg, size: r.size, files: r.files, secs: r.secs };
  await openFolder([]);
  toast(`Measured ${r.root}`, `${bytes(r.size)} in ${num(r.files)} files · took ${r.secs.toFixed(1)} s`);
});

// ------------------------------------------------------------------ the box map
async function openFolder(route) {
  try {
    S.view = await api("children", { route });
    S.hover = null;
  } catch (e) {
    toast("Couldn't open that", String(e), false);
  }
  if (S.page === "map") draw();
}

function drawMap(page) {
  if (S.scanning) return drawBusy(page);
  if (!S.view) return drawChooser(page, "Pick something to map", "Every folder and file becomes a box. The bigger the box, the more room it takes. Click a folder's box to go inside it.");
  page.classList.add("fill");
  const v = S.view;
  $("#sub").textContent = v.path;
  const again = el("button", "btn", "Measure again");
  again.onclick = () => measure(S.measured.arg);
  $("#bandTools").append(again);

  const wrap = el("div", "map-wrap");
  const col = el("div", "map-col");

  // where we are
  const crumbs = el("div", "crumbs");
  const up = el("button", "up");
  up.append(icon("up"));
  up.title = "Up a folder (Backspace)";
  up.disabled = !v.route.length;
  up.onclick = () => openFolder(v.route.slice(0, -1));
  crumbs.append(up);
  const shown = v.crumbs.length > 5 ? [v.crumbs[0], null, ...v.crumbs.slice(-3)] : v.crumbs;
  shown.forEach((c, i) => {
    if (i) crumbs.append(el("span", "sep", "›"));
    if (!c) return crumbs.append(el("span", "sep", "…"));
    const b = el("button", "crumb", c.name);
    b.onclick = () => openFolder(c.route);
    crumbs.append(b);
  });
  crumbs.append(el("span", "here", `${bytes(v.size)} · ${num(v.files)} files`));

  const map = el("div", "map");
  col.append(crumbs, map, legend(v));
  const detail = el("aside", "detail");
  wrap.append(col, detail);
  page.append(wrap);
  drawDetail(detail);
  requestAnimationFrame(() => layoutMap(map));
  new ResizeObserver(() => layoutMap(map)).observe(map);
}

function legend(v) {
  const lg = el("div", "legend");
  const f = el("span");
  f.append(paint(el("i"), FOLDER_GELS[0]), document.createTextNode("Folders (click to go in)"));
  lg.append(f);
  const seen = new Set(v.items.flatMap(i => (i.dir ? i.inner.filter(m => !m.dir).map(m => kindOf(m.name)[0]) : [kindOf(i.name)[0]])));
  for (const k of [...KINDS, OTHER]) {
    if (!seen.has(k[0])) continue;
    const s = el("span");
    s.append(paint(el("i"), k[3]), document.createTextNode(k[1]));
    lg.append(s);
  }
  return lg;
}

// Squarified tree map: boxes kept as close to square as they can be
function treemap(items, x, y, w, h) {
  const total = items.reduce((s, i) => s + i.size, 0);
  if (!total || w <= 0 || h <= 0) return [];
  const scale = (w * h) / total;
  const rest = items.map(i => ({ i, a: i.size * scale }));
  const out = [];
  const worst = (row, side) => {
    let s = 0, mx = 0, mn = Infinity;
    for (const n of row) { s += n.a; mx = Math.max(mx, n.a); mn = Math.min(mn, n.a); }
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
  };
  while (rest.length) {
    const side = Math.min(w, h), row = [rest.shift()];
    while (rest.length && worst([...row, rest[0]], side) <= worst(row, side)) row.push(rest.shift());
    const s = row.reduce((a, n) => a + n.a, 0);
    if (w >= h) {
      const cw = s / h;
      let yy = y;
      for (const n of row) { const nh = n.a / cw; out.push({ i: n.i, x, y: yy, w: cw, h: nh }); yy += nh; }
      x += cw; w -= cw;
    } else {
      const rh = s / w;
      let xx = x;
      for (const n of row) { const nw = n.a / rh; out.push({ i: n.i, x: xx, y, w: nw, h: rh }); xx += nw; }
      y += rh; h -= rh;
    }
  }
  return out;
}

function layoutMap(map) {
  const v = S.view;
  if (!v || !map.isConnected) return;
  const W = map.clientWidth, H = map.clientHeight;
  map.textContent = "";
  const items = [...v.items];
  if (v.rest_count) items.push({ rest: true, name: `${num(v.rest_count)} smaller things`, size: v.rest_size, dir: false, inner: [] });
  if (!items.length) {
    const e = el("div", "empty-state");
    e.style.cssText = "position:absolute;inset:0;color:#cfd7e0";
    e.append(el("b", "", "Nothing in here"), el("p", "", "This folder is empty, or everything in it was moved to the Recycle Bin."));
    return map.append(e);
  }
  const G = 2; // gap between boxes
  treemap(items, 0, 0, W, H).forEach((r, idx) => {
    const it = r.i;
    const w = r.w - G, h = r.h - G;
    if (w < 2 || h < 2) return;
    const box = el("button", "box" + (it.dir ? " dir" : "") + (it.rest ? " rest" : ""));
    Object.assign(box.style, { left: r.x + 1 + "px", top: r.y + 1 + "px", width: w + "px", height: h + "px" });
    if (!it.rest) paint(box, gelFor(it, idx));
    const route = it.rest ? null : [...v.route, it.i];
    const showLabel = w > 54 && h > 22;
    if (showLabel) {
      box.classList.add("has-lbl");
      if (w < 130 && h > 40) box.classList.add("tall");
      const lbl = el("div", "lbl");
      lbl.append(el("b", "", it.name), el("span", "", bytes(it.size)));
      box.append(lbl);
    }
    // a folder's biggest things, drawn as boxes inside its box
    if (it.dir && it.inner.length && w > 70 && h > 58) {
      const inner = el("div", "inner");
      const iw = w - 6, ih = h - 25;
      const kids = [...it.inner];
      const shownSize = kids.reduce((s, k) => s + k.size, 0);
      if (it.size > shownSize) kids.push({ gap: true, size: it.size - shownSize });
      let mi = 0;
      treemap(kids, 0, 0, iw, ih).forEach(m => {
        if (m.i.gap || m.w < 3 || m.h < 3) return;
        const mini = el("i", "mini");
        Object.assign(mini.style, { left: m.x + "px", top: m.y + "px", width: m.w - 1.5 + "px", height: m.h - 1.5 + "px" });
        // folders inside get their own shade so neighbours stand apart; files show their kind
        paint(mini, m.i.dir ? FOLDER_GELS[(idx + 1 + mi++) % FOLDER_GELS.length] : kindOf(m.i.name)[3]);
        if (m.w > 64 && m.h > 18) { mini.append(el("b", "", m.i.name)); if (m.h > 32) mini.append(el("span", "", bytes(m.i.size))); }
        mini.title = `${m.i.name} · ${bytes(m.i.size)}`;
        const mroute = [...route, m.i.i];
        if (m.i.dir) mini.onclick = e => { e.stopPropagation(); hideTip(); openFolder(mroute); };
        else mini.onclick = e => { e.stopPropagation(); togglePick({ ...m.i, careful: it.careful }, mroute); mini.classList.toggle("picked", S.picked.has(keyOf(mroute))); };
        if (S.picked.has(keyOf(mroute))) mini.classList.add("picked");
        inner.append(mini);
      });
      box.append(inner);
    }
    if (it.locked || it.protected) {
      const l = icon("lock");
      l.classList.add("lock");
      box.append(l);
    }
    if (route && !it.protected && w > 30 && h > 26) {
      const tk = el("span", "tick pickme" + (S.picked.has(keyOf(route)) ? " on" : ""));
      tk.append(icon("tick"));
      tk.title = "Tick to remove";
      tk.onclick = e => { e.stopPropagation(); togglePick(it, route); box.classList.toggle("picked", S.picked.has(keyOf(route))); tk.classList.toggle("on", S.picked.has(keyOf(route))); };
      box.append(tk);
    }
    if (route && S.picked.has(keyOf(route))) box.classList.add("picked");
    box.onmouseenter = e => { S.hover = it.rest ? null : { ...it, idx }; drawDetail($(".detail")); showTip(e, it); };
    box.onmousemove = e => moveTip(e);
    box.onmouseleave = () => hideTip();
    box.onclick = () => {
      if (it.rest) return;
      if (it.dir && it.files && !it.locked) { hideTip(); openFolder(route); }
      else if (!it.dir && !it.protected) { togglePick(it, route); box.classList.toggle("picked", S.picked.has(keyOf(route))); box.querySelector(".pickme")?.classList.toggle("on", S.picked.has(keyOf(route))); }
    };
    map.append(box);
  });
  map.onmouseleave = () => { S.hover = null; drawDetail($(".detail")); };
}

function mix(a, b, t) {
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

const tip = $("#tip");
function showTip(e, it) {
  if (it.rest) { tip.hidden = true; return; }
  tip.textContent = "";
  tip.append(el("b", "", it.name), el("span", "", `${bytes(it.size)}${it.dir ? ` · ${num(it.files)} files` : it.mtime ? " · " + date(it.mtime) : ""}`));
  tip.hidden = false;
  moveTip(e);
}
function moveTip(e) {
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.min(innerWidth - r.width - 8, e.clientX + 14) + "px";
  tip.style.top = Math.min(innerHeight - r.height - 8, e.clientY + 16) + "px";
}
function hideTip() { tip.hidden = true; }

function drawDetail(d) {
  if (!d) return;
  const v = S.view;
  d.textContent = "";
  const it = S.hover;
  if (!it) {
    // the folder we're in: its biggest things
    const sw = paint(el("div", "swatch"), FOLDER_GELS[0]);
    d.append(sw, el("h3", "", v.crumbs[v.crumbs.length - 1].name), el("div", "what-kind", "Folder you're looking at"));
    const facts = el("dl", "facts");
    addFact(facts, "Size", bytes(v.size));
    addFact(facts, "Files", num(v.files));
    addFact(facts, "Things inside", num(v.items.length + v.rest_count));
    d.append(facts);
    if (v.items.length) {
      d.append(el("h2", "", "Biggest here"));
      v.items.slice(0, 6).forEach((i, idx) => {
        const row = el("div");
        row.style.cssText = "display:flex;flex-direction:column;gap:4px";
        const top = el("div");
        top.style.cssText = "display:flex;justify-content:space-between;gap:8px;font-size:12.5px";
        const n = el("span", "", i.name);
        n.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
        top.append(n, el("span", "mono", bytes(i.size)));
        const sh = paint(el("div", "share"), gelFor(i, idx));
        const bar = el("i");
        bar.style.width = Math.max(2, (i.size / v.size) * 100) + "%";
        sh.append(bar);
        row.append(top, sh);
        d.append(row);
      });
    }
    d.append(el("p", "hint", "Point at a box to see what it is. Tick its corner to remove it."));
    return;
  }
  const route = [...v.route, it.i];
  d.append(paint(el("div", "swatch"), gelFor(it, it.idx)));
  d.append(el("h3", "", it.name), el("div", "what-kind", it.dir ? "Folder" : kindOf(it.name)[1].replace(/s$/, "").replace("Everything else", "File")));
  const facts = el("dl", "facts");
  addFact(facts, "Size", bytes(it.size));
  addFact(facts, "Share of this folder", ((it.size / v.size) * 100).toFixed(1) + "%");
  if (it.dir) addFact(facts, "Files inside", num(it.files));
  else addFact(facts, "Last changed", it.mtime ? `${date(it.mtime)}` : "—");
  d.append(facts);
  if (!it.dir && it.mtime) d.append(el("p", "hint", "Changed " + ago(it.mtime)));
  d.append(el("div", "path", v.path.replace(/\\?$/, "\\") + it.name));
  if (it.protected) d.append(note("stop", "lock", "Windows needs this to run, so WinSweep won't remove it."));
  else if (it.locked) d.append(note("stop", "lock", "Windows wouldn't let WinSweep look inside this folder."));
  else if (it.careful) d.append(note("warn", "lock", "This is an app's own data. Removing it can sign you out of the app or reset its settings."));
  const acts = el("div", "acts");
  const show = el("button", "btn", "Show in File Explorer");
  show.onclick = () => api("reveal_route", { route });
  acts.append(show);
  if (!it.protected) {
    const on = S.picked.has(keyOf(route));
    const pick = el("button", "btn" + (on ? "" : " primary danger"), on ? "Untick" : "Tick to remove");
    pick.onclick = () => { togglePick(it, route); layoutMap($(".map")); drawDetail(d); };
    acts.append(pick);
  }
  d.append(acts);
}
function addFact(dl, k, v) { dl.append(el("dt", "", k), el("dd", "", v)); }
function note(kind, ic, text) { const n = el("div", "note " + kind); n.append(icon(ic), el("span", "", text)); return n; }

function togglePick(it, route) {
  const k = keyOf(route);
  if (S.picked.has(k)) S.picked.delete(k);
  else S.picked.set(k, { route, name: it.name, size: it.size, dir: it.dir, careful: it.careful });
  drawTray();
}

function drawBusy(page) {
  const s = S.scanning;
  $("#sub").textContent = s.root;
  const b = el("div", "busy");
  const count = el("div", "count mono");
  count.append(document.createTextNode(num(s.files)), el("small", "", "files"));
  const bar = el("div", "bar");
  bar.append(el("i"));
  const stop = el("button", "btn", "Stop");
  stop.onclick = () => api("scan_stop");
  b.append(el("b", "", "Measuring " + s.root), count, el("div", "bytes mono", `${bytes(s.bytes)} so far`), bar, el("div", "path", ltr(s.current)), stop);
  b.querySelector(".bytes").style.color = "var(--muted)";
  page.append(b);
}

function drawChooser(page, title, text) {
  const e = el("div", "empty-state");
  e.style.margin = "40px auto 0";
  e.append(el("b", "", title), el("p", "", text));
  page.append(e);
  const drives = el("div", "places");
  drives.style.justifyContent = "center";
  const whole = el("button", "btn primary");
  whole.append(icon("home"), document.createTextNode("Map whole PC"));
  whole.style.height = "34px";
  whole.onclick = () => measure("*");
  drives.append(whole);
  for (const d of S.drives) {
    const b = el("button", "place");
    b.append(icon("drive"), document.createTextNode(`${d.label || "Local Disk"} (${d.path.slice(0, 2)}) · ${bytes(d.total - d.free)}`));
    b.onclick = () => measure(d.path);
    drives.append(b);
  }
  page.append(drives);
  const pp = placePicker();
  pp.style.alignItems = "center";
  pp.querySelector(".places").style.justifyContent = "center";
  pp.querySelector(".pick-other").style.width = "min(560px, 100%)";
  page.append(pp);
}

// ------------------------------------------------------------------ big & old files
async function drawList(which) {
  const page = $("#page");
  if (S.scanning) return drawBusy(page);
  if (!S.measured) return drawChooser(page, which === "big" ? "Find your biggest files" : "Find files you haven't touched in a year", "Map a drive or folder first, then the list fills in.");
  $("#sub").textContent = which === "big" ? `Files over 50 MB in ${S.measured.root}` : `Files over 10 MB not changed for a year, in ${S.measured.root}`;
  if (!S.lists[which]) {
    page.append(el("p", "hint", "Sorting…"));
    S.lists[which] = await api("file_list", { which });
    if (S.page === which) draw();
    return;
  }
  const all = S.lists[which].filter(f => !f.gone);
  if (!all.length) {
    const e = el("div", "empty-state");
    e.append(el("b", "", which === "big" ? "No files over 50 MB here" : "Nothing big and forgotten here"), el("p", "", "Try mapping a bigger place, like a whole drive."));
    return page.append(e);
  }
  // filter by kind
  const counts = new Map();
  for (const f of all) { const k = kindOf(f.name)[0]; counts.set(k, (counts.get(k) || 0) + 1); }
  const chips = el("div", "chips");
  const chip = (id, label, n) => {
    const c = el("button", "chip" + (S.listKind[which] === id ? " on" : ""));
    c.append(document.createTextNode(label), el("span", "mono", n));
    c.onclick = () => { S.listKind[which] = id; draw(); };
    chips.append(c);
  };
  chip("all", "All", all.length);
  for (const k of [...KINDS, OTHER]) if (counts.get(k[0])) chip(k[0], k[1], counts.get(k[0]));
  const list = S.listKind[which] === "all" ? all : all.filter(f => kindOf(f.name)[0] === S.listKind[which]);
  const total = list.reduce((s, f) => s + f.size, 0);
  const tickAll = el("button", "btn small", "Tick all shown");
  tickAll.onclick = () => { for (const f of list) if (!f.protected) S.picked.set(keyOf(f.route), { route: f.route, name: f.name, size: f.size, dir: false, careful: f.careful }); draw(); };
  $("#bandTools").append(el("span", "mono", `${list.length} files · ${bytes(total)}`), tickAll);
  $("#bandTools").firstChild.style.cssText = "color:var(--muted);font-size:12.5px";
  page.append(chips);

  const rows = el("div", "rows");
  const head = el("div", "row head");
  head.append(el("span"), el("span"), el("span", "", "Name"), el("span", "", "Folder"), el("span", "", which === "big" ? "Changed" : "Last changed"), el("span", "", "Size"), el("span"));
  head.children[4].style.textAlign = head.children[5].style.textAlign = "right";
  rows.append(head);
  for (const f of list) {
    const k = keyOf(f.route);
    const r = el("div", "row" + (S.picked.has(k) ? " on" : "") + (f.protected ? " locked" : ""));
    const tk = el("span", "tick" + (S.picked.has(k) ? " on" : "") + (f.protected ? " no" : ""));
    tk.append(icon("tick"));
    const show = el("button", "show");
    show.append(icon("eye"));
    show.title = "Show in File Explorer";
    show.onclick = e => { e.stopPropagation(); api("reveal_route", { route: f.route }); };
    const nm = el("span", "nm", f.name);
    nm.title = f.name;
    const fd = el("span", "fd", ltr(f.folder));
    fd.title = f.folder;
    r.append(tk, paint(el("i", "dot"), kindOf(f.name)[3]), nm, fd, el("span", "dt", which === "old" ? ago(f.mtime) : date(f.mtime)), el("span", "sz", bytes(f.size)), show);
    r.title = f.protected ? "Windows needs this file" : "";
    if (!f.protected) r.onclick = () => {
      if (S.picked.has(k)) S.picked.delete(k);
      else S.picked.set(k, { route: f.route, name: f.name, size: f.size, dir: false, careful: f.careful });
      r.classList.toggle("on"); tk.classList.toggle("on"); drawTray();
    };
    rows.append(r);
  }
  page.append(rows);
}

// ------------------------------------------------------------------ junk
const JUNK_ICONS = { temp: ["old", ["#ffe39a", "#f0a417", "#9a6200"]], browser: ["map", ["#9ad3ff", "#2f86d6", "#16508a"]], shader: ["big", ["#c1b5ff", "#6b55e0", "#3a2a99"]], crash: ["lock", ["#ffb3a6", "#d9483b", "#8c1f15"]], thumbs: ["map", ["#ffd0e6", "#e0408f", "#8a1a50"]], update: ["drive", ["#93d8ff", "#1b8fcf", "#0c4f78"]], dev: ["home", ["#a6f0e4", "#14a08c", "#085a4e"]], installers: ["big", ["#c8f59a", "#46a51f", "#23620c"]], bin: ["bin", ["#cfd7e0", "#7d8a99", "#46515e"]] };
const junkPicked = k => (k.picked ? !S.junkOff.has(k.id) : S.junkOn.has(k.id));
function junkKinds() {
  if (!S.junk) return [];
  const bin = { id: "bin", name: "Recycle Bin", about: "Things you already removed. Emptying it frees the space for good; they can't be brought back after.", picked: false, size: S.junk.bin.size, files: S.junk.bin.items, places: [] };
  return [...S.junk.kinds, bin];
}
// the overview total counts only what is ticked from the start (the really throwaway stuff)
function junkTotal() { return junkKinds().filter(k => k.picked && k.size).reduce((s, k) => s + k.size, 0); }

function drawJunk(page) {
  const again = el("button", "btn", "Look again");
  again.onclick = () => findJunk();
  $("#bandTools").append(again);
  if (!S.junk || S.junkBusy) {
    $("#sub").textContent = "Looking…";
    const b = el("div", "busy");
    const bar = el("div", "bar");
    bar.append(el("i"));
    b.append(el("b", "", "Looking for junk"), el("p", "hint", "Temporary files, browser caches, crash reports and more."), bar);
    return page.append(b);
  }
  const kinds = junkKinds();
  $("#sub").textContent = `${bytes(kinds.reduce((s, k) => s + k.size, 0))} found in ${num(kinds.reduce((s, k) => s + k.files, 0))} files`;
  const list = el("div", "kinds");
  for (const k of kinds) {
    const box = el("div", "kind" + (S.junkOpen.has(k.id) ? " open" : "") + (k.size ? "" : " empty"));
    const row = el("div", "kind-row");
    const tk = el("span", "tick" + (junkPicked(k) && k.size ? " on" : "") + (k.size ? "" : " no"));
    tk.append(icon("tick"));
    const [ic, gel] = JUNK_ICONS[k.id] || ["junk", OTHER[3]];
    const badge = paint(el("span", "kind-badge"), gel);
    badge.append(icon(ic));
    const text = el("div", "kind-text");
    text.append(el("b", "", k.name), el("small", "", k.about));
    const size = el("div", "kind-size", k.size ? bytes(k.size) : "Nothing");
    if (k.size) size.append(el("small", "", `${num(k.files)} ${k.id === "bin" ? "items" : "files"}`));
    const more = el("button", "more");
    more.append(icon("caret"));
    more.style.visibility = k.places.length ? "" : "hidden";
    more.onclick = e => { e.stopPropagation(); S.junkOpen.has(k.id) ? S.junkOpen.delete(k.id) : S.junkOpen.add(k.id); box.classList.toggle("open"); };
    row.append(tk, badge, text, size, more);
    row.onclick = () => {
      if (!k.size) return;
      if (k.picked) S.junkOff.has(k.id) ? S.junkOff.delete(k.id) : S.junkOff.add(k.id);
      else S.junkOn.has(k.id) ? S.junkOn.delete(k.id) : S.junkOn.add(k.id);
      draw();
    };
    const places = el("div", "kind-places");
    for (const p of k.places) {
      const pr = el("div", "kind-place");
      const t = el("div");
      t.append(el("span", "", p.label), el("small", "", p.path));
      const show = el("button", "btn small", "Show");
      show.onclick = () => api("reveal_path", { path: p.path });
      pr.append(t, el("span", "mono", bytes(p.size)), show);
      places.append(pr);
    }
    box.append(row, places);
    list.append(box);
  }
  page.append(list);

  const picked = kinds.filter(k => k.size && junkPicked(k));
  const total = picked.reduce((s, k) => s + k.size, 0);
  const bar = el("div", "clean-bar");
  const sum = el("div", "sum");
  sum.append(el("b", "", bytes(total)), document.createTextNode(`ticked in ${picked.length} ${picked.length === 1 ? "group" : "groups"}. Files that are open right now get skipped.`));
  const btn = el("button", "btn primary big", "Clean up");
  btn.disabled = !total;
  btn.onclick = () => cleanJunk(picked, total);
  bar.append(sum, btn);
  page.append(bar);
}

async function findJunk() {
  S.junkBusy = true;
  if (S.page === "junk") draw();
  try {
    S.junk = await api("junk_scan");
    $("#binSize").textContent = S.junk.bin.size ? `${bytes(S.junk.bin.size)} · ${num(S.junk.bin.items)}` : "Empty";
  } finally {
    S.junkBusy = false;
  }
  if (S.page === "junk" || S.page === "home") draw();
  else drawSide();
}

async function cleanJunk(picked, total) {
  const forGood = picked.filter(k => !k.recycle);
  const toBin = picked.filter(k => k.recycle);
  const list = el("div", "sheet-list");
  for (const k of picked) { const r = el("div"); r.append(el("span", "", k.name), el("span", "mono", bytes(k.size))); list.append(r); }
  const body = [list];
  if (forGood.length) body.push(`${forGood.map(k => k.name).join(", ")} ${forGood.length === 1 ? "is" : "are"} removed for good, not put in the Recycle Bin. ${picked.some(k => k.id === "browser") ? "Close your browsers first so more of their cache can go." : ""}`);
  if (toBin.length) body.push(`${toBin.map(k => k.name).join(", ")} go${toBin.length === 1 ? "es" : ""} to the Recycle Bin.`);
  if (!(await ask({ title: `Clean up ${bytes(total)}?`, body, yes: "Clean up", danger: true }))) return;
  S.junkBusy = true;
  draw();
  const ids = picked.filter(k => k.id !== "bin").map(k => k.id);
  const r = await api("junk_clean", { ids, bin: picked.some(k => k.id === "bin") });
  S.junkBusy = false;
  toast(`Freed ${bytes(r.freed)}`, `${num(r.removed)} files removed${r.skipped ? ` · ${num(r.skipped)} skipped because they're open or need administrator rights` : ""}`);
  refreshDrives();
  await findJunk();
}

// ------------------------------------------------------------------ removing what's ticked
async function removePicked() {
  const items = [...S.picked.values()].sort((a, b) => b.size - a.size);
  const total = items.reduce((s, p) => s + p.size, 0);
  const list = el("div", "sheet-list");
  for (const p of items) { const r = el("div"); r.append(el("span", "", p.name + (p.dir ? "\\" : "")), el("span", "mono", bytes(p.size))); list.append(r); }
  const body = [list, "They go to the Recycle Bin, so you can still bring them back. The space comes back once you empty it. If something is too big for the Recycle Bin, Windows asks before removing it for good."];
  const careful = items.filter(p => p.careful).length;
  if (careful) body.push(note("warn", "lock", `${careful === 1 ? "One of these is" : careful + " of these are"} an app's own data. Removing it can reset or break that app.`));
  if (!(await ask({ title: `Move ${items.length === 1 ? "1 thing" : items.length + " things"} (${bytes(total)}) to the Recycle Bin?`, body, yes: "Move to Recycle Bin", danger: true }))) return;
  $("#trayGo").disabled = true;
  try {
    const r = await api("remove", { routes: items.map(p => p.route) });
    for (const p of items) S.picked.delete(keyOf(p.route));
    if (S.lists.big) S.lists.big = null;
    if (S.lists.old) S.lists.old = null;
    if (S.measured) S.measured.size -= r.freed;
    if (r.removed) toast(`${bytes(r.freed)} moved to the Recycle Bin`, `${num(r.removed)} ${r.removed === 1 ? "thing" : "things"}. Empty the Recycle Bin (in Junk) to get the space back.`);
    if (r.failed.length) toast(`${r.failed.length} couldn't be moved`, "They're open in another app, or Windows said no: " + r.failed.slice(0, 2).join(", "), false);
    if (r.refused.length) toast(`${r.refused.length} left alone`, "Windows needs them to run.", false);
    if (S.view) S.view = await api("children", { route: S.view.route });
    if (S.measured && S.view) { S.measured.size = (await api("children", { route: [] })).size; }
  } catch (e) {
    toast("Couldn't move those", String(e), false);
  }
  $("#trayGo").disabled = false;
  draw();
  findJunk();
}

function showPickedList() {
  const items = [...S.picked.values()].sort((a, b) => b.size - a.size);
  const list = el("div", "sheet-list");
  for (const p of items) { const r = el("div"); r.append(el("span", "", p.name), el("span", "mono", bytes(p.size))); list.append(r); }
  ask({ title: "Ticked to remove", body: [list], yes: "Done", no: "Untick all" }).then(ok => { if (!ok) { S.picked.clear(); draw(); } });
}

// ------------------------------------------------------------------ start
async function refreshDrives() {
  S.drives = await api("drives");
  if (S.page === "home") draw();
}

document.querySelectorAll(".nav button").forEach(b => (b.onclick = () => go(b.dataset.page)));
$("#trayGo").onclick = removePicked;
$("#trayClear").onclick = () => { S.picked.clear(); draw(); };
$("#trayList").onclick = showPickedList;
$("#sideRescan").onclick = () => S.measured && measure(S.measured.arg);
document.addEventListener("keydown", e => {
  if (!$("#veil").hidden || e.target.matches("input")) return;
  if (e.key === "Backspace" && S.page === "map" && S.view?.route.length) openFolder(S.view.route.slice(0, -1));
});
document.addEventListener("contextmenu", e => { if (!e.target.matches("input")) e.preventDefault(); });

[S.drives, S.places] = await Promise.all([api("drives"), api("places")]);
draw();
findJunk();
