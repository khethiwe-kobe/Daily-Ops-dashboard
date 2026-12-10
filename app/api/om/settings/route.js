import { admin, fail, ok } from '../_auth'
import { getOmSettings, saveOmSettings } from '../../../../lib/om/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  try { return ok(await getOmSettings()) } catch (e) { return fail(e) }
}
export async function POST(request) {
  const a = await admin(request); if (a.error) return a.error
  let b = null
  try { b = await request.json() } catch {}
  try { return ok(await saveOmSettings(b || {}, a.s.name)) } catch (e) { return fail(e) }
}
