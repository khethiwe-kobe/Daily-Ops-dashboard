import { q } from '../db'
import { ensureInnaderm } from '../innaderm/db'

// Operations Manager desk (/om). One table of small JSON records, one `kind`
// per list: deadlines, refunds, chargeback cases, offers, subscription reason
// log, Calvin's numbers. Private to admin keys; created on first use.
export const KINDS = ['task', 'refund', 'case', 'offer', 'sublog', 'number', 'learning', 'escalation', 'subreq', 'evidence']

let ready
export function ensureOm() {
  if (ready) return ready
  ready = (async () => {
    await ensureInnaderm()
    await q(`CREATE TABLE IF NOT EXISTS om_items (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      data JSONB NOT NULL,
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at TIMESTAMPTZ
    )`)
    await q(`CREATE INDEX IF NOT EXISTS idx_om_items_kind ON om_items (kind, deleted_at)`)
    await seed()
    await seedV2()
  })()
  ready.catch(() => { ready = null })
  return ready
}

const clean = (v, n = 400) => (v == null ? '' : String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n))
// Multi-line text: keeps line breaks, drops other control characters.
const cleanML = (v, n = 4000) => (v == null ? '' : String(v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n))
const isHttps = (v) => /^https:\/\/\S+$/.test(String(v || '')) && String(v).length <= 500
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))

// Each kind keeps only the fields the page uses, trimmed. Unknown fields drop.
const SHAPES = {
  task: (d) => ({ title: clean(d.title, 240), area: clean(d.area, 40), due: isDate(d.due) ? d.due : null, nb: !!d.nb, status: ['todo', 'doing', 'done'].includes(d.status) ? d.status : 'todo', notes: clean(d.notes, 1000), startedAt: d.startedAt || null, doneAt: d.doneAt || null }),
  refund: (d) => ({ date: isDate(d.date) ? d.date : null, brand: clean(d.brand, 20), order: clean(d.order, 40), type: clean(d.type, 40), amount: Number(d.amount) || 0, reason: clean(d.reason, 60), rule: clean(d.rule, 20), by: clean(d.by, 40), note: clean(d.note, 600) }),
  case: (d) => ({ order: clean(d.order, 40), amount: Number(d.amount) || 0, reason: clean(d.reason, 60), due: isDate(d.due) ? d.due : null, root: clean(d.root, 600), fix: clean(d.fix, 600), status: ['open', 'evidence sent', 'won', 'lost'].includes(d.status) ? d.status : 'open', opened: isDate(d.opened) ? d.opened : null }),
  offer: (d) => ({ name: clean(d.name, 120), brand: clean(d.brand, 20), start: isDate(d.start) ? d.start : null, end: isDate(d.end) ? d.end : null, checklist: Object.fromEntries(Object.entries(d.checklist || {}).slice(0, 20).map(([k, v]) => [clean(k, 30), !!v])) }),
  sublog: (d) => ({ order: clean(d.order, 40), customer: clean(d.customer, 120), action: d.action === 'cancel' ? 'cancel' : 'pause', reason: clean(d.reason, 60), note: clean(d.note, 1000), requested: isDate(d.requested) ? d.requested : null, logged: isDate(d.logged) ? d.logged : null, loopStatus: clean(d.loopStatus, 20), toldKashifAt: Number(d.toldKashifAt) > 0 ? Number(d.toldKashifAt) : null, toldAuto: d.toldAuto === true }),
  number: (d) => ({ value: clean(d.value, 40), asOf: isDate(d.asOf) ? d.asOf : null }),
  // "Evidence added" on a Shopify dispute (22 Dec 2026). id = 'ev_' + the
  // Shopify dispute id. Shows at once, before Shopify moves it to under review.
  evidence: (d) => ({ disputeId: clean(d.disputeId, 40), order: clean(d.order, 40), at: Number(d.at) > 0 ? Number(d.at) : null }),
  // A pause/cancel request she moved to Subscriptions from a CS-board ticket
  // (17 Dec 2026). id = 'subreq_' + the Gmail thread id. Email and orders come
  // from the ticket on each check; nothing changes in Loop or on the board.
  subreq: (d) => ({ threadId: clean(d.threadId, 80), ask: d.ask === 'cancel' ? 'cancel' : 'pause', brand: d.brand === 'SER' ? 'SER' : 'INN', customer: clean(d.customer, 120), order: clean(d.order, 40), note: clean(d.note, 600), at: Number(d.at) > 0 ? Number(d.at) : null }),
  // Escalation from the CS board (12 Dec 2026): it lives here, not in ClickUp,
  // so Khethiwe gets no ClickUp ping. Only "Forward to Calvin" makes a ClickUp
  // task (calvinTask). Her answer shows on Kashif's ticket on the board.
  escalation: (d) => ({
    thread: clean(d.thread, 40), subject: clean(d.subject, 200), customer: clean(d.customer, 120), orders: (Array.isArray(d.orders) ? d.orders : []).map((x) => clean(x, 30)).slice(0, 10),
    category: clean(d.category, 60), reason: clean(d.reason, 60), question: cleanML(d.question, 1500), position: clean(d.position, 500),
    by: clean(d.by, 60), at: Number(d.at) > 0 ? Number(d.at) : Date.now(), cancellation: !!d.cancellation,
    // Who it's with: Khethiwe, or Calvin (escalated straight to him, or forwarded by her).
    to: d.to === 'calvin' ? 'calvin' : 'khethiwe', via: ['khethiwe', 'agent', 'link'].includes(d.via) ? d.via : '',
    calvinAnswer: cleanML(d.calvinAnswer, 3000), calvinAnsweredAt: Number(d.calvinAnsweredAt) > 0 ? Number(d.calvinAnsweredAt) : null,
    calvinDoneAt: Number(d.calvinDoneAt) > 0 ? Number(d.calvinDoneAt) : null,
    status: ['open', 'answered', 'done'].includes(d.status) ? d.status : 'open',
    answer: cleanML(d.answer, 3000), answeredAt: Number(d.answeredAt) > 0 ? Number(d.answeredAt) : null, answeredBy: clean(d.answeredBy, 60),
    calvinTask: /^[a-z0-9]{4,20}$/i.test(String(d.calvinTask || '')) ? String(d.calvinTask) : null, forwardedAt: Number(d.forwardedAt) > 0 ? Number(d.forwardedAt) : null,
    doneAt: Number(d.doneAt) > 0 ? Number(d.doneAt) : null,
  }),
  // Learning: every video, module or course part to watch, with notes and her feedback.
  learning: (d) => ({
    title: clean(d.title, 240), type: ['video', 'module', 'course part'].includes(d.type) ? d.type : 'video',
    by: clean(d.by, 80), assigned: isDate(d.assigned) ? d.assigned : null, where: clean(d.where, 120),
    link: isHttps(d.link) ? String(d.link) : '', notesLink: isHttps(d.notesLink) ? String(d.notesLink) : '',
    status: ['todo', 'doing', 'done'].includes(d.status) ? d.status : 'todo', finished: isDate(d.finished) ? d.finished : null,
    summary: cleanML(d.summary, 3000),
    takeaways: (Array.isArray(d.takeaways) ? d.takeaways : String(d.takeaways || '').split('\n')).map((x) => clean(x, 600)).filter(Boolean).slice(0, 30),
    actions: cleanML(d.actions, 3000), feedback: cleanML(d.feedback, 6000),
  }),
}

export async function listItems(kind) {
  await ensureOm()
  const rows = await q('SELECT id, data, created_at, updated_at FROM om_items WHERE kind = $1 AND deleted_at IS NULL ORDER BY created_at', [kind])
  return rows.map((r) => ({ id: r.id, ...r.data, createdAt: r.created_at, updatedAt: r.updated_at }))
}

export async function saveItem(kind, id, data, actor, { merge = false } = {}) {
  await ensureOm()
  const shape = SHAPES[kind]
  if (!shape) throw new Error('unknown kind')
  const key = clean(id || `${kind}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, 120)
  let base = {}
  if (merge) {
    const cur = await q('SELECT data FROM om_items WHERE id = $1 AND kind = $2', [key, kind])
    base = cur[0]?.data || {}
  }
  const value = shape({ ...base, ...data })
  await q(
    `INSERT INTO om_items (id, kind, data, created_by) VALUES ($1, $2, $3::jsonb, $4)
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), deleted_at = NULL`,
    [key, kind, JSON.stringify(value), actor || null],
  )
  return { id: key, ...value }
}

export async function deleteItem(kind, id) {
  await ensureOm()
  await q('UPDATE om_items SET deleted_at = now() WHERE id = $1 AND kind = $2', [String(id), kind])
}

// First-run deadlines from the 10 Dec scope review. Written generically:
// this repository is public, so no customer names or order numbers here.
const SEED_TASKS = [
  ['Calvin call: agree Founder Escalations move to Khethiwe (she handles 80 to 89%, only she escalates to Calvin)', 'Calvin', '2026-12-11', 1],
  ['Calvin call: ask to own refunds from now on', 'Calvin', '2026-12-11', 1],
  ['Calvin call: where does Serentia stand, and what to keep doing on UGC', 'Calvin', '2026-12-11', 1],
  ['Calvin call: Serentia Loop access, and does the Monday 15:00 call still stand', 'Calvin', '2026-12-11', 0],
  ['Adverse-reaction escalation waiting in Founder Escalations: reply and decide', 'CS and chargebacks', '2026-12-11', 1],
  ['Loop backlog: every open pause and cancel request from Kashif done in Loop', 'Subscriptions', '2026-12-11', 1],
  ['Serentia: submit the open Zendrop claim and chase the 7-week unfulfilled order (chargeback open)', 'Fulfilment', '2026-12-11', 1],
  ['Check the two possible double refunds', 'Money', '2026-12-11', 0],
  ['Tell Kashif: Founder Escalations now come to Khethiwe, only she escalates to Calvin', 'CS and chargebacks', '2026-12-14', 1],
  ['Kashif meeting: 24h SLA, escalation line, chargeback watch, request format', 'CS and chargebacks', '2026-12-14', 0],
  ['Agree the weekly and monthly report format', 'Systems', '2026-12-14', 0],
  ['Next offer: add its dates in Offers and fill the readiness checklist', 'Offers and sites', '2026-12-14', 0],
  ['Remove holiday leftovers from the live theme', 'Offers and sites', '2026-12-14', 0],
  ['Ask Sethu for access to the InnaDerm survey responses', 'Research', '2026-12-14', 0],
  ['Reassign the open Founder Escalations from Calvin (after both conversations)', 'Systems', '2026-12-15', 0],
  ['InnaDerm chargebacks: open a case for every open chargeback, with root cause', 'CS and chargebacks', '2026-12-15', 1],
  ['Find out if a customer call system exists for either brand', 'Research', '2026-12-15', 0],
  ['Klaviyo clean-up: 73K of 80K profiles, then send to Vex', 'Offers and sites', '2026-12-16', 1],
  ['Security: move passwords and codes out of ClickUp notes and change the support inbox password', 'Systems', '2026-12-16', 1],
  ['Trustpilot: find where the score lives, add it to the numbers, research how to raise it', 'Reputation', '2026-12-16', 0],
  ['Landing-page health check and conversion per page: where to send traffic', 'Offers and sites', '2026-12-17', 0],
  ['Chargeback plan to stay under 1%: top 3 causes and the fix for each', 'CS and chargebacks', '2026-12-18', 1],
  ['ClickUp hygiene: archive dead lists, move church notes out, access list (who has what)', 'Systems', '2026-12-18', 0],
  ['InnaDerm survey report', 'Research', '2026-12-18', 0],
  ['Finish the Serentia survey (after Calvin confirms Serentia\'s future)', 'Research', '2026-12-18', 0],
  ['Project Shepherd prompt for Lindy: Ms KB bookings to her Google Calendar', 'Systems', '2026-12-21', 0],
  ['Call system plan for both brands, if none exists', 'Research', '2026-12-22', 0],
]
export const UNOWNED = [
  ['Refund log and 2% tracking', '2026-12-11'], ['Daily dispute review, evidence within 24h', '2026-12-14'],
  ['SLA tracking (first reply)', '2026-12-14'], ['Stuck-order sweeps', '2026-12-11'], ['Fulfilment Health Check sheet', '2026-12-16'],
  ['COGs and invoice reconciliation', '2026-12-21'], ['Recurring Issues Log', '2026-12-17'], ['Trustpilot replies', '2026-12-16'],
  ['Facebook comments', '2026-12-17'], ['Coaching Kashif with the scorecard', '2026-12-16'],
  ['End-of-day and weekly summaries to Calvin', '2026-12-11'], ['InnaDerm Zendrop sheet and SOPs', '2026-12-23'],
]

async function seed() {
  const done = await q(`SELECT 1 FROM inn_settings WHERE key = 'om_seeded'`)
  if (done.length) return
  const rows = [
    ...SEED_TASKS.map(([title, area, due, nb], i) => ['seed_t' + String(i + 1).padStart(2, '0'), { title, area, due, nb: !!nb, status: 'todo', notes: '' }]),
    ...UNOWNED.map(([title, due], i) => ['seed_u' + String(i + 1).padStart(2, '0'), { title, area: 'Unowned SOP', due, nb: false, status: 'todo', notes: '' }]),
  ]
  for (const [id, data] of rows) {
    await q(`INSERT INTO om_items (id, kind, data, created_by) VALUES ($1, 'task', $2::jsonb, 'setup') ON CONFLICT (id) DO NOTHING`, [id, JSON.stringify(SHAPES.task(data))])
  }
  await q(`INSERT INTO om_items (id, kind, data, created_by) VALUES ('num_dispute', 'number', $1::jsonb, 'setup') ON CONFLICT (id) DO NOTHING`, [JSON.stringify({ value: 'about 0.9%', asOf: '2026-12-10' })])
  await q(`INSERT INTO inn_settings (key, value, updated_by) VALUES ('om_seeded', 'true'::jsonb, 'setup') ON CONFLICT (key) DO NOTHING`)
}

// Later additions, each inserted once even where the first seed already ran.
const SEED_V2 = [
  ['seed_v2_01', { title: 'Close out Insense and Trybe: subscriptions, accounts, any open creator orders', area: 'Systems', due: '2026-12-18', nb: false, status: 'todo', notes: '' }],
]
async function seedV2() {
  const done = await q(`SELECT 1 FROM inn_settings WHERE key = 'om_seeded_v2'`)
  if (done.length) return
  for (const [id, data] of SEED_V2) {
    await q(`INSERT INTO om_items (id, kind, data, created_by) VALUES ($1, 'task', $2::jsonb, 'setup') ON CONFLICT (id) DO NOTHING`, [id, JSON.stringify(SHAPES.task(data))])
  }
  await q(`INSERT INTO inn_settings (key, value, updated_by) VALUES ('om_seeded_v2', 'true'::jsonb, 'setup') ON CONFLICT (key) DO NOTHING`)
}

// Small settings for the desk (Loop link pattern), kept in inn_settings.
export async function getOmSettings() {
  await ensureOm()
  const r = await q(`SELECT value FROM inn_settings WHERE key = 'om_settings'`)
  return r[0]?.value || {}
}
export async function saveOmSettings(patch, actor) {
  const cur = await getOmSettings()
  const next = { ...cur }
  if ('loopUrl' in patch) {
    const v = String(patch.loopUrl || '').trim()
    next.loopUrl = /^https:\/\/[^\s]+\{id\}/.test(v) ? v.slice(0, 300) : ''
  }
  // Her own pause/cancel reasons (17 Dec 2026): added from the dropdown, kept
  // for good, and counted in the weekly and monthly reason report.
  if ('addSubReason' in patch) {
    const v = String(patch.addSubReason || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
    const list = Array.isArray(cur.subReasons) ? cur.subReasons.filter((x) => typeof x === 'string') : []
    if (!v) throw new Error('Type a reason first.')
    if (!list.some((x) => x.toLowerCase() === v.toLowerCase())) {
      if (list.length >= 50) throw new Error('That is 50 own reasons already.')
      list.push(v)
    }
    next.subReasons = list
  }
  await q(`INSERT INTO inn_settings (key, value, updated_by) VALUES ('om_settings', $1::jsonb, $2)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(next), actor || null])
  return next
}
