'use strict';
// TenantHop window: The PowerShell window: picking a job, filling it in, and running it for one tenant or several.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ------------------------------------------------------------ PowerShell menu

// The last job, services and Graph permissions you used are remembered on this computer.
function psPrefs(next) {
  try {
    if (next) localStorage.setItem('tenanthop.ps', JSON.stringify(next));
    return JSON.parse(localStorage.getItem('tenanthop.ps') || '{}') || {};
  } catch {
    return next || {};
  }
}

// Jobs by the situation they're for, as requests usually arrive. A job can be in several.
const PS_SITUATIONS = [
  ['Someone is starting', ['user-starter', 'user-pwreset', 'mbx-perms', 'cal-grant']],
  ['Someone is leaving', ['user-leaver', 'mbx-hold', 'mbx-perms', 'mbx-noautomap', 'cal-remove', 'dl-members']],
  ['An account was hacked', ['user-hacked', 'mbx-rules', 'user-pwreset', 'mail-trace']],
  ["Email didn't arrive or went wrong", ['mail-trace', 'mbx-rules', 'org-settings', 'org-directsend', 'mbx-smtpauth']],
  ['Calendars and meeting rooms', ['cal-show', 'cal-grant', 'cal-remove', 'org-calsharing', 'room-subject', 'room-external']],
  ['Mailbox access and storage', ['mbx-perms', 'mbx-noautomap', 'mbx-sentitems', 'mbx-archive', 'mbx-hold']],
  ['Tighten security', ['org-secdefaults', 'org-calegacy', 'org-smtpauth', 'org-appconsent', 'org-guestinvites', 'org-audit', 'org-mbxaudit', 'org-spsharing']],
  ['Tidy up accounts', ['user-stale', 'user-staleguests', 'user-pwexpiry-list', 'user-pwexpiry']],
  ['Organisation settings', ['org-settings', 'org-customise', 'org-focused', 'org-directsend']],
];

// Signing in with an account from another organisation (an MSP's own): Exchange needs
// to be told which customer. Ticked when the account's domain isn't one of the tenant's.
function looksLikePartner(t, a) {
  const dom = String((a && a.email) || '').split('@')[1] || '';
  const mine = domainsOf(t).map((d) => d.toLowerCase());
  return !!dom && mine.length > 0 && !mine.includes(dom.toLowerCase()) && !/\.onmicrosoft\.com$/i.test(dom);
}

let psMenuCache = null;
// preset: { task, values, others? } opens on that job with those values filled in, and other
// tenants ticked to run it for too (from the Overview's fix buttons).
async function powerShellMenu(id, preset = null) {
  const t = tenantById(id);
  if (!t) return;
  const accounts = accountsOf(t).filter((a) => a.email);
  if (!accounts.length) return toast(`Add an admin account to ${t.name} first, with Edit.`, { kind: 'error' });
  let m;
  try {
    m = psMenuCache || (psMenuCache = await call('ps:menu'));
  } catch (ex) {
    return showError(ex);
  }
  const prefs = psPrefs();
  const open = tabForTenant(t.id);
  const startAcc = (open && accounts.find((a) => a.id === open.accountId)) || accounts[0];
  const groups = [...new Set(m.tasks.map((x) => x.group))];
  const first =
    preset && m.tasks.some((x) => x.id === preset.task)
      ? preset.task
      : prefs.task && (prefs.task === 'manual' || m.tasks.some((x) => x.id === prefs.task))
        ? prefs.task
        : m.tasks[0].id;

  // Other tenants a job runs for too (jobs that need no names typed in).
  const others = new Set(((preset && preset.others) || []).filter((x) => x !== t.id && tenantById(x)));
  // The ones ticked already (from the Overview) first, then by name.
  const otherChoices = state.tenants
    .filter((x) => x.id !== t.id && accountsOf(x).some((a) => a.email))
    .sort((a, b) => (others.has(b.id) ? 1 : 0) - (others.has(a.id) ? 1 : 0) || a.name.localeCompare(b.name));
  const manyHtml = () => {
    const tags = [...new Set(otherChoices.flatMap((x) => x.tags))].sort((a, b) => a.localeCompare(b));
    return `<details class="ps-many" ${others.size ? 'open' : ''}><summary>Also run it for other tenants <span class="muted" data-many-count>${others.size ? `(${others.size} ticked)` : ''}</span></summary>
        <p class="hint">One PowerShell window works through them in turn: for each tenant it signs in with the main admin account, runs the job (asking before any change) and signs out. You can skip any tenant.</p>
        ${tags.length ? `<div class="row chips">${tags.map((g) => `<button type="button" class="chip" data-many-tag="${esc(g)}">${esc(g)}</button>`).join('')}<button type="button" class="chip" data-many-none>None</button></div>` : ''}
        <div class="picklist ps-picks">${otherChoices.map((x) => `<label class="check"><input type="checkbox" name="other" value="${esc(x.id)}" ${others.has(x.id) ? 'checked' : ''} /><span class="nm">${markEl(x.name)}${esc(x.name)}</span></label>`).join('')}</div></details>`;
  };

  const formHtml = (taskId) => {
    if (taskId === 'manual') {
      const chosen = prefs.services && prefs.services.length ? prefs.services : ['exchange'];
      return `<h3>Type commands yourself</h3>
          <p class="muted">Opens PowerShell connected to the services you tick, then leaves it to you.</p>
          <div class="ps-svcs">${m.services
          .map((x) => `<label class="check"><input type="checkbox" name="svc" value="${esc(x.key)}" ${chosen.includes(x.key) ? 'checked' : ''} /><span>${esc(x.name)}</span></label>`)
          .join('')}</div>
          <label>Microsoft Graph permissions <span class="muted small">(separate with commas)</span>
            <input name="scopes" value="${esc((prefs.scopes && prefs.scopes.length ? prefs.scopes : m.defaultScopes).join(', '))}" spellcheck="false" /></label>
          <p class="hint">Read permissions are enough to look. To change things, add the matching write permission, e.g. User.ReadWrite.All. Microsoft asks you to approve new permissions the first time.</p>`;
    }
    const task = m.tasks.find((x) => x.id === taskId);
    const opt = (i) => (i.optional ? ' <span class="muted small">(optional)</span>' : '');
    const helpOf = (i) => (i.help ? `<span class="muted small">${esc(i.help)}</span>` : '');
    const prefill = (i) => (i.prefill === 'domain' ? t.domain || '' : '');
    const field = (i) => {
      if (i.kind === 'choice') return `<label>${esc(i.label)}<select name="${esc(i.name)}">${i.options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></label>`;
      if (i.kind === 'check') return `<label class="check"><input type="checkbox" name="${esc(i.name)}" ${i.default ? 'checked' : ''} /><span>${esc(i.label)}</span></label>`;
      if (i.kind === 'textarea') return `<label>${esc(i.label)}${opt(i)}<textarea name="${esc(i.name)}" rows="3" maxlength="2000" placeholder="${esc(i.placeholder || '')}"></textarea>${helpOf(i)}</label>`;
      return `<label>${esc(i.label)}${opt(i)}<input name="${esc(i.name)}" value="${esc(prefill(i))}" placeholder="${esc(i.placeholder || '')}" spellcheck="false" autocomplete="off" />${helpOf(i)}</label>`;
    };
    const checks = task.inputs.filter((i) => i.kind === 'check');
    return `<h3>${esc(task.title)}</h3>
        <p>${esc(task.help)}</p>
        ${task.inputs.filter((i) => i.kind !== 'check').map(field).join('')}
        ${checks.length ? `<div class="ps-checks">${checks.map(field).join('')}</div>` : ''}
        <p class="ps-note">${
        task.steps
          ? `${icon('alert')}Each change is shown and asked about on its own in PowerShell, so you can skip any.`
          : task.change
            ? `${icon('alert')}Changes a setting. PowerShell shows the commands and asks before running them.`
            : 'Only looks: nothing is changed.'
      } Connects to ${esc(task.connects)}.</p>
        ${task.many && otherChoices.length ? manyHtml() : ''}`;
  };

  await modal(
    `<form autocomplete="off" novalidate><h2>PowerShell for ${esc(t.name)}</h2>
        <div class="ps-wrap">
          <div class="ps-side">
            <div class="ps-find"><input type="search" data-ps-search placeholder="Find a job" aria-label="Find a job" /></div>
            <div class="seg small ps-by"><button type="button" data-ps-by="situation">By situation</button><button type="button" data-ps-by="type">By type</button></div>
            <nav class="ps-list" aria-label="Jobs" data-ps-nav></nav>
          </div>
          <div class="ps-form" data-form></div>
        </div>
        <div class="ps-common">
          ${
          accounts.length > 1
            ? `<label>Sign in as<select name="account">${accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === startAcc.id ? 'selected' : ''}>${esc(accountName(a))}${a.label && a.email ? ` (${esc(a.email)})` : ''}</option>`).join('')}</select></label>`
            : `<p class="muted">Signs in as ${esc(accounts[0].email)}</p>`
        }
          <label class="check" data-partner-row><input type="checkbox" name="partner" /><span>This is a partner (MSP) account from another organisation</span></label>
          <label class="check" data-copy-row><input type="checkbox" name="copypw" checked /><span>Copy the password, to paste when Microsoft asks (cleared after 30 seconds)</span></label>
        </div>
        ${m.available ? '' : `<p class="error">${esc(friendly(new Error('PS_NOT_FOUND')))} Copy script still works.</p>`}
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Close</button>
          <button type="button" class="btn" data-copy title="Copy the script, to paste into a PowerShell window yourself">Copy script</button>
          <button class="btn primary" ${m.available ? '' : 'disabled'}>Open PowerShell</button></div></form>`,
    (root, close) => {
      const form = $('form', root);
      const err = $('[data-err]', root);
      let current = first;
      // The job list: recently used first, then by situation or by type, filtered by the search.
      let by = prefs.by === 'type' ? 'type' : 'situation';
      const known = new Map(m.tasks.map((x) => [x.id, x]));
      const item = (x) => `<button type="button" class="ps-item${x.id === current ? ' on' : ''}" data-task="${esc(x.id)}">${esc(x.title)}</button>`;
      const drawNav = () => {
        const q = $('[data-ps-search]', root).value.trim().toLowerCase();
        const words = q.split(/\s+/).filter(Boolean);
        const hit = (x, extra = '') => !words.length || words.every((w) => `${x.title} ${x.help} ${x.group} ${extra}`.toLowerCase().includes(w));
        $$('[data-ps-by]', root).forEach((b) => b.classList.toggle('on', b.dataset.psBy === by));
        let html = '';
        if (!words.length || 'type commands yourself manual'.includes(q)) html += `<button type="button" class="ps-item${current === 'manual' ? ' on' : ''}" data-task="manual">${icon('terminal')}Type commands yourself</button>`;
        const recent = (psPrefs().recent || []).map((rid) => known.get(rid)).filter(Boolean).slice(0, 4);
        if (!words.length && recent.length) html += `<div class="ps-group">Recently used</div>${recent.map(item).join('')}`;
        const sections =
          by === 'situation'
            ? [...PS_SITUATIONS.map(([g, ids]) => [g, ids.map((i) => known.get(i)).filter(Boolean)]), ['Everything else', m.tasks.filter((x) => !PS_SITUATIONS.some(([, ids]) => ids.includes(x.id)))]]
            : groups.map((g) => [g, m.tasks.filter((x) => x.group === g)]);
        let shown = 0;
        const seen = new Set();
        for (const [g, list] of sections) {
          // While searching, each job shows once.
          const found = list.filter((x) => hit(x, g) && !(words.length && seen.has(x.id)));
          if (!found.length) continue;
          found.forEach((x) => seen.add(x.id));
          shown += found.length;
          html += `<div class="ps-group">${esc(g)}</div>${found.map(item).join('')}`;
        }
        if (words.length && !shown) html += '<p class="muted small ps-none">No job matches. Try other words, or type commands yourself.</p>';
        const nav = $('[data-ps-nav]', root);
        nav.innerHTML = html;
        paint(nav);
        $$('.ps-item', nav).forEach((b) => (b.onclick = () => pick(b.dataset.task)));
      };
      $('[data-ps-search]', root).oninput = drawNav;
      $('[data-ps-search]', root).onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const firstHit = $('[data-ps-nav] .ps-item', root);
          if (firstHit) pick(firstHit.dataset.task);
        }
      };
      $$('[data-ps-by]', root).forEach(
        (b) =>
          (b.onclick = () => {
            by = b.dataset.psBy;
            psPrefs({ ...psPrefs(), by });
            drawNav();
          })
      );
      const acc = () => accounts.find((a) => a.id === (form.elements.account ? form.elements.account.value : accounts[0].id)) || accounts[0];
      const syncAccount = () => {
        const a = acc();
        form.elements.partner.checked = looksLikePartner(t, a);
        $('[data-copy-row]', root).hidden = !a.hasPassword || a.method === 'passkey';
      };
      const pick = (taskId) => {
        current = taskId;
        $$('.ps-item', root).forEach((b) => b.classList.toggle('on', b.dataset.task === taskId));
        const onItem = $('.ps-item.on', root);
        if (onItem) onItem.scrollIntoView({ block: 'nearest' });
        $('[data-form]', root).innerHTML = formHtml(taskId);
        paint($('[data-form]', root));
        const countMany = () => {
          const c = $('[data-many-count]', root);
          if (c) c.textContent = others.size ? `(${others.size} ticked)` : '';
          const many = others.size > 0 && (m.tasks.find((x) => x.id === current) || {}).many;
          $('[data-copy-row]', root).classList.toggle('dim', !!many);
          $('form button.primary', root).textContent = many ? `Open PowerShell for ${others.size + 1} tenants` : 'Open PowerShell';
        };
        $$('[name=other]', root).forEach((b) => (b.onchange = () => (b.checked ? others.add(b.value) : others.delete(b.value), countMany())));
        $$('[data-many-tag]', root).forEach(
          (c) =>
            (c.onclick = () => {
              const tag = c.dataset.manyTag.toLowerCase();
              for (const b of $$('[name=other]', root)) if (tenantById(b.value).tags.some((x) => x.toLowerCase() === tag)) (b.checked = true), others.add(b.value);
              countMany();
            })
        );
        const none = $('[data-many-none]', root);
        if (none) none.onclick = () => ($$('[name=other]', root).forEach((b) => (b.checked = false)), others.clear(), countMany());
        countMany();
        if (preset && preset.task === taskId && preset.values) {
          for (const [k, v] of Object.entries(preset.values)) {
            const el = $(`[data-form] [name="${CSS.escape(k)}"]`, root);
            if (!el) continue;
            if (el.type === 'checkbox') el.checked = v === 'yes' || v === true;
            else el.value = String(v);
          }
        }
        err.textContent = '';
        const firstInput = $('[data-form] input:not([type=checkbox]), [data-form] select', root);
        if (firstInput) firstInput.focus();
      };
      const gather = () => {
        const out = { tenantId: t.id, accountId: acc().id, partner: form.elements.partner.checked, copyPassword: !$('[data-copy-row]', root).hidden && form.elements.copypw.checked };
        if (current === 'manual') {
          out.services = $$('[name=svc]:checked', root).map((b) => b.value);
          out.graphScopes = String(form.elements.scopes.value || '').split(/[\s,;]+/).filter(Boolean);
        } else {
          out.taskId = current;
          out.values = {};
          for (const el of $$('[data-form] input, [data-form] select, [data-form] textarea', root)) if (el.name !== 'other') out.values[el.name] = el.type === 'checkbox' ? (el.checked ? 'yes' : 'no') : el.value;
          const task = m.tasks.find((x) => x.id === current);
          if (task && task.many && others.size) {
            out.others = [...others].map((oid) => {
              const ot = tenantById(oid);
              const oa = accountsOf(ot).find((a) => a.email);
              return { tenantId: oid, accountId: oa.id, partner: looksLikePartner(ot, oa) };
            });
            out.copyPassword = false;
          }
        }
        return out;
      };
      const remember = (o) => {
        const p = psPrefs();
        const recent = current === 'manual' ? p.recent || [] : [current, ...(p.recent || []).filter((x) => x !== current)].slice(0, 6);
        psPrefs({ ...p, task: current, recent, ...(o.services ? { services: o.services, scopes: o.graphScopes } : {}) });
      };
      drawNav();
      if (form.elements.account) form.elements.account.onchange = syncAccount;
      $('[data-copy]', root).onclick = async () => {
        try {
          const o = gather();
          await call('ps:copyScript', o);
          remember(o);
          err.textContent = '';
          toast('Script copied. Paste it into PowerShell (it contains no password).');
        } catch (ex) {
          err.textContent = friendly(ex);
        }
      };
      form.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const o = gather();
          err.textContent = '';
          const go = $('form button.primary', root);
          const label = go.textContent;
          go.disabled = true;
          go.textContent = 'Signing in…';
          let r;
          try {
            r = await call('ps:open', o);
          } finally {
            go.disabled = false;
            go.textContent = label;
          }
          remember(o);
          close(true);
          const n = o.others ? o.others.length + 1 : 1;
          toast(
            r.signedIn
              ? `PowerShell is opening, signed in by TenantHop${n > 1 ? ` (${r.signedIn} of ${n} tenants; it asks before each one)` : ` as ${acc().email}`}. No sign-in needed in PowerShell for Exchange or Graph.`
              : o.others
                ? `PowerShell is opening for ${n} tenants. It asks before each one, and shows which account to sign in with.`
                : `PowerShell is opening. Sign in as ${acc().email} when Microsoft asks.${r.copied ? ' The password is copied for 30 seconds.' : ''}`,
            { ms: 10000 }
          );
        } catch (ex) {
          err.textContent = friendly(ex);
        }
      };
      syncAccount();
      pick(first);
    },
    { cls: 'ps' }
  );
}

// Tenants that could be looked up (they have a domain or admin email) but have no tenant ID.
function missingTenantIds() {
  return state.tenants.filter((t) => !t.tenantId && (t.domain || t.email));
}

// Looks up the tenant ID of several tenants (4 at a time) and saves what's found. A tenant
// without a domain also gets the domain it was found by (from its admin email).
async function lookupMany(ids) {
  const all = ids.map(tenantById).filter((t) => t && (t.domain || t.email));
  if (!all.length) return toast('Add a domain or admin email to a tenant to look it up.');
  const found = [];
  const missing = [];
  const failed = [];
  // Tenants whose only clue is a shared admin email domain are left out, with the reason.
  const list = all.filter((t) => {
    const k = lookupKey(t);
    if (!k.q) failed.push({ t, why: k.why });
    return !!k.q;
  });
  let done = 0;
  let stop = false;
  const result = modal(
    `<h2>Looking up tenant IDs</h2>
       <p data-prog>0 of ${list.length}</p>
       <div class="modal-actions"><button class="btn" data-cancel>Stop</button></div>`,
    () => {}
  );
  // Closing the box (Stop or Esc) stops after the lookups already running.
  result.then(() => (stop = true));
  const queue = [...list];
  const worker = async () => {
    while (queue.length && !stop) {
      const t = queue.shift();
      try {
        const r = await call('tenants:lookup', lookupKey(t).q);
        if (r.found) {
          await call('tenants:update', { id: t.id, data: { tenantId: r.tenantId, ...(t.domain ? {} : { domain: r.domain }) } });
          found.push(t);
        } else missing.push({ t, domain: r.domain });
      } catch (ex) {
        failed.push({ t, why: friendly(ex) });
      }
      done++;
      const prog = $('#modal-root [data-prog]');
      if (prog) prog.textContent = `${done} of ${list.length}: ${found.length} found`;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const stopped = stop;
  // Close the progress box if it's still open, then show what happened.
  for (const close of [...modalClosers]) close(null);
  await loadTenants();
  renderAll();
  if (!missing.length && !failed.length) {
    return toast(`Saved ${found.length} tenant ID${found.length === 1 ? '' : 's'}${stopped && done < list.length ? `. Stopped with ${list.length - done} left` : ''}.`, { ms: 9000 });
  }
  await modal(
    `<h2>Tenant ID lookup</h2>
       <p>Saved ${found.length} tenant ID${found.length === 1 ? '' : 's'}.${stopped && done < list.length ? ` Stopped with ${list.length - done} not looked up.` : ''}</p>
       ${missing.length ? `<p><b>No Microsoft 365 tenant uses these domains</b>. Check the domain in Edit:</p><ul class="confirm-list">${missing.map((m) => `<li>${esc(m.t.name)}: ${esc(m.domain)}</li>`).join('')}</ul>` : ''}
       ${failed.length ? `<p><b>Couldn't look up</b>:</p><ul class="confirm-list">${failed.map((f) => `<li>${esc(f.t.name)}: ${esc(f.why)}</li>`).join('')}</ul>` : ''}
       <div class="modal-actions"><button class="btn primary" data-cancel>OK</button></div>`,
    () => {}
  );
}

async function lookupAndSave(t) {
  try {
    const k = lookupKey(t);
    if (!k.q) return toast(`Can't look up ${t.name}: ${k.why}`, { kind: 'error', ms: 12000 });
    const r = await call('tenants:lookup', k.q);
    if (!r.found) return toast(`No Microsoft 365 tenant uses ${r.domain}.`);
    await call('tenants:update', { id: t.id, data: { tenantId: r.tenantId } });
    await loadTenants();
    renderAll();
    toast('Tenant ID saved.');
  } catch (ex) {
    showError(ex);
  }
}
