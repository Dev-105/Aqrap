/* AQRAP BANK — shop.js
 * Catalog (unlimited category depth) · stock from movements · sales with credit · credit reminders · statistics
 * Stock is never stored as a number: stock = initial qty + manual moves − sold + bought,
 * so two phones selling at the same time can never corrupt it.
 */
(function (root) {
  'use strict';
  let A;                                   // APP toolbox from app.js
  const SHOP = { views: ['stock', 'credits', 'stats'] };
  const C = { nodes: [], products: [], credits: [], moves: [], sig: '' };
  const S = { node: null, q: '', cf: 'open', cq: '', period: 'month', add: null };
  let derived = null;
  const DAY = 864e5;

  /* ---------------- helpers ---------------- */
  const esc = s => A.esc(s);
  const ICONf = n => root.ICON(n);
  const m = c => A.money(c);
  const cur = () => A.cur();
  function num(v) {
    v = String(v ?? '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/\s/g, '').replace('٫', '.').replace(',', '.');
    return v === '' ? NaN : Number(v);
  }
  const toCents = v => { const n = num(v); return isFinite(n) ? Math.round(n * 100) : NaN; };
  const centsStr = c => (c || c === 0) ? (c / 100).toFixed(2) : '';
  const dateInput = ms => { if (!ms) return ''; const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const fromDateInput = v => { if (!v) return null; const [y, mo, d] = v.split('-').map(Number); return new Date(y, mo - 1, d, 10, 0, 0).getTime(); };
  const initials = n => (n || '؟').trim().slice(0, 1);

  async function loadCols() {
    const [nodes, products, credits, moves] = await Promise.all(['node', 'product', 'credit', 'move'].map(k => AQ.colList(k)));
    const sig = [nodes, products, credits, moves].map(a => a.length + ':' + a.reduce((x, r) => Math.max(x, r.updatedAt || 0), 0)).join('|');
    if (sig !== C.sig) { Object.assign(C, { nodes, products, credits, moves, sig }); derived = null; }
  }
  const nodeById = id => C.nodes.find(n => n.id === id);
  const productById = id => C.products.find(p => p.id === id);
  function pathOf(nodeId) {
    const out = []; let n = nodeById(nodeId), guard = 0;
    while (n && guard++ < 50) { out.unshift(n); n = nodeById(n.parentId); }
    return out;
  }
  const pathText = nodeId => pathOf(nodeId).map(n => n.name).join(' › ');
  const rootOf = nodeId => pathOf(nodeId)[0];

  // how much of a sale's total belongs to each item: by price when prices exist, otherwise by quantity
  function itemShares(t) {
    const total = t.total || t.cents || 0;
    let base = 0, q = 0; for (const i of t.items) { base += (i.u || 0) * i.q; q += i.q; }
    return t.items.map(i => base ? total * (i.u || 0) * i.q / base : (q ? total * i.q / q : 0));
  }
  /* ---------------- derived numbers (memoised on data version) ---------------- */
  function derive() {
    const key = A.IDX.version + '|' + C.sig;
    if (derived && derived.key === key) return derived;
    const stock = new Map(), sold = new Map(), paid = new Map(), payments = new Map();
    for (const p of C.products) stock.set(p.id, p.qty0 || 0);
    for (const mv of C.moves) stock.set(mv.productId, (stock.get(mv.productId) || 0) + (mv.delta || 0));
    for (const t of A.IDX.sorted) {
      if (t.deleted) continue;
      if (t.creditId) {
        paid.set(t.creditId, (paid.get(t.creditId) || 0) + (t.cents || 0));
        (payments.get(t.creditId) || payments.set(t.creditId, []).get(t.creditId)).push(t);
      }
      if (!t.items) continue;
      const sign = t.type === 'in' ? -1 : 1;
      const share = itemShares(t);
      t.items.forEach((i, k) => {
        stock.set(i.p, (stock.get(i.p) || 0) + sign * i.q);
        if (t.type === 'in') {
          let s = sold.get(i.p); if (!s) { s = { q: 0, rev: 0, profit: 0, costed: false, last: 0 }; sold.set(i.p, s); }
          const rev = share[k]; s.q += i.q; s.rev += rev; if (i.c) { s.profit += rev - i.c * i.q; s.costed = true; } if (t.date > s.last) s.last = t.date;
        }
      });
    }
    const now = Date.now();
    const credits = C.credits.map(c => {
      const src = c.txId ? A.IDX.byId.get(c.txId) : null;
      const cancelled = !!c.txId && (!src || src.deleted || src.purged);
      const p = paid.get(c.id) || 0, remaining = Math.max(0, (c.total || 0) - p);
      const open = !cancelled && remaining > 0;
      return Object.assign({}, c, { paid: p, remaining, cancelled, open, late: open && c.due && c.due <= now, src, payments: payments.get(c.id) || [] });
    });
    derived = { key, stock, sold, credits };
    return derived;
  }
  const stockOf = id => derive().stock.get(id) || 0;
  const isLow = p => stockOf(p.id) <= (p.min ?? 2);

  // keep the server's "closed" flag (used for reminders) in step with payments
  async function syncClosed(creditId) {
    const c = derive().credits.find(x => x.id === creditId); if (!c) return;
    const shouldClose = !c.open;
    if (!!c.closed !== shouldClose) await AQ.colPut('credit', { id: c.id, closed: shouldClose });
  }

  /* ---------------- generic form sheet ---------------- */
  function fieldHTML(f) {
    const id = 'ff_' + f.k;
    let ctl;
    if (f.type === 'select') ctl = `<select id="${id}" class="input">${f.options.map(o => `<option value="${esc(o.v)}"${String(o.v) === String(f.value ?? '') ? ' selected' : ''}>${esc(o.t)}</option>`).join('')}</select>`;
    else if (f.type === 'icons') ctl = `<div class="icon-grid inline" id="${id}" data-v="${esc(f.value || 'tag')}">${root.REASON_ICONS.map(n => `<button type="button" data-icn="${n}" class="${n === (f.value || 'tag') ? 'active' : ''}">${ICONf(n)}</button>`).join('')}</div>`;
    else if (f.type === 'textarea') ctl = `<textarea id="${id}" class="input" rows="2" placeholder="${esc(f.ph || '')}">${esc(f.value || '')}</textarea>`;
    else {
      const im = f.type === 'money' ? 'decimal' : f.type === 'int' ? 'numeric' : f.type === 'tel' ? 'tel' : 'text';
      ctl = `<input id="${id}" class="input" type="${f.type === 'date' ? 'date' : 'text'}" inputmode="${im}" autocomplete="off" value="${esc(f.value ?? '')}" placeholder="${esc(f.ph || '')}">`;
    }
    return `<div class="field"><span>${esc(f.label)}${f.req ? ' *' : ''}</span>${ctl}${f.hint ? `<small class="muted f-hint">${esc(f.hint)}</small>` : ''}</div>`;
  }
  function form({ title, fields, ok = 'حفظ', del = false, delLabel = 'حذف' }) {
    return new Promise(resolve => {
      const $ = A.$;
      $('#formTitle').textContent = title;
      const main = fields.filter(f => !f.adv), adv = fields.filter(f => f.adv);
      $('#formBody').innerHTML = main.map(fieldHTML).join('') + (adv.length ? `<details class="adv"${adv.some(f => f.value !== '' && f.value !== null && f.value !== undefined && f.k !== 'min' && f.k !== 'nodeId') ? ' open' : ''}><summary>${ICONf('plus')}تفاصيل إضافية (اختياري)</summary>${adv.map(fieldHTML).join('')}</details>` : '');
      $('#formBody').querySelectorAll('.icon-grid.inline').forEach(g => g.onclick = e => {
        const b = e.target.closest('[data-icn]'); if (!b) return;
        g.dataset.v = b.dataset.icn; g.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      });
      $('#formOk').textContent = ok;
      $('#formDelete').hidden = !del; $('#formDelete').lastChild.textContent = delLabel;
      let done = false;
      const finish = v => { if (done) return; done = true; resolve(v); A.closeSheet(); };
      $('#formCancel').onclick = () => finish(null);
      $('#formDelete').onclick = () => finish({ __delete: true });
      $('#formOk').onclick = () => {
        const out = {};
        for (const f of fields) {
          const el = document.getElementById('ff_' + f.k);
          let v = f.type === 'icons' ? el.dataset.v : el.value.trim();
          if (f.type === 'money') v = v === '' ? null : toCents(v);
          if (f.type === 'int') v = v === '' ? null : Math.round(num(v));
          if (f.type === 'date') v = fromDateInput(v);
          if (f.req && (v === null || v === '' || (typeof v === 'number' && !isFinite(v)))) { A.toast('أكمل: ' + f.label, { icon: 'alert' }); el.focus && el.focus(); return; }
          if ((f.type === 'money' || f.type === 'int') && v !== null && (!isFinite(v) || v < 0)) { A.toast('رقم غير صحيح: ' + f.label, { icon: 'alert' }); return; }
          out[f.k] = v;
        }
        finish(out);
      };
      A.showSheet('#formSheet');
    });
  }

  /* ================= ADD SHEET: deposit / sale / withdraw / purchase ================= */
  const $ = s => A.$(s), $$ = s => A.$$(s);
  function openAdd(type, opts = {}) {
    const sale = type === 'sale';
    const t = sale ? 'in' : type;
    S.add = { type: t, cart: [], pay: 'full', manualAmount: false };
    $('#amount').value = ''; $('#reason').value = ''; $('#note').value = '';
    ['crCustomer', 'crPhone', 'crPaid', 'crLeft'].forEach(id => { document.getElementById(id).value = ''; });
    $('#crDue').value = ''; $('#crRepeat').value = '7';
    $('#txDate').value = $('#txDate').dataset.initial = A.toLocalInput(Date.now());
    $('#amountCur').textContent = cur();
    $('#saveTx').classList.remove('ok');
    $('#pickSearch').value = '';
    setPay('full');
    setType(t);
    if (opts.product) addToCart(opts.product);
    $('#picker').hidden = !(sale && !opts.product && C.products.length);
    if (!$('#picker').hidden) renderPick();
    renderCart();
    A.showSheet('#addSheet').then(() => {
      if (A.openSheet !== '#addSheet') return;
      if (!sale && !opts.product) $('#amount').focus({ preventScroll: true });
    });
  }
  function setType(t) {
    S.add.type = t;
    $$('#typeSeg button').forEach(b => b.classList.toggle('active', b.dataset.t === t));
    $('#cartTitle').textContent = t === 'in' ? 'منتوجات مباعة' : 'منتوجات مشتراة';
    $('#cartHint').textContent = t === 'in' ? '(تنقص من المخزون)' : '(تزيد في المخزون)';
    $('#paySection').hidden = t !== 'in';
    if (t !== 'in') setPay('full');
    // prices follow the direction: sale price vs purchase cost
    S.add.cart.forEach(l => { const p = productById(l.p); if (p) l.u = t === 'in' ? (p.price || 0) : (p.cost || 0); });
    renderReasonChips();
    renderCart(); updateLabels();
  }
  function setPay(p) {
    if (!S.add) return;
    S.add.pay = p;
    $$('#paySeg button').forEach(b => b.classList.toggle('active', b.dataset.pay === p));
    $('#creditFields').hidden = p !== 'credit';
    if (p === 'credit') renderCustChips();
    updateLabels(); updateLeft();
  }
  function updateLabels() {
    const a = S.add; if (!a) return;
    const hasItems = a.cart.length > 0;
    let lbl = a.type === 'in' ? (hasItems ? 'حفظ البيع' : 'حفظ الإيداع') : (hasItems ? 'حفظ الشراء' : 'حفظ السحب');
    if (a.type === 'in' && a.pay === 'credit') lbl = 'حفظ البيع بالكريدي';
    $('#saveTx .lbl').textContent = lbl;
  }
  const cartTotal = () => S.add.cart.reduce((s, l) => s + l.u * l.q, 0);
  function addToCart(p) {
    const ex = S.add.cart.find(l => l.p === p.id);
    if (ex) ex.q++;
    else S.add.cart.push({ p: p.id, n: p.name, q: 1, u: S.add.type === 'in' ? (p.price || 0) : (p.cost || 0), c: p.cost || 0 });
    if (!$('#reason').value.trim()) { $('#reason').value = S.add.type === 'in' ? 'مبيعات' : 'شراء سلعة / منتوج'; markChips(); }
    S.add.manualAmount = false;
    renderCart(); updateLabels(); A.vibrate(8);
  }
  function renderCart() {
    const a = S.add; if (!a) return;
    const box = $('#cartLines');
    box.innerHTML = a.cart.map((l, i) => {
      const st = stockOf(l.p), over = a.type === 'in' && l.q > st;
      return `<div class="cart-line" data-i="${i}">
        <div class="cl-name"><b>${esc(l.n)}</b><small class="${over ? 'warn' : ''}">المخزون: ${st}${over ? ' — غير كافٍ' : ''}</small></div>
        <input class="cl-price input" inputmode="decimal" value="${l.u ? centsStr(l.u) : ''}" placeholder="الثمن" aria-label="ثمن الوحدة (اختياري)">
        <div class="stepper"><button type="button" data-act="minus" aria-label="ناقص">−</button><span>${l.q}</span><button type="button" data-act="plus" aria-label="زائد">+</button></div>
        <button type="button" class="cl-del" data-act="del" aria-label="حذف">${ICONf('x')}</button>
      </div>`;
    }).join('');
    $('#cart').classList.toggle('has', a.cart.length > 0);
    syncAmountFromCart();
  }
  function syncAmountFromCart() {
    const a = S.add; if (!a) return;
    const total = cartTotal();
    if (a.cart.length && !a.manualAmount && total > 0) $('#amount').value = centsStr(total);
    const amt = toCents($('#amount').value);
    let note = '';
    if (a.cart.length && total === 0) note = 'اكتب المبلغ الإجمالي';
    else if (a.cart.length) {
      note = `مجموع المنتوجات ${m(total)}`;
      if (isFinite(amt) && amt < total) note += ` · خصم ${m(total - amt)}`;
      if (a.type === 'in') { const cost = a.cart.reduce((s, l) => s + (l.c || 0) * l.q, 0); if (isFinite(amt) && cost) note += ` · ربح ${m(amt - cost)}`; }
    }
    $('#amountNote').textContent = note;
    updateLeft();
  }
  function updateLeft() {
    if (!S.add || S.add.pay !== 'credit') return;
    const amt = toCents($('#amount').value) || 0, paid = toCents($('#crPaid').value) || 0;
    $('#crLeft').value = m(Math.max(0, amt - paid));
  }
  function renderPick() {
    const q = $('#pickSearch').value.trim().toLowerCase();
    const list = C.products.filter(p => !q || (p.name + ' ' + (p.sku || '') + ' ' + pathText(p.nodeId)).toLowerCase().includes(q))
      .sort((a, b) => (derive().sold.get(b.id)?.q || 0) - (derive().sold.get(a.id)?.q || 0)).slice(0, 60);
    $('#pickList').innerHTML = list.length ? list.map(p => {
      const st = stockOf(p.id);
      return `<button type="button" class="pick" data-pid="${p.id}"><span class="pk-main"><b>${esc(p.name)}</b><small>${esc(pathText(p.nodeId) || 'بدون صنف')}</small></span>
        <span class="pk-side"><b dir="ltr">${(S.add.type === 'in' ? p.price : p.cost) ? m(S.add.type === 'in' ? p.price : p.cost) : '—'}</b><small class="${st <= (p.min ?? 2) ? 'warn' : ''}">${st} قطعة</small></span></button>`;
    }).join('') : `<div class="empty">${C.products.length ? 'لا نتائج' : 'لا توجد منتوجات بعد — أضفها من صفحة المخزون'}</div>`;
  }
  function renderReasonChips() {
    const list = A.state.reasonCache[S.add ? S.add.type : 'in'] || [];
    const curV = $('#reason').value.trim();
    $('#reasonChips').innerHTML = list.map(r => `<button type="button" class="rchip ${r.name === curV ? 'active' : ''}" data-name="${esc(r.name)}">${ICONf(r.icon || (r.type === 'in' ? 'in' : 'out'))}${esc(r.name)}</button>`).join('');
  }
  function markChips() { const v = $('#reason').value.trim(); $$('#reasonChips .rchip').forEach(x => x.classList.toggle('active', x.dataset.name === v)); }
  function renderCustChips() {
    const seen = new Set(), names = [];
    C.credits.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).forEach(c => { const k = (c.customer || '').trim(); if (k && !seen.has(k)) { seen.add(k); names.push(c); } });
    const q = $('#crCustomer').value.trim().toLowerCase();
    $('#custChips').innerHTML = names.filter(c => !q || c.customer.toLowerCase().includes(q)).slice(0, 8)
      .map(c => `<button type="button" class="rchip" data-cust="${esc(c.customer)}" data-phone="${esc(c.phone || '')}">${ICONf('user')}${esc(c.customer)}</button>`).join('');
  }

  function bindAddSheet() {
    $('#typeSeg').onclick = e => { const b = e.target.closest('button'); if (!b || b.dataset.t === S.add.type) return; setType(b.dataset.t); $('#reason').value = ''; markChips(); A.vibrate(6); };
    $('#paySeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; setPay(b.dataset.pay); A.vibrate(6); };
    $('#cartAdd').onclick = () => { const p = $('#picker'); p.hidden = !p.hidden; if (!p.hidden) renderPick(); };
    $('#pickSearch').addEventListener('input', renderPick);
    $('#pickList').onclick = e => { const b = e.target.closest('[data-pid]'); if (!b) return; const p = productById(b.dataset.pid); if (p) addToCart(p); };
    $('#cartLines').addEventListener('click', e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const i = +b.closest('.cart-line').dataset.i, l = S.add.cart[i];
      if (b.dataset.act === 'plus') l.q++;
      if (b.dataset.act === 'minus') l.q = Math.max(1, l.q - 1);
      if (b.dataset.act === 'del') S.add.cart.splice(i, 1);
      S.add.manualAmount = false; renderCart(); updateLabels(); A.vibrate(6);
    });
    $('#cartLines').addEventListener('input', e => {
      if (!e.target.classList.contains('cl-price')) return;
      const i = +e.target.closest('.cart-line').dataset.i, v = toCents(e.target.value);
      S.add.cart[i].u = isFinite(v) && v >= 0 ? v : 0; S.add.manualAmount = false; syncAmountFromCart();
    });
    $('#amount').addEventListener('input', () => { if (S.add) { S.add.manualAmount = true; syncAmountFromCart(); } });
    $('#amount').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); (S.add.pay === 'credit' ? $('#crCustomer') : $('#reason')).focus(); } });
    $('#crPaid').addEventListener('input', updateLeft);
    $('#crCustomer').addEventListener('input', renderCustChips);
    $('#custChips').onclick = e => { const b = e.target.closest('[data-cust]'); if (!b) return; $('#crCustomer').value = b.dataset.cust; if (b.dataset.phone && !$('#crPhone').value) $('#crPhone').value = b.dataset.phone; A.vibrate(6); };
    $('#reasonChips').onclick = e => { const b = e.target.closest('.rchip'); if (!b) return; $('#reason').value = b.dataset.name; markChips(); A.vibrate(6); };
    $('#reason').addEventListener('input', () => {
      const v = $('#reason').value.trim(), q = v.toLowerCase();
      $$('#reasonChips .rchip').forEach(x => { x.classList.toggle('active', x.dataset.name === v); x.hidden = !!q && !x.dataset.name.toLowerCase().includes(q); });
    });
    $('#saveTx').onclick = save;
  }

  let saving = false;
  async function save() {
    if (saving || !S.add) return;
    const a = S.add, type = a.type, credit = type === 'in' && a.pay === 'credit';
    const amount = toCents($('#amount').value);
    if (!isFinite(amount) || amount <= 0) { $('#amount').focus(); A.toast('أدخل مبلغاً صحيحاً', { icon: 'alert' }); return; }
    let reason = $('#reason').value.trim();
    if (!reason && a.cart.length) reason = type === 'in' ? 'مبيعات' : 'شراء سلعة / منتوج';
    if (!reason) { A.toast('اختر سبباً أو اكتب سبباً جديداً', { icon: 'alert' }); $('#reason').focus(); return; }
    let paidNow = amount, customer = '', phone = '', due = null, repeat = 0;
    if (credit) {
      customer = $('#crCustomer').value.trim();
      if (!customer) { A.toast('اكتب اسم الزبون', { icon: 'alert' }); $('#crCustomer').focus(); return; }
      const pv = $('#crPaid').value.trim();
      paidNow = pv === '' ? 0 : toCents(pv);
      if (!isFinite(paidNow) || paidNow < 0 || paidNow > amount) { A.toast('المدفوع الآن يجب أن يكون بين 0 والمبلغ', { icon: 'alert' }); return; }
      if (paidNow === amount) { A.toast('المبلغ مدفوع كاملاً — اختر «مدفوع كامل»', { icon: 'alert' }); return; }
      phone = $('#crPhone').value.trim(); due = fromDateInput($('#crDue').value); repeat = +$('#crRepeat').value || 0;
    }
    if (type === 'in' && a.cart.some(l => l.q > stockOf(l.p))) {
      if (!(await A.confirmDlg('المخزون غير كافٍ', 'بعض المنتوجات كميتها أكبر من المخزون المسجّل. هل تريد المتابعة؟ (سيصبح المخزون سالباً)', 'متابعة'))) return;
    }
    if (type === 'out' && !a.cart.length) {
      const bal = A.IDX.balance;
      if (amount > bal && !(await A.confirmDlg('الرصيد غير كافٍ', `الرصيد الحالي ${m(bal)} ${cur()}.\nبعد هذا السحب سيصبح ${m(bal - amount)} ${cur()}. هل تريد المتابعة؟`, 'متابعة'))) return;
    }
    saving = true;
    try {
      const dv = ($('#txDate').value && $('#txDate').value !== $('#txDate').dataset.initial) ? new Date($('#txDate').value).getTime() : Date.now();
      const txId = AQ.uid(), creditId = credit ? AQ.uid() : null;
      const items = a.cart.map(l => ({ p: l.p, n: l.n, q: l.q, u: l.u, c: type === 'in' ? (productById(l.p)?.cost || l.c || 0) : l.u }));
      const t = await AQ.addTx({ id: txId, type, cents: paidNow, reason, note: $('#note').value.trim(), date: dv,
        items, total: (items.length || credit) ? amount : 0, creditId, customer });
      if (credit) await AQ.colPut('credit', { id: creditId, txId, customer, phone, total: amount, due, repeat, note: $('#note').value.trim(), closed: false });
      if (type === 'out') for (const l of a.cart) { const p = productById(l.p); if (p && l.u && p.cost !== l.u) await AQ.colPut('product', { id: p.id, cost: l.u }); }
      await loadCols();
      if (document.activeElement) document.activeElement.blur();
      $('#saveTx').classList.add('ok'); A.vibrate(18);
      A.indexAdd(t); await A.refreshReasonIcons();
      A.state.justAdded = t.id; A.state.pendingSave = type;
      await A.wait(A.motionOK() ? 360 : 0);
      A.closeSheet();
      await A.wait(A.motionOK() ? 160 : 0);
      if (A.state.view !== 'home') A.go('home'); else { A.renderHome(true); A.celebrate(); }
      const q = items.reduce((n, i) => n + i.q, 0);
      let msg = type === 'in' ? (items.length ? `تم تسجيل بيع ${q} قطعة` : 'تمت إضافة الإيداع') : (items.length ? `تمت إضافة ${q} قطعة للمخزون` : 'تم تسجيل السحب');
      if (credit) msg += ` · كريدي على ${customer}: ${m(amount - paidNow)}`;
      A.toast(msg, { icon: 'check' });
      const low = type === 'in' ? items.map(i => productById(i.p)).filter(p => p && isLow(p)) : [];
      if (low.length) setTimeout(() => A.toast(`تنبيه: ${low[0].name} — بقي ${stockOf(low[0].id)} في المخزون`, { icon: 'alert' }), 2800);
      A.pushChanges();
    } catch (e) { A.toast('تعذّر الحفظ: ' + (e.message || e), { icon: 'alert' }); }
    finally { saving = false; }
  }

  /* ================= STOCK ================= */
  function nodeAgg() {
    const d = derive(), agg = new Map();
    const get = id => { let a = agg.get(id); if (!a) { a = { products: 0, units: 0, low: 0 }; agg.set(id, a); } return a; };
    for (const p of C.products) {
      const st = d.stock.get(p.id) || 0, low = st <= (p.min ?? 2);
      for (const n of pathOf(p.nodeId)) { const a = get(n.id); a.products++; a.units += Math.max(0, st); if (low) a.low++; }
    }
    return agg;
  }
  function productRow(p, showPath) {
    const d = derive(), st = d.stock.get(p.id) || 0, s = d.sold.get(p.id), low = st <= (p.min ?? 2);
    return `<button class="prod-row" data-prod="${p.id}">
      <span class="pr-ic">${ICONf(rootOf(p.nodeId)?.icon || 'package')}</span>
      <span class="pr-main"><b>${esc(p.name)}</b><small>${[showPath ? esc(pathText(p.nodeId) || 'بدون صنف') : '', p.price ? m(p.price) + ' ' + esc(cur()) : '', s ? 'بيع ' + s.q : ''].filter(Boolean).join(' · ') || '&nbsp;'}</small></span>
      <span class="stock-badge ${st <= 0 ? 'zero' : low ? 'low' : ''}">${st}</span>
    </button>`;
  }
  function renderStock() {
    const d = derive();
    let units = 0, value = 0, sale = 0, low = 0;
    for (const p of C.products) { const st = Math.max(0, d.stock.get(p.id) || 0); units += st; value += st * (p.cost || 0); sale += st * (p.price || 0); if (isLow(p)) low++; }
    $('#stockKpis').innerHTML = `
      <div class="kpi"><small>المنتوجات</small><b>${C.products.length}</b></div>
      <div class="kpi"><small>القطع في المخزون</small><b>${units.toLocaleString('en-US')}</b></div>
      <div class="kpi"><small>قيمة المخزون (شراء)</small><b dir="ltr">${m(value)}</b></div>
      <div class="kpi ${low ? 'warn' : ''}"><small>قارب على النفاد</small><b>${low}</b></div>`;
    const q = S.q.trim().toLowerCase();
    const crumbs = pathOf(S.node);
    $('#crumbs').innerHTML = q ? `<span class="crumb on">نتائج البحث</span>` :
      [`<button class="crumb${S.node ? '' : ' on'}" data-node="">${ICONf('home')}الكل</button>`].concat(crumbs.map((n, i) =>
        `<span class="sep">›</span><button class="crumb${i === crumbs.length - 1 ? ' on' : ''}" data-node="${n.id}">${esc(n.name)}</button>`)).join('');
    const box = $('#stockList');
    if (q) {
      const list = C.products.filter(p => (p.name + ' ' + (p.sku || '') + ' ' + pathText(p.nodeId)).toLowerCase().includes(q));
      box.innerHTML = list.length ? `<div class="panel list-panel">${list.slice(0, 200).map(p => productRow(p, true)).join('')}</div>` : '<div class="empty">لا توجد منتوجات بهذا الاسم</div>';
      return;
    }
    if (!C.nodes.length && !C.products.length) {
      box.innerHTML = `<div class="panel onboard">
        <div class="ob-ic">${ICONf('package')}</div>
        <h3>ابدأ بتنظيم سلعتك</h3>
        <p class="hint">أنشئ الأصناف أولاً، وكل صنف يمكن أن يحتوي أقساماً بلا حدود. مثال: <b>ساعات ← رجالية ← Casio</b>. بعدها أضف المنتوجات بكمياتها وأثمانها، وعند كل بيع ينقص المخزون تلقائياً.</p>
        <button class="btn gold block" id="tplBtn">${ICONf('sparkle')}استعمال قالب جاهز: ساعات · إكسسوارات · فضة</button>
      </div>`;
      $('#tplBtn').onclick = applyTemplate;
      return;
    }
    const agg = nodeAgg();
    const kids = C.nodes.filter(n => (n.parentId || null) === (S.node || null)).sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name, 'ar'));
    const prods = C.products.filter(p => (p.nodeId || null) === (S.node || null)).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    let html = '';
    if (kids.length) html += `<div class="node-grid">${kids.map(n => {
      const a = agg.get(n.id) || { products: 0, units: 0, low: 0 };
      return `<div class="node-card" data-node="${n.id}" role="button">
        <span class="nc-ic">${ICONf(n.icon || 'tag')}</span>
        <b>${esc(n.name)}</b><small>${a.products} منتوج · ${a.units} قطعة</small>
        ${a.low ? `<span class="nc-low">${a.low}</span>` : ''}
        <button class="nc-edit" data-edit-node="${n.id}" aria-label="تعديل">${ICONf('edit')}</button>
      </div>`;
    }).join('')}</div>`;
    if (prods.length) html += `<div class="panel list-panel">${prods.map(p => productRow(p)).join('')}</div>`;
    if (!kids.length && !prods.length) html += `<div class="empty">هذا الصنف فارغ. أضف قسماً فرعياً أو منتوجاً.</div>`;
    box.innerHTML = html;
  }
  async function applyTemplate() {
    const T = [['ساعات', 'watch', ['رجالية', 'نسائية', 'ذكية', 'أطفال']], ['إكسسوارات', 'bag', ['أساور', 'سلاسل', 'خواتم', 'نظارات', 'محافظ وأحزمة']], ['فضة', 'gem', ['خواتم', 'سلاسل', 'أساور', 'أقراط']]];
    let o = 0;
    for (const [name, icon, subs] of T) {
      const n = await AQ.colPut('node', { name, icon, parentId: null, order: o++ });
      let k = 0; for (const s of subs) await AQ.colPut('node', { name: s, icon, parentId: n.id, order: k++ });
    }
    await loadCols(); renderStock(); A.pushChanges(); A.toast('تم إنشاء الأصناف — عدّلها كما تريد', { icon: 'check' });
  }
  const nodeOptions = (exclude) => [{ v: '', t: '— بدون صنف (الأساس) —' }].concat(
    C.nodes.filter(n => !exclude || !pathOf(n.id).some(x => x.id === exclude)).map(n => ({ v: n.id, t: pathText(n.id) })).sort((a, b) => a.t.localeCompare(b.t, 'ar')));
  async function editNode(id) {
    const n = id ? nodeById(id) : null;
    const r = await form({
      title: n ? 'تعديل الصنف' : (S.node ? 'قسم جديد داخل «' + nodeById(S.node).name + '»' : 'صنف جديد'),
      fields: [
        { k: 'name', label: 'الاسم', req: true, value: n ? n.name : '', ph: 'مثال: ساعات رجالية' },
        { k: 'parentId', label: 'داخل', type: 'select', value: n ? (n.parentId || '') : (S.node || ''), options: nodeOptions(n && n.id) },
        { k: 'icon', label: 'الأيقونة', type: 'icons', value: n ? n.icon : (S.node ? nodeById(S.node).icon : 'tag') }
      ], del: !!n
    });
    if (!r) return;
    if (r.__delete) {
      const used = C.nodes.some(x => x.parentId === id) || C.products.some(p => p.nodeId === id);
      if (used) { A.toast('أفرغ الصنف أولاً (انقل أو احذف ما بداخله)', { icon: 'alert' }); return; }
      await AQ.colDel('node', id);
    } else await AQ.colPut('node', { id: n && n.id, name: r.name, parentId: r.parentId || null, icon: r.icon });
    await loadCols(); renderStock(); A.pushChanges();
  }
  async function editProduct(id, presetNode) {
    const p = id ? productById(id) : null, st = p ? stockOf(p.id) : 0;
    const fields = [
      { k: 'name', label: 'اسم المنتوج', req: true, value: p ? p.name : '', ph: 'مثال: Casio MTP-1302' },
      { k: 'nodeId', label: 'الصنف', type: 'select', value: p ? (p.nodeId || '') : (presetNode ?? S.node ?? ''), options: nodeOptions(), adv: !!(!p && (presetNode ?? S.node)) },
      { k: 'qty', label: p ? 'الكمية الحالية في المخزون' : 'العدد', type: 'int', req: true, value: p ? st : '', ph: '0' },
      { k: 'price', label: 'ثمن البيع', type: 'money', adv: true, value: p && p.price ? centsStr(p.price) : '', ph: 'اختياري', hint: 'إذا تركته فارغاً تكتب المبلغ عند البيع' },
      { k: 'cost', label: 'ثمن الشراء', type: 'money', adv: true, value: p && p.cost ? centsStr(p.cost) : '', ph: 'اختياري', hint: 'لحساب الربح في الإحصائيات' },
      { k: 'min', label: 'تنبيه عندما يصل المخزون إلى', type: 'int', adv: true, value: p ? (p.min ?? 2) : 2 },
      { k: 'sku', label: 'مرجع / كود', adv: true, value: p ? p.sku || '' : '' }
    ];
    const r = await form({ title: p ? 'تعديل المنتوج' : 'منتوج جديد', fields, del: !!p });
    if (!r) return;
    if (r.__delete) {
      if (!(await A.confirmDlg('حذف المنتوج', 'سيختفي من المخزون، وتبقى عملياته القديمة في السجل.', 'حذف', true))) return;
      await AQ.colDel('product', id); A.closeSheet();
    } else if (p) {
      await AQ.colPut('product', { id: p.id, name: r.name, nodeId: r.nodeId || null, price: r.price || 0, cost: r.cost || 0, min: r.min ?? 2, sku: r.sku });
      if (r.qty !== null && r.qty !== st) await AQ.colPut('move', { productId: p.id, delta: r.qty - st, note: 'تعديل يدوي للكمية', date: Date.now() });
    } else {
      await AQ.colPut('product', { name: r.name, nodeId: r.nodeId || null, price: r.price || 0, cost: r.cost || 0, qty0: r.qty || 0, min: r.min ?? 2, sku: r.sku });
    }
    await loadCols(); renderStock(); A.pushChanges();
    A.toast(r.__delete ? 'تم حذف المنتوج' : 'تم الحفظ', { icon: 'check' });
  }
  function productInfo(id) {
    const p = productById(id); if (!p) return;
    const d = derive(), st = d.stock.get(id) || 0, s = d.sold.get(id) || { q: 0, rev: 0, profit: 0, last: 0 };
    const margin = p.price && p.cost ? Math.round((p.price - p.cost) / p.price * 100) : null;
    const hist = [];
    for (const t of A.IDX.sorted) { if (t.items && t.items.some(i => i.p === id)) { hist.push(t); if (hist.length >= 8) break; } }
    const mv = C.moves.filter(x => x.productId === id).sort((a, b) => b.date - a.date).slice(0, 4);
    $('#infoBody').innerHTML = `
      <div class="info-head"><span class="ih-ic">${ICONf(rootOf(p.nodeId)?.icon || 'package')}</span><div><h3>${esc(p.name)}</h3><small class="muted">${esc(pathText(p.nodeId) || 'بدون صنف')}${p.sku ? ' · ' + esc(p.sku) : ''}</small></div></div>
      <div class="big-stock ${st <= 0 ? 'zero' : isLow(p) ? 'low' : ''}"><b>${st}</b><span>قطعة في المخزون</span></div>
      <div class="kpi-row tight">
        <div class="kpi"><small>ثمن البيع</small><b dir="ltr">${p.price ? m(p.price) : '—'}</b></div>
        <div class="kpi"><small>ثمن الشراء</small><b dir="ltr">${p.cost ? m(p.cost) : '—'}</b></div>
        <div class="kpi"><small>الهامش</small><b>${margin === null ? '—' : margin + '%'}</b></div>
        <div class="kpi"><small>المباع</small><b>${s.q}</b></div>
        <div class="kpi"><small>المداخيل</small><b dir="ltr">${m(Math.round(s.rev))}</b></div>
        <div class="kpi"><small>الربح</small><b dir="ltr" class="${s.profit >= 0 ? 'in' : 'out'}">${s.costed ? m(Math.round(s.profit)) : '—'}</b></div>
      </div>
      <div class="row">
        <button class="btn gold" id="piSell">${ICONf('tag')}بيع</button>
        <button class="btn ghost" id="piBuy">${ICONf('plus')}زيادة المخزون</button>
      </div>
      <button class="btn ghost" id="piEdit">${ICONf('edit')}تعديل المنتوج أو الكمية</button>
      ${hist.length || mv.length ? `<div class="mini-title">آخر الحركات</div><div class="mini-list">
        ${hist.map(t => { const it = t.items.find(i => i.p === id); return `<div class="mini"><span class="${t.type === 'in' ? 'out' : 'in'}">${t.type === 'in' ? '−' : '+'}${it.q}</span><span>${t.type === 'in' ? 'بيع' : 'شراء'}${t.customer ? ' · ' + esc(t.customer) : ''}${t.deleted ? ' (محذوفة)' : ''}</span><small>${esc(A.fmtDate(t.date, { day: 'numeric', month: 'short' }))}</small></div>`; }).join('')}
        ${mv.map(x => `<div class="mini"><span class="${x.delta >= 0 ? 'in' : 'out'}">${x.delta >= 0 ? '+' : '−'}${Math.abs(x.delta)}</span><span>${esc(x.note || 'تعديل')}</span><small>${esc(A.fmtDate(x.date, { day: 'numeric', month: 'short' }))}</small></div>`).join('')}
      </div>` : ''}`;
    A.showSheet('#infoSheet');
    $('#piSell').onclick = () => { A.closeSheet(); setTimeout(() => openAdd('sale', { product: p }), 120); };
    $('#piBuy').onclick = () => { A.closeSheet(); setTimeout(() => openAdd('out', { product: p }), 120); };
    $('#piEdit').onclick = () => editProduct(id);
  }
  function bindStock() {
    $('#stockSearch').addEventListener('input', e => { S.q = e.target.value; renderStock(); });
    $('#crumbs').onclick = e => { const b = e.target.closest('[data-node]'); if (!b) return; S.node = b.dataset.node || null; renderStock(); };
    $('#stockList').onclick = e => {
      const ed = e.target.closest('[data-edit-node]'); if (ed) { e.stopPropagation(); editNode(ed.dataset.editNode); return; }
      const n = e.target.closest('[data-node]'); if (n) { S.node = n.dataset.node; A.vibrate(6); renderStock(); window.scrollTo(0, 0); return; }
      const p = e.target.closest('[data-prod]'); if (p) productInfo(p.dataset.prod);
    };
    $('#addNode').onclick = () => editNode(null);
    $('#addProduct').onclick = () => editProduct(null);
  }

  /* ================= CREDITS ================= */
  function dueLabel(c) {
    if (!c.open) return c.cancelled ? '<span class="due muted">ملغى</span>' : '<span class="due ok">مسدد</span>';
    if (!c.due) return '<span class="due muted">بدون أجل</span>';
    const days = Math.floor((Date.now() - c.due) / DAY);
    if (c.due <= Date.now()) return `<span class="due late">${days < 1 ? 'مستحق اليوم' : 'متأخر ' + days + ' يوم'}</span>`;
    const left = Math.ceil((c.due - Date.now()) / DAY);
    return `<span class="due">بعد ${left} يوم</span>`;
  }
  function creditRow(c) {
    const pct = c.total ? Math.min(100, Math.round(c.paid / c.total * 100)) : 0;
    return `<button class="credit-row" data-credit="${c.id}">
      <span class="avatar">${esc(initials(c.customer))}</span>
      <span class="cr-main"><b>${esc(c.customer)}</b><small>باقي <b dir="ltr">${m(c.remaining)}</b> من ${m(c.total)}</small>
        <span class="progress"><i style="width:${pct}%"></i></span></span>
      ${dueLabel(c)}
    </button>`;
  }
  function renderCredits() {
    const all = derive().credits.filter(c => !c.deleted);
    const open = all.filter(c => c.open), late = open.filter(c => c.late);
    const outstanding = open.reduce((s, c) => s + c.remaining, 0), lateSum = late.reduce((s, c) => s + c.remaining, 0);
    const mk = A.curMonthKey(); let collected = 0;
    for (const t of A.IDX.sorted) { if (A.monthKey(t.date) < mk) break; if (t.creditId && !t.deleted && t.items === undefined && t.reason === 'تحصيل كريدي') collected += t.cents; }
    $('#creditHero').innerHTML = `
      <small>مجموع الكريدي عند الزبناء</small><b class="ch-total" dir="ltr">${m(outstanding)} <span>${esc(cur())}</span></b>
      <div class="ch-grid"><div><small>مفتوحة</small><b>${open.length}</b></div><div class="${late.length ? 'late' : ''}"><small>متأخرة</small><b>${late.length}</b><em dir="ltr">${late.length ? m(lateSum) : ''}</em></div><div><small>تحصيل هذا الشهر</small><b dir="ltr">${m(collected)}</b></div></div>`;
    const q = S.cq.trim().toLowerCase();
    const match = c => !q || (c.customer || '').toLowerCase().includes(q) || (c.phone || '').includes(q);
    const box = $('#creditList');
    if (S.cf === 'people') {
      const people = new Map();
      all.filter(match).forEach(c => { const k = c.customer.trim(); const p = people.get(k) || { name: k, phone: c.phone, open: 0, remaining: 0, total: 0, n: 0, late: 0 }; p.n++; p.total += c.total || 0; if (c.open) { p.open++; p.remaining += c.remaining; if (c.late) p.late++; } if (c.phone) p.phone = c.phone; people.set(k, p); });
      const list = [...people.values()].sort((a, b) => b.remaining - a.remaining);
      box.innerHTML = list.length ? `<div class="panel list-panel">${list.map(p => `<button class="credit-row" data-person="${esc(p.name)}">
        <span class="avatar">${esc(initials(p.name))}</span>
        <span class="cr-main"><b>${esc(p.name)}</b><small>${p.n} كريدي · ${p.open} مفتوح${p.late ? ' · ' + p.late + ' متأخر' : ''}</small></span>
        <span class="due ${p.remaining ? (p.late ? 'late' : '') : 'ok'}" dir="ltr">${p.remaining ? m(p.remaining) : 'مسدد'}</span></button>`).join('')}</div>` : '<div class="empty">لا يوجد زبناء بالكريدي</div>';
      return;
    }
    let list = S.cf === 'open' ? open : S.cf === 'late' ? late : all.filter(c => !c.open);
    list = list.filter(match).sort((a, b) => S.cf === 'paid' ? (b.updatedAt || 0) - (a.updatedAt || 0) : (a.due || 9e15) - (b.due || 9e15));
    box.innerHTML = list.length ? `<div class="panel list-panel">${list.map(creditRow).join('')}</div>`
      : `<div class="empty">${S.cf === 'late' ? 'لا يوجد كريدي متأخر' : S.cf === 'paid' ? 'لا يوجد كريدي مسدد بعد' : 'لا يوجد كريدي مفتوح. عند البيع اختر «كريدي».'}</div>`;
  }
  function waLink(c) {
    let d = (c.phone || '').replace(/\D/g, '');
    if (d.startsWith('00')) d = d.slice(2);
    if (d.length === 10 && d.startsWith('0')) d = '212' + d.slice(1);       // Moroccan 06/07 numbers
    const msg = `السلام عليكم ${c.customer}، تذكير بمبلغ ${m(c.remaining)} ${cur()} المتبقي${c.due ? ' (تاريخ الأداء: ' + A.fmtDate(c.due, { day: 'numeric', month: 'long' }) + ')' : ''}. شكراً لكم.`;
    return d ? `https://wa.me/${d}?text=${encodeURIComponent(msg)}` : null;
  }
  function creditInfo(id) {
    const c = derive().credits.find(x => x.id === id); if (!c) return;
    const pct = c.total ? Math.min(100, Math.round(c.paid / c.total * 100)) : 0;
    const wa = waLink(c);
    const items = c.src && c.src.items ? c.src.items : [];
    const pays = c.payments.filter(t => t.id !== c.txId);
    $('#infoBody').innerHTML = `
      <div class="info-head"><span class="avatar lg">${esc(initials(c.customer))}</span><div><h3>${esc(c.customer)}</h3><small class="muted">${c.phone ? esc(c.phone) + ' · ' : ''}${esc(A.fmtDate(c.createdAt || c.updatedAt, { dateStyle: 'medium' }))}</small></div>${dueLabel(c)}</div>
      <div class="credit-big"><small>الباقي</small><b dir="ltr">${m(c.remaining)}</b><span class="progress lg"><i style="width:${pct}%"></i></span><small>دفع ${m(c.paid)} من ${m(c.total)} ${esc(cur())}</small></div>
      ${c.open ? `<div class="row"><button class="btn gold" id="ciPay">${ICONf('coins')}تسجيل دفعة</button><button class="btn ghost" id="ciFull">${ICONf('check')}سدّد الكل</button></div>` : ''}
      <div class="row">
        ${c.phone ? `<a class="btn ghost" href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${ICONf('phone')}اتصال</a>` : ''}
        ${wa && c.open ? `<a class="btn ghost wa" href="${esc(wa)}" target="_blank" rel="noopener">${ICONf('bell')}تذكير واتساب</a>` : ''}
      </div>
      <button class="btn ghost" id="ciEdit">${ICONf('edit')}تعديل الأجل والتذكير</button>
      ${c.due ? `<p class="hint center">التذكير: ${esc(A.fmtDate(c.due, { day: 'numeric', month: 'long' }))} · ${c.repeat ? 'ثم كل ' + (c.repeat === 1 ? 'يوم' : c.repeat + ' أيام') : 'مرة واحدة'}</p>` : ''}
      ${items.length ? `<div class="mini-title">المنتوجات</div><div class="mini-list">${items.map(i => `<div class="mini"><span>${i.q}×</span><span>${esc(i.n)}</span><small dir="ltr">${m(i.u * i.q)}</small></div>`).join('')}</div>` : ''}
      ${pays.length ? `<div class="mini-title">الدفعات</div><div class="mini-list">${pays.map(t => `<div class="mini"><span class="in">+</span><span dir="ltr">${m(t.cents)}</span><small>${esc(A.fmtDate(t.date, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</small></div>`).join('')}</div>` : ''}
      ${c.note ? `<p class="hint">${esc(c.note)}</p>` : ''}
      ${!c.txId ? `<button class="btn ghost danger-text" id="ciDel">${ICONf('trash')}حذف هذا الكريدي</button>` : ''}`;
    A.showSheet('#infoSheet');
    const pay = async (amount) => {
      const t = await AQ.addTx({ type: 'in', cents: amount, reason: 'تحصيل كريدي', note: c.customer, creditId: c.id, customer: c.customer });
      A.indexAdd(t); await A.refreshReasonIcons(); derived = null; await syncClosed(c.id); await loadCols();
      A.state.justAdded = t.id; A.pushChanges();
      A.toast(amount >= c.remaining ? `تم تسديد كريدي ${c.customer} بالكامل` : `تم تسجيل دفعة ${m(amount)} — الباقي ${m(c.remaining - amount)}`, { icon: 'check' });
      A.renderHome(true); renderCredits(); creditInfo(c.id);
    };
    const pb = document.getElementById('ciPay');
    if (pb) pb.onclick = async () => {
      const r = await form({ title: 'دفعة من ' + c.customer, ok: 'تسجيل', fields: [{ k: 'a', label: 'المبلغ', type: 'money', req: true, value: centsStr(c.remaining), hint: 'الباقي ' + m(c.remaining) }] });
      if (!r || !r.a) return;
      if (r.a > c.remaining) { A.toast('المبلغ أكبر من الباقي', { icon: 'alert' }); return; }
      await pay(r.a);
    };
    const fb = document.getElementById('ciFull');
    if (fb) fb.onclick = async () => { if (await A.confirmDlg('تسديد الكل', `تسجيل دفعة ${m(c.remaining)} ${cur()} من ${c.customer}؟`, 'تأكيد')) await pay(c.remaining); };
    document.getElementById('ciEdit').onclick = async () => {
      const r = await form({ title: 'كريدي ' + c.customer, fields: [
        { k: 'customer', label: 'اسم الزبون', req: true, value: c.customer },
        { k: 'phone', label: 'الهاتف', type: 'tel', value: c.phone || '' },
        { k: 'due', label: 'تاريخ الاستحقاق', type: 'date', value: dateInput(c.due) },
        { k: 'repeat', label: 'التذكير', type: 'select', value: c.repeat || 0, options: [{ v: 0, t: 'مرة واحدة' }, { v: 1, t: 'كل يوم' }, { v: 3, t: 'كل 3 أيام' }, { v: 7, t: 'كل أسبوع' }] }
      ] });
      if (!r) return;
      await AQ.colPut('credit', { id: c.id, customer: r.customer, phone: r.phone, due: r.due, repeat: +r.repeat || 0 });
      const log = await AQ.get('reminded', {}); delete log[c.id]; await AQ.set('reminded', log);   // new date → remind again
      await loadCols(); renderCredits(); A.pushChanges(); creditInfo(c.id);
    };
    const db = document.getElementById('ciDel');
    if (db) db.onclick = async () => {
      if (!(await A.confirmDlg('حذف الكريدي', 'سيُحذف هذا الكريدي من كل الهواتف.', 'حذف', true))) return;
      await AQ.colDel('credit', c.id); await loadCols(); A.closeSheet(); renderCredits(); A.pushChanges();
    };
  }
  async function addManualCredit() {
    const r = await form({ title: 'كريدي قديم', ok: 'تسجيل', fields: [
      { k: 'customer', label: 'اسم الزبون', req: true },
      { k: 'phone', label: 'الهاتف (اختياري)', type: 'tel' },
      { k: 'total', label: 'المبلغ المتبقي عنده', type: 'money', req: true },
      { k: 'due', label: 'تاريخ الاستحقاق', type: 'date' },
      { k: 'repeat', label: 'التذكير', type: 'select', value: 7, options: [{ v: 0, t: 'مرة واحدة' }, { v: 1, t: 'كل يوم' }, { v: 3, t: 'كل 3 أيام' }, { v: 7, t: 'كل أسبوع' }] },
      { k: 'note', label: 'ملاحظة', type: 'textarea' }
    ] });
    if (!r || !r.total) return;
    await AQ.colPut('credit', { customer: r.customer, phone: r.phone, total: r.total, due: r.due, repeat: +r.repeat || 0, note: r.note, closed: false });
    await loadCols(); renderCredits(); A.pushChanges(); A.toast('تم تسجيل الكريدي', { icon: 'check' });
  }
  function bindCredits() {
    $('#creditFilters').onclick = e => { const b = e.target.closest('[data-cf]'); if (!b) return; S.cf = b.dataset.cf; $$('#creditFilters .fchip').forEach(x => x.classList.toggle('active', x === b)); renderCredits(); };
    $('#creditSearch').addEventListener('input', e => { S.cq = e.target.value; renderCredits(); });
    $('#creditList').onclick = e => {
      const c = e.target.closest('[data-credit]'); if (c) return creditInfo(c.dataset.credit);
      const p = e.target.closest('[data-person]'); if (p) { S.cq = p.dataset.person; $('#creditSearch').value = S.cq; S.cf = 'open'; $$('#creditFilters .fchip').forEach(x => x.classList.toggle('active', x.dataset.cf === 'open')); renderCredits(); }
    };
    $('#addCredit').onclick = addManualCredit;
    $('#infoBody').addEventListener('click', e => { const o = e.target.closest('[data-open-credit]'); if (o) creditInfo(o.dataset.openCredit); });
  }

  /* ================= STATS ================= */
  const PALETTE = ['var(--a2)', 'var(--accent2)', 'var(--in)', '#FF9F43', 'var(--out)', '#5EC8F2', '#C39BFF', 'var(--muted)'];
  function periodStart() {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    if (S.period === 'month') { d.setDate(1); return d.getTime(); }
    if (S.period === '3m') { d.setDate(1); d.setMonth(d.getMonth() - 2); return d.getTime(); }
    if (S.period === 'year') { d.setDate(1); d.setMonth(d.getMonth() - 11); return d.getTime(); }
    return 0;
  }
  function computeStats() {
    const start = periodStart();
    const st = { cashIn: 0, cashOut: 0, salesRev: 0, salesCost: 0, profit: 0, revCosted: 0, units: 0, sales: 0, byReason: new Map(), byProd: new Map(), byCat: new Map(), weekday: new Array(7).fill(0), hours: new Array(24).fill(0), months: new Map() };
    const curMk = A.curMonthKey(), firstMk = S.period === 'all' ? (A.IDX.keys[A.IDX.keys.length - 1] ?? curMk) : A.monthKey(start);
    const monthsShown = Math.max(6, Math.min(12, curMk - firstMk + 1));
    for (let k = curMk - monthsShown + 1; k <= curMk; k++) st.months.set(k, { in: 0, out: 0, rev: 0, profit: 0 });
    for (const t of A.IDX.sorted) {
      if (t.deleted) continue;
      const mk = A.monthKey(t.date), M = st.months.get(mk);
      let rev = 0, prof = 0, revC = 0, shares = null;
      if (t.items && t.type === 'in') { rev = t.total || t.cents; shares = itemShares(t); t.items.forEach((i, k) => { if (i.c) { prof += shares[k] - i.c * i.q; revC += shares[k]; } }); }
      if (M) { if (t.type === 'in') M.in += t.cents; else M.out += t.cents; M.rev += rev; M.profit += prof; }
      if (t.date < start) { if (mk < curMk - 12) break; continue; }
      if (t.type === 'in') st.cashIn += t.cents; else { st.cashOut += t.cents; const k = t.reason || 'بدون سبب'; st.byReason.set(k, (st.byReason.get(k) || 0) + t.cents); }
      if (t.items && t.type === 'in') {
        st.sales++; st.salesRev += rev; st.profit += prof; st.revCosted += revC;
        const d = new Date(t.date); st.weekday[d.getDay()] += rev; st.hours[d.getHours()] += rev;
        for (const [k, i] of t.items.entries()) {
          st.units += i.q;
          const r = shares[k];
          const p = st.byProd.get(i.p) || { name: i.n, q: 0, rev: 0, profit: 0 }; p.q += i.q; p.rev += r; if (i.c) p.profit += r - i.c * i.q; st.byProd.set(i.p, p);
          const prod = productById(i.p), top = prod ? rootOf(prod.nodeId) : null, cat = top ? top.name : 'بدون صنف';
          st.byCat.set(cat, (st.byCat.get(cat) || 0) + r);
        }
      }
    }
    return st;
  }
  function svgMonths(st) {
    const arr = [...st.months.entries()], W = 340, H = 170, pad = 22, bw = (W - pad) / arr.length;
    const max = Math.max(1, ...arr.map(([, v]) => Math.max(v.in, v.out)));
    const y = v => H - 22 - (v / max) * (H - 40);
    let bars = '', line = '', labels = '';
    arr.forEach(([k, v], i) => {
      const x = pad + i * bw, w = Math.max(3, bw / 2 - 3);
      bars += `<rect x="${x + 2}" y="${y(v.in)}" width="${w}" height="${H - 22 - y(v.in)}" rx="2.5" fill="var(--in)" opacity=".85"><title>${m(v.in)}</title></rect>`;
      bars += `<rect x="${x + 2 + w + 1}" y="${y(v.out)}" width="${w}" height="${H - 22 - y(v.out)}" rx="2.5" fill="var(--out)" opacity=".75"><title>${m(v.out)}</title></rect>`;
      line += (i ? 'L' : 'M') + (x + bw / 2).toFixed(1) + ' ' + y(Math.max(0, v.profit)).toFixed(1) + ' ';
      labels += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(A.fmtDate(new Date(Math.floor(k / 12), k % 12, 1).getTime(), { month: 'short' }).slice(0, 5))}</text>`;
    });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="المداخيل والمصاريف شهرياً">
      <line x1="${pad}" x2="${W}" y1="${H - 22}" y2="${H - 22}" class="axis"/>
      ${bars}<path d="${line}" fill="none" stroke="var(--a2)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      ${labels}</svg>
      <div class="legend"><span><i style="background:var(--in)"></i>دخل</span><span><i style="background:var(--out)"></i>خرج</span><span><i style="background:var(--a2)"></i>ربح المبيعات</span></div>`;
  }
  function donut(map) {
    const arr = [...map.entries()].sort((a, b) => b[1] - a[1]);
    const total = arr.reduce((s, [, v]) => s + v, 0);
    if (!total) return '<div class="empty">لا مبيعات مرتبطة بمنتوجات في هذه الفترة</div>';
    let acc = 0;
    const segs = arr.slice(0, 7).map(([, v], i) => { const a = acc / total * 360, b = (acc += v) / total * 360; return `${PALETTE[i]} ${a}deg ${b}deg`; });
    if (arr.length > 7) segs.push(`var(--muted) ${acc / total * 360}deg 360deg`);
    return `<div class="donut-wrap"><div class="donut" style="background:conic-gradient(${segs.join(',')})"><span><b dir="ltr">${m(total)}</b><small>${esc(cur())}</small></span></div>
      <div class="donut-legend">${arr.slice(0, 7).map(([k, v], i) => `<div><i style="background:${PALETTE[i]}"></i><span>${esc(k)}</span><b>${Math.round(v / total * 100)}%</b></div>`).join('')}</div></div>`;
  }
  function hbars(list, val, label, sub) {
    if (!list.length) return '<div class="empty">لا بيانات</div>';
    const max = Math.max(1, ...list.map(val));
    return `<div class="bars anim">${list.map((x, i) => `<div class="bar-row"><span class="rank">${i + 1}</span><span>${esc(label(x))}</span><span class="amt">${sub(x)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.max(3, val(x) / max * 100)}%;animation-delay:${i * 60}ms"></div></div></div>`).join('')}</div>`;
  }
  let topBy = 'q';
  function renderStats() {
    const st = computeStats(), d = derive();
    const profit = Math.round(st.profit), avg = st.sales ? Math.round(st.salesRev / st.sales) : 0;
    const partial = st.revCosted < st.salesRev - 1;
    const credit = d.credits.filter(c => c.open).reduce((s, c) => s + c.remaining, 0);
    let stockVal = 0; for (const p of C.products) stockVal += Math.max(0, d.stock.get(p.id) || 0) * (p.cost || 0);
    const prods = [...st.byProd.values()].sort((a, b) => topBy === 'q' ? b.q - a.q : b.rev - a.rev).slice(0, 8);
    const days = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    const wmax = Math.max(1, ...st.weekday), bestDay = st.weekday.indexOf(Math.max(...st.weekday));
    const hBest = st.hours.indexOf(Math.max(...st.hours));
    const slow = C.products.filter(p => (d.stock.get(p.id) || 0) > 0 && (!d.sold.get(p.id) || Date.now() - d.sold.get(p.id).last > 60 * DAY)).slice(0, 6);
    const low = C.products.filter(isLow).sort((a, b) => stockOf(a.id) - stockOf(b.id)).slice(0, 6);
    $('#statsBody').innerHTML = `
      <div class="kpi-grid">
        <div class="kpi big gold"><small>المبيعات</small><b dir="ltr">${m(st.salesRev)}</b><em>${st.sales} عملية بيع</em></div>
        <div class="kpi big"><small>ربح المبيعات</small><b dir="ltr" class="${profit >= 0 ? 'in' : 'out'}">${st.revCosted ? m(profit) : '—'}</b><em>${st.revCosted ? Math.round(profit / st.revCosted * 100) + '% هامش' + (partial ? ' · للمنتوجات بثمن شراء' : '') : 'أضف ثمن الشراء للمنتوجات لحساب الربح'}</em></div>
        <div class="kpi"><small>القطع المباعة</small><b>${st.units.toLocaleString('en-US')}</b></div>
        <div class="kpi"><small>متوسط البيع</small><b dir="ltr">${m(avg)}</b></div>
        <div class="kpi"><small>كل الداخل</small><b dir="ltr" class="in">${m(st.cashIn)}</b></div>
        <div class="kpi"><small>كل الخارج</small><b dir="ltr" class="out">${m(st.cashOut)}</b></div>
        <div class="kpi"><small>كريدي عند الزبناء</small><b dir="ltr">${m(credit)}</b></div>
        <div class="kpi"><small>قيمة المخزون</small><b dir="ltr">${m(stockVal)}</b></div>
      </div>
      <div class="panel"><div class="panel-head"><h3>${ICONf('chart')}الدخل والخرج شهرياً</h3></div>${svgMonths(st)}</div>
      <div class="panel"><div class="panel-head"><h3>${ICONf('watch')}الأكثر مبيعاً</h3>
        <div class="seg sm mini-seg" id="topBy"><button data-by="q" class="${topBy === 'q' ? 'active' : ''}">بالكمية</button><button data-by="rev" class="${topBy === 'rev' ? 'active' : ''}">بالمداخيل</button></div></div>
        ${hbars(prods, x => topBy === 'q' ? x.q : x.rev, x => x.name, x => topBy === 'q' ? x.q + ' قطعة' : `<span dir="ltr">${m(Math.round(x.rev))}</span>`)}</div>
      <div class="panel"><div class="panel-head"><h3>${ICONf('tag')}المبيعات حسب الصنف</h3></div>${donut(st.byCat)}</div>
      <div class="panel"><div class="panel-head"><h3>${ICONf('calendar')}أفضل أيام البيع</h3>${st.salesRev ? `<span class="badge ok">${days[bestDay]}${hBest >= 0 && st.hours[hBest] ? ' · ' + hBest + ':00' : ''}</span>` : ''}</div>
        <div class="week">${st.weekday.map((v, i) => `<div class="wd${i === bestDay && v ? ' best' : ''}"><span style="height:${Math.max(4, v / wmax * 100)}%"></span><small>${days[i].replace('ال', '').slice(0, 3)}</small></div>`).join('')}</div></div>
      <div class="panel"><div class="panel-head"><h3>${ICONf('out')}أين يذهب المال</h3></div>
        ${hbars([...st.byReason.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6), x => x[1], x => x[0], x => `<span dir="ltr">${m(x[1])}</span>`)}</div>
      ${low.length ? `<div class="panel"><div class="panel-head"><h3>${ICONf('alert')}قارب على النفاد</h3></div><div class="list-panel">${low.map(p => productRow(p, true)).join('')}</div></div>` : ''}
      ${slow.length ? `<div class="panel"><div class="panel-head"><h3>${ICONf('clock')}سلعة راكدة (+60 يوم بلا بيع)</h3></div><div class="list-panel">${slow.map(p => productRow(p, true)).join('')}</div></div>` : ''}`;
    const tb = document.getElementById('topBy'); if (tb) tb.onclick = e => { const b = e.target.closest('[data-by]'); if (!b) return; topBy = b.dataset.by; renderStats(); };
  }
  function bindStats() {
    $('#statPeriod').onclick = e => { const b = e.target.closest('[data-p]'); if (!b) return; S.period = b.dataset.p; $$('#statPeriod button').forEach(x => x.classList.toggle('active', x === b)); renderStats(); };
    $('#statsBody').onclick = e => { const p = e.target.closest('[data-prod]'); if (p) productInfo(p.dataset.prod); };
  }

  /* ================= HOME alerts & tx detail extras ================= */
  SHOP.homeAlerts = async () => {
    await loadCols();
    const d = derive();
    const late = d.credits.filter(c => c.late), low = C.products.filter(isLow);
    let html = '';
    if (late.length) html += `<button class="alert-card late" data-go-credits="late"><span class="al-ic">${ICONf('bell')}</span><span><b>${late.length} كريدي مستحق</b><small>المجموع ${m(late.reduce((s, c) => s + c.remaining, 0))} ${esc(cur())} · ${esc(late.slice(0, 2).map(c => c.customer).join('، '))}${late.length > 2 ? '…' : ''}</small></span>${ICONf('chev')}</button>`;
    if (low.length) html += `<button class="alert-card low" data-go-stock><span class="al-ic">${ICONf('package')}</span><span><b>${low.length} منتوج قارب على النفاد</b><small>${esc(low.slice(0, 3).map(p => p.name + ' (' + stockOf(p.id) + ')').join('، '))}</small></span>${ICONf('chev')}</button>`;
    $('#homeAlerts').innerHTML = html;
  };
  SHOP.txExtra = t => {
    let h = '';
    if (t.items && t.items.length) h += `<div class="mini-title">${t.type === 'in' ? 'المنتوجات المباعة' : 'المنتوجات المشتراة'}</div><div class="mini-list">${t.items.map(i => `<div class="mini"><span>${i.q}×</span><span>${esc(i.n)}</span><small dir="ltr">${m(i.u * i.q)}</small></div>`).join('')}</div>`;
    if (t.creditId) {
      const c = derive().credits.find(x => x.id === t.creditId);
      if (c) h += `<button class="alert-card ${c.open ? 'late' : ''}" data-open-credit="${c.id}"><span class="al-ic">${ICONf('users')}</span><span><b>كريدي: ${esc(c.customer)}</b><small>${c.open ? 'الباقي ' + m(c.remaining) + ' من ' + m(c.total) : 'مسدد بالكامل'}</small></span>${ICONf('chev')}</button>`;
    }
    return h;
  };
  SHOP.onReasons = () => { if (S.add && A.openSheet === '#addSheet') return; renderReasonChips(); };
  SHOP.form = (o) => form(o);
  SHOP.openAdd = (type, opts) => { loadCols().then(() => openAdd(type, opts)); };
  SHOP.render = async view => {
    await loadCols();
    if (view === 'stock') renderStock();
    if (view === 'credits') renderCredits();
    if (view === 'stats') renderStats();
  };
  SHOP.init = app => {
    A = app;
    bindAddSheet(); bindStock(); bindCredits(); bindStats();
    document.getElementById('homeAlerts').onclick = e => {
      const c = e.target.closest('[data-go-credits]'); if (c) { S.cf = c.dataset.goCredits; $$('#creditFilters .fchip').forEach(x => x.classList.toggle('active', x.dataset.cf === S.cf)); A.go('credits'); return; }
      if (e.target.closest('[data-go-stock]')) { S.node = null; S.q = ''; A.go('stock'); }
    };
    document.getElementById('detailBody').addEventListener('click', e => { const o = e.target.closest('[data-open-credit]'); if (o) { A.closeSheet(); setTimeout(() => creditInfo(o.dataset.openCredit), 140); } });
    loadCols();
  };
  root.SHOP = SHOP;
})(self);
