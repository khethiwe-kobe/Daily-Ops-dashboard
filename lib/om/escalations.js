import { q } from '../db'
import { cacheGet, cacheSet, logEvent } from '../innaderm/db'
import { ensureBoard, gmailLink, cu, clickupTaskInfo, forwardToCalvin } from '../innaderm/csboard'
import { getSettings } from '../innaderm/settings'
import { ensureOm, saveItem } from './store'

// Escalations for the Operations Manager. Agents escalate to Khethiwe or to
// Calvin (15 Dec 2026); this lists:
//  - dashboard escalations (om_items kind "escalation"), made by the CS board:
//    hers (no ClickUp ping; she answers here and Kashif sees it on the ticket)
//    and Calvin's (on his page, /calvin, with a ClickUp task assigned to him;
//    "Forward to Calvin" moves one of hers there);
//  - older open tasks in ClickUp Founder Escalations, until they're closed;
//  - board tickets marked "With Khethiwe" that have neither.
const CALVIN = 278464620

async function ids() {
  const s = (await getSettings().catch(() => null))?.settings || {}
  return { settings: s, listId: String(s.cs_founder_list_id || '1500890000000464'), calvin: Number(s.cs_founder_user_id || CALVIN) }
}
const fieldVal = (task, names) => {
  for (const n of names) {
    const f = (task.custom_fields || []).find((x) => x.name === n)
    if (f && f.value != null && f.value !== '') return typeof f.value === 'string' ? f.value : String(f.value)
  }
  return ''
}
const lastCalvin = (v) => { const c = (v?.comments || []).filter((x) => x.fromCalvin); return c.length ? { by: 'Calvin', at: c[c.length - 1].at, text: c[c.length - 1].text } : null }
const lastAny = (v) => { const c = v?.comments || []; return c.length ? { by: String(c[c.length - 1].by).split(' ')[0], at: c[c.length - 1].at, text: c[c.length - 1].text } : null }

async function openClickupTasks(listId) {
  const key = 'om_esc_list_' + listId
  const hit = await cacheGet(key, 120)
  if (hit?.fresh && Array.isArray(hit.value?.tasks)) return hit.value.tasks
  const tasks = []
  for (let page = 0; page < 5; page++) {
    const json = await cu(`/list/${listId}/task?include_closed=false&subtasks=false&order_by=created&reverse=true&page=${page}`)
    const got = json?.tasks || []
    tasks.push(...got.map((t) => ({
      id: t.id, name: t.name, url: t.url || `https://app.clickup.com/t/${t.id}`, status: t.status?.status || '', created: Number(t.date_created) || null,
      assignees: (t.assignees || []).map((a) => ({ id: Number(a.id), name: String(a.username || a.email || '').split(' ')[0] })),
      tags: (t.tags || []).map((x) => x.name), question: fieldVal(t, ['Question for Khethiwe', 'Question for Calvin']).slice(0, 1500),
      customer: fieldVal(t, ['Customer']).slice(0, 120), position: fieldVal(t, ['Customer position']).slice(0, 500), gmail: fieldVal(t, ['Gmail thread']),
    })))
    if (got.length < 100 || json?.last_page) break
  }
  await cacheSet(key, { tasks })
  return tasks
}

export async function listEscalations({ fresh = false } = {}) {
  const { listId, calvin } = await ids()
  const hasCu = !!process.env.INNADERM_CLICKUP_TOKEN
  if (fresh) await cacheSet('om_esc_list_' + listId, {}).catch(() => {})
  await ensureOm(); await ensureBoard()
  const rows = []
  const errors = []
  // 1) Dashboard escalations.
  const mine = await q(`SELECT i.id, i.data, t.mailbox FROM om_items i LEFT JOIN inn_cs_threads t ON t.id = i.data->>'thread'
    WHERE i.kind = 'escalation' AND i.deleted_at IS NULL AND i.data->>'status' <> 'done' ORDER BY i.created_at DESC LIMIT 100`)
  const forwarded = new Set()
  for (const r of mine) {
    const e = r.data
    let calvinInfo = null
    if (e.calvinTask) { forwarded.add(e.calvinTask); if (hasCu) calvinInfo = await clickupTaskInfo(e.calvinTask) }
    rows.push({
      id: r.id, source: 'dashboard', name: `${e.customer || 'Customer'}: ${e.reason || 'Escalation'}${e.orders?.[0] ? ` (${e.orders[0]})` : ''}`,
      subject: e.subject, customer: e.customer, orders: e.orders || [], question: e.question, position: e.position, reason: e.reason, by: e.by, cancellation: e.cancellation,
      to: e.to || 'khethiwe', calvinAnswer: e.calvinAnswer || '', calvinAnsweredAt: e.calvinAnsweredAt || null,
      created: e.at, status: e.to === 'calvin' ? (e.calvinAnswer ? 'Calvin answered' : 'With Calvin') : e.status === 'answered' ? 'Answered' : 'Waiting for you', answer: e.answer || '', answeredAt: e.answeredAt,
      gmail: gmailLink(r.mailbox, e.thread), url: e.calvinTask ? `https://app.clickup.com/t/${e.calvinTask}` : null,
      withCalvin: e.to === 'calvin' || !!e.calvinTask, forwardedAt: e.forwardedAt, calvinStatus: calvinInfo?.status || null,
      calvinComment: lastCalvin(calvinInfo), calvinError: calvinInfo?.error || null,
    })
  }
  // 2) Older ClickUp tasks still open in Founder Escalations.
  if (hasCu) {
    try {
      const tasks = (await openClickupTasks(listId)).filter((t) => !forwarded.has(t.id))
      const top = tasks.slice(0, 60)
      for (let i = 0; i < top.length; i += 8) {
        const batch = top.slice(i, i + 8)
        const infos = await Promise.all(batch.map((t) => clickupTaskInfo(t.id)))
        batch.forEach((t, j) => rows.push({ ...t, source: 'clickup', withCalvin: t.assignees.some((a) => a.id === calvin), calvinComment: lastCalvin(infos[j]), latest: lastAny(infos[j]) }))
      }
      if (tasks.length > top.length) errors.push(`${tasks.length - top.length} older ClickUp tasks not shown`)
    } catch (e) { errors.push('ClickUp: ' + String(e.message || e).slice(0, 160)) }
  }
  // 3) Board tickets "With Khethiwe" with no dashboard escalation and no task.
  try {
    const board = await q(`SELECT t.id, t.mailbox, t.subject, t.customer_name, t.order_numbers, b.escalated_at, b.updated_at
      FROM inn_cs_board b JOIN inn_cs_threads t ON t.id = b.thread_id
      WHERE b.status = 'With Khethiwe' AND b.clickup_task_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM om_items i WHERE i.kind = 'escalation' AND i.id = 'esc_' || t.id AND i.deleted_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM om_items i WHERE i.kind = 'subreq' AND i.id = 'subreq_' || t.id AND i.deleted_at IS NULL)
      ORDER BY b.updated_at DESC LIMIT 40`)
    for (const r of board) rows.push({ id: 'board:' + r.id, source: 'board', name: r.subject || '(no subject)', customer: r.customer_name || '', orders: r.order_numbers || [], status: 'With Khethiwe on the CS board', created: new Date(r.escalated_at || r.updated_at).getTime(), gmail: gmailLink(r.mailbox, r.id) })
  } catch (e) { errors.push('CS board: ' + String(e.message || e).slice(0, 160)) }
  rows.sort((a, b) => (b.created || 0) - (a.created || 0))
  const now = Date.now()
  for (const r of rows) {
    r.ageH = r.created ? Math.round((now - r.created) / 36e5) : null
    // Flag: older than 24h and still waiting on Khethiwe (an answered one isn't late).
    r.late = r.ageH != null && r.ageH > 24 && !(r.source === 'dashboard' && (r.answer || r.to === 'calvin'))
  }
  return { rows, open: rows.length, late: rows.filter((r) => r.late).length, clickupConnected: hasCu, errors, listUrl: `https://app.clickup.com/v/li/${listId}`, checkedAt: new Date().toISOString() }
}

async function closedStatus(listId) {
  const key = 'om_esc_closed_' + listId
  const hit = await cacheGet(key, 86400)
  if (hit?.fresh && hit.value?.status) return hit.value.status
  const list = await cu(`/list/${listId}`)
  const st = (list?.statuses || []).find((s) => s.type === 'closed') || (list?.statuses || []).find((s) => s.type === 'done')
  if (!st) throw new Error('No closed status on the Founder Escalations list')
  await cacheSet(key, { status: st.status })
  return st.status
}
export async function closeTask(taskId, listId) {
  const status = await closedStatus(listId)
  await cu(`/task/${taskId}`, { method: 'PUT', body: JSON.stringify({ status }) })
  await cacheSet('cu_task_' + taskId, {}).catch(() => {})
}

// Actions. Dashboard escalation (id "esc_..."): answer, forward, done.
// Older ClickUp task (task id): forward (adds Calvin), done (closes the task).
export async function actOnEscalation(id, action, text, actor) {
  const { settings, listId, calvin } = await ids()
  id = String(id || '')
  if (id.startsWith('esc_')) {
    await ensureOm()
    const cur = (await q(`SELECT data FROM om_items WHERE id = $1 AND kind = 'escalation' AND deleted_at IS NULL`, [id]))[0]?.data
    if (!cur) return { error: 'unknown escalation', status: 404 }
    if (action === 'answer') {
      const answer = String(text || '').trim()
      if (!answer) return { error: 'write your answer first', status: 400 }
      const v = await saveItem('escalation', id, { answer, answeredAt: Date.now(), answeredBy: actor, status: 'answered' }, actor, { merge: true })
      await logEvent(actor, 'om.escalation.answer', { id })
      return { ok: true, escalation: v }
    }
    if (action === 'forward') {
      if (cur.calvinTask || cur.to === 'calvin') return { error: 'Already with Calvin.', status: 409 }
      const r = await forwardToCalvin(cur.thread, cur, actor, settings)
      if (r.error) return r
      const v = await saveItem('escalation', id, { to: 'calvin', via: 'khethiwe', calvinTask: r.task.id, forwardedAt: Date.now() }, actor, { merge: true })
      await q(`UPDATE inn_cs_board SET status = 'With Calvin', updated_by = $2, updated_at = now() WHERE thread_id = $1 AND status = 'With Khethiwe'`, [cur.thread, actor]).catch(() => {})
      return { ok: true, escalation: v, task: r.task }
    }
    if (action === 'done') {
      if (cur.calvinTask && process.env.INNADERM_CLICKUP_TOKEN) { try { await closeTask(cur.calvinTask, listId) } catch {} }
      const v = await saveItem('escalation', id, { status: 'done', doneAt: Date.now() }, actor, { merge: true })
      await logEvent(actor, 'om.escalation.done', { id })
      return { ok: true, escalation: v }
    }
    return { error: 'unknown action', status: 400 }
  }
  if (!process.env.INNADERM_CLICKUP_TOKEN) return { error: 'Add INNADERM_CLICKUP_TOKEN in Vercel first.', status: 400 }
  if (!/^[a-z0-9]{4,20}$/i.test(id)) return { error: 'bad id', status: 400 }
  const task = await cu(`/task/${id}`)
  if (String(task?.list?.id) !== listId) return { error: 'That task is not in Founder Escalations.', status: 400 }
  if (action === 'forward') {
    await cu(`/task/${id}`, { method: 'PUT', body: JSON.stringify({ assignees: { add: [calvin], rem: [] } }) })
    await logEvent(actor, 'om.escalation.forward', { task: id })
  } else if (action === 'done') {
    await closeTask(id, listId)
    await logEvent(actor, 'om.escalation.done', { task: id })
  } else return { error: 'unknown action', status: 400 }
  await cacheSet('om_esc_list_' + listId, {}).catch(() => {})
  return { ok: true }
}
