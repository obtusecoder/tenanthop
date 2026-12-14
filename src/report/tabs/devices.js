'use strict';
// Tenant report: the Devices tab.

const { DAY, cell, date, esc, maybeWhen, note, table, tag, text } = require('../html');

function devices(d, now) {
  const stale = (ms) => ms && now - ms > 90 * DAY;
  return `${note(d, 'devices')}
    <section><h2>Devices in Entra ID <span class="dim">${d.devices.length}</span></h2>${table(
      'dev',
      [{ label: 'Name', wide: true }, { label: 'System' }, { label: 'Joined' }, { label: 'Compliant' }, { label: 'Last seen' }, { label: 'Registered' }],
      d.devices.map((x) => [
        cell(`${esc(x.name)}${x.enabled ? '' : ' ' + tag('Disabled')}`, x.name.toLowerCase()),
        cell(`${esc(x.os)} <span class="dim">${esc(x.osVersion)}</span>`, `${x.os} ${x.osVersion}`.toLowerCase()),
        text(x.join),
        cell(x.compliant == null ? '' : x.compliant ? 'Yes' : tag('No', 'warn'), x.compliant == null ? '' : Number(x.compliant)),
        cell(x.lastSeen ? `<span class="${stale(x.lastSeen) ? 'warn-t' : ''}">${esc(date(x.lastSeen))}</span>` : '', x.lastSeen || 0),
        maybeWhen(x.registered),
      ]),
      { empty: 'No devices.' }
    )}</section>
    <section><h2>Managed by Intune <span class="dim">${d.managedDevices.length}</span></h2>${note(d, 'intune')}${
      d.notes.intune
        ? ''
        : table(
            'intune',
            [{ label: 'Name', wide: true }, { label: 'User' }, { label: 'System' }, { label: 'Model' }, { label: 'Serial' }, { label: 'Compliance' }, { label: 'Last check-in' }],
            d.managedDevices.map((x) => [
              text(x.name),
              text(x.user),
              cell(`${esc(x.os)} <span class="dim">${esc(x.osVersion)}</span>`, x.os.toLowerCase()),
              text(x.model),
              cell(`<span class="mono">${esc(x.serial)}</span>`, x.serial),
              cell(x.compliance === 'compliant' ? 'Compliant' : x.compliance ? tag(x.compliance.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase()), x.compliance === 'noncompliant' ? 'bad' : 'warn') : '', x.compliance),
              cell(x.lastSync ? `<span class="${stale(x.lastSync) ? 'warn-t' : ''}">${esc(date(x.lastSync))}</span>` : '', x.lastSync || 0),
            ]),
            { empty: 'No devices are managed by Intune.' }
          )
    }</section>
    ${
      d.notes.exchange
        ? ''
        : `<section><h2>Phones and tablets using mail <span class="dim">${d.mobileDevices.length}</span></h2>${note(d, 'mobile')}${table(
            'mobile',
            [{ label: 'User', wide: true }, { label: 'Device' }, { label: 'System' }, { label: 'App' }, { label: 'Access' }, { label: 'First synced' }],
            d.mobileDevices.map((x) => [text(x.user), cell(`${esc(x.name)}${x.model && x.model !== x.name ? `<span class="sub">${esc(x.model)}</span>` : ''}`, x.name.toLowerCase()), text(x.os), text(x.app), cell(x.access === 'Allowed' ? '<span class="nw">Allowed</span>' : tag(x.access || 'Unknown', 'warn'), x.access), maybeWhen(x.firstSync)]),
            { empty: 'No phones or tablets.' }
          )}</section>`
    }`;
}

module.exports = { devices };
