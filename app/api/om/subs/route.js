import { admin, fail, ok } from '../_auth'
import { subscriptionDesk } from '../../../../lib/om/subs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  const url = new URL(request.url)
  try { return ok(await subscriptionDesk({ fresh: url.searchParams.get('fresh') === '1' })) } catch (e) { return fail(e) }
}
