import { admin, fail, ok } from '../_auth'
import { KINDS, listItems, saveItem, deleteItem } from '../../../../lib/om/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  try {
    const out = {}
    for (const k of KINDS) out[k] = await listItems(k)
    return ok(out)
  } catch (e) { return fail(e) }
}

// { kind, id?, data, merge? } saves; { kind, id, delete: true } removes.
export async function POST(request) {
  const a = await admin(request); if (a.error) return a.error
  let b = null
  try { b = await request.json() } catch {}
  if (!b || !KINDS.includes(b.kind)) return Response.json({ error: 'kind required' }, { status: 400 })
  try {
    if (b.delete) { await deleteItem(b.kind, b.id); return ok({ deleted: true }) }
    return ok(await saveItem(b.kind, b.id, b.data || {}, a.s.name, { merge: !!b.merge }))
  } catch (e) { return fail(e) }
}
