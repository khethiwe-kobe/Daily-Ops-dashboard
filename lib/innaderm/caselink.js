import { randomBytes } from 'node:crypto'
import { q } from '../db'
import { logEvent } from './db'
import { ensureBoard, boardData, queueDraft, cancelQueued } from './csboard'
import { getSettings } from './settings'
import { ensureOm, saveItem } from '../om/store'

// Shareable case links (16 Dec 2026). Kashif or Khethiwe makes one from a
// ticket; Calvin opens it without a login and gets the same ticket view as the
// Support board (emails, orders, Loop, the reply box), for that customer only.
// He can reply to the customer like Kashif does, and message Kashif.
// Safety: 256-bit random token, 30-day expiry, revocable, every open logged,
// built live from the database at view time (no snapshot), no-store/noindex.
const DAYS = 30
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/
export const BASE = (process.env.PUBLIC_BASE_URL || 'https://daily-ops-dashboard-eight.vercel.app').replace(/\/$/, '')
export const caseUrl = (token) => `${BASE}/case/${token}`

let ready
export function ensureLinks() {
  if (ready) return ready
  ready = (async () => {
    await ensureBoard()
    await q(`CREATE TABLE IF NOT EXISTS inn_case_links (
      token TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      revoked_by TEXT,
      opens INTEGER NOT NULL DEFAULT 0,
      last_opened_at TIMESTAMPTZ,
      answers INTEGER NOT NULL DEFAULT 0
    )`)
    await q(`CREATE INDEX IF NOT EXISTS idx_inn_case_links_thread ON inn_case_links (thread_id, created_at DESC)`)
    // What the sharer (usually Kashif) wants Calvin to look at. Shown on top.
    await q(`ALTER TABLE inn_case_links ADD COLUMN IF NOT EXISTS note TEXT`)
  })()
  ready.catch(() => { ready = null })
  return ready
}

const shape = (r) => (r ? { url: caseUrl(r.token), createdBy: r.created_by, createdAt: r.created_at, expiresAt: r.expires_at, opens: r.opens, lastOpenedAt: r.last_opened_at, note: r.note || '' } : null)

// The live link for a ticket, making one if there is none (or it expired).
export async function linkFor(threadId, actor, { fresh = false, note = null } = {}) {
  const msg = note == null ? null : String(note).replace(/\r\n?/g, '\n').trim().slice(0, 3000)
  await ensureLinks()
  const t = await q('SELECT id FROM inn_cs_threads WHERE id = $1', [threadId])
  if (!t.length) return { error: 'unknown ticket', status: 404 }
  if (!fresh) {
    const cur = (await q(`SELECT * FROM inn_case_links WHERE thread_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [threadId]))[0]
    if (cur) {
      if (msg != null && msg !== (cur.note || '')) { await q('UPDATE inn_case_links SET note = $2 WHERE token = $1', [cur.token, msg || null]); cur.note = msg }
      return { ok: true, link: shape(cur) }
    }
  }
  const token = randomBytes(32).toString('base64url')
  const r = (await q(`INSERT INTO inn_case_links (token, thread_id, created_by, expires_at, note) VALUES ($1, $2, $3, now() + interval '${DAYS} days', $4) RETURNING *`, [token, threadId, actor, msg || null]))[0]
  await logEvent(actor, 'case.link', { thread: threadId })
  return { ok: true, link: shape(r) }
}

export async function revokeLinks(threadId, actor) {
  await ensureLinks()
  const r = await q(`UPDATE inn_case_links SET revoked_at = now(), revoked_by = $2 WHERE thread_id = $1 AND revoked_at IS NULL RETURNING token`, [threadId, actor])
  await logEvent(actor, 'case.revoke', { thread: threadId, n: r.length })
  return { ok: true, revoked: r.length }
}

// Active links for the board's tickets.
export async function linksForThreads(ids) {
  if (!ids.length) return {}
  await ensureLinks()
  const rows = await q(`SELECT DISTINCT ON (thread_id) * FROM inn_case_links WHERE thread_id = ANY($1) AND revoked_at IS NULL AND expires_at > now() ORDER BY thread_id, created_at DESC`, [ids])
  return Object.fromEntries(rows.map((r) => [r.thread_id, shape(r)]))
}

async function linkRow(token) {
  if (!TOKEN_RE.test(String(token || ''))) return null
  await ensureLinks()
  const r = (await q('SELECT * FROM inn_case_links WHERE token = $1', [token]))[0]
  if (!r || r.revoked_at || new Date(r.expires_at) < new Date()) return null
  return r
}

// The Support board's data, for this customer's tickets only (every email
// thread from the same address, as the board merges them). Built live.
async function caseScope(link) {
  const main = (await q('SELECT id, customer_email FROM inn_cs_threads WHERE id = $1', [link.thread_id]))[0]
  if (!main) return null
  const ids = main.customer_email
    ? (await q('SELECT id FROM inn_cs_threads WHERE customer_email = $1 OR id = $2 ORDER BY last_in_at DESC NULLS LAST LIMIT 30', [main.customer_email, main.id])).map((r) => r.id)
    : [main.id]
  return { mainId: main.id, ids }
}

export async function caseByToken(token, meta = {}) {
  const link = await linkRow(token)
  if (!link) return null
  const scope = await caseScope(link)
  if (!scope) return null
  await q('UPDATE inn_case_links SET opens = opens + 1, last_opened_at = now() WHERE token = $1', [token])
  await logEvent('case link', 'case.open', { thread: link.thread_id, ua: String(meta.ua || '').slice(0, 120) })
  const { settings } = await getSettings()
  const b = await boardData({ settings, onlyIds: scope.ids })
  for (const t of b.tickets) delete t.caseLink
  // Every email in every thread with this customer, oldest first. Full text
  // comes from Gmail script v6; before that, the customer's first and latest
  // messages fall back to the excerpts the board already has.
  const msgs = await q('SELECT thread_id, at, dir, agent, body FROM inn_cs_messages WHERE thread_id = ANY($1) ORDER BY at', [scope.ids])
  const threads = {}
  for (const t of b.tickets) threads[t.id] = []
  for (const m of msgs) (threads[m.thread_id] ||= []).push({ at: m.at, dir: m.dir, from: m.dir === 'out' ? (m.agent || 'InnaDerm support') : 'Customer', text: m.body || null })
  for (const t of b.tickets) {
    const list = threads[t.id] || []
    const ins = list.filter((m) => m.dir === 'in')
    if (ins[0] && !ins[0].text && t.excerpt) { ins[0].text = t.excerpt; ins[0].partial = true }
    const last = ins[ins.length - 1]
    if (last && !last.text && t.lastExcerpt) { last.text = t.lastExcerpt; last.partial = true }
  }
  return { ...b, threads, caseMode: { mainId: scope.mainId, sharedBy: link.created_by, sharedAt: link.created_at, expiresAt: link.expires_at, note: link.note || '' } }
}

// Calvin's reply to the customer: the board's own "Send reply" / "Put in
// Gmail as draft" queue, signed and logged as Calvin. Only on this
// customer's tickets, and only while the link is live.
export async function draftByToken(token, body, meta = {}) {
  const link = await linkRow(token)
  if (!link) return { error: 'This link has expired or was turned off.', status: 404 }
  const scope = await caseScope(link)
  const id = String(body?.id || '')
  if (!scope || !scope.ids.includes(id)) return { error: 'That ticket is not part of this case.', status: 403 }
  const actor = 'Calvin'
  if (body.cancel) return cancelQueued(id, body.cancel, actor)
  const r = await queueDraft(id, { body: body.body, template: body.template, category: body.category, action: body.action === 'send' ? 'send' : 'draft', source: 'agent' }, actor)
  if (!r.error) await logEvent(actor, 'case.reply', { thread: id, action: body.action, ua: String(meta.ua || '').slice(0, 120) })
  return r
}

// "Message Kashif": Calvin's note to the team. It shows on the ticket (as
// Calvin's answer) and on Khethiwe's dashboard.
export async function messageKashif(token, text, meta = {}) {
  const link = await linkRow(token)
  if (!link) return { error: 'This link has expired or was turned off.', status: 404 }
  const msg = String(text || '').trim()
  if (!msg) return { error: 'Write the message first.', status: 400 }
  if (msg.length > 3000) return { error: 'The message is too long.', status: 400 }
  if (link.answers >= 50) return { error: 'Too many messages on this link. Use ClickUp instead.', status: 429 }
  await ensureOm()
  const id = 'esc_' + link.thread_id
  const cur = (await q(`SELECT data FROM om_items WHERE id = $1 AND kind = 'escalation' AND deleted_at IS NULL`, [id]))[0]?.data
  const base = cur ? {} : { thread: link.thread_id, by: link.created_by || 'team', at: Date.now(), via: 'link', reason: 'Shared case link', question: '' }
  await saveItem('escalation', id, { ...base, to: 'calvin', calvinAnswer: msg, calvinAnsweredAt: Date.now(), status: 'answered' }, 'Calvin (case link)', { merge: true })
  await q('UPDATE inn_case_links SET answers = answers + 1 WHERE token = $1', [token])
  await logEvent('Calvin (case link)', 'case.message', { thread: link.thread_id, ua: String(meta.ua || '').slice(0, 120) })
  return { ok: true, message: msg, at: Date.now() }
}
