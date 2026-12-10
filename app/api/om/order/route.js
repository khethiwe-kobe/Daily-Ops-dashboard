import { admin, fail, ok } from '../_auth'
import { orderDetail } from '../../../../lib/om/desk'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  const name = new URL(request.url).searchParams.get('name')
  try {
    const o = await orderDetail(name)
    return o ? ok(o) : Response.json({ error: 'Order not found' }, { status: 404 })
  } catch (e) { return fail(e) }
}
