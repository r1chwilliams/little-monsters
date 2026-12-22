import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import { makeD1 } from './d1-shim.mjs';

const env = { DB: makeD1(), ASSETS: { fetch: async () => new Response('<html>assets</html>', { headers: { 'Content-Type': 'text/html' } }) } };
let cookie = '';
async function call(path, { method = 'GET', body, auth = false, e = env } = {}) {
  const headers = { 'CF-Connecting-IP': '1.2.3.4' };
  if (body) headers['Content-Type'] = 'application/json';
  if (auth) headers.Cookie = cookie;
  const res = await worker.fetch(new Request('https://shop.test' + path, { method, headers, body: body && JSON.stringify(body) }), e);
  const type = res.headers.get('Content-Type') || '';
  return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : await res.arrayBuffer(), res };
}
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const order = (items, extra = {}) => call('/api/orders', { method: 'POST', body: { name: 'Ava', email: 'mum@example.com', items, ...extra } });
const stockOf = async id => (await call('/api/products')).data.find(p => p.id === id)?.stock;
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('  ok  ' + name); };

await t('pages fall through to static assets', async () => { assert.equal((await worker.fetch(new Request('https://shop.test/'), env)).status, 200); });
await t('shop starts with the six seed monsters', async () => { const r = await call('/api/products'); assert.equal(r.status, 200); assert.equal(r.data.length, 6); assert.equal(r.data[0].name, 'Googly Eye Gremlin'); assert.equal('visible' in r.data[0], false); });
await t('admin is locked until ADMIN_PASSWORD is set', async () => {
  assert.equal((await call('/api/admin/login', { method: 'POST', body: { password: 'x' } })).status, 503);
  assert.equal((await call('/api/admin/orders', { auth: true })).status, 401);
});
env.ADMIN_PASSWORD = 'testpw';
await t('admin routes need a login', async () => { assert.equal((await call('/api/admin/orders')).status, 401); assert.equal((await call('/api/admin/products')).status, 401); });
await t('wrong password rejected, right one gives a cookie', async () => {
  assert.equal((await call('/api/admin/login', { method: 'POST', body: { password: 'nope' } })).status, 401);
  const ok = await call('/api/admin/login', { method: 'POST', body: { password: 'testpw' } });
  assert.equal(ok.status, 200);
  const sc = ok.headers.get('Set-Cookie'); assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Strict/);
  cookie = sc.split(';')[0];
  assert.equal((await call('/api/admin/me', { auth: true })).status, 200);
});
await t('a forged or tampered cookie is refused', async () => {
  const saved = cookie; cookie = 'lm_admin=9999999999999.' + 'a'.repeat(64);
  assert.equal((await call('/api/admin/me', { auth: true })).status, 401); cookie = saved;
});
await t('placing an order takes stock and numbers from 1001', async () => {
  const r = await order([{ id: 'p1', qty: 2 }]); assert.equal(r.status, 201); assert.equal(r.data.id, 1001); assert.equal(r.data.total, 1300);
  assert.equal(await stockOf('p1'), 3);
  assert.equal((await order([{ id: 'p2', qty: 1 }])).data.id, 1002);
});
await t('orders are validated (stock, email, name, empty, unknown item)', async () => {
  assert.equal((await order([{ id: 'p1', qty: 9 }])).status, 409);
  assert.equal((await order([{ id: 'p1', qty: 1 }], { email: 'nope' })).status, 400);
  assert.equal((await order([{ id: 'p1', qty: 1 }], { name: ' ' })).status, 400);
  assert.equal((await order([])).status, 400);
  assert.equal((await order([{ id: 'zzz', qty: 1 }])).status, 409);
  assert.equal(await stockOf('p1'), 3);
});
await t('two people grabbing the last one: only one wins', async () => {
  await call('/api/admin/products/p3', { method: 'PUT', auth: true, body: { name: 'Spooky Spot Bookmark', price: 2.5, stock: 1, category: 'Cards & Paper' } });
  const [a, b] = await Promise.all([order([{ id: 'p3', qty: 1 }]), order([{ id: 'p3', qty: 1 }])]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]); assert.equal(await stockOf('p3'), 0);
});
await t('admin sees orders; cancelling restocks, un-cancelling takes it again', async () => {
  const list = (await call('/api/admin/orders', { auth: true })).data; assert.equal(list[0].id > list[list.length - 1].id, true);
  const o = list.find(x => x.id === 1001); assert.equal(o.customer.name, 'Ava'); assert.equal(o.items[0].qty, 2);
  assert.equal((await call('/api/admin/orders/1001', { method: 'PATCH', auth: true, body: { status: 'cancelled' } })).status, 200); assert.equal(await stockOf('p1'), 5);
  await call('/api/admin/orders/1001', { method: 'PATCH', auth: true, body: { status: 'making' } }); assert.equal(await stockOf('p1'), 3);
  assert.equal((await call('/api/admin/orders/1001', { method: 'PATCH', auth: true, body: { status: 'bogus' } })).status, 400);
  assert.equal((await call('/api/admin/orders/9999', { method: 'PATCH', auth: true, body: { status: 'sent' } })).status, 404);
});
await t('stats add up', async () => {
  await call('/api/admin/orders/1002', { method: 'PATCH', auth: true, body: { status: 'cancelled' } });
  const s = (await call('/api/admin/stats', { auth: true })).data; assert.equal(s.totalOrders, 3); assert.equal(s.newOrders, 1); assert.equal(s.earned, 1300 + 250);
  assert.equal(s.lowStock.some(x => x.id === 'p3'), true);
});
let imgId;
await t('add an item with a photo, then the photo is served', async () => {
  const r = await call('/api/admin/products', { method: 'POST', auth: true, body: { name: 'Test Blob', price: '4.50', stock: 3, category: 'Art', color: '#112233', imageData: PNG } });
  assert.equal(r.status, 201); assert.equal(r.data.price, 450); assert.match(r.data.image, /^[a-f0-9]{24}$/); imgId = r.data.image;
  const img = await call('/uploads/' + imgId); assert.equal(img.status, 200); assert.equal(img.headers.get('Content-Type'), 'image/png'); assert.equal(img.data.byteLength, 70);
  assert.equal((await call('/api/products')).data.some(p => p.name === 'Test Blob'), true);
});
await t('fake pictures and oversized pictures are refused', async () => {
  const bad = (imageData) => call('/api/admin/products', { method: 'POST', auth: true, body: { name: 'X', price: 1, stock: 1, imageData } });
  assert.equal((await bad('data:image/png;base64,aGVsbG8=')).status, 400);
  assert.equal((await bad('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).status, 400);
  assert.equal((await bad('data:image/png;base64,' + 'A'.repeat(1_500_000))).status, 413);
  assert.equal((await call('/uploads/' + 'f'.repeat(24))).status, 404);
});
await t('hidden items leave the shop but stay in admin', async () => {
  const id = (await call('/api/admin/products', { auth: true })).data.find(p => p.name === 'Test Blob').id;
  await call('/api/admin/products/' + id, { method: 'PUT', auth: true, body: { name: 'Test Blob', price: 4.5, stock: 3, category: 'Art', visible: false } });
  assert.equal((await call('/api/products')).data.some(p => p.id === id), false);
  assert.equal((await call('/api/admin/products', { auth: true })).data.find(p => p.id === id).visible, false);
  assert.equal((await order([{ id, qty: 1 }])).status, 409);
});
await t('removing the photo and deleting the item clean up the image', async () => {
  const id = (await call('/api/admin/products', { auth: true })).data.find(p => p.name === 'Test Blob').id;
  await call('/api/admin/products/' + id, { method: 'PUT', auth: true, body: { name: 'Test Blob', price: 4.5, stock: 3, category: 'Art', removeImage: true } });
  assert.equal((await call('/uploads/' + imgId)).status, 404);
  assert.equal((await call('/api/admin/products/' + id, { method: 'DELETE', auth: true })).status, 200);
  assert.equal((await call('/api/admin/products', { auth: true })).data.some(p => p.id === id), false);
});
await t('deleting every item does not bring the seed items back', async () => {
  for (const p of (await call('/api/admin/products', { auth: true })).data) await call('/api/admin/products/' + p.id, { method: 'DELETE', auth: true });
  assert.equal((await call('/api/products')).data.length, 0);
});
await t('login is rate limited after 10 wrong tries', async () => {
  const e = env; let last;
  for (let i = 0; i < 11; i++) last = await worker.fetch(new Request('https://shop.test/api/admin/login', { method: 'POST', headers: { 'CF-Connecting-IP': '9.9.9.9', 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'bad' + i }) }), e);
  assert.equal(last.status, 429);
});
console.log(`\n${n} checks passed`);
