import { createHash, createPublicKey, publicEncrypt, randomBytes, createCipheriv, timingSafeEqual, constants } from 'node:crypto'
import { q } from './db'

// Backup of the dashboards' data for Khethiwe's Google Sheet (v2, 17 Dec 2026).
// The tables come from an ALLOWLIST: a table added later is never backed up
// (and so never leaks) until someone adds it here on purpose.
//
// Secrets are never sent in plain text. They go out SEALED with the backup
// lock (BACKUP_PUBLIC_KEY, made on /backup-lock): a fresh AES-256-GCM key per
// page, wrapped with RSA-OAEP-256. Only the locked private key in
// backup-lock.json plus her passphrase can open them, in her browser.
//   - Secret tables (keys, sessions, login attempts) are sealed whole.
//   - Secret columns of a normal table go to a sealed companion
//     "<table>__secrets" (primary key + those columns; every column when the
//     primary key is itself secret). The normal table keeps the rest in plain.
//   - Secret-looking rows of key/value settings tables go to "<table>__secrets".
// Env vars and API tokens live in Vercel, not in these tables, and are never
// backed up. Caches stay out.

// Plain tables: name -> stable order (primary key or created time)
export const TABLES = {
  om_items: 'id',
  inn_cs_threads: 'id',
  inn_cs_messages: 'thread_id, at, id',
  inn_cs_drafts: 'id',
  inn_cs_templates: 'key',
  inn_cs_board: 'thread_id',
  inn_cs_automation: 'category',
  inn_case_links: 'created_at, thread_id',
  inn_orders: 'id',
  inn_order_kpi: 'id',
  inn_disputes: 'id',
  inn_events: 'id',
  inn_settings: 'key',
  ticket_thread: 'id',
  ticket_status: 'slug',
  prom_votes: 'id',
  prom_settings: 'key',
}
// Whole tables that only ever go out sealed. Order matters for restore:
// inn_sessions references inn_access_keys.
export const SEALED_TABLES = {
  inn_access_keys: 'id',
  inn_sessions: 'token_hash',
  inn_login_attempts: 'id',
}
export const EXCLUDED_TABLES = [{ name: 'inn_cache', reason: 'cache' }]

// Columns treated as secret by name, plus any column whose name looks secret.
const SECRET_COLUMNS = {
  inn_case_links: ['token'],
  inn_cs_threads: ['customer_hash'],
  prom_votes: ['voter_token'],
}
const SECRET_NAME = /(token|secret|password|passcode|hash|api_?key|access_?key|private_?key|credential)/i
// Key/value tables: rows whose key looks secret go to the sealed companion.
const KV_TABLES = new Set(['inn_settings', 'prom_settings'])
export const SUFFIX = '__secrets'
const KV_SECRET = `key ~* '${SECRET_NAME.source}'`

export function backupAuthorised(request) {
  const want = String(process.env.BACKUP_KEY || '').trim()
  if (!want) return 'unset'
  const got = String(request.headers.get('x-backup-key') || '').trim()
  const a = createHash('sha256').update(got).digest()
  const b = createHash('sha256').update(want).digest()
  return got && timingSafeEqual(a, b) ? 'ok' : 'wrong'
}

// ---------- the backup lock's public half ----------
// BACKUP_PUBLIC_KEY = base64 of the SPKI DER of an RSA key (3072 bits, made on
// /backup-lock). Returns null when unset or not a usable RSA key: then sealed
// tables are listed as excluded, never sent in plain.
let lockCache = { raw: null, lock: null }
export function backupLock() {
  const raw = String(process.env.BACKUP_PUBLIC_KEY || '').replace(/\s+/g, '')
  if (raw === lockCache.raw) return lockCache.lock
  let lock = null
  try {
    if (raw) {
      const der = Buffer.from(raw, 'base64')
      const key = createPublicKey({ key: der, format: 'der', type: 'spki' })
      if (key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength || 0) >= 2048) {
        lock = { key, key_id: createHash('sha256').update(der).digest('hex').slice(0, 16), bits: key.asymmetricKeyDetails.modulusLength }
      }
    }
  } catch { lock = null }
  lockCache = { raw, lock }
  return lock
}

export function seal(lock, payload) {
  const aes = randomBytes(32)
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', aes, iv)
  const data = Buffer.concat([c.update(Buffer.from(JSON.stringify(payload), 'utf8')), c.final(), c.getAuthTag()])
  const wrapped = publicEncrypt({ key: lock.key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aes)
  return { alg: 'RSA-OAEP-256+A256GCM', key_id: lock.key_id, wrapped_key: wrapped.toString('base64'), iv: iv.toString('base64'), data: data.toString('base64') }
}

// ---------- table shapes ----------
const qi = (c) => `"${String(c).replace(/"/g, '""')}"`
export async function exists(name) {
  return !!(await q('SELECT to_regclass($1) AS t', ['public.' + name]))[0]?.t
}
// Every column with its type, in table order, plus the primary key.
export async function shapeOf(name) {
  const cols = await q(
    `SELECT column_name AS name, data_type AS type, udt_name AS udt FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, [name])
  const pk = (await q(
    `SELECT a.attname AS name FROM pg_index i
     JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
     WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY array_position(i.indkey, a.attnum)`, ['public.' + name])).map((r) => r.name)
  return { columns: cols, primary_key: pk }
}
const secretCols = (name, cols) => cols.filter((c) => (SECRET_COLUMNS[name] || []).includes(c.name) || SECRET_NAME.test(c.name)).map((c) => c.name)

// What one backup table name means: which real table, which columns, which
// rows, and whether it goes out sealed.
export async function planFor(name) {
  const base = name.endsWith(SUFFIX) ? name.slice(0, -SUFFIX.length) : name
  const companion = base !== name
  const inPlain = Object.prototype.hasOwnProperty.call(TABLES, base)
  const inSealed = Object.prototype.hasOwnProperty.call(SEALED_TABLES, base)
  if (!(inPlain || inSealed) || (companion && !inPlain) || !(await exists(base))) return null
  const shape = await shapeOf(base)
  const all = shape.columns.map((c) => c.name)
  const order = inSealed ? SEALED_TABLES[base] : TABLES[base]
  if (inSealed) return { name, base, sealed: true, columns: all, where: '', order, shape }
  const secret = secretCols(base, shape.columns)
  const kv = KV_TABLES.has(base)
  if (!companion) return { name, base, sealed: false, columns: all.filter((c) => !secret.includes(c)), where: kv ? ` WHERE NOT (${KV_SECRET})` : '', order, shape }
  // companion
  if (kv) return { name, base, sealed: true, columns: all, where: ` WHERE ${KV_SECRET}`, order, shape, kv: true }
  if (!secret.length) return null
  const pkSecret = shape.primary_key.some((c) => secret.includes(c))
  const cols = pkSecret ? all : [...shape.primary_key, ...secret.filter((c) => !shape.primary_key.includes(c))]
  return { name, base, sealed: true, columns: cols, where: '', order, shape }
}
export function backupNames(base) {
  const names = [base]
  if (TABLES[base]) names.push(base + SUFFIX)
  return names
}

// One value as a backup cell: null, number, boolean or string. JSON columns
// are always JSON text (so a stored string "x" comes back as "\"x\"" and a
// restore can tell it from an object); arrays are JSON text; timestamps are
// ISO 8601 in UTC with microseconds (see selectCol).
export function cell(v, type) {
  if (v == null) return null
  if (type === 'json' || type === 'jsonb') return JSON.stringify(v)
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString()
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v
  if (typeof v === 'bigint') return v.toString()
  if (Buffer.isBuffer(v)) return v.toString('base64')
  return JSON.stringify(v)
}
// Timestamps keep Postgres' microseconds (a JS Date would cut them to ms, so a
// restored row would differ from the original).
export function selectCol(c, type) {
  if (type === 'timestamp with time zone') return `to_char(${qi(c)} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ${qi(c)}`
  if (type === 'timestamp without time zone') return `to_char(${qi(c)}, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS ${qi(c)}`
  if (type === 'date') return `to_char(${qi(c)}, 'YYYY-MM-DD') AS ${qi(c)}`
  return qi(c)
}
export const typeMap = (shape) => Object.fromEntries(shape.columns.map((c) => [c.name, c.type]))

async function countOf(plan) {
  return Number((await q(`SELECT count(*)::bigint AS n FROM ${qi(plan.base)}${plan.where}`))[0].n)
}

export async function backupIndex() {
  const lock = backupLock()
  const tables = []
  const excluded = [...EXCLUDED_TABLES]
  const names = [...Object.keys(TABLES).flatMap(backupNames), ...Object.keys(SEALED_TABLES)]
  for (const name of names) {
    const plan = await planFor(name)
    if (!plan) continue
    if (plan.sealed && !lock) { excluded.push({ name, reason: 'no_public_key' }); continue }
    const total = await countOf(plan)
    tables.push(plan.sealed ? { name, total, sealed: true } : { name, total })
  }
  return { app: 'ops', version: 2, generated_at: new Date().toISOString(), key_id: lock?.key_id || null, tables, excluded }
}

// One page of one backup table. null = unknown or excluded table;
// { error: 'no_public_key' } = sealed table but no usable lock.
export async function backupTable(name, offset, limit) {
  const plan = await planFor(name)
  if (!plan) return null
  const lock = plan.sealed ? backupLock() : null
  if (plan.sealed && !lock) return { error: 'no_public_key' }
  const types = typeMap(plan.shape)
  const total = await countOf(plan)
  const rows = await q(`SELECT ${plan.columns.map((c) => selectCol(c, types[c])).join(', ')} FROM ${qi(plan.base)}${plan.where} ORDER BY ${plan.order} LIMIT $1 OFFSET $2`, [limit, offset])
  const next = offset + rows.length < total && rows.length ? offset + rows.length : null
  const out = rows.map((r) => plan.columns.map((c) => cell(r[c], types[c])))
  const head = { name, total, next_offset: next, primary_key: plan.shape.primary_key }
  if (!plan.sealed) return { ...head, columns: plan.columns, rows: out }
  return { ...head, columns: null, rows: null, sealed: seal(lock, { columns: plan.columns, rows: out }) }
}
