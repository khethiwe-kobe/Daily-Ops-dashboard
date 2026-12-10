import { admin, fail, ok } from '../_auth'
import { fulfilmentWatch, riskThreads, calvinRates } from '../../../../lib/om/desk'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request) {
  const a = await admin(request); if (a.error) return a.error
  const part = async (fn) => { try { return await fn() } catch (e) { return { error: String(e.message || e).slice(0, 200) } } }
  try {
    const [fulfilment, risk, rates] = await Promise.all([part(fulfilmentWatch), part(riskThreads), part(calvinRates)])
    return ok({ fulfilment, risk, rates, me: a.s.name })
  } catch (e) { return fail(e) }
}
