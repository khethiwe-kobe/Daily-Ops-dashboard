import { admin, fail, ok } from '../_auth'
import { access, brandOf, disputeLink, fulfilment, logAccessTasks, offers, rates } from '../../../../lib/om/shop'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Live Shopify parts of the Command Center, per brand:
// ?part=access | fulfil | rates&period=month|last|30 | offers | dlink | dlinkall, &brand=INN|SER
export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  const u = new URL(request.url)
  const brand = brandOf(u.searchParams.get('brand'))
  const part = u.searchParams.get('part')
  try {
    if (part === 'access') {
      const both = await Promise.all([access('INN'), access('SER')])
      await logAccessTasks(both, a.s.name).catch(() => {})
      return ok({ brands: { INN: both[0], SER: both[1] } })
    }
    const acc = await access(brand)
    if (!acc.connected) return ok({ brand, notConnected: true, access: acc })
    if (part === 'fulfil') return ok(await fulfilment(brand))
    if (part === 'rates') return ok(await rates(brand, ['month', 'last', '30'].includes(u.searchParams.get('period')) ? u.searchParams.get('period') : 'month'))
    if (part === 'offers') return ok(await offers(brand))
    if (part === 'dlink') return ok(await disputeLink(brand))
    if (part === 'dlinkall') return ok(await disputeLink(brand, true))
    return Response.json({ error: 'unknown part' }, { status: 400 })
  } catch (e) { return fail(e) }
}
