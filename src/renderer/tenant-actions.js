'use strict';
// TenantHop window: Signing in, opening admin centres, adding, editing and deleting tenants, and copying logins.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ------------------------------------------------------------ tenant actions

// Which account to use. One account, or a tab of the tenant already open: no question.
// Otherwise (several accounts) you choose. Resolves to an account id, '' for "no preference",
// or null when you cancel.
async function chooseAccount(t, { verb = 'Sign in to' } = {}) {
  const list = accountsOf(t);
  if (list.length < 2) return '';
  const open = tabForTenant(t.id);
  if (open) return open.accountId || '';
  return modal(
    `<h2>${esc(verb)} ${esc(t.name)} as</h2>
       <div class="acct-pick">${list
       .map(
         (a, i) => `<button class="pick" data-pick="${esc(a.id)}"><span class="n">${i + 1}</span>
             <span class="who"><b>${esc(accountName(a))}</b>${a.label && a.email ? `<span>${esc(a.email)}</span>` : ''}</span>
             <span class="muted small">${a.method === 'passkey' ? 'Passkey' : a.hasPassword ? 'Password' : 'No password saved'}${i === 0 ? ', main' : ''}</span></button>`
       )
       .join('')}</div>
       <p class="hint">Each account has its own private tab. Press 1 to ${list.length > 9 ? 9 : list.length}.</p>
       <div class="modal-actions"><button class="btn" data-cancel>Cancel</button></div>`,
    (root, close) => {
      $$('[data-pick]', root).forEach((b) => (b.onclick = () => close(b.dataset.pick)));
      root.addEventListener('keydown', (e) => {
        const n = Number(e.key);
        if (n >= 1 && n <= list.length) {
          e.preventDefault();
          close(list[n - 1].id);
        }
      });
      setTimeout(() => $('[data-pick]', root).focus(), 0);
    },
    { cls: 'narrowish' }
  );
}

async function openTenant(id, accountId) {
  const t = tenantById(id);
  if (!t) return;
  if (accountId === undefined) accountId = await chooseAccount(t);
  if (accountId === null) return;
  try {
    await call('tabs:open', { tenantId: id, accountId });
    await loadTenants(); // updates "Last opened"
  } catch (ex) {
    showError(ex);
  }
}

async function openTenantAt(id, key) {
  const t = tenantById(id);
  if (!t) return;
  const accountId = await chooseAccount(t);
  if (accountId === null) return;
  try {
    await call('tabs:openAt', { tenantId: id, key, accountId });
    await loadTenants();
  } catch (ex) {
    showError(ex);
  }
}

// A person found in the reports: their user page in Entra, or Exchange for mailboxes and contacts.
async function openUser(hit) {
  const t = tenantById(hit.tenantId);
  if (!t) return toast('That tenant is no longer saved.', { kind: 'error' });
  const accountId = await chooseAccount(t, { verb: 'Open' });
  if (accountId === null) return;
  try {
    const r = await call('tabs:openUser', { tenantId: t.id, accountId, kind: hit.kind, id: hit.id, address: hit.address });
    await loadTenants();
    toast(r.copied ? `Opening ${r.where} for ${t.name}. ${hit.address} is copied: paste it into the search box.` : `Opening ${hit.name} in Entra for ${t.name}.`, { ms: 9000 });
  } catch (ex) {
    showError(ex);
  }
}

async function toggleFavourite(id) {
  const t = tenantById(id);
  if (!t) return;
  try {
    await call('tenants:update', { id, data: { favourite: !t.favourite } });
    await loadTenants();
    renderAll();
  } catch (ex) {
    showError(ex);
  }
}

async function copyField(id, field, accountId) {
  try {
    const r = await call('clip:copy', { id, field, accountId: accountId || undefined });
    toast(field === 'password' ? `Password copied. It will be cleared in ${r.clearsInSeconds} seconds.` : 'Email copied.');
  } catch (ex) {
    showError(ex);
  }
}

async function deleteTenants(ids) {
  const list = ids.map(tenantById).filter(Boolean);
  if (list.length < 2) return list.length ? deleteTenant(list[0].id) : undefined;
  const names = list.slice(0, 8).map((t) => `<li>${esc(t.name)}</li>`).join('');
  const ok = await confirmBox(
    `Delete ${list.length} tenants?`,
    `<ul class="confirm-list">${names}</ul>${list.length > 8 ? `<span class="muted">and ${list.length - 8} more</span><br />` : ''}Their saved logins go with them. They move to the recycle bin, where you can restore them for 30 days.`,
    `Delete ${list.length} tenants`,
    true
  );
  if (!ok) return;
  const done = [];
  try {
    for (const t of list) {
      await call('tenants:remove', t.id);
      done.push(t.id);
    }
  } catch (ex) {
    showError(ex);
  }
  state.picked.clear();
  await loadTenants();
  renderAll();
  if (!done.length) return;
  toast(`${done.length} tenant${done.length === 1 ? '' : 's'} moved to the recycle bin.`, {
    ms: 9000,
    action: {
      label: 'Undo',
      run: async () => {
        for (const id of done) await call('tenants:restore', id).catch(showError);
        await loadTenants();
        renderAll();
      },
    },
  });
}

async function deleteTenant(id) {
  const t = tenantById(id);
  if (!t) return;
  // No "are you sure": it goes to the recycle bin, with Undo straight away (and 30 days to restore).
  try {
    await call('tenants:remove', id);
    await loadTenants();
    renderAll();
    toast(`${t.name} moved to the recycle bin.`, {
      ms: 12000,
      action: {
        label: 'Undo',
        run: async () => {
          await call('tenants:restore', id).catch(showError);
          await loadTenants();
          state.selectedId = id;
          renderAll();
        },
      },
    });
  } catch (ex) {
    showError(ex);
  }
}

function odRow(value) {
  return `<div class="inline-row od-row"><input name="od" maxlength="255" value="${esc(value)}" placeholder="contoso.co.uk" aria-label="Other domain" />
      <button type="button" class="btn" data-od-remove title="Remove this domain">Remove</button></div>`;
}

// One account in the editor. New accounts get a "new-" id; the vault gives them a real one.
let newAccountCount = 0;
function accountEditHtml(a, i) {
  const passkey = a.method === 'passkey';
  return `<fieldset class="acct-edit" data-acc-id="${esc(a.id || `new-${++newAccountCount}`)}">
        <div class="acct-head"><span class="acct-n">${i === 0 ? 'Main account' : `Account ${i + 1}`}</span>
          <span class="grow"></span>
          <button type="button" class="link-btn" data-acc-main ${i === 0 ? 'hidden' : ''} title="Make this the main account: reports sign in with it, and it's used unless you pick another">Make main</button>
          <button type="button" class="link-btn danger-text" data-acc-remove>Remove</button></div>
        <div class="grid2">
          <label>Name <span class="muted small">(optional)</span><input name="a_label" maxlength="60" value="${esc(a.label || '')}" placeholder="Global admin, Break-glass, Shared mailbox" /></label>
          <label>Sign in with
            <select name="a_method"><option value="password" ${passkey ? '' : 'selected'}>Password</option><option value="passkey" ${passkey ? 'selected' : ''}>Passkey or security key</option></select></label>
        </div>
        <div class="grid2">
          <label>Email<input name="a_email" type="email" maxlength="320" value="${esc(a.email || '')}" placeholder="admin@contoso.onmicrosoft.com" /></label>
          <label><span data-pw-label>${passkey ? 'Password <span class="muted small">(kept for copying, never typed)</span>' : 'Password'}</span>
            <div class="inline-row"><input name="a_password" type="password" value="${esc(a.password || '')}" />
            <button type="button" class="btn" data-reveal title="Show or hide the password">Show</button></div>
          </label>
        </div>
        <label class="check" data-allow-row ${passkey ? 'hidden' : ''}><input type="checkbox" name="a_allow" ${a.allowPasskeys ? 'checked' : ''} />
          <span>Also allow a passkey or security key when Microsoft asks for one</span></label>
      </fieldset>`;
}

async function editTenant(id) {
  let t = { name: '', domain: '', otherDomains: [], tenantId: '', email: '', password: '', tags: [], notes: '', startUrl: '', allowPasskeys: false, accounts: [] };
  if (id) {
    try {
      t = await call('tenants:get', id);
    } catch (ex) {
      return showError(ex);
    }
  }
  let tenantId = t.tenantId || '';
  const saved = await modal(
    `<form autocomplete="off" novalidate>
        <h2>${id ? 'Edit tenant' : 'Add tenant'}</h2>
        <label>Tenant name<input name="name" maxlength="120" value="${esc(t.name)}" placeholder="Contoso Ltd" /></label>
        <label>Main domain
          <div class="inline-row"><input name="domain" maxlength="255" value="${esc(t.domain)}" placeholder="contoso.com or contoso.onmicrosoft.com" />
          <button type="button" class="btn" data-lookup>Look up</button></div>
        </label>
        <p class="lookup" data-lookup-out>${tenantId ? `Tenant ID ${esc(tenantId)}` : ''}</p>
        <div class="other-domains">
          <span class="od-label">Other domains</span>
          <div class="od-list" data-od-list>${(t.otherDomains || []).map((d) => odRow(d)).join('')}</div>
          <button type="button" class="link-btn" data-add-domain>+ Add domain</button>
        </div>
        <div class="accts-edit">
          <div class="acct-list" data-acc-list>${(t.accounts && t.accounts.length ? t.accounts : [{ method: 'password' }]).map((a, i) => accountEditHtml(a, i)).join('')}</div>
          <button type="button" class="link-btn" data-add-acc>+ Add another account</button>
          <p class="hint">Each account has its own private tab, so two can be open side by side. Choose Passkey for accounts that sign in with Windows Hello, a phone or a security key: TenantHop types the email and Windows asks for the passkey.</p>
        </div>
        <label>Tags <span class="muted small">(separate with commas)</span><input name="tags" maxlength="300" value="${esc(t.tags.join(', '))}" placeholder="Retail, Priority" /></label>
        <label>Start page <span class="muted small">(blank opens the Microsoft 365 admin centre)</span>
          <input name="startUrl" maxlength="1000" value="${esc(t.startUrl)}" placeholder="https://admin.microsoft.com" /></label>
        <label>Notes<textarea name="notes" maxlength="20000" placeholder="Break-glass details, who to call, licence notes">${esc(t.notes)}</textarea></label>
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button>
        <button class="btn primary">${id ? 'Save changes' : 'Add tenant'}</button></div>
      </form>`,
    (root, close) => {
      const form = $('form', root);
      const f = form.elements;
      const out = $('[data-lookup-out]', root);
      // Accounts: add, remove, make main, show password, passkey or password.
      const accList = $('[data-acc-list]', root);
      const renumber = () => {
        $$('.acct-edit', accList).forEach((fs, i) => {
          $('.acct-n', fs).textContent = i === 0 ? 'Main account' : `Account ${i + 1}`;
          $('[data-acc-main]', fs).hidden = i === 0;
        });
        $('[data-add-acc]', root).hidden = $$('.acct-edit', accList).length >= 10;
      };
      const wireAccount = (fs) => {
        $('[data-reveal]', fs).onclick = (e) => {
          const pw = $('[name=a_password]', fs);
          const showing = pw.type === 'password';
          pw.type = showing ? 'text' : 'password';
          e.currentTarget.textContent = showing ? 'Hide' : 'Show';
        };
        $('[name=a_method]', fs).onchange = (e) => {
          const passkey = e.target.value === 'passkey';
          $('[data-allow-row]', fs).hidden = passkey;
          $('[data-pw-label]', fs).innerHTML = passkey ? 'Password <span class="muted small">(kept for copying, never typed)</span>' : 'Password';
        };
        $('[data-acc-remove]', fs).onclick = () => {
          fs.remove();
          if (!$$('.acct-edit', accList).length) addAccount(false);
          renumber();
        };
        $('[data-acc-main]', fs).onclick = () => {
          accList.prepend(fs);
          renumber();
        };
      };
      const addAccount = (focus = true) => {
        accList.insertAdjacentHTML('beforeend', accountEditHtml({ method: 'password' }, $$('.acct-edit', accList).length));
        const fs = $$('.acct-edit', accList).pop();
        wireAccount(fs);
        renumber();
        if (focus) $('[name=a_label]', fs).focus();
      };
      $$('.acct-edit', accList).forEach(wireAccount);
      renumber();
      $('[data-add-acc]', root).onclick = () => addAccount(true);
      const firstEmail = () => ($('[name=a_email]', accList) || { value: '' }).value;
      let lastLooked = t.domain;
      let pending = null; // a lookup still running when Save is pressed is waited for
      const lookup = (quiet) => (pending = doLookup(quiet).finally(() => (pending = null)));
      const doLookup = async (quiet) => {
        const q = f.domain.value.trim() || firstEmail().trim();
        if (!q) {
          if (!quiet) out.textContent = 'Enter a domain or admin email first.';
          return;
        }
        const shared = !f.domain.value.trim() && sharedEmailDomain(t, firstEmail().trim());
        if (shared) {
          if (!quiet) out.textContent = `Other tenants use @${shared} admin emails too, so it can't tell which tenant this is. Enter this tenant's own domain to look it up.`;
          return;
        }
        out.className = 'lookup';
        out.textContent = 'Looking up…';
        try {
          const r = await call('tenants:lookup', q);
          lastLooked = f.domain.value.trim();
          if (r.found) {
            tenantId = r.tenantId;
            if (!f.domain.value.trim()) f.domain.value = r.domain;
            out.className = 'lookup ok';
            out.textContent = `Found. Tenant ID ${r.tenantId}`;
          } else {
            tenantId = '';
            out.textContent = `No Microsoft 365 tenant uses ${r.domain}.`;
          }
        } catch (ex) {
          out.textContent = friendly(ex);
        }
      };
      $('[data-lookup]', root).onclick = () => lookup(false);
      // Other domains: + adds a row, Remove takes one away.
      const odList = $('[data-od-list]', root);
      const wireRows = () => $$('[data-od-remove]', odList).forEach((b) => (b.onclick = () => b.closest('.od-row').remove()));
      wireRows();
      $('[data-add-domain]', root).onclick = () => {
        odList.insertAdjacentHTML('beforeend', odRow(''));
        wireRows();
        const inputs = $$('input', odList);
        inputs[inputs.length - 1].focus();
      };
      f.domain.addEventListener('change', () => {
        if (f.domain.value.trim() !== lastLooked) {
          tenantId = '';
          if (f.domain.value.trim()) lookup(true);
          else out.textContent = '';
        }
      });
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (pending) await pending;
        const err = $('[data-err]', root);
        const startUrl = f.startUrl.value.trim();
        if (startUrl && !/^https:\/\/[^\s]+$/i.test(startUrl)) {
          err.textContent = 'The start page must be a web address beginning with https://';
          return;
        }
        const accounts = $$('.acct-edit', accList).map((fs) => ({
          id: fs.dataset.accId,
          label: $('[name=a_label]', fs).value,
          email: $('[name=a_email]', fs).value,
          password: $('[name=a_password]', fs).value,
          method: $('[name=a_method]', fs).value,
          allowPasskeys: $('[name=a_allow]', fs).checked,
        }));
        const named = accounts.filter((a) => a.email.trim() || a.password || a.label.trim());
        if (named.some((a) => !a.email.trim())) {
          err.textContent = 'Every account needs an email address.';
          return;
        }
        const data = {
          name: f.name.value,
          domain: f.domain.value,
          otherDomains: $$('[data-od-list] input', root).map((i) => i.value.trim()).filter(Boolean),
          tenantId,
          accounts: named,
          tags: f.tags.value,
          startUrl,
          notes: f.notes.value,
        };
        try {
          const r = id ? await call('tenants:update', { id, data }) : await call('tenants:add', data);
          close(r);
        } catch (ex) {
          err.textContent = friendly(ex);
        }
      };
    },
    { cls: 'wide' }
  );
  if (saved) {
    await loadTenants();
    state.selectedId = saved.id;
    if (!id && !state.activeTabId) state.page = 'tenants';
    renderAll();
    toast(id ? 'Changes saved.' : `${saved.name} added.`);
  }
}
