import { z } from 'zod'
import {
  INTELLIGENT_UI_CHART_CATEGORIES_MAX,
  INTELLIGENT_UI_CHART_SERIES_MAX,
  INTELLIGENT_UI_LIBRARIES,
  intelligentUiLibraryUrls,
} from '../contract'

const CHART_JS = INTELLIGENT_UI_LIBRARIES.find((library) => library.name === 'chart.js')

const CHART_JS_URL = CHART_JS === undefined ? '' : (intelligentUiLibraryUrls(CHART_JS)[0] ?? '')

const finite = z.number().refine((value) => Number.isFinite(value), { message: '数值必须是有限的数字' })

const seriesParams = z.object({
  name: z.string().min(1).max(40).describe('Series name, shown in the legend and the tooltip.'),
  values: z
    .array(finite)
    .min(1)
    .max(INTELLIGENT_UI_CHART_CATEGORIES_MAX)
    .describe('One number per label, in the same order.'),
})

export const chartParams = z
  .object({
    title: z.string().min(1).max(80).describe('Chart title, e.g. "Quarterly revenue by region".'),
    description: z.string().max(160).optional().describe('One short line under the title: the takeaway or the unit.'),
    kind: z
      .enum(['bar', 'hbar', 'line', 'area', 'pie', 'donut'])
      .describe(
        'bar for categories, hbar when labels are long, line or area for trends over time, pie or donut for one part-of-whole snapshot.',
      ),
    labels: z
      .array(z.string().min(1).max(40))
      .min(1)
      .max(INTELLIGENT_UI_CHART_CATEGORIES_MAX)
      .describe('Category or time labels.'),
    series: z
      .array(seriesParams)
      .min(1)
      .max(INTELLIGENT_UI_CHART_SERIES_MAX)
      .describe('One entry per series; pie and donut read the first one only.'),
    unit: z.string().max(12).optional().describe('Suffix for every number: %, ¥, 万元, ms.'),
    stacked: z.boolean().optional().describe('Stack the series (bar and area only).'),
  })
  .refine((value) => value.series.every((series) => series.values.length === value.labels.length), {
    message: '每个系列的数值个数要与 labels 一致',
    path: ['series'],
  })

export type ChartParams = z.output<typeof chartParams>

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) =>
    char === '&' ? '&amp;' : char === '<' ? '&lt;' : char === '>' ? '&gt;' : '&quot;',
  )
}

function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

function chartHeight(input: ChartParams): number {
  const rows = input.kind === 'hbar' ? input.labels.length * 32 + 96 : 300
  return Math.min(720, Math.max(240, rows))
}

function chartScript(input: ChartParams): string {
  const spec = scriptJson({
    kind: input.kind,
    labels: input.labels,
    series: input.series,
    unit: input.unit ?? '',
    stacked: input.stacked === true,
    title: input.title,
  })
  return `(function(){
'use strict';
var SPEC = ${spec};
var canvas = document.getElementById('iu-chart-canvas');
var legend = document.getElementById('iu-chart-legend');
var root = document.documentElement;
var current = null;
function token(name, fallback){
  var value = getComputedStyle(root).getPropertyValue(name).trim();
  return value === '' ? fallback : value;
}
function tint(color, alpha){
  var hex = String(color).trim();
  if (/^#[0-9a-f]{3}$/i.test(hex)) hex = '#' + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2) + hex.charAt(3) + hex.charAt(3);
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return color;
  var part = Math.round(alpha * 255).toString(16);
  return hex + (part.length === 1 ? '0' + part : part);
}
function format(value){
  if (typeof value !== 'number' || !isFinite(value)) return String(value);
  var text = Math.abs(value) >= 10000 ? value.toLocaleString() : String(Math.round(value * 100) / 100);
  return SPEC.unit === '' ? text : text + ' ' + SPEC.unit;
}
function palette(){
  var colors = [];
  for (var i = 1; i <= 6; i++) colors.push(token('--color-chart-' + i, '#7299a0'));
  return colors;
}
function paintLegend(names, colors){
  legend.textContent = '';
  legend.hidden = names.length < 2;
  for (var i = 0; i < names.length; i++) {
    var item = document.createElement('li');
    var swatch = document.createElement('i');
    swatch.style.background = colors[i % colors.length];
    item.appendChild(swatch);
    item.appendChild(document.createTextNode(names[i]));
    legend.appendChild(item);
  }
}
function build(){
  if (!window.Chart) return;
  if (current) { current.destroy(); current = null; }
  var colors = palette();
  var isPie = SPEC.kind === 'pie' || SPEC.kind === 'donut';
  var names = isPie ? SPEC.labels : SPEC.series.map(function(series){ return series.name; });
  paintLegend(names, colors);
  var first = SPEC.series[0] ? SPEC.series[0].values : [];
  var datasets = isPie
    ? [{ label: SPEC.title, data: first,
        backgroundColor: SPEC.labels.map(function(_, index){ return colors[index % colors.length]; }),
        borderColor: token('--color-surface-raised', '#ffffff'), borderWidth: 2 }]
    : SPEC.series.map(function(series, index){
        var color = colors[index % colors.length];
        var bar = SPEC.kind === 'bar' || SPEC.kind === 'hbar';
        return { label: series.name, data: series.values,
          backgroundColor: bar ? color : tint(color, 0.2),
          borderColor: color, borderWidth: bar ? 0 : 2,
          borderRadius: bar ? 4 : 0, maxBarThickness: 48,
          fill: SPEC.kind === 'area', tension: 0.3,
          pointRadius: bar ? 0 : 3, pointBackgroundColor: color };
      });
  var muted = token('--color-text-muted', '#64748b');
  var border = token('--color-border', '#e2e8f0');
  var options = {
    responsive: true,
    maintainAspectRatio: false,
    animation: matchMedia('(prefers-reduced-motion: reduce)').matches ? false : { duration: 500 },
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: function(context){
        var parsed = context.parsed;
        var value = parsed;
        if (value && typeof value === 'object') value = SPEC.kind === 'hbar' ? value.x : value.y;
        return (context.dataset.label || context.label || '') + ': ' + format(value);
      } } }
    }
  };
  if (isPie) {
    options.cutout = SPEC.kind === 'donut' ? '62%' : '0%';
  } else {
    var category = SPEC.kind === 'hbar' ? 'y' : 'x';
    var amount = SPEC.kind === 'hbar' ? 'x' : 'y';
    var scales = {};
    scales[category] = { stacked: SPEC.stacked, grid: { display: false }, border: { color: border },
      ticks: { color: muted, autoSkip: false, maxRotation: 45 } };
    scales[amount] = { stacked: SPEC.stacked, beginAtZero: true, grid: { color: border }, border: { display: false },
      ticks: { color: muted, callback: function(value){ return format(value); } } };
    options.scales = scales;
  }
  var type = isPie ? 'doughnut' : (SPEC.kind === 'line' || SPEC.kind === 'area') ? 'line' : 'bar';
  current = new window.Chart(canvas, { type: type, data: { labels: SPEC.labels, datasets: datasets }, options: options });
}
var attempts = 0;
function ready(){
  if (window.Chart) { build(); return; }
  if (attempts++ < 80) setTimeout(ready, 60);
}
ready();
window.addEventListener('poietica:theme', build);
})()`
}

export function chartHtml(input: ChartParams): string {
  const height = chartHeight(input)
  const description =
    input.description === undefined ? '' : `<div class="iu-chart-sub">${escapeHtml(input.description)}</div>`
  return [
    '<style>',
    '.iu-chart-head{margin-bottom:10px}',
    '.iu-chart-title{font-size:14px;font-weight:600;color:var(--color-text)}',
    '.iu-chart-sub{margin-top:2px;font-size:12px;color:var(--color-text-muted)}',
    '.iu-chart-legend{display:flex;flex-wrap:wrap;gap:6px 14px;margin:0 0 10px;padding:0;list-style:none;font-size:12px;color:var(--color-text-muted)}',
    '.iu-chart-legend i{display:inline-block;width:10px;height:10px;margin-right:5px;border-radius:2px;vertical-align:-1px}',
    `.iu-chart-box{position:relative;height:${String(height)}px}`,
    '</style>',
    `<div class="iu-chart-head"><div class="iu-chart-title">${escapeHtml(input.title)}</div>${description}</div>`,
    '<ul class="iu-chart-legend" id="iu-chart-legend"></ul>',
    `<div class="iu-chart-box"><canvas id="iu-chart-canvas" role="img" aria-label="${escapeHtml(input.title)}"></canvas></div>`,
    `<script src="${CHART_JS_URL}"></script>`,
    `<script>${chartScript(input)}</script>`,
  ].join('\n')
}
