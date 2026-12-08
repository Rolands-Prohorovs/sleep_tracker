// Run:  node --test tests/
// Also run with a foreign device time zone to prove results don't depend on it:
//   TZ=America/New_York node --test tests/      (PowerShell: $env:TZ='America/New_York')

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fromZoned, toZoned, resolveSleep, circularMean, weekStart, addDays, addMonths,
  todayRiga, offsetAt, fmtDuration, fmtClock,
} from '../js/lib/time.js';
import {
  enrich, weeklyAverages, monthlyAverages, summary, regularitySeries, lastDays, toAxis, fromAxis,
} from '../js/trackers/sleep/stats.js';
import { toCsv } from '../js/lib/csv.js';

const iso = (ms) => new Date(ms).toISOString();

// ---------------------------------------------------------------- time zone
test('Riga offsets: winter +2, summer +3', () => {
  assert.equal(offsetAt(Date.parse('2026-01-15T12:00:00Z')), 120);
  assert.equal(offsetAt(Date.parse('2026-07-15T12:00:00Z')), 180);
});

test('fromZoned: normal winter and summer times', () => {
  assert.deepEqual(fromZoned('2026-12-07', '23:30'), { ms: Date.parse('2026-12-07T21:30:00Z'), status: 'ok' });
  assert.deepEqual(fromZoned('2026-07-01', '12:00'), { ms: Date.parse('2026-07-01T09:00:00Z'), status: 'ok' });
});

test('fromZoned: nonexistent time on spring-forward night is moved 1 h later', () => {
  // 29 Mar 2026: clocks jump 03:00 -> 04:00
  const r = fromZoned('2026-03-29', '03:30');
  assert.equal(r.status, 'gap');
  assert.equal(toZoned(r.ms).time, '04:30');
});

test('fromZoned: repeated time on fall-back night uses the first (summer) one', () => {
  // 25 Oct 2026: clocks go back 04:00 -> 03:00
  const r = fromZoned('2026-10-25', '03:30');
  assert.equal(r.status, 'ambiguous');
  assert.equal(iso(r.ms), '2026-10-25T00:30:00.000Z');
});

test('toZoned / todayRiga use Riga, not the device zone', () => {
  // 22:30 UTC on 7 Dec is already 00:30 on 8 Dec in Riga
  assert.equal(todayRiga(Date.parse('2026-12-07T22:30:00Z')), '2026-12-08');
  assert.deepEqual(toZoned('2026-12-07T22:30:00Z'), { date: '2026-12-08', time: '00:30', minutes: 30 });
});

// ------------------------------------------------------------ resolveSleep
test('bedtime before midnight -> previous day', () => {
  const r = resolveSleep('2026-12-08', '23:30', '07:10');
  assert.equal(r.bedDate, '2026-12-07');
  assert.equal(r.bedAt, '2026-12-07T21:30:00.000Z');
  assert.equal(r.wakeAt, '2026-12-08T05:10:00.000Z');
  assert.equal(r.durationMin, 460);
  assert.deepEqual(r.warnings, []);
});

test('bedtime after midnight -> same day', () => {
  const r = resolveSleep('2026-12-08', '00:45', '08:00');
  assert.equal(r.bedDate, '2026-12-08');
  assert.equal(r.durationMin, 435);
});

test('spring-forward night is one hour shorter', () => {
  assert.equal(resolveSleep('2026-03-29', '23:00', '07:00').durationMin, 7 * 60);
  assert.equal(resolveSleep('2026-03-29', '01:00', '07:00').durationMin, 5 * 60);
});

test('fall-back night is one hour longer', () => {
  assert.equal(resolveSleep('2026-10-25', '23:00', '07:00').durationMin, 9 * 60);
  assert.equal(resolveSleep('2026-10-25', '01:00', '07:00').durationMin, 7 * 60);
});

test('DST edge times produce warnings', () => {
  assert.equal(resolveSleep('2026-03-29', '03:30', '09:00').warnings.length, 1);
  assert.equal(resolveSleep('2026-10-25', '23:00', '03:30').warnings.length, 1);
});

test('invalid input', () => {
  assert.ok(resolveSleep('2026-12-08', '07:00', '07:00').error);
  assert.ok(resolveSleep('2026-12-08', '', '07:00').error);
  assert.ok(resolveSleep('', '23:00', '07:00').error);
});

test('same result regardless of device time zone (TZ=' + (process.env.TZ || 'default') + ')', () => {
  const r = resolveSleep('2026-06-15', '23:15', '06:45');
  assert.equal(r.bedAt, '2026-06-14T20:15:00.000Z');
  assert.equal(r.durationMin, 450);
});

// ------------------------------------------------------- circular averages
test('circular mean across midnight', () => {
  assert.equal(circularMean([23 * 60, 1 * 60]).mean, 0);
  assert.equal(circularMean([22 * 60 + 30, 23 * 60 + 30, 30]).mean, 23 * 60 + 30);
  assert.equal(circularMean([7 * 60, 8 * 60]).mean, 7 * 60 + 30);
  assert.equal(circularMean([23 * 60, 23 * 60]).spread, 0);
  const s = circularMean([23 * 60, 1 * 60]).spread;
  assert.ok(s > 55 && s < 65, `spread ${s}`);
  assert.equal(circularMean([]), null);
});

// ---------------------------------------------------------------- calendar
test('weeks start on Monday', () => {
  assert.equal(weekStart('2026-12-07'), '2026-12-07'); // Monday
  assert.equal(weekStart('2026-12-08'), '2026-12-07'); // Tuesday
  assert.equal(weekStart('2026-12-13'), '2026-12-07'); // Sunday
  assert.equal(weekStart('2026-01-01'), '2025-12-29');
});

test('date arithmetic', () => {
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2024-03-01', -1), '2024-02-29');
  assert.equal(addMonths('2026-01', -1), '2025-12');
});

// ------------------------------------------------------------------- stats
const row = (wake_date, bedTime, wakeTime) => {
  const r = resolveSleep(wake_date, bedTime, wakeTime);
  return enrich({ id: wake_date, wake_date, bed_at: r.bedAt, wake_at: r.wakeAt, duration_min: r.durationMin, note: null });
};

test('missing days are not counted as zero', () => {
  const entries = [
    row('2026-12-08', '23:00', '06:00'), // 7 h
    row('2026-12-10', '23:00', '07:00'), // 8 h  (9 Dec missing)
  ];
  const wk = weeklyAverages(entries, 2, '2026-12-10');
  assert.deepEqual(wk.map((w) => w.key), ['2026-11-30', '2026-12-07']);
  assert.equal(wk[0].avgMin, null);
  assert.equal(wk[0].count, 0);
  assert.equal(wk[1].avgMin, 450);
  assert.equal(wk[1].count, 2);

  const mo = monthlyAverages(entries, 2, '2026-12-10');
  assert.deepEqual(mo.map((m) => [m.key, m.avgMin]), [['2026-11', null], ['2026-12', 450]]);

  const reg = regularitySeries(entries, 3, '2026-12-10');
  assert.equal(reg[1].date, '2026-12-09');
  assert.equal(reg[1].entry, null);

  assert.equal(lastDays(entries, 2, '2026-12-10').length, 1);
});

test('summary averages bedtimes across midnight', () => {
  const s = summary([row('2026-12-08', '23:30', '07:00'), row('2026-12-09', '00:30', '07:00')]);
  assert.equal(fmtClock(s.bed.mean), '00:00');
  assert.equal(fmtClock(s.wake.mean), '07:00');
});

test('regularity axis runs 18:00 -> 18:00', () => {
  assert.equal(toAxis(18 * 60), 0);
  assert.equal(toAxis(23 * 60), 300);
  assert.equal(toAxis(7 * 60), 780);
  assert.equal(fromAxis(toAxis(1 * 60)), 60);
});

test('formatting', () => {
  assert.equal(fmtDuration(460), '7 h 40 min');
  assert.equal(fmtDuration(null), '–');
  assert.equal(fmtClock(-30), '23:30');
});

// --------------------------------------------------------------------- CSV
test('CSV escaping', () => {
  const csv = toCsv(
    [{ header: 'a', value: (r) => r.a }, { header: 'b', value: (r) => r.b }],
    [{ a: 'x, "y"', b: 7 }, { a: '=SUM(A1)', b: null }],
  );
  assert.equal(csv, 'a,b\r\n"x, ""y""",7\r\n\'=SUM(A1),\r\n');
});
