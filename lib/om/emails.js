import { q } from '../db'
import { ensureCs } from '../innaderm/cs'

// Support emails behind one order: every thread in the synced support inbox
// from the order's email address or that mentions the order number, with a
// plain summary of what the customer asked for. Only the InnaDerm support
// Gmail is synced; Serentia's inbox isn't connected yet.

const INTENTS = [
  ['chargeback', 'Chargeback or bank dispute', /charge ?back|dispute|my bank|paypal (claim|case)|\bbbb\b|better business|fraud|scam|lawyer|attorney|legal action/i],
  ['reaction', 'Reaction or side effect', /rash|allerg|reaction|hives|swelling|nause|vomit|stomach (pain|ache|upset)|diarrh|made me sick|side effect/i],
  ['refund', 'Refund', /refund|money back|reimburs/i],
  ['cancel', 'Cancel the order', /cancel(l?ed|l?ing)? (my |the |this )?order|cancel it|please cancel|don.?t (ship|send)|do not (ship|send)/i],
  ['subscription', 'Stop the subscription', /subscri|recurring|charged (me )?again|didn.?t sign up|never signed|stop (the |my )?(charg|bill)/i],
  ['return', 'Return', /\breturn(ing)?\b/i],
  ['replace', 'Replacement or resend', /replace|resend|re-send|send (it|another|a new one) again/i],
  ['address', 'Change of address', /(change|update|wrong|new) (my |the )?(shipping )?address/i],
  ['wismo', 'Where is my order', /where is|haven.?t (received|got)|not (received|arrived)|never (received|arrived|got)|tracking|still waiting|when will|hasn.?t (arrived|shipped)/i],
]
const HOLD = ['refund', 'cancel', 'subscription', 'chargeback']
const intentsOf = (text) => INTENTS.filter(([, , re]) => re.test(text)).map(([k, label]) => ({ key: k, label }))

function gmailLink(mailbox, id) {
  return `https://mail.google.com/mail/u/0/${mailbox ? `?authuser=${encodeURIComponent(mailbox)}` : ''}#all/${id}`
}
function gmailSearch(mailbox, terms) {
  const query = terms.filter(Boolean).map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(' OR ')
  return `https://mail.google.com/mail/u/0/${mailbox ? `?authuser=${encodeURIComponent(mailbox)}` : ''}#search/${encodeURIComponent(query)}`
}

export async function orderEmails({ brand, email, order, name }) {
  if (brand === 'SER') return { notConnected: true, reason: 'The Serentia support inbox is not connected yet.' }
  await ensureCs()
  const em = String(email || '').trim().toLowerCase()
  const ord = String(order || '').trim().toUpperCase().replace(/^#?/, '#')
  const nm = String(name || '').trim().toLowerCase()
  const cols = `id, mailbox, subject, excerpt, last_excerpt, customer_email, order_numbers, first_in_at, last_in_at, last_out_at, last_from, msgs_in, msgs_out, category, flags`
  let rows = await q(`SELECT ${cols} FROM inn_cs_threads WHERE ($1 <> '' AND lower(customer_email) = $1) OR order_numbers && $2::text[]
    ORDER BY last_in_at DESC NULLS LAST LIMIT 10`, [em, ord.length > 4 ? [ord] : []])
  let byName = false
  // Last resort: the same full name (two words or more), only when nothing matched by email or order.
  if (!rows.length && nm.split(/\s+/).length >= 2) {
    rows = await q(`SELECT ${cols} FROM inn_cs_threads WHERE lower(trim(customer_name)) = $1 ORDER BY last_in_at DESC NULLS LAST LIMIT 5`, [nm])
    byName = rows.length > 0
  }
  const mailbox = rows[0]?.mailbox || null
  const threads = rows.map((r) => {
    const said = String(r.last_excerpt || r.excerpt || '')
    const all = `${r.subject || ''} ${r.excerpt || ''} ${r.last_excerpt || ''}`
    return {
      id: r.id, link: gmailLink(r.mailbox, r.id), subject: r.subject || '(no subject)', firstIn: r.first_in_at, lastIn: r.last_in_at, lastOut: r.last_out_at,
      waiting: r.last_from === 'in', msgsIn: r.msgs_in, msgsOut: r.msgs_out, category: r.category, flags: r.flags || [],
      said: said.slice(0, 1200), first: String(r.excerpt || '').slice(0, 600), asks: intentsOf(all), latestAsks: intentsOf(said || all),
      matchedBy: em && String(r.customer_email || '').toLowerCase() === em ? 'email' : (r.order_numbers || []).includes(ord) ? 'order number' : 'name',
    }
  })
  const seen = new Map()
  for (const t of threads) for (const a of t.asks) if (!seen.has(a.key)) seen.set(a.key, { ...a, at: t.lastIn })
  const asks = INTENTS.map(([k]) => seen.get(k)).filter(Boolean)
  const latest = threads[0] || null
  const hold = asks.find((a) => HOLD.includes(a.key)) || null
  return {
    brand, count: threads.length, byName, threads, asks,
    latest: latest ? { at: latest.lastIn, asks: latest.latestAsks, waiting: latest.waiting } : null,
    waiting: threads.some((t) => t.waiting),
    hold: hold ? { key: hold.key, label: hold.label, at: hold.at } : null,
    chargeback: asks.some((a) => a.key === 'chargeback'),
    searchLink: gmailSearch(mailbox, [em ? 'from:' + em : null, ord.length > 4 ? ord : null]),
  }
}
