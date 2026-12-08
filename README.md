# Tracker

Personal tracker (sleep for now; gym, food and money later).
Plain HTML/CSS/JS ES modules, no build step. Hosted on GitHub Pages, data in Supabase.

## Run locally

```
python -m http.server 8000
```
Open http://localhost:8000. Run the tests with `npm test` (Node 20+; no dependencies).

## Layout

| Path | What |
|---|---|
| `index.html`, `css/`, `icons/`, `manifest.webmanifest` | App shell, installable on a phone |
| `sw.js` | Network-first service worker; cache is only used offline. Never touches Supabase requests |
| `js/config.js` | Supabase URL + **publishable** key (never the secret / service_role key) |
| `js/app.js` | Login, routing (`#/<tracker>/<section>`) |
| `js/lib/` | Shared helpers: Riga time & DST (`time.js`), CSV, DOM |
| `js/trackers/registry.js` | List of trackers |
| `js/trackers/sleep/` | Sleep tracker: UI, API, stats, charts |
| `sql/` | One SQL file per tracker: table, Row Level Security, grants |
| `tests/` | Node tests for the time logic and stats |

## Adding a tracker

1. `sql/00N_<name>.sql`: own table with `user_id uuid default auth.uid()`, RLS policies
   `(select auth.uid()) = user_id`, and `grant … to authenticated` (copy `001_sleep.sql`).
2. `js/trackers/<name>/<name>.js` exporting `async mount(root, ctx)` that returns
   `{ route(sub, params), unmount() }`. `ctx` has `supabase`, `user`, `toast`.
3. Add one line to `js/trackers/registry.js`.

## Time handling

All times are Europe/Riga. Bedtime later on the clock than wake-up means the previous day.
Bedtime and wake-up are stored as exact instants (`timestamptz`), so the database's
`duration_min` is correct on DST nights (23:00 → 07:00 is 7 h in late March and 9 h in late October).
Average clock times use a circular mean, so 23:00 and 01:00 average to 00:00.
