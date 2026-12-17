import { q } from '../db'
import { cacheGet, cacheSet, logEvent } from '../innaderm/db'
import * as shopify from '../innaderm/shopify'
import { ensureCs } from '../innaderm/cs'
import { listItems, saveItem } from './store'

// Kashif's pause / cancel requests (his ClickUp DM to Khethiwe), each checked
// against Loop and matched to the customer's own email thread in the support
// Gmail. Everything is read live with the dashboard's own tokens; nothing
// here is stored except short caches.

const CU = 'https://api.clickup.com'
const KASHIF_USER = process.env.OM_KASHIF_USER_ID || '246051534'
const KASHIF_CHANNEL = process.env.OM_KASHIF_CHANNEL_ID || '2kxuj1j7-12912'
const LOOP_BASE = 'https://api.loopsubscriptions.com/admin/2026-04'
const LOOP_TOKENS = { INN: process.env.INNADERM_LOOP_TOKEN, SER: process.env.SERENTIA_LOOP_TOKEN }
const SAFE_EMAIL = /^[^@\s'"\\]+@[^@\s'"\\]+\.[^@\s'"\\]+$/
// Loop's admin opens a subscription at
// https://<store handle>.app.loopwork.co/subscriptions/<Shopify subscription contract id>
const LOOP_HANDLE = { INN: process.env.INNADERM_LOOP_HANDLE || 'f4f3a5-ad', SER: process.env.SERENTIA_LOOP_HANDLE || '867eb8-4' }
const loopLink = (brand, shopifyId) => (LOOP_HANDLE[brand] && /^\d+$/.test(String(shopifyId || '')) ? `https://${LOOP_HANDLE[brand]}.app.loopwork.co/subscriptions/${shopifyId}` : null)
function shopifyIdOf(s) {
  const named = s?.shopifyId ?? s?.shopifySubscriptionContractId ?? s?.shopifySubscriptionId ?? s?.shopifyContractId ?? s?.shopify_id
  if (named != null) return String(named).split('/').pop() || null
  for (const [k, v] of Object.entries(s || {})) if (/shopify/i.test(k) && !/order|customer|product|variant/i.test(k) && /(^|\/)\d{6,}$/.test(String(v))) return String(v).split('/').pop()
  return null
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function cu(path) {
  const r = await fetch(CU + path, { headers: { Authorization: process.env.INNADERM_CLICKUP_TOKEN || '' } })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  if (!r.ok) throw new Error(`ClickUp HTTP ${r.status}${json?.err ? ': ' + json.err : ''}`)
  return json
}

async function workspaceId() {
  if (process.env.OM_CLICKUP_WORKSPACE_ID) return process.env.OM_CLICKUP_WORKSPACE_ID
  const hit = await cacheGet('om_cu_workspace', 86400 * 30)
  if (hit?.fresh) return hit.value.id
  const json = await cu('/api/v2/team')
  const id = json?.teams?.[0]?.id
  if (!id) throw new Error('ClickUp: no workspace for this token')
  await cacheSet('om_cu_workspace', { id: String(id) })
  return String(id)
}

// Latest messages in Kashif's DM (both directions), newest first.
export async function kashifMessages({ pages = 2 } = {}) {
  if (!process.env.INNADERM_CLICKUP_TOKEN) throw new Error('ClickUp is not connected (INNADERM_CLICKUP_TOKEN)')
  const ws = await workspaceId()
  let out = [], cursor = null
  for (let i = 0; i < pages; i++) {
    const qs = new URLSearchParams({ limit: '100' })
    if (cursor) qs.set('cursor', cursor)
    const json = await cu(`/api/v3/workspaces/${ws}/chat/channels/${encodeURIComponent(KASHIF_CHANNEL)}/messages?${qs}`)
    const list = json?.data || json?.messages || []
    out = out.concat(list.map((m) => ({ id: String(m.id), content: String(m.content || ''), userId: String(m.user_id || m.userId || ''), date: Number(m.date) || Date.parse(m.date) || 0, replies: m.replies_count ?? m.repliesCount ?? null })))
    cursor = json?.next_cursor || json?.nextCursor
    if (!cursor || !list.length) break
  }
  return { workspace: ws, messages: out.map((m) => ({ ...m, fromKashif: m.userId === KASHIF_USER })) }
}

export function channelLink(ws) { return `https://app.clickup.com/${ws}/chat/r/${KASHIF_CHANNEL}` }

// "Hi Khetthiwe please pause this subs\nName: X\nOrder: #INN20367(First)\nReason: ..."
// One message can carry several Name/Order blocks.
export function parseRequests(m) {
  const txt = m.content.replace(/\*\*/g, '')
  // The ask comes from the request line ("please pause this subs"), never from
  // the Reason or "I tried" lines, which often say "to avoid cancelation".
  const asks = []
  let current = null
  for (const line of txt.split('\n')) {
    if (/^\s*name\s*:/i.test(line)) { asks.push(current); continue }
    if (/^\s*(reason|i tried)\s*:/i.test(line)) continue
    const v = /\b(cancel|pause)/i.exec(line)
    if (v) current = v[1].toLowerCase()
  }
  const blocks = txt.split(/(?=^\s*Name\s*:)/im)
  const out = []
  let n = -1
  for (const b of blocks) {
    const isBlock = /^\s*Name\s*:/i.test(b)
    if (isBlock) n += 1
    const o = /Order\s*:?\s*#?\s*(INN|SER)\s*(\d{4,})\s*(?:\(([^)]*)\))?/i.exec(b)
    if (!o) continue
    const ask = (isBlock ? asks[n] : null) || current
    if (!ask) continue
    const name = ((/Name\s*:\s*(.+)/i.exec(b) || [])[1] || '').trim()
    const reason = ((/Reason\s*:\s*([^\n]+)/i.exec(b) || [])[1] || '').trim().replace(/[.\s]*thanks?[.!]*$/i, '')
    out.push({ key: `${m.id}-${o[2]}`, messageId: m.id, repliesCount: m.replies, at: m.date, customer: name.slice(0, 120), brand: o[1].toUpperCase(), order: `#${o[1].toUpperCase()}${o[2]}`, which: (o[3] || '').trim(), ask, kashifReason: reason.slice(0, 600) })
  }
  return out
}

// Order -> customer email and Shopify id. The support Gmail already knows
// most of these (order numbers seen in threads); Shopify fills the rest.
async function orderInfo(names) {
  const out = new Map()
  const missing = []
  for (const n of names) {
    const hit = await cacheGet('om_order_' + n, 86400 * 7)
    if (hit?.fresh) out.set(n, hit.value); else missing.push(n)
  }
  if (missing.length) {
    const rows = await q(`SELECT DISTINCT ON (n) n, customer_email FROM inn_cs_threads, unnest(order_numbers) AS n
      WHERE n = ANY($1) AND customer_email IS NOT NULL ORDER BY n, last_in_at DESC NULLS LAST`, [missing]).catch(() => [])
    for (const r of rows) out.set(r.n, { email: String(r.customer_email).toLowerCase(), shopifyId: null })
  }
  const inn = missing.filter((n) => n.startsWith('#INN'))
  if (shopify.configured() && inn.length) {
    for (let i = 0; i < inn.length; i += 20) {
      const chunk = inn.slice(i, i + 20)
      const query = `query { ${chunk.map((n, j) => `o${j}: orders(first: 1, query: ${JSON.stringify('name:' + n)}) { nodes { id name email } }`).join('\n')} }`
      try {
        const json = await shopify.gql(query)
        chunk.forEach((n, j) => {
          const node = json.data?.[`o${j}`]?.nodes?.[0]
          if (!node) return
          const prev = out.get(n) || {}
          out.set(n, { email: (node.email || prev.email || '').toLowerCase() || null, shopifyId: String(node.id).split('/').pop() })
        })
      } catch { /* Gmail match still stands */ }
    }
  }
  for (const n of missing) if (out.has(n)) await cacheSet('om_order_' + n, out.get(n))
  return out
}

// A customer's Loop subscriptions. Loop allows ~2 requests / 3 s, so callers
// pace themselves. Keeps any order ids on the record so the request's own
// order can pick the right subscription when a customer has several.
async function loopSubs(brand, email) {
  const token = LOOP_TOKENS[brand]
  if (!token) return { error: 'not connected' }
  const r = await fetch(`${LOOP_BASE}/customer/${encodeURIComponent(email)}/subscription`, { headers: { 'X-Loop-Token': token, 'Content-Type': 'application/json' } })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  if (r.status === 404) return { subs: [] }
  if (!r.ok) return { error: `Loop HTTP ${r.status}` }
  const raw = Array.isArray(json?.data) ? json.data : Array.isArray(json?.data?.subscriptions) ? json.data.subscriptions : Array.isArray(json?.subscriptions) ? json.subscriptions : json?.data ? [json.data] : []
  const epoch = (v) => (v == null || v === '' ? null : typeof v === 'number' ? v : Math.floor(new Date(v).getTime() / 1000) || null)
  return {
    subs: raw.map((s) => {
      const orderIds = []
      for (const [k, v] of Object.entries(s || {})) if (/order/i.test(k) && (typeof v === 'number' || /^\d+$/.test(String(v)))) orderIds.push(String(v))
      return {
        id: String(s.id ?? s.subscriptionId ?? ''), shopifyId: shopifyIdOf(s),
        status: String(s.status || '').toUpperCase(), next: epoch(s.nextBillingDateEpoch ?? s.nextBillingDate),
        pausedAt: epoch(s.pausedAtEpoch ?? s.pausedAt), cancelledAt: epoch(s.cancelledAtEpoch ?? s.cancelledAt),
        createdAt: epoch(s.createdAtEpoch ?? s.createdAt), orderIds,
      }
    }).filter((s) => s.status),
  }
}

function gmailLink(mailbox, id) {
  return `https://mail.google.com/mail/u/0/${mailbox ? `?authuser=${encodeURIComponent(mailbox)}` : ''}#all/${id}`
}

// The customer's own words: their most recent threads in the support Gmail,
// with the latest message they sent and any reason logged on the board.
// Replies in the ClickUp thread under one of Kashif's requests, oldest first.
async function threadReplies(ws, messageId) {
  const json = await cu(`/api/v3/workspaces/${ws}/chat/messages/${encodeURIComponent(messageId)}/replies?limit=50`)
  const list = json?.data || json?.replies || json?.messages || []
  return list.map((m) => ({ id: String(m.id), at: Number(m.date) || Date.parse(m.date) || 0, fromKashif: String(m.user_id || m.userId || '') === KASHIF_USER, text: String(m.content || '').replace(/\*\*/g, '').slice(0, 1500) }))
    .sort((a, b) => a.at - b.at)
}

// The support mailbox most threads come from, for a Gmail search link.
async function supportMailbox() {
  const rows = await q(`SELECT mailbox, COUNT(*)::int AS n FROM inn_cs_threads WHERE mailbox IS NOT NULL GROUP BY mailbox ORDER BY n DESC LIMIT 1`).catch(() => [])
  return rows[0]?.mailbox || null
}
function gmailSearch(mailbox, terms) {
  const query = terms.filter(Boolean).map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(' OR ')
  return `https://mail.google.com/mail/u/0/${mailbox ? `?authuser=${encodeURIComponent(mailbox)}` : ''}#search/${encodeURIComponent(query)}`
}

async function threadsFor(emails, orders, names = []) {
  if (!emails.length && !orders.length && !names.length) return new Map()
  await ensureCs()
  const rows = await q(`SELECT t.id, t.mailbox, t.subject, t.excerpt, t.last_excerpt, t.customer_email, t.customer_name, t.order_numbers, t.last_in_at, t.first_in_at, t.category, t.flags,
      b.reason AS board_reason, b.reason_note AS board_reason_note
    FROM inn_cs_threads t LEFT JOIN inn_cs_board b ON b.thread_id = t.id
    WHERE lower(t.customer_email) = ANY($1) OR t.order_numbers && $2::text[] OR lower(trim(t.customer_name)) = ANY($3)
    ORDER BY t.last_in_at DESC NULLS LAST LIMIT 400`, [emails, orders, names]).catch(() => [])
  const by = new Map()
  for (const r of rows) {
    const keys = new Set([String(r.customer_email || '').toLowerCase(), ...(r.order_numbers || []), 'name:' + String(r.customer_name || '').trim().toLowerCase()])
    const t = {
      id: r.id, link: gmailLink(r.mailbox, r.id), subject: r.subject || '(no subject)', category: r.category, flags: r.flags || [],
      lastIn: r.last_in_at, firstIn: r.first_in_at, customerSaid: r.last_excerpt || r.excerpt || '', firstMessage: r.excerpt || '',
      boardReason: r.board_reason || null, boardReasonNote: r.board_reason_note || null, orders: r.order_numbers || [], fromEmail: r.customer_email || null,
    }
    for (const k of keys) { if (!k) continue; if (!by.has(k)) by.set(k, []); if (by.get(k).length < 3) by.get(k).push(t) }
  }
  return by
}

const DONE = { pause: ['PAUSED'], cancel: ['CANCELLED', 'EXPIRED'] }
// A pause request whose subscription is already cancelled no longer bills, so it counts as done too.
const STOPPED = ['CANCELLED', 'EXPIRED']

// Your own "done" messages to Kashif, e.g. "• Marilyn #SER73504: subscription paused"
// or a "Paused" / "Cancelled" heading over a list of orders. Order -> { verb, at }.
export function yourConfirmations(messages) {
  const out = new Map()
  for (const m of messages) {
    if (m.fromKashif) continue
    let heading = null
    for (const line of m.content.replace(/\*\*/g, '').split('\n')) {
      const orders = line.match(/#?\s*(INN|SER)\s*\d{4,}/gi) || []
      const v = /\b(paused|cancell?ed)\b/i.exec(line)
      if (!orders.length) {
        // a heading line sets the verb for the bullets under it; "still", "in progress" clears it
        if (/still|in progress|pending|refund|not yet/i.test(line)) heading = null
        else if (v) heading = v[1].toLowerCase().startsWith('pause') ? 'pause' : 'cancel'
        continue
      }
      const verb = v ? (v[1].toLowerCase().startsWith('pause') ? 'pause' : 'cancel') : heading
      if (!verb || /still|in progress|pending|will|not yet/i.test(line)) continue
      for (const o of orders) {
        const key = '#' + o.replace(/[#\s]/g, '').toUpperCase()
        const prev = out.get(key)
        if (!prev || prev.at < m.date) out.set(key, { verb, at: m.date })
      }
    }
  }
  return out
}

export async function subscriptionDesk({ days = 30, fresh = false } = {}) {
  const { workspace, messages } = await kashifMessages()
  const since = Date.now() - days * 86400e3
  const requests = [...messages.filter((m) => m.fromKashif && m.date >= since).flatMap(parseRequests), ...await boardRequests()]
  const info = await orderInfo([...new Set(requests.map((r) => r.order).filter(Boolean))])
  const emails = [...new Set([...[...info.values()].map((v) => v.email), ...requests.map((r) => r.email)].filter((e) => e && SAFE_EMAIL.test(e)))]
  const names = [...new Set(requests.map((r) => r.customer.trim().toLowerCase()).filter((n) => n.length > 4 && /\s/.test(n)))]
  const threads = await threadsFor(emails, [...new Set(requests.map((r) => r.order).filter(Boolean))], names)
  const mailbox = await supportMailbox()
  const logged = new Map((await listItems('sublog')).map((l) => [l.id, l]))

  // Loop, paced and capped per call; the page calls again until pending is 0.
  let live = 0, pending = 0
  const subsBy = new Map()
  for (const r of requests) {
    const em = info.get(r.order)?.email || r.email
    if (!em || !SAFE_EMAIL.test(em)) continue
    const key = `om_loop_${r.brand}_${em}`
    if (subsBy.has(key)) continue
    const hit = await cacheGet(key, fresh ? 120 : 600)
    if (hit?.fresh) { subsBy.set(key, hit.value); continue }
    if (live >= 14) { pending += 1; if (hit) subsBy.set(key, { ...hit.value, stale: true }); continue }
    if (live) await sleep(1600)
    live += 1
    try { const v = await loopSubs(r.brand, em); subsBy.set(key, v); if (!v.error) await cacheSet(key, v) } catch (e) { subsBy.set(key, { error: String(e.message || e).slice(0, 100) }) }
  }

  // Thread replies under each request (yours and Kashif's), for the page.
  const replyIds = [...new Set(requests.filter((r) => r.repliesCount == null || r.repliesCount > 0).map((r) => r.messageId))].slice(0, 30)
  const replies = new Map()
  for (let i = 0; i < replyIds.length; i += 5) {
    await Promise.all(replyIds.slice(i, i + 5).map(async (id) => {
      try { replies.set(id, await threadReplies(workspace, id)) } catch (e) { replies.set(id, { error: String(e.message || e).slice(0, 80) }) }
    }))
  }

  const confirmed = yourConfirmations(messages)
  const rows = requests.map((r) => {
    const oi = info.get(r.order) || {}
    const em = oi.email || (r.email && SAFE_EMAIL.test(r.email) ? r.email : null)
    const loop = em ? subsBy.get(`om_loop_${r.brand}_${em}`) : null
    const subs = loop?.subs || []
    const sid = oi.shopifyId
    // The request's own subscription: the one created by (or billing) this
    // order, else the only one, else the one already in the asked-for state.
    let match = (sid && subs.find((s) => s.orderIds.includes(sid))) || (subs.length === 1 ? subs[0] : null)
    const target = DONE[r.ask]
    if (!match && subs.length) match = subs.find((s) => target.includes(s.status)) || (r.ask === 'pause' ? subs.find((s) => STOPPED.includes(s.status)) : null) || null
    // Where Loop can't show it (Serentia, or no match), your own "done" message to Kashif counts.
    const said = r.order ? confirmed.get(r.order) : null
    const saidDone = !!said && said.at >= r.at && said.verb === r.ask
    const loopSees = !!match && r.brand !== 'SER'
    const loopDone = !!match && target.includes(match.status)
    const stoppedInstead = !!match && r.ask === 'pause' && STOPPED.includes(match.status)
    const done = loopDone || stoppedInstead || (!loopSees && saidDone)
    const hrs = (Date.now() - r.at) / 36e5
    const byName = threads.get('name:' + r.customer.trim().toLowerCase()) || []
    const th = (em && threads.get(em)) || threads.get(r.order) || byName.map((t) => ({ ...t, byName: true }))
    const log = logged.get(r.key) || null
    return {
      ...r, email: em,
      gmailSearch: gmailSearch(mailbox, [em, r.order ? r.order.slice(1) : null, r.customer.trim().length > 4 ? r.customer.trim() : null]),
      ticket: r.threadId ? gmailLink(r.mailbox || mailbox, r.threadId) : null,
      thread: replies.get(r.messageId) || [],
      loop: loop?.error ? { error: loop.error } : em ? { subs: subs.map((s) => ({ id: s.id, status: s.status, next: s.next, link: loopLink(r.brand, s.shopifyId) })), matchId: match?.id || null, checking: !loop } : null,
      status: match?.status || null, done, hours: Math.round(hrs * 10) / 10, breach: !done && hrs > 24,
      threads: th.map((t) => ({ ...t, customerSaid: String(t.customerSaid).slice(0, 1200) })),
      logged: log?.reason ? { reason: log.reason, note: log.note } : null, toldKashif: log?.toldKashifAt || (saidDone ? said.at : null), toldAuto: !!log?.toldAuto, doneVia: loopDone ? 'loop' : stoppedInstead ? 'cancelled instead' : saidDone && !loopSees ? 'your message' : null,
      loopFresh: !!loop && !loop.error && !loop.stale,
    }
  })
  await autoTellKashif(rows)
  return { rows, pending, channel: channelLink(workspace), loopLinkSet: true, checkedAt: new Date().toISOString(),
    messages: messages.filter((m) => m.date >= Date.now() - 14 * 86400e3).map((m) => ({ id: m.id, at: m.date, fromKashif: m.fromKashif, text: m.content.replace(/\*\*/g, '').slice(0, 400) })) }
}

// Khethiwe, 17 Dec 2026: once Loop shows a request done, reply "Done" in
// Kashif's thread by itself instead of her clicking "Tell Kashif".
// Only when THIS check of Loop (not an old cached copy) shows the request's
// own subscription paused or cancelled, on InnaDerm, with Kashif's message
// to reply under. Serentia and anything Loop can't see stay manual.
// Each request is claimed once (atomic insert), so two open pages never
// send twice; a failed send releases the claim and is tried on the next check.
const AUTO_MAX = 10

// Requests she moved here from a CS-board ticket. The ticket gives the
// customer's email (for Loop) and any order numbers. No Kashif message, so
// no thread and no automatic "Done" reply.
async function boardRequests() {
  const items = await listItems('subreq').catch(() => [])
  if (!items.length) return []
  const ids = items.map((i) => i.threadId).filter(Boolean)
  const th = new Map((await q(`SELECT id, mailbox, customer_email, customer_name, order_numbers FROM inn_cs_threads WHERE id = ANY($1)`, [ids]).catch(() => [])).map((t) => [t.id, t]))
  return items.map((i) => {
    const t = th.get(i.threadId) || {}
    const order = (i.order || (t.order_numbers || [])[0] || '').toUpperCase().replace(/\s+/g, '')
    return { key: i.id, source: 'board', threadId: i.threadId, mailbox: t.mailbox || null, messageId: null, repliesCount: 0, at: i.at || Date.now(), customer: (i.customer || t.customer_name || '').slice(0, 120), brand: i.brand, order: /^#?(INN|SER)\d{4,}$/.test(order) ? (order.startsWith('#') ? order : '#' + order) : '', which: '', ask: i.ask, kashifReason: i.note || '', email: t.customer_email || null }
  })
}
export const doneText = (r) => `Done: ${r.customer || 'the customer'} (${r.order}) is now ${r.ask === 'cancel' || r.doneVia === 'cancelled instead' ? 'cancelled' : 'paused'} in Loop. Thanks Kashif`
export async function autoTellKashif(rows) {
  const due = rows.filter((r) => r.done && !r.toldKashif && r.brand === 'INN' && r.loopFresh && (r.doneVia === 'loop' || r.doneVia === 'cancelled instead') && r.messageId && r.key).slice(0, AUTO_MAX)
  for (const r of due) {
    const claim = `om_autotell_${r.key}`.slice(0, 200)
    const got = await q(`INSERT INTO inn_cache (key, value) VALUES ($1, '{}'::jsonb) ON CONFLICT (key) DO NOTHING RETURNING key`, [claim])
    if (!got.length) continue
    const text = doneText(r)
    try {
      await sendToKashif(text, r.messageId)
      const at = Date.now()
      await saveItem('sublog', r.key, { toldKashifAt: at, toldAuto: true }, 'auto', { merge: true })
      await logEvent('auto', 'om.kashif', { chars: text.length, thread: r.messageId, done: r.key, auto: true })
      r.toldKashif = at; r.toldAuto = true
      r.thread = [...(Array.isArray(r.thread) ? r.thread : []), { id: 'auto' + at, at, fromKashif: false, text }]
    } catch (e) {
      await q('DELETE FROM inn_cache WHERE key = $1', [claim]).catch(() => {})
      r.autoError = String(e.message || e).slice(0, 120)
    }
  }
}

export async function sendToKashif(text, replyTo) {
  const ws = await workspaceId()
  if (replyTo && !/^[\w-]{3,80}$/.test(String(replyTo))) throw new Error('Bad thread id')
  const path = replyTo ? `/chat/messages/${encodeURIComponent(replyTo)}/replies` : `/chat/channels/${encodeURIComponent(KASHIF_CHANNEL)}/messages`
  const r = await fetch(`${CU}/api/v3/workspaces/${ws}${path}`, {
    method: 'POST', headers: { Authorization: process.env.INNADERM_CLICKUP_TOKEN || '', 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'message', content: String(text).slice(0, 4000), content_format: 'text/md' }),
  })
  if (!r.ok) { let m = ''; try { m = (await r.json())?.err || '' } catch {} throw new Error(`ClickUp HTTP ${r.status}${m ? ': ' + m : ''}`) }
  return { sent: true, inThread: !!replyTo }
}

// For the unauthenticated health check: can the token read the DM at all?
export async function chatReachable() {
  try { const { messages } = await kashifMessages({ pages: 1 }); return { ok: true, messages: messages.length } } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 80) } }
}
