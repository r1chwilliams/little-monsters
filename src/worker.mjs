/* Little Monsters on Cloudflare: one Worker serves the API, D1 stores everything,
   and the pages in public/ are served as static assets. */

const STATUSES = ['new', 'making', 'ready', 'sent', 'cancelled'];
const MAX_IMAGE_B64 = 1_400_000; // keeps a photo row under D1's 2 MB row limit

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', price INTEGER NOT NULL, category TEXT NOT NULL DEFAULT 'Other', stock INTEGER NOT NULL DEFAULT 0, image TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#7ed957', visible INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', name TEXT NOT NULL, email TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', items TEXT NOT NULL, total INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS attempts (ip TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
];
const SEED = [
  ['Googly Eye Gremlin', 'A soft felt gremlin with extra-wobbly googly eyes. He loves hugs and hates Mondays.', 650, 'Plushies', 5, '#7ed957'],
  ['Rainbow Slime Charm', 'A sparkly keyring charm that looks like a tiny slime monster. Clip it on your bag!', 300, 'Jewellery', 12, '#b388ff'],
  ['Spooky Spot Bookmark', 'Never lose your page again! Hand-painted with a very friendly spotty monster.', 250, 'Cards & Paper', 15, '#ff8a65'],
  ['Pebble Pal', 'A smooth pebble painted into a pocket-sized monster friend. Every one is different.', 400, 'Art', 8, '#4dd0e1'],
  ['Fuzzy Pom-Pom Monster', 'Fluffy, fuzzy and a little bit silly. Made from lots and lots of wool.', 500, 'Plushies', 6, '#ff80ab'],
  ['Monster Friendship Bracelet', 'Colourful beads with a tiny monster in the middle. Share one with your best friend!', 350, 'Jewellery', 10, '#ffd54f'],
];

/* ---------- small helpers ---------- */
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const enc = new TextEncoder();
const now = () => new Date().toISOString();
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });
}
const fail = (code, msg) => json({ error: msg }, code);

async function readJson(request, limit) {
  const text = await request.text();
  if (text.length > limit) throw new HttpError(413, 'That is too big.');
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'Bad JSON'); }
}

async function sha(text) { return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text))); }
function sameBytes(a, b) { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a[i] ?? 0) ^ (b[i] ?? 0); return d === 0; }
async function passwordOk(env, given) { return sameBytes(await sha(String(given)), await sha(env.ADMIN_PASSWORD)); }

async function hmac(env, value) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET || env.ADMIN_PASSWORD), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(value)));
}
async function makeToken(env) { const exp = String(Date.now() + 12 * 3600e3); return exp + '.' + await hmac(env, exp); }
async function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const m = /(?:^|;\s*)lm_admin=([^;]+)/.exec(request.headers.get('Cookie') || '');
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return sameBytes(enc.encode(await hmac(env, exp)), enc.encode(sig));
}

/* ---------- database ---------- */
let ready;
function ensureReady(env) {
  ready ||= (async () => {
    await env.DB.batch(SCHEMA.map(s => env.DB.prepare(s)));
    const seeded = await env.DB.prepare(`SELECT v FROM meta WHERE k = 'seeded'`).first();
    if (!seeded) {
      await env.DB.batch([
        ...SEED.map((p, i) => env.DB.prepare(`INSERT OR IGNORE INTO products (id, name, description, price, category, stock, color, visible, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`)
          .bind('p' + (i + 1), p[0], p[1], p[2], p[3], p[4], p[5], now())),
        env.DB.prepare(`INSERT OR IGNORE INTO meta (k, v) VALUES ('seeded', '1')`),
      ]);
    }
  })().catch(e => { ready = undefined; throw e; });
  return ready;
}

const productOut = r => ({ id: r.id, name: r.name, description: r.description, price: r.price, category: r.category, stock: r.stock, image: r.image, color: r.color, visible: !!r.visible, createdAt: r.created_at });
const publicProduct = r => ({ id: r.id, name: r.name, description: r.description, price: r.price, category: r.category, stock: r.stock, image: r.image, color: r.color });
const orderOut = r => ({ id: r.id, createdAt: r.created_at, status: r.status, customer: { name: r.name, email: r.email }, note: r.note, items: JSON.parse(r.items), total: r.total });

function readProductFields(b, existing) {
  const name = clean(b.name, 60), description = clean(b.description, 400), category = clean(b.category, 30) || 'Other';
  const price = Math.round(Number(b.price) * 100), stock = Math.floor(Number(b.stock));
  if (!name) throw new HttpError(400, 'Please give the item a name.');
  if (!Number.isFinite(price) || price < 0 || price > 100000) throw new HttpError(400, 'Price looks wrong.');
  if (!Number.isFinite(stock) || stock < 0 || stock > 9999) throw new HttpError(400, 'Stock number looks wrong.');
  const color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : (existing?.color || '#7ed957');
  return { name, description, category, price, stock, color, visible: b.visible !== false ? 1 : 0 };
}

/* Accept a data: URL, check the real file signature, store it in D1, return its id. */
async function saveImage(env, dataUrl) {
  const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw new HttpError(400, 'That picture type is not allowed.');
  if (m[2].length > MAX_IMAGE_B64) throw new HttpError(413, 'That picture is too big. Try a smaller one.');
  let bytes;
  try { bytes = Uint8Array.from(atob(m[2].slice(0, 24)), c => c.charCodeAt(0)); } catch { throw new HttpError(400, 'That file is not a real picture.'); }
  const ascii = (a, b) => String.fromCharCode(...bytes.slice(a, b));
  const ok = (bytes[0] === 0x89 && ascii(1, 4) === 'PNG') || (bytes[0] === 0xff && bytes[1] === 0xd8) || ascii(0, 3) === 'GIF' || (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP');
  if (!ok) throw new HttpError(400, 'That file is not a real picture.');
  const id = randHex(12);
  await env.DB.prepare(`INSERT INTO images (id, mime, data) VALUES (?, ?, ?)`).bind(id, 'image/' + m[1], m[2]).run();
  return id;
}
const removeImage = (env, id) => id ? env.DB.prepare(`DELETE FROM images WHERE id = ?`).bind(id).run() : null;

async function serveImage(env, id) {
  const row = await env.DB.prepare(`SELECT mime, data FROM images WHERE id = ?`).bind(id).first();
  if (!row) return new Response('Not found', { status: 404 });
  const bin = atob(row.data), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { 'Content-Type': row.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" } });
}

/* ---------- API ---------- */
async function api(request, env, url) {
  const p = url.pathname, method = request.method;
  let m;

  if (p === '/api/products' && method === 'GET') {
    const { results } = await env.DB.prepare(`SELECT * FROM products WHERE visible = 1 ORDER BY created_at, id`).all();
    return json(results.map(publicProduct));
  }

  if (p === '/api/orders' && method === 'POST') {
    const b = await readJson(request, 64 * 1024);
    const name = clean(b.name, 80), email = clean(b.email, 120), note = clean(b.note, 300);
    if (!name) return fail(400, 'Please add a name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(400, 'Please add a grown-up\'s email so we can reply.');
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) return fail(400, 'Your basket is empty.');
    const want = new Map();
    for (const it of b.items) {
      const qty = Math.floor(Number(it.qty));
      if (!qty || qty < 1 || qty > 20) return fail(400, 'Something is wrong with the amounts.');
      want.set(String(it.id), (want.get(String(it.id)) || 0) + qty);
    }
    const lines = [];
    for (const [id, qty] of want) {
      const prod = await env.DB.prepare(`SELECT * FROM products WHERE id = ? AND visible = 1`).bind(id).first();
      if (!prod) return fail(409, 'One of the items is not in the shop any more.');
      if (prod.stock < qty) return fail(409, `Oh no! Only ${prod.stock} of "${prod.name}" left.`);
      lines.push({ id, name: prod.name, price: prod.price, qty });
    }
    // Take the stock in one go; each update only succeeds if enough is left.
    const taken = await env.DB.batch(lines.map(l => env.DB.prepare(`UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?`).bind(l.qty, l.id, l.qty)));
    const missed = lines.filter((_, i) => !taken[i].meta.changes);
    if (missed.length) {
      const back = lines.filter((_, i) => taken[i].meta.changes);
      if (back.length) await env.DB.batch(back.map(l => env.DB.prepare(`UPDATE products SET stock = stock + ? WHERE id = ?`).bind(l.qty, l.id)));
      return fail(409, `Oh no! Somebody just bought the last "${missed[0].name}".`);
    }
    const total = lines.reduce((s, l) => s + l.price * l.qty, 0);
    const row = await env.DB.prepare(`INSERT INTO orders (id, created_at, status, name, email, note, items, total) VALUES ((SELECT COALESCE(MAX(id), 1000) + 1 FROM orders), ?, 'new', ?, ?, ?, ?, ?) RETURNING id`)
      .bind(now(), name, email, note, JSON.stringify(lines), total).first();
    return json({ id: row.id, total }, 201);
  }

  if (p === '/api/admin/login' && method === 'POST') {
    if (!env.ADMIN_PASSWORD) return fail(503, 'The shop manager is locked. Ask a grown-up to set ADMIN_PASSWORD in Cloudflare.');
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown', t = Date.now();
    await env.DB.prepare(`DELETE FROM attempts WHERE ts < ?`).bind(t - 15 * 60e3).run();
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM attempts WHERE ip = ?`).bind(ip).first();
    if (n.n >= 10) return fail(429, 'Too many tries. Wait a little while.');
    const b = await readJson(request, 4096);
    if (!(await passwordOk(env, b.password || ''))) {
      await env.DB.prepare(`INSERT INTO attempts (ip, ts) VALUES (?, ?)`).bind(ip, t).run();
      return fail(401, 'Wrong password.');
    }
    return json({ ok: true }, 200, { 'Set-Cookie': `lm_admin=${await makeToken(env)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200` });
  }
  if (p === '/api/admin/logout' && method === 'POST')
    return json({ ok: true }, 200, { 'Set-Cookie': 'lm_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0' });

  if (!p.startsWith('/api/admin/')) return fail(404, 'Not found');
  if (!(await isAdmin(request, env))) return fail(401, 'Please log in.');

  if (p === '/api/admin/me') return json({ ok: true });

  if (p === '/api/admin/stats') {
    const o = await env.DB.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status = 'new' THEN 1 END), 0) AS new_orders, COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total END), 0) AS earned FROM orders`).first();
    const live = await env.DB.prepare(`SELECT COUNT(*) AS n FROM products WHERE visible = 1`).first();
    const low = await env.DB.prepare(`SELECT id, name, stock FROM products WHERE stock <= 2 ORDER BY stock, name`).all();
    return json({ newOrders: o.new_orders, totalOrders: o.total, earned: o.earned, itemsLive: live.n, lowStock: low.results });
  }

  if (p === '/api/admin/products' && method === 'GET') {
    const { results } = await env.DB.prepare(`SELECT * FROM products ORDER BY created_at, id`).all();
    return json(results.map(productOut));
  }
  if (p === '/api/admin/products' && method === 'POST') {
    const b = await readJson(request, 2_000_000);
    const f = readProductFields(b);
    const image = b.imageData ? await saveImage(env, b.imageData) : '';
    const id = 'p' + randHex(5);
    await env.DB.prepare(`INSERT INTO products (id, name, description, price, category, stock, image, color, visible, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, f.name, f.description, f.price, f.category, f.stock, image, f.color, f.visible, now()).run();
    return json(productOut(await env.DB.prepare(`SELECT * FROM products WHERE id = ?`).bind(id).first()), 201);
  }
  if ((m = /^\/api\/admin\/products\/([\w-]+)$/.exec(p))) {
    const prod = await env.DB.prepare(`SELECT * FROM products WHERE id = ?`).bind(m[1]).first();
    if (!prod) return fail(404, 'No such item.');
    if (method === 'PUT') {
      const b = await readJson(request, 2_000_000);
      const f = readProductFields(b, prod);
      let image = prod.image;
      if (b.imageData) image = await saveImage(env, b.imageData);
      else if (b.removeImage) image = '';
      await env.DB.prepare(`UPDATE products SET name = ?, description = ?, price = ?, category = ?, stock = ?, image = ?, color = ?, visible = ? WHERE id = ?`)
        .bind(f.name, f.description, f.price, f.category, f.stock, image, f.color, f.visible, prod.id).run();
      if (image !== prod.image) await removeImage(env, prod.image);
      return json(productOut(await env.DB.prepare(`SELECT * FROM products WHERE id = ?`).bind(prod.id).first()));
    }
    if (method === 'DELETE') {
      await env.DB.prepare(`DELETE FROM products WHERE id = ?`).bind(prod.id).run();
      await removeImage(env, prod.image);
      return json({ ok: true });
    }
  }

  if (p === '/api/admin/orders' && method === 'GET') {
    const { results } = await env.DB.prepare(`SELECT * FROM orders ORDER BY id DESC`).all();
    return json(results.map(orderOut));
  }
  if ((m = /^\/api\/admin\/orders\/(\d+)$/.exec(p)) && method === 'PATCH') {
    const o = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(Number(m[1])).first();
    if (!o) return fail(404, 'No such order.');
    const b = await readJson(request, 4096);
    if (!STATUSES.includes(b.status)) return fail(400, 'Bad status.');
    const stmts = [env.DB.prepare(`UPDATE orders SET status = ? WHERE id = ?`).bind(b.status, o.id)];
    const lines = JSON.parse(o.items);
    if (b.status === 'cancelled' && o.status !== 'cancelled')       // put the stock back
      for (const l of lines) stmts.push(env.DB.prepare(`UPDATE products SET stock = stock + ? WHERE id = ?`).bind(l.qty, l.id));
    if (o.status === 'cancelled' && b.status !== 'cancelled')       // un-cancel: take it out again
      for (const l of lines) stmts.push(env.DB.prepare(`UPDATE products SET stock = MAX(0, stock - ?) WHERE id = ?`).bind(l.qty, l.id));
    await env.DB.batch(stmts);
    return json(orderOut(await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(o.id).first()));
  }
  return fail(404, 'Not found');
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const isApi = url.pathname.startsWith('/api/'), img = /^\/uploads\/([a-f0-9]{24})$/.exec(url.pathname);
      if (!isApi && !img) return env.ASSETS.fetch(request);
      await ensureReady(env);
      if (img && request.method === 'GET') return serveImage(env, img[1]);
      if (isApi) return await api(request, env, url);
      return new Response('Not found', { status: 404 });
    } catch (e) {
      if (e instanceof HttpError) return fail(e.code, e.message);
      console.error(e);
      return fail(500, 'Something went wrong.');
    }
  },
};
