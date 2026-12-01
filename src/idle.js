'use strict';
// Which tenants' tabs have been left unused long enough to close.
// Tabs are grouped by tenant session (a tenant tab plus any ↗ pop-out tabs),
// so a tenant only closes when none of its tabs has been used for `hours`.

function idleGroupsToClose(tabs, hours, now = Date.now()) {
  if (!hours || hours <= 0) return [];
  const newest = new Map();
  for (const t of tabs) newest.set(t.partition, Math.max(newest.get(t.partition) || 0, t.lastUsed || 0));
  const limit = hours * 3600 * 1000;
  return [...newest].filter(([, last]) => now - last >= limit).map(([partition]) => partition);
}

module.exports = { idleGroupsToClose };
