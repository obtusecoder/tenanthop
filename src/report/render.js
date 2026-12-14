'use strict';
// Turns collected tenant data into one self-contained HTML page: no web fonts,
// no outside files, so a saved copy opens the same anywhere, offline.
// The parts it's built from: html.js, tabs/ (one file per report tab) and summary.js.

const { admins, contacts, groups, users } = require('./tabs/people');
const { billing, licences } = require('./tabs/licences');
const { date, dateTime, esc, missingParts } = require('./html');
const { devices } = require('./tabs/devices');
const { mail, mailboxes, recent } = require('./tabs/mail');
const { overview } = require('./tabs/overview');
const { summary, healthSummary, withChanges } = require('./summary');
const { scoreChart } = require('./tabs/security');
const { secureScoreTab } = require('./tabs/securescore');
const { caTab } = require('./tabs/access');
const { threatsTab } = require('./tabs/threats');
const { sharingTab } = require('./tabs/sharing');

// ------------------------------------------------------------------ page

const CSS = `
:root{--bg:#eceeef;--panel:#f8f9f9;--line:#d3d7da;--text:#23282d;--mute:#555c63;--dim:#656c73;--acc:#59626b;--good:#3f6b55;--warn:#6b592c;--bad:#a4473f;--tag:#e1e4e6;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0e1012;--panel:#131619;--line:#21262b;--text:#c3c9cf;--mute:#939ca5;--dim:#808992;--acc:#8d99a6;--good:#6e9c84;--warn:#a8925f;--bad:#c0675e;--tag:#1a1e22;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 "Segoe UI",Roboto,system-ui,-apple-system,sans-serif}
header{display:flex;align-items:flex-end;gap:24px;padding:20px 28px 0;flex-wrap:wrap}
header h1{margin:0;font-size:20px;font-weight:600;letter-spacing:-.01em}
header .meta{color:var(--mute);font-size:13px;margin-left:auto;text-align:right}
nav{display:flex;gap:2px;padding:14px 28px 0;border-bottom:1px solid var(--line);overflow-x:auto;position:sticky;top:0;background:var(--bg);z-index:2}
nav a{padding:8px 12px;color:var(--mute);text-decoration:none;border-bottom:2px solid transparent;white-space:nowrap}
nav a:hover{color:var(--text)}
nav a.on{color:var(--text);border-bottom-color:var(--acc)}
main{padding:20px 28px 48px}
.tab{display:none}.tab.on{display:block}
section{margin:0 0 28px}
h2{font-size:15px;font-weight:600;margin:0 0 10px}
h2 .dim{font-weight:400}
.dim{color:var(--dim)}.mono{font-family:Consolas,"Roboto Mono",monospace;font-size:13px}
.lead{color:var(--mute);margin:0 0 12px}
.mute{color:var(--mute)}
.fixlink{display:none;margin-left:8px;padding:1px 8px;border:1px solid var(--line);border-radius:4px;color:inherit;text-decoration:none;font-size:13px;white-space:nowrap}
#ss-todo,#ss-done{table-layout:fixed}#ss-todo th:nth-child(2),#ss-done th:nth-child(2){width:130px}#ss-todo th:nth-child(3),#ss-done th:nth-child(3){width:100px}#ss-todo th:nth-child(4),#ss-done th:nth-child(4){width:120px}#ss-todo th:nth-child(5),#ss-done th:nth-child(5){width:330px}
details.done>summary{cursor:pointer;list-style:none;margin-top:18px}details.done>summary h3{display:inline;margin:0}details.done>summary::before{content:'▸ ';color:var(--mute)}details.done[open]>summary::before{content:'▾ '}
.fixlink:hover{border-color:var(--text)}
@media print{.fixlink{display:none !important}}
.note{margin:0 0 12px;padding:8px 12px;border-left:3px solid var(--warn);background:var(--panel);color:var(--mute)}
.empty{color:var(--dim)}
.figures{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:1px;background:var(--line);border:1px solid var(--line);margin:0 0 28px}
.fig{background:var(--panel);padding:12px 14px;color:inherit;text-decoration:none;display:flex;flex-direction:column}
.fig:hover{background:var(--bg)}
.fig b{font-size:22px;font-weight:500;line-height:1.1}
.fig span{color:var(--mute);margin-top:2px}
.fig em{font-style:normal;color:var(--dim);font-size:13px}
.cols{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:32px}
@media (max-width:900px){.cols{grid-template-columns:1fr}}
.checks{list-style:none;margin:0;padding:0}
.checks li{padding:7px 0 7px 14px;border-bottom:1px solid var(--line);position:relative}
.checks li::before{content:"";position:absolute;left:0;top:13px;width:6px;height:6px;border-radius:50%;background:var(--dim)}
.checks li.bad::before{background:var(--bad)}.checks li.warn::before{background:var(--warn)}
.checks a{color:inherit;text-decoration:none}.checks a:hover{text-decoration:underline}
.facts{margin:0}
.facts{margin:0 0 14px}
.facts div{display:grid;grid-template-columns:190px 1fr;gap:12px;padding:6px 0;border-bottom:1px solid var(--line)}
.facts dt{color:var(--mute)}.facts dd{margin:0;overflow-wrap:anywhere}
#missing{scroll-margin-top:60px}
.tools{display:flex;align-items:center;gap:10px;margin:0 0 8px}
.tools input{background:var(--panel);border:1px solid var(--line);color:var(--text);padding:5px 8px;width:260px;font:inherit;border-radius:3px}
.tools input:focus{outline:2px solid var(--acc);outline-offset:-1px}
.count{color:var(--dim)}
.tw{overflow-x:auto;border:1px solid var(--line);background:var(--panel)}
table{border-collapse:collapse;width:100%}
th{position:sticky;top:0;background:var(--panel);text-align:left;font-weight:500;border-bottom:1px solid var(--line);padding:0;white-space:nowrap}
th button{all:unset;cursor:pointer;display:block;width:100%;box-sizing:border-box;padding:7px 10px;color:var(--mute)}
th button:hover,th.asc button,th.desc button{color:var(--text)}
th.asc button::after{content:" ▲";font-size:10px}th.desc button::after{content:" ▼";font-size:10px}
th button:focus-visible{outline:2px solid var(--acc)}
td{padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:break-word}
tr:last-child td{border-bottom:0}
th.wide{min-width:200px}th.tight{width:1%}
.num{text-align:right;font-variant-numeric:tabular-nums}th.num button{text-align:right}
.sub{display:block;color:var(--dim);font-size:13px}.sub.pre{white-space:pre-line;max-width:640px}
.tag{display:inline-block;padding:0 6px;border-radius:3px;background:var(--tag);color:var(--mute);font-size:12.5px;line-height:18px;white-space:nowrap}
.tag.good{color:var(--good)}.tag.warn{color:var(--warn)}.tag.bad{color:var(--bad)}
.warn-t{color:var(--warn)}.nw{white-space:nowrap}
.lead.small{font-size:13px;margin-top:8px}
.pre{white-space:pre-line}
.mc{border:1px solid var(--line);background:var(--panel);padding:12px 16px 14px;margin:0 0 14px}
.mc h3{margin:0 0 8px;color:var(--text);font-size:15px}
.mc h4{font-size:13px;font-weight:500;color:var(--mute);margin:14px 0 6px}
.mc .checks{margin:10px 0 0}
.mc .tw{background:var(--bg)}
.bad-t{color:var(--bad)}
.acts{list-style:none;margin:0;padding:0}
.act{display:grid;grid-template-columns:120px minmax(0,1fr);gap:12px;padding:10px 0;border-top:1px solid var(--line)}
.act-h{display:flex;align-items:center;gap:8px;align-self:start}
.act-n{width:20px;height:20px;border-radius:50%;background:var(--tag);display:inline-flex;align-items:center;justify-content:center;font-size:12.5px;color:var(--mute)}
.act.fix .act-n{color:var(--bad)}
.prob{margin:0 0 6px;font-weight:500}.act.note .prob{font-weight:400}
.where{margin:6px 0 4px}
.val{background:var(--bg);border:1px solid var(--line);padding:6px 8px;overflow-wrap:anywhere;white-space:pre-wrap}
.how{margin:6px 0 0;color:var(--mute)}
.cur{margin-top:10px;border-top:1px solid var(--line);padding-top:8px}.cur summary{cursor:pointer;color:var(--mute);margin-bottom:6px}
.sel{user-select:all}
.rating{font-weight:500;display:block}
.steps{margin-top:4px}.steps summary{cursor:pointer;color:var(--mute);font-size:13px}
.steps .pre{margin:6px 0 2px;padding:8px 10px;background:var(--bg);border:1px solid var(--line);color:var(--text);font-size:13px;max-width:80ch}
.chgs{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:8px 32px}
.chg h3{margin:8px 0 4px;color:var(--text)}
.chg ul{margin:0;padding:0 0 0 16px}.chg li{padding:2px 0;overflow-wrap:anywhere}
.chg details summary{cursor:pointer;color:var(--mute);padding:2px 0}
#changes{scroll-margin-top:60px}
h3{font-size:14px;font-weight:500;margin:16px 0 8px;color:var(--mute)}
.score{display:grid;grid-template-columns:auto 1fr;gap:2px 14px;align-items:baseline;max-width:760px}
.score b{font-size:28px;font-weight:500;line-height:1}
.score span{color:var(--mute)}
.bar.big{grid-column:1/-1;height:8px;margin-top:8px;position:relative;overflow:visible}
.score-chart{margin:14px 0 4px;max-width:760px}.score-chart svg{width:100%;height:auto;display:block}
.score-chart .grid{stroke:var(--line)}.score-chart .line{fill:none;stroke:var(--acc);stroke-width:2;stroke-linejoin:round}
.score-chart .dot{fill:var(--acc)}.score-chart text{fill:var(--mute);font-size:12px}
.score-chart figcaption{color:var(--mute);font-size:13px;margin-top:2px}
.bar.big em{position:absolute;top:-3px;width:2px;height:14px;background:var(--text);opacity:.6}
.note .fix,.missing .fix{display:block;margin-top:4px;color:var(--text)}
.missing{list-style:none;margin:0;padding:0}
.missing li{padding:8px 0;border-bottom:1px solid var(--line)}
.missing a{color:inherit;text-decoration:none}.missing a:hover b{text-decoration:underline}
.missing b{font-weight:500}
.missing .why{display:block;color:var(--mute);margin-top:2px}
.key{margin:0 0 20px;background:var(--panel);border:1px solid var(--line)}
.key summary{cursor:pointer;padding:8px 12px;color:var(--mute)}
.key summary:hover{color:var(--text)}
.key[open] summary{border-bottom:1px solid var(--line)}
.key dl{margin:0;padding:4px 12px 8px}
.key dl div{display:grid;grid-template-columns:170px 1fr;gap:12px;padding:6px 0}
.key dt{color:var(--mute)}.key dd{margin:0;max-width:110ch}
.key b{font-weight:500}
.bar{display:block;height:4px;background:var(--tag);margin-top:5px;min-width:80px}
.bar i{display:block;height:100%;background:var(--acc)}
.bar.full i{background:var(--warn)}.bar.over i{background:var(--bad)}
td .bar{display:inline-block;width:100px;vertical-align:middle;margin:0 0 0 8px}
@media print{tr,td,.act,.checks li,details{break-inside:avoid}h2,h3{break-after:avoid}:root{--bg:#fff;--panel:#fff;--line:#d3d7da;--text:#1b1f23;--mute:#555c63;--dim:#80878e;--acc:#59626b;--good:#3e6e55;--warn:#7a6330;--bad:#9c3b33;--tag:#eceeef;color-scheme:light}
nav,.tools,.key{display:none}.tab{display:block!important;break-before:page}.tab:first-of-type{break-before:auto}body{background:#fff}.tw{overflow:visible;border-color:#d3d7da}td{overflow-wrap:anywhere}th{position:static}tr{break-inside:avoid}
h2,h3{break-after:avoid}.score,.chg,.facts div,.checks li{break-inside:avoid}
.tab::before{content:attr(aria-label);display:block;font-size:17px;font-weight:600;margin:0 0 12px}.tab#t-overview::before{display:none}}
`;

const SCRIPT = `
(function(){
var tabs=[].slice.call(document.querySelectorAll('nav a'));
function show(id){var el=id&&!document.getElementById('t-'+id)?document.getElementById(id):null,box=el&&el.closest('.tab');
if(box){id=box.id.slice(2)}
var t=document.getElementById('t-'+id)?id:'overview';tabs.forEach(function(a){a.classList.toggle('on',a.getAttribute('href')==='#'+t)});[].forEach.call(document.querySelectorAll('.tab'),function(s){s.classList.toggle('on',s.id==='t-'+t)});
if(el){setTimeout(function(){el.scrollIntoView()},0);return true}}
window.addEventListener('hashchange',function(){if(!show(location.hash.slice(1)))window.scrollTo(0,0)});
show(location.hash.slice(1));
[].forEach.call(document.querySelectorAll('th button'),function(b){b.addEventListener('click',function(){
 var th=b.parentNode,table=th.closest('table'),col=+th.dataset.col,asc=!th.classList.contains('asc');
 [].forEach.call(table.querySelectorAll('th'),function(x){x.classList.remove('asc','desc')});th.classList.add(asc?'asc':'desc');
 var tb=table.tBodies[0],rows=[].slice.call(tb.rows);
 rows.sort(function(a,b){var x=a.cells[col].dataset.v,y=b.cells[col].dataset.v,nx=parseFloat(x),ny=parseFloat(y);
  var r=(!isNaN(nx)&&!isNaN(ny)&&String(nx)===x&&String(ny)===y)?nx-ny:x.localeCompare(y);return asc?r:-r});
 rows.forEach(function(r){tb.appendChild(r)});});});
[].forEach.call(document.querySelectorAll('[data-filter]'),function(inp){inp.addEventListener('input',function(){
 var id=inp.dataset.filter,q=inp.value.trim().toLowerCase(),n=0;
 [].forEach.call(document.getElementById(id).tBodies[0].rows,function(r){var hit=!q||r.textContent.toLowerCase().indexOf(q)>=0;r.hidden=!hit;if(hit)n++});
 document.querySelector('[data-count="'+id+'"]').textContent=n.toLocaleString('en-GB');});});
})();`;

/**
 * @param {object} d  output of collect()
 * @param {{tenantName, adminUpn, appVersion}} meta
 */
function render(d, meta) {
  const now = d.generatedAt;
  const hasExchange = !d.notes.exchange;
  const tabs = [
    ['overview', 'Overview', overview(d, meta)],
    ['securescore', 'Secure Score', secureScoreTab(d)],
    ['threats', 'Threats', threatsTab(d)],
    ['access', 'Conditional Access', caTab(d)],
    ['sharing', 'Sharing', sharingTab(d)],
    ['admins', 'Admins', admins(d)],
    ['users', `Users`, users(d, now)],
    ['groups', 'Groups', groups(d)],
    ['licences', 'Licences', licences(d)],
    ['billing', 'Billing', billing(d)],
    ['mailboxes', 'Mailboxes', mailboxes(d)],
    ['contacts', 'Contacts', contacts(d)],
    ['devices', 'Devices', devices(d, now)],
    ['mail', 'Mail settings', mail(d)],
    ['recent', 'Recent mail', recent(d)],
  ].filter(([key]) => hasExchange || !['contacts', 'recent'].includes(key));
  const title = `${meta.tenantName} – Microsoft 365 report – ${date(now)}`;
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="TenantHop ${esc(meta.appVersion || '')}">
<title>${esc(title)}</title><style>${CSS}</style></head>
<body>
<header><h1>${esc(meta.tenantName)}</h1><div class="meta">Microsoft 365 report, ${esc(dateTime(now))}${meta.adminUpn ? `<br>Signed in as ${esc(meta.adminUpn)}` : ''}${meta.appVersion ? `<br>TenantHop ${esc(meta.appVersion)}` : ''}</div></header>
<nav>${tabs.map(([k, label]) => `<a href="#${k}">${esc(label)}</a>`).join('')}</nav>
<main>${tabs.map(([k, label, html]) => `<div class="tab" id="t-${k}" aria-label="${esc(label)}">${html}</div>`).join('')}</main>
<script>${SCRIPT}</script>
</body></html>`;
}

module.exports = { render, summary, healthSummary, withChanges, esc, missingParts, scoreChart, date };
