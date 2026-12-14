'use strict';
// TenantHop window: Tenant data and the Tenants page: the list, views, filters, the details panel and acting on several at once.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ------------------------------------------------------------ tenant data

async function loadTenants() {
  const { active, deleted } = await call('tenants:list');
  state.tenants = active;
  state.deleted = deleted;
  if (state.selectedId && !active.some((t) => t.id === state.selectedId)) state.selectedId = null;
}

// Main domain first, then the others.
function domainsOf(t) {
  return [t.domain, ...(t.otherDomains || [])].filter(Boolean);
}

function tenantById(id) {
  return state.tenants.find((t) => t.id === id) || null;
}

function allTags() {
  const set = new Map();
  for (const t of state.tenants) for (const tag of t.tags) set.set(tag.toLowerCase(), tag);
  return [...set.values()].sort((a, b) => a.localeCompare(b));
}

// A tenant's main tab (not its ↗ extra tabs), if it is open. With an account: that account's tab.
function tabForTenant(id, accountId) {
  const list = state.tabs.filter((t) => t.tenantId === id && !t.isChild && (!accountId || t.accountId === accountId));
  return list.sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0))[0] || null;
}

function openTabsOf(id) {
  return state.tabs.filter((t) => t.tenantId === id && !t.isChild);
}

function tabStatus(tab, tenant) {
  if (!tab) return { key: 'none', cls: 'st-none', text: 'Not open' };
  if (tab.covered) return { key: 'wait', cls: 'st-wait', text: 'Signing in' };
  if (tab.onSignInPage) {
    const a = accountOf(tenant, tab.accountId);
    return { key: 'wait', cls: 'st-wait', text: tab.passkey ? 'Waiting for passkey' : a && a.hasPassword ? 'Waiting for 2FA' : 'Waiting for sign-in' };
  }
  return { key: 'live', cls: 'st-live', text: 'Signed in' };
}

// { cls, text } for the Status column, palette and status bar. Several accounts open: the best one.
function tenantStatus(t) {
  const open = openTabsOf(t.id);
  if (!open.length) return tabStatus(null, t);
  const order = { live: 0, wait: 1, none: 2 };
  const best = open.map((x) => tabStatus(x, t)).sort((a, b) => order[a.key] - order[b.key])[0];
  return open.length > 1 ? { ...best, text: `${best.text} (${open.length} accounts)` } : best;
}

function filtered() {
  const words = state.query.toLowerCase().split(/\s+/).filter(Boolean);
  const list = state.tenants.filter((t) => {
    if (state.tag && !t.tags.some((x) => x.toLowerCase() === state.tag.toLowerCase())) return false;
    if (!words.length) return true;
    const hay = `${t.name} ${domainsOf(t).join(' ')} ${accountsOf(t).map((a) => `${a.email} ${a.label}`).join(' ')} ${t.email} ${t.tags.join(' ')} ${t.notes} ${t.tenantId || ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const { key, dir } = state.sort;
  const order = { live: 0, wait: 1, none: 2 };
  const val = (t) =>
    key === 'last' ? -(t.lastUsedAt || 0) : key === 'status' ? order[tenantStatus(t).key] : String(t[key] || '').toLowerCase();
  return list.sort((a, b) => {
    if (!!b.favourite !== !!a.favourite) return b.favourite ? 1 : -1; // favourites always on top
    const va = val(a);
    const vb = val(b);
    const c = typeof va === 'number' ? va - vb : va.localeCompare(vb);
    return c * dir || a.name.localeCompare(b.name);
  });
}

// ------------------------------------------------------------ tenants page

const COLUMNS = [
  { key: 'name', label: 'Tenant' },
  { key: 'domain', label: 'Domain' },
  { key: 'email', label: 'Admin account' },
  { key: 'tags', label: 'Tags', fixed: true },
  { key: 'health', label: 'Health', fixed: true },
  { key: 'last', label: 'Last opened' },
  { key: 'status', label: 'Status' },
];

function renderTenantsPage(el) {
  if (!$('.tenants', el)) {
    el.innerHTML = `
        <div class="tenants">
          <div class="tlist">
            <div id="start-box"></div>
            <div id="weekly"></div>
            <div class="tools">
              <div class="q">${icon('search')}<input type="search" id="tsearch" placeholder="Search name, domain, email, notes" autocomplete="off" spellcheck="false" /></div>
              <div class="row" id="tagchips"></div>
              <div class="right"><div class="viewsw" id="viewsw" role="group" aria-label="View"></div><select id="vsort" class="autow" aria-label="Sort by" hidden></select><button class="link-btn" id="lookup-all" hidden title="Finds the tenant ID of every tenant that has a domain or admin email but no tenant ID yet"></button><button class="link-btn" id="go-bin"></button><button class="btn primary" id="add-tenant">${icon('plus')}Add tenant</button><button class="icon-btn" id="detail-toggle" aria-pressed="false">${icon('panel')}</button></div>
            </div>
            <div class="table-wrap" id="twrap"></div>
          </div>
          <aside class="detail" id="detail"></aside>
        </div>`;
    // Hide or show the details panel on the right; remembered.
    const setDetail = (hidden) => {
      $('.tenants', el).classList.toggle('nodetail', hidden);
      const b = $('#detail-toggle', el);
      b.title = hidden ? 'Show the details panel' : 'Hide the details panel';
      b.setAttribute('aria-label', b.title);
      b.setAttribute('aria-pressed', String(!hidden));
      try {
        localStorage.setItem('tenanthop.detailHidden', hidden ? '1' : '0');
      } catch {
        /* ignore */
      }
    };
    let hiddenNow = false;
    try {
      hiddenNow = localStorage.getItem('tenanthop.detailHidden') === '1';
    } catch {
      /* ignore */
    }
    setDetail(hiddenNow);
    $('#detail-toggle', el).onclick = () => setDetail(!$('.tenants', el).classList.contains('nodetail'));
    const s = $('#tsearch', el);
    s.value = state.query;
    s.addEventListener('input', () => {
      state.query = s.value;
      renderTable();
    });
    s.addEventListener('keydown', onTableKey);
    $('#add-tenant', el).onclick = () => editTenant(null);
    $('#go-bin', el).onclick = () => goPage('bin');
    $('#viewsw', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]');
      if (b) setView(b.dataset.view);
    });
    $('#vsort', el).onchange = (e) => {
      const [key, dir] = e.target.value.split(':');
      state.sort = { key, dir: Number(dir) };
      renderTable();
    };
    $('#lookup-all', el).onclick = () => lookupMany(missingTenantIds().map((t) => t.id));
    drawWeekly();
    drawStart();
    $('#twrap', el).addEventListener('click', onTableClick);
    $('#twrap', el).addEventListener('dblclick', (e) => {
      const tr = e.target.closest('.trow');
      if (tr && !e.target.closest('[data-fav]')) openTenant(tr.dataset.id);
    });
    $('#twrap', el).addEventListener('contextmenu', (e) => {
      const tr = e.target.closest('.trow');
      if (!tr) return;
      e.preventDefault();
      // Right-clicking one of several selected tenants keeps the selection (Delete removes them all).
      const many = state.picked.size > 1 && state.picked.has(tr.dataset.id);
      if (!many) selectTenant(tr.dataset.id);
      call('tenants:menu', { id: tr.dataset.id, x: e.clientX, y: e.clientY, count: many ? state.picked.size : 1 }).catch(showError);
    });
    // Shift+click picks a range; don't let it select the text of the rows too.
    $('#twrap', el).addEventListener('mousedown', (e) => {
      if (e.shiftKey && e.target.closest('.trow')) e.preventDefault();
    });
    $('#tagchips', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-tag]');
      if (!b) return;
      state.tag = b.dataset.tag;
      renderChips();
      renderTable();
    });
  }
  renderChips();
  renderViewSwitch();
  renderTable();
}

function renderChips() {
  const box = $('#tagchips');
  if (!box) return;
  const tags = allTags();
  if (state.tag && !tags.some((t) => t.toLowerCase() === state.tag.toLowerCase())) state.tag = '';
  box.innerHTML = tags.length
    ? [`<button class="chip${state.tag ? '' : ' on'}" data-tag="">All</button>`]
        .concat(tags.map((t) => `<button class="chip${state.tag === t ? ' on' : ''}" data-tag="${esc(t)}">${esc(t)}</button>`))
        .join('')
    : '';
  const bin = $('#go-bin');
  if (bin) bin.textContent = state.deleted.length ? `Recycle bin (${state.deleted.length})` : 'Recycle bin';
  const look = $('#lookup-all');
  if (look) {
    const n = missingTenantIds().length;
    look.hidden = !n;
    look.textContent = `Look up ${n} tenant ID${n === 1 ? '' : 's'}`;
  }
}

function statusSignature() {
  // Includes which accounts are open, for "Sign in" / "Switch to tab" in the details panel.
  return state.tenants.map((t) => `${t.id}:${tenantStatus(t).key}:${openTabsOf(t.id).map((x) => x.accountId).join(',')}`).join('|');
}

function renderViewSwitch() {
  const sw = $('#viewsw');
  if (!sw) return;
  const names = { list: 'List', cards: 'Cards', icons: 'Icons' };
  const icons = { list: 'list', cards: 'cards', icons: 'grid' };
  sw.innerHTML = VIEWS.map((v) => `<button class="${state.view === v ? 'on' : ''}" data-view="${v}" title="${names[v]} view" aria-pressed="${state.view === v}">${icon(icons[v])}</button>`).join('');
  // Cards and icons have no column headings to click, so sorting is a list.
  const sort = $('#vsort');
  sort.hidden = state.view === 'list';
  const opts = [
    ['name:1', 'Name A to Z'],
    ['name:-1', 'Name Z to A'],
    ['last:1', 'Last opened'],
    ['status:1', 'Open first'],
    ['domain:1', 'Domain'],
  ];
  const cur = `${state.sort.key}:${state.sort.dir}`;
  sort.innerHTML = (opts.some(([v]) => v === cur) ? opts : [[cur, 'As in the list'], ...opts]).map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('');
}

// A tenant as a card (cards view) or a small tile (icons view).
function tenantCardHtml(t) {
  const st = tenantStatus(t);
  const n = accountsOf(t).length;
  const sel = isSelected(t.id) ? ' sel' : '';
  if (state.view === 'icons') {
    return `<div class="ticon trow${sel}" data-id="${esc(t.id)}" title="${esc(t.name)}${t.domain ? `\n${esc(t.domain)}` : ''}\n${esc(st.text)}">
          ${markEl(t.name, true)}<span class="tn">${esc(t.name)}</span>
          <span class="dot ${st.cls}" aria-label="${esc(st.text)}"></span>${t.favourite ? `<span class="fav-on">${icon('star')}</span>` : ''}</div>`;
  }
  const health = healthOf(t);
  return `<div class="tcard trow${sel}" data-id="${esc(t.id)}">
        <div class="tc-top">${markEl(t.name, true)}
          <div class="tc-name"><b>${esc(t.name)}</b><span>${esc(t.domain || '')}</span></div>
          <button class="icon-btn fav${t.favourite ? ' on' : ''}" data-fav title="${t.favourite ? 'Remove from favourites' : 'Add to favourites'}">${icon('star')}</button></div>
        <div class="tc-acc muted">${esc(t.email) || 'No account saved'}${n > 1 ? ` <span class="more">+${n - 1}</span>` : ''}</div>
        ${t.tags.length ? `<div class="tc-tags">${t.tags.map((g) => `<span class="tag">${esc(g)}</span>`).join('')}</div>` : ''}
        ${health.length ? `<div class="hbs">${badgesHtml(health, { limit: 3 })}</div>` : ''}
        <div class="tc-foot"><span class="muted">${t.lastUsedAt ? `Opened ${esc(fmtWhen(t.lastUsedAt))}` : 'Never opened'}</span><span class="${st.cls}">${esc(st.text)}</span></div>
      </div>`;
}

function renderTable() {
  const wrap = $('#twrap');
  if (!wrap) return;
  state.statusSig = statusSignature();
  const scroll = wrap.scrollTop;
  const list = filtered();
  if (!state.selectedId || !list.some((t) => t.id === state.selectedId)) state.selectedId = list.length ? list[0].id : null;
  // A selection of several only keeps the tenants still shown (search and tag filters).
  for (const id of [...state.picked]) if (!list.some((t) => t.id === id)) state.picked.delete(id);
  if (state.picked.size < 2) state.picked.clear();
  if (!state.tenants.length) {
    wrap.innerHTML = `<div class="empty">No tenants yet.<br /><button class="btn primary" data-add>${icon('plus')}Add your first tenant</button></div>`;
    $('[data-add]', wrap).onclick = () => editTenant(null);
  } else if (!list.length) {
    wrap.innerHTML = '<div class="empty">No tenants match your search.</div>';
  } else {
    // Favourites get a section of their own above the rest (only when there are both).
    const favs = list.filter((t) => t.favourite);
    const others = list.filter((t) => !t.favourite);
    const grouped = favs.length > 0 && others.length > 0;
    const groupTitle = (text, n) => `${esc(text)} <span class="n">${n}</span>`;
    if (state.view !== 'list') {
      const grid = (items) => `<div class="tgrid ${state.view}">${items.map(tenantCardHtml).join('')}</div>`;
      wrap.innerHTML = grouped
        ? `<h3 class="tgroup-h">${icon('star')}${groupTitle('Favourites', favs.length)}</h3>${grid(favs)}<h3 class="tgroup-h">${groupTitle('Other tenants', others.length)}</h3>${grid(others)}`
        : grid(list);
      paint(wrap);
      wrap.scrollTop = scroll;
      return renderDetail();
    }
    const head = COLUMNS.map((c) => {
      const sorted = state.sort.key === c.key;
      return `<th class="${c.fixed ? '' : 'sortable'}${sorted ? ' sorted' : ''}" ${c.fixed ? '' : `data-sort="${c.key}"`}>${c.label}${sorted ? (state.sort.dir > 0 ? ' ▴' : ' ▾') : ''}</th>`;
    }).join('');
    const groupRow = (html) => `<tr class="tgroup"><td colspan="${COLUMNS.length + 1}">${html}</td></tr>`;
    const rows = list
      .map((t, i) => {
        const heading = !grouped ? '' : i === 0 ? groupRow(`${icon('star')}${groupTitle('Favourites', favs.length)}`) : i === favs.length ? groupRow(groupTitle('Other tenants', others.length)) : '';
        const st = tenantStatus(t);
        return `${heading}<tr class="trow${isSelected(t.id) ? ' sel' : ''}" data-id="${esc(t.id)}">
            <td class="fav"><button class="icon-btn${t.favourite ? ' on' : ''}" data-fav title="${t.favourite ? 'Remove from favourites' : 'Add to favourites'}">${icon('star')}</button></td>
            <td><span class="nm">${markEl(t.name)}${esc(t.name)}</span></td>
            <td class="muted">${esc(t.domain)}${t.otherDomains && t.otherDomains.length ? ` <span class="more" title="${esc(t.otherDomains.join(', '))}">+${t.otherDomains.length}</span>` : ''}</td>
            <td class="muted">${esc(t.email)}${accountsOf(t).length > 1 ? ` <span class="more" title="${esc(accountsOf(t).slice(1).map((a) => `${accountName(a)}${a.label && a.email ? ` (${a.email})` : ''}`).join('\n'))}">+${accountsOf(t).length - 1}</span>` : ''}</td>
            <td>${t.tags.map((g) => `<span class="tag">${esc(g)}</span>`).join('')}</td>
            <td class="health">${badgesHtml(healthOf(t), { limit: 2 })}</td>
            <td class="muted">${esc(fmtWhen(t.lastUsedAt))}</td>
            <td class="${st.cls}">${st.text}</td>
          </tr>`;
      })
      .join('');
    wrap.innerHTML = `<table><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table>`;
    paint(wrap);
    wrap.scrollTop = scroll;
  }
  renderDetail();
}

function onTableClick(e) {
  const th = e.target.closest('[data-sort]');
  if (th) {
    const key = th.dataset.sort;
    state.sort = state.sort.key === key ? { key, dir: -state.sort.dir } : { key, dir: 1 };
    return renderTable();
  }
  const tr = e.target.closest('.trow');
  if (!tr) return;
  if (e.target.closest('[data-fav]')) return toggleFavourite(tr.dataset.id);
  const id = tr.dataset.id;
  if (e.ctrlKey || e.metaKey) {
    // Ctrl+click: add or remove one tenant.
    if (!state.picked.size && state.selectedId) state.picked.add(state.selectedId);
    if (state.picked.has(id)) state.picked.delete(id);
    else state.picked.add(id);
    if (state.picked.has(id)) state.selectedId = id;
    else if (state.picked.size) state.selectedId = [...state.picked].pop();
    if (state.picked.size < 2) state.picked.clear();
    return paintSelection();
  }
  if (e.shiftKey && state.selectedId) {
    // Shift+click: everything between the last tenant clicked and this one.
    const list = filtered();
    const a = list.findIndex((t) => t.id === state.selectedId);
    const b = list.findIndex((t) => t.id === id);
    if (a >= 0 && b >= 0) {
      state.picked = new Set(list.slice(Math.min(a, b), Math.max(a, b) + 1).map((t) => t.id));
      if (state.picked.size < 2) state.picked.clear();
      return paintSelection();
    }
  }
  selectTenant(id);
}

function isSelected(id) {
  return state.picked.size ? state.picked.has(id) : id === state.selectedId;
}

function paintSelection() {
  $$('.trow').forEach((r) => r.classList.toggle('sel', isSelected(r.dataset.id)));
  renderDetail();
}

function selectTenant(id) {
  state.selectedId = id;
  state.picked.clear();
  paintSelection();
}

function onTableKey(e) {
  const list = filtered();
  const i = list.findIndex((t) => t.id === state.selectedId);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    // In cards and icons, down/up move a whole row of the grid.
    let step = 1;
    if (state.view !== 'list') {
      const tiles = $$('#twrap .tgrid:last-of-type .trow');
      const top = tiles.length ? tiles[0].offsetTop : 0;
      step = Math.max(1, tiles.filter((x) => x.offsetTop === top).length);
    }
    const next = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? step : -step)))];
    if (next) {
      selectTenant(next.id);
      const row = $(`.trow[data-id="${CSS.escape(next.id)}"]`);
      if (row) row.scrollIntoView({ block: 'nearest' });
    }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (state.selectedId) openTenant(state.selectedId);
  } else if (e.key === 'Escape' && e.target.value) {
    e.preventDefault();
    e.target.value = '';
    state.query = '';
    renderTable();
  }
}

function renderDetail() {
  const box = $('#detail');
  if (!box) return;
  if (state.picked.size > 1) return renderPicked(box);
  const t = tenantById(state.selectedId);
  if (!t) {
    box.innerHTML = '<p class="muted">Select a tenant to see its details.</p>';
    return;
  }
  const open = !!tabForTenant(t.id);
  const st = tenantStatus(t);
  const accounts = accountsOf(t);
  const many = accounts.length > 1;
  const health = healthOf(t);
  const latest = latestReportFor(t.id);
  box.innerHTML = `
      <div class="dh">${markEl(t.name, true)}<div><button class="link-btn dh-name" data-page title="Everything about ${esc(t.name)} on one page">${esc(t.name)}</button><span>${esc(t.domain || t.email || '')}</span></div></div>
      <div class="drow2"><button class="btn primary" data-open>${open ? 'Switch to tab' : many ? 'Sign in…' : 'Sign in'}</button><button class="btn" data-page-btn>Tenant page</button></div>
      ${health.length ? `<div class="hbs">${badgesHtml(health, { reportId: latest ? latest.id : '' })}</div>` : ''}
      <div class="dsec">${many ? `Accounts <span class="muted small">(the first is the main one, used for reports)</span>` : 'Admin account'}</div>
      ${accounts.length ? `<ul class="accts">${accounts.map((a) => accountRowHtml(t, a, many)).join('')}</ul>` : '<p class="muted">No account saved. Use Edit to add one.</p>'}
      <dl>
        ${t.otherDomains && t.otherDomains.length ? `<dt>Other domains</dt><dd>${t.otherDomains.map(esc).join('<br />')}</dd>` : ''}
        <dt>Tenant ID</dt><dd>${t.tenantId ? esc(t.tenantId) : t.domain || t.email ? '<button class="link-btn" data-lookup>Look up</button>' : '<span class="muted">Add a domain to look it up</span>'}</dd>
        <dt>Status</dt><dd class="${st.cls}">${st.text}</dd>
        <dt>Start page</dt><dd>${t.startUrl ? esc(t.startUrl) : 'Microsoft 365 admin centre'}</dd>
      </dl>
      <div class="dsec">Open in</div>
      <div class="centres">${state.portals
      .filter((p) => p.key !== 'm365')
      .map((p) => `<button data-portal="${esc(p.key)}" title="${esc(p.label)}">${esc(p.short)}</button>`)
      .join('')}</div>
      <button class="btn small ps-open" data-ps title="Jobs for settings that can only be changed with PowerShell, or a PowerShell window signed in to this tenant for typing commands yourself">${icon('terminal')}PowerShell…</button>
      <div class="dsec">Report</div>
      <div id="detail-report">${detailReportHtml(t)}</div>
      ${t.notes ? `<div class="dsec">Notes</div><div class="dnotes">${esc(t.notes)}</div>` : ''}
      <div class="dfoot"><button class="btn small" data-edit>Edit</button><button class="btn small danger" data-delete title="Moves it to the recycle bin, where you can restore it for 30 days. To delete several, Ctrl+click or Shift+click them in the list">Delete</button></div>`;
  paint(box);
  $('[data-open]', box).onclick = () => openTenant(t.id);
  $('[data-page]', box).onclick = () => openTenantPage(t.id);
  $('[data-page-btn]', box).onclick = () => openTenantPage(t.id);
  $('[data-ps]', box).onclick = () => powerShellMenu(t.id);
  $$('[data-copy]', box).forEach((b) => (b.onclick = () => copyField(t.id, b.dataset.copy, b.dataset.acc)));
  $$('[data-acc-open]', box).forEach((b) => (b.onclick = () => openTenant(t.id, b.dataset.accOpen)));
  $$('[data-portal]', box).forEach((b) => (b.onclick = () => openTenantAt(t.id, b.dataset.portal)));
  $('[data-edit]', box).onclick = () => editTenant(t.id);
  $('[data-delete]', box).onclick = () => deleteTenant(t.id);
  const lk = $('[data-lookup]', box);
  if (lk) lk.onclick = () => lookupAndSave(t);
  paintMeters(box);
  wireReportButtons(box);
}

// The details panel while several tenants are selected.
function renderPicked(box) {
  const list = state.tenants.filter((t) => state.picked.has(t.id));
  const shown = list.slice(0, 12);
  box.innerHTML = `
      <div class="dh"><div><b>${list.length} tenants selected</b><span>Ctrl+click to add or remove one, Shift+click for a range</span></div></div>
      <ul class="picked">${shown.map((t) => `<li>${markEl(t.name)}${esc(t.name)}</li>`).join('')}</ul>
      ${list.length > shown.length ? `<p class="muted">and ${list.length - shown.length} more</p>` : ''}
      <div class="dfoot"><button class="btn small" data-clear>Clear selection</button><button class="btn small" data-tags-many>Tags…</button><button class="btn small" data-lookup-many>Look up tenant IDs</button><button class="btn small danger" data-delete-many>Delete ${list.length} tenants</button></div>`;
  paint(box);
  $('[data-clear]', box).onclick = () => {
    state.picked.clear();
    paintSelection();
  };
  $('[data-delete-many]', box).onclick = () => deleteTenants(list.map((t) => t.id));
  $('[data-lookup-many]', box).onclick = () => lookupMany(list.map((t) => t.id));
  $('[data-tags-many]', box).onclick = () => tagMany(list.map((t) => t.id));
}

// One account in the details panel: who, how it signs in, password age, and its buttons.
function accountRowHtml(t, a, many) {
  const age = passwordAge(a);
  const tab = many ? tabForTenant(t.id, a.id) : null;
  const how =
    a.method === 'passkey'
      ? 'Passkey or security key'
      : a.hasPassword
        ? `Password saved ${age ? (age.days === 0 ? 'today' : `${age.text} ago`) : ''}`
        : 'No password saved';
  return `<li class="acct">
        <div class="who">${many ? `<b>${esc(accountName(a))}</b>` : ''}<span class="one" title="${esc(a.email)}">${esc(a.email) || '<span class="muted">No email</span>'}</span>
          <span class="how${passwordIsOld(a) ? ' warn-text' : ''}">${esc(how)}${passwordIsOld(a) ? '. Time to change it' : ''}</span></div>
        <div class="drow">
          ${many ? `<button class="btn small" data-acc-open="${esc(a.id)}">${tab ? 'Switch to tab' : 'Sign in'}</button>` : ''}
          <button class="btn small" data-copy="email" data-acc="${esc(a.id)}" ${a.email ? '' : 'disabled'}>${icon('mail')}Copy email</button>
          <button class="btn small" data-copy="password" data-acc="${esc(a.id)}" ${a.hasPassword ? '' : 'disabled'}>${icon('key')}Copy password</button>
        </div>
      </li>`;
}

// Adds tags to, or removes tags from, several tenants at once.
async function tagMany(ids) {
  const list = ids.map(tenantById).filter(Boolean);
  if (!list.length) return;
  // Tags on any of them, with how many have each.
  const counts = new Map();
  for (const t of list) for (const g of t.tags) counts.set(g, (counts.get(g) || 0) + 1);
  const onThem = [...counts.keys()].sort((a, b) => a.localeCompare(b));
  const known = [...new Set(state.tenants.flatMap((t) => t.tags))].sort((a, b) => a.localeCompare(b));
  const change = await modal(
    `<form autocomplete="off" novalidate><h2>Tags for ${list.length} tenants</h2>
        <label>Add tags <span class="muted small">(separate with commas)</span>
          <input name="add" maxlength="300" list="tag-suggest" placeholder="Retail, Priority" /></label>
        <datalist id="tag-suggest">${known.map((g) => `<option value="${esc(g)}"></option>`).join('')}</datalist>
        ${
        onThem.length
          ? `<p class="muted">Remove tags from them:</p>
               <div class="tag-remove">${onThem
               .map(
                 (g) => `<label class="check"><input type="checkbox" name="rm" value="${esc(g)}" />
                     <span><span class="tag">${esc(g)}</span> <span class="muted small">on ${counts.get(g)} of ${list.length}</span></span></label>`
               )
               .join('')}</div>`
          : '<p class="muted">None of them has a tag yet.</p>'
      }
        <p class="error" data-err></p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn primary">Save</button></div></form>`,
    (root, close) => {
      const form = $('form', root);
      form.onsubmit = (e) => {
        e.preventDefault();
        // A tag typed in another case uses the spelling already in use ("retail" -> "Retail").
        const add = form.elements.add.value
          .split(/[;,|]/)
          .map((x) => x.trim())
          .filter(Boolean)
          .map((x) => known.find((g) => g.toLowerCase() === x.toLowerCase()) || x);
        const rm = $$('[name=rm]:checked', root).map((b) => b.value);
        if (!add.length && !rm.length) return ($('[data-err]', root).textContent = 'Type a tag to add, or tick one to remove.');
        close({ add, rm });
      };
    }
  );
  if (!change) return;
  const lower = (g) => g.toLowerCase();
  const rmSet = new Set(change.rm.map(lower));
  let changed = 0;
  const before = []; // for Undo
  try {
    for (const t of list) {
      const kept = t.tags.filter((g) => !rmSet.has(lower(g)));
      const have = new Set(kept.map(lower));
      const tags = [...kept, ...change.add.filter((g) => !have.has(lower(g)) && have.add(lower(g)))];
      if (tags.length === t.tags.length && tags.every((g, i) => g === t.tags[i])) continue;
      before.push({ id: t.id, tags: [...t.tags] });
      await call('tenants:update', { id: t.id, data: { tags } });
      changed++;
    }
  } catch (ex) {
    showError(ex);
  }
  await loadTenants();
  renderAll();
  if (!changed) return toast('No tags changed.');
  toast(`Updated the tags of ${changed} tenant${changed === 1 ? '' : 's'}.`, {
    ms: 10000,
    action: {
      label: 'Undo',
      run: async () => {
        for (const b of before) await call('tenants:update', { id: b.id, data: { tags: b.tags } }).catch(showError);
        await loadTenants();
        renderAll();
        toast('Tags put back.');
      },
    },
  });
}

// An admin email's domain used by several saved tenants (an MSP's own account used for
// many clients, say) belongs to none of them in particular, so it can't find a tenant.
// .onmicrosoft.com addresses are always one tenant's own.
function sharedEmailDomain(t, email = t.email) {
  const dom = String(email || '').split('@')[1];
  if (!dom || /\.onmicrosoft\.com$/i.test(dom)) return '';
  const d = dom.toLowerCase();
  const users = state.tenants.filter((x) => x.id !== t.id && accountsOf(x).some((a) => String(a.email || '').toLowerCase().endsWith(`@${d}`)));
  return users.length ? d : '';
}

// What to look a tenant up by: its domain, else its admin email (unless that's shared).
function lookupKey(t) {
  if (t.domain) return { q: t.domain };
  const shared = sharedEmailDomain(t);
  if (shared) return { q: '', why: `its admin email is @${shared}, which other tenants use too, so it isn't this tenant's own domain. Add the tenant's domain in Edit.` };
  return { q: t.email };
}
