import { session } from '../../../lib/innaderm/auth'

// The OM desk is Khethiwe's own: admin keys only.
export async function admin(request) {
  const s = await session(request).catch(() => null)
  if (!s) return { error: Response.json({ error: 'unauthorized' }, { status: 401 }) }
  if (s.role !== 'admin') return { error: Response.json({ error: 'This page is for the Operations Manager.' }, { status: 403 }) }
  return { s }
}
export const fail = (e) => Response.json({ error: String(e?.message || e).slice(0, 300) }, { status: 500 })
export const ok = (v) => Response.json(v, { headers: { 'Cache-Control': 'no-store' } })
