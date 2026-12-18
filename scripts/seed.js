// Creates the judges' test account with sample lists. Safe to run more than once.
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool, init } = require('../db');

const EMAIL = process.env.SEED_EMAIL || 'judge@example.com';
const PASSWORD = process.env.SEED_PASSWORD || 'JudgeTest2026!';

(async () => {
  await init();
  await pool.query('DELETE FROM users WHERE email = $1', [EMAIL]);
  const hash = await bcrypt.hash(PASSWORD, 12);
  const u = (await pool.query('INSERT INTO users (email, password_hash) VALUES ($1,$2) RETURNING id', [EMAIL, hash])).rows[0];
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const data = [
    ['Groceries', [['Milk', true, null], ['Eggs', true, null], ['Tomatoes', false, day(1)], ['Rice (2 kg)', false, null], ['Cooking oil', false, day(-2)]]],
    ['Work', [['Reply to client emails', true, null], ['Prepare Monday demo', false, day(3)], ['Submit timesheet', false, day(-1)], ['Review pull requests', false, null]]],
    ['Weekend plans', [['Call Mum', false, null], ['Clean the kitchen', true, null]]],
  ];
  for (const [name, items] of data) {
    const l = (await pool.query('INSERT INTO lists (user_id, name) VALUES ($1,$2) RETURNING id', [u.id, name])).rows[0];
    for (const [text, done, due] of items) {
      await pool.query('INSERT INTO items (list_id, text, done, due_date) VALUES ($1,$2,$3,$4)', [l.id, text, done, due]);
    }
  }
  console.log(`Seeded ${EMAIL} with ${data.length} lists.`);
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
