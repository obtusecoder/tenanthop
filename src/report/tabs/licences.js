'use strict';
// Tenant report: the Licences and Billing tabs: licences, subscriptions, renewals and who pays.

const { DAY, bar, cell, date, esc, facts, note, num, plural, table, tag } = require('../html');

function licenceTable(list, id, filter = true, now = Date.now()) {
  const hasDates = list.some((l) => l.nextDate !== undefined);
  const status = (l) => {
    if (l.subStatus === 'Replaced') return `<span class="mute" title="Its subscription ended, but everyone who has it also has another licence in use (${esc((l.replacedBy || []).join(', '))}). Microsoft deletes it in time; you can also remove it from those users.">Ended, users have another licence</span>`;
    if (l.subStatus === 'Expired') return tag(l.stranded ? `Expired: ${l.stranded} user${l.stranded === 1 ? '' : 's'} with no other licence` : 'Expired', 'bad');
    if (l.subStatus === 'Warning') return tag('Expired, still working for now', 'warn');
    if (l.warning) return tag(`${l.warning} expiring`, 'warn');
    if (l.suspended) return tag(`${l.suspended} suspended`, 'bad');
    if (l.trial) return tag('Trial');
    const over = l.used > l.total && l.total > 0 ? tag(`${l.used - l.total} more assigned than owned`, 'warn') : '';
    if (l.oldSeats) return `<span class="mute" title="Microsoft keeps an ended subscription for a while before deleting it. These seats were on it: they aren't in use and aren't charged.">Active (${plural(l.oldSeats, 'seat')} on a subscription that ended)</span>${over ? `<br>${over}` : ''}`;
    if (over) return over;
    return /Enabled/i.test(l.status) || !l.status ? '' : tag(l.status, 'warn');
  };
  // Every date the licence renews on (subscriptions in use), with the seats renewing that day.
  const renews = (l) => {
    if (!l.nextDate || l.subStatus === 'Replaced') return cell('', 0);
    const byDay = new Map();
    for (const x of (l.subs || []).filter((y) => !y.ended && y.next)) {
      const k = new Date(x.next).toDateString();
      const e = byDay.get(k) || { at: x.next, seats: 0 };
      e.seats += x.seats;
      byDay.set(k, e);
    }
    const days = [...byDay.values()].sort((a, b) => a.at - b.at);
    const line = (at, seats) => `<span class="nw${at - now <= 30 * DAY ? ' warn-t' : ''}">${esc(date(at))}</span>${seats != null ? ` <span class="dim">${plural(seats, 'seat')}</span>` : ''}`;
    if (days.length <= 1) return cell(line(l.nextDate, null), l.nextDate);
    return cell(`<span class="dates">${days.map((x) => line(x.at, x.seats)).join('<br>')}</span>`, l.nextDate);
  };
  return table(
    id,
    [
      { label: 'Licence', wide: true },
      { label: 'Assigned', num: true },
      { label: 'Owned', num: true },
      { label: '', tight: true },
      { label: 'Spare', num: true },
      ...(hasDates ? [{ label: 'Renews or ends' }] : []),
      { label: 'Status' },
    ],
    list.map((l) => [
      cell(`${esc(l.name)}${l.name !== l.code ? `<span class="sub">${esc(l.code)}</span>` : ''}`, l.name.toLowerCase()),
      cell(num(l.used), l.used),
      cell(num(l.total), l.total),
      cell(bar(l.used, l.total), l.total ? l.used / l.total : 0),
      cell(l.total - l.used > 0 && !l.free ? `<b>${num(l.total - l.used)}</b>` : num(Math.max(0, l.total - l.used)), l.total - l.used),
      ...(hasDates ? [renews(l)] : []),
      cell(status(l), l.subStatus || l.status),
    ]),
    { filter }
  );
}

// "renew by 3 Mar 2027" after a domain, from the public registries, if it's the registered name.
function domainRenewal(d, name) {
  const x = (d.domainExpiry || []).find((e) => e.domain === String(name).toLowerCase());
  if (!x || !x.expires) return '';
  const now = d.generatedAt || Date.now();
  const soon = x.expires < now + 60 * DAY;
  return ` <span class="${soon ? 'warn-t' : 'dim'}">${x.expires < now ? 'ran out' : 'renew by'} ${esc(date(x.expires))}${x.registrar ? `, ${esc(x.registrar)}` : ''}</span>`;
}

function licences(d) {
  return `${note(d, 'licences', 'renewals')}${licenceTable(d.licences, 'lic', true, d.generatedAt)}
    <p class="lead small">Renews or ends: when each licence's subscriptions renew, or end (a trial, or one set not to renew), and how many seats that covers. Every subscription, including ended ones, is listed below. Who pays and auto-renew are on the Billing tab.</p>
    ${subscriptionTable(d)}`;
}

// The Billing tab: who's billed, the card, and each active subscription with auto-renew.
function billing(d) {
  if (!d.billing && !d.notes.billing) return '<p class="note">This report is from before TenantHop read billing. Run a new report to see it.</p>';
  return billingPart(d, false);
}

const cardLine = (c) => {
  const name = [c.brand || (/card/i.test(c.kind) ? 'Card' : c.kind || 'Payment method'), c.last4 ? `ending ${c.last4}` : ''].filter(Boolean).join(' ');
  return `${esc(name)}${c.expires ? ` <span class="dim">expires ${esc(c.expires)}</span>` : ''}${c.holder ? ` <span class="dim">${esc(c.holder)}</span>` : ''}`;
};

// Who's billed, how they pay and whether each subscription renews by itself.
const ACTIVE_BILLING = (x) => !/^(deleted|cancelled|canceled|expired|disabled|suspended|failed)$/i.test(x.status || '');

function billingPart(d, heading = true) {
  const b = d.billing;
  const h = heading ? '<h3 class="subhead">Billing</h3>' : '';
  if (!b) return d.notes.billing ? `${h}${note(d, 'billing')}` : '';
  const now = d.generatedAt || Date.now();
  const profiles = b.profiles || [];
  const accounts = (b.accounts || []).filter((a) => /MicrosoftCustomerAgreement/i.test(a.agreement));
  const subs = (b.subs || []).filter(ACTIVE_BILLING).sort((x, y) => (x.termEnd || Infinity) - (y.termEnd || Infinity));
  const cardsOf = (p) => (p && p.cards.length ? p.cards.map(cardLine).join('<br>') : `<span class="dim">${esc((p && p.cardsWhy) || 'No card saved (pays by invoice or bank transfer)')}</span>`);
  const profileOf = (x) => profiles.find((p) => p.id && p.id === x.profileId) || profiles.find((p) => p.name === x.profile) || (profiles.length === 1 ? profiles[0] : null);
  const renew = (x) => (x.autoRenew === true ? 'On' : x.autoRenew === false ? tag('Off: ends on this date', 'warn') : '<span class="dim">Not given</span>');
  // One account and one billing profile (the usual case): its details once, above the list.
  const one = profiles.length <= 1 ? profiles[0] : null;
  const head = one
    ? facts([
        ['Billing account', esc((accounts[0] && (accounts[0].name || accounts[0].soldTo)) || one.name)],
        ['Billed to', `${esc(one.billTo || '')}${one.email ? ` <span class="dim">${esc(one.email)}</span>` : ''}`],
        ['Pays with', cardsOf(one)],
      ])
    : accounts.length
      ? facts([['Billing account', esc(accounts.map((a) => a.name || a.soldTo).join(', '))]])
      : '';
  const many = !one && profiles.length > 1;
  return `${h}
    ${b.why ? `<p class="note">${esc(b.why)}</p>` : ''}
    ${head}
    ${subs.length
      ? table(
          'billsubs',
          [{ label: 'Subscription', wide: true }, { label: 'Seats', num: true }, { label: 'Renews or ends' }, { label: 'Auto-renew' }, ...(many ? [{ label: 'Billed to' }, { label: 'Pays with' }] : [])],
          subs.map((x) => {
            const p = many ? profileOf(x) : null;
            return [
              cell(esc(x.name), x.name.toLowerCase()),
              cell(x.seats == null ? '' : num(x.seats), x.seats || 0),
              cell(x.termEnd ? `<span class="nw${x.termEnd - now <= 30 * DAY ? ' warn-t' : ''}">${esc(date(x.termEnd))}</span>` : '<span class="dim">Not given</span>', x.termEnd || 0),
              cell(renew(x), x.autoRenew === false ? 'a' : x.autoRenew ? 'b' : 'c'),
              ...(many ? [cell(esc((p && (p.billTo || p.name)) || x.profile || ''), ((p && p.billTo) || x.profile || '').toLowerCase()), cell(cardsOf(p), p ? p.cards.map((c) => c.last4).join(',') : '')] : []),
            ];
          }),
          { filter: subs.length > 8 }
        )
      : !b.why
        ? '<p class="note">No active subscriptions on this billing account.</p>'
        : ''}`;
}

// Every subscription behind each licence. Buying a seat often makes a new subscription with its
// own 12-month term, so one licence can renew on several dates.
function subscriptionTable(d) {
  const now = d.generatedAt || Date.now();
  const rows = [];
  for (const l of d.licences || []) {
    if (l.free && !l.trial) continue;
    for (const x of l.subs || []) rows.push({ l, x });
  }
  if (!rows.length) return '';
  const many = (d.licences || []).filter((l) => (l.subs || []).filter((x) => !x.ended).length > 1).length;
  const state = (x) => {
    if (x.ended) return `<span class="mute" title="Microsoft says: ${esc(x.status)}. It wasn\'t renewed, or was cancelled. Microsoft deletes it later.">Ended</span>`;
    if (/warning/i.test(x.status)) return tag('Not renewed, still working for now', 'warn');
    if (x.trial) return tag('Trial');
    return '<span class="mute">Active</span>';
  };
  return `<h3 class="subhead">Subscriptions and their dates</h3>
    ${many ? `<p class="lead small">${many} licence${many === 1 ? ' is' : 's are'} split over several subscriptions, each renewing on its own date. To keep future seats renewing together, add them to an existing subscription (Billing, Your products, the licence, Buy licenses) instead of buying the licence again.</p>` : ''}
    ${table(
      'subs',
      [{ label: 'Licence', wide: true }, { label: 'Seats', num: true }, { label: 'Bought' }, { label: 'Renews or ends' }, { label: 'Status' }],
      rows.map(({ l, x }) => [
        cell(esc(l.name), `${l.name.toLowerCase()}|${x.ended ? 1 : 0}|${x.next || 0}`),
        cell(num(x.seats), x.seats),
        cell(x.created ? esc(date(x.created)) : '<span class="dim">Not given</span>', x.created || 0),
        cell(x.next ? `<span class="nw${!x.ended && x.next - now <= 30 * DAY ? ' warn-t' : ''}">${esc(date(x.next))}</span>` : '<span class="dim">Not given</span>', x.next || 0),
        cell(state(x), x.ended ? 'b' : 'a'),
      ]),
      { filter: rows.length > 8 }
    )}`;
}

module.exports = { ACTIVE_BILLING, billing, domainRenewal, licenceTable, licences };
