'use strict';
// TenantHop window: Mail check: SPF, DKIM, DMARC and MX for any domain, with what to change, copied or saved as a PDF.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ---- mail check
function checkTenantMail(id) {
  state.mail.tenantId = id;
  state.mail.domain = '';
  goPage('mail');
  runMailCheck({ tenantId: id });
}

async function runMailCheck(arg) {
  if (state.mail.busy) return;
  state.mail.busy = true;
  drawMailResults();
  try {
    state.mail.result = await call('mail:check', arg);
  } catch (ex) {
    showError(ex);
  } finally {
    state.mail.busy = false;
    drawMailResults();
  }
}

function renderMailCheck(el) {
  const tenants = [...state.tenants].sort((a, b) => a.name.localeCompare(b.name));
  el.innerHTML = `
      <div class="doc">
        <div class="doc-head"><div class="dt"><h2>Mail check</h2>
          <p class="muted">Checks a domain's mail records in public DNS: MX, SPF (including the 10-lookup limit), DMARC and DKIM, for Microsoft 365 and other common mail providers. Anything wrong comes with the exact record to add or change at the DNS host. Nothing is changed, and no sign-in is needed.</p></div></div>
        <div class="mc-form">
          <form id="mc-type" class="row" novalidate>
            <input id="mc-input" placeholder="contoso.com, fabrikam.co.uk, or an email address" value="${esc(state.mail.text)}" autocomplete="off" spellcheck="false" />
            <button class="btn primary">Check</button>
          </form>
          <form id="mc-tenant" class="row" novalidate>
            <span class="muted">or a tenant</span>
            <select id="mc-tenant-pick" class="autow" aria-label="Tenant">${tenants.map((t) => `<option value="${esc(t.id)}" ${t.id === state.mail.tenantId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
            <select id="mc-domain-pick" class="autow" aria-label="Domain"><option value="">All domains</option></select>
            <button class="btn" ${tenants.length ? '' : 'disabled'}>Check</button>
          </form>
          <p class="hint" id="mc-domain-hint">A tenant's domains are the ones saved with it, plus any more found in its newest report. A report also gives the exact DKIM values Microsoft 365 expects.</p>
        </div>
        <div id="mc-results"></div>
      </div>`;
  const input = $('#mc-input', el);
  input.oninput = () => (state.mail.text = input.value);
  $('#mc-type', el).onsubmit = (e) => {
    e.preventDefault();
    runMailCheck({ text: input.value });
  };
  const tPick = $('#mc-tenant-pick', el);
  const dPick = $('#mc-domain-pick', el);
  if (!state.mail.tenantId && tenants.length) state.mail.tenantId = tenants[0].id;
  tPick.onchange = () => {
    state.mail.tenantId = tPick.value;
    state.mail.domain = '';
    loadDomainPick();
  };
  dPick.onchange = () => (state.mail.domain = dPick.value);
  loadDomainPick();
  $('#mc-tenant', el).onsubmit = (e) => {
    e.preventDefault();
    const id = tPick.value;
    if (!id) return;
    state.mail.tenantId = id;
    runMailCheck(dPick.value ? { tenantId: id, domain: dPick.value } : { tenantId: id });
  };
  drawMailResults();
  if (!state.mail.result) input.focus();
}

// Fills the domain dropdown with the chosen tenant's domains.
async function loadDomainPick() {
  const pick = $('#mc-domain-pick');
  const id = state.mail.tenantId;
  if (!pick || !id) return;
  let info = { domains: [], reportAt: null, dkimKnown: false };
  try {
    info = await call('mail:tenantDomains', id);
  } catch (ex) {
    showError(ex);
  }
  if (!$('#mc-domain-pick') || state.mail.tenantId !== id) return; // changed meanwhile
  const n = info.domains.length;
  pick.innerHTML =
    `<option value="">${n === 1 ? 'Its domain' : `All ${n} domains`}</option>` +
    info.domains
      .map((d, i) => `<option value="${esc(d.name)}" ${d.name === state.mail.domain ? 'selected' : ''}>${esc(d.name)}${i === 0 && d.from === 'saved' ? ' (main)' : d.from === 'report' ? ' (from report)' : ''}</option>`)
      .join('');
  pick.disabled = n < 2;
  const hint = $('#mc-domain-hint');
  if (hint) {
    hint.textContent = !n
      ? 'This tenant has no domain saved. Add one with Edit on the Tenants page, or run a report to find its domains.'
      : info.reportAt
        ? `Domains saved with the tenant, plus any more found in its report from ${fmtAgo(info.reportAt)}, which also gives the exact DKIM values Microsoft 365 expects.`
        : 'Domains saved with the tenant. Run a report to also find any others and the exact DKIM values Microsoft 365 expects.';
  }
}

const MC_STATUS = { OK: ['All good', 'ok'], WARN: ['Changes recommended', 'warn'], FIX: ['Must fix', 'bad'], ERROR: ["Couldn't check", 'warn'] };
const MC_LEVEL = { fix: ['Must fix', 'bad'], recommended: ['Recommended', 'warn'], note: ['Note', ''] };

// The record to add or change, laid out the way DNS hosts ask for it: type, name, value.
// Name and value each have their own Copy. Most DNS hosts add the domain to the name
// themselves, so the short name comes first; the full one is there for hosts that want it.
function changeBlock(c, domain) {
  const full = c.host === '@' ? domain : `${c.host}.${domain}`;
  const verb = c.action === 'ADD' ? `Add a new ${esc(c.type)} record:` : c.action === 'REPLACE' ? `Change the existing ${esc(c.type)} record to:` : `Edit the ${esc(c.type)} record, starting from:`;
  const copy = (v, what) => `<button class="btn small" data-copy-text="${esc(v)}" data-copy-what="${esc(what)}">Copy</button>`;
  const nameHint =
    c.host === '@'
      ? `The domain itself. Some DNS hosts want <code>@</code>, others want the name left blank.`
      : `Most DNS hosts add the domain on the end themselves, so enter just this; the full name there would become <code>${esc(full)}.${esc(domain)}</code>. Only if the host asks for the full name: <code>${esc(full)}</code> ${copy(full, 'Full name')}`;
  return `<div class="mc-where">${verb}</div>
      <dl class="mc-rec">
        <dt>Type</dt><dd><code>${esc(c.type)}</code></dd>
        <dt>Name</dt><dd><div class="mc-fix-value"><code class="wrap">${esc(c.host)}</code>${copy(c.host, 'Name')}</div><span class="muted small">${nameHint}</span></dd>
        <dt>${c.type === 'CNAME' ? 'Value (points to)' : 'Value'}</dt><dd><div class="mc-fix-value"><code class="wrap">${esc(c.value)}</code>${copy(c.value, 'Value')}</div></dd>
        <dt>TTL</dt><dd><span class="muted">Leave as it is, or 1 hour (3600)</span></dd>
      </dl>`;
}

// The tenant a domain belongs to, for "Open DKIM settings" in the right session.
function tenantForDomain(domain, r) {
  if (r && r.source && r.source.tenantId) return state.tenants.find((t) => t.id === r.source.tenantId) || null;
  const d = String(domain || '').toLowerCase();
  return state.tenants.find((t) => [t.domain, ...(t.otherDomains || [])].some((x) => String(x || '').toLowerCase() === d)) || null;
}

const MC_PAGES = { dkim: ['Open DKIM settings', 'https://security.microsoft.com/authentication?viewid=DKIM'], domains: ['Open Domains', 'https://admin.microsoft.com/#/Domains'] };

function stepsBlock(a, domain, r) {
  if (!a.steps || !a.steps.length) return '';
  const page = MC_PAGES[a.portal];
  const t = page ? tenantForDomain(domain, r) : null;
  const open = page
    ? t
      ? `<button class="btn small primary" data-mc-open="${esc(a.portal)}" data-tenant="${esc(t.id)}">${esc(page[0])} for ${esc(t.name)}</button>`
      : `<span class="muted small">${esc(page[1])}</span> <button class="btn small" data-copy-text="${esc(page[1])}" data-copy-what="Link">Copy link</button>`
    : '';
  return `<ol class="mc-steps">${a.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>${open ? `<div class="mc-open">${open}</div>` : ''}`;
}

// The DKIM rows for Current records: one per record looked for, with whose it is.
function dkimRows(m) {
  const rows = (m.dkim && m.dkim.rows) || [];
  if (!rows.length) return [['DKIM', `<span class="muted">Not checked: ${esc((m.dkim && m.dkim.note) || '')}</span>`]];
  return rows.map((r) => {
    const list = /\s/.test(r.name);
    const who = r.provider ? ` <span class="muted">(${esc(r.provider)})</span>` : '';
    const label = list ? 'DKIM' : `DKIM ${esc(r.name.replace(/\._domainkey$/, ''))}`;
    if (r.state === 'missing') return [label, `<span class="bad-text">Missing</span>${list ? ` <span class="muted">(looked for ${esc(r.name)})</span>` : ''}${who}`];
    if (r.state === 'wrong') return [label, `<span class="bad-text">Wrong:</span> <code>${esc(r.value)}</code>${who}`];
    return [label, `<code class="wrap">${esc(r.value)}</code>${who}`];
  });
}

function mailSummary(m) {
  const n = (lv) => m.actions.filter((a) => a.level === lv).length;
  const fix = n('fix');
  const rec = n('recommended');
  if (!fix && !rec && m.dkim && m.dkim.checked === false) return `Nothing to change: SPF and DMARC are in place. DKIM wasn't checked: ${esc(m.dkim.note || '')}`;
  if (!fix && !rec) return 'Nothing to change: SPF, DKIM and DMARC are all in place.';
  const parts = [];
  if (fix) parts.push(`${fix} ${fix === 1 ? 'thing' : 'things'} must be fixed`);
  if (rec) parts.push(`${rec} ${rec === 1 ? 'change is' : 'changes are'} recommended`);
  return `${parts.join(' and ')}. Do them in this order:`;
}

function mailCard(m, r) {
  const [label, kind] = MC_STATUS[m.status] || [m.status, ''];
  const head = `<div class="mc-head"><b>${esc(m.domain)}</b><span class="pill ${kind}">${label}</span></div>`;
  if (m.status === 'ERROR') return `<div class="mc">${head}<p class="error">${esc(m.error)}</p></div>`;
  const spf = m.spf || {};
  const dm = m.dmarc || {};
  const dk = m.dkim || {};
  const missing = '<span class="bad-text">Missing</span>';
  const dkimLines = dkimRows(m);
  const rows = [
    ['MX', m.mx.hosts.length ? `${esc(m.mx.hosts.join(', '))}${m.mx.provider || m.mx.microsoft ? ` <span class="muted">(${esc(m.mx.provider || 'Microsoft 365')})</span>` : ''}` : '<span class="muted">None</span>'],
    ['SPF', spf.record ? `<code class="wrap">${esc(spf.record)}</code><span class="muted small block">${spf.lookups > 10 ? `${spf.lookups} DNS lookups, over the limit of 10` : `${spf.lookups} of the 10 DNS lookups allowed`}${spf.breakdown && spf.breakdown.length ? `: ${esc(spf.breakdown.map((b) => `${b.term} ${b.lookups}`).join(', '))}` : ''}</span>` : missing],
    ['DMARC', dm.record ? `<code class="wrap">${esc(dm.record)}</code>` : missing],
    ...dkimLines,
  ];
  if (dk.enabled != null) rows.push(['DKIM signing', dk.enabled ? 'On in Microsoft 365' : '<span class="bad-text">Off in Microsoft 365</span>']);
  const actions = (m.actions || []).map((a, i) => {
    const [lv, lk] = MC_LEVEL[a.level];
    return `<li class="mc-act ${a.level}">
        <div class="mc-act-head"><span class="mc-num">${i + 1}</span><span class="pill ${lk}">${lv}</span></div>
        <div class="mc-act-body">
          <p class="mc-problem">${esc(a.problem)}</p>
          ${a.change ? `<div class="mc-change">${changeBlock(a.change, m.domain)}</div>` : ''}
          ${a.how ? `<p class="mc-how">${esc(a.how)}</p>` : ''}
          ${stepsBlock(a, m.domain, r)}
        </div></li>`;
  });
  return `<div class="mc">${head}
      <p class="mc-summary-line">${mailSummary(m)}</p>
      ${actions.length ? `<ol class="mc-actions">${actions.join('')}</ol>` : ''}
      <details class="mc-current"${m.status === 'OK' ? ' open' : ''}><summary>Current records</summary><dl class="mc-facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></details>
    </div>`;
}

function drawMailResults() {
  const box = $('#mc-results');
  if (!box) return;
  $$('#mc-type button, #mc-tenant button').forEach((b) => (b.disabled = state.mail.busy));
  if (state.mail.busy) {
    box.innerHTML = '<p class="muted"><span class="spinner"></span> Checking DNS…</p>';
    return;
  }
  const r = state.mail.result;
  if (!r) {
    box.innerHTML = '';
    return;
  }
  const n = r.results.length;
  const counts = ['FIX', 'WARN', 'OK', 'ERROR'].map((k) => [k, r.results.filter((x) => x.status === k).length]).filter(([, c]) => c);
  const src = r.source.from === 'tenant' ? ` for ${esc(r.source.name)}` : '';
  box.innerHTML = `
      <div class="mc-summary"><span>Checked ${plural(n, 'domain')} at ${esc(fmtTime(r.checkedAt))}${src}: ${counts.map(([k, c]) => `${c} ${{ FIX: c === 1 ? 'has something to fix' : 'have something to fix', WARN: c === 1 ? 'has recommended changes' : 'have recommended changes', OK: 'all good', ERROR: "couldn't be checked" }[k]}`).join(', ')}.</span>
        ${r.fixesText ? '<span class="mc-export"><button class="btn" data-copy-all>Copy all changes</button><button class="btn" data-mail-pdf title="Save the changes as a PDF to send to whoever manages the DNS">Save as PDF…</button></span>' : ''}</div>
      ${r.results.map((m) => mailCard(m, r)).join('')}`;
  $$('[data-copy-text]', box).forEach(
    (b) =>
      (b.onclick = () =>
        call('clip:text', b.dataset.copyText)
          .then(() => toast(b.dataset.copyWhat ? `${b.dataset.copyWhat} copied.` : 'Copied.'))
          .catch(showError))
  );
  $$('[data-mc-open]', box).forEach(
    (b) =>
      (b.onclick = () => openTenantAt(b.dataset.tenant, b.dataset.mcOpen))
  );
  const pdf = $('[data-mail-pdf]', box);
  if (pdf)
    pdf.onclick = async () => {
      pdf.disabled = true;
      try {
        if (await call('mail:pdf', { results: r.results, source: r.source, checkedAt: r.checkedAt })) toast('PDF saved.');
      } catch (ex) {
        showError(ex);
      } finally {
        pdf.disabled = false;
      }
    };
  const all = $('[data-copy-all]', box);
  if (all)
    all.onclick = () =>
      call('clip:text', r.fixesText)
        .then(() => toast('All changes copied, ready to paste into an email or ticket.'))
        .catch(showError);
}
