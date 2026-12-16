import { draftByToken } from '../../../../../lib/innaderm/caselink'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const HEADERS = { 'Cache-Control': 'no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' }

// The board's reply queue for Calvin on a shared case: { id, body, template,
// category, action: 'send' | 'draft' } or { id, cancel: draftId }.
export async function POST(request, { params }) {
  const { token } = await params
  let b = null
  try { b = await request.json() } catch {}
  try {
    const r = await draftByToken(token, b || {}, { ua: request.headers.get('user-agent') })
    return Response.json(r, { status: r.status || 200, headers: HEADERS })
  } catch (e) { return Response.json({ error: 'Could not queue the reply.' }, { status: 500, headers: HEADERS }) }
}
