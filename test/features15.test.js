'use strict';
// 1.5: several accounts per tenant, "password changed?", password age, health badges,
// passkey-first sign-in, and finding a person from Ctrl+K.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const c = require('../src/crypto');
const { Vault } = require('../src/vault');
const { buildScript } = require('../src/autofill');
const { userPageFor } = require('../src/portals');
const { healthSummary } = require('../src/report/render');
const { findIn } = require('../src/report/changes');

function fakeOS(secret = crypto.randomBytes(32)) {
  return {
    available: () => true,
    protect(buf) {
      const iv = crypto.randomBytes(12);
      const ci = crypto.createCipheriv('aes-256-gcm', secret, iv);
      const d = Buffer.concat([ci.update(buf), ci.final()]);
      return Buffer.concat([iv, ci.getAuthTag(), d]).toString('base64');
    },
    unprotect(s) {
      const b = Buffer.from(s, 'base64');
      const de = crypto.createDecipheriv('aes-256-gcm', secret, b.subarray(0, 12));
      de.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([de.update(b.subarray(28)), de.final()]);
    },
  };
}

function newVault() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tenanthop-15-'));
  const osp = fakeOS();
  const v = new Vault({ dir, os: osp });
  v.create();
  return { v, dir, osp };
}

const DAY = 864e5;

// ---------------------------------------------------------------- accounts

test('accounts: a tenant keeps several logins, the first is the main one', () => {
  const { v } = newVault();
  const t = v.add({
    name: 'Contoso',
    accounts: [
      { label: 'Global admin', email: 'admin@contoso.com', password: 'pw-1' },
      { label: 'Break-glass', email: 'bg@contoso.onmicrosoft.com', password: 'pw-2', method: 'passkey' },
      { label: '', email: '', password: '' }, // empty row from the editor: dropped
    ],
  });
  assert.equal(t.accounts.length, 2);
  assert.equal(t.email, 'admin@contoso.com', 'main account mirrored for lookups and search');
  assert.ok(t.accounts.every((a) => !('password' in a)), 'the list never carries passwords');
  assert.deepEqual(t.accounts.map((a) => a.hasPassword), [true, true]);
  assert.equal(t.accounts[1].method, 'passkey');

  const full = v.get(t.id);
  assert.equal(full.password, 'pw-1');
  assert.equal(full.accounts[1].password, 'pw-2');
  assert.equal(v.account(t.id).label, 'Global admin', 'no id: the main account');
  assert.equal(v.account(t.id, full.accounts[1].id).email, 'bg@contoso.onmicrosoft.com');
  assert.throws(() => v.account(t.id, 'nope'), /ACCOUNT_NOT_FOUND/);
});

test('accounts: editing keeps ids and password ages, reordering changes the main account', () => {
  const { v } = newVault();
  const t = v.add({ name: 'Fabrikam', accounts: [{ email: 'a@f.com', password: 'one' }, { email: 'b@f.com', password: 'two' }] });
  const [a, b] = v.get(t.id).accounts;
  // Pretend both were saved 100 days ago.
  for (const x of v.find(t.id).accounts) x.pwSince = Date.now() - 100 * DAY;

  // Swap the order and change only b's password.
  v.update(t.id, { accounts: [{ ...b, password: 'two-new' }, { ...a }] });
  const after = v.get(t.id);
  assert.deepEqual(after.accounts.map((x) => x.id), [b.id, a.id], 'same accounts, new order');
  assert.equal(after.email, 'b@f.com', 'b is now the main account');
  assert.ok(Date.now() - after.accounts[0].pwSince < 5000, 'changed password: age starts again');
  assert.ok(Date.now() - after.accounts[1].pwSince > 99 * DAY, 'unchanged password keeps its age');

  // An id the vault doesn't know (a new row in the editor) becomes a new account.
  v.update(t.id, { accounts: [...after.accounts, { id: 'new-1', email: 'c@f.com', password: 'three' }] });
  const ids = v.get(t.id).accounts.map((x) => x.id);
  assert.equal(ids.length, 3);
  assert.notEqual(ids[2], 'new-1');
});

test('accounts: older callers that send one email and password change the main account', () => {
  const { v } = newVault();
  const t = v.add({ name: 'Legacy', email: 'old@l.com', password: 'p' });
  assert.equal(v.get(t.id).accounts.length, 1);
  v.update(t.id, { password: 'p2' });
  const full = v.get(t.id);
  assert.equal(full.accounts[0].password, 'p2');
  assert.equal(full.password, 'p2');
  assert.equal(full.accounts.length, 1);
  // Updating something else leaves the accounts alone.
  v.update(t.id, { notes: 'hello' });
  assert.equal(v.get(t.id).accounts[0].id, full.accounts[0].id);
});

test('accounts: tenants saved by 1.4 become one main account when the vault opens', () => {
  const { v, dir, osp } = newVault();
  const now = Date.now();
  // Write a 1.4-style vault: one email and password per tenant, no accounts.
  v.data.tenants.push(
    { id: c.newId(), name: 'Old', domain: 'old.com', email: 'admin@old.com', password: 'secret', allowPasskeys: true, tags: [], notes: '', createdAt: now - 400 * DAY, updatedAt: now - 200 * DAY, deletedAt: null },
    { id: c.newId(), name: 'Empty', domain: '', email: '', password: '', tags: [], notes: '', createdAt: now, updatedAt: now, deletedAt: null }
  );
  v.save();
  v.lock();

  const w = new Vault({ dir, os: osp });
  w.unlock();
  const [old, empty] = w.list();
  assert.equal(old.accounts.length, 1);
  const a = w.get(old.id).accounts[0];
  assert.equal(a.email, 'admin@old.com');
  assert.equal(a.password, 'secret');
  assert.equal(a.method, 'password');
  assert.equal(a.allowPasskeys, true, 'the old per-tenant passkey setting moves to the account');
  assert.equal(a.pwExact, false, 'age is a minimum: TenantHop did not track it before');
  assert.equal(a.pwSince, now - 200 * DAY, 'the last edit: the password is at least that old');
  assert.deepEqual(empty.accounts, []);
});

test('"Password changed?": saving a new password for one account', () => {
  const { v } = newVault();
  const t = v.add({ name: 'Northwind', accounts: [{ email: 'a@n.com', password: 'old' }, { email: 'b@n.com', password: 'keep' }] });
  const [a, b] = v.get(t.id).accounts;
  v.find(t.id).accounts[0].pwSince = Date.now() - 300 * DAY;
  v.find(t.id).accounts[0].pwExact = false;
  v.setAccountPassword(t.id, a.id, 'brand-new');
  const after = v.get(t.id).accounts;
  assert.equal(after[0].password, 'brand-new');
  assert.equal(after[0].pwExact, true);
  assert.ok(Date.now() - after[0].pwSince < 5000);
  assert.equal(after[1].password, 'keep');
  assert.equal(after[1].id, b.id);
  assert.throws(() => v.setAccountPassword(t.id, a.id, ''), /PASSWORD_REQUIRED/);
  assert.throws(() => v.setAccountPassword(t.id, 'missing', 'x'), /ACCOUNT_NOT_FOUND/);
});

test('accounts: encrypted export carries every account; CSV has the main one', () => {
  const { v } = newVault();
  v.add({ name: 'Multi', accounts: [{ label: 'GA', email: 'ga@m.com', password: '1' }, { label: 'Shared', email: 'shared@m.com', password: '2', method: 'passkey' }] });
  const enc = v.exportEncrypted('long enough pw');
  const { v: w } = newVault();
  assert.deepEqual(w.import(enc, { password: 'long enough pw' }), { added: 1, skipped: 0, updated: 0 });
  const t = w.get(w.list()[0].id);
  assert.deepEqual(t.accounts.map((a) => [a.label, a.email, a.password, a.method]), [
    ['GA', 'ga@m.com', '1', 'password'],
    ['Shared', 'shared@m.com', '2', 'passkey'],
  ]);
  assert.ok(t.accounts.every((a) => a.pwSince), 'password ages come across too');

  const csv = v.exportCSV();
  assert.match(csv, /ga@m\.com/);
  assert.doesNotMatch(csv, /shared@m\.com/);
});

// ---------------------------------------------------------------- the sign-in script

// Just enough of a page for the fill script: Microsoft's email box, password box,
// error message and the "face, fingerprint, PIN or security key" link.
function fakePage() {
  const els = [];
  const el = (props) => {
    const e = { tag: 'input', id: '', name: '', role: '', textContent: '', visible: false, clicked: 0, _v: '', disabled: false, ...props };
    Object.defineProperty(e, 'offsetParent', { get: () => (e.visible ? {} : null) });
    Object.defineProperty(e, 'value', { get: () => e._v, set: (v) => (e._v = v) });
    e.click = () => e.clicked++;
    e.focus = () => {};
    e.dispatchEvent = () => {};
    els.push(e);
    return e;
  };
  const one = (sel) => {
    sel = sel.trim();
    const m = /^input\[name="(\w+)"\]$/.exec(sel);
    if (m) return (e) => e.tag === 'input' && e.name === m[1];
    if (sel.startsWith('#')) return (e) => e.id === sel.slice(1);
    if (sel === '[role="alert"]') return (e) => e.role === 'alert';
    if (sel === '[role="link"]') return (e) => e.role === 'link';
    if (/^(a|button)$/.test(sel)) return (e) => e.tag === sel;
    return () => false;
  };
  const matcher = (sel) => {
    const parts = sel.split(',').map(one);
    return (e) => parts.some((p) => p(e));
  };
  const document = {
    querySelector: (sel) => els.find(matcher(sel)) || null,
    querySelectorAll: (sel) => els.filter(matcher(sel)),
  };
  class HTMLInputElement {}
  Object.defineProperty(HTMLInputElement.prototype, 'value', {
    get() {
      return this._v;
    },
    set(v) {
      this._v = v;
    },
  });
  let tick = null;
  const ctx = {
    document,
    HTMLInputElement,
    Event: class {},
    setInterval: (fn) => ((tick = fn), 1),
    clearInterval: () => {},
    setTimeout: (fn) => fn(),
    Date,
  };
  ctx.window = ctx;
  return {
    el,
    run: (code) => vm.runInNewContext(code, ctx),
    tick: () => tick(),
    report: () => ctx.__tenantHop.report(),
    get value() {
      return (e) => e._v;
    },
  };
}

test('sign-in script: reports when Microsoft rejects the saved password', () => {
  const page = fakePage();
  const email = page.el({ name: 'loginfmt', visible: true });
  const next = page.el({ tag: 'button', id: 'idSIButton9', visible: true });
  page.run(buildScript({ email: 'a@contoso.com', password: 'wrong' }));
  page.tick();
  assert.equal(email._v, 'a@contoso.com');
  assert.equal(next.clicked, 1);

  email.visible = false;
  const pw = page.el({ name: 'passwd', visible: true });
  page.tick();
  assert.equal(pw._v, 'wrong');
  assert.equal(page.report().pwRejected, false, 'no error yet');

  page.el({ id: 'passwordError', visible: true, textContent: 'Your account or password is incorrect.' });
  assert.equal(page.report().pwRejected, true);
});

test('sign-in script: a "password" alert also counts, other errors do not', () => {
  const page = fakePage();
  page.el({ name: 'loginfmt', visible: true });
  page.run(buildScript({ email: 'a@contoso.com', password: 'x' }));
  page.tick();
  page.el({ name: 'passwd', visible: true });
  page.tick();
  const alert = page.el({ role: 'alert', visible: true, textContent: "We couldn't find an account with that username." });
  assert.equal(page.report().pwRejected, false);
  alert.textContent = 'Your account or password is incorrect. If you don’t remember your password, reset it now.';
  assert.equal(page.report().pwRejected, true);
});

test('sign-in script: passkey accounts never get a password typed and go to the passkey option', () => {
  const page = fakePage();
  const email = page.el({ name: 'loginfmt', visible: true });
  page.el({ tag: 'button', id: 'idSIButton9', visible: true });
  page.run(buildScript({ email: 'bg@contoso.com', password: '', passkey: true }));
  page.tick();
  assert.equal(email._v, 'bg@contoso.com');

  email.visible = false;
  const pw = page.el({ name: 'passwd', visible: true });
  const forgot = page.el({ tag: 'a', visible: true, textContent: 'Forgot my password' });
  const fido = page.el({ tag: 'a', visible: true, textContent: 'Use your face, fingerprint, PIN or security key instead' });
  page.tick();
  page.tick();
  assert.equal(fido.clicked, 1, 'pressed once, not again on later checks');
  assert.equal(forgot.clicked, 0);
  assert.equal(pw._v, '');
  assert.equal(page.report().pwRejected, false);
});

test('sign-in script: password accounts ignore the passkey link', () => {
  const page = fakePage();
  page.el({ name: 'passwd', visible: true });
  const fido = page.el({ tag: 'a', visible: true, textContent: 'Sign in with a passkey' });
  page.run(buildScript({ email: 'a@c.com', password: 'pw' }));
  page.tick();
  assert.equal(fido.clicked, 0);
});

// ---------------------------------------------------------------- health summary

test('health summary: Secure Score, soonest renewal, trial and mail checks', () => {
  const now = Date.UTC(2026, 11, 1);
  const d = {
    generatedAt: now,
    secureScore: { current: 41.25, max: 100 },
    licences: [
      { name: 'Business Premium', free: false, nextDate: now + 40 * DAY },
      { name: 'Exchange Plan 1', free: false, nextDate: now + 12 * DAY },
      { name: 'Teams Exploratory', free: false, trial: true, nextDate: now + 5 * DAY },
      { name: 'Power BI (free)', free: true, nextDate: now + 2 * DAY },
      { name: 'Old thing', free: false, nextDate: now - 60 * DAY },
      { name: 'Visio', free: false, subStatus: 'Expired' },
      { name: 'Project Plan 3', free: false, subStatus: 'Warning', status: 'Warning' },
    ],
    mailChecks: [
      { domain: 'contoso.com', status: 'FIX' },
      { domain: 'contoso.co.uk', status: 'WARN' },
      { domain: 'fabrikam.com', status: 'OK' },
    ],
  };
  const h = healthSummary(d);
  assert.deepEqual(h.score, { current: 41.3, max: 100, pct: 41 });
  assert.deepEqual(h.renewal, { at: now + 12 * DAY, name: 'Exchange Plan 1', trial: false }, 'soonest paid one, free and past ones ignored');
  assert.deepEqual(h.trial, { at: now + 5 * DAY, name: 'Teams Exploratory', trial: true });
  assert.deepEqual(h.expired, ['Visio']);
  assert.deepEqual(h.lapsing, ['Project Plan 3'], 'grace period, not renewed');
  assert.deepEqual(h.mail, { domains: 3, fix: 1, warn: 1, ok: 1, error: 0, fixDomains: ['contoso.com'] });

  const bare = healthSummary({ generatedAt: now, secureScore: null, licences: [], mailChecks: [] });
  assert.equal(bare.score, null);
  assert.equal(bare.renewal, null);
  assert.equal(bare.mail, null, 'no DNS checks: no mail badge');
});

// ---------------------------------------------------------------- find a person

test('find a person: results carry the Entra user id', () => {
  const snap = {
    users: [{ id: '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11', name: 'Ben Hall', upn: 'ben@contoso.com', mail: 'ben.hall@contoso.com', enabled: true, guest: false }],
    mailboxes: [{ name: 'Info', address: 'info@contoso.com', type: 'Shared' }],
    contacts: [{ name: 'Benedict (accountant)', address: 'ben@accounts.co.uk' }],
  };
  const hits = findIn(snap, 'ben');
  assert.equal(hits[0].id, '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11');
  assert.equal(hits.find((h) => h.kind === 'Contact').id, undefined);
});

test('find a person: users open in Entra, mailboxes and contacts in Exchange', () => {
  const id = '9F3C2A1E-77B0-4C1D-8A52-1E0F4D7B0A11';
  const user = userPageFor({ kind: 'User', id });
  assert.equal(user.url, `https://entra.microsoft.com/#view/Microsoft_AAD_UsersAndTenants/UserProfileMenuBlade/~/overview/userId/${id.toLowerCase()}`);
  assert.equal(user.copy, false);
  assert.match(userPageFor({ kind: 'Guest', id }).url, /entra\.microsoft\.com/);
  assert.match(userPageFor({ kind: 'User (blocked)', id }).url, /userId/);

  const shared = userPageFor({ kind: 'Shared mailbox' });
  assert.equal(shared.url, 'https://admin.exchange.microsoft.com/#/mailboxes');
  assert.equal(shared.copy, true, 'address goes on the clipboard for the search box');
  assert.equal(userPageFor({ kind: 'Room mailbox' }).url, 'https://admin.exchange.microsoft.com/#/mailboxes');
  assert.equal(userPageFor({ kind: 'Contact' }).url, 'https://admin.exchange.microsoft.com/#/contacts');

  // No usable id (or something odd in it): the user list, never a made-up address.
  const odd = userPageFor({ kind: 'User', id: '../../evil' });
  assert.match(odd.url, /AllUsers$/);
  assert.equal(odd.copy, true);
});

// ---------------------------------------------------------------- Bitwarden

test('import: a Bitwarden CSV export brings in its logins only', () => {
  const { v } = newVault();
  const csv = [
    'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
    'Tenants,1,login,Contoso Ltd,Call Sam first,,0,https://login.microsoftonline.com/,admin@contoso.onmicrosoft.com,pw-contoso,',
    'Tenants,,login,Fabrikam,,,0,https://www.fabrikam.com/login,it@fabrikam.com,pw-fab,JBSWY3DPEHPK3PXP',
    'Tenants,,login,Northwind,,,0,androidapp://com.microsoft.office.outlook,admin@northwind.com,pw-nw,',
    'Personal,,note,Wifi code,the code is 1234,,0,,,,',
    'Personal,,card,Visa,,,0,,,,',
  ].join('\n');
  assert.deepEqual(v.import(csv), { added: 3, skipped: 0, updated: 0 });
  const [contoso, fab, nw] = v.list().map((t) => v.get(t.id)).sort((a, b) => a.name.localeCompare(b.name));
  assert.equal(nw.domain, '', 'a phone app address is not a domain');
  assert.equal(contoso.name, 'Contoso Ltd');
  assert.equal(contoso.email, 'admin@contoso.onmicrosoft.com');
  assert.equal(contoso.password, 'pw-contoso');
  assert.equal(contoso.domain, '', "Microsoft's sign-in page is not the tenant's domain");
  assert.deepEqual(contoso.tags, ['Tenants'], 'the Bitwarden folder becomes a tag');
  assert.equal(contoso.favourite, true);
  assert.equal(contoso.notes, 'Call Sam first');
  assert.equal(fab.domain, 'fabrikam.com');
  assert.equal(fab.accounts[0].pwExact, false, "Bitwarden doesn't say how old the password is");
});

test('import: importing again fills in tenants that came in without a login', () => {
  const { v } = newVault();
  // What 1.5.1 made of a Bitwarden file: names, notes and tags, but no logins.
  const first = v.add({ name: 'Contoso Ltd', notes: 'Call Sam first', tags: 'Tenants', domain: 'contoso.com' });
  v.add({ name: 'Already Fine', email: 'a@fine.com', password: 'x' });
  const csv = [
    'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
    'Clients,,login,Contoso Ltd,different note,,0,,admin@contoso.onmicrosoft.com,pw-contoso,',
    'Clients,,login,already fine,,,0,,b@fine.com,y,',
    'Clients,,login,New One,,,0,,new@new.com,z,',
  ].join('\n');
  assert.deepEqual(v.import(csv), { added: 2, skipped: 0, updated: 1 });
  const c1 = v.get(first.id);
  assert.equal(c1.email, 'admin@contoso.onmicrosoft.com');
  assert.equal(c1.accounts[0].password, 'pw-contoso');
  assert.equal(c1.notes, 'Call Sam first', 'what was there stays');
  assert.equal(c1.domain, 'contoso.com');
  assert.equal(v.list().length, 4, 'no second Contoso; a tenant that already had a login is left alone');
  assert.deepEqual(v.import(csv), { added: 0, skipped: 3, updated: 0 }, 'a third import changes nothing');
});

test('import: a Bitwarden .json export works too; its encrypted kinds say so', () => {
  const { v } = newVault();
  const json = JSON.stringify({
    encrypted: false,
    folders: [{ id: 'f1', name: 'Tenants' }],
    items: [
      { type: 1, name: 'Contoso Ltd', notes: 'n1', favorite: true, folderId: 'f1', login: { username: 'admin@contoso.com', password: 'pw1', uris: [{ uri: 'https://admin.microsoft.com' }, { uri: 'https://contoso.com' }] } },
      { type: 2, name: 'A secure note', notes: 'secret', folderId: null, secureNote: { type: 0 } },
      { type: 3, name: 'Visa', card: {} },
    ],
  });
  assert.equal(Vault.detectFormat(json), 'bitwarden');
  assert.deepEqual(v.import(json), { added: 1, skipped: 0, updated: 0 });
  const t = v.get(v.list()[0].id);
  assert.deepEqual([t.name, t.email, t.password, t.domain, t.notes, t.favourite], ['Contoso Ltd', 'admin@contoso.com', 'pw1', 'contoso.com', 'n1', true]);
  assert.deepEqual(t.tags, ['Tenants']);

  const locked = JSON.stringify({ encrypted: true, encKeyValidation_DO_NOT_EDIT: 'x', folders: [], items: [{ type: 1, name: '2.abc', login: {} }] });
  assert.throws(() => v.import(locked), /BITWARDEN_ENCRYPTED/);
  const pwLocked = JSON.stringify({ encrypted: true, passwordProtected: true, salt: 'x', data: 'y' });
  assert.equal(Vault.detectFormat(pwLocked), 'bitwarden-encrypted');
  assert.throws(() => v.import(pwLocked), /BITWARDEN_ENCRYPTED/);
});

test('import: a spreadsheet with its own "type" column keeps every row', () => {
  const { v } = newVault();
  const csv = 'name,email,password,type\nContoso,a@c.com,p,Customer\nFabrikam,b@f.com,q,Partner\n';
  assert.deepEqual(v.import(csv), { added: 2, skipped: 0, updated: 0 });
});

// ---------------------------------------------------------------- 1.6: the right tenant

const { checkTenant } = require('../src/report/tenantcheck');

test('report: the organisation signed in to must be the tenant asked for', () => {
  const contoso = '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11';
  const msp = '11111111-2222-3333-4444-555555555555';
  // Saved tenant ID: must match.
  assert.deepEqual(checkTenant({ savedTenantId: contoso, tokenTid: contoso.toUpperCase() }), { ok: true, tenantId: contoso });
  const wrong = checkTenant({ savedTenantId: contoso, tokenTid: msp, orgId: msp, orgName: 'Our MSP Ltd' });
  assert.equal(wrong.ok, false);
  assert.match(wrong.why, /Our MSP Ltd/);
  // No tenant ID: one of its saved domains must be the organisation's.
  assert.deepEqual(checkTenant({ savedDomains: ['contoso.com'], tokenTid: contoso, orgId: contoso, orgDomains: ['Contoso.com', 'contoso.onmicrosoft.com'] }), { ok: true, tenantId: contoso });
  assert.equal(checkTenant({ savedDomains: ['contoso.com'], orgId: msp, orgName: 'Our MSP Ltd', orgDomains: ['ourmsp.com'] }).ok, false);
  // Nothing saved to compare with: allowed (the report names the organisation it read).
  assert.equal(checkTenant({ tokenTid: msp, orgId: msp, orgDomains: ['ourmsp.com'] }).ok, true);
});

test("a shared admin email domain can't identify a tenant", () => {
  const { cannotIdentify } = require('../src/report/tenantcheck');
  const msp = (id, name) => ({ id, name, tenantId: '', domain: '', otherDomains: [], email: 'me@ourmsp.com', accounts: [{ email: 'me@ourmsp.com' }] });
  const a = msp('a', 'Client A');
  const b = msp('b', 'Client B');
  assert.match(cannotIdentify(a, [a, b]), /ourmsp\.com/);
  assert.equal(cannotIdentify(a, [a]), '', 'only tenant using it: its own domain');
  assert.equal(cannotIdentify({ ...a, domain: 'clienta.com' }, [a, b]), '', 'a saved domain identifies it');
  assert.equal(cannotIdentify({ ...a, tenantId: '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11' }, [a, b]), '');
  const own = { ...a, email: 'admin@clienta.onmicrosoft.com', accounts: [{ email: 'admin@clienta.onmicrosoft.com' }] };
  assert.equal(cannotIdentify(own, [own, b]), '', '.onmicrosoft.com is always the tenant\'s own');
});
