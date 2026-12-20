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
const DEPTH = 20;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const fmt = (n, d = 1) => (n == null || Number.isNaN(n) ? "–" : (+n.toFixed(d)).toLocaleString("en-US"));
const money = (n) => "$" + (n < 0.1 ? n.toFixed(3) : n.toFixed(2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dateStr = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const timeStr = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

const ICON = {
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 18l-6-6 6-6"/></svg>',
  report: '<svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 9"/></svg>',
  table: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/></svg>',
  again: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>',
};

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
    catch { toast("Browser storage is full. Delete old scans or export a backup in Settings."); return false; }
  },
  del(key) { try { localStorage.removeItem(key); } catch {} },
};

/* ───────────────────────── settings & login ───────────────────────── */

const DEFAULT_SETTINGS = { agencyName: "", accent: "#0f6e66", logoUrl: "", forceDemo: false };
let settings = { ...DEFAULT_SETTINGS, ...store.get("gg.settings", {}) };
if (settings.accent === "#16a34a") settings.accent = DEFAULT_SETTINGS.accent; // old default

function getCreds() {
  for (const s of [localStorage, sessionStorage]) {
    try {
      const v = JSON.parse(s.getItem("gg.creds") || "null");
      if (v && v.login && v.password) return v;
    } catch {}
  }
  return null;
}
function credsRemembered() { try { return !!localStorage.getItem("gg.creds"); } catch { return false; } }
function saveCreds(login, password, remember) {
  try { localStorage.removeItem("gg.creds"); sessionStorage.removeItem("gg.creds"); } catch {}
  if (!login || !password) return;
  const s = remember ? localStorage : sessionStorage;
  try { s.setItem("gg.creds", JSON.stringify({ login, password })); } catch {}
}
const isDemo = () => settings.forceDemo || !getCreds();
const appName = () => settings.agencyName?.trim() || "GeoGrid";

function applyBranding() {
  document.documentElement.style.setProperty("--accent", settings.accent || DEFAULT_SETTINGS.accent);
  document.title = appName();
  const logo = $("#railLogo");
  const svg = $("svg", logo);
  const img = $("img", logo);
  logo.title = appName();
  if (settings.logoUrl) {
    if (!img || img.getAttribute("src") !== settings.logoUrl) {
      img?.remove();
      const el = Object.assign(document.createElement("img"), { src: settings.logoUrl, alt: appName() });
      el.onerror = () => { el.remove(); svg.style.display = ""; };
      logo.appendChild(el);
    }
    svg.style.display = "none";
  } else {
    img?.remove();
    svg.style.display = "";
  }
  const st = $("#railStatus");
  st.className = "rail-status " + (isDemo() ? "demo" : "live");
  st.textContent = isDemo() ? "Demo data" : "Live data";
}

/* ───────────────────────── DataForSEO ───────────────────────── */

async function dfs(path, body, timeoutMs = 90000) {
  const c = getCreds();
  if (!c) throw new Error("Connect DataForSEO in Settings first.");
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
    throw new Error(e.name === "AbortError" ? "DataForSEO took too long to answer." : "Couldn't reach DataForSEO. Check your internet connection.");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) throw new Error("DataForSEO didn't accept the login. Use the API login and API password from app.dataforseo.com/api-access, not your dashboard password.");
  if (res.status === 402) throw new Error("Your DataForSEO balance is too low. Add funds at app.dataforseo.com.");
  if (!res.ok) throw new Error(`DataForSEO answered with HTTP ${res.status}.`);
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
    phone: it.phone ?? "",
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
    depth: DEPTH,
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
const COUNTRIES = [
  { code: 0, iso: "", name: "Any country" },
  { code: 2586, iso: "pk", name: "Pakistan" }, { code: 2784, iso: "ae", name: "United Arab Emirates" }, { code: 2682, iso: "sa", name: "Saudi Arabia" },
  { code: 2634, iso: "qa", name: "Qatar" }, { code: 2414, iso: "kw", name: "Kuwait" }, { code: 2512, iso: "om", name: "Oman" }, { code: 2048, iso: "bh", name: "Bahrain" },
  { code: 2702, iso: "sg", name: "Singapore" }, { code: 2458, iso: "my", name: "Malaysia" }, { code: 2356, iso: "in", name: "India" }, { code: 2050, iso: "bd", name: "Bangladesh" },
  { code: 2840, iso: "us", name: "United States" }, { code: 2124, iso: "ca", name: "Canada" }, { code: 2826, iso: "gb", name: "United Kingdom" }, { code: 2372, iso: "ie", name: "Ireland" },
  { code: 2036, iso: "au", name: "Australia" }, { code: 2554, iso: "nz", name: "New Zealand" }, { code: 2710, iso: "za", name: "South Africa" },
  { code: 2276, iso: "de", name: "Germany" }, { code: 2250, iso: "fr", name: "France" }, { code: 2528, iso: "nl", name: "Netherlands" }, { code: 2724, iso: "es", name: "Spain" }, { code: 2380, iso: "it", name: "Italy" },
  { code: 2792, iso: "tr", name: "Turkey" },
];
const countryOf = (code) => COUNTRIES.find((c) => c.code === +code) || COUNTRIES[0];
const countryName = (code) => countryOf(code).name.replace("Any country", "");

async function geocodeOnce(q, iso) {
  const url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(q) + (iso ? "&countrycodes=" + iso : "");
  const res = await fetch(url, { headers: { "Accept-Language": "en" } });
  if (!res.ok) throw new Error("Location search isn't answering. Try again in a moment.");
  const j = await res.json();
  return j.length ? { lat: +j[0].lat, lng: +j[0].lon, label: j[0].display_name } : null;
}
/** Finds an address, first in the chosen country, then anywhere; if the street isn't known, tries it with the first parts removed. */
async function geocode(q, countryCode) {
  const iso = typeof countryCode === "number" || /^\d+$/.test(String(countryCode)) ? countryOf(countryCode).iso : "";
  const parts = q.split(",").map((s) => s.trim()).filter(Boolean);
  let tries = 0;
  for (let k = 0; k < Math.max(1, parts.length); k++) {
    const attempt = parts.slice(k).join(", ") || q;
    for (const restrict of iso ? [iso, ""] : [""]) {
      if (tries++) await sleep(1100); // Nominatim asks for at most one request a second
      const hit = await geocodeOnce(attempt, restrict);
      if (hit) return { ...hit, exact: k === 0, outside: !!iso && !restrict };
    }
  }
  throw new Error(`Couldn't find "${q}" on the map. Check the spelling, or add the city and country.`);
}

/** Reads a Google Maps link, a CID, a Place ID, or "lat, lng". */
function parseLookup(raw) {
  const text = raw.trim();
  const NUM = String.raw`(-?\d{1,3}\.\d+)`;
  const out = {};
  if (!text) return out;
  if (/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)/i.test(text)) { out.short = true; return out; }
  const coords = text.match(new RegExp(`^${NUM}\\s*,\\s*${NUM}$`));
  if (coords) return { lat: +coords[1], lng: +coords[2] };
  const pid = text.match(/(?:place_id[:=]|query_place_id=|!1s|^)((?:ChIJ|GhIJ|EiI|Ei)[\w-]{10,})/);
  if (pid) out.placeId = pid[1];
  const cid = text.match(/(?:^cid:|^|[?&](?:cid|ludocid)=)(\d{6,22})(?:$|[&#])/i);
  if (cid) out.cid = cid[1];
  const fid = text.match(/0x[0-9a-f]+:(0x[0-9a-f]+)/i);
  if (!out.cid && fid) { try { out.cid = BigInt(fid[1]).toString(); } catch {} }
  if (/^https?:\/\//i.test(text)) {
    const name = text.match(/\/maps\/place\/([^/@?]+)/);
    if (name) { try { out.name = decodeURIComponent(name[1].replace(/\+/g, " ")); } catch { out.name = name[1].replace(/\+/g, " "); } }
    const p = text.match(new RegExp(`!3d${NUM}!4d${NUM}`)) || text.match(new RegExp(`@${NUM},${NUM}`));
    if (p) { out.lat = +p[1]; out.lng = +p[2]; }
    out.link = true;
  }
  return out;
}
// Kept for older code paths.
const parseInput = (raw) => { const p = parseLookup(raw); return p.link || p.lat != null ? p : { name: raw.trim() }; };

/** How alike two business names are, 0–1. */
function nameScore(a, b) {
  const A = new Set(norm(a).split(" ").filter((w) => w.length > 1)), B = new Set(norm(b).split(" ").filter((w) => w.length > 1));
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / Math.max(A.size, B.size);
}

/** One business by CID or Place ID, from DataForSEO's Google Business info. */
async function lookupById(id, at, countryCode, lang) {
  const task = {
    keyword: id.placeId ? `place_id:${id.placeId}` : `cid:${id.cid}`,
    language_code: lang || "en",
    ...(at ? { location_coordinate: `${coord7(at.lat)},${coord7(at.lng)},5000` } : { location_code: +countryCode || 2840 }),
  };
  const json = await dfs("/business_data/google/my_business_info/live", [task]);
  const t = json.tasks?.[0];
  if (t && t.status_code !== 20000 && t.status_code !== 40102) throw new Error(t.status_message || "The lookup failed.");
  const items = (t?.result?.[0]?.items || []).filter((it) => it.latitude != null);
  return items.map(placeFromItem);
}

/** Businesses on Google Maps matching a name around a point, best match first. */
async function searchNear(name, at, lang, zoom = 15) {
  const json = await dfs("/serp/google/maps/live/advanced", [{ keyword: name, location_coordinate: `${coord7(at.lat)},${coord7(at.lng)},${zoom}z`, language_code: lang || "en", depth: 20 }]);
  return itemsToPlaces(json.tasks?.[0]?.result?.[0]?.items)
    .filter((p) => p.lat != null)
    .map((p) => ({ ...p, dist: distanceKm(at, p), match: nameScore(name, p.name) }))
    .map((p) => ({ ...p, score: p.match * 3 - Math.min(p.dist, 20) * 0.15 }))
    .sort((x, y) => y.score - x.score || x.dist - y.dist)
    .slice(0, 8);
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
function demoWorld(group, keyword, seedExtra = "") {
  const r = rng(group.business.key + keyword);
  const word = keyword.replace(/near me/i, "").trim().replace(/\b\w/g, (m) => m.toUpperCase()) || "Business";
  const radius = toKm(group.grid.spacing, group.grid.unit) * ((group.grid.size - 1) / 2) * 1.4 + 1;
  const names = [...DEMO_NAMES, ...DEMO_NAMES.map((n) => n + " Plus"), ...DEMO_NAMES.map((n) => n + " Care")];
  const comps = names.map((n, k) => {
    const p = offset(group.business, (r() - 0.5) * radius * 2, (r() - 0.5) * radius * 2);
    return { key: "demo-c" + k, name: `${n} ${word}`, address: `Demo street ${k + 3}`, lat: p.lat, lng: p.lng, rating: +(3.6 + r() * 1.4).toFixed(1), reviews: Math.round(5 + r() * 600), category: k % 4 ? word : word + " service", claimed: r() > 0.2, website: r() > 0.3 ? "example.com" : "", strength: r() * 3 };
  });
  const lift = rng(seedExtra)() * 0.6; // repeat scans drift a little
  const me = { ...group.business, key: group.business.key, strength: 1.6 + r() + lift };
  return [me, ...comps];
}
function demoRankPoint(world, pt, seed) {
  const r = rng(seed);
  return world
    .map((p) => ({ p, s: p.strength - distanceKm(pt, p) * 1.5 + r() * 1.2 }))
    .sort((a, b) => b.s - a.s)
    .slice(0, DEPTH)
    .map((x) => { const { strength, ...place } = x.p; return place; });
}

/* ───────────────────────── storage ───────────────────────── */

const running = new Set();
const live = new Map();
const groupKey = (id) => "gg.group." + id;
const listGroups = () => store.get("gg.groups", []);
const loadGroup = (id) => live.get(id) || store.get(groupKey(id), null);
function saveGroup(g) {
  if (!store.set(groupKey(g.id), g)) return;
  const ids = listGroups();
  if (!ids.includes(g.id)) { ids.unshift(g.id); store.set("gg.groups", ids); }
}
function deleteGroup(id) {
  store.del(groupKey(id));
  store.set("gg.groups", listGroups().filter((x) => x !== id));
}
const allGroups = () => listGroups().map(loadGroup).filter(Boolean);

/* ───────────────────────── analysis ───────────────────────── */

function isTarget(biz, place) {
  if (biz.placeId && place.placeId) return biz.placeId === place.placeId;
  if (biz.cid && place.cid) return String(biz.cid) === String(place.cid);
  if (biz.key && place.key === biz.key) return true;
  return norm(biz.name) === norm(place.name);
}
function rankOf(pt, key) {
  if (pt.status !== "done" || !key) return null;
  const k = pt.results.indexOf(key);
  return k < 0 ? null : k + 1;
}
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
function stats(scan, key = scan.targetKey) {
  const done = scan.points.filter((p) => p.status === "done");
  const ranks = done.map((p) => rankOf(p, key));
  const found = ranks.filter((x) => x != null);
  const miss = DEPTH + 1;
  return {
    total: scan.points.length,
    done: done.length,
    found: found.length,
    arp: found.length ? found.reduce((a, b) => a + b, 0) / found.length : null,
    atrp: done.length ? ranks.reduce((a, b) => a + (b ?? miss), 0) / done.length : null,
    solv: done.length ? (ranks.filter((x) => x != null && x <= 3).length / done.length) * 100 : null,
  };
}
function competitors(scan) {
  const done = scan.points.filter((p) => p.status === "done");
  const agg = new Map();
  for (const pt of done) pt.results.forEach((key, idx) => {
    const a = agg.get(key) || { key, sum: 0, n: 0, top3: 0 };
    a.sum += idx + 1; a.n++; if (idx < 3) a.top3++;
    agg.set(key, a);
  });
  const miss = DEPTH + 1;
  return [...agg.values()]
    .map((a) => ({ ...a, place: scan.places[a.key] || {}, avg: a.sum / a.n, atrp: (a.sum + (done.length - a.n) * miss) / Math.max(1, done.length), me: a.key === scan.targetKey }))
    .sort((x, y) => x.atrp - y.atrp);
}
function ringCoverage(scan, size, key = scan.targetKey) {
  const half = (size - 1) / 2;
  const rings = [];
  for (let k = 0; k <= half; k++) {
    const pts = scan.points.filter((p) => p.ring === k && p.status === "done");
    if (!pts.length) continue;
    const top3 = pts.filter((p) => { const r = rankOf(p, key); return r != null && r <= 3; }).length;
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
const COLORS = { r1: "#0e8a5f", r2: "#d9a21b", r3: "#e2701e", r4: "#c93a32", r0: "#9aa5ab", up: "#0e8a5f", down: "#c93a32", flat: "#9aa5ab" };

/** The most recent earlier scan of the same business, keyword and grid. */
function previousScan(group, scan) {
  let best = null;
  for (const g of allGroups()) {
    if (g.id === group.id || g.createdAt >= group.createdAt) continue;
    const sameBiz = (g.business.placeId && g.business.placeId === group.business.placeId) || g.business.key === group.business.key;
    if (!sameBiz || g.grid.size !== group.grid.size || g.grid.spacing !== group.grid.spacing || g.grid.unit !== group.grid.unit) continue;
    const s = g.scans.find((x) => norm(x.keyword) === norm(scan.keyword));
    if (!s || !s.points.some((p) => p.status === "done")) continue;
    if (!best || g.createdAt > best.group.createdAt) best = { group: g, scan: s };
  }
  return best;
}

function insightsFor(group, scan) {
  const out = [];
  const s = stats(scan);
  if (!s.done) return out;
  const comps = competitors(scan);
  const me = scan.places[scan.targetKey] || group.business;
  const top = comps.filter((c) => !c.me).slice(0, 3).map((c) => c.place);
  if (!s.found) out.push(`The business isn't in the top ${DEPTH} anywhere on this grid. Check it's the right listing, and that the keyword matches its main category.`);
  if (top.length) {
    const avgReviews = top.reduce((a, p) => a + (p.reviews || 0), 0) / top.length;
    const avgRating = top.reduce((a, p) => a + (p.rating || 0), 0) / top.length;
    if ((me.reviews || 0) < avgReviews * 0.8) out.push(`The top 3 average <b>${fmt(avgReviews, 0)} reviews</b>; this business has <b>${fmt(me.reviews || 0, 0)}</b>. Closing that gap is the clearest win.`);
    if (me.rating != null && me.rating < avgRating - 0.15) out.push(`Rating is <b>${fmt(me.rating)}</b> against <b>${fmt(avgRating)}</b> for the top 3. Reply to every review and ask happy customers for one.`);
    const cats = {};
    for (const p of top) if (p.category) cats[p.category] = (cats[p.category] || 0) + 1;
    const best = Object.entries(cats).sort((a, b) => b[1] - a[1])[0];
    if (best && me.category && norm(best[0]) !== norm(me.category)) out.push(`Leaders use the category <b>${esc(best[0])}</b>; this listing uses <b>${esc(me.category)}</b>. Test it as the primary or an extra category.`);
    if (me.claimed === false) out.push(`The listing doesn't look claimed. Claim and verify it in Google Business Profile.`);
    if (!me.website && top.some((p) => p.website)) out.push(`Competitors link a website and this listing doesn't. Add one to the profile.`);
  }
  const rings = ringCoverage(scan, group.grid.size);
  if (rings.length > 2) {
    const inner = rings[0].pct, outer = rings[rings.length - 1].pct;
    if (inner >= 50 && outer < 20) {
      const edge = rings.find((r) => r.pct < 34);
      if (edge) out.push(`Strong close by, weak further out: top-3 coverage drops below a third about <b>${fmt(edge.ring * group.grid.spacing, 1)} ${group.grid.unit}</b> away. Service-area pages, local links and posts about those areas help.`);
    }
    if (inner < 34) out.push(`Even next to the business it isn't top 3 everywhere. Start with profile basics: categories, services, photos, posts and reviews.`);
  }
  if (s.solv != null && s.solv >= 70) out.push(`Top 3 at ${fmt(s.solv, 0)}% of points. To grow further, scan a wider grid or another keyword.`);
  return out;
}

/* ───────────────────────── running scans ───────────────────────── */

const scanCost = (group) => group.scans.reduce((a, s) => a + (s.cost || 0), 0);

function onScanChange(group) {
  saveGroup(group);
  if (route.view === "scan" && route.id === group.id) renderScan(group, { keepView: true });
}
const throttled = new Map();
function changed(group) {
  if (throttled.has(group.id)) return;
  throttled.set(group.id, setTimeout(() => { throttled.delete(group.id); onScanChange(group); }, 350));
}

async function runGroup(group) {
  if (running.has(group.id)) return;
  running.add(group.id);
  live.set(group.id, group);
  group.status = "running";
  delete group.error;
  saveGroup(group);
  try {
    if (group.demo) await runDemo(group);
    else if (group.grid.mode === "standard") await runStandard(group);
    else await runLive(group);
    group.status = group.scans.some((s) => s.points.some((p) => p.status !== "done")) ? "partial" : "done";
    if (group.status === "done") toast(`Scan finished: ${group.business.name}`);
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
    const world = demoWorld(group, scan.keyword, group.id);
    for (const pt of scan.points) {
      if (pt.status === "done") continue;
      await sleep(18);
      ingest(group, scan, pt, demoRankPoint(world, pt, group.id + scan.keyword + pt.i));
      changed(group);
    }
  }
}
async function runLive(group) {
  const jobs = [];
  for (const scan of group.scans) for (const pt of scan.points) if (pt.status !== "done") jobs.push({ scan, pt });
  let fatal = null;
  const attempt = async ({ scan, pt }) => {
    if (fatal) return;
    try {
      const json = await dfs("/serp/google/maps/live/advanced", [serpTask(scan.keyword, pt, group.grid)]);
      const t = json.tasks?.[0];
      if (typeof t?.cost === "number") scan.cost = (scan.cost || 0) + t.cost;
      if (t?.status_code === 40102) ingest(group, scan, pt, []);
      else if (t?.status_code !== 20000) throw new Error(t?.status_message || "This point failed.");
      else ingest(group, scan, pt, itemsToPlaces(t.result?.[0]?.items));
    } catch (e) {
      pt.status = "error"; pt.error = e.message;
      if (/login|balance|Connect DataForSEO/i.test(e.message)) fatal = e;
    }
    changed(group);
  };
  const pool = async (list, n) => { let next = 0; await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (next < list.length) await attempt(list[next++]); })); };
  await pool(jobs, LIVE_CONCURRENCY);
  if (fatal) throw fatal;
  const retry = jobs.filter((j) => j.pt.status === "error");
  if (retry.length) await pool(retry, 3);
  if (fatal) throw fatal;
}
async function runStandard(group) {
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
      else { pt.status = "error"; pt.error = t?.status_message || "Couldn't queue this point."; }
    });
    saveGroup(group);
    changed(group);
  }
  for (let round = 0; round < 400; round++) {
    const waiting = [];
    for (const scan of group.scans) for (const pt of scan.points) if (pt.status === "queued" && pt.task) waiting.push({ scan, pt });
    if (!waiting.length) return;
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(6, waiting.length) }, async () => {
      while (next < waiting.length) {
        const { scan, pt } = waiting[next++];
        try {
          const json = await dfs("/serp/google/maps/task_get/advanced/" + encodeURIComponent(pt.task));
          const t = json.tasks?.[0];
          if (t?.status_code === 40601 || t?.status_code === 40602) continue;
          if (t?.status_code === 40102) ingest(group, scan, pt, []);
          else if (t?.status_code !== 20000) { pt.status = "error"; pt.error = t?.status_message || "This point failed."; }
          else ingest(group, scan, pt, itemsToPlaces(t.result?.[0]?.items));
          changed(group);
        } catch (e) { if (/login|balance/i.test(e.message)) throw e; }
      }
    }));
    saveGroup(group);
    if (waiting.some((w) => w.pt.status === "queued")) await sleep(POLL_MS);
  }
}
function newGroup(d) {
  const pts = gridPoints(d.business, d.size, d.spacing, d.unit);
  return {
    id: uid(),
    createdAt: new Date().toISOString(),
    demo: isDemo(),
    business: d.business,
    grid: { size: d.size, spacing: d.spacing, unit: d.unit, zoom: d.zoom, device: d.device, lang: d.lang, mode: d.mode },
    status: "running",
    scans: d.keywords.map((kw) => ({
      id: uid(), keyword: kw, cost: 0,
      targetKey: d.business.key && !String(d.business.key).startsWith("manual:") ? d.business.key : null,
      places: {},
      points: pts.map((p) => ({ ...p, status: "pending" })),
    })),
  };
}

/* ───────────────────────── map ───────────────────────── */

let map, gridLayer, bizLayer;
function initMap() {
  map = L.map("map", { zoomControl: true, attributionControl: true, zoomSnap: 0.25 }).setView([30.1575, 71.5249], 12);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  gridLayer = L.layerGroup().addTo(map);
  bizLayer = L.layerGroup().addTo(map);
}
const pinIcon = (cls, text, size = 30) => L.divIcon({ className: "", html: `<div class="pin ${cls}">${text}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
const bizIcon = () => L.divIcon({ className: "", html: '<div class="bizpin"></div>', iconSize: [16, 16], iconAnchor: [8, 8] });
function showBiz(b) {
  bizLayer.clearLayers();
  if (b && b.lat != null) L.marker([b.lat, b.lng], { icon: bizIcon(), zIndexOffset: -1000, interactive: false }).addTo(bizLayer);
}
function fitPoints(pts) {
  if (!pts.length) return;
  const wide = window.innerWidth > 900;
  const sheetW = $("#sheet").offsetWidth || 400;
  map.fitBounds(L.latLngBounds(pts.map((p) => [p.lat, p.lng])), {
    paddingTopLeft: wide ? [sheetW + 50, 70] : [30, 60],
    paddingBottomRight: wide ? [50, 70] : [30, 80],
    maxZoom: 16,
  });
}

/* ───────────────────────── router ───────────────────────── */

const route = { view: "new", id: null };
function go() {
  const [view, id] = location.hash.replace(/^#\/?/, "").split("/");
  route.view = view || "new";
  route.id = id || null;
  $$(".rail a[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === route.view || (route.view === "scan" && a.dataset.nav === "scans")));
  closeDrawer();
  stopMapPick();
  const isPage = route.view === "scans" || route.view === "settings";
  $("#page").classList.toggle("hidden", !isPage);
  $("#sheet").classList.toggle("hidden", isPage);
  if (route.view === "settings") return renderSettings();
  if (route.view === "scans") return renderScans();
  $("#maptools").innerHTML = "";
  $("#legend").innerHTML = "";
  setTimeout(() => map.invalidateSize(), 0);
  if (route.view === "scan") {
    const g = loadGroup(route.id);
    if (g) return renderScan(g);
    location.hash = "#/scans";
    return;
  }
  renderNew();
}

/* ───────────────────────── page: settings ───────────────────────── */

function renderSettings() {
  const c = getCreds();
  $("#page").innerHTML = `<div class="page-inner">
    <div class="page-head"><div><h1>Settings</h1><p class="lede">Connect your data, add your branding, and keep a backup of your scans.</p></div></div>
    <div class="cards">
      <div class="card">
        <h2>DataForSEO connection</h2>
        <p>Rankings come from DataForSEO. You pay them per scan; this app costs nothing.</p>
        <ol class="howto">
          <li>Sign in at <a href="https://app.dataforseo.com/api-access" target="_blank" rel="noopener">app.dataforseo.com/api-access</a>.</li>
          <li>Copy the <b>API login</b> and the <b>API password</b>. If the password is hidden, use "Send by e-mail".</li>
          <li>Paste both below and test the connection.</li>
        </ol>
        <label for="sLogin">API login</label>
        <input type="text" id="sLogin" autocomplete="off" spellcheck="false" value="${esc(c?.login || "")}" placeholder="name@example.com">
        <label for="sPass">API password <span class="hint">(not your dashboard password)</span></label>
        <input type="password" id="sPass" autocomplete="new-password" value="${esc(c?.password || "")}" placeholder="Generated by DataForSEO">
        <label class="check"><input type="checkbox" id="sRemember" ${!c || credsRemembered() ? "checked" : ""}><span>Remember on this device<small>Off: you'll paste it again after closing the browser.</small></span></label>
        <div class="btns"><button class="btn primary" id="sTest">Save and test</button><button class="btn ghost danger" id="sClear">Remove</button></div>
        <div id="sMsg"></div>
        <label class="check" style="margin-top:18px"><input type="checkbox" id="sDemo" ${settings.forceDemo ? "checked" : ""}><span>Use demo data<small>Made-up results, nothing is charged. Good for trying the app.</small></span></label>
        <p class="note">Your login is stored only in this browser and sent only to api.dataforseo.com.</p>
      </div>
      <div class="card">
        <h2>Branding</h2>
        <p>Your name, colour and logo appear in the app and on client reports.</p>
        <label for="sAgency">Agency name</label>
        <input type="text" id="sAgency" value="${esc(settings.agencyName)}" placeholder="GeoGrid">
        <label for="sAccentHex">Brand colour</label>
        <div class="swatch-row"><input type="color" id="sAccent" value="${esc(settings.accent)}" aria-label="Pick brand colour"><input type="text" id="sAccentHex" value="${esc(settings.accent)}" maxlength="7"></div>
        <label for="sLogo">Logo URL <span class="hint">(PNG or SVG link, optional)</span></label>
        <input type="url" id="sLogo" value="${esc(settings.logoUrl)}" placeholder="https://example.com/logo.png">
        <div class="brand-preview" id="sPreview"></div>
        <div class="btns" style="margin-top:14px"><button class="btn primary" id="sBrand">Save branding</button></div>
      </div>
      <div class="card span">
        <h2>Your scans</h2>
        <p>Scans are saved in this browser (${allGroups().length} now). Export a backup to keep them safe or move them to another computer.</p>
        <div class="btns" style="margin-top:12px">
          <button class="btn" id="sExport">Export backup</button>
          <label class="btn" style="margin:0">Import backup<input type="file" id="sImport" accept="application/json" hidden></label>
          <button class="btn ghost danger" id="sWipe">Delete all scans</button>
        </div>
      </div>
    </div></div>`;

  const msg = (cls, html) => ($("#sMsg").innerHTML = html ? `<div class="note ${cls}">${html}</div>` : "");
  $("#sTest").onclick = async () => {
    const l = $("#sLogin").value.trim(), p = $("#sPass").value.trim();
    if (!l || !p) return msg("err", "Paste both the API login and the API password.");
    saveCreds(l, p, $("#sRemember").checked);
    applyBranding();
    msg("", "Checking the connection…");
    try {
      const r = await testConnection();
      msg("ok", `Connected as <b>${esc(r.login)}</b>. Balance: <b>${r.balance != null ? "$" + (+r.balance).toFixed(2) : "–"}</b>.`);
    } catch (e) { msg("err", esc(e.message)); }
  };
  $("#sClear").onclick = () => { saveCreds(); $("#sLogin").value = ""; $("#sPass").value = ""; applyBranding(); msg("", "Removed from this browser."); };
  $("#sDemo").onchange = (e) => { settings.forceDemo = e.target.checked; store.set("gg.settings", settings); applyBranding(); };

  const preview = () => {
    const name = $("#sAgency").value.trim() || "GeoGrid";
    const logo = $("#sLogo").value.trim();
    const col = $("#sAccentHex").value.trim();
    $("#sPreview").innerHTML = `${logo ? `<img src="${esc(logo)}" alt="">` : `<span class="ph" style="background:${esc(col)}"></span>`}<div><b>${esc(name)}</b><div class="hint">Local rank report</div></div>`;
  };
  $("#sAccent").oninput = (e) => { $("#sAccentHex").value = e.target.value; preview(); };
  $("#sAccentHex").oninput = (e) => { if (/^#[0-9a-f]{6}$/i.test(e.target.value)) $("#sAccent").value = e.target.value; preview(); };
  $$("#sAgency,#sLogo").forEach((el) => (el.oninput = preview));
  preview();
  $("#sBrand").onclick = () => {
    settings.agencyName = $("#sAgency").value.trim();
    const a = $("#sAccentHex").value.trim();
    settings.accent = /^#[0-9a-f]{6}$/i.test(a) ? a : DEFAULT_SETTINGS.accent;
    settings.logoUrl = $("#sLogo").value.trim();
    store.set("gg.settings", settings);
    applyBranding();
    toast("Branding saved");
  };
  $("#sExport").onclick = () => {
    const data = { app: "geogrid", version: 2, exportedAt: new Date().toISOString(), settings, groups: allGroups() };
    download(new Blob([JSON.stringify(data)], { type: "application/json" }), `geogrid-backup-${new Date().toISOString().slice(0, 10)}.json`);
    toast("Backup exported");
  };
  $("#sImport").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      let n = 0;
      for (const g of data.groups || []) if (g?.id && g.scans) { if (g.status === "running") g.status = "partial"; saveGroup(g); n++; }
      toast(`Imported ${n} scan${n === 1 ? "" : "s"}`);
      renderSettings();
    } catch { toast("That file isn't a GeoGrid backup."); }
  };
  armDelete($("#sWipe"), "Click again to delete all", () => {
    for (const id of listGroups()) if (!running.has(id)) deleteGroup(id);
    toast("All scans deleted");
    renderSettings();
  });
}

/** Two-step delete: the first click arms the button, the second confirms. */
function armDelete(btn, armedText, action) {
  const original = btn.innerHTML;
  btn.onclick = () => {
    if (btn.classList.contains("armed")) return action();
    btn.classList.add("armed");
    btn.textContent = armedText;
    setTimeout(() => { if (btn.isConnected) { btn.classList.remove("armed"); btn.innerHTML = original; } }, 3500);
  };
}

/* ───────────────────────── page: scans ───────────────────────── */

let scansQuery = "";
function renderScans() {
  const groups = allGroups();
  $("#page").innerHTML = `<div class="page-inner">
    <div class="page-head">
      <div><h1>Scans</h1><p class="lede">${groups.length ? `${groups.length} scan${groups.length === 1 ? "" : "s"} saved in this browser.` : "Your scans will be listed here."}</p></div>
      <div class="right">${groups.length ? `<input type="search" id="q" placeholder="Search business or keyword" value="${esc(scansQuery)}" aria-label="Search scans">` : ""}<a class="btn primary" href="#/new">${ICON.plus}New scan</a></div>
    </div>
    <div id="listBox"></div></div>`;
  const draw = () => {
    const q = norm(scansQuery);
    const rows = groups.filter((g) => !q || norm(g.business.name + " " + g.scans.map((s) => s.keyword).join(" ")).includes(q));
    if (!groups.length) {
      const pattern = [0, 1, 3, 1, 2, 1, 0, 0, 1, 3, 1, 0, 0, 0, 1, 3, 1, 0, 1, 2, 2, 3, 1, 3, 2];
      $("#listBox").innerHTML = `<div class="list empty"><div class="art">${pattern.map((k) => `<i style="background:${[COLORS.r1, COLORS.r2, COLORS.r4, "#dde4e1"][k]}"></i>`).join("")}</div>
        <h2>No scans yet</h2><p>Run a grid scan to see where a business ranks across its area.</p><a class="btn primary" href="#/new">${ICON.plus}New scan</a></div>`;
      return;
    }
    $("#listBox").innerHTML = `<div class="list"><table>
      <thead><tr><th style="width:80px"><span class="hidden">Map</span></th><th>Business</th><th class="hide-sm">Keyword</th><th class="hide-sm">Grid</th><th class="num">Avg rank</th><th class="num">Top 3</th><th class="num hide-sm">Date</th></tr></thead>
      <tbody>${rows.map((g) => {
        const st = stats(g.scans[0]);
        const status = running.has(g.id) ? "Running" : g.status === "partial" ? "Incomplete" : "";
        return `<tr class="click" data-id="${g.id}" tabindex="0">
          <td><canvas class="thumb" width="104" height="104" data-thumb="${g.id}"></canvas></td>
          <td class="biz-cell"><b>${esc(g.business.name)}</b><span class="sub">${esc(g.business.address || "")}</span>${g.demo ? '<span class="tag warn">Demo</span> ' : ""}${status ? `<span class="tag">${status}</span>` : ""}</td>
          <td class="hide-sm">${g.scans.map((x) => esc(x.keyword)).join("<br>")}</td>
          <td class="hide-sm">${g.grid.size}×${g.grid.size}<span class="sub">${fmt(g.grid.spacing, 2)} ${g.grid.unit} apart</span></td>
          <td class="num"><b>${fmt(st.atrp)}</b></td>
          <td class="num">${fmt(st.solv, 0)}%</td>
          <td class="num hide-sm">${dateStr(g.createdAt)}<span class="sub">${timeStr(g.createdAt)}</span></td>
        </tr>`;
      }).join("")}</tbody></table>
      ${rows.length ? "" : `<div class="empty"><p>No scans match "${esc(scansQuery)}".</p></div>`}</div>`;
    $$("tr.click").forEach((tr) => {
      tr.onclick = () => (location.hash = "#/scan/" + tr.dataset.id);
      tr.onkeydown = (e) => { if (e.key === "Enter") tr.click(); };
    });
    $$("canvas[data-thumb]").forEach((cv) => drawThumb(cv, groups.find((g) => g.id === cv.dataset.thumb)));
  };
  draw();
  $("#q")?.addEventListener("input", (e) => { scansQuery = e.target.value; draw(); });
}
function drawThumb(cv, g) {
  const scan = g.scans[0], n = g.grid.size, c = cv.getContext("2d");
  const W = cv.width, gap = n > 9 ? 2 : 4, cell = (W - gap * (n + 1)) / n;
  c.fillStyle = "#eef2f0"; c.fillRect(0, 0, W, W);
  for (const pt of scan.points) {
    const r = rankOf(pt, scan.targetKey);
    c.fillStyle = pt.status === "done" ? COLORS[rankClass(r)] : "#dde4e1";
    const x = gap + pt.col * (cell + gap), y = gap + pt.row * (cell + gap);
    roundRect(c, x, y, cell, cell, Math.min(4, cell / 3)); c.fill();
  }
}

/* ───────────────────────── sheet: new scan ───────────────────────── */

let draft = { business: null, keywords: [], size: 7, spacing: 1, unit: "km", zoom: 14, device: "desktop", lang: "en", mode: "live", country: 2586, findBy: "address", ...store.get("gg.draft", {}) };
if (!GRID_SIZES.includes(draft.size)) draft.size = 7;
let picks = [];

function previewGrid() {
  gridLayer.clearLayers();
  if (!draft.business) return;
  const pts = gridPoints(draft.business, draft.size, draft.spacing, draft.unit);
  for (const p of pts) L.marker([p.lat, p.lng], { icon: pinIcon("preview", "", 10), interactive: false }).addTo(gridLayer);
  showBiz(draft.business);
  fitPoints(pts);
}

function bizCard(b) {
  const maps = b.cid ? `https://www.google.com/maps?cid=${encodeURIComponent(b.cid)}` : b.placeId ? `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(b.placeId)}` : null;
  const facts = [
    b.category && esc(b.category),
    b.rating != null && `${fmt(b.rating)} ★ (${fmt(b.reviews || 0, 0)} reviews)`,
    b.phone && esc(b.phone),
    b.website && esc(String(b.website).replace(/^https?:\/\//, "").replace(/\/$/, "")),
    b.claimed === false && "Not claimed",
  ].filter(Boolean);
  return `<div class="chosen"><span class="pinmark">${ICON.pin}</span><div class="chosen-body"><b>${esc(b.name)}</b>
    <span>${esc(b.address || `${b.lat}, ${b.lng}`)}</span>
    ${facts.length ? `<span>${facts.join("<br>")}</span>` : ""}
    ${b.cid || b.placeId ? `<span class="ids">${b.cid ? `CID ${esc(b.cid)}` : ""}${b.cid && b.placeId ? "<br>" : ""}${b.placeId ? `Place ID ${esc(b.placeId)}` : ""}</span>` : ""}
    ${b.demo ? `<span class="tag warn" style="margin-top:6px;display:inline-block">Demo business, not real</span>` : ""}
    ${maps ? `<a href="${maps}" target="_blank" rel="noopener" class="small-link">Open on Google Maps</a>` : ""}</div><button class="btn sm" id="bizChange">Change</button></div>`;
}

/** Reads the text the Google Maps app shares: name, address and a short link on separate lines. */
function parseShared(raw) {
  const lines = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const url = lines.find((l) => /^https?:\/\//i.test(l)) || "";
  const text = lines.filter((l) => !/^https?:\/\//i.test(l) && !/^\+?[\d\s-]{7,}$/.test(l));
  return { url, name: text[0] || "", address: text.slice(1).find((l) => /,|\d/.test(l)) || text[1] || "" };
}

let mapClick = null; // the map's click handler while "Pin on map" is open
function stopMapPick() { if (mapClick) { map.off("click", mapClick); mapClick = null; $("#map").style.cursor = ""; } }

function renderNew() {
  stopMapPick();
  const b = draft.business;
  const demo = isDemo();
  const how = ["address", "id", "pin"].includes(draft.findBy) ? draft.findBy : "address";
  const countryOpts = COUNTRIES.map((c) => `<option value="${c.code}" ${+draft.country === c.code ? "selected" : ""}>${c.name}</option>`).join("");
  const pin = draft.pin;
  $("#sheet").innerHTML = `
    <div class="sheet-head">
      <h1>New grid scan</h1>
      <p class="lede">See where a business ranks on Google Maps from every point around it.</p>
      ${demo ? `<div class="note warn"><b>Demo mode.</b> Searches return made-up businesses. <a href="#/settings">Connect DataForSEO</a> in this browser to find real listings.</div>` : ""}
    </div>
    <div class="sheet-body">
      <div class="step ${b ? "done" : ""}">
        <p class="step-title"><span class="n">1</span>Business</p>
        ${b ? bizCard(b) : `
          <div class="seg seg3" id="findBy" role="tablist" aria-label="Find the business by">
            <button data-v="address" class="${how === "address" ? "on" : ""}">Address</button>
            <button data-v="id" class="${how === "id" ? "on" : ""}">Link or ID</button>
            <button data-v="pin" class="${how === "pin" ? "on" : ""}">Pin on map</button>
          </div>
          ${how === "address" ? `
            <label for="bizName">Business name <span class="hint">as it appears on Google Maps</span></label>
            <input type="text" id="bizName" placeholder="Smile Dental Clinic" value="${esc(draft.findName || "")}">
            <label for="bizAddr">Address</label>
            <input type="text" id="bizAddr" placeholder="12 Bosan Road, Gulgasht Colony, Multan" value="${esc(draft.findAddr || draft.city || "")}">
            <p class="hint" style="margin:6px 0 0">The full street address works best. The closest matches with the same name come first.</p>
          ` : how === "id" ? `
            <label for="bizId">Paste a link, ID, coordinates or shared text</label>
            <textarea id="bizId" rows="4" style="min-height:104px" spellcheck="false" placeholder="https://www.google.com/maps/place/…&#10;or 1234567890123456789 (CID)&#10;or ChIJ… (Place ID)&#10;or 30.2001, 71.4702">${esc(draft.findId || "")}</textarea>
            <label for="bizIdName">Business name <span class="hint">(needed only with coordinates)</span></label>
            <input type="text" id="bizIdName" placeholder="Smile Dental Clinic" value="${esc(draft.findIdName || "")}">
            <details class="help"><summary>What can I paste?</summary>
              <ul>
                <li><b>Google Maps link</b> from a computer browser's address bar. It carries the business ID and its coordinates.</li>
                <li><b>Shared text from the Google Maps app</b>: tap Share, Copy, and paste it all here. The name and address in it are used to find the listing.</li>
                <li><b>CID</b>: the long number in google.com/maps?cid=…</li>
                <li><b>Place ID</b>: starts with "ChIJ".</li>
                <li><b>Coordinates</b> like 30.2001, 71.4702, with the business name above.</li>
              </ul>
            </details>
          ` : `
            <div class="pinbox ${pin ? "set" : ""}">${pin ? `<b>Pin placed</b><span>${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}</span><span class="hint">Click the map again to move it.</span>` : `<b>Click the business on the map</b><span class="hint">Zoom in on the map and click where the business is.</span>`}</div>
            <label for="pinSearch">Go to area <span class="hint">(optional)</span></label>
            <div class="row"><input type="text" id="pinSearch" placeholder="Gulgasht Colony, Multan" value="${esc(draft.pinArea || "")}"><button class="btn" id="pinGo" style="flex:none">Go</button></div>
            <label for="pinName">Business name</label>
            <input type="text" id="pinName" placeholder="Smile Dental Clinic" value="${esc(draft.pinName || "")}">
          `}
          ${how !== "pin" ? `<label for="bizCountry">Country</label><select id="bizCountry">${countryOpts}</select>` : ""}
          <button class="btn primary block" id="bizSearch" style="margin-top:14px">${how === "id" ? "Look up business" : how === "pin" ? "Find businesses at the pin" : "Find business"}</button>
          <div id="bizMsg"></div>
          <div class="picks" id="picks"></div>`}
      </div>
      <div class="step ${draft.keywords.length ? "done" : ""}" id="stepKw">
        <p class="step-title"><span class="n">2</span>Keywords</p>
        <label for="kw">One per line <span class="hint">(up to 5, each gets its own grid)</span></label>
        <textarea id="kw" placeholder="dentist near me&#10;dental clinic">${esc(draft.keywords.join("\n"))}</textarea>
      </div>
      <div class="step done">
        <p class="step-title"><span class="n">3</span>Grid</p>
        <span class="label">Size</span>
        <div class="sizes" id="sizes">${GRID_SIZES.map((n) => `<button data-n="${n}" class="${n === draft.size ? "on" : ""}" title="${n * n} points">${n}×${n}</button>`).join("")}</div>
        <div class="row">
          <div><label for="gSpacing">Distance between points</label><input type="number" id="gSpacing" min="0.1" max="20" step="0.1" value="${draft.spacing}"></div>
          <div><span class="label">Unit</span><div class="seg" id="gUnit"><button data-v="km" class="${draft.unit === "km" ? "on" : ""}">km</button><button data-v="mi" class="${draft.unit === "mi" ? "on" : ""}">miles</button></div></div>
        </div>
        <p class="hint" id="gDesc" style="margin:8px 0 0"></p>
      </div>
      <div class="step done">
        <p class="step-title"><span class="n">4</span>Options</p>
        <span class="label">Speed</span>
        <div class="seg" id="gMode"><button data-v="live" class="${draft.mode === "live" ? "on" : ""}">Fast (~1 min)</button><button data-v="standard" class="${draft.mode === "standard" ? "on" : ""}">Cheaper (~10 min)</button></div>
        <span class="label">Search as</span>
        <div class="seg" id="gDevice"><button data-v="desktop" class="${draft.device === "desktop" ? "on" : ""}">Desktop</button><button data-v="mobile" class="${draft.device === "mobile" ? "on" : ""}">Mobile</button></div>
        <div class="row">
          <div><label for="gZoom">Map zoom</label><select id="gZoom">${[11, 12, 13, 14, 15, 16, 17].map((z) => `<option value="${z}" ${z === draft.zoom ? "selected" : ""}>${z}${z === 14 ? " (recommended)" : ""}</option>`).join("")}</select></div>
          <div><label for="gLang">Language code</label><input type="text" id="gLang" value="${esc(draft.lang)}" maxlength="5"></div>
        </div>
        <p class="hint" style="margin:10px 0 14px">The cheaper speed queues searches at DataForSEO. Keep the app open while it runs; it picks up again if you come back.</p>
      </div>
    </div>
    <div class="sheet-foot">
      <div class="costline"><span id="costLabel"></span><b id="cost"></b></div>
      <button class="btn primary lg block" id="run">${ICON.play}Run scan</button>
      <div id="runMsg"></div>
    </div>`;

  const segVal = (id) => $(`#${id} button.on`)?.dataset.v;
  ["gUnit", "gMode", "gDevice"].forEach((id) => $$(`#${id} button`).forEach((btn) => (btn.onclick = () => { $$(`#${id} button`).forEach((x) => x.classList.toggle("on", x === btn)); refresh(); })));
  $$("#sizes button").forEach((btn) => (btn.onclick = () => { $$("#sizes button").forEach((x) => x.classList.toggle("on", x === btn)); refresh(); }));

  const kwList = () => $("#kw").value.split(/\n|,/).map((s) => s.trim()).filter(Boolean).slice(0, 5);
  function refresh() {
    draft.size = +$("#sizes button.on").dataset.n;
    draft.spacing = Math.max(0.1, Math.min(20, +$("#gSpacing").value || 1));
    draft.unit = segVal("gUnit");
    draft.mode = segVal("gMode");
    draft.device = segVal("gDevice");
    draft.zoom = +$("#gZoom").value;
    draft.lang = $("#gLang").value.trim() || "en";
    draft.keywords = kwList();
    $("#stepKw").classList.toggle("done", draft.keywords.length > 0);
    store.set("gg.draft", draft);
    const span = draft.spacing * (draft.size - 1);
    $("#gDesc").textContent = `${draft.size * draft.size} points covering ${fmt(span, 1)} × ${fmt(span, 1)} ${draft.unit === "mi" ? "miles" : "km"}.`;
    const n = draft.size * draft.size * Math.max(1, draft.keywords.length);
    $("#costLabel").textContent = `This scan: ${n} searches${draft.keywords.length > 1 ? `, ${draft.keywords.length} keywords` : ""}`;
    $("#cost").textContent = isDemo() ? "Free (demo)" : `about ${money(n * PRICE[draft.mode])}`;
    previewGrid();
  }
  $$("#gSpacing,#gZoom,#gLang,#kw").forEach((el) => el.addEventListener("input", refresh));
  refresh();
  wireRun();
  if (b) {
    $("#bizChange").onclick = () => { draft.business = null; picks = []; renderNew(); };
    return;
  }
  gridLayer.clearLayers(); bizLayer.clearLayers();

  $$("#findBy button").forEach((btn) => (btn.onclick = () => { draft.findBy = btn.dataset.v; picks = []; store.set("gg.draft", draft); renderNew(); }));
  const choose = (k) => { const { dist, match, score, ...biz } = picks[k]; draft.business = biz; picks = []; renderNew(); };
  const showPicks = () => {
    $("#picks").innerHTML = picks.map((r, k) => `<button class="pick" data-k="${k}"><b>${esc(r.name)}${r.demo ? ' <span class="tag warn">Demo</span>' : ""}</b><span class="addr">${esc(r.address || "")}${r.category ? ` · ${esc(r.category)}` : ""}</span>${r.dist != null ? `<span class="addr">${r.dist < 1 ? Math.round(r.dist * 1000) + " m" : fmt(r.dist, 1) + " km"} away${r.match >= 0.99 ? ", same name" : ""}</span>` : ""}${r.rating != null ? `<span class="stars">${fmt(r.rating)} ★<br>${fmt(r.reviews || 0, 0)}</span>` : ""}</button>`).join("");
    $$("#picks .pick").forEach((el) => {
      el.onclick = () => choose(+el.dataset.k);
      el.onmouseenter = () => { const r = picks[+el.dataset.k]; map.panTo([r.lat, r.lng]); };
    });
    bizLayer.clearLayers();
    if (how === "pin" && draft.pin) L.marker([draft.pin.lat, draft.pin.lng], { icon: L.divIcon({ className: "", html: '<div class="droppin"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }), interactive: false }).addTo(bizLayer);
    for (const r of picks) L.marker([r.lat, r.lng], { icon: bizIcon() }).bindTooltip(esc(r.name)).addTo(bizLayer);
    if (picks.length) fitPoints(how === "pin" && draft.pin ? [...picks, draft.pin] : picks);
  };
  showPicks();
  const msg = (cls, t) => ($("#bizMsg").innerHTML = t ? `<div class="note ${cls}">${t}</div>` : "");

  // Pin on map: clicking the map places the pin.
  if (how === "pin") {
    $("#map").style.cursor = "crosshair";
    mapClick = (e) => {
      draft.pin = { lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6) };
      draft.pinName = $("#pinName").value.trim();
      store.set("gg.draft", draft);
      picks = [];
      const z = map.getZoom();
      renderNew();
      map.setView([draft.pin.lat, draft.pin.lng], Math.max(z, 15));
      showPinOnly();
    };
    map.on("click", mapClick);
    const showPinOnly = () => {
      bizLayer.clearLayers();
      if (draft.pin) L.marker([draft.pin.lat, draft.pin.lng], { icon: L.divIcon({ className: "", html: '<div class="droppin"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }), interactive: false }).addTo(bizLayer);
    };
    showPinOnly();
    if (draft.pin && !picks.length) map.setView([draft.pin.lat, draft.pin.lng], Math.max(map.getZoom(), 15));
    $("#pinGo").onclick = async () => {
      const q = $("#pinSearch").value.trim();
      draft.pinArea = q; store.set("gg.draft", draft);
      if (!q) return msg("err", "Type an area or city to move the map there.");
      try { const at = await geocode(q, draft.country); map.setView([at.lat, at.lng], 16); msg("", "Now click the business on the map."); }
      catch (e) { msg("err", esc(e.message)); }
    };
    $("#pinSearch").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#pinGo").click(); });
  }

  const find = async () => {
    if ($("#bizCountry")) draft.country = +$("#bizCountry").value;
    const country = draft.country;
    const btn = $("#bizSearch");
    const label = btn.textContent;
    const busy = (on) => { btn.disabled = on; btn.textContent = on ? "Searching…" : label; };
    const fakeOr = async (name, at, real) => (isDemo() ? demoBusinesses(name || "Demo business", at).map((x) => ({ ...x, demo: true, dist: distanceKm(at, x), match: nameScore(x.name, name) })) : real());
    try {
      if (how === "pin") {
        const name = $("#pinName").value.trim();
        draft.pinName = name; store.set("gg.draft", draft);
        if (!draft.pin) return msg("err", "Click the business on the map first.");
        if (!name) return msg("err", "Type the business name, so the search knows what to look for at the pin.");
        busy(true); msg("", "");
        picks = await fakeOr(name, draft.pin, async () => {
          let r = await searchNear(name, draft.pin, draft.lang, 17);
          if (!r.length) r = await searchNear(name, draft.pin, draft.lang, 15);
          return r.sort((x, y) => (y.match >= 0.5) - (x.match >= 0.5) || x.dist - y.dist);
        });
        if (!picks.length) throw new Error("Nothing with that name near the pin. Check the name, or move the pin closer.");
        showPicks();
        msg("", "Nearest matches first. Pick the right listing.");
      } else if (how === "id") {
        const raw = $("#bizId").value.trim();
        const typedName = $("#bizIdName").value.trim();
        draft.findId = raw; draft.findIdName = typedName; store.set("gg.draft", draft);
        if (!raw) return msg("err", "Paste a Google Maps link, a CID, a Place ID, coordinates, or the text shared from the Maps app.");
        const shared = parseShared(raw);
        const p = parseLookup(shared.url || raw.split(/\r?\n/)[0]);
        const at = p.lat != null ? { lat: p.lat, lng: p.lng } : null;
        const name = p.name || typedName || (raw.includes("\n") ? shared.name : "");
        busy(true); msg("", "");
        if (p.cid || p.placeId) {
          picks = await fakeOr(name, at || (isDemo() ? await geocode(countryName(country) || "Pakistan", 0) : null), async () => {
            let r = await lookupById(p, at, country, draft.lang);
            if (!r.length && name && at) r = (await searchNear(name, at, draft.lang, 17)).slice(0, 3);
            return r;
          });
          if (!picks.length) throw new Error("Google didn't return a business for that ID. Check it, or paste the full Maps link instead.");
        } else if (at) {
          if (!name) { busy(false); $("#bizIdName").focus(); return msg("err", "Add the business name above, so the search knows what to look for at these coordinates."); }
          picks = await fakeOr(name, at, () => searchNear(name, at, draft.lang, 17));
          if (!picks.length) throw new Error("No business with that name at these coordinates.");
        } else if (p.short || raw.includes("\n")) {
          if (!shared.name || !shared.address) { busy(false); return msg("err", "Short links (maps.app.goo.gl) don't carry the business ID. In the Google Maps app tap Share, then Copy, and paste the whole text (name, address and link). Or open the link in a browser and paste the long link from the address bar."); }
          const spot = await geocode(shared.address, country);
          picks = await fakeOr(shared.name, spot, () => searchNear(shared.name, spot, draft.lang, spot.exact ? 16 : 14));
          if (!picks.length) throw new Error("No business with that name near the shared address. Try the Name and address tab.");
        } else {
          busy(false);
          return msg("err", "That doesn't look like a Maps link, a CID (a long number), a Place ID (starts with ChIJ) or coordinates.");
        }
        if (picks.length === 1) { busy(false); return choose(0); }
        showPicks();
        msg("", "Pick the right listing.");
      } else {
        const name = $("#bizName").value.trim(), addr = $("#bizAddr").value.trim();
        draft.findName = name; draft.findAddr = addr; store.set("gg.draft", draft);
        if (!name) return msg("err", "Type the business name as it appears on Google Maps.");
        const asLink = parseLookup(name);
        if (asLink.link || asLink.cid || asLink.placeId || asLink.lat != null) { draft.findBy = "id"; draft.findId = name; store.set("gg.draft", draft); renderNew(); return $("#bizSearch").click(); }
        if (!addr) return msg("err", "Add the address, or at least the area and city.");
        busy(true); msg("", "");
        const at = await geocode(addr, country);
        picks = await fakeOr(name, at, async () => {
          let r = await searchNear(name, at, draft.lang, at.exact ? 16 : 14);
          if (!r.length) r = await searchNear(name, at, draft.lang, 12);
          return r;
        });
        if (!picks.length) throw new Error("No business with that name near this address. Try the name exactly as Google shows it, or use the Link or ID tab.");
        showPicks();
        msg(at.exact && !at.outside ? "" : "warn", at.outside ? `That address isn't in ${esc(countryName(country))}, so the search used where it was found: ${esc(at.label.split(",").slice(-2).join(",").trim())}. Change Country if that's wrong.` : at.exact ? "Closest matches first. Pick the right listing." : "The exact street wasn't found on the map, so the search used the wider area. Check the distance under each result, or use Pin on map.");
      }
    } catch (e) { msg("err", esc(e.message)); }
    busy(false);
  };
  $("#bizSearch").onclick = find;
  $$("#bizName,#bizAddr,#bizIdName,#pinName").forEach((el) => el.addEventListener("keydown", (e) => { if (e.key === "Enter") find(); }));

  function wireRun() {
    $("#run").onclick = () => {
      refresh();
      const m = (t) => ($("#runMsg").innerHTML = `<div class="note err">${t}</div>`);
      if (!draft.business) return m("Choose the business first.");
      if (!draft.keywords.length) { $("#kw").focus(); return m("Add at least one keyword."); }
      stopMapPick();
      const g = newGroup(draft);
      saveGroup(g);
      location.hash = "#/scan/" + g.id;
      runGroup(g);
    };
  }
}

/* ───────────────────────── sheet: results ───────────────────────── */

let view = { groupId: null, kw: 0, competitor: null, point: null, mode: "rank", tab: "overview" };

function deltaHtml(cur, prev, lowerIsBetter, digits = 1, suffix = "") {
  if (cur == null || prev == null) return "";
  const d = cur - prev;
  if (Math.abs(d) < 0.05) return `<span class="delta flat">no change</span>`;
  const good = lowerIsBetter ? d < 0 : d > 0;
  return `<span class="delta ${good ? "up" : "down"}">${d > 0 ? "+" : "−"}${fmt(Math.abs(d), digits)}${suffix}</span>`;
}

function renderScan(group, opts = {}) {
  if (!opts.keepView || view.groupId !== group.id) view = { groupId: group.id, kw: 0, competitor: null, point: null, mode: "rank", tab: "overview" };
  const scan = group.scans[view.kw] || group.scans[0];
  const subject = view.competitor || scan.targetKey;
  const s = stats(scan, subject);
  const prev = previousScan(group, scan);
  const ps = prev ? stats(prev.scan, view.competitor || prev.scan.targetKey) : null;
  if (view.mode === "change" && !prev) view.mode = "rank";
  const comps = competitors(scan);
  const isRunning = running.has(group.id);
  const totalPts = group.scans.reduce((a, x) => a + x.points.length, 0);
  const settled = group.scans.reduce((a, x) => a + x.points.filter((p) => p.status === "done" || p.status === "error").length, 0);
  const errPts = scan.points.filter((p) => p.status === "error");
  const me = scan.places[scan.targetKey] || group.business;
  const shown = view.competitor ? scan.places[view.competitor] : me;
  const top3 = comps.filter((c) => !c.me).slice(0, 3);
  const rings = ringCoverage(scan, group.grid.size, subject);
  const tips = view.competitor ? [] : insightsFor(group, scan);
  const scrollTop = $("#sheet .sheet-body")?.scrollTop || 0;

  const tabOverview = `
    <div class="kpis">
      <div class="kpi"><div class="k">Average rank</div><div class="v">${fmt(s.atrp)}${deltaHtml(s.atrp, ps?.atrp, true)}</div></div>
      <div class="kpi"><div class="k">Top 3 share</div><div class="v">${fmt(s.solv, 0)}<small>%</small>${deltaHtml(s.solv, ps?.solv, false, 0, "%")}</div></div>
      <div class="kpi"><div class="k">Average rank where found</div><div class="v">${fmt(s.arp)}</div></div>
      <div class="kpi"><div class="k">Found in top ${DEPTH}</div><div class="v">${s.found}<small>/ ${s.done}</small></div></div>
    </div>
    <p class="hint" style="margin:8px 0 0">Average rank counts points where the business isn't in the top ${DEPTH} as ${DEPTH + 1}.${prev ? ` Changes compare with the scan from ${dateStr(prev.group.createdAt)}.` : ""}</p>
    ${tips.length ? `<div class="section"><h2>What to work on</h2><ul class="todo">${tips.map((t) => `<li><span>${t}</span></li>`).join("")}</ul></div>` : ""}
    ${!view.competitor ? `<div class="section"><h2>Ranking factors<small>compared with the top 3</small></h2>
      <table><thead><tr><th>Business</th><th class="num">Rating</th><th class="num">Reviews</th></tr></thead><tbody>
        <tr class="me"><td>${esc(me.name)}<span class="sub">${esc(me.category || "")}</span></td><td class="num">${fmt(me.rating)}</td><td class="num">${fmt(me.reviews ?? null, 0)}</td></tr>
        ${top3.map((c) => `<tr><td>${esc(c.place.name)}<span class="sub">${esc(c.place.category || "")}</span></td><td class="num">${fmt(c.place.rating)}</td><td class="num">${fmt(c.place.reviews ?? null, 0)}</td></tr>`).join("")}
      </tbody></table></div>` : ""}
    ${rings.length > 1 ? `<div class="section"><h2>Top 3 by distance<small>share of points in each ring</small></h2><div class="bars">${rings.map((r) => `<div class="bar"><span>${r.ring === 0 ? "Centre" : fmt(r.ring * group.grid.spacing, 1) + " " + group.grid.unit}</span><span class="track"><i style="width:${Math.max(r.pct, 1)}%"></i></span><span class="v">${fmt(r.pct, 0)}%</span></div>`).join("")}</div></div>` : ""}`;

  const tabCompetitors = `
    <p class="hint" style="margin:14px 0 8px">Ordered by average rank across the grid. Choose one to see its grid.</p>
    <table><thead><tr><th>Business</th><th class="num">Avg</th><th class="num">Top 3</th><th class="num">Seen</th></tr></thead><tbody>
      ${comps.slice(0, 20).map((c) => `<tr class="click ${c.me ? "me" : ""} ${view.competitor === c.key ? "viewing" : ""}" data-key="${esc(c.key)}" tabindex="0"><td>${esc(c.place.name)}<span class="sub">${c.place.rating != null ? `${fmt(c.place.rating)} ★ (${fmt(c.place.reviews || 0, 0)})` : ""}${c.place.category ? ` ${esc(c.place.category)}` : ""}</span></td><td class="num"><span class="rankchip" style="background:${COLORS[rankClass(Math.round(c.atrp))]}">${fmt(c.atrp)}</span></td><td class="num">${c.top3}</td><td class="num">${c.n}/${s.done}</td></tr>`).join("")}
    </tbody></table>`;

  const tabDetails = `
    <dl class="details" style="margin-top:16px">
      <dt>Business</dt><dd>${esc(group.business.name)}<br><span class="hint">${esc(group.business.address || "")}</span></dd>
      <dt>Keywords</dt><dd>${group.scans.map((x) => esc(x.keyword)).join("<br>")}</dd>
      <dt>Grid</dt><dd>${group.grid.size}×${group.grid.size}, ${fmt(group.grid.spacing, 2)} ${group.grid.unit} apart</dd>
      <dt>Search as</dt><dd>${group.grid.device === "mobile" ? "Mobile" : "Desktop"}, zoom ${group.grid.zoom}, language ${esc(group.grid.lang)}</dd>
      <dt>Speed</dt><dd>${group.grid.mode === "standard" ? "Cheaper (queued)" : "Fast (live)"}</dd>
      <dt>Run on</dt><dd>${dateStr(group.createdAt)} at ${timeStr(group.createdAt)}</dd>
      <dt>Cost</dt><dd>${group.demo ? "Free (demo data)" : money(scanCost(group))}</dd>
    </dl>
    <div class="btns" style="margin-top:20px"><button class="btn danger" id="del">${ICON.trash}Delete scan</button></div>`;

  $("#sheet").innerHTML = `
    <div class="sheet-head">
      <a href="#/scans" class="crumb">${ICON.back}Scans</a>
      <h1>${esc(group.business.name)}</h1>
      <div class="meta"><span class="tag">${group.grid.size}×${group.grid.size} grid</span><span class="tag">${fmt(group.grid.spacing, 2)} ${group.grid.unit}</span><span class="tag">${group.grid.device === "mobile" ? "Mobile" : "Desktop"}</span><span class="tag">${dateStr(group.createdAt)}</span>${group.demo ? '<span class="tag warn">Demo data</span>' : ""}</div>
      <div class="kw">${group.scans.map((x, k) => `<button data-kw="${k}" class="${k === view.kw ? "on" : ""}">${esc(x.keyword)}</button>`).join("")}</div>
      ${isRunning || settled < totalPts ? `<div class="progress"><i style="width:${(settled / Math.max(1, totalPts)) * 100}%"></i></div>
        <div class="hint">${isRunning ? (group.grid.mode === "standard" && !group.demo ? "Queued at DataForSEO, results arrive in batches" : "Scanning") : "Paused"}: ${settled} of ${totalPts} points</div>
        ${!isRunning ? `<button class="btn sm" id="resume" style="margin-top:8px">${ICON.play}Resume scan</button>` : ""}` : ""}
      ${group.error ? `<div class="note err">${esc(group.error)}</div>` : ""}
      ${errPts.length && !isRunning ? `<div class="note warn">${errPts.length} point${errPts.length === 1 ? "" : "s"} failed: ${esc(errPts[0].error || "")} <a href="#" id="retryErr">Try them again</a></div>` : ""}
      ${view.competitor ? `<div class="note">Showing <b>${esc(shown?.name)}</b>. <a href="#" id="backMe">Back to ${esc(group.business.name)}</a></div>` : ""}
    </div>
    <div class="sheet-body">
      <div class="tabs" role="tablist"><button role="tab" data-tab="overview" class="${view.tab === "overview" ? "on" : ""}">Overview</button><button role="tab" data-tab="competitors" class="${view.tab === "competitors" ? "on" : ""}">Competitors</button><button role="tab" data-tab="details" class="${view.tab === "details" ? "on" : ""}">Details</button></div>
      ${view.tab === "competitors" ? tabCompetitors : view.tab === "details" ? tabDetails : tabOverview}
    </div>
    <div class="sheet-foot">
      <div class="btns">
        <button class="btn primary" id="report" ${s.done ? "" : "disabled"}>${ICON.report}Client report</button>
        <button class="btn" id="png" ${s.done ? "" : "disabled"} title="Download heatmap image">${ICON.image}PNG</button>
        <button class="btn" id="csv" ${s.done ? "" : "disabled"} title="Download CSV">${ICON.table}CSV</button>
        <button class="btn icon" id="rerun" title="Run this scan again" aria-label="Run this scan again">${ICON.again}</button>
      </div>
    </div>`;
  $("#sheet .sheet-body").scrollTop = opts.keepView ? scrollTop : 0;

  $$("#sheet .kw button").forEach((b) => (b.onclick = () => { view.kw = +b.dataset.kw; view.competitor = null; view.point = null; closeDrawer(); renderScan(group, { keepView: true }); }));
  $$("#sheet .tabs button").forEach((b) => (b.onclick = () => { view.tab = b.dataset.tab; renderScan(group, { keepView: true }); $("#sheet .sheet-body").scrollTop = 0; }));
  $$("#sheet tr.click").forEach((tr) => {
    tr.onclick = () => { const k = tr.dataset.key; view.competitor = k === scan.targetKey || view.competitor === k ? null : k; renderScan(group, { keepView: true }); };
    tr.onkeydown = (e) => { if (e.key === "Enter") tr.click(); };
  });
  $("#backMe")?.addEventListener("click", (e) => { e.preventDefault(); view.competitor = null; renderScan(group, { keepView: true }); });
  $("#resume")?.addEventListener("click", () => runGroup(group));
  $("#retryErr")?.addEventListener("click", (e) => {
    e.preventDefault();
    for (const sc of group.scans) for (const p of sc.points) if (p.status === "error") { p.status = "pending"; delete p.task; delete p.error; }
    runGroup(group);
  });
  $("#report").onclick = () => openReport(group, scan);
  $("#png").onclick = () => exportPng(group, scan).catch((e) => toast(e.message));
  $("#csv").onclick = () => exportCsv(group, scan);
  $("#rerun").onclick = () => {
    draft = { ...draft, business: group.business, keywords: group.scans.map((x) => x.keyword), size: group.grid.size, spacing: group.grid.spacing, unit: group.grid.unit, zoom: group.grid.zoom, device: group.grid.device, lang: group.grid.lang, mode: group.grid.mode };
    store.set("gg.draft", draft);
    location.hash = "#/new";
  };
  if ($("#del")) armDelete($("#del"), "Click again to delete", () => {
    if (running.has(group.id)) return toast("Wait for the scan to finish first.");
    deleteGroup(group.id);
    toast("Scan deleted");
    location.hash = "#/scans";
  });

  renderMapTools(group, scan, comps, prev);
  drawScan(group, scan, prev, !opts.keepView);
  if (view.point != null) openPoint(group, scan, view.point, prev);
}

function renderMapTools(group, scan, comps, prev) {
  $("#maptools").innerHTML = `
    <div class="seg" role="group" aria-label="Map view">
      <button data-m="rank" class="${view.mode === "rank" ? "on" : ""}">Ranks</button>
      <button data-m="heat" class="${view.mode === "heat" ? "on" : ""}">Heatmap</button>
      ${prev ? `<button data-m="change" class="${view.mode === "change" ? "on" : ""}" title="Compare with ${dateStr(prev.group.createdAt)}">Change</button>` : ""}
    </div>
    <select id="who" aria-label="Business shown on the map">
      <option value="">${esc(group.business.name)}</option>
      ${comps.filter((c) => !c.me).slice(0, 20).map((c) => `<option value="${esc(c.key)}" ${view.competitor === c.key ? "selected" : ""}>${esc(c.place.name)}</option>`).join("")}
    </select>`;
  $$("#maptools .seg button").forEach((b) => (b.onclick = () => { view.mode = b.dataset.m; renderScan(group, { keepView: true }); }));
  $("#who").onchange = (e) => { view.competitor = e.target.value || null; renderScan(group, { keepView: true }); };
  $("#legend").innerHTML = view.mode === "change"
    ? `<span><i class="sw up"></i>Moved up</span><span><i class="sw down"></i>Moved down</span><span><i class="sw flat"></i>Same</span>`
    : `<span><i class="sw r1"></i>1–3</span><span><i class="sw r2"></i>4–7</span><span><i class="sw r3"></i>8–10</span><span><i class="sw r4"></i>11–20</span><span><i class="sw r0"></i>Not in top 20</span>`;
}

function drawScan(group, scan, prev, fit) {
  const who = view.competitor || scan.targetKey;
  const prevWho = view.competitor || prev?.scan.targetKey;
  gridLayer.clearLayers();
  const half = toKm(group.grid.spacing, group.grid.unit) / 2;
  for (const pt of scan.points) {
    let cls, text;
    const r = rankOf(pt, who);
    if (pt.status === "error") { cls = "err"; text = "!"; }
    else if (pt.status !== "done") { cls = "pending"; text = ""; }
    else if (view.mode === "change" && prev) {
      const pp = prev.scan.points.find((p) => p.i === pt.i);
      const before = pp && pp.status === "done" ? rankOf(pp, prevWho) ?? DEPTH + 1 : null;
      const now = r ?? DEPTH + 1;
      if (before == null) { cls = "flat"; text = "–"; }
      else { const d = before - now; cls = d > 0 ? "up" : d < 0 ? "down" : "flat"; text = d === 0 ? "0" : (d > 0 ? "+" : "−") + Math.abs(d); }
    } else { cls = rankClass(r); text = r ?? "20+"; }
    if (view.mode === "heat" && pt.status === "done") {
      const sw = offset(pt, -half, -half), ne = offset(pt, half, half);
      L.rectangle([[sw.lat, sw.lng], [ne.lat, ne.lng]], { stroke: false, fillColor: COLORS[cls] || COLORS.r0, fillOpacity: 0.62, interactive: false }).addTo(gridLayer);
      cls = "ghost";
    }
    if (String(text).length > 2) cls += " small";
    if (view.point === pt.i) cls += " sel";
    const m = L.marker([pt.lat, pt.lng], { icon: pinIcon(cls, text), keyboard: true, title: `Point ${pt.row + 1}, ${pt.col + 1}` }).addTo(gridLayer);
    m.on("click", () => { view.point = pt.i; drawScan(group, scan, prev, false); openPoint(group, scan, pt.i, prev); });
  }
  showBiz(view.competitor ? scan.places[view.competitor] : group.business);
  if (fit) fitPoints(scan.points);
}

function openPoint(group, scan, i, prev) {
  const pt = scan.points.find((p) => p.i === i);
  if (!pt) return;
  const d = $("#drawer");
  d.classList.remove("hidden");
  const who = view.competitor || scan.targetKey;
  const r = rankOf(pt, who);
  const name = (view.competitor ? scan.places[view.competitor]?.name : group.business.name) || "";
  let prevLine = "";
  if (prev) {
    const pp = prev.scan.points.find((p) => p.i === i);
    if (pp?.status === "done") { const b = rankOf(pp, view.competitor || prev.scan.targetKey); prevLine = `<br><span class="hint">Before: ${b ? "rank " + b : "not in top 20"} on ${dateStr(prev.group.createdAt)}</span>`; }
  }
  const dist = distanceKm(pt, group.business) / (group.grid.unit === "mi" ? KM_PER_MI : 1);
  let body;
  if (pt.status === "done") {
    body = pt.results.length
      ? `<ol>${pt.results.map((key, k) => { const p = scan.places[key] || {}; return `<li class="${key === who ? "me" : ""}"><span class="n">${k + 1}</span><div><b>${esc(p.name)}</b><span>${p.rating != null ? `${fmt(p.rating)} ★ (${fmt(p.reviews || 0, 0)})` : ""}${p.category ? ` ${esc(p.category)}` : ""}</span></div></li>`; }).join("")}</ol>`
      : `<p class="hint" style="padding:16px">Google showed no businesses at this point.</p>`;
  } else if (pt.status === "error") body = `<div class="note err" style="margin:12px">${esc(pt.error || "This point failed.")}</div>`;
  else body = `<p class="hint" style="padding:16px">Waiting for this point…</p>`;
  const status = pt.status === "done" ? (r ? `Rank ${r} here` : "Not in the top 20 here") : "Not scanned yet";
  d.innerHTML = `<div class="drawer-head">
      ${pt.status === "done" ? `<span class="pin ${rankClass(r)} ${r == null ? "small" : ""}" style="cursor:default;flex:none">${r ?? "20+"}</span>` : ""}
      <div><b>${esc(name)}</b><br><span class="hint">${status}, ${fmt(dist, 1)} ${group.grid.unit} from the business</span>${prevLine}</div>
      <button class="x" aria-label="Close">×</button>
    </div>${body}`;
  $(".x", d).onclick = () => { view.point = null; closeDrawer(); drawScan(group, scan, prev, false); };
}
function closeDrawer() { $("#drawer").classList.add("hidden"); }

/* ───────────────────────── exports ───────────────────────── */

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
const slug = (s) => norm(s).replace(/ /g, "-").slice(0, 40) || "scan";

function exportCsv(group, scan) {
  const who = view.competitor || scan.targetKey;
  const rows = [["row", "column", "latitude", "longitude", "rank", "first", "second", "third"]];
  for (const pt of scan.points) {
    const r = rankOf(pt, who);
    const names = (pt.results || []).slice(0, 3).map((k) => scan.places[k]?.name || "");
    rows.push([pt.row + 1, pt.col + 1, pt.lat, pt.lng, pt.status === "done" ? (r ?? "20+") : pt.status, ...names]);
  }
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  download(new Blob(["\ufeff" + csv], { type: "text/csv" }), `${slug(group.business.name)}-${slug(scan.keyword)}.csv`);
}

const mercX = (lng, z) => ((lng + 180) / 360) * 256 * 2 ** z;
const mercY = (lat, z) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * 2 ** z; };
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = rej; i.src = src; });
function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

/** The map with its grid, for the PNG and the client report. */
async function drawMapImage(group, scan, W, H, withTiles) {
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const c = cv.getContext("2d");
  const pts = scan.points;
  const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const spanX = Math.max(1e-9, mercX(maxLng, 0) - mercX(minLng, 0)), spanY = Math.max(1e-9, mercY(minLat, 0) - mercY(maxLat, 0));
  const zf = Math.min(18, Math.log2(Math.min((W - 140) / spanX, (H - 140) / spanY)));
  const z = Math.max(3, Math.floor(zf)), k = 2 ** (zf - z), T = 256 * k;
  const px = (lng) => mercX(lng, z) * k, py = (lat) => mercY(lat, z) * k;
  const ox = (px(minLng) + px(maxLng)) / 2 - W / 2, oy = (py(minLat) + py(maxLat)) / 2 - H / 2;
  c.fillStyle = "#e4e8e6"; c.fillRect(0, 0, W, H);
  if (withTiles) {
    const jobs = [];
    for (let tx = Math.floor(ox / T); tx <= Math.floor((ox + W) / T); tx++)
      for (let ty = Math.floor(oy / T); ty <= Math.floor((oy + H) / T); ty++)
        jobs.push(loadImg(`https://tile.openstreetmap.org/${z}/${tx}/${ty}.png`).then((img) => c.drawImage(img, tx * T - ox, ty * T - oy, T + 0.6, T + 0.6)).catch(() => {}));
    await Promise.all(jobs);
    c.fillStyle = "rgba(255,255,255,.18)"; c.fillRect(0, 0, W, H);
  }
  const who = view.competitor || scan.targetKey;
  const S = Math.max(26, Math.min(56, ((Math.min(W, H) - 140) / group.grid.size) * 0.62));
  for (const pt of pts) {
    const x = px(pt.lng) - ox, y = py(pt.lat) - oy;
    let col = COLORS.r0, text = "";
    if (pt.status === "done") { const r = rankOf(pt, who); col = COLORS[rankClass(r)]; text = String(r ?? "20+"); }
    c.save();
    c.shadowColor = "rgba(16,32,42,.35)"; c.shadowBlur = 6; c.shadowOffsetY = 2;
    roundRect(c, x - S / 2 - 3, y - S / 2 - 3, S + 6, S + 6, S * 0.3); c.fillStyle = "#fff"; c.fill();
    c.restore();
    roundRect(c, x - S / 2, y - S / 2, S, S, S * 0.26); c.fillStyle = col; c.fill();
    c.fillStyle = "#fff"; c.textAlign = "center"; c.textBaseline = "middle";
    c.font = `700 ${text.length > 2 ? S * 0.36 : S * 0.46}px "Public Sans", system-ui, sans-serif`;
    c.fillText(text, x, y + 1);
  }
  if (withTiles) {
    c.font = '500 13px "Public Sans", system-ui, sans-serif';
    const label = "© OpenStreetMap contributors";
    const w = c.measureText(label).width + 16;
    c.fillStyle = "rgba(255,255,255,.85)"; c.fillRect(W - w, H - 22, w, 22);
    c.fillStyle = "#51616a"; c.textAlign = "right"; c.textBaseline = "middle"; c.fillText(label, W - 8, H - 11);
  }
  return cv;
}
const canvasBlob = (cv) => new Promise((res, rej) => { try { cv.toBlob((b) => (b ? res(b) : rej(new Error("empty"))), "image/png"); } catch (e) { rej(e); } });
async function mapImage(group, scan, W, H) {
  try { const cv = await drawMapImage(group, scan, W, H, true); cv.toDataURL(); return cv; }
  catch { return drawMapImage(group, scan, W, H, false); }
}

async function exportPng(group, scan) {
  toast("Preparing image…", 1500);
  await document.fonts?.ready;
  const W = 1400, HEAD = 200, MAP = 1100, FOOT = 72;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = HEAD + MAP + FOOT;
  const c = cv.getContext("2d");
  const F = (w, s) => `${w} ${s}px "Public Sans", system-ui, sans-serif`;
  c.fillStyle = "#fff"; c.fillRect(0, 0, W, cv.height);
  c.drawImage(await mapImage(group, scan, W, MAP), 0, HEAD);
  c.fillStyle = settings.accent; c.fillRect(0, 0, W, 8);
  let tx = 48;
  if (settings.logoUrl) { try { const l = await loadImg(settings.logoUrl); const h = 52, w = Math.min(180, (l.width / l.height) * h); c.drawImage(l, 48, 34, w, h); tx += w + 18; } catch {} }
  const who = view.competitor ? scan.places[view.competitor]?.name : group.business.name;
  c.textAlign = "left"; c.textBaseline = "alphabetic";
  c.fillStyle = "#51616a"; c.font = F(600, 18); c.fillText(appName(), tx, 54);
  c.fillStyle = "#10202a"; c.font = F(700, 34); c.fillText(who || "", tx, 94);
  c.fillStyle = "#51616a"; c.font = F(500, 19); c.fillText(`"${scan.keyword}", ${group.grid.size}×${group.grid.size} grid, ${fmt(group.grid.spacing, 2)} ${group.grid.unit} apart, ${dateStr(group.createdAt)}`, tx, 126);
  const st = stats(scan, view.competitor || scan.targetKey);
  [["Average rank", fmt(st.atrp)], ["Top 3 share", fmt(st.solv, 0) + "%"], ["Avg. where found", fmt(st.arp)], ["Found in top 20", `${st.found}/${st.done}`]].forEach(([label, value], k) => {
    const x = 48 + k * 330;
    c.fillStyle = "#eef2f0"; roundRect(c, x, 146, 310, 40, 8); c.fill();
    c.fillStyle = "#51616a"; c.font = F(500, 15); c.textAlign = "left"; c.fillText(label, x + 14, 172);
    c.fillStyle = "#10202a"; c.font = F(700, 22); c.textAlign = "right"; c.fillText(value, x + 296, 174);
  });
  c.textAlign = "left";
  const fy = HEAD + MAP + 44;
  let lx = 48;
  for (const [cls, label] of [["r1", "1–3"], ["r2", "4–7"], ["r3", "8–10"], ["r4", "11–20"], ["r0", "Not in top 20"]]) {
    roundRect(c, lx, fy - 15, 18, 18, 4); c.fillStyle = COLORS[cls]; c.fill();
    c.fillStyle = "#51616a"; c.font = F(500, 17); c.fillText(label, lx + 26, fy);
    lx += 26 + c.measureText(label).width + 30;
  }
  c.textAlign = "right"; c.fillStyle = "#85939a"; c.font = F(400, 15);
  c.fillText(`Google Maps, ${group.grid.device}${group.demo ? ", demo data" : ""}`, W - 48, fy);
  let blob;
  try { blob = await canvasBlob(cv); } catch { toast("The logo blocked the image export. Use a logo hosted on a site that allows it, or remove it."); return; }
  download(blob, `${slug(group.business.name)}-${slug(scan.keyword)}.png`);
}

/** A printable client report in a new tab; the browser's print dialog saves it as PDF. */
async function openReport(group, scan) {
  const w = window.open("", "_blank");
  if (!w) return toast("Allow pop-ups for this site to open the report.");
  w.document.write("<p style='font-family:sans-serif;padding:40px'>Preparing report…</p>");
  await document.fonts?.ready;
  const img = (await mapImage(group, scan, 1600, 1200)).toDataURL("image/png");
  const who = view.competitor || scan.targetKey;
  const st = stats(scan, who);
  const prev = previousScan(group, scan);
  const ps = prev ? stats(prev.scan, view.competitor || prev.scan.targetKey) : null;
  const comps = competitors(scan).slice(0, 10);
  const tips = view.competitor ? [] : insightsFor(group, scan);
  const rings = ringCoverage(scan, group.grid.size, who);
  const name = view.competitor ? scan.places[view.competitor]?.name : group.business.name;
  const base = new URL(".", location.href).href;
  const delta = (cur, before, lower, d = 1, suf = "") => { if (cur == null || before == null) return ""; const x = cur - before; if (Math.abs(x) < 0.05) return ""; const good = lower ? x < 0 : x > 0; return `<em class="${good ? "up" : "down"}">${x > 0 ? "+" : "−"}${fmt(Math.abs(x), d)}${suf} since ${dateStr(prev.group.createdAt)}</em>`; };
  w.document.open();
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(name)}, ${esc(scan.keyword)}: local rank report</title>
  <style>
    @font-face{font-family:"Public Sans";src:url("${base}vendor/fonts/public-sans-latin-wght-normal.woff2") format("woff2-variations");font-weight:100 900}
    *{box-sizing:border-box} body{margin:0;font-family:"Public Sans",system-ui,sans-serif;color:#10202a;font-feature-settings:"tnum" 1;background:#eef2f0}
    .doc{max-width:900px;margin:16px auto 40px;background:#fff;padding:48px 56px;border-radius:12px}
    header{display:flex;gap:18px;align-items:center;border-top:6px solid ${esc(settings.accent)};padding-top:24px}
    header img{height:48px;max-width:160px;object-fit:contain}
    .by{color:#51616a;font-weight:600;font-size:14px}
    h1{font-size:30px;margin:4px 0 0;letter-spacing:-.01em} .sub{color:#51616a;margin:6px 0 0}
    .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:1px;background:#dde4e1;border:1px solid #dde4e1;border-radius:10px;overflow:hidden;margin:28px 0}
    .kpis div{background:#fff;padding:14px 16px} .kpis b{display:block;font-size:26px;letter-spacing:-.02em} .kpis span{color:#51616a;font-size:13px}
    .kpis em{display:block;font-style:normal;font-size:12px;font-weight:700;margin-top:2px} .up{color:#0e8a5f} .down{color:#c93a32}
    .map{width:100%;border-radius:10px;display:block}
    .legend{display:flex;gap:16px;font-size:13px;color:#51616a;margin:10px 0 0;flex-wrap:wrap} .legend i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-1px}
    h2{font-size:17px;margin:34px 0 10px} p,li{line-height:1.55} ul{padding-left:20px;color:#3a4a52} li{margin-bottom:6px}
    table{width:100%;border-collapse:collapse;font-size:14px} th{text-align:left;color:#85939a;font-weight:500;font-size:12px;border-bottom:1px solid #dde4e1;padding:8px 6px} td{padding:8px 6px;border-bottom:1px solid #eaefed} .n{text-align:right} tr.me td{background:#eef6f3;font-weight:600}
    .bars div{display:grid;grid-template-columns:80px 1fr 44px;gap:10px;align-items:center;font-size:13px;color:#51616a;margin-bottom:6px} .bars s{display:block;height:8px;border-radius:9px;background:#eaefed;overflow:hidden;text-decoration:none} .bars s i{display:block;height:100%;background:#0e8a5f}
    footer{margin-top:36px;color:#85939a;font-size:12px;border-top:1px solid #eaefed;padding-top:14px}
    .bar-actions{max-width:900px;margin:24px auto 0;display:flex;justify-content:flex-end;gap:12px;align-items:center;color:#51616a;font-size:13px} .bar-actions button{font:inherit;font-weight:600;background:${esc(settings.accent)};color:#fff;border:0;border-radius:8px;padding:10px 16px;cursor:pointer}
    @media print{body{background:#fff}.doc{margin:0;padding:0;max-width:none;border-radius:0}.bar-actions{display:none} h2{break-after:avoid} table,.map{break-inside:avoid}}
    @page{margin:16mm}
  </style></head><body>
  <div class="bar-actions"><span>In the print window, choose "Save as PDF".</span><button onclick="window.print()">Download PDF</button></div>
  <div class="doc">
    <header>${settings.logoUrl ? `<img src="${esc(settings.logoUrl)}" alt="">` : ""}<div><div class="by">${esc(appName())}, local rank report</div><h1>${esc(name)}</h1><p class="sub">“${esc(scan.keyword)}” on Google Maps, ${group.grid.size}×${group.grid.size} grid, ${fmt(group.grid.spacing, 2)} ${group.grid.unit} apart, ${group.grid.device}. Scanned ${dateStr(group.createdAt)}.</p></div></header>
    <div class="kpis">
      <div><span>Average rank</span><b>${fmt(st.atrp)}</b>${delta(st.atrp, ps?.atrp, true)}</div>
      <div><span>Top 3 share</span><b>${fmt(st.solv, 0)}%</b>${delta(st.solv, ps?.solv, false, 0, "%")}</div>
      <div><span>Avg. rank where found</span><b>${fmt(st.arp)}</b></div>
      <div><span>Found in top 20</span><b>${st.found}/${st.done}</b></div>
    </div>
    <img class="map" src="${img}" alt="Ranking grid map">
    <div class="legend"><span><i style="background:#0e8a5f"></i>1–3</span><span><i style="background:#d9a21b"></i>4–7</span><span><i style="background:#e2701e"></i>8–10</span><span><i style="background:#c93a32"></i>11–20</span><span><i style="background:#9aa5ab"></i>Not in top 20</span></div>
    <p class="sub" style="font-size:13px">Each square is a search from that spot. The number is where ${esc(name)} appears in the Google Maps results there. Average rank counts spots outside the top 20 as 21.</p>
    ${tips.length ? `<h2>Recommendations</h2><ul>${tips.map((t) => `<li>${t}</li>`).join("")}</ul>` : ""}
    ${rings.length > 1 ? `<h2>Top 3 by distance from the business</h2><div class="bars">${rings.map((r) => `<div><span>${r.ring === 0 ? "Centre" : fmt(r.ring * group.grid.spacing, 1) + " " + group.grid.unit}</span><s><i style="width:${Math.max(r.pct, 1)}%"></i></s><span>${fmt(r.pct, 0)}%</span></div>`).join("")}</div>` : ""}
    <h2>Who ranks across the area</h2>
    <table><thead><tr><th>#</th><th>Business</th><th class="n">Rating</th><th class="n">Reviews</th><th class="n">Avg. rank</th><th class="n">Top 3 spots</th></tr></thead><tbody>
      ${comps.map((c, k) => `<tr class="${c.key === who ? "me" : ""}"><td>${k + 1}</td><td>${esc(c.place.name)}</td><td class="n">${fmt(c.place.rating)}</td><td class="n">${fmt(c.place.reviews ?? null, 0)}</td><td class="n">${fmt(c.atrp)}</td><td class="n">${c.top3}</td></tr>`).join("")}
    </tbody></table>
    <footer>Prepared by ${esc(appName())}. Rankings from Google Maps via DataForSEO${group.demo ? " (demo data, not real rankings)" : ""}. Map © OpenStreetMap contributors.</footer>
  </div></body></html>`);
  w.document.close();
}

/* ───────────────────────── start ───────────────────────── */

function resumeUnfinished() {
  for (const id of listGroups()) {
    const g = store.get(groupKey(id), null);
    if (g && g.status === "running" && !running.has(id)) {
      // Queued tasks are already paid for, so keep collecting them. Others wait for "Resume".
      if (g.grid.mode === "standard" && !g.demo && getCreds()) runGroup(g);
      else { g.status = "partial"; saveGroup(g); }
    }
  }
}

window.addEventListener("hashchange", go);
window.addEventListener("resize", () => map.invalidateSize());
initMap();
applyBranding();
resumeUnfinished();
if (!location.hash) location.hash = listGroups().length ? "#/scans" : getCreds() || settings.forceDemo ? "#/new" : "#/settings";
go();
})();
