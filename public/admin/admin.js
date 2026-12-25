'use strict';
const $ = s => document.querySelector(s);
const money = p => '£' + (p / 100).toFixed(2);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}
const svgEl = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
async function api(path, method = 'GET', body) {
  const r = await fetch('/api/admin/' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') { showLogin(); throw new Error('login'); }
  if (!r.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
function toast(msg) { const t = h('div', { class: 'toast', role: 'status' }, msg); document.body.append(t); setTimeout(() => t.remove(), 2500); }
$('#dlg').addEventListener('click', e => { if (e.target.id === 'dlg' || e.target.closest('[data-close]')) $('#dlg').close(); });

const STATUS = { new: '🆕 New', making: '🛠️ Making it', ready: '🎁 Ready', sent: '📦 Posted', cancelled: '❌ Cancelled' };
let tab = 'orders', orders = [], items = [], stats = {}, orderFilter = 'open', timer;

function showLogin() {
  clearInterval(timer); $('#logout').hidden = true;
  const err = h('p', { class: 'err', role: 'alert', hidden: true });
  const f = h('form', { class: 'login', onsubmit: async e => {
    e.preventDefault(); err.hidden = true;
    try { await api('login', 'POST', { password: f.password.value }); start(); }
    catch (ex) { err.textContent = ex.message; err.hidden = false; }
  } }, h('h1', null, 'Shop manager'), h('p', null, 'Grown-ups and shopkeepers only!'),
    h('label', null, 'Password', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' })),
    err, h('button', { class: 'btn', type: 'submit' }, 'Log in'));
  $('#app').replaceChildren(f); f.password.focus();
}
$('#logout').addEventListener('click', async () => { await api('logout', 'POST').catch(() => {}); showLogin(); });

async function refresh() {
  [stats, orders, items] = await Promise.all([api('stats'), api('orders'), api('products')]);
  document.title = (stats.newOrders ? `(${stats.newOrders}) ` : '') + 'Little Monsters – shop manager';
  render();
}
async function start() {
  $('#logout').hidden = false;
  try { await refresh(); } catch { return; }
  clearInterval(timer);
  timer = setInterval(() => { if (!$('#dlg').open && !document.activeElement?.matches?.('select')) refresh().catch(() => {}); }, 30000);
}

function render() {
  const tabBtn = (id, label, n) => h('button', { class: 'tab', role: 'tab', 'aria-selected': String(tab === id), onclick: () => { tab = id; render(); } }, label, n ? h('i', null, n) : null);
  $('#app').replaceChildren(...[
    h('div', { class: 'stats' },
      h('div', { class: 'stat' + (stats.newOrders ? ' hot' : '') }, h('b', null, stats.newOrders), 'new orders'),
      h('div', { class: 'stat' }, h('b', null, stats.totalOrders), 'orders so far'),
      h('div', { class: 'stat' }, h('b', null, money(stats.earned)), 'ordered (not cancelled)'),
      h('div', { class: 'stat' }, h('b', null, stats.itemsLive), 'items in the shop')),
    stats.lowStock?.length ? h('p', { class: 'helper' }, '⚠️ Running low: ' + stats.lowStock.map(x => `${x.name} (${x.stock})`).join(', ')) : null,
    h('div', { class: 'tabs', role: 'tablist' }, tabBtn('orders', 'Orders', stats.newOrders), tabBtn('items', 'Items')),
    tab === 'orders' ? ordersView() : itemsView()].filter(Boolean));
}

function ordersView() {
  const filters = [['open', 'To do'], ['all', 'All'], ['sent', 'Posted'], ['cancelled', 'Cancelled']];
  const list = orders.filter(o => orderFilter === 'all' || (orderFilter === 'open' ? ['new', 'making', 'ready'].includes(o.status) : o.status === orderFilter));
  return h('div', null,
    h('div', { class: 'chips' }, filters.map(([k, l]) => h('button', { class: 'chip', 'aria-pressed': String(orderFilter === k), onclick: () => { orderFilter = k; render(); } }, l))),
    list.length ? list.map(orderCard) : h('p', null, 'No orders here yet. When someone buys a monster, it will pop up!'));
}
function orderCard(o) {
  const sel = h('select', { class: 'status-sel', 'aria-label': 'Order status', onchange: async () => {
    try { await api('orders/' + o.id, 'PATCH', { status: sel.value }); toast('Order #' + o.id + ' updated'); await refresh(); }
    catch (ex) { toast(ex.message); sel.value = o.status; }
  } }, Object.entries(STATUS).map(([k, v]) => h('option', { value: k, selected: k === o.status }, v)));
  return h('article', { class: 'order ' + o.status },
    h('header', null, h('h3', null, `#${o.id} · ${o.customer.name}`), sel),
    h('div', { class: 'meta' }, new Date(o.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) + ' · ',
      h('a', { href: 'mailto:' + o.customer.email + '?subject=' + encodeURIComponent('Your Little Monsters order #' + o.id) }, o.customer.email)),
    h('ul', null, o.items.map(l => h('li', null, `${l.qty} × ${l.name} (${money(l.price)} each)`))),
    o.note ? h('p', null, '💬 ' + o.note) : null,
    h('strong', null, 'Total: ' + money(o.total)));
}

function itemsView() {
  return h('div', { class: 'items' },
    h('button', { class: 'add-tile', onclick: () => editItem() }, '➕ Add a new item'),
    items.map(p => h('article', { class: 'it' + (p.visible ? '' : ' hidden') },
      (() => { const d = h('div', { class: 'pic', style: `--c:${p.color}` }); d.append(p.image ? h('img', { src: '/uploads/' + p.image, alt: '' }) : svgEl(monsterSVG(p.color, p.id + p.name))); return d; })(),
      h('div', { class: 'body' }, h('strong', null, p.name), h('span', null, `${money(p.price)} · ${p.stock} in stock · ${p.category}`),
        p.visible ? null : h('em', null, 'Hidden from the shop'),
        h('div', { class: 'row-actions' }, h('button', { class: 'btn small', onclick: () => editItem(p) }, 'Edit'))))));
}

/* shrink big phone photos before upload. Reads the file directly (no blob: URL, which the page's security policy blocks). */
async function loadPicture(file) {
  if (window.createImageBitmap) { try { return await createImageBitmap(file); } catch { /* fall through to the older way */ } }
  const dataUrl = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(new Error('read')); r.readAsDataURL(file); });
  return new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('decode')); img.src = dataUrl; });
}
async function shrink(file, max = 900) {
  let src;
  try { src = await loadPicture(file); }
  catch { throw new Error('Could not open that photo. Try another one. If it came from an iPhone, set Settings > Camera > Formats to "Most Compatible" and take it again.'); }
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
  const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(src, 0, 0, c.width, c.height);
  if (src.close) src.close();
  return c.toDataURL('image/jpeg', 0.85);
}
function editItem(p) {
  const isNew = !p; p = p || { name: '', description: '', price: 0, stock: 1, category: 'Plushies', color: '#9be32b', visible: true, image: '' };
  let imageData = '', removeImage = false;
  const err = h('p', { class: 'err', role: 'alert', hidden: true });
  const prev = h('div', { class: 'preview pic', style: `--c:${p.color}` });
  const drawPrev = () => { prev.replaceChildren(); const src = imageData || (!removeImage && p.image ? '/uploads/' + p.image : ''); prev.append(src ? h('img', { src, alt: 'Picture preview' }) : svgEl(monsterSVG(f.color.value, (p.id || 'new') + f.name.value))); };
  /* colour: big tappable dots (the plain colour box is hard to use on a phone), plus a box to mix your own */
  const COLOURS = [['#7ed957', 'Slime green'], ['#c6f135', 'Lime'], ['#ffd54f', 'Sunshine'], ['#ff8a65', 'Orange'], ['#ef5350', 'Red'], ['#ff80ab', 'Bubblegum'],
    ['#ff5fa2', 'Hot pink'], ['#b388ff', 'Purple'], ['#4dd0e1', 'Aqua'], ['#4cc9f0', 'Sky blue'], ['#8d6e63', 'Brown'], ['#90a4ae', 'Grey']];
  const colourField = h('input', { type: 'hidden', name: 'color', value: p.color });
  const own = h('input', { type: 'color', id: 'ownColour', value: p.color, 'aria-label': 'Mix your own colour', onchange: () => setColour(own.value), oninput: () => setColour(own.value) });
  const dots = COLOURS.map(([c, name]) => h('button', { type: 'button', class: 'swatch', role: 'radio', 'aria-checked': String(c.toLowerCase() === p.color.toLowerCase()), 'aria-label': name, title: name, 'data-c': c, style: 'background:' + c, onclick: () => setColour(c) }));
  const picker = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Monster colour' }, dots, h('span', { class: 'own' }, own, 'Mix your own'));
  function setColour(c) {
    colourField.value = c; own.value = c;
    for (const d of dots) d.setAttribute('aria-checked', String(d.dataset.c.toLowerCase() === c.toLowerCase()));
    prev.style.setProperty('--c', c); drawPrev();
  }
  const f = h('form', { novalidate: true, onsubmit: async e => {
    e.preventDefault(); err.hidden = true;
    const btn = f.querySelector('[type=submit]'); btn.disabled = true;
    try {
      const body = { name: f.name.value, description: f.description.value, category: f.category.value, price: f.price.value, stock: f.stock.value, color: f.color.value, visible: f.visible.checked };
      if (imageData) body.imageData = imageData; if (removeImage) body.removeImage = true;
      await api(isNew ? 'products' : 'products/' + p.id, isNew ? 'POST' : 'PUT', body);
      $('#dlg').close(); toast(isNew ? 'Item added!' : 'Saved!'); await refresh();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
  } },
    h('label', null, 'Name', h('input', { name: 'name', value: p.name, maxlength: 60, required: true, oninput: () => { if (!imageData && !p.image) drawPrev(); } })),
    h('label', null, 'What is it like?', h('textarea', { name: 'description', rows: 3, maxlength: 400 }, p.description)),
    h('div', { class: 'two' },
      h('label', null, 'Price (£)', h('input', { name: 'price', type: 'number', step: '0.01', min: '0', value: (p.price / 100).toFixed(2), required: true })),
      h('label', null, 'How many?', h('input', { name: 'stock', type: 'number', step: '1', min: '0', value: p.stock, required: true }))),
    h('label', null, 'Kind of thing', h('input', { name: 'category', value: p.category, maxlength: 30, list: 'cats' })),
    h('fieldset', { class: 'colour' }, h('legend', null, 'Monster colour'), colourField, picker,
      h('small', null, 'Colours the made-up monster, and the background behind a photo.')),
    h('datalist', { id: 'cats' }, [...new Set(['Plushies', 'Jewellery', 'Cards & Paper', 'Art', 'Other', ...items.map(i => i.category)])].map(c => h('option', { value: c }))),
    h('label', null, 'Photo ', h('small', null, '(no photo? a made-up monster will show instead)'), prev,
      h('input', { type: 'file', id: 'photoFile', accept: 'image/jpeg,image/png,image/webp,image/gif', onchange: async ev => {
        const file = ev.target.files[0]; if (!file) return;
        try { imageData = await shrink(file); removeImage = false; err.hidden = true; drawPrev(); } catch (ex) { err.textContent = ex.message; err.hidden = false; }
      } })),
    p.image ? h('button', { class: 'btn small alt', type: 'button', style: 'margin-bottom:1rem', onclick: () => { removeImage = true; imageData = ''; drawPrev(); } }, 'Remove photo') : null,
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'visible', checked: p.visible }), 'Show in the shop'),
    err,
    h('div', { class: 'row-actions' },
      h('button', { class: 'btn', type: 'submit' }, isNew ? 'Add to shop' : 'Save'),
      isNew ? null : h('button', { class: 'btn small alt', type: 'button', onclick: async () => {
        if (!confirm(`Delete "${p.name}" for good? To just hide it, untick "Show in the shop" instead.`)) return;
        try { await api('products/' + p.id, 'DELETE'); $('#dlg').close(); toast('Deleted'); await refresh(); } catch (ex) { toast(ex.message); }
      } }, 'Delete')));
  $('#dlgBody').replaceChildren(h('h2', null, isNew ? 'New item' : 'Edit item'), f);
  drawPrev(); $('#dlg').showModal();
}

api('me').then(start).catch(() => showLogin());
