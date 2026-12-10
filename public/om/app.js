/* Operations Command Center: the Operations Manager's own page. Plain JS, no build step.
   Same login, look and tokens as /innaderm. Everything data-driven goes in
   with textContent / createElement, never as markup. */
;(() => {
  'use strict'

  const LS_TOKEN = 'innaderm.token'
  const LS_THEME = 'innaderm.theme'
  const LS_VIEW = 'om.view'
  const TABS = [['today', 'Today'], ['subs', 'Subscriptions'], ['fulfil', 'Fulfilment'], ['risk', 'Chargebacks & CS'], ['money', 'Refunds'], ['offers', 'Offers'], ['deadlines', 'Deadlines'], ['numbers', 'Numbers']]
  const AREAS = ['Fulfilment', 'CS and chargebacks', 'Subscriptions', 'Money', 'Reputation', 'Offers and sites', 'Systems', 'Research', 'Calvin', 'Unowned SOP']
  const SUB_REASONS = ['Didn\'t know it was a subscription', 'Have enough product', 'Too expensive', 'No results yet', 'Side effect or reaction', 'Wrong email or duplicate', 'Travelling or away', 'Payment problem', 'Other']
  const REF_REASONS = ['Not received / lost', 'Damaged', 'Wrong item', 'No results', 'Skin reaction', 'Subscription charge', 'Goodwill', 'Other']
  const CHECK = [['klaviyo', 'Klaviyo flows and emails'], ['loop', 'Loop offer or discount'], ['designs', 'Designs and banners'], ['page', 'Landing page checked'], ['codes', 'Discount codes tested'], ['kaching', 'Kaching badges'], ['off', 'Switch-off date set']]
  // The fixed week. Each block: [start, end, title, kind, detail]. Work kinds
  // (sweep, focus, projects, admin, call) count towards the day's hours.
  const WORK = new Set(['sweep', 'focus', 'projects', 'admin', 'call'])
  const MORNING = (dow) => [
    ['04:00', '05:00', 'Prayer and devotion', 'life', dow === 1 ? 'If you can, prepare for action time here' : ''],
    ['05:00', '06:00', 'Gym', 'life'],
    dow === 3 ? ['06:00', '07:00', 'Morning prayer', 'life', 'Structure or district'] : ['06:00', '07:00', 'Shower and get ready', 'life'],
  ]
  const CORE = (dow) => [
    ['07:00', '08:00', 'Control sweep', 'sweep', 'Subscriptions, Fulfilment and Chargebacks tabs, top to bottom'],
    ['08:00', '08:30', 'Breakfast', 'meal', 'No later than 09:00'],
    ['08:30', '11:00', 'Focus 1', 'focus', 'The NB deadline with the nearest date'],
    ['11:00', '13:00', 'Focus 2', 'focus', 'Second NB item, or the day\'s theme'],
    ['13:00', '14:00', 'Lunch', 'meal'],
    ['14:00', '14:30', 'Midday pulse', 'sweep', 'Kashif past 24h? Zendrop replies? Risky emails?'],
    ...(dow === 5 ? [
      ['14:30', '15:00', 'Prepare for Calvin', 'admin', 'Numbers tab up to date, decisions you need'],
      ['15:00', '16:00', 'Calvin / Khethiwe weekly call', 'call'],
      ['16:00', '16:45', 'Weekly report', 'admin', 'Refunds, subscriptions, chargebacks, fulfilment'],
      ['16:45', '17:00', 'Close the week', 'admin', 'Set Saturday\'s catch-up list'],
    ] : [
      ['14:30', '16:00', 'Projects', 'projects', 'Chargeback investigations, Klaviyo clean-up, SOPs, closing out Insense and Trybe'],
      ['16:00', '16:45', 'Admin and structure', 'admin', 'ClickUp hygiene, logs, docs'],
      ['16:45', '17:00', 'Close the day', 'admin', 'End-of-day update, set tomorrow\'s Focus 1'],
    ]),
  ]
  const EVENING = {
    1: [['17:00', '18:00', 'Break: prepare for action time', 'life', 'Includes travel, if not done at devotion'], ['18:00', '19:00', 'Open', 'life'], ['19:00', null, 'Action time', 'evening', 'Earlier on some weeks']],
    2: [['17:00', null, 'Evening free', 'life', 'Work late only if the week needs it']],
    3: [['17:00', '20:00', 'Home cell', 'evening', 'Includes travel']],
    4: [['17:00', '18:00', 'Free', 'life'], ['18:00', '20:30', 'Rehearsals (on rehearsal weeks)', 'evening', 'Every 2 to 3 weeks. Starts 19:00; includes prep and travel']],
    5: [['17:00', null, 'Weekend starts', 'life']],
  }
  const SAT = [
    ['04:00', '05:00', 'Prayer and devotion', 'life'], ['05:00', '06:00', 'Gym', 'life'], ['08:00', '09:00', 'Breakfast', 'meal'],
    ['09:00', '10:00', 'Saturday sweep', 'sweep', 'Kashif, Zendrop, chargebacks, new orders'],
    ['10:00', '11:30', 'Catch-up', 'focus', 'Whatever slipped this week'],
    ['11:30', '12:00', 'Plan next week', 'admin', 'Dates on every deadline, Monday\'s Focus 1'],
  ]
  const dayBlocks = (dow) => (dow === 0 ? [] : dow === 6 ? SAT : [...MORNING(dow), ...CORE(dow), ...(EVENING[dow] || [])])
  const toMin = (t) => { const [a, b] = t.split(':').map(Number); return a * 60 + b }
  const endMin = (b) => (b[1] ? toMin(b[1]) : toMin(b[0]) + 120)
  const workHours = (dow) => dayBlocks(dow).filter((b) => WORK.has(b[3])).reduce((s, b) => s + (endMin(b) - toMin(b[0])) / 60, 0)
  const fmtH = (n) => (n ? `${Number.isInteger(n) ? n : n.toFixed(1)} h` : 'No work')
  // Theme and evening per day, Sunday = 0.
  const WEEK = [
    [0, 'Sun', 'Rest. No work.', ''],
    [1, 'Mon', 'Start the week: Zendrop invoices, Saturday\'s plan', 'Action time 19:00'],
    [2, 'Tue', 'Offers and sites: offer checklists, landing-page conversion, customer research', 'Evening free'],
    [3, 'Wed', 'Fulfilment and CS quality: score Kashif', 'Home cell 17:00 to 20:00'],
    [4, 'Thu', 'Money: refunds, chargebacks, software spend', 'Rehearsals 18:00 to 20:30 (some weeks)'],
    [5, 'Fri', 'Review, weekly report, Calvin call 15:00', 'Done at 17:00'],
    [6, 'Sat', 'Catch-up and plan next week', '3 hours, 09:00 to 12:00'],
  ]
  const NUMS = [['dispute', 'InnaDerm dispute rate', 'under 1%'], ['frt', 'First response time', 'under 24h'], ['refpct', 'Refunds + replacements', 'under 2% of revenue'], ['renew', 'InnaDerm first-renewal rate', '45%'], ['cvrS', 'Serentia conversion', '2 to 2.5%'], ['cvrI', 'InnaDerm conversion', '3.5 to 4%'], ['aov', 'Average order value', 'weekly'], ['soft', 'Software spend', 'about $3,200 a month'], ['inv', 'Inventory cover', 'weekly'], ['tp', 'Trustpilot score', 'weekly']]
  const UNOWNED = ['Refund log and 2% tracking', 'Daily dispute review, evidence within 24h', 'SLA tracking (first reply)', 'Stuck-order sweeps', 'Fulfilment Health Check sheet', 'COGs and invoice reconciliation', 'Recurring Issues Log', 'Trustpilot replies', 'Facebook comments', 'Coaching Kashif with the scorecard', 'End-of-day and weekly summaries to Calvin', 'InnaDerm Zendrop sheet and SOPs']
  // Loop admin for each store; a subscription itself opens at .../subscriptions/<Shopify subscription id>.
  const LOOP_HOME = { INN: 'https://f4f3a5-ad.app.loopwork.co/subscriptions', SER: 'https://867eb8-4.app.loopwork.co/subscriptions' }
  const RISK = /chargeback|dispute|paypal (claim|case)|my bank|fraud|scam|lawyer|attorney|legal|\bbbb\b|reaction|rash|burn|allerg|never (arrived|received)|not received|stolen/i

  const state = {
    token: safeGet(LS_TOKEN), me: null, denied: null,
    view: TABS.some(([v]) => v === location.hash.slice(1)) ? location.hash.slice(1) : (TABS.some(([v]) => v === safeGet(LS_VIEW)) ? safeGet(LS_VIEW) : 'today'),
    items: null, desk: null, subs: null, settings: {}, errors: {}, loading: {},
    subQ: 'open', subBrand: 'all', subSearch: '', drafts: {}, open: new Set(), area: 'All', refP: 'month', repP: 'week', order: null,
  }
  function safeGet(k) { try { return localStorage.getItem(k) } catch { return null } }
  function safeSet(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch {} }

  // ---------- DOM ----------
  const $ = (s, r = document) => r.querySelector(s)
  function h(tag, props, ...kids) {
    const el = document.createElement(tag)
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue
      if (k === 'class') el.className = v
      else if (k === 'text') el.textContent = v
      else if (k === 'html') el.innerHTML = v // static markup from this file only
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
      else if (k === 'style') el.style.cssText = v
      else if (k === 'value') el.value = v
      else if (k === 'checked') el.checked = !!v
      else el.setAttribute(k, v === true ? '' : v)
    }
    for (const kid of kids.flat()) { if (kid == null || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))) }
    return el
  }
  const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null)
  const ext = (href, text, cls = 'btn ghost sm') => (safeUrl(href) ? h('a', { class: cls, href, target: '_blank', rel: 'noopener', text }) : null)

  // ---------- dates ----------
  const pad = (n) => String(n).padStart(2, '0')
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const parseYmd = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d) }
  const today = () => ymd(new Date())
  const dayDiff = (s) => Math.round((parseYmd(s) - parseYmd(today())) / 864e5)
  const fmtDue = (s) => { if (!s) return 'No date'; const n = dayDiff(s); const d = parseYmd(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 0 ? `${d} · ${-n}d late` : d }
  const fmtWhen = (t) => { if (!t) return '–'; const x = new Date(t); return x.toDateString() === new Date().toDateString() ? x.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : x.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }
  const ageTxt = (hrs) => (hrs == null ? '–' : hrs < 48 ? `${Math.round(hrs)} h` : `${Math.round(hrs / 24)} d`)
  const money = (n) => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const pct = (n) => (n == null || !isFinite(n) ? '–' : (Math.round(n * 100) / 100).toFixed(2) + '%')
  const weekStart = () => { const t = new Date(); t.setHours(0, 0, 0, 0); t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return t }
  const inPeriod = (s, p) => { if (!s) return false; const d = parseYmd(s); if (p === 'all') return true; if (p === 'week') return d >= weekStart(); const t = new Date(); return d.getMonth() === t.getMonth() && d.getFullYear() === t.getFullYear() }

  // ---------- API ----------
  async function api(path, opts = {}) {
    const headers = { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) }
    if (state.token) headers.Authorization = 'Bearer ' + state.token
    const r = await fetch(path, { ...opts, headers, credentials: 'include', body: opts.body ? JSON.stringify(opts.body) : undefined })
    let json = null
    try { json = await r.json() } catch {}
    if (r.status === 401) { state.token = null; safeSet(LS_TOKEN, null); state.me = null; render(); throw new Error('Signed out') }
    if (!r.ok) throw new Error(json?.error || `HTTP ${r.status}`)
    return json
  }
  async function save(kind, data, id, merge = false) {
    const r = await api('/api/om/items', { method: 'POST', body: { kind, id, data, merge } })
    const list = state.items[kind] || (state.items[kind] = [])
    const i = list.findIndex((x) => x.id === r.id)
    if (i >= 0) list[i] = { ...list[i], ...r }; else list.push(r)
    render()
    return r
  }

  async function boot() {
    applyTheme()
    if (state.token || document.cookie.includes('inn_session')) { try { state.me = await api('/api/innaderm/auth/me') } catch { state.me = null } }
    render()
    if (state.me) loadAll()
  }
  async function loadAll() {
    if (state.me.role !== 'admin') { state.denied = true; render(); return }
    loadPart('items', '/api/om/items')
    loadPart('desk', '/api/om/desk').then(syncShopify)
    loadPart('settings', '/api/om/settings')
    loadSubs(false)
  }
  async function loadPart(key, url) {
    state.loading[key] = true; render()
    try { state[key] = await api(url); state.errors[key] = null } catch (e) { state.errors[key] = e.message }
    state.loading[key] = false; render()
  }
  // Orders only update when something asks Shopify for them, so this page does it
  // itself: on load and every 10 minutes while open. Errors show on the Fulfilment tab.
  let lastSync = 0
  async function syncShopify() {
    if (state.syncing || Date.now() - lastSync < 9 * 60e3) return
    state.syncing = true; lastSync = Date.now(); render()
    try {
      let r = null
      for (let i = 0; i < 15; i++) { r = await api('/api/innaderm/sync', { method: 'POST' }); if (r.complete || r.error || r.configured === false) break }
      state.syncError = r?.configured === false ? 'Shopify is not connected on the site.' : r?.error || null
      if (!state.syncError) state.syncedAt = Date.now()
      state.desk = await api('/api/om/desk'); state.errors.desk = null
    } catch (e) { state.syncError = e.message }
    state.syncing = false; render()
  }
  setInterval(() => { if (state.me && document.visibilityState === 'visible') syncShopify() }, 60e3)
  let subTries = 0
  async function loadSubs(fresh) {
    state.loading.subs = true; render()
    try {
      state.subs = await api('/api/om/subs' + (fresh ? '?fresh=1' : '')); state.errors.subs = null
      if (state.subs.pending && subTries < 6) { subTries += 1; setTimeout(() => loadSubs(false), 3000) } else subTries = 0
    } catch (e) { state.errors.subs = e.message }
    state.loading.subs = false; render()
  }

  // ---------- theme ----------
  function applyTheme() { const t = safeGet(LS_THEME); if (t === 'dark' || t === 'light') document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme') }
  function toggleTheme() { const cur = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); safeSet(LS_THEME, cur === 'dark' ? 'light' : 'dark'); applyTheme() }

  // ---------- counts ----------
  const tasks = () => (state.items?.task || [])
  const openTasks = () => tasks().filter((t) => t.status !== 'done')
  const stalled = (t) => t.status === 'doing' && t.startedAt && Date.now() - t.startedAt > 5 * 864e5
  function counts() {
    const rows = state.subs?.rows || []
    const f = state.desk?.fulfilment
    return {
      subsOpen: rows.filter((r) => !r.done).length, subsLate: rows.filter((r) => r.breach).length,
      late: openTasks().filter((t) => t.due && dayDiff(t.due) < 0).length, stalled: openTasks().filter(stalled).length,
      noTracking: f?.noTracking?.length ?? null, risky: Array.isArray(state.desk?.risk) ? state.desk.risk.filter((x) => x.waiting).length : null,
    }
  }

  // ---------- frame ----------
  function render() {
    const app = $('#app')
    const y = scrollY
    const fa = document.activeElement, fid = fa && fa.id, sel = fid && 'selectionStart' in fa ? [fa.selectionStart, fa.selectionEnd] : null
    app.replaceChildren()
    if (!state.me) return app.append(loginView())
    app.append(topBar())
    const wrap = h('main', { class: 'wrap' })
    if (state.denied) wrap.append(h('div', { class: 'banner', text: 'This page is for the Operations Manager. Your key opens the Innaderm dashboard instead.' }), h('p', null, h('a', { href: '/innaderm', text: 'Go to Innaderm Ops' })))
    else wrap.append(({ today: todayView, subs: subsView, fulfil: fulfilView, risk: riskView, money: moneyView, offers: offersView, deadlines: deadlinesView, numbers: numbersView })[state.view]())
    app.append(wrap)
    if (state.order) app.append(orderPop())
    scrollTo(0, y)
    if (fid) { const el = document.getElementById(fid); if (el) { el.focus({ preventScroll: true }); if (sel) try { el.setSelectionRange(sel[0], sel[1]) } catch {} } }
  }

  function loginView() {
    const err = h('div', { class: 'err' })
    const input = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'inn_xxxxxxxx-xxxxxxxx-…', 'aria-label': 'Access key', autofocus: true })
    const btn = h('button', { class: 'btn', text: 'Open the command center' })
    const submit = async (ev) => {
      ev.preventDefault(); btn.disabled = true; err.textContent = ''
      try { const r = await api('/api/innaderm/auth/login', { method: 'POST', body: { key: input.value } }); state.token = r.token; safeSet(LS_TOKEN, r.token); state.me = { name: r.name, role: r.role }; render(); loadAll() } catch (e) { err.textContent = e.message; btn.disabled = false }
    }
    return h('div', { class: 'login' }, h('form', { class: 'box', onsubmit: submit },
      h('div', { class: 'brand' }, h('div', { class: 'mark', text: 'OC' }), h('div', null, h('div', { class: 'name', text: 'Operations Command Center' }), h('div', { class: 'sub', text: 'InnaDerm and Serentia operations' }))),
      h('h1', { text: 'Enter your access key' }),
      h('p', { text: 'The same admin key as Innaderm Ops. You stay signed in on this device for 90 days.' }),
      h('div', { class: 'field' }, h('label', { text: 'Access key' }), input), err, btn))
  }

  function setView(v) { state.view = v; safeSet(LS_VIEW, v); history.replaceState(null, '', '#' + v); render() }
  addEventListener('hashchange', () => { const v = location.hash.slice(1); if (TABS.some(([x]) => x === v) && v !== state.view) { state.view = v; render() } })

  function topBar() {
    const c = counts()
    const badge = { subs: c.subsLate, fulfil: c.noTracking, risk: c.risky, deadlines: c.late }
    const busy = Object.values(state.loading).some(Boolean)
    const tabs = h('div', { class: 'seg tabs', role: 'tablist' }, TABS.map(([v, l]) => h('button', { role: 'tab', 'aria-pressed': String(state.view === v), onclick: () => setView(v) }, l, badge[v] ? h('span', { class: 'n', text: String(badge[v]) }) : null)))
    return h('header', { class: 'top' }, h('div', { class: 'top-in' },
      h('div', { class: 'brand' }, h('div', { class: 'mark', text: 'OC' }), h('div', null, h('span', { class: 'name', text: 'Operations Command Center' }), )),
      tabs,
      h('span', { class: 'pill' + (busy ? ' busy' : ''), title: 'Refresh everything', style: 'cursor:pointer', onclick: () => { loadAll() } }, h('i', { class: 'dot' }), busy ? 'Updating…' : 'Live'),
      h('div', { class: 'user' },
        h('a', { class: 'icon-btn', href: '/innaderm', title: 'Innaderm Ops', 'aria-label': 'Innaderm Ops', html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>' }),
        h('button', { class: 'icon-btn', title: 'Light / dark', 'aria-label': 'Toggle theme', onclick: toggleTheme, html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>' }))))
  }

  const section = (title, why, right, ...body) => h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: title }), why ? h('span', { class: 'why', text: why }) : null, right ? h('span', { class: 'right' }, right) : null), ...body)
  const errBox = (key, what) => (state.errors[key] ? h('div', { class: 'banner' }, h('span', null, h('b', { text: what + ': ' }), state.errors[key])) : null)
  const tile = (label, value, sub, bad) => h('div', { class: 'card tile' }, h('div', { class: 'label', text: label }), h('div', { class: 'value', style: bad ? 'color:var(--bad)' : null, text: value }), sub ? h('div', { class: 'delta' }, h('span', { class: 'muted', text: sub })) : null)

  // ---------- Today ----------
  function todayView() {
    const now = new Date(), dow = now.getDay(), mins = now.getHours() * 60 + now.getMinutes()
    const show = state.schedDay ?? dow
    const blocks = dayBlocks(dow)
    const cur = blocks.find((b) => mins >= toMin(b[0]) && mins < endMin(b))
    const nxt = blocks.find((b) => toMin(b[0]) > mins)
    const theme = WEEK.find((w) => w[0] === dow)
    const c = counts()
    const mini = (l, v, s, bad) => h('div', { class: 'mini' }, h('div', { class: 'l', text: l }), h('div', { class: 'v', style: bad ? 'color:#ff8f7d' : null, text: v == null ? '–' : String(v) }), s ? h('div', { class: 's', text: s }) : null)
    const span = (b) => (b[1] ? `${b[0]}–${b[1]}` : `From ${b[0]}`)
    const hero = h('div', { class: 'decision hero' },
      h('div', null, h('div', { class: 'q', text: now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) }),
        h('div', { class: 'now', text: dow === 0 ? 'Rest day' : cur ? cur[2] : nxt ? 'Before the day starts' : 'Day done' }),
        h('div', { class: 'nowsub', text: dow === 0 ? 'No work on Sundays.' : cur ? `${span(cur)}${cur[4] ? ' · ' + cur[4] : ''}` : nxt ? `Next: ${nxt[2]} at ${nxt[0]}` : 'Theme today: ' + theme[2] })),
      mini('Kashif requests open', c.subsOpen, c.subsLate ? `${c.subsLate} past 24 hours` : 'none past 24 hours', c.subsLate > 0),
      mini('No tracking after 24h', c.noTracking, 'paid InnaDerm orders', c.noTracking > 0),
      mini('Deadlines late', c.late, c.stalled ? `${c.stalled} stalled` : 'none stalled', c.late > 0))
    const list = dayBlocks(show)
    const tagFor = (k) => (k === 'focus' ? h('span', { class: 'tag warn', text: 'Non-negotiable' }) : k === 'sweep' ? h('span', { class: 'tag', text: 'Sweep' }) : k === 'call' ? h('span', { class: 'tag', text: 'Call' }) : k === 'evening' ? h('span', { class: 'tag good', text: 'Commitment' }) : h('span'))
    const sched = list.length ? h('div', { class: 'sched' }, list.map((b) => h('div', { class: 'r' + (show === dow && mins >= endMin(b) ? ' past' : '') + (show === dow && cur === b ? ' on' : '') + (WORK.has(b[3]) ? '' : ' off') }, h('time', { text: b[0] }), h('div', null, h('div', { text: b[2] }), b[4] ? h('div', { class: 'd', text: b[4] }) : null), tagFor(b[3]))))
      : h('div', { class: 'empty', text: 'Sunday: rest. No work.' })
    const dayPick = h('div', { class: 'seg' }, [1, 2, 3, 4, 5, 6, 0].map((d) => h('button', { 'aria-pressed': String(show === d), onclick: () => { state.schedDay = d === dow ? null : d; render() } }, WEEK[d][1])))
    const due = openTasks().slice().sort((a, b) => String(a.due || '9').localeCompare(b.due || '9') || (b.nb - a.nb)).slice(0, 7)
    const weekTotal = [1, 2, 3, 4, 5, 6].reduce((s, d) => s + workHours(d), 0)
    return h('div', null, hero,
      h('div', { class: 'grid section' },
        h('div', { class: 'card c8' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: `Fixed schedule · ${WEEK[show][1]} · ${fmtH(workHours(show))} of work` }), h('div', { class: 'hint', text: 'Focus blocks are protected: no inbox, no ClickUp.' })), h('div', { class: 'tools' }, dayPick)), sched),
        h('div', { class: 'card c4' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Due next' }), h('div', { class: 'hint', text: 'Every item has a date.' })), h('div', { class: 'tools' }, h('button', { class: 'tbtn', text: 'All deadlines', onclick: () => setView('deadlines') }))),
          state.items ? (due.length ? due.map(taskRow) : h('div', { class: 'empty', text: 'Nothing open.' })) : h('div', { class: 'empty', text: 'Loading…' }))),
      section('The week', `${fmtH(weekTotal)} of work: 8.5 h Monday to Friday (07:00 to 17:00), 3 h on Saturday. Last working day of the month: month report, dispute rate, ClickUp access review, Klaviyo list health.`, null,
        h('div', { class: 'week' }, [1, 2, 3, 4, 5, 6, 0].map((d) => h('div', { class: 'd' + (d === dow ? ' on' : ''), style: 'cursor:pointer', onclick: () => { state.schedDay = d === dow ? null : d; render() } }, h('b', null, WEEK[d][1], h('span', { class: 'hrs', text: fmtH(workHours(d)) })), WEEK[d][2], WEEK[d][3] ? h('div', { class: 'ev', text: WEEK[d][3] }) : null)))))
  }

  // ---------- Deadlines ----------
  function taskRow(t) {
    const n = t.due ? dayDiff(t.due) : null
    const cls = t.status === 'done' ? 'done' : n != null && n < 0 ? 'late' : n != null && n <= 2 ? 'soon' : ''
    return h('div', { class: 'task ' + cls },
      h('input', { type: 'checkbox', checked: t.status === 'done', 'aria-label': 'Done', onchange: (e) => save('task', e.target.checked ? { status: 'done', doneAt: Date.now() } : { status: 'doing' }, t.id, true) }),
      h('div', null, h('div', { class: 't' }, t.nb ? h('span', { class: 'tag bad', text: 'NB' }) : null, t.nb ? ' ' : null, t.title),
        h('div', { class: 'm' }, t.area || '', stalled(t) ? h('span', { class: 'tag bad', style: 'margin-left:6px', text: 'Stalled: finish it or move the date' }) : null, t.status === 'doing' && !stalled(t) ? h('span', { class: 'tag', style: 'margin-left:6px', text: 'In progress' }) : null)),
      h('div', { class: 'due' }, h('div', { text: fmtDue(t.due) }),
        t.status === 'todo' ? h('button', { class: 'tbtn', style: 'margin-top:4px', text: 'Start', onclick: () => save('task', { status: 'doing', startedAt: Date.now() }, t.id, true) }) : null))
  }
  function deadlinesView() {
    const all = tasks().slice().sort((a, b) => (a.status === 'done') - (b.status === 'done') || String(a.due || '9').localeCompare(b.due || '9') || (b.nb - a.nb))
    const list = all.filter((t) => state.area === 'All' || (state.area === 'NB' ? t.nb : t.area === state.area))
    const title = h('input', { placeholder: 'What needs doing', required: true }), area = h('select', null, AREAS.map((a) => h('option', { text: a }))), due = h('input', { type: 'date', required: true }), nb = h('input', { type: 'checkbox' })
    const add = async (e) => { e.preventDefault(); await save('task', { title: title.value, area: area.value, due: due.value, nb: nb.checked, status: 'todo' }); }
    const chip = (a) => h('button', { class: 'q' + (state.area === a ? ' on' : ''), onclick: () => { state.area = a; render() } }, a, h('b', { text: String(a === 'All' ? all.filter((t) => t.status !== 'done').length : a === 'NB' ? all.filter((t) => t.nb && t.status !== 'done').length : all.filter((t) => t.area === a && t.status !== 'done').length) }))
    return h('div', null,
      section('Deadlines', 'Start it, finish it, or move the date on purpose. "Stalled" = started more than 5 days ago.', null,
        h('div', { class: 'queues' }, ['All', 'NB', ...AREAS].map(chip)),
        h('div', { class: 'card' }, errBox('items', 'Could not load'), state.items ? (list.length ? list.map(taskRow) : h('div', { class: 'empty', text: 'Nothing here.' })) : h('div', { class: 'empty', text: 'Loading…' }))),
      section('Add a deadline', null, null, h('form', { class: 'card form-grid', onsubmit: add },
        h('div', { class: 'field', style: 'grid-column:span 2' }, h('label', { text: 'What' }), title), h('div', { class: 'field' }, h('label', { text: 'Area' }), area),
        h('div', { class: 'field' }, h('label', { text: 'Due' }), due), h('label', { class: 'field', style: 'display:flex;gap:8px;align-items:center' }, nb, 'NB priority'), h('button', { class: 'btn', text: 'Add' }))))
  }

  // ---------- Subscriptions ----------
  function subsView() {
    const d = state.subs
    const all = d?.rows || []
    const rows = state.subBrand === 'all' ? all : all.filter((r) => r.brand === state.subBrand)
    const nb = (b) => all.filter((r) => r.brand === b).length
    const brandBtn = (k, l) => h('button', { class: 'q' + (state.subBrand === k ? ' on' : ''), onclick: () => { state.subBrand = k; render() } }, l, h('b', { text: String(k === 'all' ? all.length : nb(k)) }))
    const qs = { open: rows.filter((r) => !r.done), late: rows.filter((r) => r.breach), done: rows.filter((r) => r.done), all: rows }
    const s = state.subSearch.toLowerCase()
    const shown = (qs[state.subQ] || rows).filter((r) => !s || `${r.customer} ${r.order} ${r.kashifReason}`.toLowerCase().includes(s))
    const q = (k, l) => h('button', { class: 'q' + (state.subQ === k ? ' on' : ''), onclick: () => { state.subQ = k; render() } }, l, h('b', { text: String(qs[k].length) }))
    return h('div', null,
      h('div', { class: 'board-head' }, h('div', null, h('h2', { style: 'font-size:17px', text: 'Kashif\'s pause and cancel requests' }), h('div', { class: 'note', style: 'margin-top:2px', text: 'Last 30 days from his ClickUp DM, each checked against Loop and matched to the customer\'s own email. SLA: done in Loop within 24 hours.' })),
        h('div', { class: 'signer' }, d?.checkedAt ? `Checked ${fmtWhen(d.checkedAt)}` : '', h('button', { class: 'btn ghost sm', text: state.loading.subs ? 'Checking Loop…' : 'Re-check Loop', disabled: state.loading.subs, onclick: () => loadSubs(true) }), ext(d?.channel, 'Open DM in ClickUp'))),
      errBox('subs', 'Could not read Kashif\'s messages'),
      d && !d.loopLinkSet ? loopLinkSetup() : null,
      d?.pending ? h('div', { class: 'banner' }, h('span', { text: `Still checking ${d.pending} customers in Loop (Loop allows 2 lookups every 3 seconds). This fills in by itself.` })) : null,
      h('div', { class: 'queues brands' }, brandBtn('all', 'Both brands'), brandBtn('INN', 'InnaDerm'), brandBtn('SER', 'Serentia')),
      h('div', { class: 'queues' }, q('open', 'Not done'), q('late', 'Past 24 hours'), q('done', 'Done'), q('all', 'All'),
        h('input', { class: 'search', placeholder: 'Search name, #INN, reason', value: state.subSearch, oninput: (e) => { state.subSearch = e.target.value; const pos = e.target.selectionStart; render(); const i = $('.queues .search'); if (i) { i.focus(); i.setSelectionRange(pos, pos) } } })),
      h('div', { class: 'tlist' }, !d ? h('div', { class: 'empty', text: state.loading.subs ? 'Reading Kashif\'s messages and checking Loop…' : 'No data yet.' }) : shown.length ? shown.map(subRow) : h('div', { class: 'empty', text: 'Nothing in this queue.' })),
      reasonReport())
  }
  function subRow(r) {
    const open = state.open.has(r.key)
    const loopTag = r.brand !== 'INN' && r.loop?.error ? h('span', { class: 'tag', text: 'Serentia Loop not connected' })
      : r.loop?.error ? h('span', { class: 'tag warn', title: r.loop.error, text: 'Loop: ?' })
      : !r.loop ? h('span', { class: 'tag warn', text: r.brand === 'SER' ? 'Serentia: search in Loop' : 'Customer not found' })
      : r.loop.checking ? h('span', { class: 'tag', text: 'Checking Loop…' })
      : r.doneVia === 'cancelled instead' ? h('span', { class: 'tag good', title: 'Asked to pause, but the subscription is cancelled, so it no longer bills', text: 'Loop: cancelled (asked: pause)' })
      : r.status ? h('span', { class: 'tag ' + (r.done ? 'good' : r.status === 'ACTIVE' ? 'bad' : 'warn'), text: 'Loop: ' + r.status.toLowerCase() }) : h('span', { class: 'tag warn', text: r.loop.subs.length ? `${r.loop.subs.length} subscriptions` : 'No subscription in Loop' })
    const sum = h('button', { class: 'tsum', 'aria-expanded': String(open), onclick: () => { open ? state.open.delete(r.key) : state.open.add(r.key); render() } },
      h('span', { class: 'sla ' + (r.done ? 'ok' : r.breach ? 'bad' : r.hours > 12 ? 'warn' : ''), text: r.done ? 'Done' : ageTxt(r.hours) }),
      h('span', { class: 'who' }, h('b', { text: r.customer || 'Customer' })),
      h('span', { class: 'subj' }, h('b', { text: `${r.ask === 'cancel' ? 'Cancel' : 'Pause'} · ${r.order}${r.which ? ' (' + r.which + ')' : ''}` }), h('span', { text: r.threads?.[0]?.customerSaid ? `"${r.threads[0].customerSaid.slice(0, 90)}"` : r.kashifReason })),
      h('span', { class: 'tags' }, r.brand === 'SER' ? h('span', { class: 'tag', text: 'Serentia' }) : null, loopTag, r.doneVia === 'your message' ? h('span', { class: 'tag good', title: 'Counted done from your own message to Kashif', text: 'Done (your message)' }) : null, r.threads?.length ? h('span', { class: 'tag', text: 'Email' }) : null, r.logged ? h('span', { class: 'tag good', text: r.logged.reason }) : null, r.done && !r.toldKashif ? h('span', { class: 'tag warn', text: 'Tell Kashif' }) : r.toldKashif ? h('span', { class: 'tag good', text: 'Kashif told' }) : null))
    return h('div', { class: 'trow' + (r.breach ? ' back' : open ? ' open' : '') }, sum, open ? subDetail(r) : null)
  }
  function suggestReason(t) {
    const x = String(t || '').toLowerCase()
    return /e-?mail|duplicate|twice|two subscriptions|wrong account/.test(x) ? 'Wrong email or duplicate'
      : /(wasn'?t|not|never) (intend|aware|know|mean)|didn'?t (know|realis|realiz|mean|intend)|unintention|by mistake|by accident|(n'?t|not) want (a |any )?recurring|no recurring|one[- ]?(off|time)|only want(ed)? (one|1|a single)/.test(x) ? 'Didn\'t know it was a subscription'
      : /reaction|rash|burn|itch|irritat|allerg|break ?out|sting/.test(x) ? 'Side effect or reaction'
      : /expensive|afford|price|money|cost|budget/.test(x) ? 'Too expensive'
      : /no (results?|difference|change)|not working|didn'?t work|doesn'?t work/.test(x) ? 'No results yet'
      : /enough|stock ?pile|too much|still have|plenty/.test(x) ? 'Have enough product'
      : /travel|away|holiday|vacation|moving/.test(x) ? 'Travelling or away'
      : /card|payment|bank|declin|charged/.test(x) ? 'Payment problem' : 'Other'
  }
  // The ClickUp thread under Kashif's request: his and your replies, and a box
  // to reply in that thread. Two clicks to send; drafts survive the auto refresh.
  function kashifThread(r) {
    const th = Array.isArray(r.thread) ? r.thread : []
    const box = h('textarea', { id: 'reply-' + r.key, class: 'box', style: 'min-height:70px', placeholder: 'Reply to Kashif in this request\'s thread…', value: state.drafts[r.key] || '' })
    const msg = h('span', { class: 'msg' })
    const send = h('button', { class: 'btn sm', text: 'Reply in his thread' })
    let armed = false
    const disarm = () => { armed = false; send.textContent = 'Reply in his thread'; send.classList.remove('danger') }
    box.oninput = () => { state.drafts[r.key] = box.value; disarm() }
    const ask = h('button', { class: 'btn ghost sm', text: 'Ask for email and details', onclick: () => { box.value = `Hi Kashif, for ${r.customer || 'this customer'} (${r.order}): please send me the customer's email address and a bit more on why they want to ${r.ask}. Is there an email or chat I can read? Thanks`; state.drafts[r.key] = box.value; disarm(); box.focus() } })
    send.onclick = async () => {
      const text = box.value.trim()
      if (!text) return
      if (!armed) { armed = true; send.textContent = 'Confirm: send to Kashif'; send.classList.add('danger'); return }
      send.disabled = true; msg.textContent = 'Sending…'
      try {
        await api('/api/om/kashif', { method: 'POST', body: { text, replyTo: r.messageId } })
        delete state.drafts[r.key]
        r.thread = [...th, { id: 'local' + Date.now(), at: Date.now(), fromKashif: false, text }]
        render(); loadSubs(true)
      } catch (e) { msg.textContent = 'Not confirmed: ' + e.message + '. Check ClickUp before sending again.'; send.disabled = false; disarm() }
    }
    return h('div', { class: 'kthread' },
      h('div', { class: 'lbl', style: 'margin-top:14px', text: th.length ? `Thread with Kashif (${th.length})` : 'Thread with Kashif' }),
      r.thread?.error ? h('p', { class: 'muted', text: 'Could not load the thread: ' + r.thread.error }) : null,
      th.map((m) => h('div', { class: 'k-msg' + (m.fromKashif ? ' him' : ' me') }, h('span', { class: 'who', text: m.fromKashif ? 'Kashif' : 'You' }), h('span', { class: 'when', text: fmtWhen(m.at) }), h('div', { text: m.text }))),
      !th.length && !r.thread?.error ? h('p', { class: 'muted', style: 'margin:2px 0 8px', text: 'No replies yet. If he answers in the main DM instead, it shows under Chargebacks & CS and in ClickUp.' }) : null,
      doneBar(r),
      box, h('div', { class: 'row-actions' }, ask, send, msg))
  }
  // One click once Loop confirms it: replies in Kashif's thread that the request is done.
  function doneBar(r) {
    const verb = r.ask === 'cancel' || r.doneVia === 'cancelled instead' ? 'cancelled' : 'paused'
    if (r.toldKashif) return h('div', { class: 'donebar ok' }, h('span', { class: 'tag good', text: 'Kashif told' }), ` ${fmtWhen(r.toldKashif)}: ${verb} in Loop.`)
    const unverifiable = r.brand === 'SER' || !r.loop || r.loop.error || !(r.loop.subs || []).length
    if (!r.done && !unverifiable) return h('div', { class: 'donebar' }, h('span', { class: 'muted', text: `Loop still shows ${r.status ? r.status.toLowerCase() : 'no matching subscription'}. Once you've ${verb} it in Loop, re-check, then tell Kashif in one click.` }), h('button', { class: 'btn ghost sm', text: state.loading.subs ? 'Checking…' : 'Re-check Loop', disabled: state.loading.subs, onclick: () => loadSubs(true) }))
    const msg = h('span', { class: 'msg' })
    const btn = h('button', { class: 'btn sm', text: `Done: tell Kashif it's ${verb}` })
    // Where this page cannot see the subscription in Loop (Serentia, or no match), you confirm it yourself: two clicks.
    let armed = !unverifiable
    btn.onclick = async () => {
      if (!armed) { armed = true; btn.textContent = `Confirm: it's ${verb} in Loop, tell Kashif`; btn.classList.add('danger'); return }
      btn.disabled = true; msg.textContent = 'Sending…'
      const text = `Done: ${r.customer || 'the customer'} (${r.order}) is now ${verb} in Loop. Thanks Kashif`
      try { await api('/api/om/kashif', { method: 'POST', body: { text, replyTo: r.messageId, doneKey: r.key } }); r.toldKashif = Date.now(); r.thread = [...(Array.isArray(r.thread) ? r.thread : []), { id: 'local' + Date.now(), at: Date.now(), fromKashif: false, text }]; render(); loadPart('items', '/api/om/items') }
      catch (e) { msg.textContent = 'Not confirmed: ' + e.message + '. Check ClickUp before trying again.'; btn.disabled = false }
    }
    if (unverifiable) return h('div', { class: 'donebar' }, h('span', { class: 'muted', text: `This page can't see this subscription in Loop. Once you've ${verb} it there:` }), btn, msg)
    return h('div', { class: 'donebar ready' }, h('span', { class: 'tag good', text: `Loop: ${verb}` }), btn, msg)
  }
  function subDetail(r) {
    const t0 = r.threads?.[0]
    const left = h('div', null,
      h('div', { class: 'lbl', text: 'The customer, in their own words' }),
      t0 ? h('div', null, h('p', { class: 'said', text: t0.customerSaid || '(no text captured)' }),
        h('div', { class: 'note', text: `${t0.byName ? 'Matched by name, check it is the same person · ' : ''}${t0.subject} · last message ${fmtWhen(t0.lastIn)}${t0.boardReason ? ' · reason on the support board: ' + t0.boardReason : ''}` }),
        h('div', { class: 'row-actions' }, ext(t0.link, 'Open email thread', 'btn sm')),
        r.threads.length > 1 ? h('details', null, h('summary', { text: `${r.threads.length - 1} more thread${r.threads.length > 2 ? 's' : ''}` }), r.threads.slice(1).map((t) => h('div', { style: 'margin-top:8px' }, h('p', { class: 'said', text: t.customerSaid }), h('div', { class: 'row-actions' }, ext(t.link, `Open: ${t.subject}`))))) : null)
        : h('p', { class: 'muted', style: 'margin:4px 0', text: r.email ? 'No email found in the support inbox under this address, order number or name. The customer may have written from another address: search Gmail below, or ask Kashif.' : 'Customer email not found for this order. Ask Kashif below.' }),
      h('div', { class: 'kv-line' }, h('span', { class: 'muted', text: 'Order email: ' }), r.email ? h('b', { class: 'copy', title: 'Click to copy', text: r.email, onclick: (e) => { try { navigator.clipboard.writeText(r.email); e.target.dataset.copied = '1'; setTimeout(() => { delete e.target.dataset.copied }, 1200) } catch {} } }) : h('span', { text: 'not found' }), ' ', ext(r.gmailSearch, 'Search Gmail')),
      h('div', { class: 'lbl', style: 'margin-top:14px', text: 'Kashif wrote' }),
      h('p', { class: 'said k', text: `${r.ask === 'cancel' ? 'Cancel' : 'Pause'} · ${r.customer} · ${r.order}${r.which ? ' (' + r.which + ')' : ''}\nReason: ${r.kashifReason || '(none given)'}\nSent ${fmtWhen(r.at)}` }),
      kashifThread(r))
    const subs = r.loop?.subs || []
    const reason = h('select', null, SUB_REASONS.map((x) => h('option', { text: x }))), note = h('input', { placeholder: 'Detail (optional)', value: r.kashifReason || '' })
    if (r.logged) { reason.value = r.logged.reason; note.value = r.logged.note || '' } else reason.value = suggestReason(`${r.kashifReason} ${t0?.customerSaid || ''}`)
    const msg = h('span', { class: 'msg' })
    const logIt = async () => { msg.textContent = 'Saving…'; try { await save('sublog', { order: r.order, customer: r.customer, action: r.ask, reason: reason.value, note: note.value, requested: ymd(new Date(r.at)), logged: today(), loopStatus: r.status || '' }, r.key, true) } catch (e) { msg.textContent = e.message } }
    const right = h('div', null,
      h('div', { class: 'lbl', text: 'Loop' }),
      r.loop?.error || !r.loop || (!subs.length && !r.loop.checking) ? h('div', { class: 'list' }, h('div', { class: 'it' }, h('div', null, h('b', { text: r.loop?.error ? (r.brand === 'SER' ? 'Serentia is not connected to this page yet' : 'Could not check Loop') : !r.loop ? 'Customer not found automatically' : 'No subscription found for this customer' }), h('div', { class: 'm', text: `Open ${r.brand === 'SER' ? 'Serentia' : 'InnaDerm'} Loop and search for ${r.customer || r.order}.` })), ext(LOOP_HOME[r.brand], `Open ${r.brand === 'SER' ? 'Serentia' : 'InnaDerm'} Loop`, 'btn sm')))
        : !subs.length ? h('p', { class: 'muted', text: 'Checking…' })
        : h('div', { class: 'list' }, subs.map((s) => h('div', { class: 'it' }, h('div', null, h('b', { text: s.status.toLowerCase() }), s.id === r.loop.matchId ? h('span', { class: 'tag good', text: 'this order' }) : null, h('div', { class: 'm', text: `Loop #${s.id}${s.next && s.status === 'ACTIVE' ? ' · next billing ' + new Date(s.next * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}` })),
          s.link ? ext(s.link, 'Open in Loop', 'btn sm') : h('span', { class: 'muted', style: 'font-size:12px', text: 'No Loop link' })))),
      h('div', { class: 'lbl', style: 'margin-top:14px', text: 'Log the reason (for the weekly and monthly report)' }),
      h('div', { class: 'reasonbox', style: 'display:grid;gap:6px' }, reason, note, h('div', { class: 'actions' }, h('button', { class: 'btn sm', text: r.logged ? 'Update' : 'Log reason', onclick: logIt }), msg)))
    return h('div', { class: 'tdetail' }, left, right)
  }
  function loopLinkSetup() {
    const input = h('input', { id: 'loopurl', placeholder: 'https://…', style: 'flex:1;min-width:220px;border:1px solid var(--line);border-radius:8px;padding:6px 10px;background:var(--surface)' })
    const msg = h('span', { class: 'note', style: 'margin:0' })
    const go = async () => {
      const v = input.value.trim()
      const ids = (state.subs?.rows || []).flatMap((r) => r.loop?.subs?.map((s) => s.id) || []).filter(Boolean)
      const hit = ids.find((id) => v.includes(id))
      const nums = v.match(/\d{5,}/g) || []
      const id = hit || nums[nums.length - 1]
      if (!/^https:\/\//.test(v) || !id) { msg.textContent = 'Paste the full address of one subscription page in Loop.'; return }
      try { state.settings = await api('/api/om/settings', { method: 'POST', body: { loopUrl: v.replace(id, '{id}') } }); msg.textContent = 'Saved.'; loadSubs(false) } catch (e) { msg.textContent = e.message }
    }
    return h('div', { class: 'banner', style: 'flex-wrap:wrap' }, h('span', null, h('b', { text: 'One-time setup for "Open in Loop": ' }), 'open any subscription in Loop, copy the address bar and paste it here.'), input, h('button', { class: 'btn sm', text: 'Save', onclick: go }), msg)
  }
  function reasonReport() {
    const L = (state.items?.sublog || []).filter((l) => l.reason && inPeriod(l.logged, state.repP))
    const by = {}
    for (const l of L) { const k = `${l.action === 'cancel' ? 'Cancel' : 'Pause'}: ${l.reason}`; by[k] = (by[k] || 0) + 1 }
    const e = Object.entries(by).sort((a, b) => b[1] - a[1])
    const mx = Math.max(1, ...e.map((x) => x[1]))
    const csv = () => download('subscription-reasons.csv', [['Requested', 'Logged', 'Order', 'Customer', 'Action', 'Reason', 'Detail', 'Loop status'], ...(state.items?.sublog || []).filter((l) => l.reason).map((l) => [l.requested, l.logged, l.order, l.customer, l.action, l.reason, l.note, l.loopStatus])])
    return section('Why they pause or cancel', `${L.length} logged ${state.repP === 'week' ? 'this week' : 'this month'}`, h('span', { class: 'seg' }, [['week', 'This week'], ['month', 'This month']].map(([p, l]) => h('button', { 'aria-pressed': String(state.repP === p), text: l, onclick: () => { state.repP = p; render() } }))),
      h('div', { class: 'card' }, e.length ? h('div', { class: 'hbars' }, e.map(([k, v]) => h('div', { class: 'hbar' }, h('span', { class: 'n', title: k, text: k }), h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${(v / mx) * 100}%;background:var(--s2)` })), h('span', { class: 'v', text: String(v) })))) : h('div', { class: 'empty', text: 'Log a reason on each request and the totals appear here.' }),
        h('div', { class: 'row-actions' }, h('button', { class: 'btn ghost sm', text: 'Download all (CSV)', onclick: csv }))))
  }

  // ---------- Fulfilment ----------
  function ordLink(name) { return h('a', { class: 'ord', text: name, onclick: () => openOrder(name) }) }
  async function openOrder(name) {
    state.order = { name, loading: true }; render()
    try { state.order = await api('/api/om/order?name=' + encodeURIComponent(name)) } catch (e) { state.order = { name, error: e.message } }
    render()
  }
  function orderPop() {
    const o = state.order
    const close = () => { state.order = null; render() }
    const body = o.loading ? h('p', { class: 'muted', text: 'Loading from Shopify…' }) : o.error ? h('p', { class: 'muted', text: o.error })
      : o.notFound ? h('div', null, h('p', { class: 'muted', text: 'Shopify did not return this order to the page. Its app can only see orders from the last 60 days, so older orders open in Shopify instead.' }), h('div', { class: 'row-actions' }, ext(o.link, 'Find it in Shopify')))
      : h('div', null,
        h('dl', { class: 'kv' },
          h('dt', { text: 'Placed' }), h('dd', { text: fmtWhen(o.createdAt) }), h('dt', { text: 'Customer' }), h('dd', { text: `${o.customer || '–'}${o.email ? ' · ' + o.email : ''}` }),
          h('dt', { text: 'Ship to' }), h('dd', { text: o.shipTo || '–' }), h('dt', { text: 'Payment' }), h('dd', { text: `${String(o.financial || '').toLowerCase().replace(/_/g, ' ')} · ${money(o.total)}${o.refunded ? ' · refunded ' + money(o.refunded) : ''}` }),
          h('dt', { text: 'Fulfilment' }), h('dd', { text: String(o.fulfilment || '').toLowerCase().replace(/_/g, ' ') }),
          h('dt', { text: 'Items' }), h('dd', null, o.items.map((i) => h('div', { text: `${i.qty} × ${i.title}${i.variant ? ' (' + i.variant + ')' : ''}` }))),
          h('dt', { text: 'Tracking' }), h('dd', null, o.fulfillments.length ? o.fulfillments.map((f) => h('div', null, `${f.status || ''} · ${fmtWhen(f.at)} `, f.tracking.map((t) => (t.url ? h('a', { href: t.url, target: '_blank', rel: 'noopener', text: `${t.company || ''} ${t.number || ''}` }) : `${t.company || ''} ${t.number || ''}`)))) : 'None yet'),
          o.tags?.length ? [h('dt', { text: 'Tags' }), h('dd', { text: o.tags.join(', ') })] : null,
          o.note ? [h('dt', { text: 'Note' }), h('dd', { text: o.note })] : null),
        h('div', { class: 'row-actions' }, ext(o.link, 'Open in Shopify'), h('button', { class: 'btn sm', text: 'Write to Zendrop', onclick: () => { zendrop.order = o.name; zendrop.paid = (o.createdAt || '').slice(0, 10); state.order = null; setView('fulfil'); setTimeout(() => { const z = $('#zout'); z && z.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, 50) } })))
    return h('div', { class: 'order-pop' }, h('div', { class: 'scrim', onclick: close }), h('div', { class: 'panel' }, h('div', { class: 'card-head' }, h('h2', { style: 'font-size:18px', text: o.name || 'Order' }), h('div', { class: 'tools' }, h('button', { class: 'icon-btn', 'aria-label': 'Close', text: '×', onclick: close }))), body))
  }
  const zendrop = { order: '', paid: '', issue: 'Not fulfilled', cb: false }
  function zText() {
    const ask = { 'Not fulfilled': 'Please fulfil it today and send the tracking number.', 'No tracking uploaded': 'Please upload the tracking number today.', 'Tracking not moving': 'Please open a trace with the carrier and tell us where the parcel is.', 'Wrong item sent': 'Please send the correct item and confirm the new tracking.', Damaged: 'Please send a replacement and confirm the new tracking.' }[zendrop.issue]
    const paid = zendrop.paid ? parseYmd(zendrop.paid).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : '[date]'
    return `Hi team,\n\nOrder ${zendrop.order || '[order]'} was paid on ${paid}. Problem: ${zendrop.issue.toLowerCase()}.\n${ask}${zendrop.cb ? '\n\nThe customer has opened a chargeback, so this is urgent: we need proof of fulfilment and tracking as soon as possible.' : ''}\n\nPlease confirm once done. Thank you.\n\nKhethiwe, Operations`
  }
  function fulfilView() {
    const f = state.desk?.fulfilment
    if (!f) return h('div', null, errBox('desk', 'Could not load orders'), h('div', { class: 'empty', text: 'Loading orders…' }))
    if (f.error) return h('div', { class: 'banner', text: 'Orders: ' + f.error })
    const newest = f.lastOrderUpdate ? new Date(f.lastOrderUpdate).getTime() : 0
    const stale = !state.syncing && (state.syncError || Date.now() - newest > 6 * 36e5)
    const syncNote = state.syncing ? h('div', { class: 'banner' }, h('span', { text: 'Updating orders from Shopify… the lists below refresh when it finishes.' }))
      : state.syncError ? h('div', { class: 'banner' }, h('span', null, h('b', { text: 'Shopify update failed: ' }), state.syncError, '. The lists below are from ', fmtWhen(f.lastOrderUpdate), ' and may be out of date.'), h('button', { class: 'btn ghost sm', text: 'Try again', onclick: () => { lastSync = 0; syncShopify() } }))
      : stale ? h('div', { class: 'banner' }, h('span', { text: `Newest order change from Shopify is ${fmtWhen(f.lastOrderUpdate)}. If that's not recent, these lists are out of date.` }), h('button', { class: 'btn ghost sm', text: 'Update now', onclick: () => { lastSync = 0; syncShopify() } })) : null
    const tbl = (rows, cols) => h('div', { class: 'scrollx' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, cols.map(([l, , n]) => h('th', { class: n ? 'num' : null, text: l })))), h('tbody', null, rows.map((r) => h('tr', null, cols.map(([, fn, n]) => h('td', { class: n ? 'num' : null }, fn(r))))))))
    const zBtn = (r, issue) => h('button', { class: 'tbtn', text: 'Zendrop', onclick: () => { zendrop.order = r.name; zendrop.paid = String(r.at).slice(0, 10); zendrop.issue = issue; render(); const z = $('#zout'); z && z.scrollIntoView({ behavior: 'smooth', block: 'center' }) } })
    const out = h('textarea', { id: 'zout', class: 'box', style: 'min-height:170px', value: zText() })
    const field = (l, el) => h('div', { class: 'field' }, h('label', { text: l }), el)
    const zo = h('input', { value: zendrop.order, oninput: (e) => { zendrop.order = e.target.value; out.value = zText() } })
    const zp = h('input', { type: 'date', value: zendrop.paid, oninput: (e) => { zendrop.paid = e.target.value; out.value = zText() } })
    const zi = h('select', { onchange: (e) => { zendrop.issue = e.target.value; out.value = zText() } }, ['Not fulfilled', 'No tracking uploaded', 'Tracking not moving', 'Wrong item sent', 'Damaged'].map((x) => h('option', { text: x, selected: x === zendrop.issue })))
    const zc = h('select', { onchange: (e) => { zendrop.cb = e.target.value === 'Yes'; out.value = zText() } }, ['No', 'Yes'].map((x) => h('option', { text: x, selected: (x === 'Yes') === zendrop.cb })))
    const copyMsg = h('span', { class: 'note', style: 'margin:0', text: 'For Sharmaine, Rachel or Roman at Zendrop.' })
    return h('div', null, syncNote,
      h('div', { class: 'kpis section' }, tile('New orders, last 24h', String(f.recent.filter((r) => r.ageH <= 24).length), `${f.recent.length} in 48 hours`), tile('Paid 24h+, no tracking', String(f.noTracking.length), 'send these to Zendrop', f.noTracking.length > 0), tile('In transit 15+ days', String(f.stuck.length), 'ask for a carrier trace', f.stuck.length > 0), tile('Latest order change', fmtWhen(f.lastOrderUpdate), state.syncing ? 'updating from Shopify…' : state.syncedAt ? `checked Shopify ${fmtWhen(state.syncedAt)}` : 'checks Shopify every 10 min while open', !!stale), tile('Serentia', '–', 'needs the Serentia Shopify app')),
      section('Paid more than 24 hours ago, no tracking', 'The 24-hour rule, last 60 days (Shopify only shows this app 60 days of orders). Oldest first. Click an order for the full detail.', null,
        h('div', { class: 'card' }, f.noTracking.length ? tbl(f.noTracking, [['Order', (r) => ordLink(r.name)], ['Placed', (r) => fmtWhen(r.at)], ['Waiting', (r) => h('span', { class: 'sla ' + (r.ageH > 72 ? 'bad' : 'warn'), text: ageTxt(r.ageH) })], ['Status', (r) => (r.fulfilledAt ? 'Fulfilled, no tracking' : String(r.status || '').toLowerCase().replace(/_/g, ' '))], ['Units', (r) => String(r.units), 1], ['', (r) => zBtn(r, r.fulfilledAt ? 'No tracking uploaded' : 'Not fulfilled')]]) : h('div', { class: 'empty', text: 'Every paid order from more than 24 hours ago has tracking.' }))),
      section('Stuck in transit', 'Shipped 15 to 60 days ago and not delivered.', null,
        h('div', { class: 'card' }, f.stuck.length ? tbl(f.stuck.slice(0, 40), [['Order', (r) => ordLink(r.name)], ['Shipped', (r) => `${r.daysInTransit} days ago`], ['Carrier', (r) => `${r.carrier || '–'} ${r.tracking || ''}`], ['Country', (r) => r.country || '–'], ['Last status', (r) => String(r.shipping || '').toLowerCase().replace(/_/g, ' ')], ['', (r) => zBtn(r, 'Tracking not moving')]]) : h('div', { class: 'empty', text: 'Nothing stuck.' }))),
      section('New orders', 'Last 48 hours. Click any order to see everything without opening Shopify.', null,
        h('div', { class: 'card' }, f.recent.length ? tbl(f.recent.slice(0, 60), [['Order', (r) => ordLink(r.name)], ['Placed', (r) => fmtWhen(r.at)], ['Type', (r) => (r.renewal ? 'Renewal' : r.subscription ? 'New subscription' : 'One-off')], ['Payment', (r) => String(r.financial || '').toLowerCase().replace(/_/g, ' ')], ['Fulfilment', (r) => (r.tracking ? 'Tracking added' : String(r.status || '').toLowerCase().replace(/_/g, ' '))], ['Total', (r) => money(r.total), 1]]) : h('div', { class: 'empty', text: 'No orders in the last 48 hours.' }))),
      section('Message for Zendrop', 'Pick an order above, or fill it in.', null,
        h('div', { class: 'card' }, h('div', { class: 'form-grid' }, field('Order', zo), field('Paid on', zp), field('Problem', zi), field('Chargeback open', zc)), h('div', { style: 'margin-top:10px' }, out),
          h('div', { class: 'row-actions' }, h('button', { class: 'btn sm', text: 'Copy message', onclick: async () => { try { await navigator.clipboard.writeText(out.value); copyMsg.textContent = 'Copied.' } catch { out.select(); copyMsg.textContent = 'Press Ctrl+C to copy.' } } }), copyMsg))))
  }

  // ---------- Chargebacks & CS ----------
  function riskView() {
    const rates = state.desk?.rates
    const risk = state.desk?.risk
    const cur = rates?.current
    const dr = cur?.disputeRate
    const kmsgs = (state.subs?.messages || []).filter((m) => RISK.test(m.text))
    const cases = (state.items?.case || []).slice().sort((a, b) => (a.status !== 'open') - (b.status !== 'open') || String(a.due || '9').localeCompare(b.due || '9'))
    const order = h('input', { placeholder: '#INN…', required: true }), amt = h('input', { type: 'number', step: '0.01' }), reason = h('select', null, ['Not received', 'Not as described', 'Fraudulent / unrecognised', 'Subscription cancelled', 'Credit not processed', 'Other'].map((x) => h('option', { text: x }))), due = h('input', { type: 'date' }), root = h('input', { placeholder: 'Why it happened' }), fix = h('input', { placeholder: 'So it never repeats' })
    const addCase = async (e) => { e.preventDefault(); await save('case', { order: order.value, amount: amt.value, reason: reason.value, due: due.value, root: root.value, fix: fix.value, status: 'open', opened: today() }) }
    const field = (l, el) => h('div', { class: 'field' }, h('label', { text: l }), el)
    const text = h('textarea', { class: 'box', placeholder: 'Write to Kashif in ClickUp…' })
    const sendMsg = h('span', { class: 'note', style: 'margin:0' })
    let armed = false
    const sendBtn = h('button', { class: 'btn sm', text: 'Send to Kashif' })
    sendBtn.onclick = async () => {
      if (!text.value.trim()) return
      if (!armed) { armed = true; sendBtn.textContent = 'Confirm: send now'; sendBtn.classList.add('danger'); return }
      sendBtn.disabled = true; sendMsg.textContent = 'Sending…'
      try { await api('/api/om/kashif', { method: 'POST', body: { text: text.value } }); text.value = ''; sendMsg.textContent = 'Sent in ClickUp.' } catch (e) { sendMsg.textContent = 'Not confirmed: ' + e.message + '. Check the DM before sending again.' }
      armed = false; sendBtn.disabled = false; sendBtn.textContent = 'Send to Kashif'; sendBtn.classList.remove('danger')
    }
    text.oninput = () => { armed = false; sendBtn.textContent = 'Send to Kashif'; sendBtn.classList.remove('danger') }
    return h('div', null,
      h('div', { class: 'decision hero' },
        h('div', null, h('div', { class: 'q', text: 'InnaDerm dispute rate, this month' }), h('div', { class: 'now', text: dr == null ? '–' : pct(dr) }), h('div', { class: 'nowsub', text: dr == null ? (rates?.error || 'Waiting for the KPI history to sync on Innaderm Ops.') : `${cur.disputes} disputes on ${cur.orders} paid orders. Shopify holds payouts at 1%: every chargeback gets a case below.` })),
        h('div', { class: 'mini' }, h('div', { class: 'l', text: 'Last month' }), h('div', { class: 'v', text: pct(rates?.previous?.disputeRate) }), h('div', { class: 's', text: rates?.previous ? `${rates.previous.disputes} disputes` : '' })),
        h('div', { class: 'mini' }, h('div', { class: 'l', text: 'Risky emails waiting' }), h('div', { class: 'v', style: Array.isArray(risk) && risk.some((x) => x.waiting) ? 'color:#ff8f7d' : null, text: Array.isArray(risk) ? String(risk.filter((x) => x.waiting).length) : '–' }), h('div', { class: 's', text: 'dispute, legal or reaction' })),
        h('div', { class: 'mini' }, h('div', { class: 'l', text: 'Open cases' }), h('div', { class: 'v', text: String(cases.filter((c) => c.status === 'open').length) }), h('div', { class: 's', text: `${cases.filter((c) => !c.root).length} without a root cause` }))),
      h('div', { class: 'grid section' },
        h('div', { class: 'card c6' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Risky support emails' }), h('div', { class: 'hint', text: 'Last 30 days. Waiting on us first. Escalate the same day.' }))),
          !Array.isArray(risk) ? h('div', { class: 'empty', text: risk?.error || 'Loading…' }) : risk.length ? h('div', { class: 'list' }, risk.map((x) => h('div', { class: 'it' }, h('div', null, h('a', { href: x.link, target: '_blank', rel: 'noopener', text: x.customer || x.subject }), x.flags.map((fl) => h('span', { class: 'tag bad', text: fl })), x.waiting ? h('span', { class: 'tag warn', text: 'waiting on us' }) : null, h('div', { class: 'm', text: x.said })), h('span', { class: 'age' + (x.waiting && x.ageH > 24 ? ' bad' : ''), text: ageTxt(x.ageH) })))) : h('div', { class: 'empty', text: 'No risky emails in 30 days.' })),
        h('div', { class: 'card c6' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Risk words in Kashif\'s messages' }), h('div', { class: 'hint', text: 'Last 14 days of the DM.' }))),
          kmsgs.length ? kmsgs.map((m) => h('div', { class: 'k-msg' }, h('span', { class: 'who', text: m.fromKashif ? 'Kashif' : 'You' }), h('span', { class: 'when', text: fmtWhen(m.at) }), h('div', { text: m.text }))) : h('div', { class: 'empty', text: state.subs ? 'None.' : 'Loading…' }),
          h('div', { class: 'lbl', style: 'margin-top:14px;font-size:11.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em', text: 'Message Kashif' }), text, h('div', { class: 'row-actions' }, sendBtn, sendMsg))),
      section('Chargeback cases', 'One per chargeback: why it happened and the fix, so the same thing never costs twice.', null,
        h('div', { class: 'card' }, cases.length ? cases.map((c) => h('div', { class: 'task tagged' + (c.status === 'open' && c.due && dayDiff(c.due) <= 1 ? ' late' : '') },
          h('span', { class: 'tag ' + (c.status === 'won' ? 'good' : c.status === 'lost' ? 'bad' : ''), text: c.status }),
          h('div', null, h('div', { class: 't', text: `${c.order} · ${c.reason}${c.amount ? ' · ' + money(c.amount) : ''}` }), h('div', { class: 'm' }, c.root ? `Cause: ${c.root}` : h('b', { style: 'color:var(--bad)', text: 'No root cause yet' }), c.fix ? ` · Fix: ${c.fix}` : '')),
          h('div', { class: 'due' }, c.due ? h('div', { text: 'Evidence ' + fmtDue(c.due) }) : null, h('select', { class: 'tbtn', onchange: (e) => save('case', { status: e.target.value }, c.id, true) }, ['open', 'evidence sent', 'won', 'lost'].map((s) => h('option', { text: s, selected: s === c.status })))))) : h('div', { class: 'empty', text: 'No cases yet. Open one for every chargeback, even small ones.' })),
        h('form', { class: 'card form-grid', style: 'margin-top:12px', onsubmit: addCase }, field('Order', order), field('Amount ($)', amt), field('Dispute reason', reason), field('Evidence due', due), field('Root cause', root), field('Fix', fix), h('button', { class: 'btn', text: 'Open case' }))))
  }

  // ---------- Refunds ----------
  function download(name, rows) {
    const csv = rows.map((r) => r.map((v) => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',')).join('\n')
    const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: name })
    document.body.append(a); a.click(); a.remove()
  }
  function moneyView() {
    const all = (state.items?.refund || []).slice().sort((a, b) => String(b.date).localeCompare(a.date))
    const R = all.filter((r) => inPeriod(r.date, state.refP))
    const total = R.reduce((s, r) => s + (Number(r.amount) || 0), 0)
    const by = {}; R.forEach((r) => { by[r.reason] = (by[r.reason] || 0) + 1 })
    const e = Object.entries(by).sort((a, b) => b[1] - a[1]); const mx = Math.max(1, ...e.map((x) => x[1]))
    const rates = state.desk?.rates?.current
    const f = {}
    const inp = (k, props) => (f[k] = h(props.tag || 'input', props, ...(props.opts || []).map((o) => h('option', { text: o }))))
    const field = (l, k, props) => h('div', { class: 'field' }, h('label', { text: l }), inp(k, props))
    const add = async (ev) => { ev.preventDefault(); await save('refund', { date: f.date.value, brand: f.brand.value, order: f.order.value, type: f.type.value, amount: f.amount.value, reason: f.reason.value, rule: f.rule.value, by: f.by.value, note: f.note.value }) }
    return h('div', null,
      h('div', { class: 'kpis section' }, tile(state.refP === 'week' ? 'Refunded this week' : state.refP === 'month' ? 'Refunded this month' : 'Refunded, all logged', money(total), `${R.length} refunds and replacements`), tile('Shopify refund rate', pct(rates?.refundRate), 'InnaDerm this month, target under 2%', rates?.refundRate > 2), tile('Replacements', rates ? String(rates.replacements) : '–', 'InnaDerm this month'), tile('Logged by you', String(all.filter((r) => r.by === 'Khethiwe').length), 'all time'), tile('Top reason', e[0]?.[0] || '–', e[0] ? `${e[0][1]} this period` : '')),
      section('Log a refund or replacement', 'Every one, with the reason and the matrix rule (R1 to R17).', null,
        h('form', { class: 'card form-grid', onsubmit: add }, field('Date', 'date', { type: 'date', value: today(), required: true }), field('Brand', 'brand', { tag: 'select', opts: ['InnaDerm', 'Serentia'] }), field('Order', 'order', { required: true, placeholder: '#INN…' }), field('Type', 'type', { tag: 'select', opts: ['Full refund', 'Partial refund', 'Replacement'] }), field('Amount ($)', 'amount', { type: 'number', step: '0.01', required: true }), field('Reason', 'reason', { tag: 'select', opts: REF_REASONS }), field('Matrix rule', 'rule', { placeholder: 'R4' }), field('Approved by', 'by', { tag: 'select', opts: ['Khethiwe', 'Calvin'] }), field('Details', 'note', {}), h('button', { class: 'btn', text: 'Log it' }))),
      section('The log', null, h('span', { class: 'seg' }, [['week', 'This week'], ['month', 'This month'], ['all', 'All']].map(([p, l]) => h('button', { 'aria-pressed': String(state.refP === p), text: l, onclick: () => { state.refP = p; render() } }))),
        h('div', { class: 'grid' },
          h('div', { class: 'card c4' }, h('h3', { text: 'By reason' }), e.length ? h('div', { class: 'hbars', style: 'margin-top:10px' }, e.map(([k, v]) => h('div', { class: 'hbar' }, h('span', { class: 'n', title: k, text: k }), h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${(v / mx) * 100}%` })), h('span', { class: 'v', text: String(v) })))) : h('div', { class: 'empty', text: 'Nothing logged in this period.' })),
          h('div', { class: 'card c8 scrollx' }, R.length ? h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Date', 'Order', 'Type', 'Reason', 'Rule', 'By', 'Amount'].map((x, i) => h('th', { class: i === 6 ? 'num' : null, text: x })))), h('tbody', null, R.map((r) => h('tr', null, h('td', { text: r.date }), h('td', null, ordLink(r.order)), h('td', { text: r.type }), h('td', null, r.reason, r.note ? h('div', { class: 'muted', style: 'font-size:11.5px', text: r.note }) : null), h('td', { text: r.rule }), h('td', { text: r.by }), h('td', { class: 'num', text: money(r.amount) }))))) : h('div', { class: 'empty', text: 'No refunds logged in this period.' }),
            h('div', { class: 'row-actions' }, h('button', { class: 'btn ghost sm', text: 'Download all (CSV)', onclick: () => download('refund-log.csv', [['Date', 'Brand', 'Order', 'Type', 'Amount', 'Reason', 'Rule', 'Approved by', 'Details'], ...all.map((r) => [r.date, r.brand, r.order, r.type, r.amount, r.reason, r.rule, r.by, r.note])]) }))))))
  }

  // ---------- Offers ----------
  function offersView() {
    const os = (state.items?.offer || []).slice().sort((a, b) => String(a.start).localeCompare(b.start))
    const name = h('input', { required: true, placeholder: 'e.g. New Year offer' }), brand = h('select', null, ['InnaDerm', 'Serentia'].map((x) => h('option', { text: x }))), start = h('input', { type: 'date', required: true }), end = h('input', { type: 'date', required: true })
    const add = async (e) => { e.preventDefault(); await save('offer', { name: name.value, brand: brand.value, start: start.value, end: end.value, checklist: {} }) }
    const field = (l, el) => h('div', { class: 'field' }, h('label', { text: l }), el)
    return h('div', null,
      section('Offers', 'Ready 7 days before the start. Red: starts within 7 days and something is not done.', null,
        os.length ? h('div', { class: 'grid' }, os.map((o) => {
          const ck = o.checklist || {}, n = CHECK.filter(([k]) => ck[k]).length, p = Math.round((n / CHECK.length) * 100)
          const ds = o.start ? dayDiff(o.start) : null, de = o.end ? dayDiff(o.end) : null
          const risk = ds != null && ds >= 0 && ds <= 7 && p < 100
          return h('div', { class: 'card c4 offer' + (risk ? ' risk' : '') }, h('div', { class: 'card-head', style: 'margin:0' }, h('div', null, h('h3', { style: 'color:var(--ink);font-size:15px', text: o.name }), h('div', { class: 'hint', text: `${o.brand} · ${fmtDue(o.start)} to ${fmtDue(o.end)}` })), h('span', { class: 'tag ' + (de != null && de < 0 ? '' : ds != null && ds <= 0 ? 'good' : risk ? 'bad' : 'warn'), text: de != null && de < 0 ? 'Ended' : ds != null && ds <= 0 ? 'Live' : `Starts in ${ds}d` })),
            h('div', { class: 'bar' }, h('i', { style: `width:${p}%` })), h('div', { class: 'note', style: 'margin:0', text: `${p}% ready` }),
            CHECK.map(([k, l]) => h('label', null, h('input', { type: 'checkbox', checked: !!ck[k], onchange: (e) => save('offer', { checklist: { ...ck, [k]: e.target.checked } }, o.id, true) }), l)))
        })) : h('div', { class: 'card empty', text: 'No offers yet. Add the next one with its start and end dates.' })),
      section('Add an offer', 'Start and end dates go on the calendar as reminders too: ask in the Claude session.', null, h('form', { class: 'card form-grid', onsubmit: add }, field('Offer', name), field('Brand', brand), field('Starts', start), field('Ends (switch off)', end), h('button', { class: 'btn', text: 'Add offer' }))))
  }

  // ---------- Numbers ----------
  function numbersView() {
    const r = state.desk?.rates, cur = r?.current
    const live = { dispute: cur ? pct(cur.disputeRate) : null, refpct: cur ? pct(cur.refundRate) : null, aov: cur?.aov ? money(cur.aov) : null }
    const by = Object.fromEntries((state.items?.number || []).map((n) => [n.id, n]))
    const un = tasks().filter((t) => t.area === 'Unowned SOP')
    return h('div', null,
      section('Calvin\'s numbers', 'Live where the system has it; type the rest in every Friday before the call.', null,
        h('div', { class: 'card scrollx' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Number', 'Target', 'Live (this month)', 'Your figure', 'As of'].map((x) => h('th', { text: x })))),
          h('tbody', null, NUMS.map(([k, l, t]) => { const n = by['num_' + k] || {}; return h('tr', null, h('td', null, h('b', { text: l })), h('td', { class: 'mono', text: t }), h('td', { text: live[k] || '–' }), h('td', null, h('input', { value: n.value || '', placeholder: '–', style: 'width:110px;border:1px solid var(--line);border-radius:8px;padding:4px 8px;background:var(--surface)', onchange: (e) => save('number', { value: e.target.value, asOf: today() }, 'num_' + k) })), h('td', null, n.asOf ? h('span', { class: 'tag' + (dayDiff(n.asOf) < -7 ? ' warn' : ''), text: fmtDue(n.asOf) }) : h('span', { class: 'muted', text: 'not set' }))) })))),
        r?.error ? h('div', { class: 'note', text: r.error }) : null),
      section('Written as yours, but nobody is doing them', 'Each one now has a date. Tick them off in Deadlines.', null,
        h('div', { class: 'card' }, UNOWNED.map((u) => { const t = un.find((x) => x.title === u); return h('div', { class: 'task tagged' + (t && t.status !== 'done' && t.due && dayDiff(t.due) < 0 ? ' late' : '') }, h('span', { class: 'tag ' + (t?.status === 'done' ? 'good' : t ? '' : 'warn'), text: t?.status === 'done' ? 'Covered' : t ? 'Dated' : 'No date' }), h('div', { class: 't', text: u }), h('div', { class: 'due', text: t ? fmtDue(t.due) : '' })) }))))
  }

  boot()
})()
