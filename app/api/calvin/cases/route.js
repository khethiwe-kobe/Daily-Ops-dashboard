import { session, unauthorized } from '../../../../lib/innaderm/auth'
import { calvinCases, calvinAct } from '../../../../lib/om/calvin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const ok = (v) => Response.json(v, { headers: { 'Cache-Control': 'no-store' } })
const fail = (e) => Response.json({ error: String(e?.message || e).slice(0, 300) }, { status: 500 })
async function admin(request) {
  const s = await session(request).catch(() => null)
  if (!s) return { error: unauthorized() }
  if (s.role !== 'admin') return { error: Response.json({ error: 'This page needs an admin key.' }, { status: 403 }) }
  return { s }
}

export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  try { return ok({ ...(await calvinCases({ includeDone: new URL(request.url).searchParams.get('done') === '1' })), me: a.s.name }) } catch (e) { return fail(e) }
}

// { id, action: 'answer' | 'done', text? }
export async function POST(request) {
  const a = await admin(request); if (a.error) return a.error
  let b = null
  try { b = await request.json() } catch {}
  try {
    const r = await calvinAct(b?.id, b?.action, b?.text, a.s.name)
    if (r.error) return Response.json({ error: r.error }, { status: r.status || 400 })
    return ok(r)
  } catch (e) { return fail(e) }
}
