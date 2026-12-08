// Sleep tracker UI. Sub-routes: #/sleep/log[?date=YYYY-MM-DD], #/sleep/history, #/sleep/charts

import { createSleepApi } from './api.js';
import { enrich, weeklyAverages, monthlyAverages, lastDays, summary, regularitySeries } from './stats.js';
import {
  resolveSleep, todayRiga, addDays, fmtDuration, fmtClock, fmtDateShort, fmtDateLong,
  fmtDayMonth, fmtMonth, toZoned,
} from '../../lib/time.js';
import { toCsv, downloadCsv } from '../../lib/csv.js';
import { esc, $, $$ } from '../../lib/dom.js';

const TABS = [['log', 'Log'], ['history', 'History'], ['charts', 'Charts']];
const SHORT_MIN = 2 * 60;
const LONG_MIN = 16 * 60;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

const pref = {
  get: (k, d) => Number(localStorage.getItem(`sleep.${k}`)) || d,
  set: (k, v) => localStorage.setItem(`sleep.${k}`, String(v)),
};

const fmtSpread = (s) => (s && isFinite(s.spread) ? `± ${s.spread} min` : '');

export async function mount(root, ctx) {
  const api = createSleepApi(ctx.supabase);
  let entries = [];          // enriched rows, newest first
  let loadError = null;
  let charts = [];
  let sub = 'log';
  let params = {};

  root.innerHTML = `
    <nav class="subtabs" aria-label="Sleep sections">
      ${TABS.map(([id, label]) => `<a href="#/sleep/${id}" data-tab="${id}">${label}</a>`).join('')}
    </nav>
    <section class="tracker-body"><p class="muted center">Loading…</p></section>`;
  const body = $('.tracker-body', root);

  async function reload() {
    try {
      entries = (await api.listAll()).map(enrich);
      loadError = null;
    } catch (e) {
      loadError = e;
    }
  }

  function destroyCharts() {
    charts.forEach((c) => c.destroy());
    charts = [];
  }

  function render() {
    destroyCharts();
    $$('[data-tab]', root).forEach((a) => a.setAttribute('aria-current', a.dataset.tab === sub ? 'page' : 'false'));
    if (loadError) {
      body.innerHTML = `
        <div class="card error-card">
          <p>${esc(loadError.message)}</p>
          <button class="btn" data-retry>Try again</button>
        </div>`;
      $('[data-retry]', body).onclick = async () => {
        body.innerHTML = '<p class="muted center">Loading…</p>';
        await reload();
        render();
      };
      return;
    }
    if (sub === 'history') renderHistory();
    else if (sub === 'charts') renderCharts();
    else renderLog();
  }

  // ------------------------------------------------------------------ Log
  function renderLog() {
    const today = todayRiga();
    const startDate = isDate(params.date) && params.date <= today ? params.date : today;
    let editing = null;

    body.innerHTML = `
      <form class="card entry-form" novalidate>
        <div class="date-row">
          <button type="button" class="icon-btn" data-prev aria-label="Previous day">‹</button>
          <label class="date-field">
            <span class="label">Woke up on</span>
            <input type="date" name="wake_date" max="${today}" required>
          </label>
          <button type="button" class="icon-btn" data-next aria-label="Next day">›</button>
        </div>
        <p class="mode-line" data-mode></p>
        <div class="time-row">
          <label><span class="label">Bedtime</span><input type="time" name="bed" required></label>
          <label><span class="label">Wake-up</span><input type="time" name="wake" required></label>
        </div>
        <div class="preview" aria-live="polite" data-preview></div>
        <label><span class="label">Note <span class="muted">(optional)</span></span>
          <textarea name="note" rows="2" maxlength="500"></textarea></label>
        <div class="actions">
          <button type="submit" class="btn primary" data-save>Save</button>
          <button type="button" class="btn danger" data-delete hidden>Delete</button>
        </div>
      </form>`;

    const form = $('form', body);
    const f = form.elements;
    const preview = $('[data-preview]', body);

    function loadDate(d) {
      editing = entries.find((e) => e.wake_date === d) || null;
      f.wake_date.value = d;
      f.bed.value = editing ? editing.bed.time : '';
      f.wake.value = editing ? editing.wake.time : '';
      f.note.value = editing?.note ?? '';
      $('[data-mode]', body).textContent = editing ? 'Editing the saved entry for this date' : 'New entry';
      $('[data-mode]', body).classList.toggle('editing', !!editing);
      $('[data-save]', body).textContent = editing ? 'Update' : 'Save';
      $('[data-delete]', body).hidden = !editing;
      $('[data-next]', body).disabled = d >= today;
      updatePreview();
    }

    function updatePreview() {
      if (!f.bed.value || !f.wake.value) {
        preview.innerHTML = '<p class="muted">Enter bedtime and wake-up time.</p>';
        return null;
      }
      const r = resolveSleep(f.wake_date.value, f.bed.value, f.wake.value);
      if (r.error) {
        preview.innerHTML = `<p class="error">${esc(r.error)}</p>`;
        return r;
      }
      const odd = r.durationMin < SHORT_MIN || r.durationMin > LONG_MIN;
      preview.innerHTML = `
        <div class="big">${fmtDuration(r.durationMin)}</div>
        <div class="muted">${fmtDateShort(r.bedDate)} ${esc(toZoned(r.bedAt).time)} → ${fmtDateShort(r.wakeDate)} ${esc(toZoned(r.wakeAt).time)}</div>
        ${odd ? '<p class="warn">⚠ Unusual length — check the times.</p>' : ''}
        ${r.warnings.map((w) => `<p class="warn">⚠ ${esc(w)}</p>`).join('')}`;
      return r;
    }

    f.wake_date.addEventListener('change', () => {
      const d = f.wake_date.value;
      if (isDate(d)) loadDate(d > today ? today : d);
    });
    $('[data-prev]', body).onclick = () => loadDate(addDays(f.wake_date.value || today, -1));
    $('[data-next]', body).onclick = () => {
      const d = addDays(f.wake_date.value || today, 1);
      if (d <= today) loadDate(d);
    };
    f.bed.addEventListener('input', updatePreview);
    f.wake.addEventListener('input', updatePreview);

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const r = updatePreview();
      if (!r || r.error) {
        ctx.toast(r?.error || 'Enter bedtime and wake-up time.', 'error');
        return;
      }
      if (r.wakeDate > todayRiga()) {
        ctx.toast("The date can't be in the future.", 'error');
        return;
      }
      if ((r.durationMin < SHORT_MIN || r.durationMin > LONG_MIN)
          && !confirm(`That is ${fmtDuration(r.durationMin)} of sleep. Save anyway?`)) {
        return;
      }
      const payload = {
        wake_date: r.wakeDate,
        bed_at: r.bedAt,
        wake_at: r.wakeAt,
        note: f.note.value.trim() || null,
      };
      const btn = $('[data-save]', body);
      btn.disabled = true;
      try {
        if (editing) await api.update(editing.id, payload);
        else await api.insert(payload);
        await reload();
        ctx.toast(editing ? 'Entry updated' : 'Entry saved', 'ok');
        if (loadError) return render();
        loadDate(r.wakeDate);
      } catch (e) {
        ctx.toast(e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    $('[data-delete]', body).onclick = async () => {
      if (!editing || !confirm(`Delete the entry for ${fmtDateLong(editing.wake_date)}?`)) return;
      try {
        await api.remove(editing.id);
        await reload();
        ctx.toast('Entry deleted', 'ok');
        if (loadError) return render();
        loadDate(f.wake_date.value);
      } catch (e) {
        ctx.toast(e.message, 'error');
      }
    };

    loadDate(startDate);
  }

  // -------------------------------------------------------------- History
  function renderHistory() {
    const today = todayRiga();
    const tile = (label, list) => {
      const s = summary(list);
      return `<div class="tile">
        <div class="tile-label">${label}</div>
        <div class="tile-value">${s.count ? fmtDuration(s.avgMin) : '–'}</div>
        <div class="tile-sub">${s.count} night${s.count === 1 ? '' : 's'} logged</div>
      </div>`;
    };

    body.innerHTML = `
      <div class="tiles">
        ${tile('Last 7 days', lastDays(entries, 7, today))}
        ${tile('Last 30 days', lastDays(entries, 30, today))}
        ${tile('All time', entries)}
      </div>
      <div class="list-head">
        <h2>All entries <span class="muted">(${entries.length})</span></h2>
        <button class="btn" data-export ${entries.length ? '' : 'disabled'}>Export CSV</button>
      </div>
      ${entries.length ? `<ul class="entry-list">
        ${entries.map((e) => `
          <li>
            <a href="#/sleep/log?date=${e.wake_date}" class="entry-link">
              <span class="entry-date">${fmtDateLong(e.wake_date)}</span>
              <span class="entry-times">${e.bed.time} → ${e.wake.time}</span>
              <span class="entry-dur">${fmtDuration(e.durationMin)}</span>
              ${e.note ? `<span class="entry-note">${esc(e.note)}</span>` : ''}
            </a>
            <button class="icon-btn danger" data-del="${e.id}" aria-label="Delete entry for ${fmtDateLong(e.wake_date)}">✕</button>
          </li>`).join('')}
      </ul>` : '<p class="muted center">No entries yet. Add one on the Log tab.</p>'}`;

    $('[data-export]', body).onclick = exportCsv;
    $$('[data-del]', body).forEach((b) => {
      b.onclick = async () => {
        const e = entries.find((x) => x.id === b.dataset.del);
        if (!e || !confirm(`Delete the entry for ${fmtDateLong(e.wake_date)}?`)) return;
        try {
          await api.remove(e.id);
          await reload();
          ctx.toast('Entry deleted', 'ok');
          render();
        } catch (err) {
          ctx.toast(err.message, 'error');
        }
      };
    });
  }

  function exportCsv() {
    const rows = [...entries].sort((a, b) => a.wake_date.localeCompare(b.wake_date));
    const csv = toCsv([
      { header: 'wake_date', value: (e) => e.wake_date },
      { header: 'bed_date', value: (e) => e.bed.date },
      { header: 'bedtime', value: (e) => e.bed.time },
      { header: 'wake_time', value: (e) => e.wake.time },
      { header: 'duration_min', value: (e) => e.durationMin },
      { header: 'hours', value: (e) => (e.durationMin / 60).toFixed(2) },
      { header: 'note', value: (e) => e.note ?? '' },
      { header: 'bed_at_utc', value: (e) => new Date(e.bed_at).toISOString() },
      { header: 'wake_at_utc', value: (e) => new Date(e.wake_at).toISOString() },
    ], rows);
    downloadCsv(`sleep-${todayRiga()}.csv`, csv);
  }

  // --------------------------------------------------------------- Charts
  function renderCharts() {
    const weeks = pref.get('weeks', 12);
    const months = pref.get('months', 12);
    const days = pref.get('days', 30);
    const opt = (vals, cur, unit) => vals.map((v) => `<option value="${v}" ${v === cur ? 'selected' : ''}>Last ${v} ${unit}</option>`).join('');

    body.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h2>Weekly average</h2>
          <select data-pref="weeks" aria-label="Weekly range">${opt([8, 12, 26, 52], weeks, 'weeks')}</select>
        </div>
        <div class="chart-box" data-chart="weeks"></div>
      </div>
      <div class="card">
        <div class="card-head">
          <h2>Monthly average</h2>
          <select data-pref="months" aria-label="Monthly range">${opt([6, 12, 24], months, 'months')}</select>
        </div>
        <div class="chart-box" data-chart="months"></div>
      </div>
      <div class="card">
        <div class="card-head">
          <h2>Regularity</h2>
          <select data-pref="days" aria-label="Regularity range">${opt([14, 30, 90], days, 'days')}</select>
        </div>
        <div class="tiles" data-reg-tiles></div>
        <div class="chart-box tall" data-chart="reg"></div>
        <p class="hint">Each bar is one night, from bedtime (top) to wake-up (bottom).
          Dashed lines show the average bedtime and wake-up time. The ± figure is the
          typical deviation from that average; smaller means more regular.</p>
      </div>
      <p class="hint center">Nights without an entry are left out of every average.</p>`;

    $$('[data-pref]', body).forEach((s) => {
      s.onchange = () => { pref.set(s.dataset.pref, s.value); render(); };
    });

    if (!entries.length) {
      $$('[data-chart]', body).forEach((b) => { b.innerHTML = '<p class="muted center">No data yet.</p>'; });
      return;
    }

    const today = todayRiga();
    const canvasIn = (name) => {
      const box = $(`[data-chart="${name}"]`, body);
      box.innerHTML = '<canvas role="img"></canvas>';
      return box.firstChild;
    };
    const track = (p) => p.then((c) => {
      if (!c) return;
      if (c.canvas?.isConnected) charts.push(c);
      else c.destroy(); // tab was left before Chart.js finished loading
    }).catch((e) => ctx.toast(`Chart failed: ${e.message}`, 'error'));
    const loadCharts = import('./charts.js');

    // Weekly
    const wk = weeklyAverages(entries, weeks, today);
    const wkCanvas = canvasIn('weeks');
    wkCanvas.setAttribute('aria-label', `Average hours of sleep per night for the last ${weeks} weeks`);
    track(loadCharts.then((m) => m.renderAverageBars(wkCanvas, wk, fmtDayMonth,
      (k) => `Week of ${fmtDateShort(k)}`)));

    // Monthly
    const mo = monthlyAverages(entries, months, today);
    const moCanvas = canvasIn('months');
    moCanvas.setAttribute('aria-label', `Average hours of sleep per night for the last ${months} months`);
    track(loadCharts.then((m) => m.renderAverageBars(moCanvas, mo,
      (k) => fmtMonth(k).replace(/ (\d\d)(\d\d)$/, months > 12 ? " '$2" : ''), fmtMonth)));

    // Regularity
    const inRange = lastDays(entries, days, today);
    const sum = summary(inRange);
    $('[data-reg-tiles]', body).innerHTML = `
      <div class="tile">
        <div class="tile-label">Avg bedtime</div>
        <div class="tile-value">${sum.bed ? fmtClock(sum.bed.mean) : '–'}</div>
        <div class="tile-sub">${fmtSpread(sum.bed)}</div>
      </div>
      <div class="tile">
        <div class="tile-label">Avg wake-up</div>
        <div class="tile-value">${sum.wake ? fmtClock(sum.wake.mean) : '–'}</div>
        <div class="tile-sub">${fmtSpread(sum.wake)}</div>
      </div>
      <div class="tile">
        <div class="tile-label">Avg sleep</div>
        <div class="tile-value">${sum.count ? fmtDuration(sum.avgMin) : '–'}</div>
        <div class="tile-sub">${sum.count} of ${days} nights</div>
      </div>`;
    if (!inRange.length) {
      $('[data-chart="reg"]', body).innerHTML = '<p class="muted center">No entries in this range.</p>';
    } else {
      const regCanvas = canvasIn('reg');
      regCanvas.setAttribute('aria-label', `Bedtime and wake-up time for each night of the last ${days} days`);
      track(loadCharts.then((m) => m.renderRegularity(regCanvas, regularitySeries(entries, days, today), sum)));
    }
  }

  // Redraw charts when the phone switches between light and dark mode.
  const mql = matchMedia('(prefers-color-scheme: dark)');
  const onScheme = () => { if (sub === 'charts') render(); };
  mql.addEventListener('change', onScheme);

  await reload();

  return {
    route(nextSub, nextParams) {
      sub = TABS.some(([id]) => id === nextSub) ? nextSub : 'log';
      params = nextParams || {};
      render();
    },
    unmount() {
      destroyCharts();
      mql.removeEventListener('change', onScheme);
      root.innerHTML = '';
    },
  };
}
