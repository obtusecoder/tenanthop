'use strict';
// Records every answer Microsoft (and DNS) gave while a report was made, so the report can be
// built again later from the same answers with newer logic: fixes to how a report reads
// licences, checks or changes then apply to old reports too, without signing in again.

const TAPE_VERSION = 1;

const keyOf = (kind, method, args) => JSON.stringify([kind, method, ...args]);

function errOut(e) {
  return { message: String((e && e.message) || ''), status: e && e.status, code: (e && e.code) || '' };
}

function errIn(x) {
  return Object.assign(new Error(x.message), { status: x.status, code: x.code });
}

/** Wraps the clients a report uses; tape.calls fills in as they're called. */
function recorder({ graph, exchange, dns, billing = null, rdap = null }) {
  const tape = { v: TAPE_VERSION, calls: {} };
  const wrap = (kind, client, methods) => {
    if (!client) return client;
    const out = Object.create(client);
    for (const m of methods) {
      if (typeof client[m] !== 'function') continue;
      out[m] = async (...args) => {
        const k = keyOf(kind, m, args);
        try {
          const v = await client[m](...args);
          tape.calls[k] = { ok: v === undefined ? null : v };
          return v;
        } catch (e) {
          tape.calls[k] = { err: errOut(e) };
          throw e;
        }
      };
    }
    return out;
  };
  return {
    tape,
    clients: {
      graph: wrap('graph', graph, ['get', 'all', 'batch']),
      exchange: wrap('exchange', exchange, ['run']),
      dns: wrap('dns', dns, ['txt', 'mx', 'cname']),
      billing: wrap('billing', billing, ['get', 'all']),
      rdap: wrap('rdap', rdap, ['lookup']),
    },
  };
}

/** Clients that answer from a tape. Anything not on it (a newer part of the report) is "not recorded". */
function replay(tape) {
  const make = (kind, methods) => {
    const o = {};
    for (const m of methods) {
      o[m] = async (...args) => {
        // Let the rest of the app run between answers, so rebuilding a big report never holds it up.
        await new Promise((r) => setImmediate(r));
        const x = tape.calls[keyOf(kind, m, args)];
        if (!x) throw Object.assign(new Error('Added to TenantHop after this report was made.'), { code: 'NOT_RECORDED' });
        if (x.err) throw errIn(x.err);
        return x.ok;
      };
    }
    return o;
  };
  const had = (kind) => Object.keys(tape.calls).some((k) => k.startsWith(`["${kind}"`));
  return {
    graph: make('graph', ['get', 'all', 'batch']),
    exchange: tape.exchange === false || !had('exchange') ? null : make('exchange', ['run']),
    dns: had('dns') ? make('dns', ['txt', 'mx', 'cname']) : null,
    billing: had('billing') ? make('billing', ['get', 'all']) : null,
    rdap: had('rdap') ? make('rdap', ['lookup']) : null,
  };
}

module.exports = { recorder, replay, TAPE_VERSION };
