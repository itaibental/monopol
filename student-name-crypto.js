/*
 * student-name-crypto.js  (v1)
 * Student names are saved on the server (Firebase) only as a code of letters and numbers
 * that starts with "enc1-". The code is turned back into the name only inside the web page,
 * so teachers and students see the names exactly as before.
 *
 * Notes:
 *  - Old records that were saved before this change (plain names) are still shown as is.
 *  - The same name always gives the same code, so lookups by name (login, group names,
 *    document ids) keep working.
 *  - The key below sits in the site's code. It hides names from anyone who opens the
 *    database directly, but someone who reads this file can decode them.
 *
 * Usage (works from a classic <script> or an ES module):
 *   await NameCrypto.encrypt("ישראל ישראלי")   -> "enc1-...."
 *   await NameCrypto.decrypt("enc1-....")      -> "ישראל ישראלי"
 *   await NameCrypto.encryptFields(obj, ["name", "studentName"])
 *   await NameCrypto.decryptFields(obj, ["name", "studentName"])
 *   NameCrypto.show(value)  -> sync: the decoded name if it was decoded before, else the value
 */
(function (g) {
  'use strict';
  var PREFIX = 'enc1-';
  var KEY_B64 = 'y6UOmRZKRMzcDVT6-zEZGZZHII8klNCePEd7fSIpCV4';
  var cache = new Map();      // code -> name
  var keysPromise = null;
  var subtle = (g.crypto && g.crypto.subtle) ? g.crypto.subtle : null;
  var te = new TextEncoder(), td = new TextDecoder();

  function b64uEncode(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64uDecode(str) {
    var s = str.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function getKeys() {
    if (!keysPromise) {
      keysPromise = (async function () {
        var master = b64uDecode(KEY_B64);
        var macKey = await subtle.importKey('raw', master, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        var aesRaw = new Uint8Array(await subtle.sign('HMAC', macKey, te.encode('aes-key')));
        var aesKey = await subtle.importKey('raw', aesRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
        return { macKey: macKey, aesKey: aesKey };
      })();
    }
    return keysPromise;
  }
  function isEncrypted(v) { return typeof v === 'string' && v.indexOf(PREFIX) === 0; }

  async function encrypt(value) {
    if (typeof value !== 'string' || value === '' || isEncrypted(value)) return value;
    if (!subtle) { console.warn('NameCrypto: no Web Crypto here, saving name as is'); return value; }
    var k = await getKeys();
    var data = te.encode(value);
    // Same name -> same code (the IV comes from a keyed hash of the name).
    var iv = new Uint8Array(await subtle.sign('HMAC', k.macKey, data)).slice(0, 12);
    var ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: iv }, k.aesKey, data));
    var out = new Uint8Array(iv.length + ct.length);
    out.set(iv, 0); out.set(ct, iv.length);
    var code = PREFIX + b64uEncode(out);
    cache.set(code, value);
    return code;
  }

  async function decrypt(value) {
    if (!isEncrypted(value)) return value;
    if (cache.has(value)) return cache.get(value);
    if (!subtle) return value;
    try {
      var k = await getKeys();
      var raw = b64uDecode(value.slice(PREFIX.length));
      var pt = await subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, k.aesKey, raw.slice(12));
      var name = td.decode(pt);
      cache.set(value, name);
      return name;
    } catch (e) {
      console.warn('NameCrypto: could not decode a name', e);
      return value;
    }
  }

  async function mapFields(obj, fields, fn) {
    if (!obj || typeof obj !== 'object') return obj;
    var copy = Array.isArray(obj) ? obj.slice() : Object.assign({}, obj);
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (typeof copy[f] === 'string') copy[f] = await fn(copy[f]);
    }
    return copy;
  }

  g.NameCrypto = {
    PREFIX: PREFIX,
    isEncrypted: isEncrypted,
    encrypt: encrypt,
    decrypt: decrypt,
    encryptFields: function (o, f) { return mapFields(o, f, encrypt); },
    decryptFields: function (o, f) { return mapFields(o, f, decrypt); },
    decryptList: function (list, f) { return Promise.all((list || []).map(function (o) { return mapFields(o, f, decrypt); })); },
    show: function (v) { return isEncrypted(v) && cache.has(v) ? cache.get(v) : v; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
