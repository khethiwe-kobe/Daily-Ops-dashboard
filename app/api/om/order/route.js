import { admin, fail, ok } from '../_auth'
import { brandOf, orderByName } from '../../../../lib/om/shop'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// One order in full, live from the brand's Shopify (brand from ?brand= or the order prefix).
export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  const u = new URL(request.url)
  const name = u.searchParams.get('name') || ''
  const brand = brandOf(u.searchParams.get('brand') || (/^#?SER/i.test(name) ? 'SER' : 'INN'))
  try { return ok({ brand, ...(await orderByName(brand, name)) }) } catch (e) { return fail(e) }
}
