/* AQRAP BANK — core.js
 * Shared by the page (app.js) and the service worker (sw.js).
 * Storage: IndexedDB — one record per transaction (scales to 100k+), plus a small key/value store.
 * Sync: Google Apps Script, batched uploads + paged downloads.
 */
(function (root) {
  'use strict';

  const DB_NAME = 'aqrap-bank';
  const KV = 'kv', TX = 'tx';
  const IS_PAGE = typeof window !== 'undefined';
  let dbp = null;

  function openDB() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(KV)) db.createObjectStore(KV);
        if (!db.objectStoreNames.contains(TX)) db.createObjectStore(TX, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).then(async db => { await migrate(db); return db; });
    return dbp;
  }
  const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const txDone = t => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });

  async function migrate(db) {   // v1 kept every transaction in one big array
    const old = await reqP(db.transaction(KV).objectStore(KV).get('tx'));
    if (!Array.isArray(old)) return;
    const t = db.transaction([KV, TX], 'readwrite');
    old.forEach(x => t.objectStore(TX).put(x));
    t.objectStore(KV).delete('tx');
    await txDone(t);
  }

  async function get(key, def) {
    const db = await openDB();
    const v = await reqP(db.transaction(KV).objectStore(KV).get(key));
    return v === undefined ? def : v;
  }
  async function set(key, val) {
    const db = await openDB();
    const t = db.transaction(KV, 'readwrite'); t.objectStore(KV).put(val, key); await txDone(t);
    return val;
  }

  /* ---------- transactions ----------
     Every transaction is its own record (source of truth). For a fast start with 100k+ rows we also keep
     a compact column-packed snapshot ('pack') + a journal of ids written since; loading = parse pack + apply journal. */
  const PACK_KEYS = ['id', 'kind', 'type', 'cents', 'reason', 'note', 'date', 'createdAt', 'updatedAt', 'deviceId', 'deviceName', 'deleted', 'deletedAt', 'purged', 'dirty', 'items', 'creditId', 'total', 'customer'];
  let txMap = null, wseqSeen = 0;

  function unpack(str) {
    const p = JSON.parse(str), K = p.keys, m = new Map();
    for (const r of p.rows) { const o = {}; for (let i = 0; i < K.length; i++) if (r[i] !== null) o[K[i]] = r[i]; m.set(o.id, o); }
    return m;
  }
  function packOf(map) {
    const rows = []; for (const t of map.values()) rows.push(PACK_KEYS.map(k => t[k] === undefined ? null : t[k]));
    return JSON.stringify({ keys: PACK_KEYS, rows });
  }
  async function loadAll() {
    const db = await openDB();
    const t = db.transaction([KV, TX]);
    const kv = t.objectStore(KV), st = t.objectStore(TX);
    const [pack, journal, wseq, count] = await Promise.all([reqP(kv.get('pack')), reqP(kv.get('journal')), reqP(kv.get('wseq')), reqP(st.count())]);
    let m = null, needPack = !pack || (journal && journal.length > 300);
    if (pack) {
      m = unpack(pack);
      const ids = [...new Set(journal || [])];
      const recs = await Promise.all(ids.map(id => reqP(st.get(id))));
      recs.forEach(r => { if (r) m.set(r.id, r); });
      if (m.size !== count) { m = null; needPack = true; }   // safety net: snapshot out of step → read everything
    }
    if (!m) {
      m = new Map((await reqP(st.getAll())).map(x => [x.id, x]));
    }
    wseqSeen = wseq || 0;
    if (needPack) schedulePack();
    return m;
  }
  async function txMapGet() { if (!txMap) txMap = await loadAll(); return txMap; }
  function invalidate() { txMap = null; }
  // has another context (the service worker) written since we loaded?
  async function changedElsewhere() { const w = await get('wseq', 0); return w !== wseqSeen; }

  async function listTx() { return [...(await txMapGet()).values()]; }
  async function getTx(id) { return (await txMapGet()).get(id); }
  async function putTx(records) {
    if (!records.length) return;
    const db = await openDB();
    const t = db.transaction([TX, KV], 'readwrite'); const st = t.objectStore(TX), kv = t.objectStore(KV);
    records.forEach(r => st.put(r));
    const jr = kv.get('journal'), wr = kv.get('wseq');
    jr.onsuccess = () => { const j = jr.result || []; records.forEach(r => j.push(r.id)); kv.put(j, 'journal'); };
    wr.onsuccess = () => { const w = (wr.result || 0) + 1; kv.put(w, 'wseq'); if (txMap) wseqSeen = w; };
    await txDone(t);
    if (txMap) records.forEach(r => txMap.set(r.id, r));
    const self_ = records.length > 500; if (self_) schedulePack();
  }
  // rebuild the compact snapshot atomically (also folds in anything another context wrote meanwhile)
  let packTimer = null;
  function schedulePack() {
    clearTimeout(packTimer);
    packTimer = setTimeout(() => {
      const run = () => writePack().catch(() => {});
      if (root.requestIdleCallback) requestIdleCallback(run, { timeout: 5000 }); else run();
    }, 1500);
  }
  async function writePack() {
    if (!txMap) return;
    const db = await openDB();
    const t = db.transaction([TX, KV], 'readwrite'); const st = t.objectStore(TX), kv = t.objectStore(KV);
    const jr = kv.get('journal');
    jr.onsuccess = () => {
      const ids = [...new Set(jr.result || [])]; let left = ids.length;
      const finish = () => { kv.put(packOf(txMap), 'pack'); kv.put([], 'journal'); };
      if (!left) return finish();
      ids.forEach(id => { const g = st.get(id); g.onsuccess = () => { const r = g.result; if (r) { const cur = txMap.get(id); if (!cur || (r.updatedAt || 0) >= (cur.updatedAt || 0)) txMap.set(id, cur ? Object.assign(cur, r) : r); } if (--left === 0) finish(); }; });
    };
    await txDone(t);
  }

  const uid = () => (root.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  const BUILTIN_REASONS = [
    { type: 'out', name: 'توصيل', icon: 'truck' },
    { type: 'out', name: 'سفر لجلب السلعة (التبضّع)', icon: 'plane' },
    { type: 'out', name: 'شراء سلعة / منتوج', icon: 'watch' },
    { type: 'out', name: 'احتياج شخصي', icon: 'user' },
    { type: 'in', name: 'مبيعات', icon: 'coins' },
    { type: 'in', name: 'رأس مال', icon: 'landmark' }
  ];
  const DEFAULT_SETTINGS = { currency: 'د.م.', deviceName: '', scriptUrl: '', syncKey: '', notify: true, push: false, appLock: false };

  async function getMeta() {
    let meta = await get('meta', null);
    if (!meta) { meta = { deviceId: uid(), lastRev: 0, lastSyncAt: 0, lastError: '' }; await set('meta', meta); }
    return meta;
  }
  async function getSettings() { return Object.assign({}, DEFAULT_SETTINGS, await get('settings', {})); }
  async function saveSettings(patch) { const s = Object.assign(await getSettings(), patch); await set('settings', s); return s; }

  function balanceOf(list) {
    let b = 0;
    for (const t of list) { if (t.deleted || t.purged) continue; b += t.type === 'in' ? t.cents : -t.cents; }
    return b;
  }

  // items: [{p: productId, n: name, q: qty, u: unit price (cents), c: unit cost (cents)}]
  async function addTx({ type, cents, reason, note, date, items, creditId, total, customer, id }) {
    const [meta, s] = await Promise.all([getMeta(), getSettings()]);
    const now = Date.now();
    const t = { kind: 'tx', id: id || uid(), type, cents, reason: reason || '', note: note || '', date: date || now, createdAt: now, updatedAt: now,
      deviceId: meta.deviceId, deviceName: s.deviceName || '', deleted: false, deletedAt: 0, purged: false, dirty: true };
    if (items && items.length) t.items = items;
    if (creditId) t.creditId = creditId;
    if (total) t.total = total;
    if (customer) t.customer = customer;
    await putTx([t]);
    await touchReason(type, reason);
    return t;
  }
  async function patchTx(id, patch) {
    const cur = await getTx(id); if (!cur) return null;
    Object.assign(cur, patch, { updatedAt: Date.now(), dirty: true });   // same object: page indexes stay valid
    await putTx([cur]);
    return cur;
  }
  const softDelete = id => patchTx(id, { deleted: true, deletedAt: Date.now() });
  const restore = id => patchTx(id, { deleted: false, deletedAt: 0 });
  async function purge(id) {   // keep only a tombstone so other phones remove it too
    const t = await getTx(id); if (!t) return null;
    const tomb = { kind: 'tx', id: t.id, date: t.date, purged: true, deleted: true, updatedAt: Date.now(), dirty: true };
    await putTx([tomb]);
    return tomb;
  }
  async function markAllDirty() {
    const all = await listTx();
    all.forEach(t => { t.dirty = true; });
    await putTx(all);
    for (const col of Object.values(COLS)) { const arr = await get(col, []); arr.forEach(r => { r.dirty = true; }); await set(col, arr); }
  }

  /* ---------- small synced collections: catalog nodes, products, credits, stock moves (and reasons) ---------- */
  const COLS = { reason: 'reasons', node: 'nodes', product: 'products', credit: 'credits', move: 'moves' };
  async function colList(kind, withDeleted) { const a = await get(COLS[kind], []); return withDeleted ? a : a.filter(x => !x.deleted); }
  async function colPut(kind, rec) {
    const arr = await get(COLS[kind], []);
    let r = rec.id ? arr.find(x => x.id === rec.id) : null;
    if (!r) { r = { kind, id: rec.id || uid(), createdAt: Date.now() }; arr.push(r); }
    Object.assign(r, rec, { kind, updatedAt: Date.now(), dirty: true });
    await set(COLS[kind], arr);
    return r;
  }
  const colDel = (kind, id) => colPut(kind, { id, deleted: true });

  /* ---------- credits: remaining = total − payments (payments are 'in' transactions with creditId) ---------- */
  async function creditStatus() {
    const credits = await colList('credit');
    const map = await txMapGet();
    const paid = new Map();
    for (const t of map.values()) if (t.creditId && !t.deleted && !t.purged) paid.set(t.creditId, (paid.get(t.creditId) || 0) + (t.cents || 0));
    return credits.map(c => {
      const src = c.txId ? map.get(c.txId) : null;
      const cancelled = !!c.txId && (!src || src.deleted || src.purged);
      const p = paid.get(c.id) || 0, remaining = Math.max(0, (c.total || 0) - p);
      return Object.assign({}, c, { paid: p, remaining, cancelled, open: !cancelled && remaining > 0 });
    });
  }
  // credits whose reminder is due now (respects each credit's repeat interval)
  async function dueReminders() {
    const now = Date.now(), log = await get('reminded', {});
    return (await creditStatus()).filter(c => {
      if (!c.open || !c.due || c.due > now) return false;
      const last = log[c.id] || 0, every = (c.repeat || 0) * 864e5;
      return !last || (every && now - last >= every - 2 * 3600e3);
    });
  }
  async function markReminded(list) { const log = await get('reminded', {}); list.forEach(c => { log[c.id] = Date.now(); }); await set('reminded', log); }
  async function overdueCredits() { const now = Date.now(); return (await creditStatus()).filter(c => c.open && c.due && c.due <= now); }
  function describeReminders(list, s) {
    const day = 864e5, now = Date.now();
    const line = c => c.customer + ' — ' + fmt(c.remaining, s.currency) + (now - c.due > day ? ' (متأخر ' + Math.floor((now - c.due) / day) + ' يوم)' : '');
    return { title: list.length === 1 ? 'تذكير كريدي' : 'تذكير: ' + list.length + ' كريدي مستحق', body: list.slice(0, 5).map(line).join('\n') + (list.length > 5 ? '\n+' + (list.length - 5) : '') };
  }

  /* ---------- reasons ---------- */
  async function listReasons(type) {
    const recs = await get('reasons', []);
    const map = new Map();
    BUILTIN_REASONS.filter(r => !type || r.type === type).forEach(r =>
      map.set(r.type + '|' + r.name, { id: r.type + '|' + r.name, type: r.type, name: r.name, icon: r.icon, builtin: true, count: 0, lastUsed: 0 }));
    recs.filter(r => !type || r.type === type).forEach(r => {
      const base = map.get(r.id) || {};
      const m = Object.assign({}, base, r);
      if (!r.icon && base.icon) m.icon = base.icon;
      map.set(r.id, m);
    });
    return [...map.values()].filter(r => !r.deleted)
      .sort((a, b) => (b.count - a.count) || (b.lastUsed - a.lastUsed) || (a.builtin === b.builtin ? 0 : a.builtin ? -1 : 1));
  }
  async function touchReason(type, name) {
    name = (name || '').trim(); if (!name) return;
    const recs = await get('reasons', []);
    const id = type + '|' + name; const now = Date.now();
    let r = recs.find(x => x.id === id);
    if (!r) { r = { kind: 'reason', id, type, name, count: 0 }; recs.push(r); }
    r.count = (r.count || 0) + 1; r.lastUsed = now; r.updatedAt = now; r.deleted = false; r.dirty = true;
    await set('reasons', recs);
  }
  async function saveReason(type, name, icon) {
    name = (name || '').trim(); if (!name) return null;
    const recs = await get('reasons', []);
    const id = type + '|' + name;
    let r = recs.find(x => x.id === id);
    if (!r) { r = { kind: 'reason', id, type, name, count: 0, lastUsed: 0 }; recs.push(r); }
    Object.assign(r, { icon: icon || r.icon || '', deleted: false, updatedAt: Date.now(), dirty: true });
    await set('reasons', recs);
    return r;
  }
  async function removeReason(id) {
    const recs = await get('reasons', []);
    let r = recs.find(x => x.id === id);
    const [type, ...rest] = id.split('|');
    if (!r) { r = { kind: 'reason', id, type, name: rest.join('|'), count: 0 }; recs.push(r); }
    Object.assign(r, { deleted: true, updatedAt: Date.now(), dirty: true });
    await set('reasons', recs);
  }

  /* ---------- server API ---------- */
  async function api(body) {
    const s = await getSettings();
    if (!s.scriptUrl) throw new Error('المزامنة غير مفعّلة');
    const meta = await getMeta();
    const res = await fetch(s.scriptUrl, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ key: s.syncKey || '', deviceId: meta.deviceId, deviceName: s.deviceName || '' }, body))
    });
    const d = await res.json();
    if (!d.ok) throw new Error(d.error || 'server');
    return d;
  }

  /* ---------- sync (batched up, paged down) ---------- */
  const UP_BATCH = 400;
  let syncing = null;
  const strip = o => { const c = Object.assign({}, o); delete c.dirty; return c; };
  function sync(opts) {
    if (syncing) return syncing;
    syncing = doSync(opts || {}).finally(() => { syncing = null; });
    return syncing;
  }
  async function doSync({ notify = false, notifier } = {}) {
    if (!IS_PAGE) txMap = null;                 // the service worker always starts from fresh data
    const s = await getSettings();
    if (!s.scriptUrl) return { ok: false, off: true };
    const meta = await getMeta();
    const firstPull = !meta.lastRev;
    const events = []; let devices = {}, changed = 0;
    try {
      for (let round = 0; round < 500; round++) {
        const map = await txMapGet();
        const upTx = [];
        for (const t of map.values()) { if (t.dirty) { upTx.push(t); if (upTx.length >= UP_BATCH) break; } }
        const upC = [];
        if (round === 0) for (const col of Object.values(COLS)) (await get(col, [])).forEach(r => { if (r.dirty) upC.push(r); });
        const outgoing = [...upTx, ...upC].map(strip);
        const d = await api({ action: 'sync', since: meta.lastRev || 0, items: outgoing, limit: 2000 });
        devices = d.devices || devices;

        const map2 = await txMapGet();
        const colMaps = {};
        for (const [kind, col] of Object.entries(COLS)) colMaps[kind] = new Map((await get(col, [])).map(r => [r.id, r]));
        const touchedCols = new Set();
        const toPut = new Map();
        for (const it of d.items || []) {
          if (it.kind === 'tx') {
            const cur = map2.get(it.id);
            if (!cur || (it.updatedAt || 0) > (cur.updatedAt || 0)) {
              if (!firstPull && it.deviceId !== meta.deviceId) {
                if (!cur && !it.deleted) events.push({ kind: 'new', tx: it });
                else if (cur && it.deleted && !cur.deleted && !it.purged) events.push({ kind: 'deleted', tx: it });
              }
              if (cur) { for (const k of Object.keys(cur)) if (!(k in it)) delete cur[k]; Object.assign(cur, it, { dirty: false }); toPut.set(cur.id, cur); }
              else toPut.set(it.id, Object.assign({}, it, { dirty: false }));
              changed++;
            }
          } else if (colMaps[it.kind]) {
            const m = colMaps[it.kind], cur = m.get(it.id);
            if (!cur || (it.updatedAt || 0) > (cur.updatedAt || 0)) { m.set(it.id, Object.assign({}, it, { dirty: false })); touchedCols.add(it.kind); changed++; }
          }
        }
        for (const o of outgoing) {           // accepted by the server → no longer dirty (unless edited meanwhile)
          if (o.kind === 'tx') { const cur = toPut.get(o.id) || map2.get(o.id); if (cur && cur.updatedAt === o.updatedAt && cur.dirty) { cur.dirty = false; toPut.set(cur.id, cur); } }
          else if (colMaps[o.kind]) { const cur = colMaps[o.kind].get(o.id); if (cur && cur.updatedAt === o.updatedAt) { cur.dirty = false; touchedCols.add(o.kind); } }
        }
        await putTx([...toPut.values()]);
        for (const kind of touchedCols) await set(COLS[kind], [...colMaps[kind].values()]);
        meta.lastRev = d.rev || meta.lastRev;
        await set('meta', Object.assign(await getMeta(), { lastRev: meta.lastRev }));

        let moreUp = false;
        for (const t of (await txMapGet()).values()) if (t.dirty) { moreUp = true; break; }
        if (!d.more && !moreUp) break;
      }
    } catch (e) {
      await set('meta', Object.assign(await getMeta(), { lastError: String(e.message || e) }));
      return { ok: false, error: String(e.message || e), changed };
    }
    await set('meta', Object.assign(await getMeta(), { lastSyncAt: Date.now(), lastError: '' }));
    if (changed > 200) schedulePack();
    if (events.length && notify && s.notify && notifier) { try { await notifier(events, s); } catch (e) {} }
    return { ok: true, events, devices, changed };
  }

  const remoteBackup = () => api({ action: 'backup' });

  function fmt(cents, currency) {
    const v = (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return currency ? v + ' ' + currency : v;
  }
  function describeEvents(events, s) {
    const lines = events.slice(0, 5).map(e => {
      const t = e.tx; const who = t.deviceName ? ' — ' + t.deviceName : '';
      if (e.kind === 'deleted') return 'حُذفت عملية' + who;
      const q = (t.items || []).reduce((n, i) => n + i.q, 0);
      const what = t.items && t.items.length ? (t.type === 'in' ? 'بيع ' + q + ' قطعة' : 'شراء ' + q + ' قطعة') : (t.type === 'in' ? 'إيداع' : 'سحب');
      return what + ' ' + (t.type === 'in' ? '+' : '−') + fmt(t.cents, s.currency) + (t.customer ? ' · ' + t.customer : t.reason ? ' · ' + t.reason : '') + who;
    });
    if (events.length > 5) lines.push('+' + (events.length - 5) + ' عمليات أخرى');
    return { title: 'AQRAP BANK · ' + (events.length === 1 ? 'عملية جديدة' : events.length + ' تحديثات'), body: lines.join('\n') };
  }

  root.AQ = {
    get, set, uid, getMeta, getSettings, saveSettings, invalidate, changedElsewhere, writePack,
    COLS, colList, colPut, colDel, creditStatus, dueReminders, markReminded, overdueCredits, describeReminders,
    listTx, getTx, putTx, addTx, softDelete, restore, purge, markAllDirty, balanceOf,
    listReasons, touchReason, saveReason, removeReason,
    api, sync, remoteBackup, fmt, describeEvents, BUILTIN_REASONS
  };
})(self);
