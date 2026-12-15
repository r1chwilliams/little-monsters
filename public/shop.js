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

let products = [], category = 'All';
let basket = {};
try { basket = JSON.parse(localStorage.getItem('lm_basket') || '{}'); } catch { basket = {}; }
const saveBasket = () => { try { localStorage.setItem('lm_basket', JSON.stringify(basket)); } catch {} };
const count = () => Object.values(basket).reduce((a, b) => a + b, 0);

/* ----- pictures ----- */
function picture(p, cls = 'pic', tag = 'div', attrs = {}) {
  const box = h(tag, { class: cls, style: `--c:${p.color}`, ...attrs });
  if (p.image) box.append(h('img', { src: '/uploads/' + p.image, alt: p.name, loading: 'lazy' }));
  else box.append(svgEl(monsterSVG(p.color, p.id + p.name)));
  return box;
}

/* ----- shop grid ----- */
async function load() {
  try {
    products = await (await fetch('/api/products')).json();
  } catch {
    $('#status').textContent = 'Oh no, the monsters are hiding! Ask a grown-up to check the internet, then try again.'; return;
  }
  for (const id of Object.keys(basket)) if (!products.find(p => p.id === id)) delete basket[id];
  for (const p of products) if (basket[p.id] > p.stock) basket[p.id] = p.stock || 0;
  for (const id of Object.keys(basket)) if (!basket[id]) delete basket[id];
  saveBasket(); renderChips(); renderGrid(); renderCount();
}
function renderChips() {
  const cats = ['All', ...new Set(products.map(p => p.category))];
  const box = $('#chips'); box.replaceChildren(...cats.map(c =>
    h('button', { class: 'chip', 'aria-pressed': String(c === category), onclick: () => { category = c; renderChips(); renderGrid(); } }, c)));
  box.hidden = cats.length < 3;
}
function renderGrid() {
  const list = products.filter(p => category === 'All' || p.category === category);
  $('#status').textContent = products.length ? '' : 'The shelf is empty right now. Come back soon, new monsters are on the way!';
  $('#grid').replaceChildren(...list.map(p => {
    const sold = p.stock < 1;
    const pic = picture(p, 'pic', 'button', { type: 'button', 'aria-label': 'Look closer at ' + p.name, onclick: () => openItem(p) });
    if (sold) pic.append(h('span', { class: 'tag sold' }, 'All gone!'));
    else if (p.stock <= 3) pic.append(h('span', { class: 'tag' }, 'Only ' + p.stock + ' left!'));
    return h('li', null, h('article', { class: 'card' }, pic,
      h('div', { class: 'info' },
        h('h3', null, h('button', { class: 'linkish', type: 'button', onclick: () => openItem(p) }, p.name)),
        h('div', { class: 'row' }, h('span', { class: 'price' }, money(p.price)),
          sold ? null : h('button', { class: 'btn small', type: 'button', onclick: () => add(p.id, 1) }, 'Add to basket')))));
  }));
}
function renderCount() {
  $('#basketCount').textContent = count();
  const b = $('#basketBtn'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
}
function add(id, n) {
  const p = products.find(x => x.id === id); if (!p) return false;
  const next = (basket[id] || 0) + n;
  if (next > p.stock) return false;
  if (next < 1) delete basket[id]; else basket[id] = next;
  saveBasket(); renderCount(); return true;
}

/* ----- dialogs ----- */
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
}
function openItem(p) {
  let q = 1;
  const out = h('output', null, '1');
  const sold = p.stock < 1;
  const msg = h('p', { role: 'status' });
  const stepper = (d) => () => { const v = q + d; if (v >= 1 && v <= Math.min(p.stock, 20)) { q = v; out.textContent = q; } };
  $('#itemBody').replaceChildren(h('div', { class: 'detail' },
    h('h2', { id: 'itemTitle' }, p.name),
    picture(p),
    h('p', null, p.description),
    h('div', { class: 'price' }, money(p.price)),
    sold ? h('p', null, 'All gone! This one has found a new home.') :
      h('div', { class: 'qty' },
        h('button', { type: 'button', 'aria-label': 'One fewer', onclick: stepper(-1) }, '−'), out,
        h('button', { type: 'button', 'aria-label': 'One more', onclick: stepper(1) }, '+')),
    sold ? null : h('button', { class: 'btn', type: 'button', onclick: () => {
      if (add(p.id, q)) { $('#itemDlg').close(); openBasket(); }
      else msg.textContent = 'You already have all of them in your basket!';
    } }, 'Add to basket'),
    msg));
  $('#itemDlg').showModal();
}

function basketView() {
  const ids = Object.keys(basket);
  const root = $('#basketBody');
  if (!ids.length) {
    root.replaceChildren(h('h2', { id: 'basketTitle' }, 'My basket'),
      h('p', null, 'Your basket is empty. The monsters are waiting for you!'),
      h('button', { class: 'btn', type: 'button', onclick: () => $('#basketDlg').close() }, 'Go and look'));
    return;
  }
  const total = ids.reduce((s, id) => s + products.find(p => p.id === id).price * basket[id], 0);
  const lines = ids.map(id => {
    const p = products.find(x => x.id === id);
    return h('li', { class: 'line' }, picture(p),
      h('div', null, h('strong', null, p.name), h('div', null, money(p.price))),
      h('div', { class: 'qty' },
        h('button', { type: 'button', 'aria-label': 'One fewer ' + p.name, onclick: () => { add(id, -1); basketView(); } }, '−'),
        h('output', null, String(basket[id])),
        h('button', { type: 'button', 'aria-label': 'One more ' + p.name, onclick: () => { add(id, 1); basketView(); } }, '+')));
  });
  root.replaceChildren(h('h2', { id: 'basketTitle' }, 'My basket'), h('ul', { class: 'lines' }, lines),
    h('div', { class: 'total' }, h('span', null, 'Total'), h('span', null, money(total))),
    h('button', { class: 'btn', type: 'button', onclick: checkoutView }, 'Next: ask a grown-up'));
}
function checkoutView() {
  const err = h('p', { class: 'err', role: 'alert', hidden: true });
  const form = h('form', { novalidate: true, onsubmit: async e => {
    e.preventDefault();
    const f = new FormData(form);
    const btn = form.querySelector('button[type=submit]'); btn.disabled = true; err.hidden = true;
    try {
      const r = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        name: f.get('name'), email: f.get('email'), note: f.get('note'),
        items: Object.entries(basket).map(([id, qty]) => ({ id, qty })) }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Something went wrong.');
      basket = {}; saveBasket(); renderCount(); load(); doneView(data);
    } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
  } },
    h('p', { class: 'helper' }, '👋 Ask a grown-up to help with this part. We’ll send them an email to say how to get your monsters.'),
    h('label', null, 'Your name', h('input', { name: 'name', required: true, maxlength: 80, autocomplete: 'name' })),
    h('label', null, 'A grown-up’s email', h('input', { name: 'email', type: 'email', required: true, maxlength: 120, autocomplete: 'email' })),
    h('label', null, 'Anything to tell me? ', h('small', null, '(optional)'), h('textarea', { name: 'note', rows: 2, maxlength: 300 })),
    err,
    h('div', { style: 'display:flex;gap:.8rem;flex-wrap:wrap' },
      h('button', { class: 'btn alt', type: 'button', onclick: basketView }, 'Back'),
      h('button', { class: 'btn', type: 'submit' }, 'Send my order')));
  $('#basketBody').replaceChildren(h('h2', { id: 'basketTitle' }, 'Nearly there!'), form);
  form.name.focus();
}
function doneView(o) {
  $('#basketBody').replaceChildren(h('div', { class: 'party' },
    svgEl(monsterSVG('#ff5fa2', 'party' + o.id)),
    h('h2', { id: 'basketTitle', style: 'margin:0' }, 'Hooray! Order sent!'),
    h('p', null, `Your order number is #${o.id}. I’ll make sure your monsters get to you.`),
    h('button', { class: 'btn', type: 'button', onclick: () => $('#basketDlg').close() }, 'Back to the shop')));
}
function openBasket() { basketView(); $('#basketDlg').showModal(); }
$('#basketBtn').addEventListener('click', openBasket);

/* ----- mascot eyes follow the pointer ----- */
const pupils = document.querySelectorAll('.pupil');
if (pupils.length && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  addEventListener('pointermove', e => {
    for (const p of pupils) {
      const r = p.getBoundingClientRect(), dx = e.clientX - (r.x + r.width / 2), dy = e.clientY - (r.y + r.height / 2);
      const d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 200) * 14;
      p.style.transform = `translate(${(dx / d) * k}px, ${(dy / d) * k}px)`;
    }
  });
}
load();
