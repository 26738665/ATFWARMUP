# Tasks

A to-do list web app with user accounts. People sign up, make lists, add items and tick them off. Everything is stored on the server, so the same lists show up on any browser or device.

**Live app:** https://todo-app-5tf1.onrender.com
**Test account:** `judge@example.com` / `JudgeTest2026!` (three lists, a mix of done and open items, one overdue)

## What it does

Everything in the brief's required list works on the live URL:

- Sign up, log in and log out with email and password. Clear errors for empty fields, wrong credentials and duplicate accounts.
- Sessions last 7 days and survive page refreshes and server restarts.
- Signed-out visitors get a 401 from the API and are sent to the login page.
- Create, rename and delete lists (delete asks for confirmation). Each list shows how many items are still open.
- Add, edit, tick, untick and delete items. Done items are struck through and sorted to the bottom.
- Each user only ever sees their own data. Every query filters by the logged-in user, and asking for someone else's list or item returns 404.

Stretch goals included: drag-and-drop reordering (mouse and touch, or arrow keys on the handle), due dates with overdue highlighting, All / Open / Done filter, "Clear completed", dark mode (follows the system, with a toggle), keyboard use and screen-reader labels, and automated tests that run on every push.

Not done: password reset, Google/GitHub sign-in, list sharing.

## Stack

- Node.js 22 and Express 5
- PostgreSQL (`pg`), sessions stored in Postgres (`connect-pg-simple`)
- `bcryptjs` for password hashing (cost 12), `helmet` for security headers, `express-rate-limit` on login and sign-up
- Plain HTML, CSS and JavaScript on the front end. No build step.
- Hosted on Render (web service plus managed Postgres). `render.yaml` describes both.

## Run it locally

You need Node 20 or newer and a Postgres database. The easiest way to get one is Docker:

```bash
git clone <repo-url> && cd <repo>
cp .env.example .env          # then set SESSION_SECRET
docker compose up -d          # starts Postgres on port 5432
npm install
npm run seed                  # optional: creates the test account above
npm start                     # http://localhost:3000
```

Tables are created automatically on first start.

### Tests

```bash
TEST_DATABASE_URL=postgres://todo:todo@localhost:5432/todo npm test
```

The tests use a separate set of `@test.local` accounts and clean up after themselves. They cover sign-up and login rules, session persistence, password hashing, the full list and item lifecycle, and that one user cannot read, edit or delete another user's lists or items.

## Deploy

On Render: New → Blueprint → pick this repo. It reads `render.yaml`, creates the database, generates `SESSION_SECRET` and sets `DATABASE_URL`. Once it is live, create the test account by running the seed script against the hosted database:

```bash
DATABASE_URL="<external connection string from Render>" npm run seed
```

Any host that runs Node and gives you a Postgres connection string works the same way. Set `NODE_ENV=production`, `SESSION_SECRET` and `DATABASE_URL`. In production the app redirects HTTP to HTTPS, marks the session cookie `Secure`, and refuses to start without a session secret.

## Security notes

- Passwords are hashed with bcrypt; plain text is never stored or logged.
- Secrets live in environment variables. `.env` is git-ignored.
- Session cookie is `HttpOnly`, `SameSite=Lax` and `Secure` in production. The session id is regenerated on login and sign-up.
- State-changing API calls need a JSON body and reject a mismatched `Origin` header.
- A strict Content-Security-Policy is set; the front end writes user text with `textContent`, never `innerHTML`.
- Login does the same amount of work whether or not the email exists, and returns the same message either way.

## Known issues

- Render's free web service sleeps after about 15 minutes idle, so the first request after a pause can take 30 to 60 seconds. Render's free Postgres is deleted after 30 days; upgrade it or point `DATABASE_URL` at Neon or Supabase if the app needs to outlive the judging period.
- Passwords longer than 72 characters are rejected (a bcrypt limit).
- There is no password reset, so a forgotten password means a new account.
- Renaming a list uses the browser's built-in prompt box.

## Test account

- Email: judge@example.com
- Password: JudgeTest2026!
- The free hosting tier sleeps when idle, so the first load can take about a minute.
