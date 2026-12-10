import { admin, fail, ok } from '../_auth'
import { orderDetail, orderSearchLink } from '../../../../lib/om/desk'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  const name = new URL(request.url).searchParams.get('name')
  try {
    const o = await orderDetail(name)
    return ok(o || { notFound: true, name, link: orderSearchLink(name) })
  } catch (e) { return fail(e) }
}
