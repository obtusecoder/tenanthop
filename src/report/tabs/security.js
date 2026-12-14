'use strict';
// Tenant report: the Security tab: Secure Score, the security checks and the score over time.

const { DAY, cell, date, esc, note, num, table, tag, text } = require('../html');
const { baseline } = require('../baseline');

// Microsoft rates the effect on users as Low, Moderate or High for some actions and "Unknown"
// for many. Its written description is shown either way, so the column is never just "Unknown".
function impactCell(a) {
  const rated = a.impact && !/^unknown$/i.test(a.impact) ? a.impact : '';
  const words = a.impactText || '';
  if (!rated && !words) return cell('<span class="dim">Not described by Microsoft</span>', 'zz');
  return cell(`${rated ? `<b class="rating">${esc(rated)}</b>` : ''}${words ? `<span class="${rated ? 'sub' : ''} pre">${esc(words)}</span>` : ''}`, `${rated || 'z'}${words}`.toLowerCase());
}

function secureScore(d) {
  const s = d.secureScore;
  if (!s) return d.notes.secureScore ? `<section><h2>Secure Score</h2>${note(d, 'secureScore')}</section>` : '';
  const pct = s.max ? Math.round((s.current / s.max) * 100) : 0;
  // Points with up to 2 decimals, as the Defender portal shows them (41.25, not 41).
  const pts = (n) => num(Math.round(n * 100) / 100);
  return `<section><h2>Microsoft Secure Score</h2>
    <div class="score"><b>${pct}%</b><span>${pts(s.current)} of ${pts(s.max)} points${s.average != null ? `. Average for all organisations: ${pts(s.average)} points` : ''}${s.at ? `. Microsoft worked this out on ${esc(date(s.at))}; it updates once a day, so changes made today show tomorrow` : ''}.</span>
    <span class="bar big"><i style="width:${pct}%"></i></span></div>${scoreChart(s.history)}
    ${
      s.actions.length
        ? `<h3>Biggest improvements available</h3>${table(
            'ss',
            [{ label: 'Action', wide: true }, { label: 'Area' }, { label: 'Points', num: true }, { label: 'Effect on users', wide: true }],
            s.actions.map((a) => [
              cell(
                `${esc(a.title)}${a.steps ? `<details class="steps"><summary>How to do it</summary><div class="pre">${esc(a.steps)}</div></details>` : ''}`,
                a.title.toLowerCase()
              ),
              cell(`<span class="nw">${esc(a.category || '')}</span>`, String(a.category || '').toLowerCase()),
              cell(`+${num(Math.round(a.gain))}`, a.gain),
              impactCell(a),
            ]),
            { filter: false }
          )}<p class="lead small">Effect on users and the steps are Microsoft's own descriptions.${Array.isArray(s.all) ? ` <a href="#securescore">All ${num(s.all.length)} recommendations, and how to fix them</a>.` : ' Secure Score in the Microsoft Defender portal has the full details.'}</p>`
        : Array.isArray(s.all)
          ? `<p class="lead small"><a href="#securescore">All ${num(s.all.length)} recommendations</a></p>`
          : ''
    }</section>`;
}

// The same checks as the Overview page in TenantHop, so the report shows them too.
function baselineSection(d) {
  const list = baseline(d);
  const WORD = { ok: ['Fine', 'good'], warn: ['Could be better', 'warn'], bad: ['Needs fixing', 'bad'], unknown: ['Not known', ''] };
  const order = { bad: 0, warn: 1, unknown: 2, ok: 3 };
  const sorted = [...list].sort((a, b) => order[a.status] - order[b.status]);
  // Fix buttons open the PowerShell job in TenantHop (hidden in a saved copy, where they can't work).
  const fix = (b) =>
    b.fix && (b.status === 'bad' || b.status === 'warn')
      ? ` <a class="fixlink" href="fix?task=${encodeURIComponent(b.fix.task)}&amp;v=${encodeURIComponent(JSON.stringify(b.fix.values || {}))}">Fix with PowerShell…</a>`
      : '';
  return `<section><h2>Security baseline</h2><p class="lead small">The same checks TenantHop compares across tenants on its Overview page.</p>${table(
    'base',
    [{ label: 'Check' }, { label: 'Result' }, { label: 'Details', wide: true }],
    sorted.map((b) => [text(b.label), cell(tag(WORD[b.status][0], WORD[b.status][1]), order[b.status]), cell(`${esc(b.detail || '')}${fix(b)}`, b.detail || '')]),
    { filter: false }
  )}</section>`;
}

// Secure Score over the last 90 days, as a small line chart (inline SVG, no scripts).
function scoreChart(history = []) {
  const pts = (history || []).filter((p) => Number.isFinite(p.pct) && p.at);
  if (pts.length < 2) return '';
  const W = 640;
  const H = 120;
  const pad = { l: 40, r: 10, t: 8, b: 22 };
  const t0 = pts[0].at;
  const t1 = pts[pts.length - 1].at;
  const lo = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.pct)) / 10) * 10 - 10);
  const hi = Math.min(100, Math.ceil(Math.max(...pts.map((p) => p.pct)) / 10) * 10 + 10);
  const x = (at) => pad.l + ((at - t0) / Math.max(1, t1 - t0)) * (W - pad.l - pad.r);
  const y = (pct) => pad.t + (1 - (pct - lo) / Math.max(1, hi - lo)) * (H - pad.t - pad.b);
  const line = pts.map((p) => `${x(p.at).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ');
  const first = pts[0];
  const last = pts[pts.length - 1];
  const change = Math.round((last.pct - first.pct) * 10) / 10;
  const days = Math.round((t1 - t0) / DAY);
  return `<figure class="score-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Secure Score from ${esc(date(t0))} to ${esc(date(t1))}: ${first.pct}% to ${last.pct}%">
      <line x1="${pad.l}" x2="${W - pad.r}" y1="${y(hi)}" y2="${y(hi)}" class="grid" /><line x1="${pad.l}" x2="${W - pad.r}" y1="${y(lo)}" y2="${y(lo)}" class="grid" />
      <text x="${pad.l - 6}" y="${y(hi) + 4}" text-anchor="end">${hi}%</text><text x="${pad.l - 6}" y="${y(lo) + 4}" text-anchor="end">${lo}%</text>
      <polyline points="${line}" class="line" />
      <circle cx="${x(last.at).toFixed(1)}" cy="${y(last.pct).toFixed(1)}" r="3" class="dot" />
      <text x="${pad.l}" y="${H - 5}">${esc(date(t0))}</text><text x="${W - pad.r}" y="${H - 5}" text-anchor="end">${esc(date(t1))}</text>
    </svg><figcaption>Over ${days} days: ${change > 0 ? `up ${change} points` : change < 0 ? `down ${-change} points` : 'no change'} (percentage of the maximum).${scoreWhy(first, last)}</figcaption></figure>`;
}

// Why the percentage moved, from points and the maximum (reports from 2.7.4 keep both each day).
function scoreWhy(first, last) {
  if (![first.current, first.max, last.current, last.max].every(Number.isFinite)) return '';
  const r = (n) => num(Math.round(n * 100) / 100);
  const lost = Math.round((first.current - last.current) * 100) / 100;
  const maxUp = Math.round(last.max - first.max);
  const parts = [` Points went from ${r(first.current)} to ${r(last.current)}, and the maximum from ${r(first.max)} to ${r(last.max)}.`];
  if (maxUp > 0 && lost <= 0) parts.push(` The maximum went up because Microsoft added recommendations, or a new licence brought its own, so the percentage fell without any points being lost.`);
  else if (maxUp > 0 && lost > 0) parts.push(` Some of the fall is ${r(lost)} points lost, and some is the maximum going up as Microsoft added recommendations or a new licence brought its own.`);
  return parts.join('');
}

module.exports = { baselineSection, scoreChart, secureScore };
