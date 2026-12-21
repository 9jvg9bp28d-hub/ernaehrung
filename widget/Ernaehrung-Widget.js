// Ernährungs-App Widget für iOS Scriptable
// Unterstützt: Home-Bildschirm Medium (4x2), Small (2x2) sowie Sperrbildschirm (Rectangular, Inline, Circular)
// Öffnet beim Antippen direkt die Ernährungs-App im Reiter „Häufig“.

const STAND_URL = "https://raw.githubusercontent.com/9jvg9bp28d-hub/ernaehrung/daten/stand.enc.json";
const APP_URL = "https://9jvg9bp28d-hub.github.io/ernaehrung/#haeufig";

const KC_PW = "ernaehrung_passphrase";
const KC_KEY = "ernaehrung_stand_key_b64";
const KC_SALT = "ernaehrung_stand_salt";
const KC_ITER = "ernaehrung_stand_iter";
const CACHE_FILE = "ernaehrung-stand-cache.enc.json";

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

function dataToAscii(data) {
  const bytes = data.getBytes();
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

function readCachedEnv() {
  try {
    const fm = FileManager.local();
    const p = getCachePath();
    if (!fm.fileExists(p)) return null;
    return JSON.parse(dataToAscii(fm.read(p)));
  } catch (_) {
    return null;
  }
}

function writeCachedEnv(rawText) {
  try {
    const fm = FileManager.local();
    fm.writeString(getCachePath(), rawText);
  } catch (_) {}
}

function clearKeyCache() {
  for (const k of [KC_KEY, KC_SALT, KC_ITER]) {
    if (Keychain.contains(k)) Keychain.remove(k);
  }
}

async function fetchStandEnv() {
  try {
    const req = new Request(`${STAND_URL}?t=${Date.now()}`);
    req.timeoutInterval = 10;
    const raw = dataToAscii(await req.load());
    const env = JSON.parse(raw);
    if (!env || !env.ct || !env.iv || !env.salt) throw new Error("Ungültiges Format");
    writeCachedEnv(raw);
    return { env, offline: false };
  } catch (err) {
    const cached = readCachedEnv();
    if (cached) return { env: cached, offline: true };
    throw err;
  }
}

function b64ToByteArray(str, label, offline) {
  const raw = String(str || "");
  let clean = raw.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  while (clean.length % 4 !== 0) clean += "=";
  const d = Data.fromBase64String(clean);
  if (!d) {
    const bad = [];
    for (let i = 0; i < raw.length && bad.length < 8; i++) {
      const ch = raw[i];
      if (!/[A-Za-z0-9+/=]/.test(ch)) bad.push(i + ":" + raw.charCodeAt(i));
    }
    throw new Error("BadB64 " + (label || "?") + " off=" + (offline ? 1 : 0) + " len=" + raw.length + " h=" + raw.slice(0, 6) + " t=" + raw.slice(-6) + " bad=" + bad.join(","));
  }
  return d.getBytes();
}

async function decryptStandEnv(env, passphrase, offline) {
  const iter = Number(env.iter || 100000);
  let cachedKeyBytes = null;
  if (
    Keychain.contains(KC_KEY) &&
    Keychain.contains(KC_SALT) &&
    Keychain.contains(KC_ITER) &&
    Keychain.get(KC_SALT) === env.salt &&
    Number(Keychain.get(KC_ITER)) === iter
  ) {
    try {
      cachedKeyBytes = b64ToByteArray(Keychain.get(KC_KEY));
    } catch (_) {
      cachedKeyBytes = null;
    }
  }

  const saltBytes = b64ToByteArray(env.salt, "salt", offline);
  const ivBytes = b64ToByteArray(env.iv, "iv", offline);
  const ctBytes = b64ToByteArray(env.ct, "ct", offline);

  const wv = new WebView();
  await wv.loadHTML("<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>", "https://9jvg9bp28d-hub.github.io/");

  const payload = JSON.stringify({
    salt: saltBytes,
    iv: ivBytes,
    ct: ctBytes,
    iter,
    pw: cachedKeyBytes ? "" : passphrase,
    cachedKey: cachedKeyBytes || null
  });

  const js = `
    (async () => {
      let step = "start";
      try {
        const input = ${payload};
        if (!crypto || !crypto.subtle) throw new Error("crypto.subtle fehlt");
        const h6 = async (bytes) => {
          const buf = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
          return Array.from(buf.slice(0, 3)).map((b) => b.toString(16).padStart(2, "0")).join("");
        };
        let key;
        let outRawKey = input.cachedKey;
        if (input.cachedKey) {
          step = "import-cached-key";
          key = await crypto.subtle.importKey("raw", new Uint8Array(input.cachedKey), { name: "AES-GCM" }, false, ["decrypt"]);
        } else {
          step = "import-pw";
          const baseKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(input.pw), "PBKDF2", false, ["deriveKey"]);
          step = "derive-key";
          key = await crypto.subtle.deriveKey(
            { name: "PBKDF2", salt: new Uint8Array(input.salt), iterations: input.iter, hash: "SHA-256" },
            baseKey,
            { name: "AES-GCM", length: 256 },
            true,
            ["decrypt"]
          );
          step = "export-key";
          outRawKey = Array.from(new Uint8Array(await crypto.subtle.exportKey("raw", key)));
        }
        step = "decrypt";
        const ivU8 = new Uint8Array(input.iv);
        const ctU8 = new Uint8Array(input.ct);
        let pt;
        try {
          pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: ivU8 }, key, ctU8);
        } catch (decErr) {
          const pwH = input.pw ? await h6(new TextEncoder().encode(input.pw)) : "cache";
          const keyH = outRawKey ? await h6(new Uint8Array(outRawKey)) : "?";
          const ctH = await h6(ctU8);
          throw new Error(String(decErr && decErr.message || decErr) + " | pw=" + pwH + " key=" + keyH + " ct=" + ctH + " len=" + ctU8.length);
        }
        step = "parse";
        const text = new TextDecoder().decode(pt);
        completion(JSON.stringify({ ok: true, data: JSON.parse(text), rawKey: outRawKey }));
      } catch (e) {
        completion(JSON.stringify({ ok: false, error: "[" + step + "] " + String(e && e.message || e) }));
      }
    })();
    null;
  `;

  const resStr = await wv.evaluateJavaScript(js, true);
  const res = JSON.parse(resStr);
  if (!res.ok) {
    if (cachedKeyBytes) {
      clearKeyCache();
      return decryptStandEnv(env, passphrase, offline);
    }
    const extra = " off=" + (offline ? "1" : "0") + " ct0=" + String(env.ct || "").slice(0, 6);
    throw new Error((res.error || "Entschlüsselung fehlgeschlagen") + extra);
  }
  if (!cachedKeyBytes && res.rawKey) {
    Keychain.set(KC_KEY, Data.fromBytes(res.rawKey).toBase64String());
    Keychain.set(KC_SALT, env.salt);
    Keychain.set(KC_ITER, String(iter));
  }
  return res.data;
}

// Rollierende 7 Tage wie in der App (weekBudget): 6 Vortage + heute, ungetrackte Vortage (0) zählen als Limit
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

async function savePassphrase(pwRaw) {
  const pw = String(pwRaw || "").replace(/[\r\n]+/g, "").trim();
  if (!pw) return null;
  Keychain.set(KC_PW, pw);
  clearKeyCache();
  return pw;
}

async function promptForPassphrase() {
  const a = new Alert();
  a.title = "Passphrase eingeben";
  a.message = "Gib deine Sync-Passphrase (43 Zeichen) ein. Sie wird sicher im iPhone-Schlüsselbund gespeichert.";
  a.addSecureTextField("Passphrase", "");
  a.addAction("Speichern");
  a.addCancelAction("Abbrechen");
  const idx = await a.presentAlert();
  if (idx === -1) return null;
  return savePassphrase(a.textFieldValue(0));
}

async function importPassphraseFromFile() {
  const path = await DocumentPicker.openFile();
  if (!path) return null;
  let txt = "";
  try {
    txt = FileManager.local().readString(path);
  } catch (_) {
    txt = FileManager.iCloud().readString(path);
  }
  const pw = await savePassphrase(txt);
  const ok = new Alert();
  ok.title = pw ? "Passphrase geladen" : "Datei leer";
  ok.message = pw ? ("Länge: " + pw.length + " Zeichen (erwartet: 43).") : "Konnte keinen Text lesen.";
  ok.addAction("OK");
  await ok.presentAlert();
  return pw;
}

async function run() {
  const family = config.widgetFamily || "medium";

  if (!config.runsInWidget) {
    if (!Keychain.contains(KC_PW)) {
      const setup = new Alert();
      setup.title = "Ernährungs-Widget einrichten";
      setup.message = "Wie möchtest du deine Sync-Passphrase laden?";
      setup.addAction("Aus Datei laden (schluessel.txt)");
      setup.addAction("Manuell eingeben");
      setup.addCancelAction("Abbrechen");
      const sc = await setup.presentSheet();
      const pw = sc === 0 ? await importPassphraseFromFile() : sc === 1 ? await promptForPassphrase() : null;
      if (!pw) {
        Script.complete();
        return;
      }
    } else {
      const curLen = (Keychain.get(KC_PW) || "").length;
      const menu = new Alert();
      menu.title = "Ernährungs-Widget";
      menu.message = "Gespeicherte Passphrase: " + curLen + " Zeichen";
      menu.addAction("Vorschau Home-Widget (4×2)");
      menu.addAction("Vorschau Sperrbildschirm");
      menu.addAction("Passphrase aus Datei laden (schluessel.txt)");
      menu.addAction("Passphrase manuell eingeben");
      menu.addDestructiveAction("Key-Cache leeren");
      menu.addCancelAction("Schließen");
      const choice = await menu.presentSheet();
      if (choice === -1) {
        Script.complete();
        return;
      }
      if (choice === 2) {
        const pw = await importPassphraseFromFile();
        if (!pw) { Script.complete(); return; }
      } else if (choice === 3) {
        const pw = await promptForPassphrase();
        if (!pw) { Script.complete(); return; }
      } else if (choice === 4) {
        clearKeyCache();
        const ok = new Alert();
        ok.title = "Cache geleert";
        ok.addAction("OK");
        await ok.presentAlert();
        Script.complete();
        return;
      }
      const previewFamily = choice === 1 ? "accessoryRectangular" : "medium";
      try {
        const pw = Keychain.get(KC_PW);
        const { env, offline } = await fetchStandEnv();
        const rawData = await decryptStandEnv(env, pw, offline);
        const state = normalizeState(rawData, offline);
        const widget = buildWidgetForFamily(state, previewFamily);
        if (previewFamily === "accessoryRectangular") await widget.presentAccessoryRectangular();
        else await widget.presentMedium();
      } catch (err) {
        const w = buildErrorWidget("Sync noch nicht bereit", String(err && err.message || err), previewFamily);
        await w.presentMedium();
      }
      Script.complete();
      return;
    }
  }

  if (!Keychain.contains(KC_PW)) {
    const w = buildErrorWidget("Einrichten nötig", "Tippe Skript einmal in Scriptable an", family);
    Script.setWidget(w);
    Script.complete();
    return;
  }

  try {
    const pw = Keychain.get(KC_PW);
    const { env, offline } = await fetchStandEnv();
    const rawData = await decryptStandEnv(env, pw, offline);
    const state = normalizeState(rawData, offline);
    const widget = buildWidgetForFamily(state, family);
    if (config.runsInWidget) {
      Script.setWidget(widget);
    } else {
      await widget.presentMedium();
    }
  } catch (err) {
    const msg = String(err && err.message || err);
    const hint = msg.includes("404") || msg.includes("JSON")
      ? "In der App erst GitHub-Sync starten"
      : msg.slice(0, 70);
    const w = buildErrorWidget("Widget nicht aktualisiert", hint, family);
    if (config.runsInWidget) Script.setWidget(w);
    else await w.presentMedium();
  }
  Script.complete();
}

await run();
