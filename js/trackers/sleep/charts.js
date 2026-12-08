// Chart.js rendering for the sleep tracker. Chart.js is loaded only when
// the Charts tab is opened.

import { fmtDuration, fmtClock, fmtDateShort, fmtDayMonth } from '../../lib/time.js';
import { toAxis, fromAxis } from './stats.js';

let ChartLib;
async function loadChart() {
  if (!ChartLib) {
    const mod = await import('https://cdn.jsdelivr.net/npm/chart.js@4.6.3/+esm');
    mod.Chart.register(...mod.registerables);
    ChartLib = mod.Chart;
  }
  return ChartLib;
}

function theme() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name) => cs.getPropertyValue(name).trim();
  return {
    series: v('--series-1'),
    ref: v('--text-secondary'),
    text: v('--text-secondary'),
    grid: v('--grid'),
    axis: v('--axis'),
    surface: v('--surface'),
    font: getComputedStyle(document.body).fontFamily,
  };
}

function baseOptions(t) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        displayColors: false,
        padding: 10,
        titleFont: { family: t.font, weight: '600' },
        bodyFont: { family: t.font },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { color: t.axis },
        ticks: { color: t.text, font: { family: t.font, size: 11 }, maxRotation: 0, autoSkipPadding: 8 },
      },
      y: {
        grid: { color: t.grid },
        border: { display: false },
        ticks: { color: t.text, font: { family: t.font, size: 11 } },
      },
    },
  };
}

/**
 * Bar chart of average hours per night.
 * items: [{ key, avgMin|null, count }]; labelOf(key) -> axis label;
 * titleOf(key) -> tooltip title.
 */
export async function renderAverageBars(canvas, items, labelOf, titleOf) {
  const Chart = await loadChart();
  const t = theme();
  const opts = baseOptions(t);
  opts.scales.y.beginAtZero = true;
  opts.scales.y.suggestedMax = 9;
  opts.scales.y.ticks.stepSize = 2;
  opts.scales.y.ticks.callback = (v) => `${v} h`;
  opts.plugins.tooltip.filter = (ctx) => ctx.raw != null;
  opts.plugins.tooltip.callbacks = {
    title: (ctxs) => titleOf(items[ctxs[0].dataIndex].key),
    label: (ctx) => {
      const it = items[ctx.dataIndex];
      return `${fmtDuration(it.avgMin)} avg · ${it.count} night${it.count === 1 ? '' : 's'}`;
    },
  };
  return new Chart(canvas, {
    type: 'bar',
    data: {
      labels: items.map((i) => labelOf(i.key)),
      datasets: [{
        data: items.map((i) => (i.avgMin == null ? null : +(i.avgMin / 60).toFixed(2))),
        backgroundColor: t.series,
        hoverBackgroundColor: t.series,
        borderRadius: 4,
        borderSkipped: 'start',
        maxBarThickness: 28,
        categoryPercentage: 0.8,
        barPercentage: 0.9,
      }],
    },
    options: opts,
  });
}

// Draws a small text label at the right end of each reference line.
const refLabels = {
  id: 'refLabels',
  afterDatasetsDraw(chart) {
    const { ctx, chartArea } = chart;
    chart.data.datasets.forEach((ds, i) => {
      if (!ds.refLabel) return;
      const pts = chart.getDatasetMeta(i).data;
      if (!pts.length) return;
      const y = pts[pts.length - 1].y;
      ctx.save();
      ctx.font = `600 11px ${ds.refFont}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      const w = ctx.measureText(ds.refLabel).width;
      ctx.fillStyle = ds.refBg;
      ctx.fillRect(chartArea.right - w - 6, y - 17, w + 6, 15);
      ctx.fillStyle = ds.refColor;
      ctx.fillText(ds.refLabel, chartArea.right - 3, y - 3);
      ctx.restore();
    });
  },
};

/**
 * Regularity chart: one floating bar per night from bedtime to wake-up,
 * on an 18:00 → 18:00 axis, plus dashed lines at the average bedtime and
 * average wake-up time (circular averages, correct across midnight).
 * series: [{ date, entry|null }]; sum: summary() result for the same range.
 */
export async function renderRegularity(canvas, series, sum) {
  const Chart = await loadChart();
  const t = theme();
  const opts = baseOptions(t);

  const present = series.filter((s) => s.entry);
  const vals = present.flatMap((s) => [toAxis(s.entry.bed.minutes), toAxis(s.entry.wake.minutes)]);
  if (sum.bed) vals.push(toAxis(sum.bed.mean));
  if (sum.wake) vals.push(toAxis(sum.wake.mean));
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 30) / 60) * 60);
  const hi = Math.min(1440, Math.ceil((Math.max(...vals) + 30) / 60) * 60);
  const span = hi - lo;

  opts.scales.y = {
    ...opts.scales.y,
    reverse: true, // earlier times at the top, so each bar reads downward through the night
    min: lo, max: hi,
    ticks: {
      ...opts.scales.y.ticks,
      stepSize: span > 12 * 60 ? 180 : span > 6 * 60 ? 120 : 60,
      callback: (v) => fmtClock(fromAxis(v)),
    },
  };
  opts.plugins.tooltip.filter = (ctx) => ctx.datasetIndex === 0 && ctx.raw != null;
  opts.plugins.tooltip.callbacks = {
    title: (ctxs) => fmtDateShort(series[ctxs[0].dataIndex].date),
    label: (ctx) => {
      const e = series[ctx.dataIndex].entry;
      return `${e.bed.time} → ${e.wake.time} · ${fmtDuration(e.durationMin)}`;
    },
  };

  const refLine = (value, label) => ({
    type: 'line',
    data: series.map(() => toAxis(value)),
    borderColor: t.ref,
    borderWidth: 2,
    borderDash: [5, 4],
    pointRadius: 0,
    pointHitRadius: 0,
    refLabel: label,
    refColor: t.ref,
    refBg: t.surface,
    refFont: t.font,
  });

  const datasets = [{
    type: 'bar',
    data: series.map((s) => (s.entry ? [toAxis(s.entry.bed.minutes), toAxis(s.entry.wake.minutes)] : null)),
    backgroundColor: t.series,
    hoverBackgroundColor: t.series,
    borderRadius: 4,
    borderSkipped: false,
    maxBarThickness: 18,
    categoryPercentage: 0.85,
    barPercentage: 0.9,
  }];
  if (sum.bed) datasets.push(refLine(sum.bed.mean, `avg bed ${fmtClock(sum.bed.mean)}`));
  if (sum.wake) datasets.push(refLine(sum.wake.mean, `avg wake ${fmtClock(sum.wake.mean)}`));

  return new Chart(canvas, {
    data: { labels: series.map((s) => fmtDayMonth(s.date)), datasets },
    options: opts,
    plugins: [refLabels],
  });
}
