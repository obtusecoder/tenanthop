'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { recorder, replay } = require('../src/report/replay');
const { collect } = require('../src/report/collect');
const { render, summary } = require('../src/report/render');
const { snapshotOf } = require('../src/report/changes');
const { clients, NOW } = require('./report-fixture');

test('a report built again from its saved answers is the same report', async () => {
  const c = clients();
  const rec = recorder(c);
  const d1 = await collect(rec.clients, { now: NOW });
  rec.tape.exchange = !!c.exchange;
  // Saved as JSON, as on disk.
  const tape = JSON.parse(JSON.stringify(rec.tape));
  const d2 = await collect(replay(tape), { now: NOW });
  assert.deepEqual(JSON.parse(JSON.stringify(summary(d2))), JSON.parse(JSON.stringify(summary(d1))));
  assert.deepEqual(snapshotOf(d2), snapshotOf(d1));
  assert.equal(render(d2, { tenantName: 'X', adminUpn: 'a' }), render(d1, { tenantName: 'X', adminUpn: 'a' }));
});

test("errors are replayed as they were; parts added later are noted, not failures", async () => {
  const c = clients();
  const rec = recorder(c);
  await collect(rec.clients, { now: NOW });
  const tape = JSON.parse(JSON.stringify(rec.tape));
  // Pretend this report was made before Mail flow rules were read.
  for (const k of Object.keys(tape.calls)) if (k.includes('Get-TransportRule')) delete tape.calls[k];
  const d = await collect(replay(tape), { now: NOW });
  assert.equal(d.noteKinds.mailflow, 'info');
  assert.match(d.notes.mailflow, /after this report was made/);
});

test('report store: answers kept with a report, rebuilt in place, index kept up to date', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const crypto = require('crypto');
  const { ReportStore } = require('../src/report/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'th-store-'));
  const key = crypto.randomBytes(32);
  const store = new ReportStore(dir, () => key);
  const a = store.save({ tenantId: 't1', tenantName: 'A', html: '<p>one</p>', summary: { n: 1 }, createdAt: 1000, data: { v: 1, calls: { x: { ok: 1 } } }, builtWith: '2.1.4' });
  assert.ok(a.hasData);
  assert.deepEqual(store.data(a.id), { v: 1, calls: { x: { ok: 1 } } });
  assert.equal(store.list().length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'index.json')), 'index written');
  // Rebuilt in place: same id, new page and details, answers kept.
  const b = store.save({ id: a.id, tenantId: 't1', tenantName: 'A', html: '<p>two</p>', summary: { n: 2 }, createdAt: 1000, builtWith: '2.2.0', rebuilt: 5 });
  assert.equal(b.id, a.id);
  assert.ok(b.hasData);
  const [m] = store.list();
  assert.equal(m.summary.n, 2);
  assert.equal(m.builtWith, '2.2.0');
  assert.equal(store.read(a.id), '<p>two</p>');
  // A fresh store (app restarted) reads the index.
  const again = new ReportStore(dir, () => key);
  assert.equal(again.list()[0].summary.n, 2);
  // Before a time, for comparing.
  store.save({ tenantId: 't1', tenantName: 'A', html: 'x', createdAt: 500, snapshot: { v: 1 } });
  assert.equal(store.snapshotBefore('t1', 1000).meta.createdAt, 500);
  store.remove(a.id);
  assert.ok(!fs.existsSync(path.join(dir, `${a.id}.data`)));
  assert.equal(store.list().length, 1);
});

test('group member counts: asked 20 at a time, and one by one when the batch has no answer', async () => {
  const c = clients();
  let batches = 0;
  c.graph.batch = async (paths) => {
    batches++;
    return paths.map((p) => (p.includes('g1') ? { status: 200, body: 7 } : p.includes('g2') ? { status: 200, body: Buffer.from('5').toString('base64') } : { status: 429, body: null }));
  };
  const d = await collect(c, { now: NOW });
  const by = Object.fromEntries(d.groups.map((g) => [g.id, g.members]));
  assert.equal(batches, 1);
  assert.equal(by.g1, 7);
  assert.equal(by.g2, 5, 'base64 answer');
  assert.equal(by.g3, 2, 'asked again on its own');
});
