import { session, unauthorized } from '../../../../../../lib/innaderm/auth'
import { linkFor, revokeLinks } from '../../../../../../lib/innaderm/caselink'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// { id, note? } makes (or returns) the ticket's share link, with Kashif's message for Calvin; { id, fresh: true } makes a
// new one; { id, revoke: true } turns every link for the ticket off.
export async function POST(request) {
  const s = await session(request).catch(() => null)
  if (!s) return unauthorized()
  let b = null
  try { b = await request.json() } catch {}
  const id = String(b?.id || '')
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) return Response.json({ error: 'id required' }, { status: 400 })
  try {
    const r = b.revoke ? await revokeLinks(id, s.name) : await linkFor(id, s.name, { fresh: !!b.fresh, note: typeof b.note === 'string' ? b.note : null })
    return Response.json(r, { status: r.status || 200, headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return Response.json({ error: String(e?.message || e).slice(0, 200) }, { status: 500 }) }
}
