'use strict';
// Runs in every tenant tab before the page's own scripts.
//
// Unless "Allow passkeys and security keys" is on in Settings, it tells websites
// this browser does not support passkeys / security keys. Without that, Microsoft's
// sign-in page asks the browser about passkeys and Windows pops up a "choose a
// security key" dialog, even for accounts that use Authenticator, app codes or
// text messages for 2FA (which all still work either way).

const { contextBridge, webFrame } = require('electron');

function turnOffPasskeys() {
  const refuse = () => Promise.reject(new DOMException('Passkeys are turned off in TenantHop.', 'NotAllowedError'));
  try {
    delete window.PublicKeyCredential;
  } catch {
    /* ignore */
  }
  try {
    const proto = window.CredentialsContainer && window.CredentialsContainer.prototype;
    if (proto) {
      const get = proto.get;
      const create = proto.create;
      proto.get = function (options) {
        return options && options.publicKey ? refuse() : get.call(this, options);
      };
      proto.create = function (options) {
        return options && options.publicKey ? refuse() : create.call(this, options);
      };
    }
  } catch {
    /* ignore */
  }
}

const allowPasskeys = (process.argv || []).includes('--tenanthop-passkeys=on');

if (!allowPasskeys) {
  if (typeof contextBridge.executeInMainWorld === 'function') {
    contextBridge.executeInMainWorld({ func: turnOffPasskeys });
  } else {
    webFrame.executeJavaScript(`(${turnOffPasskeys.toString()})();`);
  }
}
