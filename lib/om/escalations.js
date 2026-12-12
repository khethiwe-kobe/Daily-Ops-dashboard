import { q } from '../db'
import { cacheGet, cacheSet, logEvent } from '../innaderm/db'
import { ensureBoard, gmailLink } from '../innaderm/csboard'
import { getSettings } from '../innaderm/settings'

// Escalations for the Operations Manager (12 Dec 2026): every escalation from
// the team now goes to Khethiwe. This lists the open tasks in the InnaDerm
// Founder Escalations list in ClickUp, plus board tickets marked "With
// Khethiwe" that have no task, so she never needs ClickUp or the CS board to
// see them. Calvin only sees one when she forwards it to him.
const CU = 'https://api.clickup.com/api/v2'
const CALVIN = 278464620
const KHETHIWE = 93880681

async function cu(path, opts = {}) {
  const r = await fetch(CU + path, { ...opts, headers: { Authorization: process.env.INNADERM_CLICKUP_TOKEN, 'Content-Type': 'application/json', ...(opts.headers || {}) } })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  if (!r.ok) throw new Error(`ClickUp ${r.status}: ${(json?.err || text).slice(0, 160)}`)
  return json
}
const fieldVal = (task, names) => {
  for (const n of names) {
    const f = (task.custom_fields || []).find((x) => x.name === n)
    if (f && f.value != null && f.value !== '') return typeof f.value === 'string' ? f.value : String(f.value)
  }
  return ''
}
async function ids() {
  const s = await getSettings().catch(() => ({}))
  return { listId: String(s.cs_founder_list_id || '1500890000000464'), calvin: Number(s.cs_founder_user_id || CALVIN), khethiwe: Number(s.cs_ops_user_id || KHETHIWE) }
}

// Latest comments per task, cached 3 minutes (one ClickUp call per task).
async function commentsFor(taskId, calvin) {
  const key = 'om_esc_cm_' + taskId
  const hit = await cacheGet(key, 180)
  if (hit?.fresh) return hit.value
  try {
    const json = await cu(`/task/${taskId}/comment`)
    const list = (json?.comments || []).map((c) => ({ by: String(c.user?.username || '?').split(' ')[0], calvin: String(c.user?.id) === String(calvin), text: String(c.comment_text || '').trim().slice(0, 800), at: new Date(Number(c.date)).toISOString() }))
      .sort((a, b) => new Date(b.at) - new Date(a.at))
    const v = { latest: list[0] || null, calvin: list.find((c) => c.calvin) || null, count: list.length }
    await cacheSet(key, v)
    return v
  } catch (e) {
    return hit?.value || { error: String(e.message || e).slice(0, 120) }
  }
}

export async function listEscalations({ fresh = false } = {}) {
  if (!process.env.INNADERM_CLICKUP_TOKEN) return { notConnected: true, rows: [], open: 0, late: 0 }
  const { listId, calvin, khethiwe } = await ids()
  const key = 'om_esc_list_' + listId
  const hit = fresh ? null : await cacheGet(key, 120)
  let tasks = hit?.fresh && Array.isArray(hit.value?.tasks) ? hit.value.tasks : null
  if (!tasks) {
    tasks = []
    for (let page = 0; page < 5; page++) {
      const json = await cu(`/list/${listId}/task?include_closed=false&subtasks=false&order_by=created&reverse=true&page=${page}`)
      const got = json?.tasks || []
      tasks.push(...got.map((t) => ({
        id: t.id, name: t.name, url: t.url || `https://app.clickup.com/t/${t.id}`, status: t.status?.status || '', created: Number(t.date_created) || null,
        assignees: (t.assignees || []).map((a) => ({ id: Number(a.id), name: String(a.username || a.email || '').split(' ')[0] })),
        tags: (t.tags || []).map((x) => x.name),
        question: fieldVal(t, ['Question for Khethiwe', 'Question for Calvin']).slice(0, 1500),
        customer: fieldVal(t, ['Customer']).slice(0, 120), position: fieldVal(t, ['Customer position']).slice(0, 500),
        gmail: fieldVal(t, ['Gmail thread']), slug: fieldVal(t, ['Ticket slug']),
      })))
      if (got.length < 100 || json?.last_page) break
    }
    await cacheSet(key, { tasks })
  }
  const rows = []
  const top = tasks.slice(0, 60)
  for (let i = 0; i < top.length; i += 8) {
    const batch = top.slice(i, i + 8)
    const cms = await Promise.all(batch.map((t) => commentsFor(t.id, calvin)))
    batch.forEach((t, j) => { const cm = cms[j]; rows.push({ ...t, source: 'clickup', withCalvin: t.assignees.some((a) => a.id === calvin), withKhethiwe: t.assignees.some((a) => a.id === khethiwe), latest: cm.latest || null, calvinComment: cm.calvin || null, commentsError: cm.error || null }) })
  }
  const total = tasks.length
  // Board tickets marked "With Khethiwe" that never got a ClickUp task.
  try {
    await ensureBoard()
    const board = await q(`SELECT t.id, t.mailbox, t.subject, t.customer_name, t.order_numbers, t.last_in_at, b.escalated_at, b.updated_at, b.reason
      FROM inn_cs_board b JOIN inn_cs_threads t ON t.id = b.thread_id WHERE b.status = 'With Khethiwe' AND b.clickup_task_id IS NULL ORDER BY b.updated_at DESC LIMIT 40`)
    for (const r of board) rows.push({ id: 'board:' + r.id, source: 'board', name: r.subject || '(no subject)', url: null, status: 'With Khethiwe (board)', created: new Date(r.escalated_at || r.updated_at).getTime(), assignees: [], tags: [], question: r.reason || '', customer: r.customer_name || '', orders: r.order_numbers || [], gmail: gmailLink(r.mailbox, r.id), latest: null, calvinComment: null })
  } catch {}
  rows.sort((a, b) => (b.created || 0) - (a.created || 0))
  const now = Date.now()
  for (const r of rows) { r.ageH = r.created ? Math.round((now - r.created) / 36e5) : null; r.late = r.ageH != null && r.ageH > 24 }
  const more = Math.max(0, total - top.length)
  return { rows, open: rows.length + more, shown: rows.length, more, late: rows.filter((r) => r.late).length, listUrl: `https://app.clickup.com/v/li/${listId}`, checkedAt: new Date().toISOString() }
}

async function closedStatus(listId) {
  const key = 'om_esc_closed_' + listId
  const hit = await cacheGet(key, 86400)
  if (hit?.fresh) return hit.value.status
  const list = await cu(`/list/${listId}`)
  const st = (list?.statuses || []).find((s) => s.type === 'closed') || (list?.statuses || []).find((s) => s.type === 'done')
  if (!st) throw new Error('No closed status on the Founder Escalations list')
  await cacheSet(key, { status: st.status })
  return st.status
}

// Actions on one ClickUp task. "forward" adds Calvin (ClickUp notifies him);
// "done" closes the task. Both only on tasks in the Founder Escalations list.
export async function actOnEscalation(taskId, action, actor) {
  if (!process.env.INNADERM_CLICKUP_TOKEN) return { error: 'Add INNADERM_CLICKUP_TOKEN in Vercel first.', status: 400 }
  if (!/^[a-z0-9]{4,20}$/i.test(String(taskId || ''))) return { error: 'bad task id', status: 400 }
  const { listId, calvin } = await ids()
  const task = await cu(`/task/${taskId}`)
  if (String(task?.list?.id) !== listId) return { error: 'That task is not in Founder Escalations.', status: 400 }
  if (action === 'forward') {
    await cu(`/task/${taskId}`, { method: 'PUT', body: JSON.stringify({ assignees: { add: [calvin], rem: [] } }) })
    await logEvent(actor, 'om.escalation.forward', { task: taskId })
  } else if (action === 'done') {
    const status = await closedStatus(listId)
    await cu(`/task/${taskId}`, { method: 'PUT', body: JSON.stringify({ status }) })
    await logEvent(actor, 'om.escalation.done', { task: taskId, status })
  } else return { error: 'unknown action', status: 400 }
  await cacheSet('om_esc_list_' + listId, null).catch(() => {})
  return { ok: true }
}
