'use strict';
// Small, dependency-free encryption helpers built on Node's crypto module.
//  - AES-256-GCM for everything we store (authenticated: tampering is detected).
//  - scrypt to turn a password into a key (used for the optional app password
//    and for password-protected export files).

const crypto = require('crypto');

const KEY_BYTES = 32; // 256-bit keys
const IV_BYTES = 12; // recommended IV size for GCM
const SCRYPT_DEFAULTS = { N: 2 ** 16, r: 8, p: 1 };

function randomKey() {
  return crypto.randomBytes(KEY_BYTES);
}

function encryptBuffer(plain, key) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

function decryptBuffer(blob, key) {
  if (!blob || !blob.iv || !blob.tag || typeof blob.data !== 'string') {
    throw new Error('CORRUPT_DATA');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  try {
    return Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]);
  } catch {
    // GCM auth failure: wrong key or modified data.
    throw new Error('DECRYPT_FAILED');
  }
}

function encryptJSON(obj, key) {
  return encryptBuffer(Buffer.from(JSON.stringify(obj), 'utf8'), key);
}

function decryptJSON(blob, key) {
  return JSON.parse(decryptBuffer(blob, key).toString('utf8'));
}

function deriveKey(password, saltB64, params = SCRYPT_DEFAULTS) {
  const { N, r, p } = params;
  return crypto.scryptSync(String(password).normalize('NFKC'), Buffer.from(saltB64, 'base64'), KEY_BYTES, {
    N,
    r,
    p,
    maxmem: 256 * 1024 * 1024,
  });
}

// Wrap (encrypt) a binary key or payload with a password.
function passwordEncrypt(plainBuf, password, params = SCRYPT_DEFAULTS) {
  const salt = crypto.randomBytes(16).toString('base64');
  const key = deriveKey(password, salt, params);
  return { kdf: 'scrypt', salt, N: params.N, r: params.r, p: params.p, ...encryptBuffer(plainBuf, key) };
}

function passwordDecrypt(blob, password) {
  if (!blob || blob.kdf !== 'scrypt') throw new Error('CORRUPT_DATA');
  const key = deriveKey(password, blob.salt, { N: blob.N, r: blob.r, p: blob.p });
  try {
    return decryptBuffer(blob, key);
  } catch (e) {
    if (e.message === 'DECRYPT_FAILED') throw new Error('WRONG_PASSWORD');
    throw e;
  }
}

function newId() {
  return crypto.randomUUID();
}

module.exports = {
  randomKey,
  encryptBuffer,
  decryptBuffer,
  encryptJSON,
  decryptJSON,
  passwordEncrypt,
  passwordDecrypt,
  deriveKey,
  newId,
  SCRYPT_DEFAULTS,
};
