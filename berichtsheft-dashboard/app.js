/* Berichtsheft ops — browser control surface.
   Notes, drafts, and shift edits stay in localStorage on this device.
   A day photo is sent only after confirmation, and only when a same-origin
   dashboard worker accepts it. This file holds no credentials. */

const STORE_KEY = "bh-ops-browser-v1";
const MAX_LOGS = 400;
const MAX_DRAFTS = 400;
const MAX_TEXT = 20000;
const MAX_PHOTO_CHARS = 180000;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const MAX_CATALOG_CHARS = 500000;
const CORE_CODES = ["Rezeption", "BRF", "Housekeeping", "Tagungen", "Schule"];
const CODE_SYMBOLS = {
  Rezeption: "🛎️",
  BRF: "🍳",
  BAF: "🍽️",
  Housekeeping: "🛏️",
  Tagungen: "📋",
  "BRE+TG MEP": "🥂",
  FS2: "☕",
  Schule: "🎓",
};
const WEEKDAY_DE = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const WEEKDAY_ID = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
const MONTHS = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];
const PANELS = {
  overview: "Overview",
  hari: "Hari & BLok",
  katalog: "Katalog",
  jadwal: "Jadwal",
  sekolah: "Sekolah",
  bots: "Bots",
};
const DRAFT_STATUSES = new Set(["tersimpan", "tersimpan (libur, tidak diisi BLok)"]);
const DAY_TYPES = new Set(["arbeit", "schule", "frei"]);
const IMAGE_PREFIXES = ["data:image/jpeg", "data:image/jpg", "data:image/png", "data:image/webp", "data:image/gif"];
const TG_COMMANDS = [
  ["start", "Mulai dan tampilkan menu tombol"],
  ["menu", "Tampilkan lagi tombol keyboard"],
  ["help", "Daftar perintah"],
  ["log", "Catat kegiatan"],
  ["selesai", "Buat draft Berichtsheft"],
  ["status", "Status hari ini"],
  ["ok", "Setujui dan isi BLok (hanya di worker)"],
  ["ubah", "Koreksi draft"],
  ["minggu", "Cek gap minggu"],
  ["audit", "Audit BLok"],
  ["foto", "Bantuan kirim foto"],
  ["lampiran", "Daftar foto lampiran"],
  ["lampirkan", "Upload lampiran ke BLok (hanya di worker)"],
  ["ai", "Tanya asisten di worker"],
];
const TG_BUTTONS = [
  "📝 Log", "✅ Selesai", "📊 Status", "👍 OK", "📅 Minggu", "🔍 Audit",
  "📷 Foto", "📎 Lampiran", "✏️ Ubah", "🤖 AI", "❓ Help", "☰ Menu",
];

let bundledCatalog = null;
let sampleDoc = null;
let sampleByDate = new Map();
let loadError = "";
let activePanel = "overview";
let hariDate = "";
let pendingPhoto = null;
const hourDrafts = new Map();

function pad2(n) {
  return String(n).padStart(2, "0");
}

function isoFromDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseIso(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function isHhmm(value) {
  if (!value) return true;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return false;
  return Number(match[1]) <= 23 && Number(match[2]) <= 59;
}

function shiftIso(iso, days) {
  const date = parseIso(iso);
  date.setDate(date.getDate() + days);
  return isoFromDate(date);
}

function clampIso(year, month, day) {
  const last = new Date(year, month, 0).getDate();
  const clamped = Math.min(Math.max(day, 1), last);
  return `${year}-${pad2(month)}-${pad2(clamped)}`;
}

function clockLabel(start, end) {
  if (!start || !end || !isHhmm(start) || !isHhmm(end)) return "";
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  let mins = eh * 60 + em - (sh * 60 + sm);
  if (mins < 0) mins += 24 * 60;
  return `${Math.floor(mins / 60)}h:${pad2(mins % 60)}min`;
}

function uid() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function emptyStore() {
  return {
    logs: [],
    drafts: [],
    shifts: {},
    tombstones: {},
    photos: [],
    composers: {},
    catalogOverride: null,
  };
}

function clip(value, max) {
  return String(value ?? "").slice(0, max);
}

function normalizeDayType(value) {
  const dayType = String(value || "").trim().toLowerCase();
  return DAY_TYPES.has(dayType) ? dayType : "";
}

function normalizeTags(value) {
  const source = Array.isArray(value) ? value : [];
  return source
    .map((tag) => clip(tag, 40).trim())
    .filter(Boolean)
    .slice(0, 12);
}

function normalizeSegments(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).map((segment) => {
    if (!segment || typeof segment !== "object") return null;
    const code = clip(segment.code, 40).trim();
    if (!code) return null;
    const start = clip(segment.start, 5);
    const end = clip(segment.end, 5);
    return {
      code,
      label: clip(segment.label, 80).trim(),
      start: isHhmm(start) ? start : "",
      end: isHhmm(end) ? end : "",
    };
  }).filter(Boolean);
}

function safeImageUrl(url) {
  if (typeof url !== "string" || url.length > MAX_PHOTO_CHARS) return "";
  const ok = IMAGE_PREFIXES.some((prefix) => url.startsWith(prefix));
  return ok ? url : "";
}

function imageDataUrl(url) {
  if (typeof url !== "string") return "";
  const ok = IMAGE_PREFIXES.some((prefix) => url.startsWith(prefix));
  return ok ? url : "";
}

function photoFileName(name) {
  const cleaned = String(name || "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/[\\/]/g, "")
    .trim();
  return clip(cleaned, 120) || "foto";
}

function photoMime(file) {
  const allowed = {
    "image/jpeg": "image/jpeg",
    "image/jpg": "image/jpeg",
    "image/png": "image/png",
    "image/webp": "image/webp",
    "image/gif": "image/gif",
  };
  if (file && allowed[file.type]) return allowed[file.type];
  const ext = String(file && file.name || "").toLowerCase().split(".").pop();
  const byExt = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };
  return byExt[ext] || "";
}

function offlinePhotoMessage(date) {
  return `Disetujui untuk tanggal ${date}. Belum terkirim ke BLok karena worker login BLok tidak online.`;
}

function photoReachedBlok(data) {
  if (!data || data.ok === false || data.live !== true) return false;
  const results = Array.isArray(data.results) ? data.results : [];
  if (results.some((row) => row && row.error)) return false;
  if (data.status_label === "live terkirim") return true;
  return results.some((row) => row && row.bound === true && !row.skipped);
}

function sanitizeStore(raw) {
  const store = emptyStore();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Berkas bukan objek JSON");
  }
  const logs = Array.isArray(raw.logs) ? raw.logs : [];
  logs.slice(0, MAX_LOGS).forEach((row) => {
    if (!row || typeof row !== "object") return;
    const date = clip(row.date, 10);
    const content = clip(row.content, MAX_TEXT).trim();
    if (!isIsoDate(date) || !content) return;
    store.logs.push({
      id: clip(row.id || uid(), 80),
      date,
      content,
      source: "browser",
      created_at: clip(row.created_at || new Date().toISOString(), 40),
    });
  });
  const drafts = Array.isArray(raw.drafts) ? raw.drafts : [];
  drafts.slice(0, MAX_DRAFTS).forEach((row) => {
    if (!row || typeof row !== "object") return;
    const date = clip(row.date, 10);
    if (!isIsoDate(date)) return;
    const status = DRAFT_STATUSES.has(row.status) ? row.status : "tersimpan";
    store.drafts.push({
      date,
      status,
      taetigkeiten: clip(row.taetigkeiten, MAX_TEXT),
      hours: clip(row.hours, 80),
      day_type: normalizeDayType(row.day_type) || "arbeit",
      created_at: clip(row.created_at || new Date().toISOString(), 40),
    });
  });
  const shifts = raw.shifts && typeof raw.shifts === "object" && !Array.isArray(raw.shifts) ? raw.shifts : {};
  Object.keys(shifts).slice(0, 500).forEach((key) => {
    if (!isIsoDate(key)) return;
    const row = shifts[key];
    if (!row || typeof row !== "object") return;
    const dayType = normalizeDayType(row.day_type);
    if (!dayType) return;
    const start = clip(row.start, 5);
    const end = clip(row.end, 5);
    if (!isHhmm(start) || !isHhmm(end)) return;
    store.shifts[key] = {
      date: key,
      day_type: dayType,
      start: start || "",
      end: end || "",
      tags: normalizeTags(row.tags),
      segments: normalizeSegments(row.segments),
    };
  });
  const tombstones = raw.tombstones && typeof raw.tombstones === "object" ? raw.tombstones : {};
  Object.keys(tombstones).forEach((key) => {
    if (isIsoDate(key) && tombstones[key]) store.tombstones[key] = true;
  });
  const photos = Array.isArray(raw.photos) ? raw.photos : [];
  photos.slice(0, 80).forEach((row) => {
    if (!row || typeof row !== "object" || !isIsoDate(clip(row.date, 10))) return;
    store.photos.push({
      id: clip(row.id || uid(), 80),
      date: clip(row.date, 10),
      name: clip(row.name, 120) || "foto",
      dataUrl: safeImageUrl(row.dataUrl),
      status: clip(row.status, 80) || "di browser, bukan BLok",
    });
  });
  const composers = raw.composers && typeof raw.composers === "object" ? raw.composers : {};
  Object.keys(composers).forEach((key) => {
    if (!isIsoDate(key)) return;
    const text = clip(composers[key], MAX_TEXT);
    if (text) store.composers[key] = text;
  });
  if (raw.catalogOverride && typeof raw.catalogOverride === "object" && Array.isArray(raw.catalogOverride.abteilungen)) {
    const encoded = JSON.stringify(raw.catalogOverride);
    if (encoded.length <= MAX_CATALOG_CHARS) store.catalogOverride = raw.catalogOverride;
  }
  return store;
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return emptyStore();
    return sanitizeStore(JSON.parse(raw));
  } catch (err) {
    return emptyStore();
  }
}

function saveStore(store) {
  localStorage.setItem(STORE_KEY, JSON.stringify(store));
}

function activeCatalog() {
  const store = loadStore();
  if (store.catalogOverride && Array.isArray(store.catalogOverride.abteilungen)) {
    return store.catalogOverride;
  }
  return bundledCatalog;
}

function iterCodes(katalog) {
  if (!katalog || !Array.isArray(katalog.abteilungen)) return [];
  const out = [];
  katalog.abteilungen.forEach((abt) => {
    (abt.codes || []).forEach((code) => {
      if (!code || !code.code) return;
      out.push({
        code: String(code.code),
        name_de: String(code.name_de || code.code),
        lernfeld: code.lernfeld ? String(code.lernfeld) : "",
        blok_name: String(abt.blok_name || ""),
        description_de: String(abt.description_de || ""),
        skip_blok: Boolean(abt.skip_blok),
        templates_de: Array.isArray(code.templates_de) ? code.templates_de.map((text) => String(text)) : [],
        default_activities_de: Array.isArray(code.default_activities_de)
          ? code.default_activities_de.map((text) => String(text))
          : [],
        conditions: Array.isArray(code.conditions) ? code.conditions : [],
      });
    });
  });
  return out;
}

function conditionCount(katalog) {
  return iterCodes(katalog).reduce((sum, code) => sum + (code.conditions || []).length, 0);
}

function indexSamples() {
  sampleByDate = new Map();
  const rows = sampleDoc && Array.isArray(sampleDoc.shifts) ? sampleDoc.shifts : [];
  rows.forEach((row) => {
    if (!row || !isIsoDate(row.date)) return;
    const dayType = normalizeDayType(row.day_type);
    if (!dayType) return;
    sampleByDate.set(row.date, {
      date: row.date,
      day_type: dayType,
      start: isHhmm(row.start) ? row.start || "" : "",
      end: isHhmm(row.end) ? row.end || "" : "",
      tags: normalizeTags(row.tags),
      segments: Array.isArray(row.segments) ? row.segments : [],
    });
  });
}

function shiftRecord(date) {
  const store = loadStore();
  if (store.tombstones[date]) return { record: null, source: "dihapus" };
  if (store.shifts[date]) return { record: store.shifts[date], source: "browser" };
  if (sampleByDate.has(date)) return { record: sampleByDate.get(date), source: "contoh" };
  return { record: null, source: "" };
}

function mergedShiftRows() {
  const store = loadStore();
  const dates = new Set([...sampleByDate.keys(), ...Object.keys(store.shifts)]);
  return [...dates]
    .filter((date) => isIsoDate(date) && !store.tombstones[date])
    .sort()
    .map((date) => {
      const found = shiftRecord(date);
      return { ...found.record, source: found.source };
    });
}

function dayCodes(date) {
  const found = shiftRecord(date);
  if (!found.record) return [];
  const codes = [];
  (found.record.tags || []).forEach((tag) => codes.push(tag));
  (found.record.segments || []).forEach((segment) => {
    if (segment && segment.code) codes.push(String(segment.code));
  });
  return codes;
}

function phraseGroups(katalog, codes) {
  const byCode = new Map(iterCodes(katalog).map((item) => [item.code, item]));
  const ordered = [];
  const seen = new Set();
  codes.forEach((code) => {
    if (code === "frei" || seen.has(code) || !byCode.has(code)) return;
    ordered.push([code, true]);
    seen.add(code);
  });
  CORE_CODES.forEach((code) => {
    if (seen.has(code) || !byCode.has(code)) return;
    ordered.push([code, false]);
    seen.add(code);
  });
  return ordered.map(([code, forDay]) => {
    const item = byCode.get(code);
    const buttons = [];
    (item.conditions || []).forEach((cond) => {
      const texts = (cond.texts_de || []).map((text) => String(text).trim()).filter(Boolean);
      if (!texts.length) return;
      buttons.push({
        label: String(cond.label_de || cond.id || "Kondisi"),
        text: texts.join(" "),
      });
    });
    item.templates_de.forEach((text, index) => {
      const sentence = String(text).trim();
      if (!sentence) return;
      buttons.push({ label: `Vorlage ${index + 1}`, text: sentence });
    });
    return {
      code,
      symbol: CODE_SYMBOLS[code] || "✦",
      name_de: item.name_de,
      forDay,
      buttons,
    };
  }).filter((group) => group.buttons.length);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setMsg(id, text, ok) {
  const node = document.getElementById(id);
  if (!node) return;
  node.textContent = text || "";
  node.className = text ? `msg ${ok ? "ok" : "err"}` : "msg";
}

function clear(node) {
  node.replaceChildren();
}

function showPanel(name) {
  const panel = Object.prototype.hasOwnProperty.call(PANELS, name) ? name : "overview";
  activePanel = panel;
  document.querySelectorAll(".panel").forEach((section) => {
    section.classList.toggle("active", section.id === `panel-${panel}`);
  });
  document.querySelectorAll("#nav button").forEach((button) => {
    button.classList.toggle("active", button.dataset.panel === panel);
  });
  document.getElementById("panel-title").textContent = PANELS[panel];
  renderPanel(panel);
}

function renderPanel(name) {
  switch (name) {
    case "overview":
      renderOverview();
      break;
    case "hari":
      renderHari();
      break;
    case "katalog":
      renderKatalog();
      break;
    case "jadwal":
      renderJadwal();
      break;
    case "sekolah":
      renderSekolah();
      break;
    case "bots":
      renderBots();
      break;
    default: {
      const unknown = name;
      throw new Error(`Panel tidak dikenal: ${unknown}`);
    }
  }
}

function statCard(label, value, kind) {
  const card = el("div", "stat");
  card.append(el("div", "label", label), el("div", `value ${kind}`, value));
  return card;
}

function renderOverview() {
  const grid = document.getElementById("health-grid");
  clear(grid);
  const store = loadStore();
  const katalog = activeCatalog();
  const codes = iterCodes(katalog);
  const catalogValue = loadError
    ? "gagal dimuat"
    : `${(katalog && katalog.abteilungen ? katalog.abteilungen.length : 0)} Abteilung`;
  const catalogKind = loadError ? "bad" : "ok";
  [
    ["Mac API", "offline", "bad"],
    ["BLok live", "tidak tersedia", "bad"],
    ["Katalog", catalogValue, catalogKind],
    ["Kode / kondisi", loadError ? "—" : `${codes.length} / ${conditionCount(katalog)}`, catalogKind],
    ["Catatan browser", String(store.logs.length), "ok"],
    ["Draf browser", String(store.drafts.length), "ok"],
    ["Telegram", "offline", "bad"],
    ["WhatsApp", "offline", "bad"],
  ].forEach(([label, value, kind]) => grid.append(statCard(label, value, kind)));

  const feed = document.getElementById("overview-logs");
  clear(feed);
  const recent = [...store.logs].reverse().slice(0, 8);
  if (!recent.length) {
    feed.append(el("div", "feed-item", "Belum ada catatan di browser ini."));
    return;
  }
  recent.forEach((row) => {
    const item = el("div", "feed-item");
    item.append(el("div", "meta", `${row.date} · ${row.source} · ${row.created_at}`));
    item.append(document.createTextNode(row.content));
    feed.append(item);
  });
}

function logsFor(date) {
  return loadStore().logs.filter((row) => row.date === date);
}

function draftFor(date) {
  return loadStore().drafts.find((row) => row.date === date) || null;
}

function appendComposer(text) {
  const box = document.getElementById("hari-composer");
  const sentence = text.trim();
  if (!sentence) return;
  const current = box.value;
  if (!current.trim()) box.value = sentence;
  else if (current.endsWith("\n")) box.value = current + sentence;
  else box.value = `${current}\n${sentence}`;
  rememberComposer();
  box.focus();
}

function rememberComposer() {
  if (!hariDate) return;
  const store = loadStore();
  const text = document.getElementById("hari-composer").value;
  if (text) store.composers[hariDate] = text.slice(0, MAX_TEXT);
  else delete store.composers[hariDate];
  saveStore(store);
}

function paintDuration() {
  const start = document.getElementById("hari-start").value;
  const end = document.getElementById("hari-end").value;
  const label = clockLabel(start, end);
  document.getElementById("hari-duration").textContent = label ? `Durasi: ${label}` : "Durasi: —";
}

function syncHariParts(iso) {
  const date = parseIso(iso);
  document.getElementById("hari-month").value = String(date.getMonth() + 1);
  const yearSel = document.getElementById("hari-year");
  const year = String(date.getFullYear());
  if (![...yearSel.options].some((opt) => opt.value === year)) {
    yearSel.append(new Option(year, year));
  }
  yearSel.value = year;
  const names = `${WEEKDAY_ID[date.getDay() === 0 ? 6 : date.getDay() - 1]} · ${WEEKDAY_DE[date.getDay() === 0 ? 6 : date.getDay() - 1]}`;
  document.getElementById("hari-weekday").textContent = names;
}

function rememberHours() {
  if (!hariDate) return;
  hourDrafts.set(hariDate, {
    start: document.getElementById("hari-start").value,
    end: document.getElementById("hari-end").value,
    day_type: document.getElementById("hari-type").value,
  });
}

function applyHours(date) {
  const dirty = hourDrafts.get(date);
  const found = shiftRecord(date).record;
  const start = dirty ? dirty.start : (found && found.start) || "";
  const end = dirty ? dirty.end : (found && found.end) || "";
  const dayType = dirty ? dirty.day_type : (found && found.day_type) || "arbeit";
  document.getElementById("hari-start").value = start;
  document.getElementById("hari-end").value = end;
  document.getElementById("hari-type").value = DAY_TYPES.has(dayType) ? dayType : "arbeit";
  paintDuration();
}

function renderPhrases(groups) {
  const root = document.getElementById("hari-phrases");
  clear(root);
  if (!groups.length) {
    root.append(el("p", "hint", loadError ? "Katalog tidak terbaca." : "Tidak ada frasa katalog untuk tanggal ini."));
    return;
  }
  const anyToday = groups.some((group) => group.forDay);
  groups.forEach((group, index) => {
    const block = document.createElement("details");
    block.className = group.forDay ? "phrase-group is-today" : "phrase-group";
    block.open = group.forDay || (!anyToday && index === 0);
    const title = el("summary", "phrase-group-title");
    title.append(el("span", "sym", group.symbol), el("span", "phrase-name", `${group.code} — ${group.name_de}`));
    if (group.forDay) title.append(el("span", "phrase-today", "hari ini"));
    const row = el("div", "phrase-row");
    group.buttons.forEach((button) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "phrase-btn";
      chip.title = button.text;
      chip.append(el("span", "sym", group.symbol), el("span", "", button.label));
      chip.addEventListener("click", () => appendComposer(button.text));
      row.append(chip);
    });
    block.append(title, row);
    root.append(block);
  });
}

function renderThumbs(date) {
  const root = document.getElementById("hari-thumbs");
  clear(root);
  const photos = loadStore().photos.filter((item) => item.date === date);
  if (!photos.length) {
    root.append(el("p", "hint hari-photo-empty", "Belum ada foto di browser ini."));
    return;
  }
  photos.forEach((item) => {
    const card = el("div", "hari-thumb");
    const src = safeImageUrl(item.dataUrl);
    if (src) {
      const img = document.createElement("img");
      img.alt = item.name;
      img.src = src;
      card.append(img);
    }
    card.title = item.name || "";
    card.append(el("span", "", item.status || "di browser, bukan BLok"));
    root.append(card);
  });
}

function renderPreview(date) {
  const draft = draftFor(date);
  const box = document.getElementById("hari-draft-text");
  const empty = document.getElementById("hari-preview-empty");
  if (!draft) {
    box.textContent = "Belum ada draf lokal untuk tanggal ini.";
    empty.hidden = false;
    empty.textContent = "Belum ada draf untuk tanggal ini. Ini bukan isi BLok.";
    return;
  }
  empty.hidden = true;
  const lines = [
    `Status: ${draft.status}`,
    "Sumber: browser ini",
    "BLok: tidak diisi",
    draft.hours ? `Zeit: ${draft.hours}` : "Zeit: —",
    "",
    draft.taetigkeiten || "(kosong)",
  ];
  box.textContent = lines.join("\n");
}

function renderLogs(date) {
  const root = document.getElementById("hari-logs");
  clear(root);
  const rows = logsFor(date);
  if (!rows.length) {
    root.append(el("div", "feed-item", "Belum ada catatan untuk hari ini."));
    return;
  }
  rows.forEach((row) => {
    const item = el("div", "feed-item");
    const meta = el("div", "meta", `${row.created_at} · ${row.source}`);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "ghost";
    remove.textContent = "Hapus";
    remove.addEventListener("click", () => {
      const store = loadStore();
      store.logs = store.logs.filter((item) => item.id !== row.id);
      saveStore(store);
      renderHari();
      renderOverview();
    });
    meta.append(" ");
    meta.append(remove);
    item.append(meta, document.createTextNode(row.content));
    root.append(item);
  });
}

function renderHari() {
  if (!hariDate) hariDate = document.getElementById("hari-date").value || isoFromDate(new Date());
  document.getElementById("hari-date").value = hariDate;
  syncHariParts(hariDate);
  applyHours(hariDate);
  const dayType = document.getElementById("hari-type").value;
  const detail = document.getElementById("hari-banner-detail");
  const title = document.getElementById("hari-banner-title");
  title.textContent = "Mac offline";
  detail.textContent = dayType === "frei"
    ? "Hari libur tidak diisi ke BLok. Catatan tetap di browser ini."
    : "Catatan dan draf disimpan di browser ini. Isi BLok live tidak dijalankan.";
  renderLogs(hariDate);
  document.getElementById("hari-composer").value = loadStore().composers[hariDate] || "";
  renderPhrases(phraseGroups(activeCatalog(), dayCodes(hariDate)));
  renderThumbs(hariDate);
  renderPreview(hariDate);
  document.getElementById("hari-live").disabled = true;
}

function addTextList(parent, title, items) {
  parent.append(el("p", "hint", title));
  const list = el("ul", "cmd-list");
  if (!items.length) list.append(el("li", "", "—"));
  items.forEach((text) => list.append(el("li", "", text)));
  parent.append(list);
}

function renderKatalog() {
  const view = document.getElementById("katalog-view");
  clear(view);
  const katalog = activeCatalog();
  const store = loadStore();
  if (!katalog) {
    view.append(el("p", "hint", loadError || "Katalog belum dimuat."));
    return;
  }
  const note = store.catalogOverride
    ? "Frasa memakai suntingan di browser ini, bukan berkas yang terbit."
    : "Frasa memakai berkas katalog yang ikut terbit.";
  view.append(el("p", "hint", note));
  (katalog.abteilungen || []).forEach((abt) => {
    const block = el("section", "card catalog-block");
    block.append(el("h2", "", abt.blok_name || "(tanpa nama BLok)"));
    if (abt.description_de) block.append(el("p", "hint", String(abt.description_de)));
    if (abt.skip_blok) block.append(el("p", "hint", "Tidak diisi ke BLok."));
    (abt.codes || []).forEach((code) => {
      const card = el("div", "catalog-code");
      card.append(el("strong", "", `${code.code} — ${code.name_de || ""}`));
      addTextList(card, "Default", (code.default_activities_de || []).map(String));
      addTextList(card, "Templates DE", (code.templates_de || []).map(String));
      const conds = (code.conditions || []).map((cond) => {
        const label = String(cond.label_de || cond.id || "Kondisi");
        const count = Array.isArray(cond.texts_de) ? cond.texts_de.length : 0;
        return `${label} (${count} kalimat)`;
      });
      addTextList(card, "Conditions", conds);
      block.append(card);
    });
    view.append(block);
  });
  const editor = document.getElementById("katalog-editor");
  if (document.activeElement !== editor) {
    editor.value = JSON.stringify(katalog, null, 2);
  }
}

function renderShiftTable() {
  const tbody = document.querySelector("#shifts-table tbody");
  clear(tbody);
  const rows = mergedShiftRows();
  if (!rows.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.textContent = "Tidak ada baris jadwal.";
    tr.append(td);
    tbody.append(tr);
    return;
  }
  rows.forEach((row) => {
    const tr = document.createElement("tr");
    [row.date, row.day_type, row.start || "", row.end || "", (row.tags || []).join(", "), row.source].forEach((value) => {
      tr.append(el("td", "", value));
    });
    const action = document.createElement("td");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "danger";
    remove.textContent = "Hapus";
    remove.addEventListener("click", () => deleteShift(row.date));
    action.append(remove);
    tr.append(action);
    tbody.append(tr);
  });
}

function renderJadwal() {
  renderShiftTable();
  const editor = document.getElementById("shifts-json-editor");
  editor.value = sampleDoc ? JSON.stringify(sampleDoc, null, 2) : loadError || "";
}

function deleteShift(date) {
  if (!isIsoDate(date)) return;
  const store = loadStore();
  delete store.shifts[date];
  if (sampleByDate.has(date)) store.tombstones[date] = true;
  saveStore(store);
  hourDrafts.delete(date);
  setMsg("shift-msg", `Shift ${date} disembunyikan di browser ini.`, true);
  renderShiftTable();
  if (hariDate === date) renderHari();
}

function renderSekolah() {
  const root = document.getElementById("school-content");
  clear(root);
  const katalog = activeCatalog();
  if (!katalog) {
    root.append(el("p", "hint", loadError || "Katalog belum dimuat."));
    return;
  }
  const abteilungen = (katalog.abteilungen || []).filter((abt) => {
    if (abt.blok_name === "Berufsschule") return true;
    return (abt.codes || []).some((code) => code.code === "Schule");
  });
  root.append(el("p", "hint", "Abteilung sekolah dari katalog yang ikut terbit. Teks hanya dibaca."));
  if (!abteilungen.length) {
    root.append(el("p", "hint", "Tidak ada Abteilung Schule di katalog."));
    return;
  }
  abteilungen.forEach((abt) => {
    root.append(el("h2", "", abt.blok_name || "Schule"));
    if (abt.description_de) root.append(el("p", "hint", String(abt.description_de)));
    (abt.codes || []).forEach((code) => {
      const card = el("div", "card");
      card.append(el("strong", "", `${code.code} — ${code.name_de || ""}`));
      card.append(el("div", "meta", `Lernfeld: ${code.lernfeld || "-"}`));
      addTextList(card, "Default", (code.default_activities_de || []).map(String));
      addTextList(card, "Templates DE", (code.templates_de || []).map(String));
      (code.conditions || []).forEach((cond) => {
        const when = cond.when || {};
        const line = `${cond.id || ""} — ${cond.label_de || ""} · day_type=${when.day_type || "any"} · weekday=${when.weekday || "any"} · time_band=${when.time_band || "any"}`;
        card.append(el("p", "meta", line));
        (cond.texts_de || []).forEach((text) => card.append(el("p", "", String(text))));
      });
      root.append(card);
    });
  });
}

function renderBots() {
  const tg = document.getElementById("bot-telegram");
  const wa = document.getElementById("bot-whatsapp");
  clear(tg);
  clear(wa);
  tg.append(el("h2", "", "Telegram"));
  tg.append(el("div", "meta", "Proses: offline · Token: tidak ada di aplikasi ini"));
  tg.append(el("p", "hint", "Bot hanya jalan di worker Mac. Dari halaman ini tidak ada pesan yang terkirim."));
  tg.append(el("p", "hint", "Perintah yang dikenal worker, untuk referensi"));
  const commands = el("ul", "cmd-list");
  TG_COMMANDS.forEach(([command, description]) => {
    commands.append(el("li", "", `/${command} — ${description}`));
  });
  tg.append(commands);
  tg.append(el("p", "hint", "Tombol menu di chat"));
  const buttons = el("ul", "cmd-list");
  TG_BUTTONS.forEach((label) => buttons.append(el("li", "", label)));
  tg.append(buttons);

  wa.append(el("h2", "", "WhatsApp"));
  wa.append(el("div", "meta", "WAHA: tidak terjangkau · Allowlist: tidak dibaca dari sini"));
  wa.append(el("p", "hint", "Gateway WhatsApp ada di Mac. Mac mati, jadi tidak ada sesi yang bisa dikontrol dari dashboard ini."));
  wa.append(el("p", "hint", "Tidak ada nomor, token, atau kata sandi yang disimpan di halaman ini."));
}

function gotoHari(iso) {
  if (!isIsoDate(iso)) return;
  rememberComposer();
  rememberHours();
  hariDate = iso;
  document.getElementById("hari-date").value = iso;
  renderHari();
}

function saveHours() {
  const date = hariDate;
  const dayType = normalizeDayType(document.getElementById("hari-type").value);
  const start = document.getElementById("hari-start").value;
  const end = document.getElementById("hari-end").value;
  if (!isIsoDate(date) || !dayType) {
    setMsg("hari-msg", "Tanggal atau jenis hari tidak valid.", false);
    return;
  }
  if ((start && !isHhmm(start)) || (end && !isHhmm(end))) {
    setMsg("hari-msg", "Jam harus HH:MM.", false);
    return;
  }
  const store = loadStore();
  const previous = shiftRecord(date).record;
  store.shifts[date] = {
    date,
    day_type: dayType,
    start,
    end,
    tags: previous && Array.isArray(previous.tags) ? previous.tags : [],
    segments: previous && Array.isArray(previous.segments) ? normalizeSegments(previous.segments) : [],
  };
  delete store.tombstones[date];
  saveStore(store);
  hourDrafts.delete(date);
  setMsg("hari-msg", `Jam ${date} tersimpan di browser ini. Belum dikirim ke mana pun.`, true);
  renderHari();
}

function saveLog() {
  const text = document.getElementById("hari-composer").value.trim();
  if (!text) {
    setMsg("hari-msg", "Tulis catatan atau pilih frasa dulu.", false);
    return;
  }
  const store = loadStore();
  store.logs.push({
    id: uid(),
    date: hariDate,
    content: text.slice(0, MAX_TEXT),
    source: "browser",
    created_at: new Date().toISOString(),
  });
  store.logs = store.logs.slice(-MAX_LOGS);
  delete store.composers[hariDate];
  saveStore(store);
  document.getElementById("hari-composer").value = "";
  setMsg("hari-msg", "Log tersimpan di browser ini.", true);
  renderHari();
  renderOverview();
}

function saveDraft() {
  const pending = document.getElementById("hari-composer").value.trim();
  const saved = logsFor(hariDate).map((row) => row.content).join("\n\n");
  if (!saved) {
    setMsg("hari-msg", pending
      ? "Teks di kotak belum disimpan. Klik Simpan log dulu."
      : "Belum ada log untuk tanggal ini.", false);
    return;
  }
  const dayType = normalizeDayType(document.getElementById("hari-type").value) || "arbeit";
  const start = document.getElementById("hari-start").value;
  const end = document.getElementById("hari-end").value;
  const duration = clockLabel(start, end);
  const hours = start && end ? `${start}–${end}${duration ? ` (${duration})` : ""}` : "";
  const status = dayType === "frei" ? "tersimpan (libur, tidak diisi BLok)" : "tersimpan";
  const store = loadStore();
  const next = {
    date: hariDate,
    status,
    taetigkeiten: saved.slice(0, MAX_TEXT),
    hours,
    day_type: dayType,
    created_at: new Date().toISOString(),
  };
  const index = store.drafts.findIndex((row) => row.date === hariDate);
  if (index >= 0) store.drafts[index] = next;
  else store.drafts.push(next);
  saveStore(store);
  const extra = pending ? " Teks di kotak belum masuk draf." : "";
  setMsg("hari-msg", `Draf lokal ${status}. BLok tidak diisi.${extra}`, true);
  renderHari();
  renderOverview();
}

function explainDryRun() {
  setMsg("hari-msg", "Dry-run tidak dijalankan. HTML BLok dibuat worker di Mac, dan Mac offline. Draf di panel kanan tetap lokal dan belum masuk BLok.", false);
  renderPreview(hariDate);
}

function explainLive() {
  document.getElementById("hari-live").disabled = true;
  setMsg("hari-msg", "Isi BLok live tidak dijalankan. Worker berkredensial tidak terhubung. Tidak ada laporan yang dikirim.", false);
}

function hidePhotoConfirm() {
  pendingPhoto = null;
  const box = document.getElementById("hari-photo-confirm");
  box.hidden = true;
  box.classList.add("hidden");
  const img = document.getElementById("hari-photo-preview");
  img.removeAttribute("src");
  document.getElementById("hari-photo-attach").disabled = false;
  document.getElementById("hari-photo-cancel").disabled = false;
}

function showPhotoConfirm(photo) {
  pendingPhoto = photo;
  const box = document.getElementById("hari-photo-confirm");
  box.hidden = false;
  box.classList.remove("hidden");
  const dateEl = document.getElementById("hari-photo-date");
  const nameEl = document.getElementById("hari-photo-name");
  dateEl.textContent = photo.date;
  nameEl.textContent = photo.name;
  nameEl.title = photo.name;
  const img = document.getElementById("hari-photo-preview");
  const preview = imageDataUrl(photo.dataUrl);
  if (preview) {
    img.hidden = false;
    img.alt = "Pratinjau foto";
    img.src = preview;
  } else {
    img.hidden = true;
    img.removeAttribute("src");
  }
  document.getElementById("hari-photo-attach").disabled = false;
  document.getElementById("hari-photo-cancel").disabled = false;
  box.scrollIntoView({ block: "nearest", behavior: "smooth" });
  setMsg("hari-msg", "Pratinjau foto di atas. Belum dikirim. Konfirmasi jika gambarnya sudah benar.", true);
}

function rememberApprovedPhoto(photo, status) {
  const store = loadStore();
  const row = {
    id: uid(),
    date: photo.date,
    name: photo.name,
    dataUrl: safeImageUrl(photo.dataUrl),
    status,
  };
  store.photos.push(row);
  store.photos = store.photos.slice(-80);
  try {
    saveStore(store);
  } catch (err) {
    row.dataUrl = "";
    try {
      saveStore(store);
    } catch (inner) {
      /* The status line still tells the truth if the browser store is full. */
    }
  }
}

function onPhoto(file) {
  if (!file) return;
  const mime = photoMime(file);
  if (!mime) {
    setMsg("hari-msg", "Jenis foto tidak didukung.", false);
    return;
  }
  if (file.size > MAX_PHOTO_BYTES) {
    setMsg("hari-msg", "Gambar terlalu besar (max 15 MB).", false);
    return;
  }
  const date = document.getElementById("hari-date").value || hariDate;
  if (!isIsoDate(date)) {
    setMsg("hari-msg", "Pilih tanggal dulu.", false);
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const result = typeof reader.result === "string" ? reader.result : "";
    if (!imageDataUrl(result)) {
      setMsg("hari-msg", "Jenis foto tidak didukung.", false);
      return;
    }
    showPhotoConfirm({
      date,
      name: photoFileName(file.name),
      mime,
      dataUrl: result,
    });
  };
  reader.onerror = () => setMsg("hari-msg", "Foto tidak terbaca.", false);
  reader.readAsDataURL(file);
}

async function postDashboardJson(path, body) {
  let response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    const offline = new Error("worker-offline");
    offline.offline = true;
    throw offline;
  }
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch (err) {
    const offline = new Error("worker-offline");
    offline.offline = true;
    throw offline;
  }
  if (!response.ok || !data || typeof data !== "object" || Array.isArray(data)) {
    const offline = new Error("worker-offline");
    offline.offline = true;
    throw offline;
  }
  return data;
}

async function confirmPhotoAttach() {
  const photo = pendingPhoto;
  if (!photo || !isIsoDate(photo.date)) return;
  document.getElementById("hari-photo-attach").disabled = true;
  document.getElementById("hari-photo-cancel").disabled = true;
  const offline = offlinePhotoMessage(photo.date);
  try {
    const saved = await postDashboardJson("/dashboard/api/day/photo", {
      date: photo.date,
      filename: photo.name,
      mime_type: photo.mime || "image/jpeg",
      image_base64: photo.dataUrl,
    });
    if (!saved.id) {
      rememberApprovedPhoto(photo, "disetujui, belum terkirim");
      setMsg("hari-msg", offline, false);
      hidePhotoConfirm();
      renderThumbs(hariDate);
      return;
    }
    const uploaded = await postDashboardJson("/dashboard/api/day/photo/upload-blok", {
      date: photo.date,
      attachment_ids: [saved.id],
      bind: true,
    });
    if (photoReachedBlok(uploaded)) {
      rememberApprovedPhoto(photo, "terlampir");
      setMsg("hari-msg", `Terlampir ke hari ${photo.date}.`, true);
    } else {
      rememberApprovedPhoto(photo, "disetujui, belum terkirim");
      setMsg("hari-msg", offline, false);
    }
    hidePhotoConfirm();
    renderThumbs(hariDate);
  } catch (err) {
    rememberApprovedPhoto(photo, "disetujui, belum terkirim");
    setMsg("hari-msg", offline, false);
    hidePhotoConfirm();
    renderThumbs(hariDate);
  }
}

function saveCatalogFromEditor() {
  const raw = document.getElementById("katalog-editor").value;
  if (raw.length > MAX_CATALOG_CHARS) {
    setMsg("katalog-msg", "JSON terlalu besar untuk browser ini.", false);
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    setMsg("katalog-msg", "JSON tidak valid.", false);
    return;
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.abteilungen)) {
    setMsg("katalog-msg", "Katalog harus berisi array abteilungen.", false);
    return;
  }
  const store = loadStore();
  store.catalogOverride = parsed;
  saveStore(store);
  setMsg("katalog-msg", "Suntingan katalog tersimpan di browser ini. Berkas server tidak berubah.", true);
  renderKatalog();
  renderHari();
}

function resetCatalog() {
  const store = loadStore();
  store.catalogOverride = null;
  saveStore(store);
  setMsg("katalog-msg", "Suntingan browser dibuang. Frasa kembali ke berkas yang terbit.", true);
  renderKatalog();
  renderHari();
}

function upsertShiftFromForm() {
  const date = document.getElementById("sh-date").value;
  const dayType = normalizeDayType(document.getElementById("sh-type").value);
  const start = document.getElementById("sh-start").value;
  const end = document.getElementById("sh-end").value;
  const tags = document.getElementById("sh-tags").value.split(",").map((tag) => tag.trim()).filter(Boolean);
  if (!isIsoDate(date) || !dayType) {
    setMsg("shift-msg", "Tanggal wajib dan jenis harus arbeit, schule, atau frei.", false);
    return;
  }
  if (!isHhmm(start) || !isHhmm(end)) {
    setMsg("shift-msg", "Jam harus HH:MM.", false);
    return;
  }
  const store = loadStore();
  store.shifts[date] = { date, day_type: dayType, start, end, tags: normalizeTags(tags) };
  delete store.tombstones[date];
  saveStore(store);
  hourDrafts.delete(date);
  setMsg("shift-msg", `Shift ${date} tersimpan di browser ini.`, true);
  renderShiftTable();
  if (hariDate === date) renderHari();
}

function exportStore() {
  const text = JSON.stringify(loadStore(), null, 2);
  const box = document.getElementById("export-box");
  box.value = text;
  box.classList.remove("hidden");
  box.focus();
  box.select();
  const done = (copied) => {
    setMsg("overview-msg", copied
      ? "JSON disalin. Data tetap di browser ini; tempel berkas itu di perangkat lain lewat Impor."
      : "JSON ada di kotak bawah. Salin manual. Ini bukan sinkron ke server.", true);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => done(true)).catch(() => done(false));
  } else {
    done(false);
  }
}

function importStore(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result || ""));
      const store = sanitizeStore(parsed);
      saveStore(store);
      hourDrafts.clear();
      setMsg("overview-msg", `Impor selesai di browser ini: ${store.logs.length} catatan, ${store.drafts.length} draf. BLok tidak diisi.`, true);
      renderPanel(activePanel);
      renderOverview();
    } catch (err) {
      setMsg("overview-msg", "Berkas impor tidak bisa dipakai.", false);
    }
  };
  reader.readAsText(file);
}

function initHariControls() {
  const month = document.getElementById("hari-month");
  MONTHS.forEach((name, index) => month.append(new Option(name, String(index + 1))));
  const yearSel = document.getElementById("hari-year");
  const today = new Date();
  for (let year = today.getFullYear() - 2; year <= today.getFullYear() + 2; year += 1) {
    yearSel.append(new Option(String(year), String(year)));
  }
  hariDate = isoFromDate(today);
  document.getElementById("hari-date").value = hariDate;
  syncHariParts(hariDate);
}

function jumpMonth() {
  const current = parseIso(hariDate || isoFromDate(new Date()));
  const year = Number(document.getElementById("hari-year").value);
  const month = Number(document.getElementById("hari-month").value);
  gotoHari(clampIso(year, month, current.getDate()));
}

function bindEvents() {
  document.getElementById("nav").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || !button.dataset.panel) return;
    showPanel(button.dataset.panel);
  });
  document.getElementById("btn-refresh").addEventListener("click", () => {
    renderPanel(activePanel);
  });
  document.getElementById("hari-prev").addEventListener("click", () => gotoHari(shiftIso(hariDate, -1)));
  document.getElementById("hari-next").addEventListener("click", () => gotoHari(shiftIso(hariDate, 1)));
  document.getElementById("hari-date").addEventListener("change", (event) => {
    if (isIsoDate(event.target.value)) gotoHari(event.target.value);
  });
  document.getElementById("hari-month").addEventListener("change", jumpMonth);
  document.getElementById("hari-year").addEventListener("change", jumpMonth);
  ["hari-start", "hari-end", "hari-type"].forEach((id) => {
    document.getElementById(id).addEventListener("input", () => {
      rememberHours();
      paintDuration();
      if (id === "hari-type") renderHari();
    });
  });
  document.getElementById("hari-composer").addEventListener("input", rememberComposer);
  document.getElementById("hari-save-hours").addEventListener("click", saveHours);
  document.getElementById("hari-save-log").addEventListener("click", saveLog);
  document.getElementById("hari-draft").addEventListener("click", saveDraft);
  document.getElementById("hari-dry").addEventListener("click", explainDryRun);
  document.getElementById("hari-live").addEventListener("click", explainLive);
  document.getElementById("hari-photo").addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    onPhoto(file);
    event.target.value = "";
  });
  document.getElementById("hari-photo-cancel").addEventListener("click", () => {
    hidePhotoConfirm();
    setMsg("hari-msg", "Foto dibatalkan. Tidak ada yang dikirim.", true);
  });
  document.getElementById("hari-photo-attach").addEventListener("click", () => {
    confirmPhotoAttach();
  });
  document.getElementById("btn-cat-save").addEventListener("click", saveCatalogFromEditor);
  document.getElementById("btn-cat-reset").addEventListener("click", resetCatalog);
  document.getElementById("btn-cat-reload").addEventListener("click", async () => {
    try {
      const response = await fetch("./data/katalog.json", { cache: "no-store" });
      if (!response.ok) throw new Error("gagal");
      bundledCatalog = await response.json();
      loadError = "";
      setMsg("katalog-msg", "Berkas katalog dimuat ulang. Suntingan browser, jika ada, tetap dipakai sampai dibuang.", true);
      renderKatalog();
      renderHari();
    } catch (err) {
      setMsg("katalog-msg", "Berkas katalog tidak terbaca.", false);
    }
  });
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((item) => item.classList.remove("active"));
      tab.classList.add("active");
      const which = tab.dataset.shiftTab;
      document.getElementById("shifts-table-wrap").classList.toggle("hidden", which !== "table");
      document.getElementById("shifts-json-wrap").classList.toggle("hidden", which !== "json");
    });
  });
  document.getElementById("btn-shift-reload").addEventListener("click", renderShiftTable);
  document.getElementById("btn-shift-save").addEventListener("click", upsertShiftFromForm);
  document.getElementById("btn-export").addEventListener("click", exportStore);
  document.getElementById("import-file").addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    importStore(file);
    event.target.value = "";
  });
}

async function init() {
  bindEvents();
  initHariControls();
  try {
    const [catalogRes, shiftRes] = await Promise.all([
      fetch("./data/katalog.json"),
      fetch("./data/shifts.json"),
    ]);
    if (!catalogRes.ok || !shiftRes.ok) throw new Error("Berkas data tidak terbaca");
    bundledCatalog = await catalogRes.json();
    sampleDoc = await shiftRes.json();
    indexSamples();
  } catch (err) {
    loadError = "Katalog atau jadwal contoh tidak terbaca.";
  }
  showPanel("overview");
}

init();
