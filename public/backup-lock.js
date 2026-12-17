/* Backup lock: the browser half of the sealed backup (v1 lock, v2 backup).
   One small standalone file with no dependencies. Other dashboards can copy it
   as-is for their own /backup-lock and /restore pages.

   - makeLock(passphrase): new RSA-OAEP 3072 / SHA-256 key pair. The private key
     is locked with AES-256-GCM under PBKDF2-SHA256(passphrase, 600000).
     Returns { lock, publicKey, keyId }: lock is the backup-lock.json object,
     publicKey is the BACKUP_PUBLIC_KEY value (base64 SPKI DER, one line).
   - unlock(lock, passphrase): the private key (non-extractable CryptoKey), or
     throws Error('wrong_passphrase').
   - checkLock(lock, privateKey): true when the private key opens what the
     lock's public key seals.
   - openSealed(privateKey, sealed): { columns, rows } from one sealed page.
   - readJsonFile(file): parses a .json or .json.gz File.

   The passphrase and the unlocked key stay in this browser tab. Nothing here
   talks to a server. */
;(function (root) {
  'use strict'
  const subtle = root.crypto.subtle
  const ITER = 600000
  const enc = new TextEncoder()
  const dec = new TextDecoder()

  function b64(buf) {
    const u = new Uint8Array(buf); let s = ''
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000))
    return btoa(s)
  }
  function unb64(str) {
    const s = atob(String(str || '').replace(/\s+/g, '')); const u = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i)
    return u
  }
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
  async function keyIdOf(spki) { return hex(await subtle.digest('SHA-256', spki)).slice(0, 16) }

  async function passKey(passphrase, salt, iter) {
    const base = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
    return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  }

  async function makeLock(passphrase) {
    if (typeof passphrase !== 'string' || passphrase.length < 12) throw new Error('passphrase_too_short')
    const pair = await subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt'])
    const spki = await subtle.exportKey('spki', pair.publicKey)
    const pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey))
    const salt = root.crypto.getRandomValues(new Uint8Array(16))
    const iv = root.crypto.getRandomValues(new Uint8Array(12))
    const locked = await subtle.encrypt({ name: 'AES-GCM', iv }, await passKey(passphrase, salt, ITER), pkcs8)
    pkcs8.fill(0)
    const keyId = await keyIdOf(spki)
    const lock = { v: 1, key_id: keyId, public_key_spki: b64(spki), kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), locked_key: b64(locked) }
    return { lock, publicKey: lock.public_key_spki, keyId }
  }

  function checkShape(lock) {
    if (!lock || lock.v !== 1 || lock.kdf !== 'PBKDF2-SHA256' || !lock.locked_key || !lock.salt || !lock.iv || !lock.public_key_spki) throw new Error('not_a_lock_file')
  }

  async function unlock(lock, passphrase) {
    checkShape(lock)
    let pkcs8
    try { pkcs8 = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(lock.iv) }, await passKey(passphrase, unb64(lock.salt), Number(lock.iter) || ITER), unb64(lock.locked_key)) }
    catch { throw new Error('wrong_passphrase') }
    try { return await subtle.importKey('pkcs8', pkcs8, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']) }
    finally { new Uint8Array(pkcs8).fill(0) }
  }

  async function checkLock(lock, privateKey) {
    checkShape(lock)
    const pub = await subtle.importKey('spki', unb64(lock.public_key_spki), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
    const probe = root.crypto.getRandomValues(new Uint8Array(32))
    const back = new Uint8Array(await subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, await subtle.encrypt({ name: 'RSA-OAEP' }, pub, probe)))
    return back.length === probe.length && back.every((b, i) => b === probe[i]) && (await keyIdOf(unb64(lock.public_key_spki))) === lock.key_id
  }

  async function openSealed(privateKey, sealed) {
    if (!sealed || sealed.alg !== 'RSA-OAEP-256+A256GCM') throw new Error('unknown_seal')
    let raw
    try {
      const aes = await subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, unb64(sealed.wrapped_key))
      const k = await subtle.importKey('raw', aes, 'AES-GCM', false, ['decrypt'])
      raw = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(sealed.iv) }, k, unb64(sealed.data))
    } catch { throw new Error('cannot_open') }
    const v = JSON.parse(dec.decode(raw))
    if (!Array.isArray(v.columns) || !Array.isArray(v.rows)) throw new Error('bad_sealed_page')
    return v
  }

  async function readJsonFile(file) {
    let buf = new Uint8Array(await file.arrayBuffer())
    if (buf[0] === 0x1f && buf[1] === 0x8b) {
      if (!root.DecompressionStream) throw new Error('gzip_not_supported')
      const stream = new Blob([buf]).stream().pipeThrough(new root.DecompressionStream('gzip'))
      buf = new Uint8Array(await new Response(stream).arrayBuffer())
    }
    return JSON.parse(dec.decode(buf))
  }

  root.BackupLock = { makeLock, unlock, checkLock, openSealed, readJsonFile, keyIdOf, b64, unb64, ITER }
})(typeof window !== 'undefined' ? window : globalThis)
