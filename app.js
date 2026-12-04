/* AQRAP BANK — app.js (UI) */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LOCALE = 'ar-MA-u-nu-latn';
  const raf = () => new Promise(r => requestAnimationFrame(() => r()));
  const wait = ms => new Promise(r => setTimeout(r, ms));

  const state = {
    settings: null, meta: null, tx: [], view: 'home', filter: 'all', query: '',
    addType: 'in', reasonTab: 'out', reasonCache: { in: [], out: [] }, newIcon: 'tag', installEvt: null, swReg: null,
    reasonIcons: new Map(), shownBalance: null, justAdded: null, ap: null, img: null
  };
  const motionOK = () => document.documentElement.dataset.motion !== 'reduced' && !matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ================= helpers ================= */
  const money = c => AQ.fmt(c, '');
  const cur = () => state.settings.currency || '';
  const byDateDesc = (a, b) => (b.date - a.date) || ((b.createdAt || 0) - (a.createdAt || 0));
    const iconName = (type, reason) => state.reasonIcons.get(type + '|' + reason) || (type === 'in' ? 'in' : 'out');
  const fmtDate = (ms, opts) => new Intl.DateTimeFormat(LOCALE, opts).format(new Date(ms));
  const timeStr = ms => fmtDate(ms, { hour: '2-digit', minute: '2-digit' });
  const dayKey = ms => { const d = new Date(ms); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); };
  function dayLabel(ms) {
    const k = dayKey(ms);
    if (k === dayKey(Date.now())) return 'اليوم';
    if (k === dayKey(Date.now() - 864e5)) return 'أمس';
    return fmtDate(ms, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  function parseAmount(v) {
    v = String(v || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
      .replace(/\s/g, '').replace('٫', '.').replace(',', '.');
    const n = Number(v);
    return isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
  }
  const toLocalInput = ms => { const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const vibrate = p => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} };
  function transition(fn) {
    if (document.startViewTransition && motionOK() && !document.documentElement.classList.contains('typing')) {
      try { const vt = document.startViewTransition(fn); vt.ready.catch(() => {}); vt.finished.catch(() => {}); vt.updateCallbackDone.catch(() => {}); }
      catch (e) { fn(); }
    } else fn();
  }

  let toastTimer;
  function toast(text, opts = {}) {
    $('#toastText').textContent = text;
    $('#toastIc').innerHTML = opts.icon ? ICON(opts.icon) : '';
    const b = $('#toastAction');
    b.hidden = !opts.action;
    if (opts.action) { b.textContent = opts.action; b.onclick = () => { hideToast(); opts.onAction(); }; }
    $('#toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, opts.action ? 5000 : 2600);
  }
  const hideToast = () => $('#toast').classList.remove('show');

  function confirmDlg(title, text, okLabel = 'تأكيد', danger = false) {
    return new Promise(res => {
      $('#dlgTitle').textContent = title; $('#dlgText').textContent = text;
      const ok = $('#dlgOk'); ok.textContent = okLabel; ok.className = 'btn ' + (danger ? 'danger' : 'gold');
      $('#dialog').classList.add('show'); $('#scrim').classList.add('show');
      const done = v => { $('#dialog').classList.remove('show'); if (!openSheet) $('#scrim').classList.remove('show'); res(v); };
      ok.onclick = () => done(true); $('#dlgCancel').onclick = () => done(false);
    });
  }

  /* ================= sheets ================= */
  /* history: Android back button closes the open sheet, then walks back through settings pages */
  let sheetEntry = false, popWaiters = null;
  const whenHistoryIdle = fn => { if (popWaiters) popWaiters.push(fn); else fn(); };
  function pushSheetEntry() { whenHistoryIdle(() => { if (openSheet && !sheetEntry) { history.pushState(Object.assign({}, history.state, { sheet: 1 }), ''); sheetEntry = true; } }); }
  function dropSheetEntry() { if (!sheetEntry) return; sheetEntry = false; popWaiters = popWaiters || []; history.back(); }
  window.addEventListener('popstate', e => {
    if (popWaiters) { const w = popWaiters; popWaiters = null; w.forEach(f => f()); return; }   // our own history.back()
    if (sheetEntry) { sheetEntry = false; closeSheet(true); return; }
    if (openSheet) closeSheet(true);
    go((e.state && e.state.view) || 'home', { pop: true });
  });

  let openSheet = null, paused = [];
  $$('.sheet').forEach(el => { el.inert = true; });
  // pause decorative CSS animations through the Web Animations API: no style recalculation, so the tap frame stays light
  function pauseDecor(on) {
    if (on) {
      if (paused.length || !document.getAnimations) return;
      paused = document.getAnimations().filter(a => a.playState === 'running' && a.constructor.name === 'CSSAnimation' && a.effect && a.effect.getComputedTiming().iterations === Infinity);
      paused.forEach(a => a.pause());
    } else { paused.forEach(a => { try { a.play(); } catch (e) {} }); paused = []; }
  }
  function showSheet(id) {
    if (openSheet && openSheet !== id) { const prev = $(openSheet); prev.classList.remove('show'); prev.inert = true; }
    openSheet = id;
    const el = $(id); el.style.transform = ''; el.inert = false;
    pauseDecor(true);
    el.classList.add('show'); $('#scrim').classList.add('show');
    pushSheetEntry();
    return new Promise(r => { if (!motionOK()) return r(); let done = false; const fin = () => { if (!done) { done = true; r(); } };
      el.addEventListener('transitionend', function h(ev) { if (ev.target === el) { el.removeEventListener('transitionend', h); fin(); } }); setTimeout(fin, 450); });
  }
  function closeSheet(fromPop) {
    if (openSheet) { const el = $(openSheet); el.classList.remove('show'); el.style.transform = ''; el.inert = true; }
    openSheet = null; $('#scrim').classList.remove('show');
    setTimeout(() => { if (!openSheet) pauseDecor(false); }, 380);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (fromPop !== true) dropSheetEntry();
    if (pinResolver) { const r = pinResolver; pinResolver = null; r(null); }
  }
  $('#scrim').addEventListener('click', () => { if (!$('#dialog').classList.contains('show')) closeSheet(); });
  // drag to close: the sheet follows the finger
  $$('.sheet').forEach(sh => {
    let y0 = null, dy = 0;
    sh.addEventListener('touchstart', e => {
      if (sh.scrollTop > 0 || e.target.closest('input,textarea,.reason-chips,.keypad')) { y0 = null; return; }
      y0 = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    sh.addEventListener('touchmove', e => {
      if (y0 === null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      if (dy > 4) { sh.classList.add('dragging'); sh.style.transform = `translate3d(0, ${dy}px, 0)`; }
    }, { passive: true });
    sh.addEventListener('touchend', () => {
      if (y0 === null) return;
      sh.classList.remove('dragging');
      if (dy > 110) closeSheet(); else sh.style.transform = '';
      dy = 0;
      y0 = null;
    });
  });

  /* ================= security: PIN + biometrics ================= */
  async function sha(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));

  let pinResolver = null;
  function pinPad({ title, sub = '', length = 0, allowBio = false }) {
    return new Promise(resolve => {
      pinResolver = resolve;
      let val = '';
      const max = length || 6;
      $('#pinTitle').textContent = title; $('#pinSub').textContent = sub;
      const dots = () => { $('#pinDots').innerHTML = Array.from({ length: max }, (_, i) => `<i class="${i < val.length ? 'on' : ''}"></i>`).join(''); };
      const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', allowBio ? 'bio' : (length ? '' : 'ok'), '0', 'del'];
      $('#keypad').innerHTML = keys.map(k => {
        if (k === 'del') return `<button data-k="del" aria-label="مسح">${ICON('x')}</button>`;
        if (k === 'bio') return `<button data-k="bio" class="k-alt" aria-label="البصمة">${ICON('fingerprint')}</button>`;
        if (k === 'ok') return `<button data-k="ok" class="k-alt" aria-label="تم">${ICON('check')}</button>`;
        if (!k) return '<span></span>';
        return `<button data-k="${k}">${k}</button>`;
      }).join('');
      dots();
      $('#keypad').onclick = async e => {
        const b = e.target.closest('button'); if (!b) return;
        const k = b.dataset.k; vibrate(8);
        if (k === 'del') val = val.slice(0, -1);
        else if (k === 'bio') { if (await bioVerify()) finish('__bio__'); return; }
        else if (k === 'ok') { if (val.length >= 4) finish(val); else shake(); return; }
        else if (val.length < max) val += k;
        dots();
        if (length && val.length === length) setTimeout(() => finish(val), 140);
      };
      function finish(v) { pinResolver = null; resolve(v); }
      showSheet('#pinSheet');
    });
  }
  function shake() { const d = $('#pinDots'); d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake'); vibrate([30, 40, 30]); }

  async function setupPin() {
    const a = await pinPad({ title: 'رمز PIN جديد', sub: 'من 4 إلى 6 أرقام ثم اضغط علامة التأكيد' });
    if (!a) return false;
    const b = await pinPad({ title: 'أعد إدخال الرمز', sub: 'للتأكيد', length: a.length });
    if (!b) return false;
    if (a !== b) { closeSheet(); toast('الرمزان غير متطابقين', { icon: 'alert' }); return false; }
    const salt = b64(rnd(16));
    await AQ.set('pin', { salt, hash: await sha(salt + a), len: a.length });
    closeSheet(); toast('تم حفظ رمز PIN', { icon: 'check' });
    renderSecurity();
    return true;
  }

  async function bioAvailable() {
    try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); }
    catch (e) { return false; }
  }
  async function bioRegister() {
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge: rnd(32), rp: { name: 'AQRAP BANK', id: location.hostname },
        user: { id: rnd(16), name: 'aqrap-' + state.meta.deviceId.slice(0, 8), displayName: state.settings.deviceName || 'AQRAP BANK' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        timeout: 60000, attestation: 'none'
      }
    });
    await AQ.set('bio', { id: b64(cred.rawId) });
  }
  async function bioVerify() {
    const bio = await AQ.get('bio', null);
    if (!bio) return false;
    try {
      const a = await navigator.credentials.get({ publicKey: {
        challenge: rnd(32), rpId: location.hostname, userVerification: 'required', timeout: 60000,
        allowCredentials: [{ type: 'public-key', id: unb64(bio.id), transports: ['internal'] }] } });
      return !!a && (new Uint8Array(a.response.authenticatorData)[32] & 0x04) !== 0;
    } catch (e) { return false; }
  }
  /* PIN and biometrics are independent: either one, or both (then either works) */
  async function verifyOwner(reason, prefer) {
    const bio = await AQ.get('bio', null), pin = await AQ.get('pin', null);
    if (!bio && !pin) {
      if (await confirmDlg('لا توجد حماية', 'فعّل البصمة أو رمز PIN (أو الاثنين) من الإعدادات ← الأمان.', 'فتح الأمان')) go('set-security');
      return false;
    }
    if (bio && !(prefer === 'pin' && pin)) {
      if (await bioVerify()) return true;
      if (!pin) { toast('لم يتم التحقق بالبصمة — حاول مرة أخرى', { icon: 'fingerprint' }); return false; }
    }
    const lock = await AQ.get('pinLock', { tries: 0, until: 0 });
    if (lock.until > Date.now()) { toast('محاولات كثيرة. انتظر ' + Math.ceil((lock.until - Date.now()) / 1000) + ' ثانية', { icon: 'lock' }); return false; }
    let sub = reason || '';
    while (true) {
      const v = await pinPad({ title: 'أدخل رمز PIN', sub, length: pin.len, allowBio: !!bio });
      if (v === null) return false;
      if (v === '__bio__') { closeSheet(); return true; }
      if (await sha(pin.salt + v) === pin.hash) { await AQ.set('pinLock', { tries: 0, until: 0 }); closeSheet(); return true; }
      lock.tries++;
      if (lock.tries >= 5) { lock.until = Date.now() + 60000; lock.tries = 0; await AQ.set('pinLock', lock); closeSheet(); toast('تم القفل لمدة دقيقة', { icon: 'lock' }); return false; }
      await AQ.set('pinLock', lock); shake();
      sub = 'رمز خاطئ · بقيت ' + (5 - lock.tries) + ' محاولات';
    }
  }
  async function renderSecurity() {
    const pin = await AQ.get('pin', null), bio = await AQ.get('bio', null), avail = await bioAvailable();
    $('#pinBtn').textContent = pin ? 'تغيير' : 'تفعيل';
    $('#pinOff').hidden = !pin;
    $('#pinState').textContent = pin ? 'مفعّل' : '';
    $('#bioBtn').textContent = bio ? 'إيقاف' : avail ? 'تفعيل' : 'غير متوفر';
    $('#bioBtn').classList.toggle('danger-text', !!bio);
    $('#bioBtn').disabled = !avail && !bio;
    $('#bioState').textContent = bio ? 'مفعّلة' : '';
  }
  // removing the last protection also turns the app lock off
  async function afterProtectionRemoved() {
    if (!(await AQ.get('pin', null)) && !(await AQ.get('bio', null)) && state.settings.appLock) {
      state.settings = await AQ.saveSettings({ appLock: false }); $('#setLock').checked = false;
      toast('تم إيقاف قفل التطبيق لأنه لا توجد حماية مفعّلة', { icon: 'lock' });
    }
    renderSecurity();
  }
  $('#pinBtn').onclick = async () => {
    if (await AQ.get('pin', null) && !(await verifyOwner('تأكيد قبل تغيير الرمز'))) return;
    setupPin();
  };
  $('#pinOff').onclick = async () => {
    if (!(await verifyOwner('تأكيد إيقاف رمز PIN'))) return;
    await AQ.set('pin', null); toast('تم إيقاف رمز PIN', { icon: 'hash' }); afterProtectionRemoved();
  };
  $('#bioBtn').onclick = async () => {
    if (await AQ.get('bio', null)) {
      if (!(await verifyOwner('تأكيد إيقاف البصمة'))) return;
      await AQ.set('bio', null); toast('تم إيقاف البصمة', { icon: 'fingerprint' }); return afterProtectionRemoved();
    }
    try { await bioRegister(); toast('تم تفعيل البصمة', { icon: 'fingerprint' }); }
    catch (e) { toast('تعذّر تفعيل البصمة على هذا الجهاز', { icon: 'alert' }); }
    renderSecurity();
  };
  $('#setLock').onchange = async e => {
    if (e.target.checked && !(await AQ.get('pin', null)) && !(await AQ.get('bio', null))) {
      e.target.checked = false; toast('فعّل البصمة أو رمز PIN أولاً', { icon: 'lock' }); return;
    }
    if (!e.target.checked && !(await verifyOwner('لإيقاف القفل'))) { e.target.checked = true; return; }
    state.settings = await AQ.saveSettings({ appLock: e.target.checked });
  };
  let hiddenAt = 0;
  async function lockIfNeeded() {
    if (!state.settings.appLock) return;
    const bio = await AQ.get('bio', null), pin = await AQ.get('pin', null);
    if (!bio && !pin) return;                                   // nothing to unlock with → never lock the owner out
    document.documentElement.classList.add('lock-open');
    $('#lock').hidden = false;
    $('#unlockBio').hidden = !bio; $('#unlockPin').hidden = !pin;
    const unlock = () => { $('#lock').hidden = true; document.documentElement.classList.remove('lock-open'); };
    $('#unlockBio').onclick = async () => { if (await bioVerify()) unlock(); else if (pin) toast('لم يتم التحقق — جرّب رمز PIN', { icon: 'fingerprint' }); };
    $('#unlockPin').onclick = async () => { if (await verifyOwner('لفتح التطبيق', 'pin')) unlock(); };
    (bio ? $('#unlockBio') : $('#unlockPin')).click();         // start with the first method, the other stays one tap away
  }

  /* ================= data load & render ================= */
  async function refreshReasonIcons() {
    const all = await AQ.listReasons();
    state.reasonIcons = new Map(all.filter(r => r.icon).map(r => [r.id, r.icon]));
    state.reasonCache = { in: all.filter(r => r.type === 'in'), out: all.filter(r => r.type === 'out') };
    state.reasonStamp = (state.reasonStamp || 0) + 1;
    if (self.SHOP && SHOP.onReasons) SHOP.onReasons();
  }
  /* ================= data index (built once, updated incrementally) =================
     sorted: all live transactions newest first · months: Map(key → {key, items, inn, out, n}) · byId */
  const IDX = { sorted: [], months: new Map(), keys: [], byId: new Map(), balance: 0, ready: false };
  const HAY = new WeakMap();   // search text cache, keyed by the transaction object
  const monthKey = ms => { const d = new Date(ms); return d.getFullYear() * 12 + d.getMonth(); };
  const curMonthKey = () => monthKey(Date.now());
  function monthTotals(M) {
    let inn = 0, out = 0;
    for (const t of M.items) { if (t.deleted) continue; if (t.type === 'in') inn += t.cents; else out += t.cents; }
    M.inn = inn; M.out = out; M.n = M.items.length;
  }
  function recomputeBalance() { let b = 0; IDX.months.forEach(M => { b += M.inn - M.out; }); IDX.balance = b; }
  function reindex(list) {
    IDX.byId = new Map();
    IDX.sorted = [];
    for (const t of list) { IDX.byId.set(t.id, t); if (!t.purged) IDX.sorted.push(t); }
    IDX.sorted.sort(byDateDesc);
    IDX.months = new Map();
    for (const t of IDX.sorted) {
      const k = monthKey(t.date);
      let M = IDX.months.get(k);
      if (!M) { M = { key: k, items: [] }; IDX.months.set(k, M); }
      M.items.push(t);                                     // already newest-first
    }
    IDX.months.forEach(monthTotals);
    IDX.keys = [...IDX.months.keys()].sort((x, y) => y - x);
    recomputeBalance();
    IDX.version = (IDX.version || 0) + 1; IDX.ready = true;
  }
  function insertSorted(arr, t) {                          // binary search, newest first
    let lo = 0, hi = arr.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (byDateDesc(arr[mid], t) < 0) lo = mid + 1; else hi = mid; }
    arr.splice(lo, 0, t);
  }
  function indexAdd(t) {                                   // O(log n) instead of re-sorting 100k rows
    if (!IDX.ready) return;
    IDX.byId.set(t.id, t);
    insertSorted(IDX.sorted, t);
    const k = monthKey(t.date);
    let M = IDX.months.get(k);
    if (!M) { M = { key: k, items: [] }; IDX.months.set(k, M); IDX.keys = [...IDX.months.keys()].sort((x, y) => y - x); }
    insertSorted(M.items, t); monthTotals(M); recomputeBalance();
    IDX.version++;
  }
  function indexTouch(t) { const M = IDX.months.get(monthKey(t.date)); if (M) monthTotals(M); recomputeBalance(); IDX.version++; }
  function indexRemove(id) {
    const t = IDX.byId.get(id); if (!t) return;
    IDX.sorted = IDX.sorted.filter(x => x.id !== id);
    const M = IDX.months.get(monthKey(t.date));
    if (M) { M.items = M.items.filter(x => x.id !== id); monthTotals(M); if (!M.items.length) { IDX.months.delete(M.key); IDX.keys = IDX.keys.filter(k => k !== M.key); } }
    IDX.byId.delete(id); recomputeBalance(); IDX.version++;
  }

  async function load() {
    reindex(await AQ.listTx());
    state.meta = await AQ.getMeta();
    await refreshReasonIcons();
    render();
  }
  function refreshViews(animate) { renderHome(animate); if (state.view === 'history') renderHistory(); if (SHOP.views.includes(state.view)) SHOP.render(state.view); }
  function render() {
    renderHome();
    if (state.view === 'history') renderHistory();
    if (SHOP.views.includes(state.view)) SHOP.render(state.view);
    renderSyncPill();
  }

  function monthStats() {
    const M = IDX.months.get(curMonthKey());
    const byReason = new Map();
    if (M) for (const t of M.items) { if (t.deleted || t.type !== 'out') continue; const k = t.reason || 'بدون سبب'; byReason.set(k, (byReason.get(k) || 0) + t.cents); }
    return { inn: M ? M.inn : 0, out: M ? M.out : 0, byReason: [...byReason.entries()].sort((a, b) => b[1] - a[1]) };
  }

  function txRow(t) {
    const sign = t.type === 'in' ? '+' : '−';
    const who = state.settings.scriptUrl ? ((lastDevices[t.deviceId] || {}).name || t.deviceName || '') : '';
    const meta = [timeStr(t.date), who, t.note].filter(Boolean).join(' · ');
    const enter = state.justAdded === t.id ? ' enter' : '';
    return `<button class="tx${t.deleted ? ' deleted' : ''}${enter}" data-id="${t.id}">
      <span class="tx-ico ${t.type}">${ICON(iconName(t.type, t.reason))}</span>
      <span class="tx-main"><b>${esc(t.reason || (t.type === 'in' ? 'إيداع' : 'سحب'))}${t.deleted ? '<span class="tag-del">محذوفة</span>' : ''}${t.dirty && state.settings.scriptUrl ? '<span class="tag-pending" title="بانتظار المزامنة"></span>' : ''}</b>
      <small>${esc(meta)}</small></span>
      <span class="tx-amt ${t.type}">${sign}${money(t.cents)}</span>
    </button>`;
  }

  function setBalance(target, animate) {
    const el = $('#balance');
    el.classList.toggle('neg', target < 0);
    const paint = v => { el.innerHTML = `${v < 0 ? '−' : ''}${money(Math.abs(Math.round(v)))}<span class="cur">${esc(cur())}</span>`; };
    const from = state.shownBalance;
    state.shownBalance = target;
    if (!animate || from === null || from === target || !motionOK()) return paint(target);
    const t0 = performance.now(), dur = 750;
    const step = now => {
      const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 4);
      paint(from + (target - from) * e);
      if (p < 1 && state.shownBalance === target) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  let barsAnimated = false, snapT = 0;
  function renderHome(animateBalance) {
    if (!IDX.ready) return;
    const ms = monthStats();
    const data = { balance: IDX.balance, inn: ms.inn, out: ms.out, byReason: ms.byReason.slice(0, 5), recent: IDX.sorted.slice(0, 6) };
    paintHome(data, animateBalance);
    clearTimeout(snapT);
    snapT = setTimeout(() => AQ.set('homeSnap', Object.assign({ month: curMonthKey() }, data, { recent: data.recent.map(t => Object.assign({}, t)) })), 600);
  }
  function paintHome(ms, animateBalance) {
    setBalance(ms.balance, animateBalance);
    $('#monthIn').textContent = '+' + money(ms.inn);
    $('#monthOut').textContent = (ms.out ? '−' : '') + money(ms.out);
    const max = ms.byReason[0] ? ms.byReason[0][1] : 0;
    const bars = $('#reasonBars');
    bars.classList.toggle('anim', !barsAnimated);
    bars.innerHTML = ms.byReason.length
      ? ms.byReason.slice(0, 5).map(([name, c], i) => `<div class="bar-row">${ICON(iconName('out', name))}<span>${esc(name)}</span><span class="amt">${money(c)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.max(4, c / max * 100)}%;animation-delay:${i * 70}ms"></div></div></div>`).join('')
      : '<div class="empty">لا توجد سحوبات هذا الشهر بعد</div>';
    barsAnimated = true;
    if (IDX.ready) SHOP.homeAlerts();
    const recent = ms.recent;
    $('#recentList').innerHTML = recent.length ? recent.map(txRow).join('') : '<div class="empty">رصيدك يبدأ من 0. أضف أول إيداع</div>';
  }

  /* ================= history: one month at a time, rendered progressively ================= */
  const monthName = k => fmtDate(new Date(Math.floor(k / 12), k % 12, 1).getTime(), { month: 'long' });
  const monthLabel = k => monthName(k) + ' ' + Math.floor(k / 12);
  const CHUNK = 60;
  const feed = { list: [], pos: 0, mode: 'month', lastDay: '', lastMonth: -1, groupEl: null, dayNet: null };
  let feedObserver = null;

  function renderMonthStrip() {
    if (state.month == null || !IDX.months.has(state.month)) state.month = IDX.keys[0] ?? curMonthKey();
    const keys = IDX.keys.length ? IDX.keys : [curMonthKey()];
    let lastYear = null;
    $('#monthStrip').innerHTML = keys.map(k => {
      const M = IDX.months.get(k) || { inn: 0, out: 0, n: 0 };
      const y = Math.floor(k / 12), net = M.inn - M.out;
      const sep = lastYear !== null && y !== lastYear ? `<span class="ms-year">${y}</span>` : ''; lastYear = y;
      return `${sep}<button class="ms-chip${k === state.month ? ' active' : ''}" data-month="${k}">
        <b>${esc(monthName(k))}</b><small>${y}</small><em class="${net >= 0 ? 'pos' : 'neg'}" dir="ltr">${net >= 0 ? '+' : '−'}${compact(Math.abs(net))}</em></button>`;
    }).join('');
    const act = $('#monthStrip .ms-chip.active');
    if (act) act.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
  function compact(c) {   // 1234567 cents → 12.3k
    const v = c / 100;
    if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e4) return (v / 1e3).toFixed(1) + 'k';
    return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }
  function renderMonthSummary(list, title) {
    let inn = 0, out = 0, del = 0;
    for (const t of list) { if (t.deleted) { del++; continue; } if (t.type === 'in') inn += t.cents; else out += t.cents; }
    const net = inn - out;
    $('#monthSummary').innerHTML = `
      <div class="msum-top"><b>${esc(title)}</b><span>${list.length.toLocaleString('en-US')} عملية${del ? ` · ${del} محذوفة` : ''}</span></div>
      <div class="msum-grid">
        <div><small>الإيداع</small><b class="in" dir="ltr">+${money(inn)}</b></div>
        <div><small>السحب</small><b class="out" dir="ltr">${out ? '−' : ''}${money(out)}</b></div>
        <div><small>الصافي</small><b class="${net >= 0 ? 'in' : 'out'}" dir="ltr">${net >= 0 ? '+' : '−'}${money(Math.abs(net))}</b></div>
      </div>`;
  }
  function renderHistory() {
    const q = state.query.trim().toLowerCase();
    const f = state.filter;
    const hay = t => { let h = HAY.get(t); if (h === undefined) { h = (t.reason + ' ' + t.note + ' ' + (t.cents / 100).toFixed(2) + ' ' + (t.deviceName || '')).toLowerCase(); HAY.set(t, h); } return h; };
    const pass = t => (f === 'all' || (f === 'deleted' ? t.deleted : t.type === f)) && (!q || hay(t).includes(q));
    let list, title;
    if (q) {                                               // search runs across all months
      feed.mode = 'search'; list = IDX.sorted.filter(pass); title = `نتائج «${state.query.trim()}»`;
      $('#monthStrip').classList.add('dim');
    } else {
      feed.mode = 'month'; renderMonthStrip(); $('#monthStrip').classList.remove('dim');
      const M = IDX.months.get(state.month);
      list = M ? (f === 'all' ? M.items : M.items.filter(pass)) : [];
      title = monthLabel(state.month);
    }
    renderMonthSummary(list, title);
    feed.list = list; feed.pos = 0; feed.lastDay = ''; feed.lastMonth = -1; feed.groupEl = null;
    feed.dayNet = new Map();
    for (const t of list) { if (t.deleted) continue; const d = dayKey(t.date); feed.dayNet.set(d, (feed.dayNet.get(d) || 0) + (t.type === 'in' ? t.cents : -t.cents)); }
    const box = $('#historyList');
    box.innerHTML = list.length ? '' : '<div class="empty">لا توجد عمليات هنا</div>';
    if (list.length) appendChunk();
  }
  function appendChunk() {
    const box = $('#historyList');
    const end = Math.min(feed.list.length, feed.pos + CHUNK);
    let html = '', open = false, carry = '';             // carry = rows that continue the last day of the previous chunk
    for (let i = feed.pos; i < end; i++) {
      const t = feed.list[i], mk = monthKey(t.date), dk = dayKey(t.date);
      if (feed.mode === 'search' && mk !== feed.lastMonth) {
        if (open) { html += '</div>'; open = false; }
        html += `<div class="feed-month">${esc(monthLabel(mk))}</div>`;
        feed.lastMonth = mk; feed.lastDay = '';
      }
      if (dk !== feed.lastDay) {
        if (open) html += '</div>';
        const net = feed.dayNet.get(dk) || 0;
        html += `<div class="day-head"><b>${esc(dayLabel(t.date))}</b><span dir="ltr">${net >= 0 ? '+' : '−'}${money(Math.abs(net))}</span></div><div class="day-group">`;
        open = true; feed.lastDay = dk;
      }
      if (open) html += txRow(t); else carry += txRow(t);
    }
    if (open) html += '</div>';
    if (carry && feed.groupEl) feed.groupEl.insertAdjacentHTML('beforeend', carry);
    if (html) { box.insertAdjacentHTML('beforeend', html); feed.groupEl = box.lastElementChild; }
    feed.pos = end;
    let sentinel = $('#feedMore');
    if (feed.pos < feed.list.length) {
      if (!sentinel) { box.insertAdjacentHTML('afterend', '<div id="feedMore" class="feed-more"><span></span></div>'); sentinel = $('#feedMore'); }
      if (!feedObserver) feedObserver = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && feed.pos < feed.list.length) appendChunk(); }, { rootMargin: '900px 0px' });
      feedObserver.disconnect(); feedObserver.observe(sentinel);
    } else if (sentinel) { feedObserver && feedObserver.disconnect(); sentinel.remove(); }
  }
  $('#monthStrip').addEventListener('click', e => {
    const b = e.target.closest('[data-month]'); if (!b) return;
    const k = Number(b.dataset.month); if (k === state.month && !state.query) return;
    state.month = k; vibrate(6);
    if (state.query) { state.query = ''; $('#search').value = ''; }
    $('#historyList').classList.remove('swap'); void $('#historyList').offsetWidth; $('#historyList').classList.add('swap');
    renderHistory();
  });

  /* ================= navigation ================= */
  const isSettings = v => v === 'settings' || v.startsWith('set-');
  function go(view, opts = {}) {
    if (view === state.view) return;
    const pushed = v => isSettings(v);
    const forward = view.startsWith('set-') && !opts.pop;
    if (!opts.pop) whenHistoryIdle(() => {
      if (pushed(view)) history.pushState({ view }, ''); else history.replaceState({ view }, '');
    });
    const apply = () => {
      state.view = view;
      document.documentElement.dataset.view = view;
      $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
      $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.go === view));
      $$('.icon-btn[data-go]').forEach(t => t.classList.toggle('active', t.dataset.go === 'history' ? view === 'history' : isSettings(view)));
      if (view === 'history') renderHistory();
      if (SHOP.views.includes(view)) SHOP.render(view);
      if (view === 'home') { barsAnimated = false; renderHome(!!state.pendingSave); }
      if (isSettings(view)) renderSettingsView(view);
      window.scrollTo(0, 0);
      if (state.pendingSave && view === 'home') celebrate();
    };
    if (forward) apply(); else transition(apply);   // sub-pages use their own slide animation
  }
  document.addEventListener('click', e => {
    if (e.target.closest('[data-back]')) {
      if (history.state && history.state.view === state.view && isSettings(state.view)) history.back();
      else go('settings');
      return;
    }
    const g = e.target.closest('[data-go]'); if (g) return go(g.dataset.go);
    const a = e.target.closest('[data-add]'); if (a) return SHOP.openAdd(a.dataset.add || 'in');
    const t = e.target.closest('.tx[data-id]'); if (t) return openDetail(t.dataset.id);
  });
  $('#filters').addEventListener('click', e => {
    const b = e.target.closest('.fchip'); if (!b) return;
    state.filter = b.dataset.f; $$('#filters .fchip').forEach(x => x.classList.toggle('active', x === b)); renderHistory();
  });
  let searchT;
  $('#search').addEventListener('input', e => { clearTimeout(searchT); searchT = setTimeout(() => { state.query = e.target.value; renderHistory(); }, 180); });

  /* ================= after a save: balance counts up, card glows, row slides in ================= */
  function celebrate() {
    const type = state.pendingSave; state.pendingSave = null;
    renderSyncPill();
    const card = $('#balanceCard'); card.classList.remove('pulse-in', 'pulse-out'); void card.offsetWidth;
    card.classList.add(type === 'out' ? 'pulse-out' : 'pulse-in');
    setTimeout(() => { state.justAdded = null; }, 900);
  }

  /* ================= detail / delete ================= */
  function openDetail(id) {
    const t = IDX.byId.get(id); if (!t) return;
    const sign = t.type === 'in' ? '+' : '−';
    $('#detailBody').innerHTML = `
      <div class="detail-amt ${t.type}">${sign}${money(t.cents)} <small style="font-size:16px">${esc(cur())}</small></div>
      <div class="detail-type muted">${ICON(t.type)}${t.type === 'in' ? 'إيداع' : 'سحب'}</div>
      ${t.deleted ? `<div class="del-banner">محذوفة (مشطوبة) منذ ${esc(fmtDate(t.deletedAt || t.updatedAt, { dateStyle: 'medium', timeStyle: 'short' }))} — لا تُحسب في الرصيد</div>` : ''}
      <dl class="kv">
        <dt>${ICON(iconName(t.type, t.reason))}السبب</dt><dd>${esc(t.reason || '—')}</dd>
        <dt>${ICON('note')}الوصف</dt><dd>${esc(t.note || '—')}</dd>
        <dt>${ICON('calendar')}التاريخ</dt><dd>${esc(fmtDate(t.date, { dateStyle: 'full', timeStyle: 'short' }))}</dd>
        <dt>${ICON('device')}الجهاز</dt><dd>${esc(t.deviceName || (t.deviceId === state.meta.deviceId ? 'هذا الهاتف' : 'هاتف آخر'))}</dd>
        <dt>${ICON('hash')}المرجع</dt><dd dir="ltr" style="font-size:12px;color:var(--muted)">${esc(t.id.slice(0, 8).toUpperCase())}</dd>
      </dl>
      ${SHOP.txExtra(t)}
      ${t.deleted
        ? `<div class="row"><button class="btn ghost" id="dRestore">${ICON('restore')}استرجاع</button><button class="btn danger" id="dPurge">${ICON('trash')}حذف نهائي</button></div>`
        : `<button class="btn ghost danger-text" id="dDelete">${ICON('trash')}حذف (تبقى مشطوبة في السجل)</button>`}`;
    showSheet('#detailSheet');
    const del = $('#dDelete');
    if (del) del.onclick = async () => {
      indexTouch(await AQ.softDelete(id)); closeSheet(); await wait(150); refreshViews(true); pushChanges();
      toast('تم شطب العملية', { icon: 'trash', action: 'تراجع', onAction: async () => { indexTouch(await AQ.restore(id)); refreshViews(true); pushChanges(); } });
    };
    const rs = $('#dRestore');
    if (rs) rs.onclick = async () => { indexTouch(await AQ.restore(id)); closeSheet(); await wait(150); refreshViews(true); pushChanges(); toast('تم استرجاع العملية', { icon: 'restore' }); };
    const pg = $('#dPurge');
    if (pg) pg.onclick = async () => {
      if (!(await confirmDlg('حذف نهائي', 'ستُزال العملية من السجل في كل الهواتف المتزامنة، ولا يمكن التراجع.', 'متابعة', true))) return;
      closeSheet();
      if (!(await verifyOwner('تأكيد الحذف النهائي'))) { toast('لم يتم التحقق — لم يُحذف شيء', { icon: 'lock' }); return; }
      await AQ.purge(id); indexRemove(id); refreshViews(false); pushChanges(); toast('تم الحذف النهائي', { icon: 'trash' });
    };
  }

  /* ================= settings: account / reasons ================= */
  async function renderHub() {
    const s = state.settings;
    $('#devId').textContent = 'ID ' + state.meta.deviceId.slice(0, 8).toUpperCase();
    $('#heroLine').textContent = (s.deviceName || 'هذا الهاتف') + ' · ' + (s.scriptUrl ? 'متزامن مع Drive' : 'محلي');
    $('#heroDot').classList.toggle('ok', !!s.scriptUrl && !state.meta.lastError);
    const t = THEME.findTheme(state.ap);
    $('#miAppearance').textContent = t.name + ' · بريق ' + ({ off: 'بدون', soft: 'ناعم', max: 'مبهر' }[state.ap.shine]) + ' · ' + ({ glass: 'زجاج', metal: 'معدن', holo: 'هولو', carbon: 'كربون' }[state.ap.finish]);
    const nIn = (state.reasonCache.in || []).length, nOut = (state.reasonCache.out || []).length;
    $('#miReasons').textContent = `${nOut} للسحب · ${nIn} للإيداع`;
    if (s.joined && s.scriptUrl) $('#miSync').textContent = 'مرتبط' + (s.ownerName ? ' بحساب ' + s.ownerName : ' بالحساب') + (s.notify && s.push ? ' · الإشعارات مفعّلة' : '');
    else $('#miSync').textContent = s.scriptUrl ? (state.meta.lastError ? 'خطأ في الاتصال' : 'مفعّلة' + (s.notify ? ' · الإشعارات مفعّلة' : '')) : 'غير مفعّلة — البيانات على هذا الهاتف فقط';
    const pin = await AQ.get('pin', null), bio = await AQ.get('bio', null);
    $('#miSecurity').textContent = (pin || bio) ? [pin ? 'PIN' : null, bio ? 'البصمة' : null].filter(Boolean).join(' + ') + (s.appLock ? ' · قفل التطبيق' : '') : 'بدون حماية';
    $('#miGeneral').textContent = (s.deviceName || 'بدون اسم') + ' · ' + (s.currency || 'د.م.');
  }
  function renderSettingsView(v) {
    const s = state.settings;
    if (v === 'settings') renderHub();
    if (v === 'set-appearance') renderAppearance();
    if (v === 'set-reasons') { renderReasonManage(); renderIconPick(); }
    if (v === 'set-sync') {
      const joined = !!(s.joined && s.scriptUrl);
      $('#view-set-sync').classList.toggle('joined', joined);
      $('#joinedBy').textContent = s.ownerName ? 'أضافه: ' + s.ownerName : 'تمت الإضافة برمز QR';
      $('#setUrl').value = joined ? '' : s.scriptUrl; $('#setKey').value = joined ? '' : s.syncKey;
      $('#ownerTools').hidden = !s.scriptUrl || joined;
      renderSyncInfo(); renderSyncPill(); renderPush();
    }
    if (v === 'set-security') { $('#setLock').checked = !!s.appLock; renderSecurity(); }
    if (v === 'set-data') $('#installPanel').hidden = !state.installEvt;
    if (v === 'set-general') { $('#setDevice').value = s.deviceName; $('#setCurrency').value = s.currency; }
  }
  const renderSettings = () => renderSettingsView(state.view);
  $('#setDevice').onchange = async e => { state.settings = await AQ.saveSettings({ deviceName: e.target.value.trim() }); };
  $('#setCurrency').onchange = async e => { state.settings = await AQ.saveSettings({ currency: e.target.value.trim() || 'د.م.' }); render(); };

  /* ================= real push notifications (Web Push via the Apps Script) ================= */
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
  const b64uToBytes = k => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((k.length + 3) % 4)), c => c.charCodeAt(0));
  async function currentSub() { try { return state.swReg && await state.swReg.pushManager.getSubscription(); } catch (e) { return null; } }
  async function renderPush() {
    const s = state.settings, sub = await currentSub();
    const perm = 'Notification' in window ? Notification.permission : 'default';
    const on = !!(s.push && sub && perm === 'granted');
    $('#pushBadge').textContent = on ? 'مفعّلة' : 'غير مفعّلة'; $('#pushBadge').classList.toggle('ok', on);
    $('#pushEnable').hidden = on; $('#pushActions').hidden = !on;
    let hint = 'عند إضافة أو حذف عملية من هاتف آخر يصلك إشعار فوري على هذا الهاتف، حتى والتطبيق مغلق.';
    if (!s.scriptUrl) hint = 'فعّل المزامنة أولاً (الرابط في الأعلى)، فالإشعارات تمر عبر سكريبت Google الخاص بك.';
    else if (isIOS() && !isStandalone()) hint = 'على iPhone: افتح الموقع في Safari ← زر المشاركة ← «إضافة إلى الشاشة الرئيسية»، ثم افتح التطبيق من الشاشة الرئيسية وفعّل الإشعارات من هنا.';
    else if (!pushSupported()) hint = 'هذا المتصفح لا يدعم الإشعارات. استعمل Chrome على Android أو التطبيق المثبت على iPhone.';
    else if (perm === 'denied') hint = 'الإشعارات محظورة لهذا الموقع. افتح إعدادات المتصفح ← إعدادات الموقع ← الإشعارات ← سماح، ثم أعد المحاولة.';
    $('#pushHint').textContent = hint;
    $('#pushEnable').disabled = !s.scriptUrl || !pushSupported() || perm === 'denied';
  }
  async function enablePush() {
    const btn = $('#pushEnable'); btn.disabled = true;
    try {
      if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') throw new Error('لم يتم السماح بالإشعارات');
      const { key } = await AQ.api({ action: 'vapid' });
      await AQ.set('vapidKey', key);
      let sub = await state.swReg.pushManager.getSubscription();
      if (sub) {
        const cur = sub.options && sub.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
        const want = b64uToBytes(key);
        if (!cur || cur.length !== want.length || cur.some((b, i) => b !== want[i])) { await sub.unsubscribe(); sub = null; }
      }
      if (!sub) sub = await state.swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) });
      await AQ.api({ action: 'subscribe', sub: sub.toJSON() });
      state.settings = await AQ.saveSettings({ push: true, notify: true }); startPolling();
      toast('تم تفعيل الإشعارات على هذا الهاتف', { icon: 'bell' });
    } catch (e) { toast('تعذّر التفعيل: ' + (e.message || e), { icon: 'alert' }); }
    btn.disabled = false; renderPush();
  }
  $('#pushEnable').onclick = enablePush;
  $('#pushTest').onclick = async () => {
    try { await AQ.set('pendingTest', true); await AQ.api({ action: 'testpush' }); toast('تم الإرسال — سيصلك الإشعار خلال ثوانٍ', { icon: 'bell' }); }
    catch (e) { await AQ.set('pendingTest', false); toast('فشل: ' + e.message, { icon: 'alert' }); }
  };
  $('#pushDisable').onclick = async () => {
    try { await AQ.api({ action: 'unsubscribe' }); } catch (e) {}
    const sub = await currentSub(); if (sub) await sub.unsubscribe();
    state.settings = await AQ.saveSettings({ push: false }); startPolling(); renderPush(); toast('تم إيقاف الإشعارات على هذا الهاتف', { icon: 'bell' });
  };

  function renderIconPick() {
    $('#iconPickBtn').innerHTML = ICON(state.newIcon);
    $('#iconGrid').innerHTML = REASON_ICONS.map(n => `<button data-icn="${n}" class="${n === state.newIcon ? 'active' : ''}" aria-label="${n}">${ICON(n)}</button>`).join('');
  }
  $('#iconPickBtn').onclick = () => { $('#iconGrid').hidden = !$('#iconGrid').hidden; };
  $('#iconGrid').onclick = e => {
    const b = e.target.closest('[data-icn]'); if (!b) return;
    state.newIcon = b.dataset.icn; renderIconPick(); $('#iconGrid').hidden = true; vibrate(6);
    $('#newReason').focus({ preventScroll: true });
  };
  $('#reasonSeg').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    state.reasonTab = b.dataset.t; $$('#reasonSeg button').forEach(x => x.classList.toggle('active', x === b)); renderReasonManage();
  };
  async function addReasonFromSettings() {
    const name = $('#newReason').value.trim();
    if (!name) { $('#newReason').focus(); return; }
    const exists = (await AQ.listReasons(state.reasonTab)).some(r => r.name === name);
    await AQ.saveReason(state.reasonTab, name, state.newIcon);
    $('#newReason').value = ''; vibrate(12);
    await refreshReasonIcons(); await renderReasonManage(name);
    toast(exists ? 'تم تحديث أيقونة السبب' : 'تمت إضافة السبب', { icon: 'check' });
    pushChanges();
  }
  $('#addReasonBtn').onclick = addReasonFromSettings;
  $('#newReason').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addReasonFromSettings(); } });

  async function renderReasonManage(highlight) {
    const list = await AQ.listReasons(state.reasonTab);
    $('#reasonManage').innerHTML = list.length ? list.map(r =>
      `<div class="rm-item${r.name === highlight ? ' enter' : ''}" data-rid="${esc(r.id)}">
        <button class="r-ic" data-edit="${esc(r.id)}" aria-label="تغيير الأيقونة">${ICON(r.icon || (r.type === 'in' ? 'in' : 'out'))}</button>
        <span class="r-name">${esc(r.name)}</span>${r.count ? `<small>${r.count}×</small>` : ''}
        <button class="r-del" data-del="${esc(r.id)}" aria-label="إزالة">${ICON('trash')}</button></div>`).join('')
      : '<div class="empty">لا توجد أسباب</div>';
  }
  $('#reasonManage').onclick = async e => {
    const ed = e.target.closest('[data-edit]');
    if (ed) { // load into the editor to change its icon
      const [, ...rest] = ed.dataset.edit.split('|'); const name = rest.join('|');
      const r = (await AQ.listReasons(state.reasonTab)).find(x => x.name === name);
      $('#newReason').value = name; state.newIcon = (r && r.icon) || 'tag'; renderIconPick(); $('#iconGrid').hidden = false;
      $('#newReason').scrollIntoView({ block: 'center', behavior: motionOK() ? 'smooth' : 'auto' });
      return;
    }
    const b = e.target.closest('[data-del]'); if (!b) return;
    const row = b.closest('.rm-item'); row.classList.add('leaving');
    await AQ.removeReason(b.dataset.del);
    await wait(motionOK() ? 280 : 0);
    await refreshReasonIcons(); renderReasonManage(); pushChanges(); toast('تمت إزالة السبب من القائمة', { icon: 'trash' });
  };

  /* ================= appearance ================= */
  async function loadAppearance() {
    state.ap = Object.assign({}, THEME.APPEAR_DEFAULT, await AQ.get('appearance', {}));
    THEME.apply(state.ap);
  }
  async function saveAppearance(patch, animate = true) {
    Object.assign(state.ap, patch);
    await AQ.set('appearance', state.ap);
    transition(() => { THEME.apply(state.ap); renderAppearance(); });
  }
  function themeCard(t, active, removable) {
    const v = t.vars;
    return `<button class="theme-card${active ? ' active' : ''}" data-theme="${esc(t.id)}">
      <div class="sw" style="background:linear-gradient(145deg, ${v['--card1']}, ${v['--card2']})">
        <span class="bar" style="background:${v['--gold-grad']}"></span>
        <i style="background:${v['--bg']}"></i><i style="background:${v['--a2']}"></i><i style="background:${v['--accent2']}"></i>
      </div>
      <small>${esc(t.name)}</small><span class="tick">${ICON('check')}</span>
      ${removable ? `<span class="del" data-deltheme="${esc(t.id)}" role="button" aria-label="حذف">${ICON('x')}</span>` : ''}
    </button>`;
  }
  function renderAppearance() {
    const ap = state.ap; if (!ap) return;
    const cur = THEME.findTheme(ap);
    $('#themeName').textContent = cur.name;
    $('#themeGrid').innerHTML = (ap.custom || []).map(t => themeCard(t, t.id === cur.id, true)).join('') +
      THEME.PRESETS.map(t => themeCard(t, t.id === cur.id, false)).join('');
    $$('[data-opt]').forEach(seg => seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', ap[seg.dataset.opt] === b.dataset.v)));
  }
  $('#themeGrid').onclick = async e => {
    const d = e.target.closest('[data-deltheme]');
    if (d) {
      e.stopPropagation();
      const id = d.dataset.deltheme;
      const custom = state.ap.custom.filter(t => t.id !== id);
      await saveAppearance({ custom, themeId: state.ap.themeId === id ? 'obsidian' : state.ap.themeId });
      return;
    }
    const b = e.target.closest('[data-theme]'); if (!b) return;
    vibrate(10); await saveAppearance({ themeId: b.dataset.theme });
  };
  $$('[data-opt]').forEach(seg => seg.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    vibrate(6); await saveAppearance({ [seg.dataset.opt]: b.dataset.v });
  });

  // ----- theme from an image -----
  $('#imgThemeBtn').onclick = () => $('#imgThemeFile').click();
  $('#imgThemeFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const btn = $('#imgThemeBtn'); btn.disabled = true;
    try {
      const res = await THEME.analyzeImage(f);
      state.img = { ...res, chosen: res.accent };
      $('#imgThumb').src = res.thumb;
      renderImgSheet();
      showSheet('#imgSheet');
    } catch (err) { toast('تعذّرت قراءة الصورة', { icon: 'alert' }); }
    finally { btn.disabled = false; }
  };
  function imgTheme() {
    const s = state.img;
    return THEME.build({ id: 'img-' + Date.now().toString(36), name: 'ثيمي ' + ((state.ap.custom || []).length + 1), mode: s.mode, bg: s.bg, accent: s.chosen, accent2: s.accent2 });
  }
  function renderImgSheet() {
    const s = state.img;
    $('#imgPalette').innerHTML = s.palette.map(p => `<button data-hex="${p.hex}" class="${p.hex === s.chosen ? 'active' : ''}" style="background:${p.hex}" aria-label="${p.hex}"></button>`).join('');
    $$('#imgMode button').forEach(b => b.classList.toggle('active', b.dataset.v === s.mode));
    const t = imgTheme(), v = t.vars;
    $('#imgPreview').style.background = v['--bg'];
    $('#imgPreview').style.border = '1px solid ' + v['--line'];
    $('#imgPreview').innerHTML = `
      <div class="pv-card" style="background:radial-gradient(120% 90% at 100% 0%, ${v['--glow']}, transparent 55%), linear-gradient(145deg, ${v['--card1']}, ${v['--card2']}); box-shadow: inset 0 0 0 1px ${v['--line-gold']}">12,450.00</div>
      <div class="pv-row"><span class="pv-btn" style="background:${v['--gold-grad']};color:${v['--ink']}">حفظ</span>
      <span class="pv-btn" style="background:${v['--surface2']};color:${v['--text']}">السجل</span></div>`;
  }
  $('#imgPalette').onclick = e => { const b = e.target.closest('[data-hex]'); if (!b) return; state.img.chosen = b.dataset.hex; renderImgSheet(); vibrate(6); };
  $('#imgMode').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    state.img.mode = b.dataset.v;
    const pal = state.img.palette.slice().sort((x, y) => x.l - y.l);
    state.img.bg = (b.dataset.v === 'dark' ? pal[0] : pal[pal.length - 1]).hex;
    renderImgSheet();
  };
  $('#imgApply').onclick = async () => {
    const t = imgTheme();
    const custom = [t, ...(state.ap.custom || [])].slice(0, 6);
    closeSheet(); await wait(200);
    await saveAppearance({ custom, themeId: t.id });
    toast('تم تطبيق ثيمك', { icon: 'palette' });
  };

  /* ================= sync ================= */
  function renderSyncPill(status) {
    const p = $('#syncPill'); const s = state.settings;
    p.classList.remove('ok', 'err', 'busy');
    let txt = 'محلي';
    if (s.scriptUrl) {
      if (status === 'busy') { p.classList.add('busy'); txt = 'مزامنة…'; }
      else if (state.meta.lastError) { p.classList.add('err'); txt = navigator.onLine ? 'خطأ' : 'بدون اتصال'; }
      else { p.classList.add('ok'); txt = 'متزامن'; }
    }
    p.querySelector('.txt').textContent = txt;
    const badge = $('#syncBadge');
    badge.textContent = s.scriptUrl ? 'مفعّلة' : 'محلي'; badge.classList.toggle('ok', !!s.scriptUrl);
  }
  let lastDevices = {};
  function renderSyncInfo() {
    const m = state.meta, s = state.settings;
    if (!s.scriptUrl) { $('#syncInfo').innerHTML = ''; return; }
    let pending = 0; for (const t of IDX.byId.values()) if (t.dirty) pending++;
    let h = `آخر مزامنة: ${m.lastSyncAt ? esc(fmtDate(m.lastSyncAt, { dateStyle: 'short', timeStyle: 'short' })) : '—'}`;
    if (pending) h += ` · بانتظار الرفع: ${pending}`;
    if (m.lastError) h += `<br><span class="danger-text">خطأ: ${esc(m.lastError)}</span>`;
    const devs = Object.entries(lastDevices);
    if (devs.length) h += '<br>' + devs.map(([id, d]) => `<div class="dev"><span>${esc(d.name || 'هاتف')}${id === m.deviceId ? ' (هذا)' : ''}</span><span>${esc(fmtDate(d.seen, { dateStyle: 'short', timeStyle: 'short' }))}</span></div>`).join('');
    $('#syncInfo').innerHTML = h;
  }
  async function notifyFromPage(events, s) {
    if (document.visibilityState === 'visible') {
      const { body } = AQ.describeEvents(events, s);
      toast(body.split('\n')[0] + (events.length > 1 ? ` (+${events.length - 1})` : ''), { icon: 'bell' });
      return;
    }
    if (state.swReg && 'Notification' in window && Notification.permission === 'granted') {
      const { title, body } = AQ.describeEvents(events, s);
      state.swReg.showNotification(title, { body, icon: 'icons/icon-192.png', badge: 'icons/icon-96.png', tag: 'aqrap-sync', renotify: true, dir: 'rtl', lang: 'ar' });
    }
  }
  async function runSync(manual) {
    if (!state.settings.scriptUrl) return;
    let dirty = false; for (const t of IDX.byId.values()) if (t.dirty) { dirty = true; break; }
    if (manual || dirty) renderSyncPill('busy');
    const before = IDX.balance;
    const r = await AQ.sync({ notify: true, notifier: notifyFromPage });
    if (r.devices && Object.keys(r.devices).length && JSON.stringify(r.devices) !== JSON.stringify(lastDevices)) { lastDevices = r.devices; AQ.set('devices', lastDevices); }
    state.meta = await AQ.getMeta();
    if (r.changed) { reindex(await AQ.listTx()); await refreshReasonIcons(); renderHome(IDX.balance !== before); if (state.view === 'history') renderHistory(); }
    renderSyncPill();
    if (state.view === 'set-sync') renderSyncInfo();
    if (manual) toast(r.ok ? 'تمت المزامنة' : 'فشلت المزامنة: ' + (r.error || ''), { icon: r.ok ? 'check' : 'alert' });
    return r;
  }
  function pushChanges() {
    if (!state.settings.scriptUrl) return;
    runSync().then(r => { if (r && !r.ok && state.swReg && 'sync' in state.swReg) state.swReg.sync.register('aqrap-push').catch(() => {}); });
  }
  async function askNotifyPermission() {
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (e) {} }
    return Notification.permission === 'granted';
  }
  async function registerPeriodic() {
    const reg = state.swReg;
    if (!reg || !('periodicSync' in reg) || !state.settings.scriptUrl) return;
    try {
      const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
      if (st.state === 'granted') await reg.periodicSync.register('aqrap-periodic', { minInterval: 15 * 60 * 1000 });
    } catch (e) {}
  }
  $('#saveSync').onclick = async () => {
    const url = $('#setUrl').value.trim();
    if (!/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url)) { toast('الرابط يجب أن يكون رابط Apps Script ويب (…/exec)', { icon: 'alert' }); return; }
    const prev = state.settings.scriptUrl;
    if (!state.settings.deviceName) { const n = await askDeviceName(); if (!n) return; state.settings = await AQ.saveSettings({ deviceName: n }); }
    state.settings = await AQ.saveSettings({ scriptUrl: url, syncKey: $('#setKey').value.trim(), joined: false });
    if (prev !== url) {
      const meta = await AQ.getMeta(); meta.lastRev = 0; await AQ.set('meta', meta);
      await AQ.markAllDirty();
    }
    const r = await runSync();
    if (r && r.ok) {
      toast('تم تفعيل المزامنة', { icon: 'cloud' });
      registerPeriodic(); startPolling();
    } else toast('تعذّر الاتصال: ' + ((r && r.error) || 'تحقق من الرابط والنشر'), { icon: 'alert' });
    renderSettings();
  };
  $('#syncNow').onclick = () => runSync(true);
  $('#disableSync').onclick = async () => {
    if (!state.settings.scriptUrl) return;
    if (!(await confirmDlg('إيقاف المزامنة', 'ستبقى نسخة البيانات الحالية على هذا الهاتف وتعمل محلياً فقط.', 'إيقاف'))) return;
    state.settings = await AQ.saveSettings({ scriptUrl: '', syncKey: '' });
    const meta = await AQ.getMeta(); meta.lastRev = 0; meta.lastError = ''; await AQ.set('meta', meta);
    lastDevices = {}; await load(); renderSettings(); toast('أصبح الحساب محلياً', { icon: 'device' });
  };
  $('#copyScript').onclick = async () => {
    try { await navigator.clipboard.writeText(await (await fetch('apps-script/Code.gs')).text()); toast('تم نسخ السكريبت — الصقه في script.google.com', { icon: 'copy' }); }
    catch (e) { toast('تعذّر النسخ، افتح الملف apps-script/Code.gs', { icon: 'alert' }); }
  };
  $('#driveBackup').onclick = async () => {
    try { const d = await AQ.remoteBackup(); toast('تم إنشاء ' + d.name, { icon: 'cloud' }); }
    catch (e) { toast('تعذّر: ' + e.message, { icon: 'alert' }); }
  };
  /* ================= add a phone with a QR code ================= */
  const toB64u = str => { const b = new TextEncoder().encode(str); let s = ''; b.forEach(x => { s += String.fromCharCode(x); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const fromB64u = s => { const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))); };
  // the part after # is never sent to the web host, so the link and key stay between your phones
  const joinLink = () => location.origin + location.pathname + '#join=' + toB64u(JSON.stringify({ u: state.settings.scriptUrl, k: state.settings.syncKey || '', o: state.settings.deviceName || '' }));
  async function askDeviceName(title) {
    const r = await SHOP.form({ title: title || 'اسم هذا الهاتف', ok: 'متابعة', fields: [
      { k: 'name', label: 'اسم الهاتف', req: true, value: state.settings.deviceName || '', ph: 'مثال: هاتف سعيد', hint: 'يظهر مع كل عملية لتعرف من كتبها' }] });
    return r && r.name ? r.name.trim() : null;
  }
  $('#showQr').onclick = async () => {
    if (!state.settings.scriptUrl) return;
    if (!(await verifyOwner('لعرض رمز إضافة هاتف'))) return;
    const link = joinLink();
    $('#infoBody').innerHTML = `
      <h3 class="sheet-title">${ICON('users')}إضافة هاتف</h3>
      <div class="qr-box">${QR.svg(link)}</div>
      <ol class="qr-steps"><li>افتح كاميرا الهاتف الآخر ووجّهها نحو الرمز.</li><li>اضغط على الرابط الذي يظهر، ثم اكتب اسم الهاتف.</li><li>تبدأ المزامنة وحدها، ويمكنه تفعيل الإشعارات مباشرة.</li></ol>
      <p class="hint center">على iPhone: ثبّت التطبيق أولاً من Safari، ثم افتحه واختر «انضمام لحساب موجود» والصق الكود.</p>
      <button class="btn ghost" id="copyJoin">${ICON('copy')}نسخ كود الانضمام</button>
      <p class="hint center warn-text">${ICON('lock')} من يملك هذا الرمز يدخل للحساب. لا تشاركه إلا مع هواتفك.</p>`;
    showSheet('#infoSheet');
    $('#copyJoin').onclick = async () => { try { await navigator.clipboard.writeText(link); toast('تم نسخ الكود', { icon: 'copy' }); } catch (e) { toast('تعذّر النسخ', { icon: 'alert' }); } };
  };
  async function handleJoin(code) {
    let d = null;
    try { d = JSON.parse(fromB64u(String(code).replace(/^.*join=/, '').trim())); } catch (e) {}
    if (!d || !/^https:\/\/script\.google(usercontent)?\.com\//.test(d.u || '')) { toast('كود الانضمام غير صالح', { icon: 'alert' }); return; }
    if (state.settings.scriptUrl && state.settings.scriptUrl !== d.u &&
        !(await confirmDlg('هذا الهاتف مرتبط بحساب آخر', 'سيتم ربطه بالحساب الجديد، وتُرسل عملياته الحالية إليه.', 'متابعة'))) return;
    const name = await askDeviceName('انضمام لحساب AQRAP BANK'); if (!name) return;
    const changed = state.settings.scriptUrl !== d.u;
    state.settings = await AQ.saveSettings({ scriptUrl: d.u, syncKey: d.k || '', deviceName: name, joined: true, ownerName: d.o || '' });
    if (changed) { const meta = await AQ.getMeta(); meta.lastRev = 0; meta.lastError = ''; await AQ.set('meta', meta); await AQ.markAllDirty(); }
    toast('جارٍ المزامنة…', { icon: 'sync' });
    const r = await runSync();
    if (!r || !r.ok) { toast('تعذّر الاتصال: ' + ((r && r.error) || 'تحقق من الإنترنت'), { icon: 'alert' }); return; }
    registerPeriodic(); startPolling();
    if (state.view === 'set-sync') renderSettings();
    if ('PushManager' in window && await confirmDlg('تمت المزامنة', 'هل تريد تفعيل الإشعارات على هذا الهاتف؟', 'تفعيل')) { go('set-sync'); enablePush(); }
    else toast('تم الانضمام للحساب', { icon: 'check' });
  }
  $('#leaveAccount').onclick = async () => {
    if (!(await confirmDlg('فصل هذا الهاتف', 'سيتوقف هذا الهاتف عن المزامنة مع الحساب. تبقى البيانات الحالية محفوظة عليه.', 'فصل', true))) return;
    if ((await AQ.get('pin', null) || await AQ.get('bio', null)) && !(await verifyOwner('تأكيد فصل الهاتف'))) return;
    try { await AQ.api({ action: 'unsubscribe' }); } catch (e) {}
    state.settings = await AQ.saveSettings({ scriptUrl: '', syncKey: '', joined: false, ownerName: '', push: false });
    const meta = await AQ.getMeta(); meta.lastRev = 0; meta.lastError = ''; await AQ.set('meta', meta);
    lastDevices = {}; clearInterval(pollTimer); await load(); renderSettings(); toast('تم فصل الهاتف عن الحساب', { icon: 'device' });
  };
  $('#joinCode').onclick = async () => {
    const r = await SHOP.form({ title: 'انضمام لحساب موجود', ok: 'انضمام', fields: [
      { k: 'code', label: 'كود الانضمام', type: 'textarea', req: true, ph: 'الصق هنا الكود أو الرابط المنسوخ من الهاتف الأول' }] });
    if (r && r.code) handleJoin(r.code);
  };

  let pollTimer;
  function startPolling() {
    clearInterval(pollTimer);
    if (!state.settings.scriptUrl) return;
    // with push enabled the other phones wake this one up → no polling at all.
    // without push: a light check every 5 minutes while the app is on screen (plus on open and after every change).
    if (state.settings.push) return;
    pollTimer = setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine && !openSheet && !document.documentElement.classList.contains('typing')) runSync(); }, 5 * 60 * 1000);
  }

  /* ================= export / import ================= */
  function download(name, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  $('#exportJson').onclick = async () => {
    const data = { app: 'AQRAP BANK', version: 1, exportedAt: Date.now(), tx: await AQ.listTx(), reasons: await AQ.get('reasons', []), currency: state.settings.currency };
    download(`AQRAP-BANK-${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json');
  };
  $('#exportCsv').onclick = () => {
    const rows = [['التاريخ', 'النوع', 'المبلغ', 'السبب', 'الوصف', 'الحالة', 'الجهاز']];
    IDX.sorted.slice().reverse().forEach(t => rows.push([
      new Date(t.date).toLocaleString('fr-MA'), t.type === 'in' ? 'إيداع' : 'سحب', (t.type === 'in' ? '' : '-') + (t.cents / 100).toFixed(2),
      t.reason, t.note, t.deleted ? 'محذوفة' : 'فعّالة', t.deviceName || '']));
    download(`AQRAP-BANK-${stamp()}.csv`, '﻿' + rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
  };
  $('#importBtn').onclick = () => $('#importFile').click();
  $('#importFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.tx)) throw new Error();
      if (!(await confirmDlg('استيراد نسخة', `تحتوي النسخة على ${data.tx.length} عملية. سيتم دمجها مع البيانات الحالية (لن يُحذف شيء).`, 'دمج'))) return;
      const changed = data.tx.filter(t => { const c = IDX.byId.get(t.id); return t && t.id && (!c || (t.updatedAt || 0) > (c.updatedAt || 0)); }).map(t => Object.assign({}, t, { dirty: true }));
      await AQ.putTx(changed);
      const rmap = new Map((await AQ.get('reasons', [])).map(r => [r.id, r]));
      (data.reasons || []).forEach(r => { const c = rmap.get(r.id); if (!c || (r.updatedAt || 0) > (c.updatedAt || 0)) rmap.set(r.id, Object.assign({}, r, { dirty: true })); });
      await AQ.set('reasons', [...rmap.values()]);
      await load(); renderHome(true); pushChanges(); toast('تم الاستيراد', { icon: 'check' });
    } catch (err) { toast('ملف غير صالح', { icon: 'alert' }); }
  };

  /* ================= 3D tilt (rAF-throttled) ================= */
  const card = $('#balanceCard');
  let tiltFrame = 0;
  card.addEventListener('pointermove', e => {
    if (!motionOK() || tiltFrame) return;
    tiltFrame = requestAnimationFrame(() => {
      tiltFrame = 0;
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
      card.style.transform = `rotateY(${x * 10}deg) rotateX(${-y * 10}deg)`;
    });
  });
  card.addEventListener('pointerleave', () => { card.style.transform = ''; });

  /* ================= PWA install ================= */
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); state.installEvt = e; $('#installBanner').hidden = false; $('#installPanel').hidden = false; });
  const doInstall = async () => {
    if (!state.installEvt) return;
    state.installEvt.prompt(); await state.installEvt.userChoice;
    state.installEvt = null; $('#installBanner').hidden = true; $('#installPanel').hidden = true;
  };
  $('#installBtn').onclick = doInstall; $('#installBtn2').onclick = doInstall;
  window.addEventListener('appinstalled', () => { $('#installBanner').hidden = true; toast('تم تثبيت AQRAP BANK', { icon: 'install' }); });

  /* ================= boot ================= */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); if (state.swReg && state.swReg.active) state.swReg.active.postMessage({ type: 'sync-now' }); }
    else {
      if (state.settings.appLock && hiddenAt && Date.now() - hiddenAt > 60000) lockIfNeeded();
      AQ.changedElsewhere().then(async ch => { if (ch) { AQ.invalidate(); await load(); } runSync(); });   // the service worker may have synced in the background
    }
  });
  window.addEventListener('online', () => runSync());
  window.addEventListener('offline', () => renderSyncPill());

  /* ================= typing: let the browser handle the keyboard natively =================
     We only hide the floating bottom bar and pause background animations while a text field is focused. */
  const isTextField = el => !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'file', 'button', 'submit'].includes(el.type)));
  document.addEventListener('focusin', e => { if (isTextField(e.target)) document.documentElement.classList.add('typing'); });
  document.addEventListener('focusout', () => setTimeout(() => { if (!isTextField(document.activeElement)) document.documentElement.classList.remove('typing'); }, 100));
  // keyboard really open? (the window shrinks with interactive-widget=resizes-content) → hide the floating bar only then
  let maxH = window.innerHeight;
  window.addEventListener('resize', () => {
    if (window.innerHeight > maxH || !document.documentElement.classList.contains('typing')) maxH = Math.max(window.innerHeight, document.documentElement.classList.contains('typing') ? maxH : 0);
    document.documentElement.classList.toggle('kb', window.innerHeight < maxH - 120);
  });
  window.addEventListener('orientationchange', () => { maxH = 0; setTimeout(() => { maxH = window.innerHeight; }, 400); });

  function decorate() {
    hydrateIcons();
    $$('[data-emblem]').forEach(el => { el.innerHTML = THEME.emblem(); });
    $('#bgDial').innerHTML = THEME.emblem();
    $('#sparkles').innerHTML = Array.from({ length: 7 }, (_, i) => {
      const x = (i * 37 + 11) % 96, y = (i * 53 + 7) % 88, s = 6 + (i * 7) % 9, d = (i * 0.41) % 3.2;
      return `<i style="left:${x}%;top:${y}%;width:${s}px;height:${s}px;animation-delay:${d.toFixed(2)}s"></i>`;
    }).join('');
  }

  /* shared toolbox for shop.js (stock, credits, stats, add sheet) */
  const APP = {
    $, $$, esc, state, IDX, money, cur, fmtDate, timeStr, dayKey, monthKey, curMonthKey, monthLabel, byDateDesc, parseAmount, toLocalInput,
    vibrate, wait, motionOK, toast, confirmDlg, showSheet, closeSheet, go, txRow, iconName, renderHome, renderHistory, refreshViews,
    indexAdd, indexTouch, refreshReasonIcons, pushChanges: () => pushChanges(), celebrate, renderSyncPill, openDetail: id => openDetail(id),
    get openSheet() { return openSheet; }
  };

  async function boot() {
    history.replaceState({ view: 'home' }, '');
    decorate();
    SHOP.init(APP);
    await loadAppearance();
    state.settings = await AQ.getSettings();
    state.meta = await AQ.getMeta();
    await refreshReasonIcons();
    lastDevices = await AQ.get('devices', {});
    const snap = await AQ.get('homeSnap', null);       // tiny: shows the real balance immediately
    if (snap) { if (snap.month !== curMonthKey()) { snap.inn = snap.out = 0; snap.byReason = []; } paintHome(snap, false); renderSyncPill(); }
    await load();
    lockIfNeeded();
    if ('serviceWorker' in navigator) {
      try {
        state.swReg = await navigator.serviceWorker.register('sw.js');
        navigator.serviceWorker.addEventListener('message', e => {
          if (e.data && e.data.type === 'synced') AQ.changedElsewhere().then(ch => { if (ch) { AQ.invalidate(); load(); } });
          if (e.data && e.data.type === 'open') { const v = new URL(e.data.url, location.href).searchParams.get('view'); if (v) go(v); }
        });
        registerPeriodic();
      } catch (e) {}
    }
    if (location.hash.startsWith('#join=')) {
      const code = location.hash.slice(6);
      history.replaceState({ view: 'home' }, '', location.pathname + location.search);   // remove the secret from the address bar
      setTimeout(() => handleJoin(code), 400);
    }
    const qs = new URLSearchParams(location.search);
    const p = qs.get('action'), v = qs.get('view');
    if (v && document.getElementById('view-' + v)) go(v);
    if (p === 'in' || p === 'out' || p === 'sale') SHOP.openAdd(p);
    runSync(); startPolling();
  }
  boot();
})();
