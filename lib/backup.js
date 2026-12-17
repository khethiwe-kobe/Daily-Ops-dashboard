import { createHash, timingSafeEqual } from 'node:crypto'
import { q } from './db'

// Read-only backup of the dashboards' data for Khethiwe's Google Sheet (17 Dec
// 2026). The tables come from an ALLOWLIST: a table added later is never
// backed up (and so never leaks) until someone adds it here on purpose.
// Secret columns are dropped by name and by pattern, and key/value settings
// rows whose key looks secret are skipped.

// name -> stable order (primary key or created time)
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

export const EXCLUDED_TABLES = [
  { name: 'inn_access_keys', reason: 'access key hashes' },
  { name: 'inn_sessions', reason: 'session token hashes' },
  { name: 'inn_login_attempts', reason: 'login attempts and IP addresses' },
  { name: 'inn_cache', reason: 'temporary copies of API data; may hold tokens' },
]

// Columns dropped by name, plus any column whose name looks secret.
const DROP_COLUMNS = {
  inn_case_links: ['token'],
  inn_cs_threads: ['customer_hash'],
  prom_votes: ['voter_token'],
}
const SECRET_NAME = /(token|secret|password|passcode|hash|api_?key|access_?key|private_?key|credential)/i
// Key/value tables: rows whose key looks secret are left out.
const KV_TABLES = new Set(['inn_settings', 'prom_settings'])

export function backupAuthorised(request) {
  const want = String(process.env.BACKUP_KEY || '').trim()
  if (!want) return 'unset'
  const got = String(request.headers.get('x-backup-key') || '').trim()
  const a = createHash('sha256').update(got).digest()
  const b = createHash('sha256').update(want).digest()
  return got && timingSafeEqual(a, b) ? 'ok' : 'wrong'
}

async function exists(name) {
  return !!(await q('SELECT to_regclass($1) AS t', ['public.' + name]))[0]?.t
}
async function columnsOf(name) {
  const rows = await q(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, [name])
  const all = rows.map((r) => r.column_name)
  const drop = new Set([...(DROP_COLUMNS[name] || []), ...all.filter((c) => SECRET_NAME.test(c))])
  return { keep: all.filter((c) => !drop.has(c)), dropped: all.filter((c) => drop.has(c)) }
}
const kvWhere = (name) => (KV_TABLES.has(name) ? ` WHERE key !~* '${SECRET_NAME.source}'` : '')

function cell(v) {
  if (v == null) return null
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString()
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v
  if (typeof v === 'bigint') return v.toString()
  if (Buffer.isBuffer(v)) return v.toString('base64')
  return JSON.stringify(v)
}

export async function backupIndex() {
  const tables = []
  const excluded = [...EXCLUDED_TABLES]
  for (const name of Object.keys(TABLES)) {
    if (!(await exists(name))) continue
    const { dropped } = await columnsOf(name)
    for (const c of dropped) excluded.push({ name: `${name}.${c}`, reason: 'secret column (token, key or hash)' })
    if (KV_TABLES.has(name)) excluded.push({ name: `${name} rows with a secret-looking key`, reason: 'settings rows such as stored key hashes' })
    const total = Number((await q(`SELECT count(*)::bigint AS n FROM ${name}${kvWhere(name)}`))[0].n)
    tables.push({ name, total })
  }
  return { app: 'ops', version: 1, generated_at: new Date().toISOString(), tables, excluded }
}

export async function backupTable(name, offset, limit) {
  if (!Object.prototype.hasOwnProperty.call(TABLES, name) || !(await exists(name))) return null
  const { keep } = await columnsOf(name)
  const cols = keep.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ')
  const total = Number((await q(`SELECT count(*)::bigint AS n FROM ${name}${kvWhere(name)}`))[0].n)
  const rows = await q(`SELECT ${cols} FROM ${name}${kvWhere(name)} ORDER BY ${TABLES[name]} LIMIT $1 OFFSET $2`, [limit, offset])
  const next = offset + rows.length < total && rows.length ? offset + rows.length : null
  return { name, columns: keep, rows: rows.map((r) => keep.map((c) => cell(r[c]))), total, next_offset: next }
}
