import { q } from '../db'
import { logEvent } from '../innaderm/db'
import { caseDetails, clickupTaskInfo } from '../innaderm/csboard'
import { getSettings } from '../innaderm/settings'
import { ensureOm, saveItem } from './store'
import { closeTask } from './escalations'

// Calvin's page (/calvin, 15 Dec 2026): only the cases escalated to him, by an
// agent ("Escalate to Calvin") or by Khethiwe ("Forward to Calvin"), each with
// everything the agent sees. His answer shows on the ticket on the CS board
// and on Khethiwe's dashboard.
export async function calvinCases({ includeDone = false } = {}) {
  await ensureOm()
  const rows = await q(`SELECT id, data, created_at FROM om_items WHERE kind = 'escalation' AND deleted_at IS NULL AND data->>'to' = 'calvin'
    AND (data->>'status' <> 'done' ${includeDone ? "OR updated_at > now() - interval '14 days'" : ''}) ORDER BY created_at DESC LIMIT 100`)
  const details = await caseDetails(rows.map((r) => r.data.thread).filter(Boolean))
  const now = Date.now()
  const cases = []
  for (const r of rows) {
    const e = r.data
    let clickup = null
    if (e.calvinTask && process.env.INNADERM_CLICKUP_TOKEN) {
      const v = await clickupTaskInfo(e.calvinTask)
      clickup = { id: e.calvinTask, url: `https://app.clickup.com/t/${e.calvinTask}`, status: v.status || null, comments: v.comments || [], error: v.error || null }
    }
    const ageH = e.at ? Math.round((now - e.at) / 36e5) : null
    cases.push({
      id: r.id, reason: e.reason, question: e.question, position: e.position, by: e.by, at: e.at, ageH, cancellation: e.cancellation,
      forwardedBy: e.via === 'khethiwe' ? 'Khethiwe' : null, forwardedAt: e.forwardedAt, khethiweNote: e.answer || '',
      answer: e.calvinAnswer || '', answeredAt: e.calvinAnsweredAt, done: e.status === 'done', doneAt: e.doneAt,
      late: ageH != null && ageH > 24 && !e.calvinAnswer && e.status !== 'done', clickup, ticket: details[e.thread] || null,
    })
  }
  return { cases, open: cases.filter((c) => !c.done).length, waiting: cases.filter((c) => !c.done && !c.answer).length, checkedAt: new Date().toISOString() }
}

export async function calvinAct(id, action, text, actor) {
  if (!/^esc_[A-Za-z0-9]{6,40}$/.test(String(id || ''))) return { error: 'bad id', status: 400 }
  await ensureOm()
  const cur = (await q(`SELECT data FROM om_items WHERE id = $1 AND kind = 'escalation' AND deleted_at IS NULL`, [id]))[0]?.data
  if (!cur || cur.to !== 'calvin') return { error: 'That case is not escalated to Calvin.', status: 404 }
  if (action === 'answer') {
    const answer = String(text || '').trim()
    if (!answer) return { error: 'write your answer first', status: 400 }
    const v = await saveItem('escalation', id, { calvinAnswer: answer, calvinAnsweredAt: Date.now(), status: 'answered' }, actor, { merge: true })
    await logEvent(actor, 'calvin.answer', { id })
    return { ok: true, case: v }
  }
  if (action === 'done') {
    if (cur.calvinTask && process.env.INNADERM_CLICKUP_TOKEN) {
      const s = (await getSettings().catch(() => null))?.settings || {}
      try { await closeTask(cur.calvinTask, String(s.cs_founder_list_id || '1500890000000464')) } catch {}
    }
    const v = await saveItem('escalation', id, { status: 'done', doneAt: Date.now(), calvinDoneAt: Date.now() }, actor, { merge: true })
    await logEvent(actor, 'calvin.done', { id })
    return { ok: true, case: v }
  }
  return { error: 'unknown action', status: 400 }
}
