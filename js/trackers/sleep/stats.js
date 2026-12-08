// Sleep statistics. Pure functions (no DOM), tested with Node.
// Nights without an entry are simply absent — never counted as 0.

import {
  toZoned, addDays, weekStart, monthKey, addMonths, circularMean,
} from '../../lib/time.js';

/** Add Riga wall-clock fields to a database row. */
export function enrich(row) {
  const bed = toZoned(row.bed_at);
  const wake = toZoned(row.wake_at);
  const durationMin = row.duration_min
    ?? Math.round((new Date(row.wake_at) - new Date(row.bed_at)) / 60_000);
  return { ...row, bed, wake, durationMin };
}

function avg(nums) {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}

function groupAverages(entries, keyOf) {
  const groups = new Map();
  for (const e of entries) {
    const k = keyOf(e.wake_date);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e.durationMin);
  }
  return groups;
}

/** Last `count` weeks (Monday start) ending with the current week. */
export function weeklyAverages(entries, count, today) {
  const groups = groupAverages(entries, weekStart);
  const last = weekStart(today);
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const key = addDays(last, -7 * i);
    const vals = groups.get(key) || [];
    out.push({ key, avgMin: avg(vals), count: vals.length });
  }
  return out;
}

/** Last `count` calendar months ending with the current month. */
export function monthlyAverages(entries, count, today) {
  const groups = groupAverages(entries, monthKey);
  const last = monthKey(today);
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const key = addMonths(last, -i);
    const vals = groups.get(key) || [];
    out.push({ key, avgMin: avg(vals), count: vals.length });
  }
  return out;
}

/** Entries whose wake_date is within the last `days` days (inclusive of today). */
export function lastDays(entries, days, today) {
  const from = addDays(today, -(days - 1));
  return entries.filter((e) => e.wake_date >= from && e.wake_date <= today);
}

/** Average duration plus circular mean & spread of bedtime and wake-up. */
export function summary(entries) {
  return {
    count: entries.length,
    avgMin: avg(entries.map((e) => e.durationMin)),
    bed: circularMean(entries.map((e) => e.bed.minutes)),
    wake: circularMean(entries.map((e) => e.wake.minutes)),
  };
}

// The regularity chart's time axis runs 18:00 → 18:00 so a night never
// splits at midnight.
export const AXIS_START = 18 * 60;
export const toAxis = (minutes) => (minutes - AXIS_START + 1440) % 1440;
export const fromAxis = (v) => (v + AXIS_START) % 1440;

/** One slot per day in the range; days without an entry get `entry: null`. */
export function regularitySeries(entries, days, today) {
  const byDate = new Map(entries.map((e) => [e.wake_date, e]));
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    out.push({ date, entry: byDate.get(date) || null });
  }
  return out;
}
