'use strict';
// TenantHop window: Ctrl+K: search or jump to tenants, pages, settings, admin centres, people and commands.
// The window's files share one set of names; index.html loads them in order (core.js first).

// ------------------------------------------------------------ Ctrl+K palette

function portalFor(word) {
  if (!word || word.length < 2) return null;
  return state.portals.find((p) => p.short.toLowerCase().startsWith(word) || p.words.some((w) => w.startsWith(word))) || null;
}

function paletteCommands() {
  const a = state.app;
  const list = [
    { label: 'Add tenant', keys: 'Ctrl+N', run: () => editTenant(null) },
    { label: 'All tenants', run: () => goPage('tenants') },
    { label: 'Overview', run: () => goPage('overview') },
    { label: 'Reports', run: () => goPage('reports') },
    { label: 'Mail check', run: () => goPage('mail') },
    { label: 'Activity', run: () => goPage('activity') },
    { label: 'Settings', run: () => goPage('settings') },
    { label: 'Recycle bin', run: () => goPage('bin') },
    { label: 'Import tenants', run: importFlow },
    { label: 'Export everything', run: exportFull },
    { label: 'Export tenants (encrypted)', run: exportEncrypted },
    { label: 'Theme: light', run: () => setTheme('light') },
    { label: 'Theme: dark', run: () => setTheme('dark') },
    { label: 'Theme: match system', run: () => setTheme('system') },
    { label: 'Check for updates', run: checkUpdatesNow },
    { label: "What's new", run: showChangelog },
    { label: 'Keyboard shortcuts', keys: '?', run: showShortcuts },
  ];
  if (state.tabs.length) list.push({ label: 'Close all tenant tabs', run: () => call('tabs:closeAll').catch(showError) });
  if (a.needsPassword) list.push({ label: 'Lock TenantHop', run: lockNow });
  return list;
}

// Pages and parts of pages, so typing "billing" or "backups" goes straight there.
function goOverview(tab, section) {
  state.overviewTab = tab;
  try {
    localStorage.setItem('tenanthop.ovtab', tab);
  } catch {
    /* ignore */
  }
  goPage('overview');
  if (section) whenDrawn(() => $(`#ov-${section}`));
}

function goSettings(title) {
  goPage('settings');
  whenDrawn(() => {
    const h = $$('#page .section h3').find((x) => x.textContent.trim() === title);
    return h && h.closest('.section');
  });
}

// Scrolls to a part of a page once it's drawn (leaving a tenant tab takes a moment).
function whenDrawn(find, tries = 25) {
  const el = find();
  if (el) return el.scrollIntoView({ block: 'start' });
  if (tries > 0) setTimeout(() => whenDrawn(find, tries - 1), 40);
}

const PLACES = [
  { label: 'Tenants', sub: 'The tenant list', words: 'clients list all', run: () => goPage('tenants') },
  { label: 'Security checks', sub: 'Overview', words: 'security baseline mfa checks score audit smtp dmarc forwarding guests', run: () => goOverview('security') },
  { label: 'Licences', sub: 'Overview: unused licences and what they cost', words: 'licenses unused spare seats cost waste prices', run: () => goOverview('licences') },
  { label: 'Changes', sub: 'Overview: what changed since the last report', words: 'changes changed new admins history', run: () => goOverview('changes') },
  { label: 'Coming up', sub: 'Overview: Renewals and billing', words: 'coming up expiring expiry card app secrets certificates domains due', run: () => goOverview('money', 'comingup') },
  { label: 'Renewals', sub: 'Overview: Renewals and billing', words: 'renewals renew subscriptions trials auto-renew autorenew ends dates', run: () => goOverview('money', 'renewals') },
  { label: 'Billing', sub: 'Overview: who pays and the card on file', words: 'billing card payment pays invoice billed', run: () => goOverview('money', 'billing') },
  { label: 'Mailboxes nearly full', sub: 'Overview', words: 'mailboxes full storage quota size space', run: () => goOverview('mailboxes') },
  { label: 'Reports', sub: 'Every saved report', words: 'reports history saved search people', run: () => goPage('reports') },
  { label: 'Run reports for several tenants', sub: '', words: 'run reports many several all weekly', run: () => runManyDialog() },
  { label: 'Mail check', sub: 'SPF, DKIM, DMARC and MX for any domain', words: 'mail check dns spf dkim dmarc mx records domain', run: () => goPage('mail') },
  { label: 'Activity', sub: 'Time in each tenant, and PowerShell jobs', words: 'activity time sessions log powershell jobs history', run: () => goPage('activity') },
  { label: 'Recycle bin', sub: 'Deleted tenants, for 30 days', words: 'bin deleted restore trash recycle', run: () => goPage('bin') },
  { label: 'Settings: Backups', sub: 'Make, restore and copy backups', words: 'backups backup restore copy folder', run: () => goSettings('Backups') },
  { label: 'Settings: Reports', sub: 'Weekly reports, keeping old reports, notifications', words: 'weekly schedule keep notifications reports settings', run: () => goSettings('Reports') },
  { label: 'Settings: Your company', sub: 'Name and logo on client PDFs', words: 'company logo brand name pdf', run: () => goSettings('Your company') },
  { label: 'Settings: Import and export', sub: 'Move to another computer, Bitwarden, CSV', words: 'import export move computer bitwarden csv', run: () => goSettings('Import and export') },
  { label: 'Settings: Security', sub: 'App password, locking, closing unused tabs', words: 'password lock app security idle shared page files cache', run: () => goSettings('Security') },
  { label: 'Settings: Appearance', sub: 'Theme, text size, start page', words: 'theme dark light text size bigger font start page appearance', run: () => goSettings('Appearance') },
  { label: 'Licence prices', sub: 'What each licence costs you', words: 'prices price cost licence license currency', run: () => (goOverview('licences'), setTimeout(() => licencePrices(overviewRows()), 80)) },
  { label: 'Monthly client summaries', sub: 'A PDF for each client', words: 'monthly summaries client pdf month', run: () => makeMonthly() },
];

function paletteItems(query, people = []) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = [];
  const last = words[words.length - 1] || '';
  const wantsReport = words.length >= 2 && last.length >= 3 && 'report'.startsWith(last);
  const wantsPs = words.length >= 2 && !wantsReport && (['ps', 'cli', 'pwsh', 'shell'].includes(last) || (last.length >= 3 && 'powershell'.startsWith(last)));
  const wantsPage = words.length >= 2 && !wantsReport && !wantsPs && ['page', 'details', 'info'].includes(last);
  const portal = words.length >= 2 && !wantsReport && !wantsPs && !wantsPage ? portalFor(last) : null;
  const tWords = portal || wantsReport || wantsPs || wantsPage ? words.slice(0, -1) : words;
  const matches = state.tenants.filter((t) => {
    const hay = `${t.name} ${domainsOf(t).join(' ')} ${t.email} ${t.tags.join(' ')}`.toLowerCase();
    return tWords.every((w) => hay.includes(w));
  });
  const rank = (t) => (t.name.toLowerCase().startsWith(tWords[0] || '') ? 0 : 1) + (t.favourite ? 0 : 0.5);
  matches.sort((a, b) => rank(a) - rank(b) || (b.lastUsedAt || 0) - (a.lastUsedAt || 0) || a.name.localeCompare(b.name));
  const tenantItem = (t) => {
    const st = tenantStatus(t);
    return {
      mark: t.name,
      label: esc(t.name),
      sub: st.key === 'none' ? esc(t.domain || t.email) : st.text,
      run: () => openTenant(t.id),
    };
  };

  if (wantsReport) {
    groups.push({
      title: 'Run report',
      items: matches.slice(0, 6).map((t) => ({ mark: t.name, label: `${esc(t.name)} <em>report</em>`, sub: state.reportJobs[t.id] ? 'Running' : '', run: () => runReport(t.id) })),
    });
  }
  if (wantsPage) {
    groups.push({
      title: 'Tenant page',
      items: matches.slice(0, 6).map((t) => ({ mark: t.name, label: `${esc(t.name)} <em>page</em>`, sub: 'Everything about it on one page', run: () => openTenantPage(t.id) })),
    });
  }
  if (wantsPs) {
    groups.push({
      title: 'PowerShell',
      items: matches.slice(0, 6).map((t) => ({ mark: t.name, label: `${esc(t.name)} <em>PowerShell</em>`, sub: 'Jobs and a connected window', run: () => powerShellMenu(t.id) })),
    });
  }
  if (portal) {
    groups.push({
      title: `Open in ${portal.short}`,
      items: matches.slice(0, 6).map((t) => ({ mark: t.name, label: `${esc(t.name)} <em>in ${esc(portal.short)}</em>`, sub: '', run: () => openTenantAt(t.id, portal.key) })),
    });
  }
  if (!words.length) {
    if (state.tabs.length)
      groups.push({
        title: 'Open tabs',
        items: state.tabs.map((x) => ({ mark: x.name, label: `${esc(x.name)}${x.isChild ? ` <em>${esc(subTitle(x))}</em>` : ''}`, sub: '', run: () => selectTab(x.id) })),
      });
    const recent = [...state.tenants].filter((t) => t.lastUsedAt).sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(0, 5);
    if (recent.length) groups.push({ title: 'Recent', items: recent.map(tenantItem) });
  } else if (!portal && !wantsReport && !wantsPs) {
    const places = PLACES.filter((p) => words.every((w) => `${p.label} ${p.words}`.toLowerCase().includes(w)));
    if (places.length) groups.push({ title: 'Go to', items: places.slice(0, 6).map((p) => ({ icon: 'cmd', label: esc(p.label), sub: esc(p.sub), run: p.run })) });
    groups.push({ title: 'Tenants', items: matches.slice(0, 8).map(tenantItem) });
    // Only people whose name or mailbox name matches, not everyone at a matching domain.
    const pq = query.trim().toLowerCase();
    const known = people.filter((h) => tenantById(h.tenantId) && (String(h.name).toLowerCase().includes(pq) || String(h.address).split('@')[0].toLowerCase().includes(pq)));
    if (known.length) {
      groups.push({
        title: 'People in the latest reports',
        items: known.slice(0, 8).map((h) => ({
          mark: h.tenantName,
          label: `${esc(h.name)} <em>${esc(h.address)}</em>`,
          sub: `${esc(h.tenantName)} · ${/mailbox|contact/i.test(h.kind) ? `${esc(h.kind)}, opens Exchange` : `${esc(h.kind)}, opens Entra`}`,
          run: () => openUser(h),
        })),
      });
    }
  }
  const cmds = paletteCommands().filter((c) => words.every((w) => c.label.toLowerCase().includes(w)));
  groups.push({ title: 'Commands', items: (words.length ? cmds : cmds.slice(0, 6)).map((c) => ({ icon: 'cmd', label: esc(c.label), sub: c.keys || '', run: c.run })) });
  return groups.filter((g) => g.items.length);
}

function openPalette() {
  if (openModals || $('#screen-main').hidden) return;
  let groups = [];
  let flat = [];
  let hl = 0;
  modal(
    `<div class="pq">${icon('search')}<input id="pq" placeholder="A tenant, a page (billing, backups), or a person's name" autocomplete="off" spellcheck="false" /></div>
       <div class="plist" id="plist"></div>
       <div class="pfoot">Enter opens. Type a page or setting to go there. Add an admin centre after a tenant's name (contoso exchange) to open it. People come from each tenant's newest report.</div>`,
    (root, close) => {
      const input = $('#pq', root);
      const box = $('#plist', root);
      // People are looked up in the saved reports as you type (3 letters or more).
      let people = [];
      let peopleFor = '';
      let peopleTimer = null;
      const findPeople = () => {
        clearTimeout(peopleTimer);
        const q = input.value.trim();
        if (q.length < 3) {
          people = [];
          peopleFor = '';
          return;
        }
        if (q === peopleFor) return;
        peopleTimer = setTimeout(async () => {
          let hits = [];
          try {
            hits = await call('reports:search', q);
          } catch {
            /* locked or no reports: no people */
          }
          if (input.value.trim() !== q || !root.isConnected) return;
          people = hits;
          peopleFor = q;
          draw();
        }, 180);
      };
      const draw = () => {
        groups = paletteItems(input.value, input.value.trim() === peopleFor ? people : []);
        flat = groups.flatMap((g) => g.items);
        hl = Math.min(hl, Math.max(0, flat.length - 1));
        let i = 0;
        box.innerHTML = flat.length
          ? groups
              .map(
                (g) =>
                  `<div class="pgroup">${esc(g.title)}</div>` +
                  g.items
                    .map((it) => {
                      const n = i++;
                      return `<div class="pitem${n === hl ? ' hl' : ''}" data-i="${n}"><span class="pico">${it.mark ? markEl(it.mark) : icon(it.icon || 'cmd')}</span><span class="pl">${it.label}</span><span class="ps">${it.sub || ''}</span></div>`;
                    })
                    .join('')
              )
              .join('')
          : '<div class="empty">Nothing matches.</div>';
        paint(box);
        const cur = $('.pitem.hl', box);
        if (cur) cur.scrollIntoView({ block: 'nearest' });
      };
      const run = (n) => {
        const it = flat[n];
        if (!it) return;
        close(null);
        it.run();
      };
      input.addEventListener('input', () => {
        hl = 0;
        draw();
        findPeople();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          hl = (hl + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % Math.max(1, flat.length);
          draw();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          run(hl);
        }
      });
      box.addEventListener('mousemove', (e) => {
        const it = e.target.closest('.pitem');
        if (it && Number(it.dataset.i) !== hl) {
          hl = Number(it.dataset.i);
          $$('.pitem', box).forEach((x) => x.classList.toggle('hl', Number(x.dataset.i) === hl));
        }
      });
      box.addEventListener('click', (e) => {
        const it = e.target.closest('.pitem');
        if (it) run(Number(it.dataset.i));
      });
      draw();
    },
    { cls: 'palette', top: true }
  );
}
$('#btn-palette').onclick = openPalette;
api.on('ui:palette', openPalette);
