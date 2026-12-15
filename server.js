'use strict';
/* Little Monsters shop server. Zero dependencies: Node 18+ only. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const DB_FILE = path.join(DATA, 'db.json');
const SECRET_FILE = path.join(DATA, 'secret.key');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'monster123';
const STATUSES = ['new', 'making', 'ready', 'sent', 'cancelled'];

fs.mkdirSync(UPLOADS, { recursive: true });
let SECRET;
try { SECRET = fs.readFileSync(SECRET_FILE, 'utf8'); }
catch { SECRET = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(SECRET_FILE, SECRET, { mode: 0o600 }); }

/* ---------- storage (JSON file, written atomically) ---------- */
const now = () => new Date().toISOString();
const seed = () => ({
  nextOrder: 1001,
  products: [
    ['Googly Eye Gremlin', 'A soft felt gremlin with extra-wobbly googly eyes. He loves hugs and hates Mondays.', 650, 'Plushies', 5, '#7ed957'],
    ['Rainbow Slime Charm', 'A sparkly keyring charm that looks like a tiny slime monster. Clip it on your bag!', 300, 'Jewellery', 12, '#b388ff'],
    ['Spooky Spot Bookmark', 'Never lose your page again! Hand-painted with a very friendly spotty monster.', 250, 'Cards & Paper', 15, '#ff8a65'],
    ['Pebble Pal', 'A smooth pebble painted into a pocket-sized monster friend. Every one is different.', 400, 'Art', 8, '#4dd0e1'],
    ['Fuzzy Pom-Pom Monster', 'Fluffy, fuzzy and a little bit silly. Made from lots and lots of wool.', 500, 'Plushies', 6, '#ff80ab'],
    ['Monster Friendship Bracelet', 'Colourful beads with a tiny monster in the middle. Share one with your best friend!', 350, 'Jewellery', 10, '#ffd54f'],
  ].map((p, i) => ({
    id: 'p' + (i + 1), name: p[0], description: p[1], price: p[2], category: p[3],
    stock: p[4], image: '', color: p[5], visible: true, createdAt: now(),
  })),
  orders: [],
});
let db;
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { db = seed(); save(); }
function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

/* ---------- helpers ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
};
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; frame-ancestors 'none'",
};
function send(res, code, body, headers = {}) {
  res.writeHead(code, { ...SEC_HEADERS, ...headers });
  res.end(body);
}
const json = (res, code, obj, headers = {}) =>
  send(res, code, JSON.stringify(obj), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
const fail = (res, code, msg) => json(res, code, { error: msg });

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(Object.assign(new Error('Too big'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(Object.assign(new Error('Bad JSON'), { code: 400 })); } });
    req.on('error', reject);
  });
}

/* sessions: signed cookie "expiry.signature" */
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
function makeToken() { const exp = String(Date.now() + 12 * 3600e3); return exp + '.' + sign(exp); }
function isAdmin(req) {
  const m = /(?:^|;\s*)lm_admin=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = Buffer.from(sign(exp)), got = Buffer.from(sig);
  return good.length === got.length && crypto.timingSafeEqual(good, got);
}
const attempts = new Map();
function tooManyAttempts(ip) {
  const t = Date.now(), list = (attempts.get(ip) || []).filter(x => t - x < 15 * 60e3);
  attempts.set(ip, list); return list.length >= 10;
}
const eq = (a, b) => { const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x, y); };

/* images: accept data URL, check real file signature, store under a random name */
function saveImage(dataUrl) {
  const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw Object.assign(new Error('That picture type is not allowed.'), { code: 400 });
  const buf = Buffer.from(m[2], 'base64');
  const h = buf.subarray(0, 12);
  const ok = (h[0] === 0x89 && h.toString('latin1', 1, 4) === 'PNG') || (h[0] === 0xff && h[1] === 0xd8) ||
    h.toString('latin1', 0, 3) === 'GIF' || (h.toString('latin1', 0, 4) === 'RIFF' && h.toString('latin1', 8, 12) === 'WEBP');
  if (!ok) throw Object.assign(new Error('That file is not a real picture.'), { code: 400 });
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  return name;
}
function removeImage(name) { if (name && /^[a-f0-9]+\.\w+$/.test(name)) fs.rm(path.join(UPLOADS, name), () => {}); }

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const publicProduct = p => ({ id: p.id, name: p.name, description: p.description, price: p.price, category: p.category, stock: p.stock, image: p.image, color: p.color });

function readProductFields(b, existing) {
  const name = clean(b.name, 60), description = clean(b.description, 400), category = clean(b.category, 30) || 'Other';
  const price = Math.round(Number(b.price) * 100), stock = Math.floor(Number(b.stock));
  if (!name) throw Object.assign(new Error('Please give the item a name.'), { code: 400 });
  if (!Number.isFinite(price) || price < 0 || price > 100000) throw Object.assign(new Error('Price looks wrong.'), { code: 400 });
  if (!Number.isFinite(stock) || stock < 0 || stock > 9999) throw Object.assign(new Error('Stock number looks wrong.'), { code: 400 });
  const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : (existing?.color || '#7ed957');
  return { name, description, category, price, stock, color, visible: b.visible !== false };
}

/* ---------- API ---------- */
async function api(req, res, url) {
  const p = url.pathname, method = req.method;
  let m;

  if (p === '/api/products' && method === 'GET')
    return json(res, 200, db.products.filter(x => x.visible).map(publicProduct));

  if (p === '/api/orders' && method === 'POST') {
    const b = await readBody(req, 64 * 1024);
    const name = clean(b.name, 80), email = clean(b.email, 120), note = clean(b.note, 300);
    if (!name) return fail(res, 400, 'Please add a name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(res, 400, 'Please add a grown-up\'s email so we can reply.');
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) return fail(res, 400, 'Your basket is empty.');
    const want = new Map();
    for (const it of b.items) {
      const qty = Math.floor(Number(it.qty));
      if (!qty || qty < 1 || qty > 20) return fail(res, 400, 'Something is wrong with the amounts.');
      want.set(String(it.id), (want.get(String(it.id)) || 0) + qty);
    }
    const lines = [];
    for (const [id, qty] of want) {
      const prod = db.products.find(x => x.id === id && x.visible);
      if (!prod) return fail(res, 409, 'One of the items is not in the shop any more.');
      if (prod.stock < qty) return fail(res, 409, `Oh no! Only ${prod.stock} of "${prod.name}" left.`);
      lines.push({ id, name: prod.name, price: prod.price, qty });
    }
    for (const l of lines) db.products.find(x => x.id === l.id).stock -= l.qty;
    const order = {
      id: db.nextOrder++, createdAt: now(), status: 'new', customer: { name, email }, note, items: lines,
      total: lines.reduce((s, l) => s + l.price * l.qty, 0),
    };
    db.orders.push(order); save();
    return json(res, 201, { id: order.id, total: order.total });
  }

  if (p === '/api/admin/login' && method === 'POST') {
    const ip = req.socket.remoteAddress;
    if (tooManyAttempts(ip)) return fail(res, 429, 'Too many tries. Wait a little while.');
    const b = await readBody(req, 4096);
    if (!eq(String(b.password || ''), ADMIN_PASSWORD)) { attempts.get(ip).push(Date.now()); return fail(res, 401, 'Wrong password.'); }
    return json(res, 200, { ok: true }, { 'Set-Cookie': `lm_admin=${makeToken()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200` });
  }
  if (p === '/api/admin/logout' && method === 'POST')
    return json(res, 200, { ok: true }, { 'Set-Cookie': 'lm_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });

  if (!p.startsWith('/api/admin/')) return fail(res, 404, 'Not found');
  if (!isAdmin(req)) return fail(res, 401, 'Please log in.');

  if (p === '/api/admin/me') return json(res, 200, { ok: true });

  if (p === '/api/admin/stats') {
    const live = db.orders.filter(o => o.status !== 'cancelled');
    return json(res, 200, {
      newOrders: db.orders.filter(o => o.status === 'new').length,
      totalOrders: db.orders.length,
      earned: live.reduce((s, o) => s + o.total, 0),
      itemsLive: db.products.filter(x => x.visible).length,
      lowStock: db.products.filter(x => x.stock <= 2).map(x => ({ id: x.id, name: x.name, stock: x.stock })),
    });
  }

  if (p === '/api/admin/products' && method === 'GET') return json(res, 200, db.products);
  if (p === '/api/admin/products' && method === 'POST') {
    const b = await readBody(req);
    const f = readProductFields(b);
    const prod = { id: 'p' + crypto.randomBytes(5).toString('hex'), ...f, image: b.imageData ? saveImage(b.imageData) : '', createdAt: now() };
    db.products.push(prod); save();
    return json(res, 201, prod);
  }
  if ((m = /^\/api\/admin\/products\/([\w-]+)$/.exec(p))) {
    const prod = db.products.find(x => x.id === m[1]);
    if (!prod) return fail(res, 404, 'No such item.');
    if (method === 'PUT') {
      const b = await readBody(req);
      Object.assign(prod, readProductFields(b, prod));
      if (b.imageData) { const old = prod.image; prod.image = saveImage(b.imageData); removeImage(old); }
      else if (b.removeImage) { removeImage(prod.image); prod.image = ''; }
      save(); return json(res, 200, prod);
    }
    if (method === 'DELETE') {
      db.products = db.products.filter(x => x !== prod); removeImage(prod.image); save();
      return json(res, 200, { ok: true });
    }
  }

  if (p === '/api/admin/orders' && method === 'GET') return json(res, 200, [...db.orders].reverse());
  if ((m = /^\/api\/admin\/orders\/(\d+)$/.exec(p)) && method === 'PATCH') {
    const o = db.orders.find(x => x.id === Number(m[1]));
    if (!o) return fail(res, 404, 'No such order.');
    const b = await readBody(req, 4096);
    if (!STATUSES.includes(b.status)) return fail(res, 400, 'Bad status.');
    if (b.status === 'cancelled' && o.status !== 'cancelled')       // put the stock back
      for (const l of o.items) { const pr = db.products.find(x => x.id === l.id); if (pr) pr.stock += l.qty; }
    if (o.status === 'cancelled' && b.status !== 'cancelled') {     // un-cancel: take it out again
      for (const l of o.items) { const pr = db.products.find(x => x.id === l.id); if (pr) pr.stock = Math.max(0, pr.stock - l.qty); }
    }
    o.status = b.status; save();
    return json(res, 200, o);
  }
  return fail(res, 404, 'Not found');
}

/* ---------- static files ---------- */
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  let base = PUB;
  if (rel.startsWith('/uploads/')) { base = UPLOADS; rel = rel.slice('/uploads'.length); }
  if (rel === '/admin' || rel === '/admin/') rel = '/admin/index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base + path.sep)) return send(res, 403, 'Nope');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Page not found', { 'Content-Type': 'text/plain' });
    send(res, 200, buf, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': base === UPLOADS ? 'public, max-age=86400' : 'no-cache' });
  });
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Nope');
    if (url.pathname === '/admin') return send(res, 301, '', { Location: '/admin/' });
    serveStatic(req, res, url);
  } catch (e) {
    if (e.code === 400 || e.code === 413) return fail(res, e.code, e.message);
    console.error(e); fail(res, 500, 'Something went wrong.');
  }
}).listen(PORT, () => {
  console.log(`Little Monsters shop:   http://localhost:${PORT}/`);
  console.log(`Grown-up admin area:    http://localhost:${PORT}/admin`);
  if (!process.env.ADMIN_PASSWORD) console.log('!! Using the default admin password "monster123". Set ADMIN_PASSWORD before going live.');
});
