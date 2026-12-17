import { db, q } from './db'
import { TABLES, SEALED_TABLES, SUFFIX, exists, shapeOf, cell, typeMap, selectCol, backupLock, backupTable, backupNames, planFor } from './backup'

// Restore from the Google Sheet backup (v2, 17 Dec 2026). Admin sign-in only;
// the backup key is never accepted here. Sealed files are opened in her
// browser, so this only ever receives the rows she chose to restore.
// Rows are upserted by primary key, one transaction per chunk. Merge keeps
// rows that are only in the live data; Replace also removes them at the end
// (after every chunk is in), and only when she typed the table's name.

// Restore order: a table must come after the tables it references.
export const ORDER = [
  'inn_access_keys', 'inn_sessions', 'inn_login_attempts',
  ...Object.keys(TABLES),
]
export const MAX_ROWS = 1000

const qi = (c) => `"${String(c).replace(/"/g, '""')}"`
const allowed = (t) => Object.prototype.hasOwnProperty.call(TABLES, t) || Object.prototype.hasOwnProperty.call(SEALED_TABLES, t)

export async function tableInfo(table) {
  if (!allowed(table)) throw httpError(404, 'unknown_table')
  if (!(await exists(table))) return { table, exists: false, order: ORDER.indexOf(table) }
  const shape = await shapeOf(table)
  const total = Number((await q(`SELECT count(*)::bigint AS n FROM ${qi(table)}`))[0].n)
  return { table, exists: true, columns: shape.columns.map((c) => c.name), primary_key: shape.primary_key, total, order: ORDER.indexOf(table), sealed: !!SEALED_TABLES[table] }
}

export function httpError(status, message) { const e = new Error(message); e.status = status; return e }

// Checks the incoming chunk against the live table and turns each row into an
// object Postgres can read with json_populate_recordset.
async function prepare(table, columns, rows) {
  if (!allowed(table)) throw httpError(404, 'unknown_table')
  if (!(await exists(table))) throw httpError(409, `${table} does not exist on the site yet`)
  const shape = await shapeOf(table)
  if (shape.primary_key.length !== 1) throw httpError(409, `${table} has no single-column primary key`)
  const pk = shape.primary_key[0]
  const types = typeMap(shape)
  if (!Array.isArray(columns) || !columns.length || !Array.isArray(rows)) throw httpError(400, 'columns and rows are required')
  if (rows.length > MAX_ROWS) throw httpError(400, `at most ${MAX_ROWS} rows per chunk`)
  const bad = columns.filter((c) => !types[c])
  if (bad.length) throw httpError(400, `not columns of ${table}: ${bad.join(', ')}`)
  if (new Set(columns).size !== columns.length) throw httpError(400, 'duplicate column')
  if (!columns.includes(pk)) throw httpError(400, `the file has no ${pk} column, so its rows can't be matched`)
  const objs = rows.map((r, i) => {
    if (!Array.isArray(r) || r.length !== columns.length) throw httpError(400, `row ${i + 1} has the wrong number of cells`)
    const o = {}
    columns.forEach((c, j) => {
      let v = r[j]
      if (v != null && typeof v === 'object') throw httpError(400, `row ${i + 1}, ${c}: cells must be text, numbers or true/false`)
      const t = types[c]
      if (v != null && (t === 'json' || t === 'jsonb' || t === 'ARRAY')) {
        try { v = JSON.parse(v) } catch { throw httpError(400, `row ${i + 1}, ${c}: not valid JSON`) }
      }
      o[c] = v
    })
    if (o[pk] == null) throw httpError(400, `row ${i + 1} has no ${pk}`)
    return o
  })
  return { shape, pk, types, objs }
}

// add / update / same for one chunk, compared with the live rows.
export async function previewChunk(table, columns, rows) {
  const { pk, types } = await prepare(table, columns, rows)
  const keys = rows.map((r) => String(r[columns.indexOf(pk)]))
  const live = await q(`SELECT ${columns.map((c) => selectCol(c, types[c])).join(', ')} FROM ${qi(table)} WHERE ${qi(pk)}::text = ANY($1::text[])`, [keys])
  const byKey = new Map(live.map((r) => [String(r[pk]), r]))
  let add = 0, update = 0, same = 0
  const pki = columns.indexOf(pk)
  for (const r of rows) {
    const l = byKey.get(String(r[pki]))
    if (!l) { add++; continue }
    const diff = columns.some((c, j) => !sameCell(cell(l[c], types[c]), r[j], types[c]))
    diff ? update++ : same++
  }
  return { add, update, same }
}
// Numbers may arrive as text (e.g. from a sheet); compare loosely for those.
function sameCell(live, inc, type) {
  if (live === inc) return true
  if (live == null || inc == null) return false
  if (type === 'json' || type === 'jsonb' || type === 'ARRAY') { try { return JSON.stringify(JSON.parse(inc)) === live } catch { return false } }
  if (/timestamp|date/.test(type)) { const a = Date.parse(live), b = Date.parse(inc); return !isNaN(a) && a === b }
  return String(live) === String(inc)
}

// Upserts one chunk in one transaction. Returns how many rows were added and
// changed (rows that are already identical are left alone).
export async function applyChunk(table, columns, rows) {
  const { pk, objs } = await prepare(table, columns, rows)
  const cols = columns.map(qi).join(', ')
  const rest = columns.filter((c) => c !== pk)
  const onConflict = rest.length
    ? `DO UPDATE SET ${rest.map((c) => `${qi(c)} = EXCLUDED.${qi(c)}`).join(', ')} WHERE (${rest.map((c) => `t.${qi(c)}`).join(', ')}, NULL) IS DISTINCT FROM (${rest.map((c) => `EXCLUDED.${qi(c)}`).join(', ')}, NULL)`
    : 'DO NOTHING'
  const sql = `INSERT INTO ${qi(table)} AS t (${cols})
    SELECT ${cols} FROM json_populate_recordset(NULL::${qi(table)}, $1::json)
    ON CONFLICT (${qi(pk)}) ${onConflict}
    RETURNING (xmax = 0) AS added`
  const c = await db().connect()
  try {
    await c.query('BEGIN')
    const r = await c.query(sql, [JSON.stringify(objs)])
    await bumpSequence(c, table, pk)
    await c.query('COMMIT')
    const added = r.rows.filter((x) => x.added).length
    return { added, updated: r.rows.length - added }
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw httpError(409, `${table}: ${String(e.message || e).slice(0, 240)}`)
  } finally { c.release() }
}

// Replace mode, last step: remove live rows whose key is not in the backup.
export async function pruneTable(table, keep, confirm) {
  if (!allowed(table)) throw httpError(404, 'unknown_table')
  if (confirm !== table) throw httpError(400, 'type the table name to confirm Replace')
  if (!Array.isArray(keep) || !keep.length) throw httpError(400, 'the backup has no rows for this table, so nothing was removed')
  const shape = await shapeOf(table)
  if (shape.primary_key.length !== 1) throw httpError(409, `${table} has no single-column primary key`)
  const pk = shape.primary_key[0]
  const c = await db().connect()
  try {
    await c.query('BEGIN')
    const r = await c.query(`DELETE FROM ${qi(table)} WHERE NOT (${qi(pk)}::text = ANY($1::text[]))`, [keep.map(String)])
    await c.query('COMMIT')
    return { removed: r.rowCount }
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw httpError(409, `${table}: ${String(e.message || e).slice(0, 240)}`)
  } finally { c.release() }
}

// Rows restored with their old ids must not collide with the next new row.
async function bumpSequence(c, table, pk) {
  const seq = (await c.query('SELECT pg_get_serial_sequence($1, $2) AS s', ['public.' + table, pk])).rows[0]?.s
  if (!seq) return
  await c.query(`SELECT setval($1, m) FROM (SELECT max(${qi(pk)})::bigint AS m FROM ${qi(table)}) x WHERE m IS NOT NULL`, [seq])
}

// "Download current data first": the live table in the same form as the
// backup files (secret parts sealed, never plain).
export async function exportPage(name, offset, limit) {
  const base = name.endsWith(SUFFIX) ? name.slice(0, -SUFFIX.length) : name
  if (!allowed(base)) throw httpError(404, 'unknown_table')
  const r = await backupTable(name, offset, limit)
  if (!r) throw httpError(404, 'unknown_table')
  if (r.error) throw httpError(503, 'BACKUP_PUBLIC_KEY is not set, so secret parts cannot be downloaded sealed')
  return r
}
// The backup files that make up one table: itself, plus its sealed
// __secrets companion when it has secret columns or rows.
export async function exportNames(table) {
  if (!allowed(table)) throw httpError(404, 'unknown_table')
  const out = []
  for (const n of SEALED_TABLES[table] ? [table] : backupNames(table)) if (await planFor(n)) out.push(n)
  return out
}

export function lockInfo() {
  const l = backupLock()
  return { public_key_set: !!String(process.env.BACKUP_PUBLIC_KEY || '').trim(), valid: !!l, key_id: l?.key_id || null, bits: l?.bits || null }
}
