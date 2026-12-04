/**
 * AQRAP BANK — Google Apps Script (مزامنة Google Drive + إشعارات Push حقيقية)
 *
 * طريقة النشر:
 * 1) https://script.google.com ← New project ← الصق هذا الملف كاملاً مكان Code.gs
 * 2) (اختياري) ضع كلمة سرّ في SECRET واكتبها في التطبيق «مفتاح المزامنة».
 * 3) Deploy ← New deployment ← Web app
 *      Execute as: Me   |   Who has access: Anyone
 * 4) وافق على الصلاحيات (Drive + الاتصال بخدمات خارجية لإرسال الإشعارات)، وانسخ الرابط الذي ينتهي بـ /exec
 * 5) الصقه في التطبيق: الإعدادات ← المزامنة والإشعارات. نفس الرابط على كل الهواتف = نفس الحساب.
 *
 * عند تعديل السكريبت: Deploy ← Manage deployments ← Edit ← Version: New version (يبقى نفس الرابط).
 *
 * التخزين: ملف JSON لكل شهر داخل مجلد «AQRAP BANK» (يتحمّل عشرات الآلاف من العمليات).
 * الإشعارات: Web Push بمعيار VAPID، التوقيع ECDSA P-256 مكتوب هنا بالكامل (لا حاجة لأي خادم آخر).
 */

const SECRET = '';                 // اختياري
const FOLDER_NAME = 'AQRAP BANK';
const PAGE = 2000;                 // أقصى عدد عناصر في كل رد

/* ===================== HTTP ===================== */
function doGet() {
  return out_({ ok: true, app: 'AQRAP BANK', rev: rev_() });
}

function doPost(e) {
  let req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return out_({ ok: false, error: 'bad_json' }); }
  if (SECRET && req.key !== SECRET) return out_({ ok: false, error: 'unauthorized' });

  // read-only / push actions do not need the write lock
  try {
    if (req.action === 'vapid') return out_({ ok: true, key: vapidKeys_().pub });
    if (req.action === 'subscribe') return out_(subscribe_(req));
    if (req.action === 'unsubscribe') return out_(unsubscribe_(req));
    if (req.action === 'testpush') return out_(testPush_(req));
    if (req.action === 'ping') return doGet();
  } catch (err) { return out_({ ok: false, error: String(err) }); }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return out_({ ok: false, error: 'busy' });
  let result, notifyFrom = null;
  try {
    if (req.action === 'sync') { result = sync_(req); if (result.pushed) notifyFrom = req.deviceId || ''; delete result.pushed; }
    else if (req.action === 'backup') result = backup_();
    else result = { ok: false, error: 'unknown_action' };
  } catch (err) {
    result = { ok: false, error: String(err) };
  } finally {
    lock.releaseLock();
  }
  if (notifyFrom !== null) { try { pushAll_(notifyFrom); } catch (err) { /* never fail a sync because of push */ } }
  return out_(result);
}

/* ===================== sync (monthly shards) ===================== */
function props_() { return PropertiesService.getScriptProperties(); }
function rev_() { return Number(props_().getProperty('rev') || 0); }

function shardOf_(it) {
  if (it.kind === 'credit') return 'credits';
  if (it.kind === 'node' || it.kind === 'product') return 'catalog';
  if ((it.kind === 'tx' || it.kind === 'move') && it.date) {
    const d = new Date(Number(it.date));
    return 'tx-' + d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2);
  }
  return 'misc';
}
function shardIndex_() { return JSON.parse(props_().getProperty('shards') || '{}'); }   // name -> {id, maxRev, n}
function saveShardIndex_(ix) { props_().setProperty('shards', JSON.stringify(ix)); }

function loadShard_(ix, name) {
  const s = ix[name];
  if (!s) return {};
  try { return JSON.parse(DriveApp.getFileById(s.id).getBlob().getDataAsString('UTF-8')); }
  catch (e) { return {}; }
}
function saveShard_(ix, name, items) {
  const body = JSON.stringify(items);
  if (ix[name]) {
    try { DriveApp.getFileById(ix[name].id).setContent(body); return; } catch (e) { /* recreate */ }
  }
  const f = folder_().createFile('AQRAP_' + name + '.json', body, MimeType.PLAIN_TEXT);
  ix[name] = Object.assign(ix[name] || {}, { id: f.getId() });
}

function sync_(req) {
  const p = props_();
  const since = Number(req.since) || 0;
  const incoming = Array.isArray(req.items) ? req.items : [];
  const limit = Math.min(Number(req.limit) || PAGE, 3000);
  let rev = rev_();

  // fast path: nothing to push, nothing new
  const seenKey = 'seen_' + (req.deviceId || '');
  if (!incoming.length && since >= rev && Date.now() - Number(p.getProperty(seenKey) || 0) < 10 * 60 * 1000) {
    return { ok: true, rev: rev, items: [], more: false };
  }

  const ix = shardIndex_();
  let pushed = false;

  // ---- write incoming, one shard at a time ----
  const byShard = {};
  incoming.forEach(function (it) {
    if (!it || !it.id || !it.kind) return;
    (byShard[shardOf_(it)] = byShard[shardOf_(it)] || []).push(it);
  });
  Object.keys(byShard).forEach(function (name) {
    const items = loadShard_(ix, name);
    let touched = false;
    byShard[name].forEach(function (it) {
      const k = it.kind + ':' + it.id;
      const cur = items[k];
      if (!cur || (Number(it.updatedAt) || 0) > (Number(cur.updatedAt) || 0)) {
        rev += 1; it.rev = rev; items[k] = it; touched = true;
        if (it.kind === 'tx') pushed = true;
      }
    });
    if (touched) {
      saveShard_(ix, name, items);
      ix[name].maxRev = rev;
      ix[name].n = Object.keys(items).length;
    }
  });

  // devices
  const devices = JSON.parse(p.getProperty('devices') || '{}');
  if (req.deviceId) {
    devices[req.deviceId] = { name: req.deviceName || '', seen: Date.now() };
    p.setProperty('devices', JSON.stringify(devices));
    p.setProperty(seenKey, String(Date.now()));
  }
  saveShardIndex_(ix);
  p.setProperty('rev', String(rev));

  // ---- read changes since `since`, only from shards that changed ----
  const out = [];
  Object.keys(ix).forEach(function (name) {
    if ((ix[name].maxRev || 0) <= since) return;
    const items = loadShard_(ix, name);
    Object.keys(items).forEach(function (k) { if (items[k].rev > since) out.push(items[k]); });
  });
  out.sort(function (a, b) { return a.rev - b.rev; });
  const more = out.length > limit;
  const page = more ? out.slice(0, limit) : out;
  return { ok: true, rev: more ? page[page.length - 1].rev : rev, more: more, items: page, devices: devices, pushed: pushed };
}

function backup_() {
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd_HH-mm');
  const dest = folder_().createFolder('BACKUP_' + stamp);
  const ix = shardIndex_();
  Object.keys(ix).forEach(function (name) {
    try { DriveApp.getFileById(ix[name].id).makeCopy('AQRAP_' + name + '.json', dest); } catch (e) {}
  });
  return { ok: true, name: dest.getName(), url: dest.getUrl() };
}
function folder_() {
  const id = props_().getProperty('folderId');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  const f = it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
  props_().setProperty('folderId', f.getId());
  return f;
}
function out_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }

/** اختياري: شغّلها مرة واحدة من المحرّر لنسخة احتياطية يومية */
function installDailyBackup() { ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(3).create(); }
function dailyBackup() { backup_(); }

/* ===================== Web Push ===================== */
function subs_() { return JSON.parse(props_().getProperty('subs') || '{}'); }            // deviceId -> {endpoint, name}
function saveSubs_(s) { props_().setProperty('subs', JSON.stringify(s)); }

function subscribe_(req) {
  if (!req.sub || !req.sub.endpoint) return { ok: false, error: 'no_subscription' };
  ensureReminderTrigger_();
  const s = subs_();
  s[req.deviceId] = { endpoint: req.sub.endpoint, name: req.deviceName || '', at: Date.now() };
  saveSubs_(s);
  return { ok: true };
}
function unsubscribe_(req) { const s = subs_(); delete s[req.deviceId]; saveSubs_(s); return { ok: true }; }

function testPush_(req) {
  const s = subs_()[req.deviceId];
  if (!s) return { ok: false, error: 'هذا الهاتف غير مشترك في الإشعارات' };
  const r = sendPush_([s.endpoint])[0];
  return { ok: r.code >= 200 && r.code < 300, code: r.code, error: r.code >= 300 ? ('push_' + r.code + ' ' + r.body) : undefined };
}

// notify every subscribed phone except the one that made the change
function pushAll_(fromDeviceId) {
  const s = subs_();
  const ids = Object.keys(s).filter(function (id) { return id !== fromDeviceId; });
  if (!ids.length) return;
  const res = sendPush_(ids.map(function (id) { return s[id].endpoint; }));
  let dirty = false;
  res.forEach(function (r, i) { if (r.code === 404 || r.code === 410) { delete s[ids[i]]; dirty = true; } });   // expired subscription
  if (dirty) saveSubs_(s);
}

// payload-less push: the phone wakes up, syncs, and shows the details itself
function sendPush_(endpoints) {
  const keys = vapidKeys_();
  const reqs = endpoints.map(function (ep) {
    return {
      url: ep, method: 'post', payload: '', muteHttpExceptions: true,
      headers: { TTL: '86400', Urgency: 'high', Authorization: 'vapid t=' + vapidJwt_(ep, keys) + ', k=' + keys.pub }
    };
  });
  return UrlFetchApp.fetchAll(reqs).map(function (r) { return { code: r.getResponseCode(), body: r.getContentText().slice(0, 200) }; });
}

function vapidJwt_(endpoint, keys) {
  const aud = endpoint.match(/^https:\/\/[^/]+/)[0];
  const cache = CacheService.getScriptCache();
  const hit = cache.get('jwt_' + aud);
  if (hit) return hit;
  let email = '';
  try { email = Session.getEffectiveUser().getEmail(); } catch (e) {}
  const header = b64url_(Utilities.newBlob(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).getBytes());
  const body = b64url_(Utilities.newBlob(JSON.stringify({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:' + (email || 'owner@aqrap.app') })).getBytes());
  const input = header + '.' + body;
  const sig = ecSign_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8), BigInt('0x' + keys.d));
  const jwt = input + '.' + b64url_(sig);
  cache.put('jwt_' + aud, jwt, 6 * 3600);
  return jwt;
}

function vapidKeys_() {
  const p = props_();
  const d = p.getProperty('vapid_d'), pub = p.getProperty('vapid_pub');
  if (d && pub) return { d: d, pub: pub };
  let k;
  do { k = bytesToBig_(randomBytes_()) % EC_N; } while (k === N0);
  const Q = ecMul_(k, [EC_GX, EC_GY]);
  const pubBytes = [4].concat(bigToBytes_(Q[0]), bigToBytes_(Q[1]));
  const keys = { d: k.toString(16), pub: b64url_(pubBytes) };
  p.setProperty('vapid_d', keys.d); p.setProperty('vapid_pub', keys.pub);
  return keys;
}

/* ===================== credit reminders =====================
   Runs every hour; at 10:00 (Morocco time) it pushes all phones if a credit is due
   (respecting each credit's repeat interval). The phone then shows who owes what. */
const REMIND_HOUR = 10, REMIND_TZ = 'Africa/Casablanca';
function ensureReminderTrigger_() {
  try {
    const has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'creditReminders'; });
    if (!has) ScriptApp.newTrigger('creditReminders').timeBased().everyHours(1).create();
  } catch (e) { /* no permission yet: run installReminders() once from the editor */ }
}
function installReminders() { ensureReminderTrigger_(); }
function creditReminders(force) {
  if (force !== true && Number(Utilities.formatDate(new Date(), REMIND_TZ, 'H')) !== REMIND_HOUR) return;
  const ix = shardIndex_();
  const credits = loadShard_(ix, 'credits');
  const p = props_(), log = JSON.parse(p.getProperty('remindLog') || '{}'), now = Date.now();
  const due = [];
  Object.keys(credits).forEach(function (k) {
    const c = credits[k];
    if (c.deleted || c.closed || !c.due || Number(c.due) > now) return;
    const last = log[c.id] || 0, every = (Number(c.repeat) || 0) * 864e5;
    if (!last || (every && now - last >= every - 2 * 3600e3)) due.push(c);
  });
  if (!due.length) return;
  due.forEach(function (c) { log[c.id] = now; });
  p.setProperty('remindLog', JSON.stringify(log));
  const s = subs_();
  const ids = Object.keys(s);
  if (ids.length) sendPush_(ids.map(function (id) { return s[id].endpoint; }));
}

/* BigInt constants (the Apps Script editor rejects the short BigInt literal syntax) */
const N0 = BigInt(0), N1 = BigInt(1), N2 = BigInt(2), N3 = BigInt(3), N4 = BigInt(4), N8 = BigInt(8);

/* ---------- ECDSA P-256 (BigInt, Jacobian coordinates) ---------- */
const EC_P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
const EC_N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const EC_GX = BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296');
const EC_GY = BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5');

function md_(a, m) { const r = a % m; return r < N0 ? r + m : r; }
function inv_(a, m) {
  let lm = N1, hm = N0, low = md_(a, m), high = m;
  while (low > N1) { const q = high / low; [lm, hm] = [hm - lm * q, lm]; [low, high] = [high - low * q, low]; }
  return md_(lm, m);
}
function jDbl_(p) {
  const X = p[0], Y = p[1], Z = p[2];
  if (Z === N0 || Y === N0) return [N0, N1, N0];
  const P = EC_P, YY = Y * Y % P, S = N4 * X * YY % P, ZZ = Z * Z % P;
  const M = N3 * md_(X - ZZ, P) * ((X + ZZ) % P) % P;          // a = -3
  const X3 = md_(M * M - N2 * S, P);
  const Y3 = md_(M * md_(S - X3, P) - N8 * YY * YY, P);
  return [X3, Y3, N2 * Y * Z % P];
}
function jAdd_(p, q) {
  if (p[2] === N0) return q; if (q[2] === N0) return p;
  const P = EC_P;
  const Z1Z1 = p[2] * p[2] % P, Z2Z2 = q[2] * q[2] % P;
  const U1 = p[0] * Z2Z2 % P, U2 = q[0] * Z1Z1 % P;
  const S1 = p[1] * q[2] % P * Z2Z2 % P, S2 = q[1] * p[2] % P * Z1Z1 % P;
  if (U1 === U2) return S1 === S2 ? jDbl_(p) : [N0, N1, N0];
  const H = md_(U2 - U1, P), R = md_(S2 - S1, P), HH = H * H % P, HHH = HH * H % P, V = U1 * HH % P;
  const X3 = md_(R * R - HHH - N2 * V, P);
  const Y3 = md_(R * md_(V - X3, P) - S1 * HHH, P);
  return [X3, Y3, H * p[2] % P * q[2] % P];
}
function ecMul_(k, pt) {
  let R = [N0, N1, N0]; const Pj = [pt[0], pt[1], N1];
  for (let i = BigInt(k.toString(2).length - 1); i >= N0; i--) {
    R = jDbl_(R);
    if ((k >> i) & N1) R = jAdd_(R, Pj);
  }
  const zi = inv_(R[2], EC_P), zi2 = zi * zi % EC_P;
  return [R[0] * zi2 % EC_P, R[1] * zi2 % EC_P * zi % EC_P];
}
function ecSign_(digestBytes, d) {
  const e = bytesToBig_(digestBytes);
  while (true) {
    const k = bytesToBig_(randomBytes_()) % EC_N;
    if (k === N0) continue;
    const r = ecMul_(k, [EC_GX, EC_GY])[0] % EC_N;
    if (r === N0) continue;
    const s = inv_(k, EC_N) * ((e + r * d) % EC_N) % EC_N;
    if (s === N0) continue;
    return bigToBytes_(r).concat(bigToBytes_(s));
  }
}
function randomBytes_() {
  const seed = Utilities.getUuid() + Utilities.getUuid() + Date.now() + Math.random();
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed, Utilities.Charset.UTF_8);
}
function bytesToBig_(bytes) { let h = ''; bytes.forEach(function (b) { h += ('0' + (b & 255).toString(16)).slice(-2); }); return BigInt('0x' + (h || '0')); }
function bigToBytes_(n) {
  let h = n.toString(16); while (h.length < 64) h = '0' + h;
  const out = []; for (let i = 0; i < 64; i += 2) { const v = parseInt(h.substr(i, 2), 16); out.push(v > 127 ? v - 256 : v); }
  return out;
}
function b64url_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ''); }
