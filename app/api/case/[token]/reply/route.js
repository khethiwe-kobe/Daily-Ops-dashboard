import { replyByToken } from '../../../../../lib/innaderm/caselink'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const HEADERS = { 'Cache-Control': 'no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' }

// { body, signoff, confirm: true, passcode? | device? } queues a reply to the
// customer in the same Gmail thread (sent by the support inbox's script).
export async function POST(request, { params }) {
  const { token } = await params
  let b = null
  try { b = await request.json() } catch {}
  try {
    const r = await replyByToken(token, b || {}, { ua: request.headers.get('user-agent') })
    return Response.json(r, { status: r.status || 200, headers: HEADERS })
  } catch (e) { return Response.json({ error: 'Could not queue the reply.' }, { status: 500, headers: HEADERS }) }
}
