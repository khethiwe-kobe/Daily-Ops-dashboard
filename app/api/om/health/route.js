import { chatReachable } from '../../../../lib/om/subs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Unauthenticated, like /api/innaderm/health: says only whether each source
// answers. No customer data.
export async function GET() {
  const chat = process.env.INNADERM_CLICKUP_TOKEN ? await chatReachable() : { ok: false, error: 'no token' }
  return Response.json({ clickupChat: chat.ok, clickupChatMessages: chat.messages ?? null, clickupError: chat.ok ? null : chat.error,
    loopInnaderm: !!process.env.INNADERM_LOOP_TOKEN, loopSerentia: !!process.env.SERENTIA_LOOP_TOKEN }, { headers: { 'Cache-Control': 'no-store' } })
}
