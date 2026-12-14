'use strict';
// Small wording helpers shared across the app. The window has its own copy in renderer/core.js.

// "1 tenant", "3 tenants": a count and the word that goes with it (many defaults to one + "s").
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

module.exports = { plural };
