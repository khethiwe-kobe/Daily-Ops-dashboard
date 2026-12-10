import { admin, fail, ok } from '../_auth'
import { sendToKashif } from '../../../../lib/om/subs'
import { saveItem } from '../../../../lib/om/store'
import { logEvent } from '../../../../lib/innaderm/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Sends one message to Kashif's ClickUp DM, or a reply in the thread under one
// of his requests (replyTo = his message id). The page asks for a second click first.
export async function POST(request) {
  const a = await admin(request); if (a.error) return a.error
  let b = null
  try { b = await request.json() } catch {}
  const text = String(b?.text || '').trim()
  if (!text) return Response.json({ error: 'Write a message first.' }, { status: 400 })
  const replyTo = b?.replyTo ? String(b.replyTo) : null
  // doneKey: this message tells Kashif a request is done; remember that it was sent.
  const doneKey = b?.doneKey ? String(b.doneKey).slice(0, 120) : null
  try {
    const r = await sendToKashif(text, replyTo)
    await logEvent(a.s.name, 'om.kashif', { chars: text.length, thread: replyTo, done: doneKey })
    if (doneKey) await saveItem('sublog', doneKey, { toldKashifAt: Date.now() }, a.s.name, { merge: true })
    return ok(r)
  } catch (e) { return fail(e) }
}
