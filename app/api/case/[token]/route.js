import { caseByToken, messageKashif } from '../../../../lib/innaderm/caselink'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Public, no login: the link token is the key. Never cached, never indexed.
const HEADERS = { 'Cache-Control': 'no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' }
const gone = () => Response.json({ error: 'This link has expired or was turned off. Ask the team for a new one.' }, { status: 404, headers: HEADERS })

export async function GET(request, { params }) {
  const { token } = await params
  try {
    const c = await caseByToken(token, { ua: request.headers.get('user-agent') })
    if (!c) return gone()
    return Response.json(c, { headers: HEADERS })
  } catch (e) { return Response.json({ error: 'Could not build the case right now.' }, { status: 500, headers: HEADERS }) }
}

// { message }: "Message Kashif". Shows on the ticket and on Khethiwe's dashboard.
export async function POST(request, { params }) {
  const { token } = await params
  let b = null
  try { b = await request.json() } catch {}
  try {
    const r = await messageKashif(token, b?.message, { ua: request.headers.get('user-agent') })
    return Response.json(r, { status: r.status || 200, headers: HEADERS })
  } catch (e) { return Response.json({ error: 'Could not send the message.' }, { status: 500, headers: HEADERS }) }
}
