'use strict';
// TenantHop main process: the state its parts share. Each is set by the part that owns it
// (settings by setup.js, the window by window.js, the vault and stores when the app starts).

module.exports = {
  settings: null,
  win: null,
  vault: null,
  backups: null,
  lastImportPath: null,
  activeTabId: null,
  viewBounds: null,
  viewsHidden: null,
  pageCache: null,
  latestUpdate: null,
  lastUpdateCheck: null,
  pendingWhatsNew: null,
  reports: null,
};
