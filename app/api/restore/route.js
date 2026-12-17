import { admin } from '../om/_auth'
import { logEvent } from '../../../lib/innaderm/db'
import { tableInfo, previewChunk, applyChunk, pruneTable, exportPage, exportNames, lockInfo, ORDER } from '../../../lib/restore'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Restore from the backup (used by /restore). Admin sign-in only.
// POST { action, ... }:
//   lock                                   -> is BACKUP_PUBLIC_KEY set, and its key id
//   info    { table }                      -> columns, primary key, live row count
//   preview { table, columns, rows }       -> { add, update, same } for this chunk
//   apply   { table, columns, rows, mode } -> upsert this chunk (one transaction)
//   prune   { table, keep, confirm }       -> Replace mode: remove live rows not in the backup
//   export  { name, offset, limit }        -> live data as a backup page (secret parts sealed)
const H = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }
const json = (v, status = 200) => Response.json(v, { status, headers: H })

export async function POST(request) {
  const { s, error } = await admin(request)
  if (error) return error
  let b
  try { b = await request.json() } catch { return json({ error: 'bad_json' }, 400) }
  const who = s.name || 'admin'
  try {
    switch (b?.action) {
      case 'lock': return json(lockInfo())
      case 'info': return json(await tableInfo(String(b.table || '')))
      case 'order': return json({ order: ORDER })
      case 'preview': return json(await previewChunk(String(b.table || ''), b.columns, b.rows))
      case 'apply': {
        const r = await applyChunk(String(b.table || ''), b.columns, b.rows)
        await logEvent(who, 'restore_chunk', { table: b.table, mode: b.mode === 'replace' ? 'replace' : 'merge', rows: b.rows.length, ...r, run: String(b.run || '').slice(0, 40) })
        return json(r)
      }
      case 'prune': {
        const r = await pruneTable(String(b.table || ''), b.keep, b.confirm)
        await logEvent(who, 'restore_replace', { table: b.table, kept: b.keep.length, ...r, run: String(b.run || '').slice(0, 40) })
        return json(r)
      }
      case 'done': {
        // One summary line per restore run, for the audit trail.
        await logEvent(who, 'restore', { run: String(b.run || '').slice(0, 40), files: Array.isArray(b.files) ? b.files.slice(0, 50).map(String) : [], tables: b.tables && typeof b.tables === 'object' ? b.tables : {} })
        return json({ ok: true })
      }
      case 'export': {
        const offset = Math.max(0, parseInt(b.offset || 0, 10) || 0)
        const limit = Math.min(2000, Math.max(1, parseInt(b.limit || 1000, 10) || 1000))
        return json(await exportPage(String(b.name || ''), offset, limit))
      }
      case 'export_names': return json({ names: await exportNames(String(b.table || '')) })
      default: return json({ error: 'unknown_action' }, 400)
    }
  } catch (e) {
    return json({ error: String(e?.message || e).slice(0, 300) }, e?.status || 500)
  }
}
