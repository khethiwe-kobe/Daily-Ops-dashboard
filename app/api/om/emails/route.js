import { admin, fail, ok } from '../_auth'
import { brandOf } from '../../../../lib/om/shop'
import { orderEmails } from '../../../../lib/om/emails'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Support emails for one order: ?order=#INN123&email=…&name=…&brand=INN|SER
export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  const u = new URL(request.url)
  const order = u.searchParams.get('order') || ''
  const brand = brandOf(u.searchParams.get('brand') || (/^#?SER/i.test(order) ? 'SER' : 'INN'))
  try { return ok(await orderEmails({ brand, order, email: u.searchParams.get('email'), name: u.searchParams.get('name') })) } catch (e) { return fail(e) }
}
