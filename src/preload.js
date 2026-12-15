'use strict';
// The only bridge between the window and the rest of the app.
// The window can ask for these specific things and nothing else.

const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (arg) => ipcRenderer.invoke(channel, arg);

const channels = [
  'app:state',
  'vault:create',
  'vault:unlock',
  'vault:lock',
  'security:setPassword',
  'tenants:list',
  'tenants:get',
  'tenants:add',
  'tenants:update',
  'tenants:remove',
  'tenants:restore',
  'tenants:purge',
  'tenants:emptyBin',
  'clip:copy',
  'tabs:open',
  'reports:run',
  'mail:check',
  'mail:pdf',
  'mail:tenantDomains',
  'clip:text',
  'reports:runMany',
  'reports:pdf',
  'reports:search',
  'settings:reportKeep',
  'reports:cancel',
  'reports:running',
  'reports:list',
  'reports:open',
  'reports:save',
  'reports:remove',
  'tabs:close',
  'tabs:closeAll',
  'tabs:select',
  'tabs:uncover',
  'tabs:nav',
  'tabs:bounds',
  'tabs:hide',
  'settings:theme',
  'settings:textSize',
  'settings:autoLock',
  'settings:idleClose',
  'settings:checkUpdates',
  'app:checkUpdates',
  'app:openRelease',
  'app:installUpdate',
  'app:whatsNewSeen',
  'app:changelog',
  'app:dataCheck',
  'tabs:signInAgain',
  'tabs:zoom',
  'tabs:find',
  'tabs:stopFind',
  'tabs:portals',
  'tabs:openAt',
  'tenants:menu',
  'portals:list',
  'tenants:lookup',
  'activity:list',
  'activity:clear',
  'activity:export',
  'win:fullscreen',
  'data:exportEncrypted',
  'data:exportCSV',
  'data:exportFull',
  'data:pickImport',
  'data:import',
  'backups:list',
  'backups:now',
  'backups:inspect',
  'backups:restoreParts',
  'backups:copyFolder',
  'backups:openFolder',
  'backups:changeFolder',
  'backups:restore',
  'tabs:openUser',
  'tenants:setPassword',
  'settings:passwordDays',
  'settings:weekly',
  'settings:weeklyFolder',
  'settings:licencePrice',
  'settings:currency',
  'settings:notifications',
  'settings:pageCache',
  'pagecache:stats',
  'pagecache:clear',
  'settings:licenceLeaveOut',
  'settings:brandName',
  'settings:brandLogo',
  'tenants:accept',
  'reports:clientPdf',
  'reports:monthlyPdfs',
  'reports:overviewPdf',
  'reports:overviewCsv',
  'ps:menu',
  'ps:open',
  'ps:copyScript',
  'reports:compare',
  'reports:rebuildOld',
  'ps:results',
];

const events = ['tabs:changed', 'app:locked', 'ui:toast', 'ui:palette', 'ui:tenant-action', 'ui:find', 'tabs:found', 'app:update', 'app:update-progress', 'app:update-check', 'backups:changed', 'report:progress', 'tabs:password-rejected', 'reports:changed', 'ps:result'];

const api = {};
for (const ch of channels) api[ch] = call(ch);

api.on = (event, fn) => {
  if (!events.includes(event)) return () => {};
  const listener = (_e, payload) => fn(payload);
  ipcRenderer.on(event, listener);
  return () => ipcRenderer.removeListener(event, listener);
};

contextBridge.exposeInMainWorld('tenanthop', api);
