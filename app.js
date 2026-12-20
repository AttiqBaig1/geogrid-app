/* GeoGrid – local rank heatmaps on Google Maps data from DataForSEO.
 * A static app: everything runs in the browser. The DataForSEO login is kept
 * in this browser only and is sent only to api.dataforseo.com.
 */
(() => {
"use strict";

/* ───────────────────────── basics ───────────────────────── */

const API = "https://api.dataforseo.com/v3";
const PRICE = { live: 0.002, standard: 0.0006 };
const GRID_SIZES = [3, 5, 7, 9, 11, 13, 15];
const KM_PER_MI = 1.609344;
const LIVE_CONCURRENCY = 6;
const POLL_MS = 15000;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const fmt = (n, d = 1) => (n == null || Number.isNaN(n) ? "–" : (+n.toFixed(d)).toLocaleString("en-US"));
const money = (n) => "$" + (n < 0.1 ? n.toFixed(4) : n.toFixed(2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toast(msg, ms = 3200) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.add("hidden"), ms);
}

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { toast("Browser storage is full. Delete old scans in History or export a backup."); return false; }
  },
  del(key) { try { localStorage.removeItem(key); } catch {} },
};

/* ───────────────────────── settings & login ───────────────────────── */

const DEFAULT_SETTINGS = { agencyName: "", accent: "#16a34a", logoUrl: "", forceDemo: false };
let settings = { ...DEFAULT_SETTINGS, ...store.get("gg.settings", {}) };

function getCreds() {
  for (const s of [localStorage, sessionStorage]) {
    try {
      const v = JSON.parse(s.getItem("gg.creds") || "null");
      if (v && v.login && v.password) return v;
    } catch {}
  }
  return null;
}
function saveCreds(login, password, remember) {
  try { localStorage.removeItem("gg.creds"); sessionStorage.removeItem("gg.creds"); } catch {}
  if (!login || !password) return;
  const s = remember ? localStorage : sessionStorage;
  try { s.setItem("gg.creds", JSON.stringify({ login, password })); } catch {}
}
const isDemo = () => settings.forceDemo || !getCreds();

function applyBranding() {
  document.documentElement.style.setProperty("--accent", settings.accent || "#16a34a");
  const name = settings.agencyName?.trim() || "GeoGrid";
  $("#brandName").textContent = name;
  const mark = $(".brand-mark, .brand-logo");
  if (settings.logoUrl) {
    const img = document.createElement("img");
    img.className = "brand-logo"; img.alt = ""; img.src = settings.logoUrl;
    img.onerror = () => { img.replaceWith(Object.assign(document.createElement("span"), { className: "brand-mark" })); };
    mark.replaceWith(img);
  } else if (mark.tagName === "IMG") {
    mark.replaceWith(Object.assign(document.createElement("span"), { className: "brand-mark" }));
  }
  document.title = `${name} – Local Rank Heatmaps`;
  const b = $("#modeBadge");
  b.className = "mode-badge " + (isDemo() ? "demo" : "live");
  b.textContent = isDemo() ? "Demo data" : "Live data";
}

/* ───────────────────────── DataForSEO ───────────────────────── */

async function dfs(path, body, timeoutMs = 90000) {
  const c = getCreds();
  if (!c) throw new Error("Add your DataForSEO API login and password in Settings.");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(API + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: "Basic " + btoa(`${c.login}:${c.password}`), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new Error(e.name === "AbortError" ? "DataForSEO took too long to answer." : "Could not reach DataForSEO. Check your internet connection.");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) throw new Error("DataForSEO rejected the login. Use the API login and API password from app.dataforseo.com/api-access (not your dashboard password).");
  if (res.status === 402) throw new Error("Your DataForSEO balance is too low. Add funds at app.dataforseo.com.");
  if (!res.ok) throw new Error(`DataForSEO HTTP ${res.status}`);
  const json = await res.json();
  if (json.status_code !== 20000) throw new Error(json.status_message || `DataForSEO status ${json.status_code}`);
  return json;
}

function placeFromItem(it) {
  const name = it.title ?? "Unknown";
  return {
    key: it.place_id || (it.cid ? "cid:" + it.cid : norm(name) + "|" + norm(it.address)),
    name,
    address: it.address ?? "",
    rating: it.rating?.value ?? null,
    reviews: it.rating?.votes_count ?? null,
    category: it.category ?? "",
    lat: it.latitude ?? null,
    lng: it.longitude ?? null,
    placeId: it.place_id ?? null,
    cid: it.cid ?? null,
    claimed: it.is_claimed ?? null,
    website: it.domain ?? it.url ?? "",
    photos: it.total_photos ?? null,
  };
}

function itemsToPlaces(items) {
  return (items || [])
    .filter((it) => it.type === "maps_search")
    .sort((a, b) => (a.rank_group ?? 0) - (b.rank_group ?? 0))
    .map(placeFromItem);
}

const coord7 = (n) => +(+n).toFixed(7);
function serpTask(keyword, pt, g) {
  return {
    keyword,
    location_coordinate: `${coord7(pt.lat)},${coord7(pt.lng)},${g.zoom}z`,
    language_code: g.lang || "en",
    device: g.device === "mobile" ? "mobile" : "desktop",
    depth: g.depth || 20,
  };
}

async function testConnection() {
  const json = await dfs("/appendix/user_data");
  const r = json.tasks?.[0]?.result?.[0];
  return { login: r?.login, balance: r?.money?.balance };
}

/* ───────────────────────── geography ───────────────────────── */

const KM_PER_DEG_LAT = 110.574;
const toKm = (v, unit) => (unit === "mi" ? v * KM_PER_MI : v);
function offset(p, eastKm, northKm) {
  return {
    lat: +(p.lat + northKm / KM_PER_DEG_LAT).toFixed(6),
    lng: +(p.lng + eastKm / (111.32 * Math.cos((p.lat * Math.PI) / 180))).toFixed(6),
  };
}
function distanceKm(a, b) {
  const x = (b.lng - a.lng) * 111.32 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  const y = (b.lat - a.lat) * KM_PER_DEG_LAT;
  return Math.hypot(x, y);
}
function gridPoints(center, size, spacing, unit) {
  const half = (size - 1) / 2;
  const step = toKm(spacing, unit);
  const out = [];
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++)
      out.push({ i: row * size + col, row, col, ring: Math.max(Math.abs(row - half), Math.abs(col - half)), ...offset(center, (col - half) * step, (half - row) * step) });
  return out;
}

async function geocode(q) {
  const res = await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(q), { headers: { "Accept-Language": "en" } });
  if (!res.ok) throw new Error("Location search failed.");
  const j = await res.json();
  if (!j.length) throw new Error(`Couldn't find "${q}". Try a bigger city name.`);
  return { lat: +j[0].lat, lng: +j[0].lon, label: j[0].display_name };
}

/** Reads a Google Maps link or "lat, lng". */
function parseInput(raw) {
  const text = raw.trim();
  const NUM = String.raw`(-?\d{1,3}\.\d+)`;
  const c = text.match(new RegExp(`^${NUM}\\s*,\\s*${NUM}$`));
  if (c) return { lat: +c[1], lng: +c[2] };
  if (/^https?:\/\//i.test(text)) {
    const out = {};
    const name = text.match(/\/maps\/place\/([^/@?]+)/);
    if (name) { try { out.name = decodeURIComponent(name[1].replace(/\+/g, " ")); } catch { out.name = name[1].replace(/\+/g, " "); } }
    const p = text.match(new RegExp(`!3d${NUM}!4d${NUM}`)) || text.match(new RegExp(`@${NUM},${NUM}`));
    if (p) { out.lat = +p[1]; out.lng = +p[2]; }
    return out;
  }
  return { name: text };
}

/* ───────────────────────── demo data ───────────────────────── */

function rng(seed) {
  let s = 0;
  for (const ch of String(seed)) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const DEMO_NAMES = ["Prime", "City", "Royal", "Metro", "Elite", "Star", "Green Valley", "Blue Line", "Sunrise", "Classic", "Smart", "Golden", "Ace", "First Choice", "Expert", "Al-Noor", "Capital", "United", "Rapid", "Trusted"];

function demoBusinesses(name, at) {
  const r = rng(name + at.lat);
  return Array.from({ length: 4 }, (_, k) => {
    const p = offset(at, (r() - 0.5) * 6, (r() - 0.5) * 6);
    return { key: "demo:" + k + norm(name), name: k === 0 ? name : `${name} ${["Branch", "Center", "Point"][k - 1]}`, address: `Demo address ${k + 1}`, lat: p.lat, lng: p.lng, rating: +(3.8 + r() * 1.2).toFixed(1), reviews: Math.round(20 + r() * 300), category: "Demo category", claimed: true, placeId: null, cid: null, website: "" };
  });
}

function demoWorld(group, keyword) {
  const r = rng(group.business.key + keyword);
  const word = keyword.replace(/near me/i, "").trim().replace(/\b\w/g, (m) => m.toUpperCase()) || "Business";
  const radius = toKm(group.grid.spacing, group.grid.unit) * ((group.grid.size - 1) / 2) * 1.4 + 1;
  const names = [...DEMO_NAMES, ...DEMO_NAMES.map((n) => n + " Plus"), ...DEMO_NAMES.map((n) => n + " Care")];
  const comps = names.map((n, k) => {
    const p = offset(group.business, (r() - 0.5) * radius * 2, (r() - 0.5) * radius * 2);
    return { key: "demo-c" + k, name: `${n} ${word}`, address: `Demo street ${k + 3}`, lat: p.lat, lng: p.lng, rating: +(3.6 + r() * 1.4).toFixed(1), reviews: Math.round(5 + r() * 600), category: k % 4 ? word : word + " service", claimed: r() > 0.2, website: r() > 0.3 ? "example.com" : "", strength: r() * 3 };
  });
  const me = { ...group.business, key: group.business.key, strength: 1.6 + r() };
  return [me, ...comps];
}

function demoRankPoint(world, pt, seed) {
  const r = rng(seed);
  return world
    .map((p) => ({ p, s: p.strength - distanceKm(pt, p) * 1.5 + r() * 1.2 }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 20)
    .map((x) => { const { strength, ...place } = x.p; return place; });
}

/* ───────────────────────── scans: storage ───────────────────────── */

const groupKey = (id) => "gg.group." + id;
const listGroups = () => store.get("gg.groups", []);
const loadGroup = (id) => store.get(groupKey(id), null);
function saveGroup(g) {
  if (!store.set(groupKey(g.id), g)) return;
  const ids = listGroups();
  if (!ids.includes(g.id)) { ids.unshift(g.id); store.set("gg.groups", ids); }
}
function deleteGroup(id) {
  store.del(groupKey(id));
  store.set("gg.groups", listGroups().filter((x) => x !== id));
}

/* ───────────────────────── scans: analysis ───────────────────────── */

function isTarget(biz, place) {
  if (biz.placeId && place.placeId) return biz.placeId === place.placeId;
  if (biz.cid && place.cid) return String(biz.cid) === String(place.cid);
  if (biz.key && place.key === biz.key) return true;
  return norm(biz.name) === norm(place.name);
}

function rankAt(scan, pt) {
  if (!pt.results) return null;
  const k = pt.results.indexOf(scan.targetKey);
  return k < 0 ? null : k + 1;
}

/** Records one point's SERP into the scan. */
function ingest(group, scan, pt, places) {
  for (const p of places) {
    if (!scan.targetKey && isTarget(group.business, p)) scan.targetKey = p.key;
    if (scan.targetKey !== p.key && isTarget(group.business, p)) p.key = scan.targetKey;
    if (!scan.places[p.key]) scan.places[p.key] = p;
  }
  pt.results = places.map((p) => p.key);
  pt.status = "done";
  delete pt.error;
}

function stats(scan, depth) {
  const pts = scan.points;
  const done = pts.filter((p) => p.status === "done");
  const ranks = done.map((p) => rankAt(scan, p));
  const found = ranks.filter((x) => x != null);
  const miss = depth + 1;
  return {
    total: pts.length,
    done: done.length,
    found: found.length,
    arp: found.length ? found.reduce((a, b) => a + b, 0) / found.length : null,
    atrp: done.length ? ranks.reduce((a, b) => a + (b ?? miss), 0) / done.length : null,
    solv: done.length ? (ranks.filter((x) => x != null && x <= 3).length / done.length) * 100 : null,
    top10: done.length ? (ranks.filter((x) => x != null && x <= 10).length / done.length) * 100 : null,
  };
}

function competitors(scan, depth) {
  const done = scan.points.filter((p) => p.status === "done");
  const agg = new Map();
  for (const pt of done) {
    pt.results.forEach((key, idx) => {
      const a = agg.get(key) || { key, sum: 0, n: 0, top3: 0 };
      a.sum += idx + 1; a.n++; if (idx < 3) a.top3++;
      agg.set(key, a);
    });
  }
  const miss = depth + 1;
  return [...agg.values()]
    .map((a) => ({ ...a, place: scan.places[a.key], avg: a.sum / a.n, atrp: (a.sum + (done.length - a.n) * miss) / Math.max(1, done.length), me: a.key === scan.targetKey }))
    .sort((x, y) => x.atrp - y.atrp);
}

function ringCoverage(scan, size) {
  const half = (size - 1) / 2;
  const rings = [];
  for (let k = 0; k <= half; k++) {
    const pts = scan.points.filter((p) => p.ring === k && p.status === "done");
    if (!pts.length) continue;
    const top3 = pts.filter((p) => { const r = rankAt(scan, p); return r != null && r <= 3; }).length;
    rings.push({ ring: k, pct: (top3 / pts.length) * 100 });
  }
  return rings;
}

function rankClass(r) {
  if (r == null) return "r0";
  if (r <= 3) return "r1";
  if (r <= 7) return "r2";
  if (r <= 10) return "r3";
  return "r4";
}
const RANK_COLORS = { r1: "#16a34a", r2: "#eab308", r3: "#f97316", r4: "#dc2626", r0: "#9ca3af" };

function insightsFor(group, scan, depth) {
  const out = [];
  const s = stats(scan, depth);
  const comps = competitors(scan, depth);
  const me = scan.places[scan.targetKey] || group.business;
  const top = comps.filter((c) => !c.me).slice(0, 3).map((c) => c.place).filter(Boolean);
  if (!s.done) return out;
  if (!s.found) out.push(`The business didn't show in the top ${depth} at any point. Check that it's the right listing, and that the keyword matches its main category.`);
  if (top.length) {
    const avgReviews = top.reduce((a, p) => a + (p.reviews || 0), 0) / top.length;
    const avgRating = top.reduce((a, p) => a + (p.rating || 0), 0) / top.length;
    if ((me.reviews || 0) < avgReviews * 0.8) out.push(`Top 3 competitors average <b>${fmt(avgReviews, 0)}</b> reviews; this business has <b>${fmt(me.reviews || 0, 0)}</b>. A steady review campaign is the clearest gap.`);
    if (me.rating != null && me.rating < avgRating - 0.15) out.push(`Rating is <b>${fmt(me.rating)}</b> against a top-3 average of <b>${fmt(avgRating)}</b>. Reply to reviews and ask happy customers to leave one.`);
    const cats = {};
    for (const p of top) if (p.category) cats[p.category] = (cats[p.category] || 0) + 1;
    const best = Object.entries(cats).sort((a, b) => b[1] - a[1])[0];
    if (best && me.category && norm(best[0]) !== norm(me.category)) out.push(`Leading competitors use the category <b>${esc(best[0])}</b>; this listing uses <b>${esc(me.category)}</b>. Consider it as the primary or an extra category.`);
    if (me.claimed === false) out.push(`The listing doesn't look claimed. Claim and verify it in Google Business Profile.`);
    if (!me.website && top.some((p) => p.website)) out.push(`Competitors link a website; this listing doesn't. Add one to the profile.`);
  }
  const rings = ringCoverage(scan, group.grid.size);
  if (rings.length > 2) {
    const inner = rings[0].pct, outer = rings[rings.length - 1].pct;
    if (inner >= 50 && outer < 20) {
      const edge = rings.find((r) => r.pct < 34);
      if (edge) out.push(`Strong near the business, weak further out: top-3 coverage falls below a third about <b>${fmt(edge.ring * group.grid.spacing, 1)} ${group.grid.unit}</b> away. Location pages, local links and posts about those areas help.`);
    }
    if (inner < 34) out.push(`Even close to the business it isn't in the top 3 everywhere. Profile basics come first: categories, services, photos, posts and reviews.`);
  }
  if (s.solv != null && s.solv >= 70) out.push(`Top 3 at ${fmt(s.solv, 0)}% of points. To grow, scan a wider grid or a second keyword.`);
  return out;
}

/* ───────────────────────── scans: running ───────────────────────── */

const running = new Map(); // groupId -> true

function scanCost(group) {
  return group.scans.reduce((a, s) => a + (s.cost || 0), 0);
}

function onScanChange(group) {
  saveGroup(group);
  if (currentRoute.view === "scan" && currentRoute.id === group.id) renderScan(group, { keepView: true });
}
const throttled = new Map();
function changed(group) {
  if (throttled.has(group.id)) return;
  throttled.set(group.id, setTimeout(() => { throttled.delete(group.id); onScanChange(loadFresh(group)); }, 400));
}
// The running copy is the source of truth while a scan runs.
const live = new Map();
const loadFresh = (g) => live.get(g.id) || g;

async function runGroup(group) {
  if (running.has(group.id)) return;
  running.set(group.id, true);
  live.set(group.id, group);
  group.status = "running";
  saveGroup(group);
  try {
    if (group.demo) await runDemo(group);
    else if (group.grid.mode === "standard") await runStandard(group);
    else await runLive(group);
    const failed = group.scans.some((s) => s.points.some((p) => p.status === "error"));
    group.status = failed ? "partial" : "done";
  } catch (e) {
    group.status = "partial";
    group.error = e.message;
    toast(e.message, 6000);
  } finally {
    running.delete(group.id);
    live.delete(group.id);
    onScanChange(group);
  }
}

async function runDemo(group) {
  for (const scan of group.scans) {
    const world = demoWorld(group, scan.keyword);
    for (const pt of scan.points) {
      if (pt.status === "done") continue;
      await sleep(25);
      ingest(group, scan, pt, demoRankPoint(world, pt, group.id + scan.keyword + pt.i));
      changed(group);
    }
  }
}

async function runLive(group) {
  const jobs = [];
  for (const scan of group.scans) for (const pt of scan.points) if (pt.status !== "done") jobs.push({ scan, pt });
  const attempt = async ({ scan, pt }) => {
    try {
      const json = await dfs("/serp/google/maps/live/advanced", [serpTask(scan.keyword, pt, group.grid)]);
      const t = json.tasks?.[0];
      if (typeof t?.cost === "number") scan.cost = (scan.cost || 0) + t.cost;
      if (t?.status_code === 40102) ingest(group, scan, pt, []);
      else if (t?.status_code !== 20000) throw new Error(t?.status_message || "Task failed");
      else ingest(group, scan, pt, itemsToPlaces(t.result?.[0]?.items));
    } catch (e) {
      pt.status = "error"; pt.error = e.message;
      if (/login|balance/i.test(e.message)) throw e;
    }
    changed(group);
  };
  let next = 0;
  const worker = async () => { while (next < jobs.length) await attempt(jobs[next++]); };
  await Promise.all(Array.from({ length: Math.min(LIVE_CONCURRENCY, jobs.length) }, worker));
  // One more try for points that failed.
  const retry = jobs.filter((j) => j.pt.status === "error");
  next = 0;
  const retryWorker = async () => { while (next < retry.length) await attempt(retry[next++]); };
  if (retry.length) await Promise.all(Array.from({ length: Math.min(3, retry.length) }, retryWorker));
}

async function runStandard(group) {
  // 1. Post every point that has no task yet, up to 100 per call.
  const toPost = [];
  for (const scan of group.scans) for (const pt of scan.points) if (pt.status !== "done" && !pt.task) toPost.push({ scan, pt });
  for (let k = 0; k < toPost.length; k += 100) {
    const batch = toPost.slice(k, k + 100);
    const json = await dfs("/serp/google/maps/task_post", batch.map(({ scan, pt }) => ({ ...serpTask(scan.keyword, pt, group.grid), tag: `${scan.id}:${pt.i}` })));
    const tasks = json.tasks || [];
    batch.forEach(({ scan, pt }, n) => {
      const t = tasks.find((x) => x.data?.tag === `${scan.id}:${pt.i}`) || tasks[n];
      if (typeof t?.cost === "number") scan.cost = (scan.cost || 0) + t.cost;
      if (t?.status_code === 20100 && t.id) { pt.task = t.id; pt.status = "queued"; }
      else { pt.status = "error"; pt.error = t?.status_message || "Couldn't queue this point"; }
    });
    saveGroup(group);
    changed(group);
  }
  // 2. Collect results (task_get is free) until nothing is waiting.
  for (let round = 0; round < 400; round++) {
    const waiting = [];
    for (const scan of group.scans) for (const pt of scan.points) if (pt.status === "queued" && pt.task) waiting.push({ scan, pt });
    if (!waiting.length) return;
    let next = 0;
    const worker = async () => {
      while (next < waiting.length) {
        const { scan, pt } = waiting[next++];
        try {
          const json = await dfs("/serp/google/maps/task_get/advanced/" + encodeURIComponent(pt.task));
          const t = json.tasks?.[0];
          if (t?.status_code === 40601 || t?.status_code === 40602) continue;
          if (t?.status_code === 40102) ingest(group, scan, pt, []);
          else if (t?.status_code !== 20000) { pt.status = "error"; pt.error = t?.status_message || "Task failed"; }
          else ingest(group, scan, pt, itemsToPlaces(t.result?.[0]?.items));
          changed(group);
        } catch (e) {
          if (/login|balance/i.test(e.message)) throw e;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, waiting.length) }, worker));
    saveGroup(group);
    if (waiting.some((w) => w.pt.status === "queued")) await sleep(POLL_MS);
  }
}

function newGroup(draft) {
  const pts = gridPoints(draft.business, draft.size, draft.spacing, draft.unit);
  const id = uid();
  return {
    id,
    createdAt: new Date().toISOString(),
    demo: isDemo(),
    business: draft.business,
    grid: { size: draft.size, spacing: draft.spacing, unit: draft.unit, zoom: draft.zoom, device: draft.device, lang: draft.lang, mode: draft.mode, depth: 20 },
    status: "running",
    scans: draft.keywords.map((kw) => ({
      id: uid(),
      keyword: kw,
      cost: 0,
      targetKey: draft.business.key && !String(draft.business.key).startsWith("manual:") ? draft.business.key : null,
      places: {},
      points: pts.map((p) => ({ ...p, status: "pending" })),
    })),
  };
}

/* ───────────────────────── map ───────────────────────── */

let map, gridLayer, bizLayer;
function initMap() {
  map = L.map("map", { zoomControl: true, attributionControl: true }).setView([30.1575, 71.5249], 12);
  L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
    maxZoom: 19, subdomains: "abcd",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
  }).addTo(map);
  gridLayer = L.layerGroup().addTo(map);
  bizLayer = L.layerGroup().addTo(map);
}

function pinIcon(cls, text, size = 30) {
  return L.divIcon({ className: "", html: `<div class="pin ${cls}">${text}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}
function bizMarker(b) {
  bizLayer.clearLayers();
  if (!b) return;
  L.marker([b.lat, b.lng], { icon: L.divIcon({ className: "", html: '<div class="bizpin"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), zIndexOffset: -1000, interactive: false })
    .addTo(bizLayer);
}
function fitPoints(pts) {
  if (!pts.length) return;
  map.fitBounds(L.latLngBounds(pts.map((p) => [p.lat, p.lng])).pad(0.12));
}

/* ───────────────────────── router ───────────────────────── */

let currentRoute = { view: "new" };
function route() {
  const h = location.hash.replace(/^#\/?/, "");
  const [view, id] = h.split("/");
  currentRoute = { view: view || "new", id };
  $$(".topbar nav a").forEach((a) => a.classList.toggle("active", a.dataset.nav === currentRoute.view));
  closeDrawer();
  if (currentRoute.view === "settings") renderSettings();
  else if (currentRoute.view === "history") renderHistory();
  else if (currentRoute.view === "scan") {
    const g = live.get(id) || loadGroup(id);
    if (g) renderScan(g); else { location.hash = "#/history"; }
  } else renderNew();
}

/* ───────────────────────── view: settings ───────────────────────── */

function renderSettings() {
  gridLayer.clearLayers(); bizLayer.clearLayers();
  const c = getCreds();
  const remembered = (() => { try { return !!localStorage.getItem("gg.creds"); } catch { return false; } })();
  $("#panel").innerHTML = `
    <h1>Settings</h1>
    <p class="sub">Your DataForSEO login stays in this browser. It is sent only to api.dataforseo.com, never to us or anyone else.</p>

    <h2>DataForSEO API</h2>
    <label>API login <span class="hint">(from app.dataforseo.com/api-access)</span></label>
    <input type="text" id="sLogin" autocomplete="off" value="${esc(c?.login || "")}" placeholder="you@example.com">
    <label>API password <span class="hint">(not your dashboard password)</span></label>
    <input type="password" id="sPass" autocomplete="new-password" value="${esc(c?.password || "")}" placeholder="Generated by DataForSEO">
    <div class="check"><input type="checkbox" id="sRemember" ${c ? (remembered ? "checked" : "") : "checked"}><span>Remember on this device</span></div>
    <div class="btns">
      <button class="btn primary" id="sSave">Save</button>
      <button class="btn" id="sTest">Test connection</button>
      <button class="btn danger" id="sClear">Remove</button>
    </div>
    <div id="sMsg"></div>
    <div class="check"><input type="checkbox" id="sDemo" ${settings.forceDemo ? "checked" : ""}><span>Use demo data (free, no API calls)</span></div>

    <h2>Your branding</h2>
    <p class="sub">Shown in the app and on exported reports.</p>
    <label>Agency name</label>
    <input type="text" id="sAgency" value="${esc(settings.agencyName)}" placeholder="Your Agency">
    <div class="row">
      <div><label>Brand colour</label><input type="text" id="sAccent" value="${esc(settings.accent)}" placeholder="#16a34a"></div>
      <div><label>Logo URL <span class="hint">(optional)</span></label><input type="url" id="sLogo" value="${esc(settings.logoUrl)}" placeholder="https://…/logo.png"></div>
    </div>
    <button class="btn block" id="sBrand">Save branding</button>

    <h2>Backup</h2>
    <p class="sub">Scans are saved in this browser. Export a backup to move them to another computer.</p>
    <div class="btns">
      <button class="btn" id="sExport">Export backup</button>
      <label class="btn" style="margin:0">Import backup<input type="file" id="sImport" accept="application/json" hidden></label>
    </div>`;

  const msg = (cls, html) => ($("#sMsg").innerHTML = `<div class="note ${cls}">${html}</div>`);
  $("#sSave").onclick = () => {
    const l = $("#sLogin").value.trim(), p = $("#sPass").value.trim();
    if (!l || !p) return msg("err", "Enter both the API login and the API password.");
    saveCreds(l, p, $("#sRemember").checked);
    applyBranding();
    msg("ok", "Saved. Click <b>Test connection</b> to check it.");
  };
  $("#sTest").onclick = async () => {
    const l = $("#sLogin").value.trim(), p = $("#sPass").value.trim();
    if (l && p) saveCreds(l, p, $("#sRemember").checked);
    applyBranding();
    msg("", "Checking…");
    try {
      const r = await testConnection();
      msg("ok", `Connected as <b>${esc(r.login)}</b>. Balance: <b>${r.balance != null ? money(r.balance) : "–"}</b>.`);
    } catch (e) { msg("err", esc(e.message)); }
  };
  $("#sClear").onclick = () => { saveCreds(); $("#sLogin").value = ""; $("#sPass").value = ""; applyBranding(); msg("", "Removed from this browser."); };
  $("#sDemo").onchange = (e) => { settings.forceDemo = e.target.checked; store.set("gg.settings", settings); applyBranding(); };
  $("#sBrand").onclick = () => {
    settings.agencyName = $("#sAgency").value.trim();
    const a = $("#sAccent").value.trim();
    settings.accent = /^#[0-9a-f]{3,8}$/i.test(a) ? a : "#16a34a";
    settings.logoUrl = $("#sLogo").value.trim();
    store.set("gg.settings", settings);
    applyBranding();
    toast("Branding saved");
  };
  $("#sExport").onclick = () => {
    const data = { version: 1, exportedAt: new Date().toISOString(), settings, groups: listGroups().map(loadGroup).filter(Boolean) };
    download(new Blob([JSON.stringify(data)], { type: "application/json" }), `geogrid-backup-${new Date().toISOString().slice(0, 10)}.json`);
  };
  $("#sImport").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      let n = 0;
      for (const g of data.groups || []) if (g?.id && g.scans) { if (g.status === "running") g.status = "partial"; saveGroup(g); n++; }
      toast(`Imported ${n} scan${n === 1 ? "" : "s"}`);
    } catch { toast("That file isn't a GeoGrid backup."); }
  };
}

/* ───────────────────────── view: new scan ───────────────────────── */

let draft = {
  business: null, keywords: [], size: 7, spacing: 1, unit: "km", zoom: 14, device: "desktop", lang: "en", mode: "live",
  ...store.get("gg.draft", {}),
};
let searchResults = [];

function previewGrid() {
  gridLayer.clearLayers();
  if (!draft.business) return;
  const pts = gridPoints(draft.business, draft.size, draft.spacing, draft.unit);
  for (const p of pts) L.marker([p.lat, p.lng], { icon: pinIcon("preview", "", 12), interactive: false }).addTo(gridLayer);
  bizMarker(draft.business);
  fitPoints(pts);
}

function renderNew() {
  const b = draft.business;
  const demo = isDemo();
  $("#panel").innerHTML = `
    <h1>New grid scan</h1>
    <p class="sub">See where a business ranks on Google Maps from every point around it.</p>
    ${demo ? `<div class="note warn">You're on <b>demo data</b>: results are made up and nothing is charged. Add your DataForSEO login in <a href="#/settings">Settings</a> for real rankings.</div>` : ""}

    <h2>1. Business</h2>
    <div id="bizBox">
      ${b ? `<div class="chosen"><div><b>${esc(b.name)}</b><span>${esc(b.address || `${b.lat}, ${b.lng}`)}</span>${b.rating != null ? `<span>★ ${fmt(b.rating)} · ${fmt(b.reviews || 0, 0)} reviews${b.category ? " · " + esc(b.category) : ""}</span>` : ""}</div><button class="btn sm" id="bizChange">Change</button></div>` : `
      <label>Business name <span class="hint">or a Google Maps link</span></label>
      <input type="text" id="bizName" placeholder="e.g. Smile Dental Clinic">
      <label>City or area</label>
      <input type="text" id="bizCity" placeholder="e.g. Multan, Pakistan">
      <button class="btn block" id="bizSearch">Find business</button>
      <div id="bizMsg"></div>
      <div class="results-list" id="bizList"></div>`}
    </div>

    <h2>2. Keywords</h2>
    <label>One per line <span class="hint">(up to 5; each gets its own grid)</span></label>
    <textarea id="kw" placeholder="dentist near me&#10;dental clinic">${esc(draft.keywords.join("\n"))}</textarea>

    <h2>3. Grid</h2>
    <div class="row">
      <div><label>Size</label><select id="gSize">${GRID_SIZES.map((n) => `<option value="${n}" ${n === draft.size ? "selected" : ""}>${n} × ${n} (${n * n} points)</option>`).join("")}</select></div>
      <div><label>Distance between points</label>
        <div class="row"><input type="number" id="gSpacing" min="0.1" max="20" step="0.1" value="${draft.spacing}"><select id="gUnit"><option value="km" ${draft.unit === "km" ? "selected" : ""}>km</option><option value="mi" ${draft.unit === "mi" ? "selected" : ""}>mi</option></select></div>
      </div>
    </div>
    <p class="muted small" id="gDesc"></p>

    <details>
      <summary class="muted small" style="cursor:pointer;margin-top:10px">Advanced options</summary>
      <div class="row">
        <div><label>Speed</label><select id="gMode">
          <option value="live" ${draft.mode === "live" ? "selected" : ""}>Live (~1 min)</option>
          <option value="standard" ${draft.mode === "standard" ? "selected" : ""}>Standard (cheaper, ~5–15 min)</option>
        </select></div>
        <div><label>Device</label><select id="gDevice">
          <option value="desktop" ${draft.device === "desktop" ? "selected" : ""}>Desktop</option>
          <option value="mobile" ${draft.device === "mobile" ? "selected" : ""}>Mobile</option>
        </select></div>
      </div>
      <div class="row">
        <div><label>Map zoom</label><select id="gZoom">${[11, 12, 13, 14, 15, 16, 17].map((z) => `<option value="${z}" ${z === draft.zoom ? "selected" : ""}>${z}${z === 14 ? " (default)" : ""}</option>`).join("")}</select></div>
        <div><label>Language</label><input type="text" id="gLang" value="${esc(draft.lang)}" maxlength="5"></div>
      </div>
      <p class="muted small">Standard is 70% cheaper. Keep this tab open while it runs; if you close it, it picks up again next time you open the app.</p>
    </details>

    <div class="cost"><span id="costLabel">Estimated cost</span><b id="cost">–</b></div>
    <button class="btn primary block" id="run">Run scan</button>
    <div id="runMsg"></div>`;

  const kwList = () => $("#kw").value.split(/\n|,/).map((s) => s.trim()).filter(Boolean).slice(0, 5);
  const refresh = () => {
    draft.size = +$("#gSize").value;
    draft.spacing = Math.max(0.1, Math.min(20, +$("#gSpacing").value || 1));
    draft.unit = $("#gUnit").value;
    draft.mode = $("#gMode").value;
    draft.device = $("#gDevice").value;
    draft.zoom = +$("#gZoom").value;
    draft.lang = $("#gLang").value.trim() || "en";
    draft.keywords = kwList();
    store.set("gg.draft", { ...draft, business: draft.business });
    const span = draft.spacing * (draft.size - 1);
    $("#gDesc").textContent = `Covers ${fmt(span, 1)} × ${fmt(span, 1)} ${draft.unit} around the business.`;
    const n = draft.size * draft.size * Math.max(1, draft.keywords.length);
    $("#cost").textContent = isDemo() ? "Free (demo)" : `${money(n * PRICE[draft.mode])} · ${n} points`;
    previewGrid();
  };
  $$("#gSize,#gSpacing,#gUnit,#gMode,#gDevice,#gZoom,#gLang,#kw").forEach((el) => el.addEventListener("input", refresh));
  refresh();
  if (!draft.business) { gridLayer.clearLayers(); bizLayer.clearLayers(); }

  if (b) {
    $("#bizChange").onclick = () => { draft.business = null; searchResults = []; renderNew(); };
  } else {
    const showList = () => {
      $("#bizList").innerHTML = searchResults.map((r, k) => `<button class="biz" data-k="${k}"><b>${esc(r.name)}</b><span>${esc(r.address || "")}</span>${r.rating != null ? `<span>★ ${fmt(r.rating)} · ${fmt(r.reviews || 0, 0)} reviews${r.category ? " · " + esc(r.category) : ""}</span>` : ""}</button>`).join("");
      $$("#bizList .biz").forEach((el) => (el.onclick = () => { draft.business = searchResults[+el.dataset.k]; searchResults = []; renderNew(); }));
      bizLayer.clearLayers();
      for (const r of searchResults) L.marker([r.lat, r.lng], { icon: L.divIcon({ className: "", html: '<div class="bizpin"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).bindTooltip(esc(r.name)).addTo(bizLayer);
      if (searchResults.length) fitPoints(searchResults);
    };
    showList();
    const go = async () => {
      const name = $("#bizName").value.trim(), city = $("#bizCity").value.trim();
      const msg = (cls, t) => ($("#bizMsg").innerHTML = t ? `<div class="note ${cls}">${t}</div>` : "");
      if (!name) return msg("err", "Type the business name or paste its Google Maps link.");
      const btn = $("#bizSearch");
      btn.disabled = true; btn.textContent = "Searching…"; msg("", "");
      try {
        const parsed = parseInput(name);
        let at = parsed.lat != null ? { lat: parsed.lat, lng: parsed.lng } : null;
        if (!at) {
          if (!city) throw new Error("Add the city or area so we know where to look.");
          at = await geocode(city);
        }
        const query = parsed.name || (parsed.lat != null ? "" : name);
        if (!query) {
          searchResults = [{ key: `manual:${at.lat},${at.lng}`, name: "Pinned location", address: `${at.lat}, ${at.lng}`, lat: at.lat, lng: at.lng }];
        } else if (isDemo()) {
          searchResults = demoBusinesses(query, at);
        } else {
          const json = await dfs("/serp/google/maps/live/advanced", [{ keyword: query, location_coordinate: `${coord7(at.lat)},${coord7(at.lng)},13z`, language_code: draft.lang || "en", depth: 10 }]);
          searchResults = itemsToPlaces(json.tasks?.[0]?.result?.[0]?.items).filter((p) => p.lat != null).slice(0, 8);
          if (!searchResults.length) throw new Error("No matching business found there. Try the exact name from Google Maps.");
        }
        showList();
        msg("", searchResults.length > 1 ? "Pick the right one:" : "");
      } catch (e) { msg("err", esc(e.message)); }
      btn.disabled = false; btn.textContent = "Find business";
    };
    $("#bizSearch").onclick = go;
    $$("#bizName,#bizCity").forEach((el) => el.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); }));
  }

  $("#run").onclick = () => {
    refresh();
    const msg = (t) => ($("#runMsg").innerHTML = `<div class="note err">${t}</div>`);
    if (!draft.business) return msg("Pick a business first.");
    if (!draft.keywords.length) return msg("Add at least one keyword.");
    const g = newGroup(draft);
    saveGroup(g);
    location.hash = "#/scan/" + g.id;
    runGroup(g);
  };
}

/* ───────────────────────── view: results ───────────────────────── */

let view = { groupId: null, kw: 0, competitor: null, point: null };

function renderScan(group, opts = {}) {
  if (!opts.keepView || view.groupId !== group.id) view = { groupId: group.id, kw: 0, competitor: null, point: null };
  const scan = group.scans[view.kw] || group.scans[0];
  const depth = group.grid.depth || 20;
  const s = stats(scan, depth);
  const comps = competitors(scan, depth);
  const isRunning = running.has(group.id);
  const totalPts = group.scans.reduce((a, x) => a + x.points.length, 0);
  const donePts = group.scans.reduce((a, x) => a + x.points.filter((p) => p.status === "done" || p.status === "error").length, 0);
  const errPts = scan.points.filter((p) => p.status === "error");
  const me = scan.places[scan.targetKey] || group.business;
  const top3 = comps.filter((c) => !c.me).slice(0, 3);
  const rings = ringCoverage(scan, group.grid.size);
  const tips = insightsFor(group, scan, depth);
  const date = new Date(group.createdAt).toLocaleString();
  const viewingComp = view.competitor ? scan.places[view.competitor] : null;

  $("#panel").innerHTML = `
    <a href="#/history" class="muted small">← History</a>
    <h1 style="margin-top:8px">${esc(group.business.name)}</h1>
    <p class="sub">${esc(group.business.address || "")}<br>${group.grid.size}×${group.grid.size} grid · ${fmt(group.grid.spacing, 2)} ${group.grid.unit} apart · ${group.grid.device} · ${date}${group.demo ? " · <b>demo data</b>" : ""}</p>

    ${group.scans.length > 1 ? `<div class="kw-tabs">${group.scans.map((x, k) => `<button data-kw="${k}" class="${k === view.kw ? "on" : ""}">${esc(x.keyword)}</button>`).join("")}</div>` : `<div class="kw-tabs"><button class="on">${esc(scan.keyword)}</button></div>`}

    ${isRunning || donePts < totalPts ? `
      <div class="progress"><i style="width:${(donePts / Math.max(1, totalPts)) * 100}%"></i></div>
      <p class="muted small">${isRunning ? "Scanning" : "Paused"}: ${donePts} of ${totalPts} points${group.grid.mode === "standard" && !group.demo ? " · Standard mode, results arrive in batches" : ""}</p>
      ${!isRunning ? `<button class="btn" id="resume">Resume scan</button>` : ""}` : ""}
    ${group.error ? `<div class="note err">${esc(group.error)}</div>` : ""}
    ${errPts.length && !isRunning ? `<div class="note warn">${errPts.length} point${errPts.length === 1 ? "" : "s"} failed (${esc(errPts[0].error || "")}). <a href="#" id="retryErr">Retry them</a></div>` : ""}

    ${viewingComp ? `<div class="note">Showing <b>${esc(viewingComp.name)}</b> on the map. <a href="#" id="backMe">Back to ${esc(group.business.name)}</a></div>` : ""}

    <div class="metrics">
      <div class="metric"><small>Avg. rank (found)</small><b>${fmt(s.arp)}</b></div>
      <div class="metric"><small>Avg. total rank</small><b>${fmt(s.atrp)}</b></div>
      <div class="metric"><small>Top 3 share (SoLV)</small><b>${fmt(s.solv, 0)}</b><em>%</em></div>
      <div class="metric"><small>Found in</small><b>${s.found}</b><em>/ ${s.done} points</em></div>
    </div>

    <div class="btns">
      <button class="btn" id="png" ${s.done ? "" : "disabled"}>Download PNG report</button>
      <button class="btn" id="csv" ${s.done ? "" : "disabled"}>CSV</button>
      <button class="btn" id="rerun">Run again</button>
      <button class="btn danger" id="del">Delete</button>
    </div>
    ${!group.demo ? `<p class="muted small">Cost of this scan: ${money(scanCost(group))}</p>` : ""}

    ${tips.length ? `<h2>What to work on</h2><ul class="insights">${tips.map((t) => `<li>${t}</li>`).join("")}</ul>` : ""}

    <h2>Ranking factors vs. top 3</h2>
    <table>
      <tr><th></th><th class="num">Rating</th><th class="num">Reviews</th><th>Category</th></tr>
      <tr class="me"><td>${esc(me.name)}</td><td class="num">${fmt(me.rating)}</td><td class="num">${fmt(me.reviews ?? null, 0)}</td><td>${esc(me.category || "–")}</td></tr>
      ${top3.map((c) => `<tr><td>${esc(c.place?.name)}</td><td class="num">${fmt(c.place?.rating)}</td><td class="num">${fmt(c.place?.reviews ?? null, 0)}</td><td>${esc(c.place?.category || "–")}</td></tr>`).join("")}
    </table>

    ${rings.length > 1 ? `<h2>Top 3 by distance</h2><div class="bars">${rings.map((r) => `<div class="bar"><span>${r.ring === 0 ? "Center" : fmt(r.ring * group.grid.spacing, 1) + " " + group.grid.unit}</span><span class="track"><i style="width:${r.pct}%"></i></span><span class="v">${fmt(r.pct, 0)}%</span></div>`).join("")}</div>` : ""}

    <h2>Competitors</h2>
    <p class="muted small">Click one to see its grid on the map.</p>
    <table>
      <tr><th>#</th><th>Business</th><th class="num">Avg</th><th class="num">Top 3</th><th class="num">Seen</th></tr>
      ${comps.slice(0, 15).map((c, k) => `<tr class="click ${c.me ? "me" : ""} ${view.competitor === c.key ? "viewing" : ""}" data-key="${esc(c.key)}"><td>${k + 1}</td><td>${esc(c.place?.name)}<br><span class="muted small">${c.place?.rating != null ? "★ " + fmt(c.place.rating) + " · " + fmt(c.place.reviews || 0, 0) : ""}</span></td><td class="num">${fmt(c.avg)}</td><td class="num">${c.top3}</td><td class="num">${c.n}/${s.done}</td></tr>`).join("")}
    </table>`;

  // Events
  $$(".kw-tabs button[data-kw]").forEach((b) => (b.onclick = () => { view.kw = +b.dataset.kw; view.competitor = null; renderScan(group, { keepView: true }); drawScan(group, true); }));
  $$("tr.click").forEach((tr) => (tr.onclick = () => {
    const key = tr.dataset.key;
    view.competitor = key === scan.targetKey || view.competitor === key ? null : key;
    renderScan(group, { keepView: true });
  }));
  $("#backMe")?.addEventListener("click", (e) => { e.preventDefault(); view.competitor = null; renderScan(group, { keepView: true }); });
  $("#resume")?.addEventListener("click", () => runGroup(group));
  $("#retryErr")?.addEventListener("click", (e) => {
    e.preventDefault();
    for (const sc of group.scans) for (const p of sc.points) if (p.status === "error") { p.status = "pending"; delete p.task; delete p.error; }
    delete group.error;
    runGroup(group);
  });
  $("#png").onclick = () => exportPng(group, scan).catch((e) => toast(e.message));
  $("#csv").onclick = () => exportCsv(group, scan);
  $("#rerun").onclick = () => {
    draft = { ...draft, business: group.business, keywords: group.scans.map((x) => x.keyword), size: group.grid.size, spacing: group.grid.spacing, unit: group.grid.unit, zoom: group.grid.zoom, device: group.grid.device, lang: group.grid.lang, mode: group.grid.mode };
    store.set("gg.draft", draft);
    location.hash = "#/new";
  };
  $("#del").onclick = () => {
    if (running.has(group.id)) return toast("Wait for the scan to finish first.");
    deleteGroup(group.id);
    toast("Scan deleted");
    location.hash = "#/history";
  };

  drawScan(group, !opts.keepView);
  if (view.point != null) openPoint(group, scan, view.point);
}

function drawScan(group, fit) {
  const scan = group.scans[view.kw] || group.scans[0];
  const who = view.competitor || scan.targetKey;
  gridLayer.clearLayers();
  for (const pt of scan.points) {
    let cls, text;
    if (pt.status === "done") {
      const k = pt.results.indexOf(who);
      const r = k < 0 ? null : k + 1;
      cls = rankClass(r); text = r ?? "20+";
    } else if (pt.status === "error") { cls = "err"; text = "!"; }
    else { cls = "pending"; text = ""; }
    if (view.point === pt.i) cls += " sel";
    const m = L.marker([pt.lat, pt.lng], { icon: pinIcon(cls, text) }).addTo(gridLayer);
    m.on("click", () => { view.point = pt.i; drawScan(group, false); openPoint(group, scan, pt.i); });
  }
  const shown = view.competitor ? scan.places[view.competitor] : group.business;
  bizMarker(shown && shown.lat != null ? shown : group.business);
  if (fit) fitPoints(scan.points);
}

function openPoint(group, scan, i) {
  const pt = scan.points.find((p) => p.i === i);
  if (!pt) return;
  const d = $("#drawer");
  d.classList.remove("hidden");
  const r = rankAt(scan, pt);
  let body;
  if (pt.status === "done") {
    body = pt.results.length
      ? `<ol>${pt.results.map((key, k) => { const p = scan.places[key] || {}; return `<li class="${key === scan.targetKey ? "me" : ""}"><span class="n">${k + 1}</span><div><b>${esc(p.name)}</b><span>${p.rating != null ? "★ " + fmt(p.rating) + " · " + fmt(p.reviews || 0, 0) + " reviews" : ""}${p.category ? " · " + esc(p.category) : ""}</span><span>${esc(p.address || "")}</span></div></li>`; }).join("")}</ol>`
      : `<p class="muted">Google showed no results here.</p>`;
  } else if (pt.status === "error") body = `<div class="note err">${esc(pt.error || "Failed")}</div>`;
  else body = `<p class="muted">Waiting for results…</p>`;
  d.innerHTML = `<button class="x" aria-label="Close">×</button>
    <b>Point ${pt.row + 1}·${pt.col + 1}</b>
    <p class="muted small" style="margin:4px 0 0">${pt.lat}, ${pt.lng}<br>${esc(group.business.name)}: ${pt.status === "done" ? (r ? "rank <b>" + r + "</b>" : "not in top 20") : "–"}</p>
    ${body}`;
  $(".x", d).onclick = () => { view.point = null; closeDrawer(); drawScan(group, false); };
}
function closeDrawer() { $("#drawer").classList.add("hidden"); }

/* ───────────────────────── view: history ───────────────────────── */

function renderHistory() {
  gridLayer.clearLayers(); bizLayer.clearLayers();
  const groups = listGroups().map((id) => live.get(id) || loadGroup(id)).filter(Boolean);
  $("#panel").innerHTML = `
    <h1>History</h1>
    <p class="sub">Scans saved in this browser.</p>
    ${groups.length ? groups.map((g) => {
      const st = stats(g.scans[0], g.grid.depth || 20);
      return `<div class="history-item" data-id="${g.id}">
        <b>${esc(g.business.name)}</b>
        <div class="muted small">${g.scans.map((s) => esc(s.keyword)).join(" · ")}</div>
        <div class="meta"><span>${new Date(g.createdAt).toLocaleDateString()}</span><span>${g.grid.size}×${g.grid.size}</span><span>Avg ${fmt(st.atrp)}</span><span>Top 3: ${fmt(st.solv, 0)}%</span>${g.demo ? "<span>demo</span>" : ""}${g.status === "running" ? "<span>in progress</span>" : ""}</div>
      </div>`;
    }).join("") : `<div class="note">No scans yet. <a href="#/new">Run your first scan</a>.</div>`}`;
  $$(".history-item").forEach((el) => (el.onclick = () => (location.hash = "#/scan/" + el.dataset.id)));
  const all = groups.flatMap((g) => g.scans[0].points);
  if (all.length) {
    for (const g of groups) bizLayer.addLayer(L.marker([g.business.lat, g.business.lng], { icon: L.divIcon({ className: "", html: '<div class="bizpin"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).bindTooltip(esc(g.business.name)));
    fitPoints(groups.map((g) => g.business));
  }
}

/* ───────────────────────── exports ───────────────────────── */

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const slug = (s) => norm(s).replace(/ /g, "-").slice(0, 40) || "scan";

function exportCsv(group, scan) {
  const rows = [["row", "col", "lat", "lng", "rank", "top1", "top2", "top3"]];
  for (const pt of scan.points) {
    const r = rankAt(scan, pt);
    const names = (pt.results || []).slice(0, 3).map((k) => scan.places[k]?.name || "");
    rows.push([pt.row + 1, pt.col + 1, pt.lat, pt.lng, pt.status === "done" ? (r ?? "20+") : pt.status, ...names]);
  }
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  download(new Blob([csv], { type: "text/csv" }), `${slug(group.business.name)}-${slug(scan.keyword)}.csv`);
}

const mercX = (lng, z) => ((lng + 180) / 360) * 256 * 2 ** z;
const mercY = (lat, z) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z; };
const loadImg = (src, cors = true) => new Promise((res, rej) => { const i = new Image(); if (cors) i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = rej; i.src = src; });

async function drawReport(group, scan, withTiles) {
  const W = 1200, MAP_H = 900, HEAD = 190, FOOT = 70, H = HEAD + MAP_H + FOOT;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const c = cv.getContext("2d");
  const accent = settings.accent || "#16a34a";
  const font = (w, s) => `${w} ${s}px Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  c.fillStyle = "#fff"; c.fillRect(0, 0, W, H);

  // Map area
  const pts = scan.points;
  const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  // A fractional zoom that makes the grid fill the map area; tiles are drawn at the zoom below it, scaled up.
  const spanX = Math.max(1e-9, mercX(maxLng, 0) - mercX(minLng, 0)), spanY = Math.max(1e-9, mercY(minLat, 0) - mercY(maxLat, 0));
  const zf = Math.min(18, Math.log2(Math.min((W - 200) / spanX, (MAP_H - 200) / spanY)));
  const z = Math.max(3, Math.floor(zf)), k = 2 ** (zf - z);
  const px = (lng) => mercX(lng, z) * k, py = (lat) => mercY(lat, z) * k;
  const cx = (px(minLng) + px(maxLng)) / 2, cy = (py(minLat) + py(maxLat)) / 2;
  const ox = cx - W / 2, oy = cy - MAP_H / 2;
  const T = 256 * k;
  c.save();
  c.beginPath(); c.rect(0, HEAD, W, MAP_H); c.clip();
  c.fillStyle = "#eef0f2"; c.fillRect(0, HEAD, W, MAP_H);
  if (withTiles) {
    const tiles = [];
    for (let tx = Math.floor(ox / T); tx <= Math.floor((ox + W) / T); tx++)
      for (let ty = Math.floor(oy / T); ty <= Math.floor((oy + MAP_H) / T); ty++)
        tiles.push(loadImg(`https://${"abcd"[(tx + ty) & 3]}.basemaps.cartocdn.com/rastertiles/voyager/${z}/${tx}/${ty}@2x.png`).then((img) => c.drawImage(img, tx * T - ox, ty * T - oy + HEAD, T + 0.5, T + 0.5)).catch(() => {}));
    await Promise.all(tiles);
  }
  const who = view.competitor || scan.targetKey;
  const R = Math.max(13, Math.min(30, 300 / group.grid.size));
  for (const pt of pts) {
    const x = px(pt.lng) - ox, y = py(pt.lat) - oy + HEAD;
    let col = "#9ca3af", text = "";
    if (pt.status === "done") { const k = pt.results.indexOf(who); const r = k < 0 ? null : k + 1; col = RANK_COLORS[rankClass(r)]; text = r ?? "20+"; }
    c.beginPath(); c.arc(x, y, R, 0, Math.PI * 2);
    c.fillStyle = col; c.shadowColor = "rgba(0,0,0,.3)"; c.shadowBlur = 5; c.fill(); c.shadowBlur = 0;
    c.lineWidth = 3; c.strokeStyle = "#fff"; c.stroke();
    c.fillStyle = "#fff"; c.font = font(700, String(text).length > 2 ? R * 0.62 : R * 0.82); c.textAlign = "center"; c.textBaseline = "middle";
    c.fillText(String(text), x, y + 1);
  }
  c.restore();
  if (withTiles) { c.fillStyle = "rgba(255,255,255,.8)"; c.fillRect(W - 250, HEAD + MAP_H - 22, 250, 22); c.fillStyle = "#555"; c.font = font(400, 12); c.textAlign = "right"; c.textBaseline = "middle"; c.fillText("© OpenStreetMap contributors © CARTO", W - 8, HEAD + MAP_H - 11); }

  // Header
  c.fillStyle = accent; c.fillRect(0, 0, W, 8);
  c.textAlign = "left"; c.textBaseline = "alphabetic";
  let tx = 40;
  if (settings.logoUrl) {
    try { const logo = await loadImg(settings.logoUrl); const h = 44, w = Math.min(160, (logo.width / logo.height) * h); c.drawImage(logo, 40, 30, w, h); tx = 40 + w + 16; } catch {}
  }
  c.fillStyle = "#6b7280"; c.font = font(600, 16);
  c.fillText((settings.agencyName || "GeoGrid") + " · Local rank report", tx, 48);
  const shown = view.competitor ? scan.places[view.competitor]?.name : group.business.name;
  c.fillStyle = "#111827"; c.font = font(700, 30);
  c.fillText(shown || "", tx, 86);
  c.fillStyle = "#374151"; c.font = font(500, 18);
  c.fillText(`"${scan.keyword}" · ${group.grid.size}×${group.grid.size} grid, ${fmt(group.grid.spacing, 2)} ${group.grid.unit} apart · ${new Date(group.createdAt).toLocaleDateString()}`, tx, 116);
  const depth = group.grid.depth || 20;
  const st = view.competitor ? (() => { const tmp = { ...scan, targetKey: view.competitor }; return stats(tmp, depth); })() : stats(scan, depth);
  const cards = [["Avg. rank", fmt(st.arp)], ["Avg. total rank", fmt(st.atrp)], ["Top 3 share", fmt(st.solv, 0) + "%"], ["Found in", `${st.found}/${st.done}`]];
  cards.forEach(([label, value], k) => {
    const x = 40 + k * 285;
    c.fillStyle = "#f3f4f6"; roundRect(c, x, 134, 270, 44, 8); c.fill();
    c.fillStyle = "#6b7280"; c.font = font(600, 14); c.fillText(label, x + 14, 161);
    c.fillStyle = "#111827"; c.font = font(700, 22); c.textAlign = "right"; c.fillText(value, x + 256, 164); c.textAlign = "left";
  });

  // Footer legend
  const fy = HEAD + MAP_H + 42;
  let lx = 40;
  for (const [cls, label] of [["r1", "1–3"], ["r2", "4–7"], ["r3", "8–10"], ["r4", "11–20"], ["r0", "Not in top 20"]]) {
    c.beginPath(); c.arc(lx + 8, fy - 6, 8, 0, Math.PI * 2); c.fillStyle = RANK_COLORS[cls]; c.fill();
    c.fillStyle = "#374151"; c.font = font(500, 16); c.fillText(label, lx + 22, fy);
    lx += 22 + c.measureText(label).width + 28;
  }
  c.fillStyle = "#9ca3af"; c.font = font(400, 14); c.textAlign = "right";
  c.fillText(`${group.grid.device} · Google Maps${group.demo ? " · demo data" : ""}`, W - 40, fy);
  return cv;
}
function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
async function exportPng(group, scan) {
  toast("Drawing report…", 1500);
  const name = `${slug(group.business.name)}-${slug(scan.keyword)}.png`;
  const toBlob = (cv) => new Promise((res, rej) => { try { cv.toBlob((b) => (b ? res(b) : rej(new Error("empty"))), "image/png"); } catch (e) { rej(e); } });
  try {
    download(await toBlob(await drawReport(group, scan, true)), name);
  } catch {
    // Map tiles or the logo blocked the export: draw without them.
    const saveLogo = settings.logoUrl;
    settings.logoUrl = "";
    try { download(await toBlob(await drawReport(group, scan, false)), name); } finally { settings.logoUrl = saveLogo; }
  }
}

/* ───────────────────────── start ───────────────────────── */

function resumeUnfinished() {
  for (const id of listGroups()) {
    const g = loadGroup(id);
    if (g && g.status === "running" && !running.has(id)) {
      // Standard tasks are already paid for, so finish collecting them. Live/demo scans wait for "Resume".
      if (g.grid.mode === "standard" && !g.demo && getCreds()) runGroup(g);
      else { g.status = "partial"; saveGroup(g); }
    }
  }
}

window.addEventListener("hashchange", route);
initMap();
applyBranding();
resumeUnfinished();
if (!location.hash) location.hash = getCreds() || settings.forceDemo || listGroups().length ? "#/new" : "#/settings";
route();
})();
