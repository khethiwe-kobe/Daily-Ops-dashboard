import { backupAuthorised, backupIndex, backupTable } from '../../../lib/backup'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Read-only backup for Khethiwe's Google Sheet. Header X-Backup-Key must match
// BACKUP_KEY in Vercel. GET /api/backup lists the tables; GET
// /api/backup?table=<name>&offset=0&limit=1000 returns one page of rows.
// Secret tables and columns come back sealed (see lib/backup.js); with no
// BACKUP_PUBLIC_KEY they are listed as excluded and a page request gets 503.
const H = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }
const json = (v, status = 200) => Response.json(v, { status, headers: H })

export async function GET(request) {
  const auth = backupAuthorised(request)
  if (auth === 'unset') return json({ error: 'no_backup_key' }, 500)
  if (auth !== 'ok') { await new Promise((r) => setTimeout(r, 800)); return json({ error: 'wrong_key' }, 401) }
  const u = new URL(request.url)
  const table = u.searchParams.get('table')
  try {
    if (!table) return json(await backupIndex())
    const offset = Math.max(0, parseInt(u.searchParams.get('offset') || '0', 10) || 0)
    const limit = Math.min(2000, Math.max(1, parseInt(u.searchParams.get('limit') || '1000', 10) || 1000))
    const r = await backupTable(table, offset, limit)
    if (!r) return json({ error: 'unknown_table' }, 404)
    if (r.error) return json({ error: r.error }, 503)
    return json(r)
  } catch (e) {
    return json({ error: 'backup_failed', detail: String(e?.message || e).slice(0, 200) }, 500)
  }
}
