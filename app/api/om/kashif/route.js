import { admin, fail, ok } from '../_auth'
import { sendToKashif } from '../../../../lib/om/subs'
import { logEvent } from '../../../../lib/innaderm/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Sends one message to Kashif's ClickUp DM. The page asks for a second click first.
export async function POST(request) {
  const a = await admin(request); if (a.error) return a.error
  let b = null
  try { b = await request.json() } catch {}
  const text = String(b?.text || '').trim()
  if (!text) return Response.json({ error: 'Write a message first.' }, { status: 400 })
  try { const r = await sendToKashif(text); await logEvent(a.s.name, 'om.kashif', { chars: text.length }); return ok(r) } catch (e) { return fail(e) }
}
