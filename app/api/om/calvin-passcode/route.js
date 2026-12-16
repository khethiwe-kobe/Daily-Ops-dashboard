import { admin, fail, ok } from '../_auth'
import { passcodeState, setPasscode } from '../../../../lib/innaderm/caselink'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The passcode Calvin uses to email customers from a case link. Never returned.
export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  try { return ok(await passcodeState()) } catch (e) { return fail(e) }
}
export async function POST(request) {
  const a = await admin(request); if (a.error) return a.error
  let b = null
  try { b = await request.json() } catch {}
  try {
    const r = await setPasscode(b?.passcode, a.s.name)
    if (r.error) return Response.json({ error: r.error }, { status: r.status || 400 })
    return ok(r)
  } catch (e) { return fail(e) }
}
