import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { q } from '../db'
import { logEvent, cacheGet, cacheSet } from './db'
import { ensureBoard, gmailLink, subscriptionsFor, clickupTaskInfo, queueDraft } from './csboard'
import { ordersByEmail, isReplacement, disputeLink } from '../om/shop'
import { ensureOm, saveItem } from '../om/store'

// Shareable case links (16 Dec 2026). Kashif or Khethiwe makes one from a
// ticket; Calvin opens it without a login and sees the whole case on one
// page: customer, every order (with Shopify links), Loop, every email thread
// with this customer in full, the escalation and the internal notes.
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
  })()
  ready.catch(() => { ready = null })
  return ready
}

const shape = (r) => (r ? { url: caseUrl(r.token), createdBy: r.created_by, createdAt: r.created_at, expiresAt: r.expires_at, opens: r.opens, lastOpenedAt: r.last_opened_at } : null)

// The live link for a ticket, making one if there is none (or it expired).
export async function linkFor(threadId, actor, { fresh = false } = {}) {
  await ensureLinks()
  const t = await q('SELECT id FROM inn_cs_threads WHERE id = $1', [threadId])
  if (!t.length) return { error: 'unknown ticket', status: 404 }
  if (!fresh) {
    const cur = (await q(`SELECT * FROM inn_case_links WHERE thread_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [threadId]))[0]
    if (cur) return { ok: true, link: shape(cur) }
  }
  const token = randomBytes(32).toString('base64url')
  const r = (await q(`INSERT INTO inn_case_links (token, thread_id, created_by, expires_at) VALUES ($1, $2, $3, now() + interval '${DAYS} days') RETURNING *`, [token, threadId, actor]))[0]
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

// Everything for the public case page, built now from the database, Shopify and Loop.
export async function caseByToken(token, meta = {}) {
  const link = await linkRow(token)
  if (!link) return null
  await q('UPDATE inn_case_links SET opens = opens + 1, last_opened_at = now() WHERE token = $1', [token])
  await logEvent('case link', 'case.open', { thread: link.thread_id, ua: String(meta.ua || '').slice(0, 120) })
  const main = (await q(
    `SELECT t.*, COALESCE(b.category_override, t.category) AS cat, b.status AS board_status, b.note, b.reason AS cust_reason, b.reason_note, b.updated_by AS status_by, b.updated_at AS status_at
     FROM inn_cs_threads t LEFT JOIN inn_cs_board b ON b.thread_id = t.id WHERE t.id = $1`, [link.thread_id]))[0]
  if (!main) return null
  const email = main.customer_email || null
  // Every thread with this customer (by email), newest first.
  const threads = email
    ? await q(`SELECT t.*, COALESCE(b.category_override, t.category) AS cat, b.status AS board_status, b.note FROM inn_cs_threads t LEFT JOIN inn_cs_board b ON b.thread_id = t.id
        WHERE t.customer_email = $1 OR t.id = $2 ORDER BY t.last_in_at DESC NULLS LAST LIMIT 20`, [email, main.id])
    : [main]
  const msgs = await q(`SELECT thread_id, id, at, dir, agent, body FROM inn_cs_messages WHERE thread_id = ANY($1) ORDER BY at`, [threads.map((t) => t.id)])
  const byThread = {}
  for (const m of msgs) (byThread[m.thread_id] ||= []).push({ at: m.at, from: m.dir === 'out' ? (m.agent ? `${m.agent} (InnaDerm)` : 'InnaDerm support') : 'Customer', dir: m.dir, text: m.body || null })
  const threadList = threads.map((t) => ({
    id: t.id, main: t.id === main.id, subject: t.subject || '(no subject)', category: t.cat, status: t.board_status || null, note: t.note || '', flags: t.flags || [],
    firstIn: t.first_in_at, lastIn: t.last_in_at, lastOut: t.last_out_at, gmail: gmailLink(t.mailbox, t.id),
    firstExcerpt: t.excerpt || '', lastExcerpt: t.last_excerpt || '', messages: byThread[t.id] || [],
    fullText: (byThread[t.id] || []).some((m) => m.text),
  }))
  // Orders: live from Shopify by the customer's email, plus any order number the email named.
  let orders = [], ordersError = null
  try { orders = email ? await ordersByEmail('INN', email) : [] } catch (e) { ordersError = String(e.message || e).slice(0, 160) }
  let disputes = []
  try {
    const d = await disputeLink('INN', true)
    const names = new Set(orders.map((o) => o.name))
    disputes = (d.rows || []).filter((x) => names.has(x.order)).map((x) => ({ order: x.order, at: x.at, status: x.status, reason: x.reason, amount: x.amount, kind: x.kind }))
  } catch {}
  const live = orders.filter((o) => !o.cancelledAt)
  const spent = live.reduce((a, o) => a + (Number(o.total) || 0), 0)
  // Loop subscription.
  const sub = { customerEmail: email }
  try { await subscriptionsFor([sub]) } catch {}
  // Escalation and answers.
  await ensureOm()
  const esc = (await q(`SELECT data FROM om_items WHERE id = $1 AND kind = 'escalation' AND deleted_at IS NULL`, ['esc_' + main.id]))[0]?.data || null
  let clickup = null
  if (esc?.calvinTask && process.env.INNADERM_CLICKUP_TOKEN) { try { const v = await clickupTaskInfo(esc.calvinTask); clickup = { status: v.status, comments: v.comments || [] } } catch {} }
  const flagWords = [...new Set(threads.flatMap((t) => t.flags || []))]
  const qids = (esc?.replies || []).map((r) => r.queueId).filter(Boolean)
  const qst = qids.length ? Object.fromEntries((await q(`SELECT id, status, error FROM inn_cs_drafts WHERE id = ANY($1)`, [qids])).map((r) => [Number(r.id), r])) : {}
  const replies = (esc?.replies || []).map((r) => ({ at: r.at, by: r.by, text: r.text, status: qst[r.queueId]?.status || 'pending', error: qst[r.queueId]?.error || null }))
  const scriptPoll = (await cacheGet('cs_drafts_poll', 1e9))?.value || null
  return {
    generatedAt: new Date().toISOString(), expiresAt: link.expires_at, sharedBy: link.created_by, sharedAt: link.created_at,
    customer: { name: main.customer_name || '', email: email || '', orders: live.length, spent, vip: live.length >= 2 || spent >= 100 },
    ticket: { subject: main.subject || '', category: main.cat, status: main.board_status || null, note: main.note || '', reason: main.cust_reason || null, reasonNote: main.reason_note || '', flags: main.flags || [] },
    escalation: esc ? { to: esc.to, reason: esc.reason, question: esc.question, position: esc.position, by: esc.by, at: esc.at, status: esc.status, khethiwe: esc.answer || '', khethiweAt: esc.answeredAt, calvin: esc.calvinAnswer || '', calvinAt: esc.calvinAnsweredAt } : null,
    clickup, replies, canReplyTo: email || '', scriptCanSend: Number(scriptPoll?.version) >= 2,
    flags: { words: flagWords, disputes },
    orders: orders.map((o) => ({ ...o, replacement: isReplacement(o), email: undefined, phone: undefined })),
    ordersError,
    subscription: sub.subscription || null,
    threads: threadList,
  }
}

const DECISIONS = ['Approve refund', 'Cancel', 'Replace', 'Other']
// Calvin's decision from the case page. The link is the only key, so this is
// kept narrow: one of four decisions plus a note, at most 20 per link, and
// logged. It shows on the ticket and on Khethiwe's dashboard.
export async function answerByToken(token, { decision, note }, meta = {}) {
  const link = await linkRow(token)
  if (!link) return { error: 'This link has expired or was turned off.', status: 404 }
  if (link.answers >= 20) return { error: 'Too many answers on this link. Reply in ClickUp instead.', status: 429 }
  const d = DECISIONS.includes(decision) ? decision : null
  if (!d) return { error: 'pick a decision', status: 400 }
  const text = `${d}${String(note || '').trim() ? ': ' + String(note).trim().slice(0, 2000) : ''}`
  await ensureOm()
  const id = 'esc_' + link.thread_id
  const cur = (await q(`SELECT data FROM om_items WHERE id = $1 AND kind = 'escalation' AND deleted_at IS NULL`, [id]))[0]?.data
  const base = cur ? {} : { thread: link.thread_id, by: link.created_by || 'team', at: Date.now(), to: 'calvin', via: 'link', reason: 'Shared case link', question: '' }
  await saveItem('escalation', id, { ...base, to: 'calvin', calvinAnswer: text, calvinAnsweredAt: Date.now(), status: 'answered' }, 'Calvin (case link)', { merge: true })
  await q('UPDATE inn_case_links SET answers = answers + 1 WHERE token = $1', [token])
  await logEvent('Calvin (case link)', 'case.answer', { thread: link.thread_id, decision: d, ua: String(meta.ua || '').slice(0, 120) })
  return { ok: true, answer: text }
}

// ---------- Calvin replies to the customer from the case page ----------
// The page has no login, so sending needs a passcode only Calvin has (set by
// an admin on /om). After the first right code his device gets its own
// 90-day token, so he isn't asked again. Wrong codes are limited per link and
// overall. The reply goes through the normal "Send reply" queue: the support
// inbox's Gmail script sends it in the same thread, so the customer sees one
// conversation. Each reply is logged on the ticket as "Calvin replied".

const PASS_KEY = 'calvin_send_passcode'
async function ensureDevices() {
  await ensureLinks()
  await q(`CREATE TABLE IF NOT EXISTS inn_calvin_devices (
    token_hash TEXT PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ, last_used_at TIMESTAMPTZ
  )`)
}
const hashToken = (t) => scryptSync(String(t), 'inn-calvin-device', 32).toString('hex')

export async function setPasscode(code, actor) {
  const c = String(code || '').trim()
  if (c.length < 6) return { error: 'Use at least 6 characters.', status: 400 }
  await ensureDevices()
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(c, salt, 32).toString('hex')
  await q(`INSERT INTO inn_settings (key, value, updated_by) VALUES ($1, $2::jsonb, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [PASS_KEY, JSON.stringify({ salt, hash, setAt: new Date().toISOString() }), actor])
  // A new code signs out every device that used the old one.
  await q(`UPDATE inn_calvin_devices SET revoked_at = now() WHERE revoked_at IS NULL`)
  await logEvent(actor, 'calvin.passcode', {})
  return { ok: true }
}
export async function passcodeState() {
  await ensureDevices()
  const r = (await q(`SELECT value, updated_by, updated_at FROM inn_settings WHERE key = $1`, [PASS_KEY]))[0]
  const devices = Number((await q(`SELECT count(*) FROM inn_calvin_devices WHERE revoked_at IS NULL AND expires_at > now()`))[0].count)
  return { set: !!r?.value?.hash, setBy: r?.updated_by || null, setAt: r?.updated_at || null, devices }
}

async function tooMany(key, max) {
  const hit = await cacheGet(key, 3600)
  return hit?.fresh && Number(hit.value?.n) >= max
}
async function bump(key) {
  const hit = await cacheGet(key, 3600)
  await cacheSet(key, { n: (hit?.fresh ? Number(hit.value?.n) || 0 : 0) + 1 })
}

async function checkSender(token, { passcode, device }) {
  await ensureDevices()
  if (device && /^[A-Za-z0-9_-]{43}$/.test(device)) {
    const d = (await q(`UPDATE inn_calvin_devices SET last_used_at = now() WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING token_hash`, [hashToken(device)]))[0]
    if (d) return { ok: true }
  }
  const failLink = 'case_pass_fail_' + token.slice(0, 16), failAll = 'case_pass_fail_all'
  if (await tooMany(failLink, 5) || await tooMany(failAll, 20)) return { error: 'Too many wrong passcodes. Try again in an hour.', status: 429 }
  const r = (await q(`SELECT value FROM inn_settings WHERE key = $1`, [PASS_KEY]))[0]?.value
  if (!r?.hash) return { error: 'Sending from this page is not set up yet. Ask Khethiwe to set the send passcode on her dashboard.', status: 403 }
  const got = scryptSync(String(passcode || '').trim(), r.salt, 32)
  if (!String(passcode || '').trim() || !timingSafeEqual(got, Buffer.from(r.hash, 'hex'))) {
    await bump(failLink); await bump(failAll)
    return { error: 'Wrong passcode.', status: 403, needPasscode: true }
  }
  const fresh = randomBytes(32).toString('base64url')
  await q(`INSERT INTO inn_calvin_devices (token_hash, expires_at) VALUES ($1, now() + interval '90 days')`, [hashToken(fresh)])
  return { ok: true, device: fresh }
}

export async function replyByToken(token, { passcode, device, body, signoff, confirm }, meta = {}) {
  const link = await linkRow(token)
  if (!link) return { error: 'This link has expired or was turned off, so it cannot send.', status: 404 }
  const text = String(body || '').replace(/\r\n/g, '\n').trim()
  if (!text) return { error: 'Write the reply first.', status: 400 }
  if (text.length > 6000) return { error: 'The reply is too long.', status: 400 }
  if (!confirm) return { error: 'Confirm the email first.', status: 400 }
  const auth = await checkSender(token, { passcode, device })
  if (!auth.ok) return auth
  const sign = String(signoff || '').trim().slice(0, 120) || 'Calvin, InnaDerm'
  const full = `${text}\n\n${sign.replace(/,\s*/, '\n')}`
  const actor = 'Calvin (case link)'
  const queued = await queueDraft(link.thread_id, { body: full, source: 'calvin', action: 'send' }, actor)
  if (queued.error) return queued
  // Log it on the ticket (escalation record) so Kashif sees "Calvin replied".
  await ensureOm()
  const id = 'esc_' + link.thread_id
  const cur = (await q(`SELECT data FROM om_items WHERE id = $1 AND kind = 'escalation' AND deleted_at IS NULL`, [id]))[0]?.data
  const base = cur ? {} : { thread: link.thread_id, by: link.created_by || 'team', at: Date.now(), to: 'calvin', via: 'link', reason: 'Shared case link', question: '', status: 'answered' }
  const replies = [...(cur?.replies || []), { at: Date.now(), by: 'Calvin', text: full, queueId: queued.id }]
  await saveItem('escalation', id, { ...base, replies }, actor, { merge: true })
  await logEvent(actor, 'case.reply', { thread: link.thread_id, queueId: queued.id, ua: String(meta.ua || '').slice(0, 120) })
  const to = (await q('SELECT customer_email FROM inn_cs_threads WHERE id = $1', [link.thread_id]))[0]?.customer_email || ''
  return { ok: true, queued: true, to, device: auth.device || null, text: full }
}
