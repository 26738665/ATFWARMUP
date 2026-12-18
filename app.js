require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const PgStore = require('connect-pg-simple')(session);
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const { pool } = require('./db');

const isProd = process.env.NODE_ENV === 'production';
const BCRYPT_COST = process.env.NODE_ENV === 'test' ? 4 : 12;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_COST);

if (isProd && !process.env.SESSION_SECRET) {
  console.error('SESSION_SECRET must be set in production.');
  process.exit(1);
}

const app = express();
if (isProd) app.set('trust proxy', 1); // behind the host's HTTPS proxy
app.disable('x-powered-by');

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        upgradeInsecureRequests: isProd ? [] : null,
      },
    },
    hsts: isProd,
  })
);

// Redirect plain HTTP to HTTPS in production.
if (isProd) {
  app.use((req, res, next) => {
    if (req.secure) return next();
    res.redirect(301, 'https://' + req.headers.host + req.originalUrl);
  });
}

app.use(express.json({ limit: '10kb' }));

app.use(
  session({
    store: new PgStore({ pool, tableName: 'session', createTableIfMissing: false }),
    name: 'sid',
    secret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      maxAge: 1000 * 60 * 60 * 24 * 7, // 7 days, refreshed on activity
    },
  })
);

// CSRF defence for state-changing requests: JSON bodies only, and the Origin
// header (when present) must match this host. SameSite=Lax cookies add a second layer.
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    let host;
    try { host = new URL(origin).host; } catch { host = null; }
    if (host !== req.get('host')) return res.status(403).json({ error: 'Cross-origin request blocked.' });
  }
  if (req.method !== 'DELETE' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Expected JSON.' });
  }
  next();
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 1000 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in a few minutes.' },
});

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Please log in.' });
  next();
}

function cleanText(v, max) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!t || t.length > max) return null;
  return t;
}

function parseId(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2147483647 ? n : null;
}

function parseDue(v) {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = new Date(v + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? undefined : v;
}

/* ---------- auth ---------- */

function credentials(body) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  return { email, password };
}

app.post('/api/signup', authLimiter, wrap(async (req, res) => {
  const { email, password } = credentials(req.body || {});
  if (!email || !password) return res.status(400).json({ error: 'Enter your email and a password.' });
  if (!EMAIL_RE.test(email) || email.length > 254) return res.status(400).json({ error: 'That email address does not look right.' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  if (password.length > 72) return res.status(400).json({ error: 'Password must be 72 characters or fewer.' });
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  let user;
  try {
    const r = await pool.query('INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email', [email, hash]);
    user = r.rows[0];
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'An account with that email already exists. Try logging in.' });
    throw e;
  }
  await new Promise((ok, no) => req.session.regenerate((e) => (e ? no(e) : ok())));
  req.session.userId = user.id;
  res.status(201).json({ user });
}));

app.post('/api/login', authLimiter, wrap(async (req, res) => {
  const { email, password } = credentials(req.body || {});
  if (!email || !password) return res.status(400).json({ error: 'Enter your email and password.' });
  const r = await pool.query('SELECT id, email, password_hash FROM users WHERE email = $1', [email]);
  const row = r.rows[0];
  const ok = await bcrypt.compare(password, row ? row.password_hash : DUMMY_HASH);
  if (!row || !ok) return res.status(401).json({ error: 'Wrong email or password.' });
  await new Promise((ok2, no) => req.session.regenerate((e) => (e ? no(e) : ok2())));
  req.session.userId = row.id;
  res.json({ user: { id: row.id, email: row.email } });
}));

app.post('/api/logout', (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('sid');
    res.json({ ok: true });
  });
});

app.get('/api/me', wrap(async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not logged in.' });
  const r = await pool.query('SELECT id, email FROM users WHERE id = $1', [req.session.userId]);
  if (!r.rows[0]) return res.status(401).json({ error: 'Not logged in.' });
  res.json({ user: r.rows[0] });
}));

/* ---------- lists ---------- */

const LIST_SQL = `
  SELECT l.id, l.name,
         COUNT(i.id) FILTER (WHERE NOT i.done)::int AS open_count,
         COUNT(i.id)::int AS total_count
  FROM lists l LEFT JOIN items i ON i.list_id = l.id
  WHERE l.user_id = $1 AND ($2::int IS NULL OR l.id = $2)
  GROUP BY l.id ORDER BY l.created_at, l.id`;

app.get('/api/lists', requireAuth, wrap(async (req, res) => {
  const r = await pool.query(LIST_SQL, [req.session.userId, null]);
  res.json({ lists: r.rows });
}));

app.post('/api/lists', requireAuth, wrap(async (req, res) => {
  const name = cleanText((req.body || {}).name, 100);
  if (!name) return res.status(400).json({ error: 'Give the list a name (up to 100 characters).' });
  const r = await pool.query('INSERT INTO lists (user_id, name) VALUES ($1, $2) RETURNING id', [req.session.userId, name]);
  const l = await pool.query(LIST_SQL, [req.session.userId, r.rows[0].id]);
  res.status(201).json({ list: l.rows[0] });
}));

app.patch('/api/lists/:id', requireAuth, wrap(async (req, res) => {
  const id = parseId(req.params.id);
  const name = cleanText((req.body || {}).name, 100);
  if (!id) return res.status(404).json({ error: 'List not found.' });
  if (!name) return res.status(400).json({ error: 'Give the list a name (up to 100 characters).' });
  const r = await pool.query('UPDATE lists SET name = $1 WHERE id = $2 AND user_id = $3 RETURNING id', [name, id, req.session.userId]);
  if (!r.rowCount) return res.status(404).json({ error: 'List not found.' });
  const l = await pool.query(LIST_SQL, [req.session.userId, id]);
  res.json({ list: l.rows[0] });
}));

app.delete('/api/lists/:id', requireAuth, wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'List not found.' });
  const r = await pool.query('DELETE FROM lists WHERE id = $1 AND user_id = $2', [id, req.session.userId]);
  if (!r.rowCount) return res.status(404).json({ error: 'List not found.' });
  res.json({ ok: true });
}));

/* ---------- items ---------- */

const ITEM_COLS = "i.id, i.list_id, i.text, i.done, to_char(i.due_date, 'YYYY-MM-DD') AS due_date";

async function ownsList(userId, listId) {
  const r = await pool.query('SELECT 1 FROM lists WHERE id = $1 AND user_id = $2', [listId, userId]);
  return r.rowCount > 0;
}

app.get('/api/lists/:id/items', requireAuth, wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id || !(await ownsList(req.session.userId, id))) return res.status(404).json({ error: 'List not found.' });
  const items = await pool.query(`SELECT ${ITEM_COLS} FROM items i WHERE i.list_id = $1 ORDER BY i.done, i.position, i.id`, [id]);
  const list = await pool.query(LIST_SQL, [req.session.userId, id]);
  res.json({ list: list.rows[0], items: items.rows });
}));

app.post('/api/lists/:id/items', requireAuth, wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id || !(await ownsList(req.session.userId, id))) return res.status(404).json({ error: 'List not found.' });
  const body = req.body || {};
  const text = cleanText(body.text, 500);
  if (!text) return res.status(400).json({ error: 'Type something for the item (up to 500 characters).' });
  const due = body.due_date === undefined ? null : parseDue(body.due_date);
  if (due === undefined) return res.status(400).json({ error: 'Due date must look like 2026-12-31.' });
  const r = await pool.query(
    `INSERT INTO items (list_id, text, due_date, position)
     VALUES ($1, $2, $3, COALESCE((SELECT MAX(position) + 1 FROM items WHERE list_id = $1), 0))
     RETURNING id, list_id, text, done, to_char(due_date, 'YYYY-MM-DD') AS due_date`,
    [id, text, due]
  );
  res.status(201).json({ item: r.rows[0] });
}));

app.patch('/api/items/:id', requireAuth, wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Item not found.' });
  const body = req.body || {};
  const sets = [];
  const vals = [];
  if ('text' in body) {
    const t = cleanText(body.text, 500);
    if (!t) return res.status(400).json({ error: 'Item text cannot be empty (500 characters max).' });
    vals.push(t); sets.push(`text = $${vals.length}`);
  }
  if ('done' in body) {
    if (typeof body.done !== 'boolean') return res.status(400).json({ error: 'done must be true or false.' });
    vals.push(body.done); sets.push(`done = $${vals.length}`);
  }
  if ('due_date' in body) {
    const d = parseDue(body.due_date);
    if (d === undefined) return res.status(400).json({ error: 'Due date must look like 2026-12-31.' });
    vals.push(d); sets.push(`due_date = $${vals.length}`);
  }
  if (!sets.length) return res.status(400).json({ error: 'Nothing to update.' });
  vals.push(id, req.session.userId);
  const r = await pool.query(
    `UPDATE items SET ${sets.join(', ')}
     WHERE id = $${vals.length - 1} AND list_id IN (SELECT id FROM lists WHERE user_id = $${vals.length})
     RETURNING id, list_id, text, done, to_char(due_date, 'YYYY-MM-DD') AS due_date`,
    vals
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Item not found.' });
  res.json({ item: r.rows[0] });
}));

app.delete('/api/items/:id', requireAuth, wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Item not found.' });
  const r = await pool.query(
    'DELETE FROM items WHERE id = $1 AND list_id IN (SELECT id FROM lists WHERE user_id = $2)',
    [id, req.session.userId]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Item not found.' });
  res.json({ ok: true });
}));

app.put('/api/lists/:id/order', requireAuth, wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id || !(await ownsList(req.session.userId, id))) return res.status(404).json({ error: 'List not found.' });
  const ids = (req.body || {}).ids;
  if (!Array.isArray(ids) || ids.length > 2000 || !ids.every((n) => parseId(n))) return res.status(400).json({ error: 'Bad order.' });
  const own = await pool.query('SELECT id FROM items WHERE list_id = $1', [id]);
  const have = new Set(own.rows.map((r) => r.id));
  if (new Set(ids).size !== ids.length || !ids.every((n) => have.has(n))) return res.status(400).json({ error: 'Bad order.' });
  if (ids.length) await pool.query('UPDATE items SET position = o.pos FROM (SELECT x AS id, ord - 1 AS pos FROM unnest($1::int[]) WITH ORDINALITY AS t(x, ord)) o WHERE items.id = o.id AND items.list_id = $2', [ids, id]);
  res.json({ ok: true });
}));

app.delete('/api/lists/:id/completed', requireAuth, wrap(async (req, res) => {
  const id = parseId(req.params.id);
  if (!id || !(await ownsList(req.session.userId, id))) return res.status(404).json({ error: 'List not found.' });
  const r = await pool.query('DELETE FROM items WHERE list_id = $1 AND done', [id]);
  res.json({ removed: r.rowCount });
}));

app.get('/healthz', (req, res) => res.send('ok'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
});

module.exports = app;
