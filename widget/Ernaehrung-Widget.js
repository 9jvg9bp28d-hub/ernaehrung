// Ernährungs-App Widget für iOS Scriptable (Daten-Hub-Version)
// Unterstützt: Home-Bildschirm Medium (4x2), Small (2x2) sowie Sperrbildschirm (Rectangular, Inline, Circular)
// Öffnet beim Antippen direkt die Ernährungs-App im Reiter „Häufig“. Liest den Tagesstand aus https://hub.ruecker-cloud.de.

const HUB_URL = "https://hub.ruecker-cloud.de";
const APP_URL = "https://9jvg9bp28d-hub.github.io/ernaehrung/#haeufig";

// Nur noch der Daten-Hub-Token liegt im iPhone-Schlüsselbund (kein Passwort, keine Verschlüsselung nötig).
const KC_TOKEN = "ernaehrung_hub_token";
const CACHE_FILE = "ernaehrung-hub-summary-cache.json";

const DEFAULT_GOALS = { kcal: 2050, p: 160, kh: 205, f: 65, b: 30, z: 50, water: 3000 };

function todayISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function fmtInt(n) {
  return Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function fmtDec(n, digits = 1) {
  const v = Number(n) || 0;
  return v.toFixed(digits).replace(".", ",");
}

function fmtLiters(ml) {
  const l = (Number(ml) || 0) / 1000;
  return fmtDec(l, l >= 10 ? 1 : 2).replace(/,00$/, ",0");
}


function getCachePath() {
  const fm = FileManager.local();
  return fm.joinPath(fm.cacheDirectory(), CACHE_FILE);
}

function readCachedState() {
  try {
    const fm = FileManager.local();
    const p = getCachePath();
    if (!fm.fileExists(p)) return null;
    return JSON.parse(fm.readString(p));
  } catch (_) {
    return null;
  }
}

function writeCachedState(obj) {
  try {
    FileManager.local().writeString(getCachePath(), JSON.stringify(obj));
  } catch (_) {}
}

// Tagesstand direkt aus dem Daten-Hub (GET /api/v1/summary/ernaehrung); offline: letzter Stand aus dem Cache.
async function fetchHubState() {
  const token = Keychain.get(KC_TOKEN);
  try {
    const req = new Request(HUB_URL + "/api/v1/summary/ernaehrung?t=" + Date.now());
    req.timeoutInterval = 10;
    req.headers = { Authorization: "Bearer " + token, Accept: "application/json" };
    const data = await req.loadJSON();
    const status = req.response && req.response.statusCode;
    if (status === 401) throw new Error("Token ungültig (401)");
    if (status === 403) throw new Error("Token ohne Berechtigung (403)");
    if (status && status >= 400) throw new Error("Hub-Fehler " + status);
    if (!data || !data.totals || !data.goals) throw new Error("Ungültiges Format");
    writeCachedState(data);
    return { data, offline: false };
  } catch (err) {
    const msg = String(err && err.message || err);
    if (/401|403|Token/.test(msg)) throw err;
    const cached = readCachedState();
    if (cached) return { data: cached, offline: true };
    throw err;
  }
}


function weekBudget7(prev6, limit, eaten) {
  limit = Number(limit) || 0;
  let sum = 0;
  for (const v of prev6) { const k = Number(v) || 0; sum += k > 0 ? k : limit; }
  const budget = Math.round(limit * 7 - sum);
  return { heuteBudget: budget, frei: Math.round(budget - (Number(eaten) || 0)) };
}

function fmtSigned(n) { return (n < 0 ? "−" : "") + fmtInt(Math.abs(n)); }

function normalizeState(rawData, offline) {
  const today = todayISO();
  const goals = Object.assign({}, DEFAULT_GOALS, rawData && rawData.goals ? rawData.goals : {});
  const isToday = rawData && rawData.day === today;
  const totals = isToday && rawData.totals
    ? rawData.totals
    : { kcal: 0, p: 0, kh: 0, f: 0, b: 0, z: 0, water: 0 };

  const kcalGoal = Number(goals.kcal) || 2050;
  const kcalCur = Math.round(Number(totals.kcal) || 0);
  const kcalRest = kcalGoal - kcalCur;

  return {
    isToday,
    offline,
    updatedHM: isToday && rawData.updatedHM ? rawData.updatedHM : null,
    kcalRest,
    kcalOver: kcalRest < 0,
    week: isToday && Array.isArray(rawData.prev6) && rawData.prev6.length === 6 ? weekBudget7(rawData.prev6, kcalGoal, kcalCur) : null,
    totals: {
      kcal: kcalCur,
      p: Math.round(Number(totals.p) || 0),
      kh: Math.round(Number(totals.kh) || 0),
      f: Math.round(Number(totals.f) || 0),
      water: Math.round(Number(totals.water) || 0)
    },
    goals: {
      kcal: Math.round(kcalGoal),
      p: Math.round(Number(goals.p) || 160),
      kh: Math.round(Number(goals.kh) || 205),
      f: Math.round(Number(goals.f) || 65),
      water: Math.round(Number(goals.water) || 3000)
    }
  };
}

function drawProgressBar(ratio, fillHex, trackHex, width = 180, height = 7) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const track = new Path();
  track.addRoundedRect(new Rect(0, 0, width, height), height / 2, height / 2);
  ctx.addPath(track);
  ctx.setFillColor(trackHex);
  ctx.fillPath();

  const clamped = Math.max(0, Math.min(1, ratio));
  const fw = Math.round(width * clamped);
  if (fw > 0) {
    const bar = new Path();
    bar.addRoundedRect(new Rect(0, 0, Math.max(height, fw), height), height / 2, height / 2);
    ctx.addPath(bar);
    ctx.setFillColor(fillHex);
    ctx.fillPath();
  }
  return ctx.getImage();
}

function buildErrorWidget(title, subtitle, family) {
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  if (family === "accessoryInline") {
    w.addText(`Ernährung: ${title}`);
    return w;
  }
  const t = w.addText(title);
  t.font = Font.semiboldSystemFont(13);
  w.addSpacer(4);
  const s = w.addText(subtitle);
  s.font = Font.systemFont(11);
  s.textOpacity = 0.7;
  return w;
}

function buildMediumWidget(state) {
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  w.backgroundColor = Color.dynamic(new Color("#FFFFFF"), new Color("#1C1C1E"));
  w.setPadding(12, 14, 12, 14);

  const textPrimary = Color.dynamic(new Color("#111111"), new Color("#F5F5F7"));
  const textSecondary = Color.dynamic(new Color("#6E6E73"), new Color("#AEAEB2"));
  const trackColor = Color.dynamic(new Color("#E5E5EA"), new Color("#3A3A3C"));
  const dividerColor = Color.dynamic(new Color("#E5E5EA"), new Color("#2C2C2E"));

  const root = w.addStack();
  root.layoutHorizontally();
  root.centerAlignContent();

  // Linke Spalte (1/3): Rest-Kalorien groß
  const left = root.addStack();
  left.layoutVertically();
  left.size = new Size(104, 0);

  const lblTop = left.addText("HEUTE");
  lblTop.font = Font.semiboldSystemFont(10);
  lblTop.textColor = textSecondary;

  left.addSpacer(4);

  const bigNum = left.addText(state.kcalOver ? `+${fmtInt(Math.abs(state.kcalRest))}` : fmtInt(state.kcalRest));
  bigNum.font = Font.boldRoundedSystemFont(30);
  bigNum.minimumScaleFactor = 0.65;
  bigNum.lineLimit = 1;
  bigNum.textColor = state.kcalOver ? new Color("#FF3B30") : textPrimary;

  const bigSub = left.addText(state.kcalOver ? "kcal über Ziel" : "kcal frei");
  bigSub.font = Font.mediumSystemFont(12);
  bigSub.textColor = state.kcalOver ? new Color("#FF3B30") : textSecondary;

  if (state.week) {
    left.addSpacer(4);
    const wk = left.addText(`7T: ${fmtSigned(state.week.frei)} frei`);
    wk.font = Font.semiboldSystemFont(11);
    wk.textColor = state.week.frei < 0 ? new Color("#FF3B30") : new Color("#34C759");
    wk.lineLimit = 1;
    wk.minimumScaleFactor = 0.8;
    left.addSpacer(8);
  } else {
    left.addSpacer(14);
  }

  const metaText = !state.isToday
    ? "Noch kein Eintrag"
    : state.offline
      ? `Offline · ${state.updatedHM || ""}`.trim()
      : `Stand ${state.updatedHM || "--:--"}`;
  const meta = left.addText(metaText);
  meta.font = Font.systemFont(10);
  meta.textColor = textSecondary;
  meta.lineLimit = 1;
  meta.minimumScaleFactor = 0.8;

  root.addSpacer(10);

  // Dezente Trennlinie
  const div = root.addStack();
  div.size = new Size(1, 118);
  div.backgroundColor = dividerColor;

  root.addSpacer(12);

  // Rechte Spalte (2/3): 5 Balken
  const right = root.addStack();
  right.layoutVertically();

  const rows = [
    {
      label: "Kalorien",
      valText: `${fmtInt(state.totals.kcal)} / ${fmtInt(state.goals.kcal)}`,
      ratio: state.goals.kcal > 0 ? state.totals.kcal / state.goals.kcal : 0,
      color: state.kcalOver ? new Color("#FF3B30") : new Color("#0A84FF")
    },
    {
      label: "Eiweiß",
      valText: `${state.totals.p} / ${state.goals.p} g`,
      ratio: state.goals.p > 0 ? state.totals.p / state.goals.p : 0,
      color: new Color("#30D158")
    },
    {
      label: "KH",
      valText: `${state.totals.kh} / ${state.goals.kh} g`,
      ratio: state.goals.kh > 0 ? state.totals.kh / state.goals.kh : 0,
      color: new Color("#FF9F0A")
    },
    {
      label: "Fett",
      valText: `${state.totals.f} / ${state.goals.f} g`,
      ratio: state.goals.f > 0 ? state.totals.f / state.goals.f : 0,
      color: new Color("#BF5AF2")
    },
    {
      label: "Wasser",
      valText: `${fmtLiters(state.totals.water)} / ${fmtLiters(state.goals.water)} l`,
      ratio: state.goals.water > 0 ? state.totals.water / state.goals.water : 0,
      color: new Color("#32ADE6")
    }
  ];

  rows.forEach((r, idx) => {
    const line = right.addStack();
    line.layoutHorizontally();
    const l = line.addText(r.label);
    l.font = Font.mediumSystemFont(11);
    l.textColor = textPrimary;
    line.addSpacer();
    const v = line.addText(r.valText);
    v.font = Font.mediumSystemFont(10.5);
    v.textColor = textSecondary;
    v.lineLimit = 1;

    right.addSpacer(2.5);

    const img = right.addImage(drawProgressBar(r.ratio, r.color, trackColor, 185, 6));
    img.imageSize = new Size(185, 6);
    img.resizable = true;

    if (idx < rows.length - 1) right.addSpacer(6);
  });

  return w;
}

function buildSmallWidget(state) {
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  w.backgroundColor = Color.dynamic(new Color("#FFFFFF"), new Color("#1C1C1E"));
  w.setPadding(12, 14, 12, 14);

  const textPrimary = Color.dynamic(new Color("#111111"), new Color("#F5F5F7"));
  const textSecondary = Color.dynamic(new Color("#6E6E73"), new Color("#AEAEB2"));

  const top = w.addText("HEUTE");
  top.font = Font.semiboldSystemFont(10);
  top.textColor = textSecondary;

  w.addSpacer(4);

  const num = w.addText(state.kcalOver ? `+${fmtInt(Math.abs(state.kcalRest))}` : fmtInt(state.kcalRest));
  num.font = Font.boldRoundedSystemFont(28);
  num.textColor = state.kcalOver ? new Color("#FF3B30") : textPrimary;

  const sub = w.addText(state.kcalOver ? "kcal über Ziel" : "kcal frei");
  sub.font = Font.mediumSystemFont(12);
  sub.textColor = state.kcalOver ? new Color("#FF3B30") : textSecondary;

  if (state.week) {
    w.addSpacer(2);
    const wk = w.addText(`7T: ${fmtSigned(state.week.frei)} frei`);
    wk.font = Font.semiboldSystemFont(11);
    wk.textColor = state.week.frei < 0 ? new Color("#FF3B30") : new Color("#34C759");
    wk.lineLimit = 1;
    w.addSpacer(6);
  } else {
    w.addSpacer(10);
  }

  const p = w.addText(`Eiweiß: ${state.totals.p} / ${state.goals.p} g`);
  p.font = Font.systemFont(11);
  p.textColor = textPrimary;

  const wa = w.addText(`Wasser: ${fmtLiters(state.totals.water)} / ${fmtLiters(state.goals.water)} l`);
  wa.font = Font.systemFont(11);
  wa.textColor = textSecondary;

  return w;
}

function buildLockRectangularWidget(state) {
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  const line1 = w.addText(
    state.kcalOver
      ? `+${fmtInt(Math.abs(state.kcalRest))} kcal über Ziel`
      : `${fmtInt(state.kcalRest)} kcal frei`
  );
  line1.font = Font.boldSystemFont(14);
  line1.lineLimit = 1;
  line1.minimumScaleFactor = 0.8;

  const line2 = w.addText(`Eiweiß ${state.totals.p} / ${state.goals.p} g`);
  line2.font = Font.systemFont(12);
  line2.lineLimit = 1;

  const line3 = w.addText(state.week
    ? `7T ${fmtSigned(state.week.frei)} frei · Wasser ${fmtLiters(state.totals.water)} l`
    : `Wasser ${fmtLiters(state.totals.water)} / ${fmtLiters(state.goals.water)} l`);
  line3.font = Font.systemFont(12);
  line3.textOpacity = 0.85;
  line3.lineLimit = 1;

  return w;
}

function buildLockInlineWidget(state) {
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  const k = state.kcalOver
    ? `+${fmtInt(Math.abs(state.kcalRest))} kcal`
    : `${fmtInt(state.kcalRest)} kcal frei`;
  w.addText(`${k}${state.week ? ` · 7T ${fmtSigned(state.week.frei)}` : ""} · E ${state.totals.p}g`);
  return w;
}

function buildLockCircularWidget(state) {
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  const n = w.addText(state.kcalOver ? `+${Math.abs(state.kcalRest)}` : `${state.kcalRest}`);
  n.font = Font.boldRoundedSystemFont(15);
  n.centerAlignText();
  n.minimumScaleFactor = 0.6;
  const s = w.addText("kcal");
  s.font = Font.systemFont(9);
  s.centerAlignText();
  s.textOpacity = 0.8;
  return w;
}

function buildWidgetForFamily(state, family) {
  switch (family) {
    case "accessoryRectangular":
      return buildLockRectangularWidget(state);
    case "accessoryInline":
      return buildLockInlineWidget(state);
    case "accessoryCircular":
      return buildLockCircularWidget(state);
    case "small":
      return buildSmallWidget(state);
    case "medium":
    default:
      return buildMediumWidget(state);
  }
}


async function saveToken(tokRaw) {
  const tok = String(tokRaw || "").replace(/\s+/g, "").trim();
  if (!tok) return null;
  Keychain.set(KC_TOKEN, tok);
  return tok;
}

async function promptForToken() {
  const a = new Alert();
  a.title = "Daten-Hub-Token eingeben";
  a.message = "Füge den Token (beginnt mit hub_) ein. Er wird nur im iPhone-Schlüsselbund gespeichert.";
  a.addSecureTextField("hub_…", "");
  a.addAction("Speichern");
  a.addCancelAction("Abbrechen");
  const idx = await a.presentAlert();
  if (idx === -1) return null;
  return saveToken(a.textFieldValue(0));
}

async function tokenFromClipboard() {
  const tok = await saveToken(Pasteboard.paste());
  const ok = new Alert();
  ok.title = tok ? "Token gespeichert" : "Zwischenablage leer";
  ok.message = tok ? ("Länge: " + tok.length + " Zeichen.") : "Kopiere zuerst den Token (hub_…).";
  ok.addAction("OK");
  await ok.presentAlert();
  return tok;
}

async function run() {
  const family = config.widgetFamily || "medium";

  if (!config.runsInWidget) {
    if (!Keychain.contains(KC_TOKEN)) {
      const setup = new Alert();
      setup.title = "Ernährungs-Widget einrichten";
      setup.message = "Das Widget liest den Tagesstand direkt aus deinem Synology Daten-Hub. Dafür brauchst du den Ernährungs-Token.";
      setup.addAction("Token aus Zwischenablage");
      setup.addAction("Token manuell eingeben");
      setup.addCancelAction("Abbrechen");
      const sc = await setup.presentSheet();
      const tok = sc === 0 ? await tokenFromClipboard() : sc === 1 ? await promptForToken() : null;
      if (!tok) {
        Script.complete();
        return;
      }
    } else {
      const curLen = (Keychain.get(KC_TOKEN) || "").length;
      const menu = new Alert();
      menu.title = "Ernährungs-Widget";
      menu.message = "Gespeicherter Hub-Token: " + curLen + " Zeichen";
      menu.addAction("Vorschau Home-Widget (4×2)");
      menu.addAction("Vorschau Sperrbildschirm");
      menu.addAction("Token aus Zwischenablage");
      menu.addAction("Token manuell eingeben");
      menu.addDestructiveAction("Token & Cache entfernen");
      menu.addCancelAction("Schließen");
      const choice = await menu.presentSheet();
      if (choice === -1) {
        Script.complete();
        return;
      }
      if (choice === 2) {
        if (!(await tokenFromClipboard())) { Script.complete(); return; }
      } else if (choice === 3) {
        if (!(await promptForToken())) { Script.complete(); return; }
      } else if (choice === 4) {
        Keychain.remove(KC_TOKEN);
        try { const fm = FileManager.local(); if (fm.fileExists(getCachePath())) fm.remove(getCachePath()); } catch (_) {}
        const ok = new Alert();
        ok.title = "Token entfernt";
        ok.addAction("OK");
        await ok.presentAlert();
        Script.complete();
        return;
      }
      const previewFamily = choice === 1 ? "accessoryRectangular" : "medium";
      try {
        const { data, offline } = await fetchHubState();
        const state = normalizeState(data, offline);
        const widget = buildWidgetForFamily(state, previewFamily);
        if (previewFamily === "accessoryRectangular") await widget.presentAccessoryRectangular();
        else await widget.presentMedium();
      } catch (err) {
        const w = buildErrorWidget("Hub nicht erreichbar", String(err && err.message || err).slice(0, 70), previewFamily);
        await w.presentMedium();
      }
      Script.complete();
      return;
    }
  }

  if (!Keychain.contains(KC_TOKEN)) {
    const w = buildErrorWidget("Einrichten nötig", "Tippe Skript einmal in Scriptable an", family);
    Script.setWidget(w);
    Script.complete();
    return;
  }

  try {
    const { data, offline } = await fetchHubState();
    const state = normalizeState(data, offline);
    const widget = buildWidgetForFamily(state, family);
    if (config.runsInWidget) {
      Script.setWidget(widget);
    } else {
      await widget.presentMedium();
    }
  } catch (err) {
    const msg = String(err && err.message || err);
    const hint = /401|403|Token/.test(msg) ? "Token im Widget-Menü neu setzen" : msg.slice(0, 70);
    const w = buildErrorWidget("Widget nicht aktualisiert", hint, family);
    if (config.runsInWidget) Script.setWidget(w);
    else await w.presentMedium();
  }
  Script.complete();
}

await run();
