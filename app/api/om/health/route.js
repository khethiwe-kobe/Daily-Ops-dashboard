import { chatReachable } from '../../../../lib/om/subs'
import { access, configured } from '../../../../lib/om/shop'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Unauthenticated, like /api/innaderm/health: says only whether each source
// answers and which Shopify scopes are still missing. No customer data.
async function shopify(brand) {
  if (!configured(brand)) return { connected: false, keysSet: false }
  try {
    const a = await access(brand)
    return { connected: !!a.connected, keysSet: true, missing: a.missing || [], failed: a.connected ? false : !!a.error }
  } catch {
    return { connected: false, keysSet: true, failed: true }
  }
}

export async function GET() {
  const chat = process.env.INNADERM_CLICKUP_TOKEN ? await chatReachable() : { ok: false, error: 'no token' }
  const [inn, ser] = await Promise.all([shopify('INN'), shopify('SER')])
  return Response.json({ clickupChat: chat.ok, clickupChatMessages: chat.messages ?? null, clickupError: chat.ok ? null : chat.error,
    loopInnaderm: !!process.env.INNADERM_LOOP_TOKEN, loopSerentia: !!process.env.SERENTIA_LOOP_TOKEN,
    shopifyInnaderm: inn, shopifySerentia: ser, serentiaStoreSet: !!process.env.SERENTIA_SHOPIFY_STORE }, { headers: { 'Cache-Control': 'no-store' } })
}
