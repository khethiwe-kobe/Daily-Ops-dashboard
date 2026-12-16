/**
 * Innaderm support inbox -> Ops dashboard (Customer service tab).
 *
 * Runs inside the support Gmail account as a Google Apps Script. Every 5
 * minutes it:
 *   - reads threads with new activity and posts them to the dashboard: subject,
 *     the customer's name and address, who wrote each message and when, which
 *     agent signed each reply, the start of the customer's first message (to
 *     sort the ticket into a type) and their latest message (so the support
 *     board can show it), and from v6 the text of each message (quoted
 *     replies cut) for the shareable case page. No attachments.
 *   - every 15 minutes (with each sync), handles replies queued on the support board: "Put in Gmail
 *     as draft" becomes a draft in the right thread for the agent to check and
 *     send; "Send reply" goes to the customer straight away.
 *
 * Setup (once, signed in to the support Gmail account):
 *   1. Go to https://script.google.com -> New project. Name it "Innaderm CS sync".
 *   2. Delete the sample code, paste this whole file, and fill in DASHBOARD_URL
 *      and INGEST_KEY below (INGEST_KEY = the INNADERM_CS_INGEST_KEY value you
 *      set in Vercel).
 *   3. Pick "setup" in the function menu at the top and press Run. Approve the
 *      Gmail permission prompt. It installs the 5-minute trigger and starts
 *      the 90-day backfill, which finishes on its own over the next hour or so.
 *   4. View -> Executions shows each run and any errors.
 *
 * Updating an existing install (keeps the sync position): paste the new code
 * over the old, keep your INGEST_KEY, then run "upgrade" once.
 *
 * If the dashboard shows Gmail as stale (no sync for days): paste the new code,
 * check INGEST_KEY matches INNADERM_CS_INGEST_KEY in Vercel, then run "setup"
 * (not upgrade). setup re-sends the last 90 days, keeping every board status.
 */

const DASHBOARD_URL = 'https://daily-ops-dashboard-eight.vercel.app'
const INGEST_KEY = 'PASTE_INNADERM_CS_INGEST_KEY_HERE'
// (Spaces or line breaks pasted around the key are ignored.)

// Names the agents sign replies with. The first one found near the end of a
// reply is credited with it (this is how response time is split per person).
const AGENTS = ['Kashif', 'Khethiwe', 'Calvin']

// Senders that are never customers: platform notifications, bounces, our own
// tools. Threads with only these as senders are ignored.
const SYSTEM_SENDERS = /(^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?|notify|alerts?|bounces?|calendar-notification)[@+.])|@([a-z0-9-]+\.)*(shopify|zendrop|paypal|stripe|klaviyo|loopsubscriptions|loopwork|google|facebookmail|clickup|trustpilot)\.(com|co|io)$/i

const BACKFILL_DAYS = 90
const BATCH = 40                 // threads per POST
const TIME_BUDGET_MS = 4.5 * 60e3

// Sync every 15 minutes; queued replies and drafts are handled in the same run.
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sync' || t.getHandlerFunction() === 'makeDrafts') ScriptApp.deleteTrigger(t)
  })
  // One trigger every 15 minutes (sync also makes the drafts). Polling every
  // minute kept the database awake 24/7 and used up its plan quota (27 Nov),
  // which locked everyone out of the dashboard.
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(15).create()
}

function setup() {
  if (INGEST_KEY.indexOf('PASTE_') === 0) throw new Error('Fill in INGEST_KEY at the top of the script first.')
  installTriggers()
  const props = PropertiesService.getScriptProperties()
  props.deleteAllProperties()
  props.setProperty('backfillStart', '0')
  props.setProperty('backfillSince', String(Math.floor((Date.now() - BACKFILL_DAYS * 86400e3) / 1000)))
  sync()
}

// Re-installs the trigger without restarting the backfill.
function upgrade() {
  if (INGEST_KEY.indexOf('PASTE_') === 0) throw new Error('Fill in INGEST_KEY at the top of the script first.')
  installTriggers()
  const props = PropertiesService.getScriptProperties()
  // Re-send the last 3 days so open tickets pick up names and latest messages.
  props.setProperty('lastRun', String(Math.floor((Date.now() - 3 * 86400e3) / 1000)))
  sync()
}

function sync() {
  const started = Date.now()
  makeDrafts()
  const props = PropertiesService.getScriptProperties()
  const me = Session.getEffectiveUser().getEmail().toLowerCase()
  const team = [me].concat(GmailApp.getAliases().map(function (a) { return a.toLowerCase() }))

  // 1) New activity since the last run (with an hour of overlap). A long
  // catch-up (for example after the script was stopped for days) is paged
  // with a saved cursor across runs, and lastRun only moves once every page
  // is sent, so no thread is ever skipped.
  const lastRun = Number(props.getProperty('lastRun') || 0)
  const runStartedSec = Math.floor(started / 1000)
  if (lastRun) {
    const since = Number(props.getProperty('catchupSince') || (lastRun - 3600))
    let start = Number(props.getProperty('catchupStart') || 0)
    let finished = false, sent = false
    while (Date.now() - started < TIME_BUDGET_MS / 2) {
      const threads = GmailApp.search('-in:spam -in:trash -in:drafts after:' + since, start, 100)
      const packed = threads.map(function (t) { return pack(t, team) }).filter(Boolean)
      if (packed.length) { post(packed, me, false, false); sent = true }
      if (threads.length < 100) { finished = true; break }
      start += 100
    }
    // A quiet hour still checks in, so the board can tell "no new emails"
    // apart from "the sync has stopped".
    if (!sent) post([], me, false, false, true)
    if (finished) {
      props.deleteProperty('catchupSince')
      props.deleteProperty('catchupStart')
      props.setProperty('lastRun', String(runStartedSec))
    } else {
      props.setProperty('catchupSince', String(since))
      props.setProperty('catchupStart', String(start))
    }
  } else {
    props.setProperty('lastRun', String(runStartedSec))
  }

  // 2) Backfill, 100 threads at a time, until done.
  const bfStart = props.getProperty('backfillStart')
  if (bfStart !== null && bfStart !== 'done') {
    let start = Number(bfStart)
    const since = props.getProperty('backfillSince')
    while (Date.now() - started < TIME_BUDGET_MS) {
      const threads = GmailApp.search('-in:spam -in:trash -in:drafts after:' + since, start, 100)
      const packed = threads.map(function (t) { return pack(t, team) }).filter(Boolean)
      const done = threads.length < 100
      post(packed, me, done, true)
      start += threads.length
      props.setProperty('backfillStart', done ? 'done' : String(start))
      if (done) break
    }
  }
}

function pack(thread, team) {
  const messages = []
  let customer = null, customerName = '', excerpt = '', lastExcerpt = '', hasCustomer = false
  let textBudget = 20000
  thread.getMessages().forEach(function (m) {
    if (m.isDraft()) return
    let from = addr(m.getFrom())
    let fromHeader = m.getFrom()
    const isTeam = team.indexOf(from) !== -1
    // The store's contact form arrives from mailer@shopify.com with the
    // customer in Reply-To: treat it as the customer's own message.
    const form = !isTeam && /@shopify\.com$/i.test(from) && /new customer message/i.test(m.getSubject() || '')
    if (form) {
      const rt = addr(m.getReplyTo())
      if (!rt || /@shopify\.com$/i.test(rt)) return
      const nm = (m.getPlainBody().match(/Name:\s*\n?\s*([^\n]+)/) || [])[1] || ''
      from = rt
      fromHeader = (nm.trim() ? '"' + nm.trim() + '" ' : '') + '<' + rt + '>'
    }
    if (!isTeam && !form && SYSTEM_SENDERS.test(from)) return
    const msg = { id: m.getId(), at: m.getDate().toISOString(), dir: isTeam ? 'out' : 'in', agent: null }
    // v6: the message's own text (quoted replies cut), for the shareable case
    // page, so a reviewer never has to open Gmail. Capped to keep posts small.
    const plain = m.getPlainBody()
    msg.text = ownText(form ? formComment(plain) : plain).slice(0, 3000)
    textBudget -= msg.text.length
    if (textBudget < 0) msg.text = ''
    if (isTeam) {
      msg.agent = agentOf(plain)
    } else {
      hasCustomer = true
      const body = m.getPlainBody()
      const text = form ? formComment(body) : body
      if (!customer) { customer = from; customerName = displayName(fromHeader); excerpt = firstLines(text) }
      lastExcerpt = ownText(text).slice(0, 2000)
    }
    messages.push(msg)
  })
  if (!hasCustomer) return null
  return { id: thread.getId(), subject: thread.getFirstMessageSubject(), inInbox: thread.isInInbox(), customer: customer, customerName: customerName, excerpt: excerpt, lastExcerpt: lastExcerpt, messages: messages }
}

function post(threads, mailbox, backfillDone, backfill, heartbeat) {
  for (let i = 0; i < threads.length || (i === 0 && (backfillDone || heartbeat)); i += BATCH) {
    const res = UrlFetchApp.fetch(DASHBOARD_URL + '/api/innaderm/cs/ingest', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + INGEST_KEY.trim() },
      payload: JSON.stringify({ mailbox: mailbox, threads: threads.slice(i, i + BATCH), backfill: !!backfill, backfillDone: backfillDone && i + BATCH >= threads.length }),
      muteHttpExceptions: true,
    })
    if (res.getResponseCode() !== 200) throw new Error('Dashboard said ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200))
    if (!threads.length) break
  }
}

// Replies queued on the support board, addressed to the customer's latest
// message: "draft" ones become Gmail drafts for the agent to check and send,
// "send" ones (Send reply on the board, or an auto-sent "where is my order")
// go to the customer straight away. A refreshed draft deletes the one it
// replaces (version 3). Runs at the start of each sync (every 15 minutes). The dashboard claims each
// item as it hands it out, so a reply is never sent twice.
const SCRIPT_VERSION = 6
function makeDrafts() {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(1000)) return
  try {
    const res = UrlFetchApp.fetch(DASHBOARD_URL + '/api/innaderm/cs/drafts?v=' + SCRIPT_VERSION, { headers: { Authorization: 'Bearer ' + INGEST_KEY.trim() }, muteHttpExceptions: true })
    if (res.getResponseCode() !== 200) return
    const queue = JSON.parse(res.getContentText()).drafts || []
    if (!queue.length) return
    const me = Session.getEffectiveUser().getEmail().toLowerCase()
    const team = [me].concat(GmailApp.getAliases().map(function (a) { return a.toLowerCase() }))
    const results = queue.map(function (d) {
      try {
        const thread = GmailApp.getThreadById(d.threadId)
        if (!thread) return { id: d.id, ok: false, error: 'thread not found' }
        const msgs = thread.getMessages().filter(function (m) { return !m.isDraft() && team.indexOf(addr(m.getFrom())) === -1 })
        if (!msgs.length) return { id: d.id, ok: false, error: 'no customer message in thread' }
        const last = msgs[msgs.length - 1]
        if (d.action === 'send') {
          last.reply(d.body)
          return { id: d.id, ok: true }
        }
        // A refreshed draft (the order moved on) replaces the old one.
        if (d.replaces) { try { GmailApp.getDraft(d.replaces).deleteDraft() } catch (e) { /* already sent or deleted */ } }
        const draft = last.createDraftReply(d.body)
        return { id: d.id, ok: true, draftId: draft.getId() }
      } catch (e) {
        return { id: d.id, ok: false, error: String(e && e.message || e) }
      }
    })
    UrlFetchApp.fetch(DASHBOARD_URL + '/api/innaderm/cs/drafts', {
      method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + INGEST_KEY.trim() },
      payload: JSON.stringify({ results: results }), muteHttpExceptions: true,
    })
  } finally {
    lock.releaseLock()
  }
}

// The customer's words from a contact-form email: the text after "Comment:".
function formComment(body) {
  const m = String(body || '').match(/Comment:\s*([\s\S]*?)(\n-{5,}|You can enable spam filtering|$)/i)
  return m ? m[1].trim() : String(body || '')
}

function displayName(from) {
  const m = String(from || '').match(/^\s*"?([^"<]*?)"?\s*</)
  return m ? m[1].trim() : ''
}

// The customer's own words in a message: quoted history cut off.
function ownText(body) {
  return firstLinesRaw(body).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

function addr(from) {
  const m = String(from || '').match(/<([^>]+)>/)
  return (m ? m[1] : String(from || '')).trim().toLowerCase()
}

// Customer text without quoted history, signatures cut short.
function firstLines(body) {
  const lines = String(body || '').split(/\r?\n/)
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^\s*>/.test(l) || /^On .+wrote:\s*$/.test(l) || /^-{2,}\s*Original Message/i.test(l) || /^From:\s/.test(l)) break
    out.push(l)
  }
  return out.join(' ').replace(/\s+/g, ' ').trim().slice(0, 500)
}

// The agent's name in the sign-off (last 600 characters of their own text).
function agentOf(body) {
  const own = firstLinesRaw(body).slice(-600)
  for (let i = 0; i < AGENTS.length; i++) {
    if (new RegExp('\\b' + AGENTS[i] + '\\b', 'i').test(own)) return AGENTS[i]
  }
  return null
}
function firstLinesRaw(body) {
  const lines = String(body || '').split(/\r?\n/)
  const out = []
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*>/.test(lines[i]) || /^On .+wrote:\s*$/.test(lines[i])) break
    out.push(lines[i])
  }
  return out.join('\n')
}
