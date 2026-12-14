'use strict';
// Mail check results as a PDF to send to whoever manages the DNS: for each domain, the
// records to add or change (type, name, value), why, and any steps in an admin centre.
// Plain HTML with no scripts; main prints it with htmlToPdf.

const { plural } = require('../words');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const str = (s, max = 4000) => String(s == null ? '' : s).slice(0, max);
const when = (t) =>
  new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const LEVEL = { fix: ['Must fix', 'bad'], recommended: ['Recommended', 'warn'], note: ['Note', 'note'] };
const VERB = { ADD: (t) => `Add a new ${t} record`, REPLACE: (t) => `Change the existing ${t} record to this`, REVIEW: (t) => `Edit the ${t} record, starting from this` };

// One DNS record to type in, with the name as most DNS hosts want it and as a full name.
function record(c, domain) {
  const type = str(c.type, 20);
  const host = str(c.host, 300);
  const full = host === '@' ? domain : `${host}.${domain}`;
  const verb = (VERB[c.action] || VERB.ADD)(type);
  const name =
    host === '@'
      ? `<code>@</code> <span class="m">(the domain itself; some DNS hosts want the name left blank)</span>`
      : `<code>${esc(host)}</code> <span class="m">(full name: ${esc(full)})</span>`;
  return `<p class="verb">${esc(verb)}:</p>
    <table class="rec"><tr><th>Type</th><td><code>${esc(type)}</code></td></tr>
    <tr><th>Name</th><td>${name}</td></tr>
    <tr><th>${type === 'CNAME' ? 'Value (points to)' : 'Value'}</th><td><code class="v">${esc(str(c.value))}</code></td></tr>
    <tr><th>TTL</th><td><span class="m">Leave as it is, or 1 hour (3600)</span></td></tr></table>`;
}

/**
 * @param {{ results: Array, source?: {from, name}, checkedAt?: number }} check  what Mail check returned
 * @param {{ by?: string, logo?: string }} opts  your company's name and logo (Settings, Your company)
 */
function renderMailPdf(check, { by = '', logo = '' } = {}) {
  const results = (Array.isArray(check && check.results) ? check.results : []).slice(0, 50);
  const source = (check && check.source) || {};
  const checkedAt = Number(check && check.checkedAt) || Date.now();
  const forWho = source.from === 'tenant' && source.name ? str(source.name, 200) : '';
  const withChanges = results.filter((r) => r.status !== 'ERROR' && (r.actions || []).length);
  const fine = results
    .filter((r) => r.status === 'OK' && !(r.actions || []).length)
    .map((r) => `${str(r.domain, 253)}${r.dkim && r.dkim.checked === false ? ` (DKIM not checked: mail goes through ${r.mailHost ? str(r.mailHost, 253) : 'another provider'}, not Microsoft 365)` : ''}`);
  const failed = results.filter((r) => r.status === 'ERROR');
  const records = withChanges.reduce((n, r) => n + (r.actions || []).filter((a) => a.change).length, 0);

  const domainPart = (r) => {
    const domain = str(r.domain, 253);
    const acts = (r.actions || []).slice(0, 30);
    return `<section class="dom"><h2>${esc(domain)}</h2><ol class="acts">${acts
      .map((a) => {
        const [label, kind] = LEVEL[a.level] || LEVEL.note;
        const steps = (a.steps || []).slice(0, 12);
        return `<li class="act"><p class="prob"><span class="st ${kind}">${esc(label)}</span> ${esc(str(a.problem))}</p>
          ${a.change ? record(a.change, domain) : ''}
          ${a.how ? `<p class="how">${esc(str(a.how))}</p>` : ''}
          ${steps.length ? `<ol class="steps">${steps.map((s) => `<li>${esc(str(s, 600))}</li>`).join('')}</ol>` : ''}</li>`;
      })
      .join('')}</ol></section>`;
  };

  const domainsWord = (n) => `${plural(n, 'domain')}`;
  const lead = withChanges.length
    ? `Mail check looked at SPF, DKIM, DMARC and MX for ${domainsWord(results.length)}. ${records ? `There ${records === 1 ? 'is 1 DNS record' : `are ${records} DNS records`} to add or change, made where each domain's DNS is managed (usually the registrar or DNS host).` : 'Nothing needs adding to DNS, but there are settings to change.'} New and changed records can take a while to be seen everywhere, depending on their TTL.`
    : `Mail check looked at SPF, DKIM, DMARC and MX for ${domainsWord(results.length)}. Nothing needs changing.`;

  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>DNS changes${forWho ? ` for ${esc(forWho)}` : ''}</title>
<style>
@page{size:A4;margin:16mm 15mm}
:root{--text:#1f2428;--mute:#5d646b;--line:#d6dadd;--warn:#8a6d2c;--bad:#a4473f;--code:#f3f4f5}
*{box-sizing:border-box}
body{margin:0;font:10.5pt/1.5 "Segoe UI",system-ui,-apple-system,sans-serif;color:var(--text);background:#fff}
header{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;border-bottom:2px solid var(--text);padding-bottom:8px;margin-bottom:14px}
header img{max-height:48px;max-width:180px;object-fit:contain}
h1{font-size:20pt;font-weight:600;margin:0;letter-spacing:-.01em}
header p{margin:2px 0 0;color:var(--mute)}
.lead{margin:0 0 6px}
h2{font-size:13pt;font-weight:600;margin:20px 0 6px;padding-bottom:4px;border-bottom:1px solid var(--line);break-after:avoid}
ol.acts{margin:0;padding-left:20px}
li.act{margin:0 0 14px;break-inside:avoid}
.prob{margin:0 0 4px}
.st{font-weight:600;margin-right:4px}
.st.bad{color:var(--bad)}.st.warn{color:var(--warn)}.st.note{color:var(--mute)}
.verb{margin:6px 0 2px;font-weight:600}
table.rec{border-collapse:collapse;width:100%;margin:0 0 4px}
table.rec th{width:120px;text-align:left;font-weight:600;color:var(--mute);font-size:9.5pt;padding:4px 8px 4px 0;vertical-align:top;border-bottom:1px solid var(--line)}
table.rec td{padding:4px 0;vertical-align:top;border-bottom:1px solid var(--line)}
code{font-family:Consolas,"Cascadia Mono",ui-monospace,monospace;font-size:9.5pt;background:var(--code);padding:1px 4px;border-radius:3px}
code.v{display:block;padding:4px 6px;word-break:break-all;white-space:pre-wrap}
.m{color:var(--mute);font-size:9.5pt}
.how{margin:4px 0 0;color:var(--mute);font-size:9.5pt}
ol.steps{margin:4px 0 0;padding-left:20px;font-size:9.5pt}
.other{margin-top:18px;font-size:9.5pt;color:var(--mute)}
footer{margin-top:24px;padding-top:6px;border-top:1px solid var(--line);color:var(--mute);font-size:8.5pt}
</style></head><body>
<header><div><h1>DNS changes${forWho ? ` for ${esc(forWho)}` : ''}</h1><p>Mail check, ${esc(when(checkedAt))}${by ? `. Prepared by ${esc(str(by, 200))}` : ''}</p></div>${/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(logo) ? `<img src="${logo}" alt="${esc(by)}" />` : ''}</header>
<p class="lead">${lead}</p>
${withChanges.map(domainPart).join('')}
${fine.length ? `<p class="other"><b>Nothing to change:</b> ${fine.map(esc).join(', ')}.</p>` : ''}
${failed.length ? `<p class="other"><b>Couldn't be checked:</b> ${failed.map((r) => `${esc(str(r.domain, 253))} (${esc(str(r.error, 300))})`).join('; ')}</p>` : ''}
<footer>The records were read from public DNS at the time shown above.</footer>
</body></html>`;
}

module.exports = { renderMailPdf };
