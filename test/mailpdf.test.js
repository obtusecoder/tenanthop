'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const mc = require('../src/mailcheck');
const { renderMailPdf } = require('../src/report/mailpdf');
const { fakeDns } = require('./mailcheck-fixture');

async function check(domains, failing = []) {
  const dns = fakeDns({ failing });
  const results = [];
  for (const d of domains) results.push(await mc.checkDomain(d, dns));
  return { results, source: { from: 'tenant', name: 'Contoso <Ltd>' }, checkedAt: Date.UTC(2026, 11, 14, 9, 40) };
}

test('mail PDF: each record to add or change, with its type, name and value', async () => {
  const c = await check(['doors.co.uk', 'messy.com']);
  const html = renderMailPdf(c, { by: 'Northside IT' });
  assert.match(html, /<h1>DNS changes for Contoso &lt;Ltd&gt;<\/h1>/, 'tenant name, escaped');
  assert.match(html, /Prepared by Northside IT/);
  for (const d of ['doors.co.uk', 'messy.com']) assert.match(html, new RegExp(`<h2>${d.replace('.', '\\.')}</h2>`));
  // Every DNS change mail check found is in the PDF, with its value.
  for (const r of c.results)
    for (const a of r.actions.filter((x) => x.change)) {
      assert.ok(html.includes(`<code>${a.change.type}</code>`), `type ${a.change.type}`);
      const v = a.change.value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      assert.ok(html.includes(v), `value for ${r.domain}: ${a.change.value}`);
    }
  assert.match(html, /DNS record/, 'the lead says how many records');
  assert.match(html, /full name: (selector\d\._domainkey|_dmarc)\.(messy\.com|doors\.co\.uk)/, 'name as most DNS hosts want it, and in full');
  assert.doesNotMatch(html, /<script/i);
});

test('mail PDF: domains with nothing to change and ones that could not be checked are listed', async () => {
  const c = await check(['good.com', 'gsuite.com', 'doors.co.uk'], ['doors.co.uk']);
  const html = renderMailPdf(c);
  assert.match(html, /Nothing to change:<\/b> [^<]*gsuite\.com/);
  assert.match(html, /Couldn't be checked:<\/b> doors\.co\.uk/);
  assert.doesNotMatch(html, /Prepared by/, 'no company name set: no "Prepared by"');
});

test('mail PDF: everything fine', async () => {
  const c = await check(['gsuite.com']);
  assert.match(renderMailPdf(c), /Nothing needs changing\./);
});

test('mail PDF: odd input from the window is escaped, not run', () => {
  const html = renderMailPdf({
    results: [{ domain: '<img src=x onerror=alert(1)>', status: 'FIX', actions: [{ level: 'fix', problem: '<script>x</script>', change: { action: 'ADD', type: 'TXT', host: '"><b>', value: '</code><script>' }, how: '', steps: ['<i>'] }] }],
    source: {},
    checkedAt: 0,
  }, { logo: 'javascript:alert(1)' });
  assert.doesNotMatch(html, /<script|<img|onerror=alert\(1\)>|javascript:/i);
});
