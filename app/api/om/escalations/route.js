import { admin, fail, ok } from '../_auth'
import { listEscalations, actOnEscalation } from '../../../../lib/om/escalations'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  try { return ok(await listEscalations({ fresh: new URL(request.url).searchParams.get('fresh') === '1' })) } catch (e) { return fail(e) }
}

// { id, action: 'answer' | 'forward' | 'done', text? }
export async function POST(request) {
  const a = await admin(request); if (a.error) return a.error
  let b = null
  try { b = await request.json() } catch {}
  try {
    const r = await actOnEscalation(b?.id, b?.action, b?.text, a.s.name)
    if (r.error) return Response.json({ error: r.error }, { status: r.status || 400 })
    return ok(r)
  } catch (e) { return fail(e) }
}
