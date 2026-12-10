'use strict';
// Writes a generated PowerShell script for every job (signed in by TenantHop and not, one tenant
// and several), for test/ps/parse.ps1 to check they parse. Run in CI, where PowerShell is.
const fs = require('fs');
const path = require('path');
const ps = require('../../src/powershell');
const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const conn = { upn: 'admin@contoso.com', tenant: 'contoso.com', tid: '9f3c2a1e-77b0-4c1d-8a52-1e0f4d7b0a11', initial: 'contoso.onmicrosoft.com', org: 'contoso.onmicrosoft.com', spoAdmin: 'https://contoso-admin.sharepoint.com' };
let n = 0;
const SAMPLE = { username: 'jo.bloggs', domain: 'contoso.com', first: 'Jo', last: 'Bloggs' };
const fill = (t) => Object.fromEntries(t.inputs.map((i) => [i.name, i.kind === 'check' ? true : i.kind === 'choice' ? i.options[0][0] : i.kind === 'textarea' ? 'a@contoso.com' : SAMPLE[i.name] || 'someone@contoso.com']));
for (const t of ps.TASKS) {
  for (const env of ['', 'TH_0']) {
    try {
      fs.writeFileSync(path.join(out, `${t.id}${env ? '-signedin' : ''}.ps1`), ps.buildScript({ tenantName: "O'Brien Ltd", conn: { ...conn, env }, taskId: t.id, values: fill(t) }));
      n++;
    } catch (e) {
      console.log(`skipped ${t.id}: ${e.message}`);
    }
  }
  if (ps.canRunForMany(t)) {
    fs.writeFileSync(path.join(out, `${t.id}-many.ps1`), ps.buildBulkScript({ targets: [{ tenantName: 'A', conn: { ...conn, env: 'TH_0' } }, { tenantName: 'B', conn: { ...conn, partner: true } }], taskId: t.id, values: fill(t) }));
    n++;
  }
}
fs.writeFileSync(path.join(out, 'manual.ps1'), ps.buildScript({ tenantName: 'A', conn: { ...conn, env: 'TH_0' }, services: Object.keys(ps.SERVICES) }));
console.log(`${n + 1} scripts written`);
