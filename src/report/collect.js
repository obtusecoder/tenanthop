'use strict';
// Gathers everything the tenant report shows. Every part is collected on its own,
// so if one part isn't available (no licence for it, no Exchange, a permission
// missing) the rest of the report still works and that part says why.
// The steps themselves are in report/steps/; the helpers in util.js, billing.js and findings.js.

const { cardText, matchBilling } = require('./billing');
const { errorKind, friendlyError, plainText, toBytes, toMs } = require('./util');
const { findings, markReplaced } = require('./findings');
const { graphSteps } = require('./steps/graph');
const { exchangeSteps } = require('./steps/exchange');
const { extraSteps } = require('./steps/extras');
const { threatSteps } = require('./steps/threats');

async function collect({ graph, exchange, dns = null, billing = null, rdap = null }, { onProgress = () => {}, now = Date.now(), exchangeError = null, billingError = null, tenantId = '' } = {}) {
  const data = {
    generatedAt: now,
    org: null,
    domains: [],
    users: [],
    licences: [],
    roles: [],
    groups: [],
    devices: [],
    managedDevices: [],
    security: { securityDefaults: null, caPolicies: null },
    secureScore: null, // { current, max, average, at, actions: [...] }
    mailboxes: [],
    contacts: [],
    mailUsers: [],
    mobileDevices: [],
    transportRules: [],
    inboundConnectors: [],
    outboundConnectors: [],
    dkim: [],
    mailChecks: [], // SPF / DMARC / DKIM / MX per mail domain, from public DNS
    // Signs of a compromised account and open alerts (steps/threats.js); null: not read.
    threats: { riskyUsers: null, alerts: null, audits: null, signIns: null, inboxRules: null, inboxRulesChecked: 0 },
    sharing: null, // SharePoint and OneDrive sharing settings
    mailSettings: null,
    recentMail: [],
    billing: null, // { accounts, profiles, subs, why } from Microsoft's billing API
    appCreds: [], // apps that sign in with a secret or certificate, and when it runs out
    domainExpiry: [], // { domain, expires, registrar } from the public domain registries
    notes: {}, // section -> why it is missing or partial
    noteKinds: {}, // section -> 'licence' | 'permission' | 'error' | 'info'
  };
  const steps = [];
  const step = (key, label, fn) => steps.push({ key, label, fn });
  const note = (key, text, kind = 'error') => {
    if (data.notes[key]) return;
    data.notes[key] = text;
    data.noteKinds[key] = kind;
  };

  // The steps, in order: what Graph, Exchange and the optional extras each read (report/steps/).
  graphSteps({ data, graph, note, now, step, tenantId });
  exchangeSteps({ data, dns, exchange, exchangeError, note, now, step });
  threatSteps({ data, graph, exchange, note, now, step });
  extraSteps({ billing, billingError, data, graph, note, rdap, step });

  // ---------------------------------------------------------- run
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    onProgress({ step: s.label, done: i, total: steps.length });
    try {
      await s.fn();
    } catch (e) {
      note(s.key, friendlyError(e), ['billing', 'domainExpiry', 'apps'].includes(s.key) ? 'info' : errorKind(e, s.key));
    }
  }
  onProgress({ step: 'Building the report', done: steps.length, total: steps.length });
  markReplaced(data);
  data.checks = findings(data, now);
  return data;
}

module.exports = { collect, findings, markReplaced, matchBilling, cardText, toMs, toBytes, friendlyError, errorKind, plainText };
