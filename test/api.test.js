process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!process.env.DATABASE_URL) throw new Error('Set TEST_DATABASE_URL (or DATABASE_URL) to run tests.');

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pool, init } = require('../db');
const app = require('../app');

let server, base;
before(async () => {
  await init();
  await pool.query("DELETE FROM users WHERE email LIKE '%@test.local'");
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await pool.query("DELETE FROM users WHERE email LIKE '%@test.local'");
  server.close(); await pool.end();
});

// A tiny client that keeps its own cookie, like a browser would.
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined || method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let json = null; try { json = await res.json(); } catch { /* none */ }
    return { status: res.status, json };
  };
}

const rnd = () => Math.random().toString(36).slice(2, 8);

test('signed-out visitors cannot reach list data', async () => {
  const c = client();
  for (const [m, p] of [['GET', '/api/lists'], ['POST', '/api/lists'], ['GET', '/api/lists/1/items'], ['PATCH', '/api/items/1'], ['DELETE', '/api/items/1']]) {
    const r = await c(m, p, {});
    assert.equal(r.status, 401, `${m} ${p}`);
  }
});

test('signup validation and duplicate accounts', async () => {
  const c = client(); const email = `a${rnd()}@test.local`;
  assert.equal((await c('POST', '/api/signup', {})).status, 400);
  assert.equal((await c('POST', '/api/signup', { email: 'nope', password: 'longenough1' })).status, 400);
  assert.equal((await c('POST', '/api/signup', { email, password: 'short' })).status, 400);
  assert.equal((await c('POST', '/api/signup', { email, password: 'longenough1' })).status, 201);
  const dup = await client()('POST', '/api/signup', { email: email.toUpperCase(), password: 'longenough1' });
  assert.equal(dup.status, 409);
});

test('login, session persistence, logout, wrong credentials', async () => {
  const email = `b${rnd()}@test.local`;
  await client()('POST', '/api/signup', { email, password: 'longenough1' });
  const c = client();
  assert.equal((await c('POST', '/api/login', { email, password: 'wrongwrong' })).status, 401);
  assert.equal((await c('POST', '/api/login', { email: 'ghost@test.local', password: 'wrongwrong' })).status, 401);
  assert.equal((await c('POST', '/api/login', { email: '', password: '' })).status, 400);
  assert.equal((await c('POST', '/api/login', { email, password: 'longenough1' })).status, 200);
  assert.equal((await c('GET', '/api/me')).json.user.email, email);
  assert.equal((await c('GET', '/api/me')).status, 200); // still logged in on a later request
  await c('POST', '/api/logout', {});
  assert.equal((await c('GET', '/api/me')).status, 401);
  assert.equal((await c('GET', '/api/lists')).status, 401);
});

test('passwords are stored hashed', async () => {
  const email = `h${rnd()}@test.local`;
  await client()('POST', '/api/signup', { email, password: 'plaintext-check-1' });
  const r = await pool.query('SELECT password_hash FROM users WHERE email=$1', [email]);
  assert.notEqual(r.rows[0].password_hash, 'plaintext-check-1');
  assert.match(r.rows[0].password_hash, /^\$2[aby]\$/);
});

test('lists and items: full CRUD with open counts', async () => {
  const c = client();
  await c('POST', '/api/signup', { email: `c${rnd()}@test.local`, password: 'longenough1' });
  assert.equal((await c('POST', '/api/lists', { name: '   ' })).status, 400);
  const l = (await c('POST', '/api/lists', { name: 'Groceries' })).json.list;
  assert.equal(l.open_count, 0);
  assert.equal((await c('PATCH', `/api/lists/${l.id}`, { name: 'Food' })).json.list.name, 'Food');

  const i1 = (await c('POST', `/api/lists/${l.id}/items`, { text: 'Milk' })).json.item;
  const i2 = (await c('POST', `/api/lists/${l.id}/items`, { text: 'Eggs', due_date: '2026-12-31' })).json.item;
  assert.equal(i2.due_date, '2026-12-31');
  assert.equal((await c('POST', `/api/lists/${l.id}/items`, { text: '' })).status, 400);
  assert.equal((await c('POST', `/api/lists/${l.id}/items`, { text: 'x', due_date: '2026-02-31' })).status, 400);
  assert.equal((await c('GET', '/api/lists')).json.lists[0].open_count, 2);

  assert.equal((await c('PATCH', `/api/items/${i1.id}`, { done: true })).json.item.done, true);
  assert.equal((await c('GET', '/api/lists')).json.lists[0].open_count, 1);
  assert.equal((await c('PATCH', `/api/items/${i1.id}`, { done: false })).json.item.done, false);
  assert.equal((await c('PATCH', `/api/items/${i1.id}`, { text: 'Oat milk' })).json.item.text, 'Oat milk');
  assert.equal((await c('PATCH', `/api/items/${i1.id}`, { text: '  ' })).status, 400);

  await c('PATCH', `/api/items/${i2.id}`, { done: true });
  assert.equal((await c('DELETE', `/api/lists/${l.id}/completed`)).json.removed, 1);
  assert.equal((await c('DELETE', `/api/items/${i1.id}`)).status, 200);
  assert.equal((await c('GET', `/api/lists/${l.id}/items`)).json.items.length, 0);
  assert.equal((await c('DELETE', `/api/lists/${l.id}`)).status, 200);
  assert.equal((await c('GET', '/api/lists')).json.lists.length, 0);
});

test('data persists across separate sessions (other browser/device)', async () => {
  const email = `d${rnd()}@test.local`;
  const a = client();
  await a('POST', '/api/signup', { email, password: 'longenough1' });
  const l = (await a('POST', '/api/lists', { name: 'Shared across devices' })).json.list;
  await a('POST', `/api/lists/${l.id}/items`, { text: 'hello' });
  const b = client();
  await b('POST', '/api/login', { email, password: 'longenough1' });
  const got = await b('GET', '/api/lists');
  assert.equal(got.json.lists[0].name, 'Shared across devices');
  assert.equal(got.json.lists[0].open_count, 1);
});

test('one user can never read or change another user\'s data', async () => {
  const alice = client(), bob = client();
  await alice('POST', '/api/signup', { email: `alice${rnd()}@test.local`, password: 'longenough1' });
  await bob('POST', '/api/signup', { email: `bob${rnd()}@test.local`, password: 'longenough1' });
  const l = (await alice('POST', '/api/lists', { name: 'Alice private' })).json.list;
  const it = (await alice('POST', `/api/lists/${l.id}/items`, { text: 'secret' })).json.item;

  assert.deepEqual((await bob('GET', '/api/lists')).json.lists, []);
  assert.equal((await bob('GET', `/api/lists/${l.id}/items`)).status, 404);
  assert.equal((await bob('PATCH', `/api/lists/${l.id}`, { name: 'hacked' })).status, 404);
  assert.equal((await bob('DELETE', `/api/lists/${l.id}`)).status, 404);
  assert.equal((await bob('POST', `/api/lists/${l.id}/items`, { text: 'injected' })).status, 404);
  assert.equal((await bob('PATCH', `/api/items/${it.id}`, { text: 'hacked', done: true })).status, 404);
  assert.equal((await bob('DELETE', `/api/items/${it.id}`)).status, 404);
  assert.equal((await bob('DELETE', `/api/lists/${l.id}/completed`)).status, 404);

  const after = await alice('GET', `/api/lists/${l.id}/items`);
  assert.equal(after.json.list.name, 'Alice private');
  assert.equal(after.json.items[0].text, 'secret');
  assert.equal(after.json.items[0].done, false);
});

test('bad ids and cross-origin writes are rejected', async () => {
  const c = client();
  await c('POST', '/api/signup', { email: `e${rnd()}@test.local`, password: 'longenough1' });
  assert.equal((await c('GET', '/api/lists/abc/items')).status, 404);
  assert.equal((await c('GET', '/api/lists/99999999999/items')).status, 404);
  const res = await fetch(base + '/api/lists', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{"name":"x"}' });
  assert.equal(res.status, 403);
});

test('SPA index and security headers are served', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('content-security-policy'));
  assert.match(await res.text(), /<title>Tasks<\/title>/);
});

test('items can be reordered, and only with ids from the user\'s own list', async () => {
  const c = client(), other = client();
  await c('POST', '/api/signup', { email: `r${rnd()}@test.local`, password: 'longenough1' });
  await other('POST', '/api/signup', { email: `r2${rnd()}@test.local`, password: 'longenough1' });
  const l = (await c('POST', '/api/lists', { name: 'Order' })).json.list;
  const ids = [];
  for (const t of ['one', 'two', 'three']) ids.push((await c('POST', `/api/lists/${l.id}/items`, { text: t })).json.item.id);
  assert.deepEqual((await c('GET', `/api/lists/${l.id}/items`)).json.items.map((i) => i.text), ['one', 'two', 'three']);
  assert.equal((await c('PUT', `/api/lists/${l.id}/order`, { ids: [ids[2], ids[0], ids[1]] })).status, 200);
  assert.deepEqual((await c('GET', `/api/lists/${l.id}/items`)).json.items.map((i) => i.text), ['three', 'one', 'two']);
  assert.equal((await c('PUT', `/api/lists/${l.id}/order`, { ids: [ids[0], ids[0]] })).status, 400);
  assert.equal((await c('PUT', `/api/lists/${l.id}/order`, { ids: [ids[0], 999999] })).status, 400);
  assert.equal((await other('PUT', `/api/lists/${l.id}/order`, { ids })).status, 404);
});
