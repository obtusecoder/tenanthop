'use strict';
// TenantHop window: One tenant's page, Coming up, and monthly client summaries.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ---- one tenant's page: everything about it in one place

// Why each check matters, in plain words (the same text as the customer summary).
const whyOf = (id) => ((state.app && state.app.checkWhy) || {})[id] || '';

// Reports that are this old are shown faded, with their age.
const isStale = (r) => !!r && daysSince(r.createdAt) > REPORT_OLD_DAYS;

// How a tenant's report will sign in, so a batch of reports doesn't stall unexpectedly.
// { level: 'ok'|'info'|'warn'|'bad', text, title }
function signInNeed(t) {
  const a = accountsOf(t)[0];
  if (!a || !a.email) return { level: 'bad', text: 'No admin account', title: 'Add an admin account with Edit: reports sign in with the first account.' };
  if (tabForTenant(t.id, a.id)) return { level: 'ok', text: 'Signed in', title: 'A tab is open and signed in, so the report starts straight away.' };
  const fail = lastFails()[t.id];
  if (fail) return { level: 'warn', text: 'Failed last time', title: `The last report stopped: ${friendly({ message: fail.error })}${fail.detail ? ` ${fail.detail}` : ''}` };
  if (a.method === 'passkey') return { level: 'warn', text: 'Passkey: needs you', title: 'Signs in with a passkey, so you approve it (Windows Hello, phone or key).' };
  if (!a.hasPassword) return { level: 'warn', text: 'No password: needs you', title: 'No password is saved, so you type it when Microsoft asks.' };
  return { level: 'info', text: 'Password saved, MFA likely', title: 'TenantHop types the email and password. Approve MFA if Microsoft asks.' };
}

function lastFails() {
  try {
    return JSON.parse(localStorage.getItem('tenanthop.reportFails') || '{}') || {};
  } catch {
    return {};
  }
}
function setLastFail(id, fail) {
  const all = lastFails();
  if (fail) all[id] = fail;
  else delete all[id];
  try {
    localStorage.setItem('tenanthop.reportFails', JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

// Jobs a check links to that only look (they change nothing), so the button says so.
const LOOK_ONLY = new Set(['mbx-rules', 'user-stale']);

// Jobs offered on a tenant's page, for the requests that come up most.
const COMMON_JOBS = [
  ['user-pwreset', 'Reset a password'],
  ['user-starter', 'New starter'],
  ['user-leaver', 'Leaver'],
  ['user-hacked', 'Hacked account'],
  ['mail-trace', "Find an email (message trace)"],
  ['mbx-rules', 'Inbox rules and forwarding'],
  ['mbx-perms', 'Mailbox access'],
  ['cal-grant', 'Calendar access'],
];

function openTenantPage(id) {
  if (!tenantById(id)) return;
  if (state.page !== 'tenant') state.pageBack = state.page;
  state.tenantPageId = id;
  state.selectedId = id;
  goPage('tenant');
}

function pageTitle() {
  if (state.page === 'tenant') {
    const t = tenantById(state.tenantPageId);
    return t ? esc(t.name) : 'Tenant';
  }
  return PAGE_TITLES[state.page] || '';
}

// How to put a licence bought as several subscriptions onto one, so it all renews on one day.
// Keep the subscription with the most seats; fold each other one in just before it renews,
// so nothing is paid twice for long and nobody is left without a licence.
function tidyPlanSteps(subs, now = Date.now()) {
  const live = subs.filter((x) => !x.trial);
  if (live.length < 2) return null;
  const keep = [...live].sort((a, b) => b.seats - a.seats || (b.next || 0) - (a.next || 0))[0];
  const others = live.filter((x) => x !== keep).sort((a, b) => (a.next || Infinity) - (b.next || Infinity));
  const steps = others.map((x) => {
    const by = x.next ? x.next - 7 * 864e5 : null;
    return { by: by && by > now ? by : null, now: !by || by <= now, seats: x.seats, renews: x.next, bought: x.created };
  });
  const total = live.reduce((n, x) => n + x.seats, 0);
  return { keep, steps, total, trials: subs.filter((x) => x.trial) };
}

async function tidyPlan(t, lic, r) {
  const plan = tidyPlanSteps(lic.subs);
  if (!plan) return;
  const seat = (n) => `${plural(n, 'seat')}`;
  await modal(
    `<div><h2>Tidy-up plan: ${esc(lic.name)}</h2>
        <p class="muted">${esc(t.name)}, from the report ${esc(fmtWhen(r.createdAt))}. ${lic.subs.length} subscriptions, ${seat(plan.total)} in all.</p>
        <p><b>Keep</b> the ${seat(plan.keep.seats)} subscription${plan.keep.created ? ` bought ${esc(shortDate(plan.keep.created))}` : ''}, renewing ${plan.keep.next ? esc(shortDate(plan.keep.next)) : '(date not given)'}. Fold the others into it as each comes up for renewal:</p>
        <ol class="tidy-steps">${plan.steps
        .map(
          (x) => `<li><b>${x.now ? 'Now' : `By ${esc(shortDate(x.by))}`}:</b> add ${seat(x.seats)} to the one you keep, then turn off recurring billing on the ${seat(x.seats)} subscription${x.bought ? ` bought ${esc(shortDate(x.bought))}` : ''}${x.renews ? ` (renews ${esc(shortDate(x.renews))})` : ''}.</li>`
        )
        .join('')}</ol>
        ${plan.trials.length ? `<p class="hint">${plan.trials.length} trial subscription${plan.trials.length === 1 ? ' is' : 's are'} left out: decide whether to buy before ${plan.trials.length === 1 ? 'it ends' : 'they end'}.</p>` : ''}
        <p class="hint">Add the seats first, then turn off renewal, so nobody loses a licence. Seats added to the kept subscription are charged for the rest of its term; doing it in the week before each renewal keeps the overlap short. In the admin centre: Billing, Your products, ${esc(lic.name)}, then the subscription to keep, Buy licenses (or Add licenses); and the other subscription, Recurring billing, Off. If a supplier bills them, ask them to do the same, or to co-term.</p>
        <p class="hint">After the last step, all ${seat(plan.total)} renew together${plan.keep.next ? ` on ${esc(shortDate(plan.keep.next))} each year` : ''}.</p>
        <div class="modal-actions"><button type="button" class="btn" data-copy-plan>Copy as text</button><button type="button" class="btn primary" data-cancel>Close</button></div></div>`,
    (root) => {
      $('[data-copy-plan]', root).onclick = () => {
        const text = [`Tidy-up plan: ${lic.name} (${t.name})`, ...$$('.tidy-steps li', root).map((li, i) => `${i + 1}. ${li.textContent}`)].join('\n');
        call('clip:text', text).then(() => toast('Plan copied.'), showError);
      };
    }
  );
}

// Change groups as folded lists. short: the summary keeps only the first few of each group.
function changeGroupsHtml(groups, short = false) {
  if (!groups.length) return '<p class="muted">Nothing changed.</p>';
  return groups
    .map((g) => {
      const n = g.n != null ? g.n : g.items.length;
      return `<details><summary><b>${esc(g.title)}</b> <span class="muted">${n}</span></summary><ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}${short && n > g.items.length ? `<li class="muted">and ${n - g.items.length} more in the report</li>` : ''}</ul></details>`;
    })
    .join('');
}

function renderTenantPage(el) {
  const t = tenantById(state.tenantPageId);
  if (!t) {
    state.page = state.pageBack && state.pageBack !== 'tenant' ? state.pageBack : 'tenants';
    return renderPage();
  }
  const back = state.pageBack && state.pageBack !== 'tenant' ? state.pageBack : 'tenants';
  const mine = state.reports.filter((r) => r.tenantId === t.id && !r.unreadable);
  const r = mine[0] || null;
  const s = (r && r.summary) || {};
  const base = Array.isArray(s.baseline) ? baseOf(t, s) : null;
  const health = healthOf(t);
  const accounts = accountsOf(t);
  const many = accounts.length > 1;
  const open = !!tabForTenant(t.id);
  const job = state.reportJobs[t.id];
  const need = signInNeed(t);
  const prices = monthlyPrices();
  const order = { bad: 0, warn: 1, accepted: 2, unknown: 3, ok: 4 };
  const WORD = { ok: 'Fine', warn: 'Could be better', bad: 'Needs fixing', unknown: 'Not known', accepted: 'Accepted' };

  const checkRow = (b) => {
    const st = b.status;
    const fixable = b.fix && (st === 'bad' || st === 'warn');
    return `<li class="tpc ${esc(st)}"><i class="bdot ${esc(st)}"></i><div class="tpc-b"><div class="tpc-h"><b>${esc(b.label)}</b><span class="tpc-s">${esc(WORD[st] || '')}</span></div>
          <div class="tpc-d">${esc(st === 'accepted' ? `Accepted: ${b.note || 'no reason given'}. ${b.detail || ''}` : b.detail || '')}</div>
          ${whyOf(b.id) && st !== 'ok' ? `<div class="tpc-w">${esc(whyOf(b.id))}</div>` : ''}</div>
          <div class="tpc-a">${fixable ? `<button class="btn small" data-tp-fix="${esc(b.id)}">${LOOK_ONLY.has(b.fix.task) ? 'Look into it…' : 'Fix…'}</button>` : ''}<button class="link-btn" data-tp-check="${esc(b.id)}">Details</button></div></li>`;
  };
  const problems = base ? base.filter((b) => b.status !== 'ok').sort((a, b) => order[a.status] - order[b.status]) : [];
  // Recommended jobs: the report's own findings that a PowerShell job deals with, worst first.
  // Only checks that failed (not accepted, not unknown), each with the job the check names.
  const recs = problems.filter((b) => (b.status === 'bad' || b.status === 'warn') && b.fix && b.fix.task);
  const jobTitle = (id) => (psMenuCache && (psMenuCache.tasks.find((x) => x.id === id) || {}).title) || '';
  if (recs.length && !psMenuCache)
    call('ps:menu')
      .then((m) => {
        psMenuCache = m;
        if (state.page === 'tenant' && state.tenantPageId === t.id && !state.activeTabId) renderTenantPage($('#page'));
      })
      .catch(() => {});
  const fine = base ? base.filter((b) => b.status === 'ok') : [];
  const lic = (s.licenceUse || []).map((l) => ({ ...l, counted: !licenceLeftOut(l) }));
  const renewAll = (s.renewals || []).filter((x) => x.at <= Date.now() + 180 * 864e5 && x.at >= Date.now() - 90 * 864e5);
  const renew = renewAll.filter((x) => x.at >= startOfToday());
  const renewPast = renewAll.filter((x) => x.at < startOfToday()).reverse();
  const gb = (b) => `${(b / 1024 ** 3).toFixed(1)} GB`;

  el.innerHTML = `
      <div class="doc tpage">
        <button class="link-btn tp-back" data-tp-back>${icon('back')}${esc(PAGE_TITLES[back] || 'Back')}</button>
        <div class="tp-head">
          <div class="tp-title">${markEl(t.name, true)}<div><h2>${esc(t.name)}</h2><span class="muted">${esc([t.domain, ...(t.otherDomains || [])].filter(Boolean).join(', ') || t.email || '')}</span></div></div>
          <div class="tp-actions">
            <button class="btn primary" data-tp-open>${icon('signin')}${open ? 'Switch to tab' : many ? 'Sign in…' : 'Sign in'}</button>
            <button class="btn" data-tp-ps>${icon('terminal')}PowerShell…</button>
            <button class="btn" data-run-report="${esc(t.id)}" ${job ? 'disabled' : ''}>${job ? 'Report running…' : 'Run report'}</button>
            ${r ? `<button class="btn" data-ropen="${esc(r.id)}">Open report</button>` : ''}
            ${r && base ? `<button class="btn" data-rclient="${esc(r.id)}" title="A short summary in plain words, to send to the client">Summary PDF…</button>` : ''}
            <button class="btn" data-tp-edit>Edit</button>
          </div>
        </div>
        ${health.length ? `<div class="hbs">${badgesHtml(health, { reportId: r ? r.id : '' })}</div>` : ''}
        ${
        (s.urgent || []).length
          ? `<div class="urgent-box"><div class="ub-h">${icon('alert')}<b>Look at ${s.urgent.length === 1 ? 'this' : 'these'} today</b><span class="muted small">Often a sign that someone else got into an account. Check ${s.urgent.length === 1 ? 'it was' : 'they were'} meant to happen.</span></div><ul>${s.urgent.map((u) => `<li><span>${esc(u)}</span><button class="link-btn" data-ropen="${esc(r.id)}" data-part="changes">Open report</button></li>`).join('')}</ul></div>`
          : ''
      }
        ${
        job
          ? `<div class="banner tp-job">${icon('list')}${reportJobLine(job, { compact: true })}</div>`
          : !r
            ? `<div class="banner">${icon('list')}<span>No report yet. A report fills this page in: security checks, licences, renewals and more. <span class="muted">${esc(need.text)}.</span></span><button class="btn small primary" data-run-report="${esc(t.id)}">Run report</button></div>`
            : isStale(r)
              ? `<div class="banner stale-b">${icon('alert')}<span>The newest report is ${daysSince(r.createdAt)} days old, so this page may be out of date.</span><button class="btn small" data-run-report="${esc(t.id)}">Run it again</button></div>`
              : ''
      }
        <div class="tp-grid${isStale(r) ? ' stale' : ''}">
          <div class="tp-main">
            ${threatsSection(s, r)}
            <section class="tp-sec"><div class="tp-sh"><h3>Security checks</h3>${base ? `<span class="muted small">${problems.filter((b) => b.status === 'bad').length} to fix, ${problems.filter((b) => b.status === 'warn').length} could be better, ${fine.length} fine</span>` : ''}</div>
              ${
              base
                ? `${problems.length ? `<ul class="tpc-list">${problems.map(checkRow).join('')}</ul>` : '<p class="muted">Every check that could be read is fine.</p>'}
                    ${fine.length ? `<details class="tp-fine"><summary>${fine.length} fine</summary><ul class="tpc-list">${fine.map(checkRow).join('')}</ul></details>` : ''}`
                : `<p class="muted">${r ? 'This report was made before security checks were added. Run it again.' : 'Run a report to see them.'}</p>`
            }
            </section>
            ${
            Array.isArray(s.changeGroups) || mine.length > 1
              ? `<section class="tp-sec"><div class="tp-sh"><h3>What changed</h3>${
                  mine.length > 1
                    ? `<label class="muted small tp-since">since <select data-tp-since class="autow">${mine
                        .slice(1)
                        .map((x, i) => `<option value="${esc(x.id)}" ${i === 0 ? 'selected' : ''}>${i === 0 ? 'the report before' : 'the report'} (${esc(fmtWhen(x.createdAt))})</option>`)
                        .join('')}</select></label>`
                    : `<span class="muted small">since ${esc(shortDate(s.changesSince))}</span>`
                }</div><div data-tp-changes>${changeGroupsHtml(s.changeGroups || [], true)}</div></section>`
              : ''
          }
            ${
            lic.length
              ? `<section class="tp-sec"><div class="tp-sh"><h3>Licences</h3><button class="link-btn" data-prices>Prices…</button></div>${(s.licenceSubs || [])
                  .map((x) => `<div class="tidy"><span>${esc(x.name)} is split over ${x.subs.length} subscriptions renewing on ${new Set(x.subs.map((y) => (y.next ? new Date(y.next).toDateString() : '?'))).size} dates.</span><button class="btn small" data-tidy="${esc(x.name)}">Tidy-up plan…</button></div>`)
                  .join('')}<table class="list"><colgroup><col /><col class="c-num" /><col class="c-num" /><col class="c-num" /><col class="c-num" /></colgroup>
                    <thead><tr><th>Licence</th><th class="num">Owned</th><th class="num">In use</th><th class="num">Spare</th><th class="num">A month</th></tr></thead><tbody>${lic
                    .map((l) => {
                      const cost = l.counted ? (l.spare + l.blocked) * (prices[l.name] || 0) : 0;
                      return `<tr class="${l.counted ? '' : 'uncounted'}"><td>${esc(l.name)}${l.counted ? '' : ` <span class="hb">${esc(licenceKind(l))}</span>`}${l.blocked ? ` <span class="muted small">${l.blocked} on blocked users</span>` : ''}</td><td class="num">${l.total}</td><td class="num">${l.used}</td><td class="num">${l.spare ? (l.counted ? `<span class="warn-text">${l.spare}</span>` : l.spare) : ''}</td><td class="num">${cost ? esc(money(cost)) : '<span class="muted">—</span>'}</td></tr>`;
                    })
                    .join('')}</tbody></table>${licenceHistoryHtml(t, lic, mine)}</section>`
              : ''
          }
          </div>
          <div class="tp-side">
            ${
            s.score
              ? `<section class="tp-sec"><div class="tp-sh"><h3>Secure Score</h3></div><div class="tp-score"><b class="${s.score.pct < 40 ? 'bad-t' : s.score.pct < 60 ? 'warn-text' : ''}">${s.score.pct}%</b><span class="muted small">${s.score.current} of ${s.score.max}</span></div>${scoreSpark(t.id)}</section>`
              : ''
          }
            <section class="tp-sec"><div class="tp-sh"><h3>Recommended jobs</h3>${r && base ? `<span class="muted small">from the report ${esc(fmtWhen(r.createdAt))}</span>` : ''}</div>
              ${
              !base
                ? `<p class="muted small">${r ? 'Run the report again for recommendations.' : 'Run a report for recommendations.'}</p>`
                : recs.length
                  ? `<ul class="tp-recs">${recs
                      .map(
                        (x) => `<li class="${esc(x.status)}"><i class="bdot ${esc(x.status)}"></i><div><button class="link-btn tp-rec" data-tp-fix="${esc(x.id)}">${esc(jobTitle(x.fix.task) || x.label)}</button><span class="muted small" title="${esc(x.label)}">${esc(x.detail || x.label)}</span></div></li>`
                      )
                      .join('')}</ul>`
                  : '<p class="muted small">Nothing the report found needs a job. Accepted exceptions are left out.</p>'
            }
              <div class="dsec">Other jobs</div>
              <div class="tp-jobs">${COMMON_JOBS.map(([id, label]) => `<button class="btn small" data-tp-job="${esc(id)}">${esc(label)}</button>`).join('')}<button class="btn small" data-tp-ps>All jobs…</button></div></section>
            ${(() => {
            // Renewals and billing in one place: what needs doing, the dates, who pays.
            const items = r ? comingSoon(s) : [];
            if (!r && !renew.length && !renewPast.length) return '';
            return `<section class="tp-sec" id="tp-money"><div class="tp-sh"><h3>Renewals and billing</h3>${r ? `<button class="link-btn" data-ropen="${esc(r.id)}" data-part="billing">Open in the report</button>` : ''}</div>
                ${items.length ? `<div class="dsec">Coming up</div>${comingUpList(items, null, r)}` : ''}
                <div class="dsec">Renewals</div>${renew.length ? '' : '<p class="muted small">Nothing renews or ends in the next 6 months.</p>'}<ul class="tp-mini">${renew
                  .map((x) => `<li><span>${esc(x.name)}${x.total ? ` <span class="muted small">${plural(x.total, 'seat')}</span>` : ''}</span><span class="${x.state ? 'bad-t' : x.autoRenew === false || x.at - Date.now() <= 30 * 864e5 ? 'warn-text' : 'muted'}">${x.state === 'expired' ? 'Expired' : x.state === 'lapsing' ? 'Not renewed' : x.trial ? `Trial ends ${esc(shortDate(x.at))}` : x.autoRenew === false ? `Ends ${esc(shortDate(x.at))} (auto-renew off)` : x.autoRenew === true ? `Renews ${esc(shortDate(x.at))}` : `Renews or ends ${esc(shortDate(x.at))}`}</span></li>`)
                  .join('')}</ul>${
                  renewPast.length
                    ? `<details class="past-renew"><summary>Past renewals, last 3 months <span class="muted">(${renewPast.length})</span></summary><ul class="tp-mini">${renewPast
                        .map((x) => `<li><span>${esc(x.name)}${x.total ? ` <span class="muted small">${plural(x.total, 'seat')}</span>` : ''}</span><span class="muted">${x.state === 'expired' ? 'Expired' : x.state === 'lapsing' ? 'Not renewed' : x.trial ? 'Trial ended' : x.autoRenew === false ? 'Ended' : x.autoRenew === true ? 'Renewed' : 'Renewed or ended'} ${esc(shortDate(x.at))}</span></li>`)
                        .join('')}</ul></details>`
                    : ''
                }
                ${r ? `<div class="dsec">Billing</div>${billingSection(s.billing)}` : ''}</section>`;
          })()}
            ${
            (s.mailboxFull || []).length
              ? `<section class="tp-sec"><div class="tp-sh"><h3>Mailboxes nearly full</h3></div><ul class="tp-mini">${s.mailboxFull
                  .map((m) => `<li><span title="${esc(m.address)}">${esc(m.name)}</span><span><span class="fill ${m.pct >= 95 ? 'bad' : 'warn'}"><i data-pct="${Math.min(100, Number(m.pct) || 0)}"></i></span> ${m.pct}% <span class="muted small">of ${esc(gb(m.quota))}</span></span></li>`)
                  .join('')}</ul></section>`
              : ''
          }
            <section class="tp-sec"><div class="tp-sh"><h3>${many ? 'Accounts' : 'Admin account'}</h3><span class="hb ${esc(need.level)}" title="${esc(need.title)}">${esc(need.text)}</span></div>
              ${accounts.length ? `<ul class="accts">${accounts.map((a) => accountRowHtml(t, a, many)).join('')}</ul>` : '<p class="muted">No account saved. Use Edit to add one.</p>'}
              <div class="dsec">Open in</div>
              <div class="centres">${state.portals.filter((p) => p.key !== 'm365').map((p) => `<button data-portal="${esc(p.key)}" title="${esc(p.label)}">${esc(p.short)}</button>`).join('')}</div>
              <dl class="tp-dl"><dt>Tenant ID</dt><dd>${t.tenantId ? esc(t.tenantId) : t.domain || t.email ? '<button class="link-btn" data-lookup>Look up</button>' : '<span class="muted">Add a domain to look it up</span>'}</dd>${t.tags.length ? `<dt>Tags</dt><dd>${t.tags.map(esc).join(', ')}</dd>` : ''}</dl>
            </section>
            ${mine.length ? `<section class="tp-sec"><div class="tp-sh"><h3>Reports</h3></div><ul class="tp-mini">${mine.slice(0, 5).map((x) => `<li><button class="link-btn" data-ropen="${esc(x.id)}">${esc(fmtWhen(x.createdAt))}</button><span class="muted small">${x.summary && x.summary.issues != null ? `${x.summary.issues} to check` : ''}</span></li>`).join('')}</ul></section>` : ''}
            ${t.notes ? `<section class="tp-sec"><div class="tp-sh"><h3>Notes</h3></div><div class="dnotes">${esc(t.notes)}</div></section>` : ''}
          </div>
        </div>
      </div>`;
  paint(el);
  paintMeters(el);
  wireReportButtons(el);
  $('[data-tp-back]', el).onclick = () => goPage(back);
  $('[data-tp-open]', el).onclick = () => openTenant(t.id);
  $$('[data-tp-ps]', el).forEach((b) => (b.onclick = () => powerShellMenu(t.id)));
  $$('[data-tp-job]', el).forEach((b) => (b.onclick = () => powerShellMenu(t.id, { task: b.dataset.tpJob, values: {} })));
  $('[data-tp-edit]', el).onclick = () => editTenant(t.id);
  $$('[data-copy]', el).forEach((b) => (b.onclick = () => copyField(t.id, b.dataset.copy, b.dataset.acc)));
  $$('[data-acc-open]', el).forEach((b) => (b.onclick = () => openTenant(t.id, b.dataset.accOpen)));
  $$('[data-portal]', el).forEach((b) => (b.onclick = () => openTenantAt(t.id, b.dataset.portal)));
  const lk = $('[data-lookup]', el);
  if (lk) lk.onclick = () => lookupAndSave(t);
  const rows = overviewRows().filter((x) => Array.isArray(x.s.baseline));
  for (const x of rows) x.base = baseOf(x.t, x.s);
  const me = rows.find((x) => x.t.id === t.id);
  $$('[data-tp-check]', el).forEach((b) => (b.onclick = () => me && baselineDetail(me, b.dataset.tpCheck, rows)));
  $$('[data-tp-fix]', el).forEach(
    (b) =>
      (b.onclick = () => {
        const v = me && me.base.find((x) => x.id === b.dataset.tpFix);
        if (v && v.fix) powerShellMenu(t.id, v.fix);
      })
  );
  $$('[data-prices]', el).forEach((b) => (b.onclick = () => licencePrices(overviewRows())));
  $$('[data-tidy]', el).forEach(
    (b) =>
      (b.onclick = () => {
        const x = (s.licenceSubs || []).find((y) => y.name === b.dataset.tidy);
        if (x) tidyPlan(t, x, r);
      })
  );
  bindLicenceHistory(el, t, mine, lic);
  // Compare with any earlier report.
  const since = $('[data-tp-since]', el);
  if (since && r)
    since.onchange = async () => {
      const box = $('[data-tp-changes]', el);
      box.innerHTML = '<p class="muted">Comparing…</p>';
      try {
        const c = await call('reports:compare', { older: since.value, newer: r.id });
        box.innerHTML = changeGroupsHtml(c.groups);
      } catch (ex) {
        box.innerHTML = `<p class="muted">${esc(friendly(ex))}</p>`;
      }
    };
}

// ---- Threats: accounts that may be compromised and open alerts, from the newest report.
// Only shown when there's something; the Security checks below say when there isn't.
function threatsSection(s, r) {
  const th = s && s.threats;
  if (!th || (!th.accounts.length && !th.alerts.length)) return '';
  const acct = (a) => `<li class="${a.level === 'flag' ? 'bad' : 'warn'}"><b>${esc(a.name)}</b> <span class="pill ${a.level === 'flag' ? 'bad' : 'warn'}">${a.level === 'flag' ? 'Possibly compromised' : 'Worth checking'}</span><span class="muted small">${a.signs.map(esc).join('; ')}</span></li>`;
  const alert = (a) => `<li class="${a.severity === 'high' ? 'bad' : 'warn'}"><b>${esc(a.title)}</b> <span class="pill ${a.severity === 'high' ? 'bad' : 'warn'}">${a.severity === 'high' ? 'High' : 'Medium'}</span><span class="muted small">${esc(shortDate(a.created))}${a.users.length ? `, ${a.users.map(esc).join(', ')}` : ''}</span></li>`;
  return `<section class="tp-sec tp-threats"><div class="tp-sh"><h3>Threats</h3><button class="link-btn" data-ropen="${esc(r.id)}" data-part="threats">Open in the report</button></div>
      <ul class="tp-thr">${th.accounts.map(acct).join('')}${th.alerts.map(alert).join('')}</ul>
      ${th.alertCount > th.alerts.length ? `<p class="muted small">And ${plural(th.alertCount - th.alerts.length, 'more alert')}.</p>` : ''}</section>`;
}

// ---- Licences over time: owned against in use, for one licence, from every saved report.
const licHistPick = {}; // tenant id -> the licence shown

// One point per day (the newest report that day), oldest first, from reports that list licences.
function licenceHistory(mine) {
  const byDay = new Map();
  for (const r of mine) {
    const use = r.summary && r.summary.licenceUse;
    if (!Array.isArray(use) || !use.length) continue;
    const day = Math.floor(r.createdAt / 864e5);
    if (!byDay.has(day)) byDay.set(day, { at: r.createdAt, use });
  }
  return [...byDay.values()].sort((a, b) => a.at - b.at);
}

// A licence missing from a report wasn't owned then (reports leave out licences with no seats).
const licencePoints = (hist, name) =>
  hist.map((p) => {
    const l = p.use.find((x) => x.name === name);
    return { at: p.at, total: l ? l.total : 0, used: l ? l.used : 0 };
  });

function licenceChartSvg(pts) {
  const W = 640;
  const H = 170;
  const L = 34;
  const R = 92;
  const T = 10;
  const B = 24;
  // The scale fits the numbers (not from 0), so a gap of a few seats between the lines shows.
  const vals = pts.flatMap((p) => [p.total, p.used]);
  const hiV = Math.max(1, ...vals);
  const loV = Math.min(...vals);
  const step = Math.max(1, Math.ceil((hiV - loV) / 4) || 1);
  const min = Math.max(0, Math.floor(loV / step) * step - (loV % step === 0 && loV > 0 ? step : 0));
  const max = Math.max(min + step, Math.ceil(hiV / step) * step + (hiV % step === 0 ? step : 0));
  const a0 = pts[0].at;
  const a1 = pts[pts.length - 1].at;
  const x = (at) => L + ((at - a0) / Math.max(1, a1 - a0)) * (W - L - R);
  const y = (v) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const line = (k) => pts.map((p) => `${x(p.at).toFixed(1)},${y(p[k]).toFixed(1)}`).join(' ');
  const grid = [];
  for (let v = min; v <= max; v += step) grid.push(`<line class="lh-grid" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" /><text class="lh-axis" x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${v}</text>`);
  const last = pts[pts.length - 1];
  // End labels, pushed apart when the two lines finish close together.
  let yo = y(last.total);
  let yu = y(last.used);
  if (Math.abs(yo - yu) < 14) {
    const mid = (yo + yu) / 2;
    const up = last.total >= last.used;
    yo = mid + (up ? -7 : 7);
    yu = mid + (up ? 7 : -7);
  }
  const dots = pts.length <= 40 ? pts.map((p) => `<circle class="lh-dot" cx="${x(p.at).toFixed(1)}" cy="${y(p.used).toFixed(1)}" r="3" />`).join('') : '';
  return `<svg class="lh-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Licences owned and in use over time" data-l="${L}" data-r="${R}" data-w="${W}">
      ${grid.join('')}
      <polyline class="lh-owned" points="${line('total')}" />
      <polyline class="lh-used" points="${line('used')}" />
      ${dots}
      <line class="lh-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden" />
      <text class="lh-end" x="${W - R + 8}" y="${(yo + 4).toFixed(1)}">Owned ${last.total}</text>
      <text class="lh-end" x="${W - R + 8}" y="${(yu + 4).toFixed(1)}">In use ${last.used}</text>
      <text class="lh-axis" x="${L}" y="${H - 6}">${esc(shortDate(a0))}</text>
      <text class="lh-axis" x="${W - R}" y="${H - 6}" text-anchor="end">${esc(shortDate(a1))}</text>
    </svg>`;
}

function licenceHistoryHtml(t, lic, mine) {
  const hist = licenceHistory(mine);
  if (hist.length < 2 || !lic.length) return '';
  const names = [...lic].sort((a, b) => Number(b.counted) - Number(a.counted) || b.spare - a.spare || b.total - a.total).map((l) => l.name);
  const pick = names.includes(licHistPick[t.id]) ? licHistPick[t.id] : names[0];
  const pts = licencePoints(hist, pick);
  const spare = (p) => Math.max(0, p.total - p.used);
  const first = pts[0];
  const now = pts[pts.length - 1];
  const was = spare(first);
  const is = spare(now);
  const line =
    is === was
      ? `${is} spare now, the same as on ${shortDate(first.at)}.`
      : `${is} spare now, ${is > was ? 'up' : 'down'} from ${was} on ${shortDate(first.at)}.`;
  return `<div class="lh" data-lh>
      <div class="lh-head"><h4>Over time</h4>
        <select data-lh-pick class="autow" aria-label="Licence">${names.map((n) => `<option ${n === pick ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
        <span class="lh-key"><i class="k-owned"></i>Owned<i class="k-used"></i>In use</span></div>
      <p class="muted small">${esc(line)} From ${plural(hist.length, 'report')}.</p>
      <div class="lh-plot">${licenceChartSvg(pts)}<div class="lh-tip" hidden></div></div>
    </div>`;
}

function bindLicenceHistory(el, t, mine, lic) {
  const box = $('[data-lh]', el);
  if (!box) return;
  $('[data-lh-pick]', box).onchange = (e) => {
    licHistPick[t.id] = e.target.value;
    box.outerHTML = licenceHistoryHtml(t, lic, mine);
    bindLicenceHistory(el, t, mine, lic);
  };
  const svg = $('.lh-svg', box);
  const tip = $('.lh-tip', box);
  const cross = $('.lh-cross', box);
  const pts = licencePoints(licenceHistory(mine), $('[data-lh-pick]', box).value);
  const L = Number(svg.dataset.l);
  const W = Number(svg.dataset.w);
  const R = Number(svg.dataset.r);
  const a0 = pts[0].at;
  const a1 = pts[pts.length - 1].at;
  svg.onmousemove = (e) => {
    const rect = svg.getBoundingClientRect();
    const vx = ((e.clientX - rect.left) / rect.width) * W;
    const at = a0 + ((vx - L) / (W - L - R)) * (a1 - a0);
    const p = pts.reduce((best, q) => (Math.abs(q.at - at) < Math.abs(best.at - at) ? q : best), pts[0]);
    const px = L + ((p.at - a0) / Math.max(1, a1 - a0)) * (W - L - R);
    cross.setAttribute('x1', px);
    cross.setAttribute('x2', px);
    cross.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${esc(shortDate(p.at))}</b><span>${p.total} owned</span><span>${p.used} in use</span><span>${Math.max(0, p.total - p.used)} spare</span>`;
    tip.hidden = false;
    const left = (px / W) * rect.width;
    tip.style.left = `${Math.min(rect.width - tip.offsetWidth, Math.max(0, left - tip.offsetWidth / 2))}px`;
  };
  svg.onmouseleave = () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
  };
}

// ---- Coming up: cards, app sign-ins, domain names and unused seats, when they're near.
// How near counts as near depends on the kind; items stay until they're dealt with.
function comingSoon(s, now = Date.now()) {
  const D = 864e5;
  const prices = monthlyPrices();
  return (s.comingUp || [])
    .filter((x) => {
      if (x.kind === 'card') return x.at > now - 30 * D && (x.before ? x.at < now + 90 * D : x.at < now + 30 * D);
      if (x.kind === 'app') return x.at > now - 60 * D && x.at < now + 30 * D;
      if (x.kind === 'domain') return x.at > now - 30 * D && x.at < now + 60 * D;
      if (x.kind === 'seats') return x.at > now && x.at < now + 14 * D;
      return false;
    })
    .map((x) => {
      const gone = x.at <= now;
      let when = gone ? `${x.kind === 'card' ? 'Expired' : 'Ran out'} ${shortDate(x.at)}` : `${x.kind === 'seats' ? 'Renews' : x.kind === 'card' ? 'Expires' : 'By'} ${shortDate(x.at)}`;
      let extra = '';
      if (x.kind === 'card' && x.before) extra = `${x.before.name} renews ${shortDate(x.before.at)}: update the card first or the payment fails.`;
      const done = x.kind === 'seats' && x.lowered != null && x.lowered >= x.spare;
      if (x.kind === 'seats') {
        const left = x.spare - (x.lowered || 0);
        const save = (prices[x.licence] || 0) * (done ? x.spare : left);
        extra = done
          ? `Nothing to do: it renews with ${x.renewSeats != null ? `${plural(x.renewSeats, 'seat')}` : 'fewer seats'}${save ? `, saving ${money(save)} a month` : ''}.`
          : `${save ? `Saves ${money(save)} a month. ` : ''}In the admin centre: Billing, Your products, ${x.licence}, lower the number of licences before it renews.${x.lowered == null ? " (Whether it's already been lowered can only be seen when Microsoft's billing can be read for the tenant.)" : ''}`;
      }
      if (x.kind === 'domain') extra = 'Renew it with the registrar, or email and the website stop when it lapses.';
      if (x.kind === 'app') extra = 'Make a new secret or certificate in Entra (App registrations) and put it into the app.';
      return { ...x, gone, when, extra, level: done ? 'ok' : gone || (x.kind === 'card' && x.before) || x.at < now + 7 * D ? 'bad' : 'warn' };
    });
}

function comingUpList(items, t, r) {
  return `<ul class="coming">${items
    .map(
      (x) => `<li class="${x.level}"><i class="bdot ${x.level}"></i><div><b>${esc(x.text)}</b> <span class="${x.level === 'bad' ? 'bad-t' : x.level === 'ok' ? 'muted' : 'warn-text'} small">${esc(x.when)}</span>${t ? ` <span class="muted small">${esc(t.name)}</span>` : ''}<br><span class="muted small">${esc(x.extra)}</span></div>${r ? `<button class="link-btn" data-ropen="${esc(r.id)}" data-part="${x.kind === 'card' || x.kind === 'seats' ? 'billing' : x.kind === 'app' ? 'admins' : 'overview'}">Open</button>` : ''}</li>`
    )
    .join('')}</ul>`;
}

function ovComingUp(rows) {
  const all = rows.flatMap((x) => comingSoon(x.s).map((c) => ({ ...c, t: x.t, r: x.r }))).sort((a, b) => a.at - b.at);
  if (!all.length) return '<p class="muted">Nothing coming up in any tenant.</p>';
  return `<p class="hint">From each tenant's newest report: cards that expire before a renewal, app secrets and certificates that run out within 30 days, domain names due within 60 days, and unused seats on subscriptions that renew within 2 weeks (seats can usually only be lowered at renewal).</p>
      ${all.map((c) => comingUpList([c], c.t, c.r)).join('')}`;
}

// ---- Monthly client summaries
function monthNow() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// In the first 10 days of a month, until they're made or skipped for the month.
function monthlyBanner(rows) {
  if (!rows.some((x) => Array.isArray(x.s.baseline)) || new Date().getDate() > 10) return '';
  const key = monthNow();
  let skipped = '';
  try {
    skipped = localStorage.getItem('tenanthop.monthlySkip') || '';
  } catch {
    /* ignore */
  }
  if ((state.app && state.app.monthlyMade === key) || skipped === key) return '';
  const last = new Date();
  last.setDate(0);
  return `<div class="banner">${icon('list')}<span>Monthly client summaries for ${esc(last.toLocaleString('en-GB', { month: 'long' }))} aren't made yet. <span class="muted">Run reports first for the newest figures.</span></span>
      <button class="btn small primary" data-monthly-make>Make them</button><button class="btn small" data-monthly-skip>Not this month</button></div>`;
}

async function makeMonthly(el) {
  toast('Choose a folder for the monthly summaries…', { ms: 60000 });
  try {
    const r = await call('reports:monthlyPdfs', null);
    if (!r) return toast('Not made.');
    state.app = await call('app:state');
    toast(`${r.made} monthly summar${r.made === 1 ? 'y' : 'ies'} saved${r.skipped.length ? `. Left out (no report with checks yet): ${r.skipped.slice(0, 5).join(', ')}${r.skipped.length > 5 ? ` and ${r.skipped.length - 5} more` : ''}` : ''}.`, { ms: 10000 });
    if (el) renderOverview(el);
  } catch (ex) {
    showError(ex);
  }
}
