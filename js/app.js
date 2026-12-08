// App shell: login/logout, tracker navigation and hash routing.
// Routes look like  #/<tracker>/<section>?key=value   e.g. #/sleep/log?date=2026-12-08

import { supabase, isConfigured } from './supabase.js';
import { trackers } from './trackers/registry.js';
import { $, esc, toast } from './lib/dom.js';

const screens = ['setup-view', 'login-view', 'app-view'];
function show(id) {
  for (const s of screens) $(`#${s}`).hidden = s !== id;
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service worker:', e));
  });
}

let user = null;
let active = null;      // { id, instance }
let routeToken = 0;

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  const [trackerId, sub] = path.split('/');
  return { trackerId, sub, params: Object.fromEntries(new URLSearchParams(query)) };
}

async function route() {
  if (!user) return;
  const token = ++routeToken;
  const { trackerId, sub, params } = parseHash();
  const def = trackers.find((t) => t.id === trackerId) || trackers[0];
  if (def.id !== trackerId) {
    history.replaceState(null, '', `#/${def.id}/${sub || ''}`);
  }

  for (const a of document.querySelectorAll('#tracker-nav a')) {
    a.setAttribute('aria-current', a.dataset.id === def.id ? 'page' : 'false');
  }

  if (active?.id !== def.id) {
    active?.instance.unmount();
    active = null;
    const root = $('#tracker-root');
    root.innerHTML = '<p class="muted center">Loading…</p>';
    try {
      const mod = await def.load();
      const instance = await mod.mount(root, { supabase, user, toast });
      if (token !== routeToken) { instance.unmount(); return; }
      active = { id: def.id, instance };
    } catch (e) {
      console.error(e);
      root.innerHTML = `<div class="card error-card"><p>Could not load ${esc(def.title)}: ${esc(e.message)}</p></div>`;
      return;
    }
  }
  if (token === routeToken) active.instance.route(sub, params);
}

function startApp(sessionUser) {
  user = sessionUser;
  $('#user-email').textContent = user.email || '';
  const nav = $('#tracker-nav');
  nav.innerHTML = trackers.map((t) => `<a href="#/${t.id}" data-id="${t.id}">${esc(t.title)}</a>`).join('');
  nav.hidden = trackers.length < 2;
  show('app-view');
  route();
}

function stopApp() {
  user = null;
  routeToken++;
  active?.instance.unmount();
  active = null;
  show('login-view');
}

function init() {
  if (!isConfigured) {
    show('setup-view');
    return;
  }

  window.addEventListener('hashchange', route);

  $('#login-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    const btn = form.querySelector('button');
    const err = $('#login-error');
    err.hidden = true;
    btn.disabled = true;
    const { error } = await supabase.auth.signInWithPassword({
      email: form.email.value.trim(),
      password: form.password.value,
    });
    btn.disabled = false;
    if (error) {
      err.textContent = error.message === 'Invalid login credentials'
        ? 'Wrong email or password.' : error.message;
      err.hidden = false;
    } else {
      form.password.value = '';
    }
  });

  $('#logout-btn').addEventListener('click', async () => {
    if (!confirm('Log out on this device?')) return;
    await supabase.auth.signOut();
  });

  // Fires once at start (INITIAL_SESSION) and on every login, logout and token refresh.
  supabase.auth.onAuthStateChange((_event, session) => {
    // Defer: Supabase recommends not calling other Supabase methods inside this callback.
    setTimeout(() => {
      const next = session?.user ?? null;
      if (next && next.id !== user?.id) startApp(next);
      else if (!next && user) stopApp();
      else if (!next) show('login-view');
    }, 0);
  });
}

init();
