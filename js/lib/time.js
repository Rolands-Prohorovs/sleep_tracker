// Time helpers. Everything is interpreted in Latvian time (Europe/Riga),
// regardless of the device's own time zone, and handles daylight saving.
// Pure functions only (no DOM), so they can be tested with Node.

export const TZ = 'Europe/Riga';
const MIN = 60_000;
const DAY_MIN = 1440;

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

const pad = (n) => String(n).padStart(2, '0');

/** Wall-clock parts of an instant in Riga. */
function zonedParts(ms) {
  const p = {};
  for (const { type, value } of partsFmt.formatToParts(new Date(ms))) p[type] = value;
  return {
    y: +p.year, mo: +p.month, d: +p.day,
    h: +p.hour, mi: +p.minute, s: +p.second,
  };
}

/** Riga UTC offset (minutes) at an instant, e.g. 120 in winter, 180 in summer. */
export function offsetAt(ms) {
  const p = zonedParts(ms);
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / MIN);
}

// ---------- plain calendar dates ('YYYY-MM-DD') ----------

const dateRe = /^(\d{4})-(\d{2})-(\d{2})$/;
const timeRe = /^(\d{2}):(\d{2})$/;

function parseDate(s) {
  const m = dateRe.exec(s);
  if (!m) throw new Error(`Bad date: ${s}`);
  return { y: +m[1], mo: +m[2], d: +m[3] };
}

export function parseTime(s) {
  const m = timeRe.exec(s || '');
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return +m[1] * 60 + +m[2];
}

export function addDays(dateStr, n) {
  const { y, mo, d } = parseDate(dateStr);
  const t = new Date(Date.UTC(y, mo - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** 0 = Monday … 6 = Sunday */
export function weekdayMon0(dateStr) {
  const { y, mo, d } = parseDate(dateStr);
  return (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() + 6) % 7;
}

/** Monday of the week containing dateStr. */
export function weekStart(dateStr) {
  return addDays(dateStr, -weekdayMon0(dateStr));
}

/** 'YYYY-MM' */
export function monthKey(dateStr) {
  return dateStr.slice(0, 7);
}

export function addMonths(monthStr, n) {
  const [y, m] = monthStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`;
}

/** Today's date in Riga. */
export function todayRiga(now = Date.now()) {
  return toZoned(now).date;
}

// ---------- instants <-> Riga wall time ----------

/** Instant (ms or Date or ISO string) -> { date, time, minutes } in Riga. */
export function toZoned(instant) {
  const ms = typeof instant === 'number' ? instant : new Date(instant).getTime();
  const p = zonedParts(ms);
  return {
    date: `${p.y}-${pad(p.mo)}-${pad(p.d)}`,
    time: `${pad(p.h)}:${pad(p.mi)}`,
    minutes: p.h * 60 + p.mi,
  };
}

/**
 * Riga wall time -> exact instant.
 * Returns { ms, status } where status is:
 *   'ok'        – normal
 *   'gap'       – the time does not exist (spring forward, 03:00–03:59);
 *                 shifted forward by one hour, like a clock would be
 *   'ambiguous' – the time happens twice (autumn back, 03:00–03:59);
 *                 the first occurrence (still summer time) is used
 */
export function fromZoned(dateStr, timeStr) {
  const { y, mo, d } = parseDate(dateStr);
  const mins = parseTime(timeStr);
  if (mins == null) throw new Error(`Bad time: ${timeStr}`);
  const wallAsUtc = Date.UTC(y, mo - 1, d, Math.floor(mins / 60), mins % 60);

  const offBefore = offsetAt(wallAsUtc - 12 * 60 * MIN);
  const offAfter = offsetAt(wallAsUtc + 12 * 60 * MIN);
  const candidates = [...new Set([offBefore, offAfter])]
    .map((off) => wallAsUtc - off * MIN)
    .filter((ms) => {
      const z = toZoned(ms);
      return z.date === dateStr && z.minutes === mins;
    })
    .sort((a, b) => a - b);

  if (candidates.length === 1) return { ms: candidates[0], status: 'ok' };
  if (candidates.length > 1) return { ms: candidates[0], status: 'ambiguous' };
  // Gap: use the offset from before the change, which lands one hour later.
  return { ms: wallAsUtc - offBefore * MIN, status: 'gap' };
}

/**
 * Turn the morning form (wake date + two clock times) into exact instants.
 * Bedtime later on the clock than wake time -> went to bed the previous day
 * (23:30 -> 07:00). Otherwise bedtime is on the wake date (00:45 -> 08:00).
 */
export function resolveSleep(wakeDate, bedTime, wakeTime) {
  const bedMin = parseTime(bedTime);
  const wakeMin = parseTime(wakeTime);
  if (bedMin == null || wakeMin == null || !dateRe.test(wakeDate || '')) {
    return { error: 'Enter a date, bedtime and wake-up time.' };
  }
  if (bedMin === wakeMin) {
    return { error: 'Bedtime and wake-up time are the same.' };
  }
  const bedDate = bedMin > wakeMin ? addDays(wakeDate, -1) : wakeDate;
  const bed = fromZoned(bedDate, bedTime);
  const wake = fromZoned(wakeDate, wakeTime);

  const warnings = [];
  const note = (label, r, dateStr, t) => {
    if (r.status === 'gap') {
      warnings.push(`${label} ${t} on ${fmtDateShort(dateStr)} doesn't exist (clocks went forward) — used ${toZoned(r.ms).time} instead.`);
    } else if (r.status === 'ambiguous') {
      warnings.push(`${label} ${t} on ${fmtDateShort(dateStr)} happened twice (clocks went back) — used the first one, summer time.`);
    }
  };
  note('Bedtime', bed, bedDate, bedTime);
  note('Wake-up', wake, wakeDate, wakeTime);

  const durationMin = Math.round((wake.ms - bed.ms) / MIN);
  if (durationMin <= 0) {
    return { error: 'Wake-up must be after bedtime.' };
  }
  return {
    bedDate, wakeDate,
    bedAt: new Date(bed.ms).toISOString(),
    wakeAt: new Date(wake.ms).toISOString(),
    durationMin, warnings,
  };
}

// ---------- averaging clock times across midnight ----------

/**
 * Circular mean of clock times given in minutes since midnight.
 * 23:00 and 01:00 average to 00:00, not 12:00.
 * Returns { mean (0–1439), spread (circular standard deviation, minutes) }.
 */
export function circularMean(minutesList) {
  const n = minutesList.length;
  if (!n) return null;
  let sx = 0, sy = 0;
  for (const m of minutesList) {
    const a = (m / DAY_MIN) * 2 * Math.PI;
    sx += Math.cos(a);
    sy += Math.sin(a);
  }
  sx /= n; sy /= n;
  const r = Math.min(1, Math.hypot(sx, sy));
  let angle = Math.atan2(sy, sx);
  if (angle < 0) angle += 2 * Math.PI;
  const mean = Math.round((angle / (2 * Math.PI)) * DAY_MIN) % DAY_MIN;
  const spread = r <= 1e-9 ? Infinity
    : (Math.sqrt(-2 * Math.log(r)) / (2 * Math.PI)) * DAY_MIN;
  return { mean, spread: Math.round(spread) };
}

// ---------- formatting ----------

export function fmtClock(minutes) {
  const m = ((Math.round(minutes) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

export function fmtDuration(min) {
  if (min == null || !isFinite(min)) return '–';
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  return `${h} h ${pad(m % 60)} min`;
}

const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'Tue 8 Dec' */
export function fmtDateShort(dateStr) {
  const { mo, d } = parseDate(dateStr);
  return `${WD[weekdayMon0(dateStr)]} ${d} ${MON[mo - 1]}`;
}

/** 'Tue 8 Dec 2026' */
export function fmtDateLong(dateStr) {
  return `${fmtDateShort(dateStr)} ${parseDate(dateStr).y}`;
}

/** '8 Dec' */
export function fmtDayMonth(dateStr) {
  const { mo, d } = parseDate(dateStr);
  return `${d} ${MON[mo - 1]}`;
}

/** 'Dec 2026' from 'YYYY-MM' */
export function fmtMonth(monthStr) {
  const [y, m] = monthStr.split('-').map(Number);
  return `${MON[m - 1]} ${y}`;
}
