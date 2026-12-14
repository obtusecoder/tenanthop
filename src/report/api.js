'use strict';
// Small read-only clients for Microsoft Graph and the Exchange Online admin API,
// used by the tenant report. Both follow paging and wait when Microsoft says
// "too many requests". fetchFn is injected (Electron's net.fetch in the app).

const GRAPH = 'https://graph.microsoft.com';
const EXO = 'https://outlook.office365.com/adminapi/beta';
const MAX_PAGES = 200;

class ApiError extends Error {
  constructor(status, code, message) {
    super(message || code || `HTTP ${status}`);
    this.status = status;
    this.code = code || '';
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function send(fetchFn, url, opts, { tries = 4, wait = sleep } = {}) {
  for (let i = 0; ; i++) {
    let res;
    try {
      res = await fetchFn(url, opts);
    } catch (e) {
      if (e && e.message === 'REPORT_CANCELLED') throw e; // stop straight away, no retries
      if (i + 1 >= tries) throw new ApiError(0, 'network', 'Could not reach Microsoft.');
      await wait(1000 * (i + 1));
      continue;
    }
    if ((res.status === 429 || res.status === 503 || res.status === 504) && i + 1 < tries) {
      const after = Number(res.headers && res.headers.get && res.headers.get('retry-after')) || 2 * (i + 1);
      await wait(Math.min(after, 30) * 1000);
      continue;
    }
    // Most replies are JSON; a few (like /$count) are plain text.
    let body = null;
    const text = await res.text().catch(() => '');
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (text && (body === null || typeof body !== 'object')) body = { text };
    if (!res.ok) {
      const err = (body && body.error) || {};
      throw new ApiError(res.status, err.code, err.message);
    }
    return body || {};
  }
}

function graphClient(token, fetchFn, opts = {}) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json', ConsistencyLevel: 'eventual' };
  const url = (p) => (/^https:\/\//.test(p) ? p : `${GRAPH}/${p.startsWith('beta/') ? '' : 'v1.0/'}${p.replace(/^\//, '')}`);

  return {
    // One object, e.g. get('organization')
    async get(p) {
      return send(fetchFn, url(p), { headers }, opts);
    },
    // Every item of a list, following @odata.nextLink.
    // maxPages: stop early for lists that can be huge (sign-in logs).
    async all(p, { maxPages = MAX_PAGES } = {}) {
      const out = [];
      let next = url(p);
      for (let i = 0; next && i < maxPages; i++) {
        const body = await send(fetchFn, next, { headers }, opts);
        if (Array.isArray(body.value)) out.push(...body.value);
        next = body['@odata.nextLink'] || null;
      }
      return out;
    },
    // Up to 20 GETs in one request (Graph's JSON batching). Returns [{ status, body }] in order.
    async batch(paths) {
      const requests = paths.map((p, i) => ({ id: String(i + 1), method: 'GET', url: `/${p.replace(/^\//, '')}`, headers: { ConsistencyLevel: 'eventual' } }));
      const body = await send(fetchFn, `${GRAPH}/v1.0/$batch`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ requests }) }, opts);
      const by = new Map((body.responses || []).map((r) => [r.id, r]));
      return requests.map((r) => {
        const x = by.get(r.id) || {};
        return { status: Number(x.status) || 0, body: x.body };
      });
    },
  };
}

// Microsoft's billing API (part of Azure Resource Manager): billing accounts, who's billed,
// how they pay and whether each subscription renews by itself. Read-only.
const ARM = 'https://management.azure.com';
const BILLING_API = '2024-04-01';

function billingClient(token, fetchFn, opts = {}) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const url = (p) => {
    if (/^https:\/\//.test(p)) return p;
    const u = `${ARM}/${p.replace(/^\//, '')}`;
    return /api-version=/.test(u) ? u : `${u}${u.includes('?') ? '&' : '?'}api-version=${BILLING_API}`;
  };
  return {
    async get(p) {
      return send(fetchFn, url(p), { headers }, opts);
    },
    async all(p) {
      const out = [];
      let next = url(p);
      for (let i = 0; next && i < MAX_PAGES; i++) {
        const body = await send(fetchFn, next, { headers }, opts);
        if (Array.isArray(body.value)) out.push(...body.value);
        next = body.nextLink || body['@odata.nextLink'] || null;
      }
      return out;
    },
  };
}

function exchangeClient(token, tenantId, anchor, fetchFn, opts = {}) {
  let anchorMailbox = anchor;
  const base = `${EXO}/${encodeURIComponent(tenantId)}/InvokeCommand`;

  async function run(cmdlet, parameters = {}, select) {
    const body = JSON.stringify({ CmdletInput: { CmdletName: cmdlet, Parameters: parameters } });
    const out = [];
    let next = select ? `${base}?$select=${encodeURIComponent(select)}` : base;
    for (let i = 0; next && i < MAX_PAGES; i++) {
      const page = await send(
        fetchFn,
        next,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-AnchorMailbox': anchorMailbox,
            'X-ResponseFormat': 'json',
            Prefer: 'odata.maxpagesize=1000',
          },
          body,
        },
        opts
      );
      if (Array.isArray(page.value)) out.push(...page.value);
      next = page['@odata.nextLink'] || null;
    }
    return out;
  }

  return {
    async run(cmdlet, parameters, select) {
      try {
        return await run(cmdlet, parameters, select);
      } catch (e) {
        // An admin without a mailbox can't be used to route requests; Exchange's
        // own system mailbox always can.
        if (e.status && e.status !== 404 && /anchor|mailbox.*not.*found|routing/i.test(e.message) && opts.fallbackAnchor && anchorMailbox !== opts.fallbackAnchor) {
          anchorMailbox = opts.fallbackAnchor;
          return run(cmdlet, parameters, select);
        }
        throw e;
      }
    },
  };
}

// Runs fn over items, `limit` at a time.
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const n = i++;
      out[n] = await fn(items[n], n);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

module.exports = { graphClient, exchangeClient, billingClient, mapLimit, ApiError, send };
