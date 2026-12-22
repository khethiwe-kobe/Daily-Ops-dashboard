/* Operations Command Center: the Operations Manager's own page. Plain JS, no build step.
   Same login, look and tokens as /innaderm. Everything data-driven goes in
   with textContent / createElement, never as markup. */
;(() => {
  'use strict'

  const LS_TOKEN = 'innaderm.token'
  const LS_THEME = 'innaderm.theme'
  const LS_VIEW = 'om.view'
  const TABS = [['today', 'Today'], ['esc', 'Escalations'], ['subs', 'Subscriptions'], ['fulfil', 'Fulfilment'], ['risk', 'Chargebacks & CS'], ['money', 'Refunds'], ['offers', 'Offers'], ['deadlines', 'Deadlines'], ['learning', 'Learning'], ['numbers', 'Numbers']]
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
  const BN = { INN: 'InnaDerm', SER: 'Serentia' }
  const RULES = ['R1 Not shipped, cancel', 'R2 In transit, slow', 'R3 Lost', 'R4 Delivered, not found', 'R5 Wrong or damaged', 'R6 Changed mind', 'R7 Reaction', 'R8 90-day guarantee', 'R9 Cancel subscription', 'R10 Renewal after cancel', 'R11 Forgot to cancel', 'R12 Chargeback threatened', 'R13 Dispute filed', 'R14 Double or wrong charge', 'R15 Fraud', 'R16 Address problem', 'R17 EU 14 days', 'Outside matrix (Calvin)']
  const NUMS_BY = {
    INN: [['dispute', 'Dispute rate', 'under 1%'], ['frt', 'First response time', 'under 24h'], ['refpct', 'Refunds + replacements', 'under 2% of revenue'], ['renew', 'First-renewal rate', '45%'], ['cvrI', 'Conversion', '3.5 to 4%'], ['aov', 'Average order value', 'weekly'], ['soft', 'Software spend (both brands)', 'about $3,200 a month'], ['inv', 'Inventory cover', 'weekly'], ['tp', 'Trustpilot score', 'weekly']],
    SER: [['dispute', 'Dispute rate', 'under 1%'], ['frt', 'First response time', 'under 24h'], ['refpct', 'Refunds + replacements', 'under 2% of revenue'], ['cvrS', 'Conversion', '2 to 2.5%'], ['aov', 'Average order value', 'weekly'], ['soft', 'Software spend (both brands)', 'about $3,200 a month'], ['inv', 'Inventory cover', 'weekly'], ['tp', 'Trustpilot score', 'weekly']],
  }
  const NUMS = [['dispute', 'InnaDerm dispute rate', 'under 1%'], ['frt', 'First response time', 'under 24h'], ['refpct', 'Refunds + replacements', 'under 2% of revenue'], ['renew', 'InnaDerm first-renewal rate', '45%'], ['cvrS', 'Serentia conversion', '2 to 2.5%'], ['cvrI', 'InnaDerm conversion', '3.5 to 4%'], ['aov', 'Average order value', 'weekly'], ['soft', 'Software spend', 'about $3,200 a month'], ['inv', 'Inventory cover', 'weekly'], ['tp', 'Trustpilot score', 'weekly']]
  const UNOWNED = ['Refund log and 2% tracking', 'Daily dispute review, evidence within 24h', 'SLA tracking (first reply)', 'Stuck-order sweeps', 'Fulfilment Health Check sheet', 'COGs and invoice reconciliation', 'Recurring Issues Log', 'Trustpilot replies', 'Facebook comments', 'Coaching Kashif with the scorecard', 'End-of-day and weekly summaries to Calvin', 'InnaDerm Zendrop sheet and SOPs']
  // Loop admin for each store; a subscription itself opens at .../subscriptions/<Shopify subscription id>.
  const LOOP_HOME = { INN: 'https://f4f3a5-ad.app.loopwork.co/subscriptions', SER: 'https://867eb8-4.app.loopwork.co/subscriptions' }
  const RISK = /chargeback|dispute|paypal (claim|case)|my bank|fraud|scam|lawyer|attorney|legal|\bbbb\b|reaction|rash|burn|allerg|never (arrived|received)|not received|stolen/i

  const state = {
    token: safeGet(LS_TOKEN), me: null, denied: null,
    view: TABS.some(([v]) => v === location.hash.slice(1)) ? location.hash.slice(1) : (TABS.some(([v]) => v === safeGet(LS_VIEW)) ? safeGet(LS_VIEW) : 'today'),
    items: null, desk: null, subs: null, settings: {}, errors: {}, loading: {},
    subQ: 'open', subSearch: '', brand: safeGet('om.brand') === 'SER' ? 'SER' : 'INN', shop: { INN: {}, SER: {} }, access: null, rateP: 'month', drafts: {}, open: new Set(), area: 'All', refP: 'month', repP: 'week', order: null, lq: 'open', ledit: null,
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
  const dayOf = (iso) => ymd(new Date(iso))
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
    document.documentElement.dataset.brand = state.brand
    if (state.token || document.cookie.includes('inn_session')) { try { state.me = await api('/api/innaderm/auth/me') } catch { state.me = null } }
    render()
    if (state.me) loadAll()
  }
  async function loadAll() {
    if (state.me.role !== 'admin') { state.denied = true; render(); return }
    loadPart('items', '/api/om/items')
    loadPart('desk', '/api/om/desk').then(syncShopify)
    loadPart('settings', '/api/om/settings')
    loadPart('esc', '/api/om/escalations')
    loadSubs(false)
    loadAccess()
    loadBrand(state.brand, true)
  }
  // Live Shopify parts, per brand. Views call need() for what they show.
  async function loadShop(part, brand, force, period) {
    const key = part === 'rates' ? 'rates_' + (period || state.rateP) : part
    const lk = `shop_${brand}_${key}`
    if (state.loading[lk] || (!force && state.shop[brand][key])) return
    state.loading[lk] = true; render()
    try { state.shop[brand][key] = await api(`/api/om/shop?brand=${brand}&part=${part}${part === 'rates' ? '&period=' + (period || state.rateP) : ''}`); state.errors[lk] = null }
    catch (e) { state.errors[lk] = e.message }
    state.loading[lk] = false; render()
  }
  const need = (part, period) => { const b = state.brand, key = part === 'rates' ? 'rates_' + period : part; if (!state.shop[b][key] && !state.loading[`shop_${b}_${key}`] && !state.errors[`shop_${b}_${key}`]) setTimeout(() => loadShop(part, b, false, period), 0) }
  function loadBrand(b, force) { loadShop('fulfil', b, force); loadShop('rates', b, force, 'month'); loadShop('offers', b, force) }
  async function loadAccess() {
    try { state.access = (await api('/api/om/shop?part=access')).brands; state.errors.access = null } catch (e) { state.errors.access = e.message }
    render(); loadPart('items', '/api/om/items')
  }
  function setBrand(b) { state.brand = b; safeSet('om.brand', b); document.documentElement.dataset.brand = b; render(); loadBrand(b) }
  setInterval(() => { if (state.me && document.visibilityState === 'visible' && state.me.role === 'admin') { const b = state.brand; ['fulfil', 'offers'].forEach((p) => loadShop(p, b, true)); loadShop('rates', b, true, state.rateP); if (!state.loading.subs) loadSubs(false) } }, 10 * 60e3)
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
    const rows = (state.subs?.rows || []).filter((r) => r.brand === state.brand)
    const f = state.shop[state.brand].fulfil
    return {
      subsOpen: rows.filter((r) => !r.done).length, subsLate: rows.filter((r) => r.breach).length,
      late: openTasks().filter((t) => t.due && dayDiff(t.due) < 0).length, stalled: openTasks().filter(stalled).length,
      noTracking: f?.unshipped?.length ?? null, esc: state.esc ? state.esc.open : null, escLate: state.esc?.late || 0, risky: state.brand === 'INN' && Array.isArray(state.desk?.risk) ? state.desk.risk.filter((x) => x.waiting).length : null,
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
    else wrap.append(({ today: todayView, subs: subsView, fulfil: fulfilView, risk: riskView, money: moneyView, offers: offersView, deadlines: deadlinesView, esc: escView, learning: learningView, numbers: numbersView })[state.view]())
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
    const badge = { esc: c.esc, subs: c.subsLate, fulfil: c.noTracking, risk: c.risky, deadlines: c.late }
    const busy = Object.values(state.loading).some(Boolean)
    const tabs = h('div', { class: 'seg tabs', role: 'tablist' }, TABS.map(([v, l]) => h('button', { role: 'tab', 'aria-pressed': String(state.view === v), onclick: () => setView(v) }, l, badge[v] ? h('span', { class: 'n', text: String(badge[v]) }) : null)))
    return h('header', { class: 'top' }, h('div', { class: 'top-in' },
      h('div', { class: 'brand' }, h('div', { class: 'mark', text: 'OC' }), h('div', null, h('span', { class: 'name', text: 'Operations Command Center' }), )),
      h('div', { class: 'seg brandsw', role: 'group', 'aria-label': 'Brand' }, ['INN', 'SER'].map((b) => h('button', { class: 'b-' + b, 'aria-pressed': String(state.brand === b), onclick: () => setBrand(b) }, BN[b]))),
      tabs,
      h('span', { class: 'pill' + (busy ? ' busy' : ''), title: 'Refresh everything', style: 'cursor:pointer', onclick: () => { loadAll() } }, h('i', { class: 'dot' }), busy ? 'Updating…' : 'Live'),
      h('div', { class: 'user' },
        h('a', { class: 'icon-btn', href: '/innaderm', title: 'Innaderm Ops', 'aria-label': 'Innaderm Ops', html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>' }),
        h('button', { class: 'icon-btn', title: 'Light / dark', 'aria-label': 'Toggle theme', onclick: toggleTheme, html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>' }))))
  }

  const section = (title, why, right, ...body) => h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: title }), why ? h('span', { class: 'why', text: why }) : null, right ? h('span', { class: 'right' }, right) : null), ...body)
  const errBox = (key, what) => (state.errors[key] ? h('div', { class: 'banner' }, h('span', null, h('b', { text: what + ': ' }), state.errors[key])) : null)
  const brandBar = (what, right) => h('div', { class: 'brandbar b-' + state.brand }, h('b', { text: BN[state.brand] }), h('span', { text: what }), right ? h('span', { class: 'right' }, right) : null)
  function accessNote(b) {
    const a = state.access?.[b]
    if (!a) return state.errors.access ? h('div', { class: 'banner', text: 'Could not check Shopify access: ' + state.errors.access }) : null
    if (!a.connected) return h('div', { class: 'banner' }, h('span', null, h('b', { text: `${BN[b]} Shopify isn't connected to this page. ` }), a.error ? `Shopify said: ${a.error}. ` : `It needs its own Shopify app (store ${a.store}${a.storeAssumed ? ', assumed from the Loop link' : ''}). `, 'Logged in Deadlines as an access request.'))
    const miss = (a.missing || []).map((s) => a.needs.find((n) => n.scope === s)).filter(Boolean)
    if (!miss.length) return null
    return h('div', { class: 'banner' }, h('span', null, h('b', { text: `${BN[b]} Shopify app is missing access (logged in Deadlines): ` }), miss.map((n) => `${n.scope} (${n.for})`).join('; ')))
  }
  const lowStatus = (s) => String(s || '').toLowerCase().replace(/_/g, ' ')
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
      mini('Paid 24h+, not shipped', c.noTracking, `${BN[state.brand]}, live from Shopify`, c.noTracking > 0),
      mini('Escalations open', c.esc, c.esc == null ? 'Loading' : c.escLate ? `${c.escLate} waiting over 24 hours` : 'none waiting over 24 hours', c.escLate > 0),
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

  // ---------- Escalations ----------
  // Escalations from the team (12 Dec 2026, no ClickUp ping for Khethiwe). She
  // answers here and Kashif sees it on his ticket. Cases with Calvin (escalated
  // straight to him, or forwarded by her) are on his page, /calvin, and show
  // here with his answer. Older ClickUp tasks stay listed until they're closed.
  // A CS-board ticket that is really a pause/cancel request: list it under
  // Subscriptions (Loop check, emails, reason log) instead of here. Nothing
  // changes in Loop or on the CS board.
  async function toSubs(r, ask) {
    const threadId = String(r.id).replace(/^board:/, '')
    if (!confirm(`Move to Subscriptions as a ${ask}?\n\n${r.customer || r.name}\n\nIt leaves this list and shows under Subscriptions with its Loop check. Nothing is changed in Loop or on the CS board.`)) return
    try {
      await save('subreq', { threadId, ask, brand: 'INN', customer: r.customer || '', order: (r.orders || [])[0] || '', note: `From the CS board: ${r.name}`, at: Date.now() }, 'subreq_' + threadId)
      state.errors['esc_' + r.id] = null
      loadPart('esc', '/api/om/escalations'); loadSubs(true)
    } catch (e) { state.errors['esc_' + r.id] = e.message; render() }
  }
  async function fromSubs(r) {
    if (!confirm(`Take ${r.customer || 'this request'} off Subscriptions?\n\nIt goes back to Escalations while it is still "With Khethiwe" on the CS board.`)) return
    try { await api('/api/om/items', { method: 'POST', body: { kind: 'subreq', id: r.key, delete: true } }); loadSubs(true); loadPart('esc', '/api/om/escalations') } catch (e) { alert(e.message) }
  }
  async function escAct(r, action) {
    const dash = r.source === 'dashboard'
    if (action === 'forward' && !confirm(`Forward to Calvin?\n\n"${r.name}"\n\n${dash ? 'It moves to his page (/calvin) and a ClickUp task is assigned to him' : 'This adds Calvin to the ClickUp task'}, so ClickUp notifies him.`)) return
    if (action === 'done' && !confirm(`Mark done?\n\n"${r.name}"\n\n${dash ? (r.withCalvin ? "This also closes Calvin's ClickUp task." : 'It leaves your list. Kashif still sees your answer on the ticket.') : 'This closes the ClickUp task.'}`)) return
    const dk = 'escans_' + r.id
    const text = action === 'answer' ? (state.drafts[dk] ?? r.answer ?? '') : undefined
    state.loading['esc_' + r.id] = true; render()
    try {
      await api('/api/om/escalations', { method: 'POST', body: { id: r.id, action, text } })
      if (action === 'done') state.esc.rows = state.esc.rows.filter((x) => x.id !== r.id)
      if (action === 'answer') { r.answer = text; r.answeredAt = Date.now(); r.status = 'Answered'; r.late = false; delete state.drafts[dk] }
      if (action === 'forward') r.withCalvin = true
      state.errors['esc_' + r.id] = null
      loadPart('esc', '/api/om/escalations?fresh=1')
    } catch (e) { state.errors['esc_' + r.id] = e.message }
    state.loading['esc_' + r.id] = false; render()
  }
  function escRow(r) {
    const busy = !!state.loading['esc_' + r.id], dash = r.source === 'dashboard'
    const who = (r.assignees || []).map((a) => a.name).filter(Boolean).join(', ')
    const dk = 'escans_' + r.id, draft = state.drafts[dk]
    const meta = dash
      ? [r.by ? `From ${r.by}` : null, r.subject ? `"${r.subject}"` : null].filter(Boolean).join(' · ')
      : [r.customer || null, r.status ? (r.source === 'clickup' ? `ClickUp: ${r.status}` : r.status) : null, r.source === 'clickup' ? (who ? `Assigned: ${who}` : 'Unassigned') : null].filter(Boolean).join(' · ')
    return h('div', { class: 'card esc' + (r.late ? ' late' : '') },
      h('div', { class: 'l-head' },
        h('div', null, h('h3', { text: r.name }),
          h('div', { class: 'm' }, h('span', { class: 'tag' + (r.late ? ' bad' : ''), text: `${ageTxt(r.ageH)} old` }), ' ', meta,
            r.cancellation || r.tags?.includes('cancellation') ? h('span', { class: 'tag', style: 'margin-left:6px', text: 'Pause or cancel' }) : null,
            r.source === 'clickup' ? h('span', { class: 'tag', style: 'margin-left:6px', text: 'Older ClickUp task' }) : null)),
        h('div', null, dash && r.to !== 'calvin' ? h('span', { class: 'tag ' + (r.answer ? 'good' : 'bad'), text: r.answer ? 'Answered' : 'Waiting for you' }) : null,
          r.withCalvin ? h('span', { class: 'tag ' + (r.calvinAnswer ? 'good' : 'warn'), style: 'margin-left:6px', text: r.calvinAnswer ? 'Calvin answered' : `With Calvin${r.calvinStatus ? ': ' + r.calvinStatus : ''}` }) : null)),
      r.question ? h('p', { class: 'pre', style: 'margin:8px 0 0', text: (dash && r.reason ? r.reason + ': ' : '') + r.question }) : null,
      r.position ? h('p', { class: 'muted', style: 'margin:4px 0 0', text: 'Customer wants: ' + r.position }) : null,
      r.calvinAnswer ? h('div', { class: 'said k', style: 'margin-top:8px' }, h('b', { text: `Calvin${r.calvinAnsweredAt ? ', ' + fmtWhen(r.calvinAnsweredAt) : ''}: ` }), r.calvinAnswer) : null,
      r.calvinComment ? h('div', { class: 'said k', style: 'margin-top:8px' }, h('b', { text: `Calvin, ${fmtWhen(r.calvinComment.at)}: ` }), r.calvinComment.text) : null,
      !r.calvinComment && r.latest ? h('div', { class: 'said', style: 'margin-top:8px' }, h('b', { text: `${r.latest.by}, ${fmtWhen(r.latest.at)}: ` }), r.latest.text) : null,
      dash ? h('div', { style: 'margin-top:10px' },
        h('label', { class: 'hint', for: dk, text: r.to === 'calvin' ? 'Your note (optional; Kashif sees it on the ticket)' : 'Your answer (Kashif sees it on the ticket)' }),
        h('textarea', { class: 'box', id: dk, rows: 3, value: draft ?? r.answer ?? '', placeholder: 'e.g. Approved: refund the 1-pack, product price only. Tell her it shows in 3 to 7 days.', oninput: (e) => { state.drafts[dk] = e.target.value } })) : null,
      h('div', { class: 'row-actions' },
        dash ? h('button', { class: 'btn sm', disabled: busy, text: r.answer ? 'Update answer' : 'Send answer', onclick: () => escAct(r, 'answer') }) : null,
        ext(r.url, dash ? "Calvin's ClickUp task" : 'Open in ClickUp'), ext(r.gmail, 'Open the ticket'), r.to === 'calvin' ? h('a', { class: 'btn ghost sm', href: '/calvin#' + r.id, target: '_blank', rel: 'noopener', text: "Calvin's link" }) : null,
        r.source !== 'board' && !r.withCalvin ? h('button', { class: 'btn ghost sm', disabled: busy, text: 'Forward to Calvin', onclick: () => escAct(r, 'forward') }) : null,
        r.source !== 'board' ? h('button', { class: 'btn ghost sm', disabled: busy, text: busy ? 'Saving…' : 'Done', onclick: () => escAct(r, 'done') }) : [h('button', { class: 'btn ghost sm', disabled: busy, text: 'Subscriptions: pause', onclick: () => toSubs(r, 'pause') }), h('button', { class: 'btn ghost sm', disabled: busy, text: 'Subscriptions: cancel', onclick: () => toSubs(r, 'cancel') }), h('span', { class: 'hint', text: 'Marked "With Khethiwe" on the CS board without an escalation: change its status there, or move it to Subscriptions.' })],
        draft != null && draft !== (r.answer || '') ? h('span', { class: 'hint', text: 'Not sent yet' }) : null,
        state.errors['esc_' + r.id] ? h('span', { class: 'tag bad', text: state.errors['esc_' + r.id] }) : null))
  }
  function escView() {
    const e = state.esc
    const rows = e?.rows || []
    return h('div', null,
      section('Escalations', 'Escalations from the team, not in ClickUp. Your answer shows on Kashif\'s ticket. Cases with Calvin are on his page (/calvin) and show here with his answer. Yours older than 24 hours without an answer are flagged.',
        h('span', null, e?.clickupConnected ? ext(e.listUrl, 'Founder Escalations in ClickUp') : null, ' ', h('button', { class: 'btn ghost sm', text: state.loading.esc ? 'Checking…' : 'Check now', disabled: !!state.loading.esc, onclick: () => loadPart('esc', '/api/om/escalations?fresh=1') })),
        errBox('esc', 'Could not load escalations'),
        !e ? h('div', { class: 'card empty', text: 'Loading…' })
          : h('div', null,
            h('div', { class: 'queues' }, h('span', { class: 'q on' }, 'Open', h('b', { text: String(e.open) })), h('span', { class: 'q' }, 'Waiting over 24h', h('b', { text: String(e.late) }))),
            (e.errors || []).map((x) => h('div', { class: 'note', text: x })),
            !e.clickupConnected ? h('div', { class: 'note', text: 'ClickUp is not connected (INNADERM_CLICKUP_TOKEN missing): older ClickUp tasks and Forward to Calvin are off.' }) : null,
            rows.length ? h('div', { class: 'lessons' }, rows.map(escRow)) : h('div', { class: 'card empty', text: 'No open escalations.' }),
            e.checkedAt ? h('div', { class: 'hint', style: 'margin-top:8px', text: `Checked ${fmtWhen(e.checkedAt)}${e.stale ? ' (old copy)' : ''}` }) : null)),
    )
  }

  // ---------- Learning ----------
  // Every video, module or course part to watch, with notes, takeaways and her own feedback.
  const LST = [['todo', 'To watch'], ['doing', 'In progress'], ['done', 'Done']]
  const LTYPES = ['video', 'module', 'course part']
  const fmtD = (s) => (s ? parseYmd(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
  const lessons = () => (state.items?.learning || [])
  function setLStatus(x, st) { save('learning', st === 'done' ? { status: 'done', finished: x.finished || today() } : { status: st, finished: null }, x.id, true) }
  function learnForm(x) {
    const v = x || {}
    const f = {
      title: h('input', { required: true, value: v.title || '', placeholder: 'e.g. Copywriting course, Part 4' }),
      type: h('select', null, LTYPES.map((t) => h('option', { value: t, text: t[0].toUpperCase() + t.slice(1), selected: (v.type || 'video') === t }))),
      by: h('input', { value: v.by || '', placeholder: 'e.g. Calvin' }),
      assigned: h('input', { type: 'date', value: v.assigned || today() }),
      where: h('input', { value: v.where || '', placeholder: 'e.g. ClickUp thread' }),
      link: h('input', { type: 'url', value: v.link || '', placeholder: 'https://…' }),
      status: h('select', null, LST.map(([k, l]) => h('option', { value: k, text: l, selected: (v.status || 'todo') === k }))),
      finished: h('input', { type: 'date', value: v.finished || '' }),
      notesLink: h('input', { type: 'url', value: v.notesLink || '', placeholder: 'https://… (optional)' }),
    }
    const big = x ? {
      summary: h('textarea', { class: 'box', rows: 4, value: v.summary || '' }),
      takeaways: h('textarea', { class: 'box', rows: 6, value: (v.takeaways || []).join('\n') }),
      actions: h('textarea', { class: 'box', rows: 3, value: v.actions || '' }),
    } : null
    const field = (l, el, wide) => h('div', { class: 'field', style: wide ? 'grid-column:1/-1' : null }, h('label', { text: l }), el)
    const submit = async (e) => {
      e.preventDefault()
      const d = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]))
      if (d.status === 'done' && !d.finished) d.finished = today()
      if (d.status !== 'done') d.finished = null
      if (big) { d.summary = big.summary.value; d.takeaways = big.takeaways.value.split('\n'); d.actions = big.actions.value }
      await save('learning', d, x?.id, !!x)
      if (x) { state.ledit = null; render() } else e.target.reset()
    }
    return h('form', { class: 'card form-grid' + (x ? ' ledit' : ''), onsubmit: submit },
      field('Title', f.title, true), field('Type', f.type), field('Assigned by', f.by), field('Date assigned', f.assigned), field('Where', f.where),
      field('Link', f.link), field('Status', f.status), field('Date finished', f.finished), field('Full notes link', f.notesLink),
      big ? [field('Summary', big.summary, true), field('Key takeaways (one per line)', big.takeaways, true), field('Actions for us', big.actions, true)] : null,
      h('div', { class: 'row-actions', style: 'grid-column:1/-1;margin:0' }, h('button', { class: 'btn', text: x ? 'Save' : 'Add' }),
        x ? h('button', { type: 'button', class: 'btn ghost', text: 'Cancel', onclick: () => { state.ledit = null; render() } }) : null,
        x ? h('button', { type: 'button', class: 'btn ghost', style: 'margin-left:auto', text: 'Delete', onclick: async () => {
          if (!confirm(`Delete "${x.title}"?`)) return
          await api('/api/om/items', { method: 'POST', body: { kind: 'learning', id: x.id, delete: true } })
          state.items.learning = lessons().filter((y) => y.id !== x.id); state.ledit = null; render()
        } }) : null))
  }
  function lessonCard(x) {
    if (state.ledit === x.id) return learnForm(x)
    const ok = 'L' + x.id, open = state.open.has(ok), dk = 'fb_' + x.id
    const draft = state.drafts[dk], fb = draft ?? x.feedback ?? ''
    const meta = [x.by ? `Assigned by ${x.by}` : null, x.assigned ? fmtD(x.assigned) : null, x.where || null].filter(Boolean).join(' · ')
    const pending = (t) => !t || /^pending/i.test(t)
    return h('div', { class: 'card lesson ' + x.status },
      h('div', { class: 'l-head' },
        h('div', null, h('h3', { text: x.title }),
          h('div', { class: 'm' }, h('span', { class: 'tag', text: x.type }), ' ', meta,
            x.status === 'done' && x.finished ? h('span', { class: 'tag good', style: 'margin-left:6px', text: `Done ${fmtD(x.finished)}` }) : null)),
        h('div', { class: 'seg l-st', role: 'group', 'aria-label': 'Status' }, LST.map(([k, l]) => h('button', { 'aria-pressed': String(x.status === k), text: l, onclick: () => x.status !== k && setLStatus(x, k) })))),
      h('div', { class: 'row-actions' }, ext(x.link, 'Open'), ext(x.notesLink, 'Full notes'),
        h('button', { class: 'btn ghost sm', text: open ? 'Hide notes' : 'Notes and feedback', onclick: () => { open ? state.open.delete(ok) : state.open.add(ok); render() } }),
        h('button', { class: 'btn ghost sm', text: 'Edit', onclick: () => { state.ledit = x.id; render() } }),
        !open && x.status === 'done' && !(x.feedback || '').trim() ? h('span', { class: 'tag warn', text: 'No feedback yet' }) : null),
      open ? h('div', { class: 'l-body' },
        h('h4', { text: 'Summary' }), pending(x.summary) ? h('p', { class: 'muted', text: x.summary || 'Not written yet.' }) : h('p', { class: 'pre', text: x.summary }),
        h('h4', { text: 'Key takeaways' }), (x.takeaways || []).length ? h('ul', null, x.takeaways.map((t) => h('li', { text: t }))) : h('p', { class: 'muted', text: 'None yet.' }),
        h('h4', { text: 'Actions for us' }), x.actions ? h('p', { class: 'pre', text: x.actions }) : h('p', { class: 'muted', text: 'None yet.' }),
        h('h4', { text: 'My notes and feedback' }),
        h('textarea', { class: 'box', id: dk, rows: 5, value: fb, placeholder: 'What you thought of it, what to use, what to ask Calvin…', oninput: (e) => { state.drafts[dk] = e.target.value } }),
        h('div', { class: 'row-actions' }, h('button', { class: 'btn sm', text: 'Save feedback', onclick: async () => { await save('learning', { feedback: state.drafts[dk] ?? fb }, x.id, true); delete state.drafts[dk]; render() } }),
          draft != null && draft !== (x.feedback || '') ? h('span', { class: 'hint', text: 'Not saved yet' }) : null)) : null)
  }
  function learningView() {
    const all = lessons().slice().sort((a, b) => ({ doing: 0, todo: 1, done: 2 }[a.status] - { doing: 0, todo: 1, done: 2 }[b.status]) || String(b.assigned || '').localeCompare(a.assigned || ''))
    const n = (st) => all.filter((x) => (st === 'open' ? x.status !== 'done' : x.status === st)).length
    const list = all.filter((x) => state.lq === 'all' || (state.lq === 'open' ? x.status !== 'done' : x.status === state.lq))
    const chip = (k, l, c) => h('button', { class: 'q' + (state.lq === k ? ' on' : ''), onclick: () => { state.lq = k; render() } }, l, h('b', { text: String(c) }))
    return h('div', null,
      section('Learning', 'Every video, module or course part you have to watch. Tick it off, then write what you took from it.', null,
        h('div', { class: 'queues' }, chip('open', 'Not done', n('open')), chip('doing', 'In progress', n('doing')), chip('todo', 'To watch', n('todo')), chip('done', 'Done', n('done')), chip('all', 'All', all.length)),
        errBox('items', 'Could not load'),
        state.items ? (list.length ? h('div', { class: 'lessons' }, list.map(lessonCard)) : h('div', { class: 'card empty', text: state.lq === 'open' ? 'Nothing left to watch.' : 'Nothing here.' })) : h('div', { class: 'card empty', text: 'Loading…' })),
      section('Add something to watch', null, null, learnForm(null)))
  }

  // ---------- Subscriptions ----------
  function subsView() {
    const d = state.subs
    const rows = (d?.rows || []).filter((r) => r.brand === state.brand)
    const qs = { open: rows.filter((r) => !r.done), late: rows.filter((r) => r.breach), done: rows.filter((r) => r.done), all: rows }
    const s = state.subSearch.toLowerCase()
    const shown = (qs[state.subQ] || rows).filter((r) => !s || `${r.customer} ${r.order} ${r.kashifReason}`.toLowerCase().includes(s))
    const q = (k, l) => h('button', { class: 'q' + (state.subQ === k ? ' on' : ''), onclick: () => { state.subQ = k; render() } }, l, h('b', { text: String(qs[k].length) }))
    return h('div', null,
      brandBar('Subscriptions'),
      h('div', { class: 'board-head' }, h('div', null, h('h2', { style: 'font-size:17px', text: 'Kashif\'s pause and cancel requests' }), h('div', { class: 'note', style: 'margin-top:2px', text: 'Last 30 days from his ClickUp DM, each checked against Loop and matched to the customer\'s own email. SLA: done in Loop within 24 hours.' })),
        h('div', { class: 'signer' }, d?.checkedAt ? `Checked ${fmtWhen(d.checkedAt)}` : '', h('button', { class: 'btn ghost sm', text: state.loading.subs ? 'Checking Loop…' : 'Re-check Loop', disabled: state.loading.subs, onclick: () => loadSubs(true) }), ext(d?.channel, 'Open DM in ClickUp'))),
      errBox('subs', 'Could not read Kashif\'s messages'),
      d && !d.loopLinkSet ? loopLinkSetup() : null,
      d?.pending ? h('div', { class: 'banner' }, h('span', { text: `Still checking ${d.pending} customers in Loop (Loop allows 2 lookups every 3 seconds). This fills in by itself.` })) : null,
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
      h('span', { class: 'subj' }, h('b', { text: `${r.ask === 'cancel' ? 'Cancel' : 'Pause'} · ${r.order || 'no order number'}${r.which ? ' (' + r.which + ')' : ''}` }), h('span', { text: r.threads?.[0]?.customerSaid ? `"${r.threads[0].customerSaid.slice(0, 90)}"` : r.kashifReason })),
      h('span', { class: 'tags' }, loopTag, r.doneVia === 'your message' ? h('span', { class: 'tag good', title: 'Counted done from your own message to Kashif', text: 'Done (your message)' }) : null, r.threads?.length ? h('span', { class: 'tag', text: 'Email' }) : null, r.logged ? h('span', { class: 'tag good', text: r.logged.reason }) : null, r.source === 'board' ? h('span', { class: 'tag', text: 'From CS board' }) : r.done && !r.toldKashif ? h('span', { class: 'tag warn', text: 'Tell Kashif' }) : r.toldKashif ? h('span', { class: 'tag good', text: 'Kashif told' }) : null))
    return h('div', { class: 'trow' + (r.breach ? ' back' : open ? ' open' : '') }, sum, open ? subDetail(r) : null)
  }
  // Built-in reasons, then her own (saved in the Command Center settings), then Other.
  const ADD_REASON = '__add_reason__'
  function subReasonList() {
    const base = SUB_REASONS.filter((x) => x !== 'Other')
    const own = (Array.isArray(state.settings?.subReasons) ? state.settings.subReasons : []).filter((x) => typeof x === 'string' && !base.some((b) => b.toLowerCase() === x.toLowerCase()))
    return [...base, ...own, 'Other']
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
  // Once Loop confirms it, the server replies "Done" in Kashif's thread by itself
  // (InnaDerm). The button stays for Serentia, unmatched subscriptions and failures.
  function doneBar(r) {
    const verb = r.ask === 'cancel' || r.doneVia === 'cancelled instead' ? 'cancelled' : 'paused'
    if (r.toldKashif) return h('div', { class: 'donebar ok' }, h('span', { class: 'tag good', text: r.toldAuto ? 'Kashif told automatically' : 'Kashif told' }), ` ${fmtWhen(r.toldKashif)}: ${verb} in Loop.`)
    const unverifiable = r.brand === 'SER' || !r.loop || r.loop.error || !(r.loop.subs || []).length
    if (!r.done && !unverifiable) return h('div', { class: 'donebar' }, h('span', { class: 'muted', text: `Loop still shows ${r.status ? r.status.toLowerCase() : 'no matching subscription'}. Once you've ${verb} it in Loop, re-check, then tell Kashif in one click.` }), h('button', { class: 'btn ghost sm', text: state.loading.subs ? 'Checking…' : 'Re-check Loop', disabled: state.loading.subs, onclick: () => loadSubs(true) }))
    const msg = h('span', { class: 'msg', text: r.autoError ? `Automatic reply failed (${r.autoError}). It tries again on the next check, or send it now:` : '' })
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
      r.source === 'board' ? [
        h('div', { class: 'lbl', style: 'margin-top:14px', text: 'Added from the CS board' }),
        h('p', { class: 'said k', text: `${r.ask === 'cancel' ? 'Cancel' : 'Pause'} · ${r.customer || 'Customer'}${r.order ? ' · ' + r.order : ''}\n${r.kashifReason || ''}\nMoved here ${fmtWhen(r.at)}` }),
        r.done ? h('div', { class: 'donebar ok' }, h('span', { class: 'tag good', text: `Loop: ${r.ask === 'cancel' || r.doneVia === 'cancelled instead' ? 'cancelled' : 'paused'}` }), ' Change the ticket\'s status on the CS board when you reply to the customer.') : null,
        h('div', { class: 'row-actions' }, ext(r.ticket, 'Open the ticket', 'btn sm'), h('button', { class: 'btn ghost sm', text: 'Take off Subscriptions', onclick: () => fromSubs(r) }))]
        : [h('div', { class: 'lbl', style: 'margin-top:14px', text: 'Kashif wrote' }),
          h('p', { class: 'said k', text: `${r.ask === 'cancel' ? 'Cancel' : 'Pause'} · ${r.customer} · ${r.order}${r.which ? ' (' + r.which + ')' : ''}\nReason: ${r.kashifReason || '(none given)'}\nSent ${fmtWhen(r.at)}` }),
          kashifThread(r)])
    const subs = r.loop?.subs || []
    const opts = subReasonList(); if (r.logged?.reason && !opts.includes(r.logged.reason)) opts.splice(opts.length - 1, 0, r.logged.reason)
    const reason = h('select', null, opts.map((x) => h('option', { text: x })), h('option', { value: ADD_REASON, text: 'Add a reason…' })), note = h('input', { placeholder: 'Detail (optional)', value: r.source === 'board' ? '' : (r.kashifReason || '') })
    if (r.logged) { reason.value = r.logged.reason; note.value = r.logged.note || '' } else reason.value = suggestReason(`${r.kashifReason} ${t0?.customerSaid || ''}`)
    const msg = h('span', { class: 'msg' })
    // "Add a reason…": her own reason joins the list for good and counts in the report.
    let prev = reason.value
    const newReason = h('input', { placeholder: 'New reason, e.g. Wants to try it first', maxlength: '60' })
    const addMsg = h('span', { class: 'msg' })
    const pick = (v) => { if (![...reason.options].some((o) => o.value === v)) reason.insertBefore(h('option', { text: v }), reason.querySelector(`option[value="${ADD_REASON}"]`).previousSibling); reason.value = v; prev = v }
    const addReason = async () => {
      const v = newReason.value.replace(/\s+/g, ' ').trim()
      if (!v) { addMsg.textContent = 'Type a reason first.'; return }
      const same = subReasonList().find((x) => x.toLowerCase() === v.toLowerCase())
      if (same) { pick(same); showAdd(false); return }
      addMsg.textContent = 'Saving…'
      try { state.settings = await api('/api/om/settings', { method: 'POST', body: { addSubReason: v } }); pick(subReasonList().find((x) => x.toLowerCase() === v.toLowerCase()) || v); newReason.value = ''; addMsg.textContent = ''; showAdd(false) }
      catch (e) { addMsg.textContent = e.message }
    }
    const addRow = h('div', { class: 'addreason', style: 'display:none;gap:6px;flex-wrap:wrap;align-items:center' }, newReason, h('button', { class: 'btn sm', type: 'button', text: 'Add', onclick: addReason }), h('button', { class: 'btn ghost sm', type: 'button', text: 'Cancel', onclick: () => { showAdd(false); addMsg.textContent = '' } }), addMsg)
    const showAdd = (on) => { addRow.style.display = on ? 'flex' : 'none' }
    newReason.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addReason() } })
    reason.addEventListener('change', () => { if (reason.value === ADD_REASON) { reason.value = prev; showAdd(true); newReason.focus() } else prev = reason.value })
    const logIt = async () => { msg.textContent = 'Saving…'; try { await save('sublog', { order: r.order, customer: r.customer, action: r.ask, reason: reason.value, note: note.value, requested: ymd(new Date(r.at)), logged: today(), loopStatus: r.status || '' }, r.key, true) } catch (e) { msg.textContent = e.message } }
    const right = h('div', null,
      h('div', { class: 'lbl', text: 'Loop' }),
      r.loop?.error || !r.loop || (!subs.length && !r.loop.checking) ? h('div', { class: 'list' }, h('div', { class: 'it' }, h('div', null, h('b', { text: r.loop?.error ? (r.brand === 'SER' ? 'Serentia is not connected to this page yet' : 'Could not check Loop') : !r.loop ? 'Customer not found automatically' : 'No subscription found for this customer' }), h('div', { class: 'm', text: `Open ${r.brand === 'SER' ? 'Serentia' : 'InnaDerm'} Loop and search for ${r.customer || r.order}.` })), ext(LOOP_HOME[r.brand], `Open ${r.brand === 'SER' ? 'Serentia' : 'InnaDerm'} Loop`, 'btn sm')))
        : !subs.length ? h('p', { class: 'muted', text: 'Checking…' })
        : h('div', { class: 'list' }, subs.map((s) => h('div', { class: 'it' }, h('div', null, h('b', { text: s.status.toLowerCase() }), s.id === r.loop.matchId ? h('span', { class: 'tag good', text: 'this order' }) : null, h('div', { class: 'm', text: `Loop #${s.id}${s.next && s.status === 'ACTIVE' ? ' · next billing ' + new Date(s.next * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}` })),
          s.link ? ext(s.link, 'Open in Loop', 'btn sm') : h('span', { class: 'muted', style: 'font-size:12px', text: 'No Loop link' })))),
      h('div', { class: 'lbl', style: 'margin-top:14px', text: 'Log the reason (for the weekly and monthly report)' }),
      h('div', { class: 'reasonbox', style: 'display:grid;gap:6px' }, reason, addRow, note, h('div', { class: 'actions' }, h('button', { class: 'btn sm', text: r.logged ? 'Update' : 'Log reason', onclick: logIt }), msg)))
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
    const b = /^#?SER/i.test(name) ? 'SER' : /^#?INN/i.test(name) ? 'INN' : state.brand
    try { state.order = await api(`/api/om/order?brand=${b}&name=${encodeURIComponent(name)}`) } catch (e) { state.order = { name, error: e.message } }
    render()
  }
  // Everything Shopify has on one order.
  function orderFull(o) {
    const vip = (o.orders != null && o.orders >= 2) || o.total >= 100
    const row = (l, v) => (v == null || v === '' || (Array.isArray(v) && !v.length) ? null : [h('dt', { text: l }), h('dd', null, v)])
    return h('div', null,
      h('dl', { class: 'kv' },
        row('Placed', `${fmtWhen(o.createdAt)} (${ageTxt(o.ageH ?? (Date.now() - new Date(o.createdAt)) / 36e5)} ago)`),
        row('Customer', h('span', null, o.customer || '–', o.orders != null ? ` · ${o.orders} order${o.orders === 1 ? '' : 's'}` : '', vip ? h('span', { class: 'tag good', style: 'margin-left:6px', text: 'VIP' }) : null)),
        row('Email', o.email ? h('span', { class: 'copy', title: 'Click to copy', onclick: (e) => { navigator.clipboard?.writeText(o.email).then(() => { e.target.textContent = o.email + '  (copied)' }).catch(() => {}) }, text: o.email }) : null),
        row('Phone', o.phone), row('Ship to', o.address), row('Shipping', o.shipping),
        row('Payment', `${lowStatus(o.financial)} · ${money(o.total)}${o.refunded ? ' · refunded ' + money(o.refunded) : ''}`),
        row('Discount codes', o.codes?.length ? o.codes.join(', ') : null),
        row('Items', o.items?.map((i) => h('div', { text: `${i.qty} × ${i.title}${i.variant ? ' (' + i.variant + ')' : ''}${i.unfulfilled ? ` · ${i.unfulfilled} not shipped` : ''}${i.sku ? ' · ' + i.sku : ''}` }))),
        row('Fulfilment', lowStatus(o.fulfilment)),
        row('Tracking', o.fulfillments?.length ? o.fulfillments.map((f) => h('div', null, `${lowStatus(f.status)} · shipped ${fmtWhen(f.at)}${f.deliveredAt ? ' · delivered ' + fmtWhen(f.deliveredAt) : ''} `, f.tracking.length ? f.tracking.map((t) => (t.url ? h('a', { href: t.url, target: '_blank', rel: 'noopener', text: `${t.company || ''} ${t.number || ''}` }) : `${t.company || ''} ${t.number || 'no tracking number'}`)) : 'no tracking number')) : 'Not shipped yet'),
        row('Refunds', o.refunds?.length ? o.refunds.map((r) => h('div', { text: `${money(r.amount)} on ${fmtWhen(r.at)}${r.note ? ' · ' + r.note : ''}` })) : null),
        row('Tags', o.tags?.length ? o.tags.join(', ') : null), row('Note', o.note)),
      h('div', { class: 'row-actions' }, ext(o.link, 'Open in Shopify'), h('button', { class: 'btn sm', text: 'Write to Zendrop', onclick: () => { const m = mailOf(o); zendrop.order = o.name; zendrop.paid = (o.createdAt || '').slice(0, 10); zendrop.issue = m?.hold && !o.fulfillments?.length ? 'Hold: customer asked to cancel or refund' : o.fulfillments?.length ? 'No tracking uploaded' : 'Not fulfilled'; zendrop.cb = !!m?.chargeback; state.order = null; setView('fulfil'); setTimeout(() => { const z = $('#zout'); z && z.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, 50) } })),
      mailBlock(o))
  }
  // Support emails behind an order, loaded when the order is opened.
  const mailKey = (o) => o.name
  function mailOf(o) { return (state.mail || {})[mailKey(o)] }
  async function loadMail(o) {
    state.mail = state.mail || {}; const k = mailKey(o)
    if (state.mail[k]) return
    state.mail[k] = { loading: true }
    const b = o.brand || (/^#?SER/i.test(o.name) ? 'SER' : 'INN')
    try { state.mail[k] = await api(`/api/om/emails?brand=${b}&order=${encodeURIComponent(o.name || '')}&email=${encodeURIComponent(o.email || '')}&name=${encodeURIComponent(o.customer || '')}`) } catch (e) { state.mail[k] = { error: e.message } }
    render()
  }
  function mailBlock(o) {
    const m = mailOf(o)
    if (!m) setTimeout(() => loadMail(o), 0)
    const head = h('h3', { style: 'font-size:15px;margin:16px 0 6px', text: 'Customer emails' })
    if (!m || m.loading) return h('div', null, head, h('p', { class: 'muted', text: 'Looking in the support inbox…' }))
    if (m.error) return h('div', null, head, h('p', { class: 'muted', text: 'Could not read the support inbox: ' + m.error }))
    if (m.notConnected) return h('div', null, head, h('p', { class: 'muted', text: m.reason }))
    if (!m.count) return h('div', null, head, h('p', { class: 'muted', text: 'No emails from this customer or about this order in the synced support inbox.' }), m.searchLink ? h('div', { class: 'row-actions' }, ext(m.searchLink, 'Search Gmail anyway')) : null)
    const day = (d) => (d ? fmtWhen(d) : '–')
    const summary = h('div', { class: 'mailsum' },
      h('div', null, h('b', { text: 'Asked for: ' }), m.asks.length ? m.asks.map((a) => h('span', { class: 'tag ' + (['chargeback', 'reaction', 'refund', 'cancel', 'subscription'].includes(a.key) ? 'bad' : ''), style: 'margin-right:6px', text: a.label })) : 'nothing specific found in the emails'),
      m.latest ? h('div', null, h('b', { text: 'Latest: ' }), `${day(m.latest.at)}${m.latest.asks.length ? ' · ' + m.latest.asks.map((a) => a.label.toLowerCase()).join(', ') : ''} · `, h('span', { class: 'tag ' + (m.waiting ? 'bad' : 'good'), text: m.waiting ? 'waiting on our reply' : 'we replied last' })) : null,
      m.hold && !o.fulfillments?.length ? h('div', { class: 'note', style: 'margin:6px 0 0', text: `The customer asked for ${m.hold.label.toLowerCase()} (${day(m.hold.at)}). Write to Zendrop sets the message to hold the order, not ship it. Check the refund decision first.` }) : null,
      m.byName ? h('div', { class: 'note', style: 'margin:6px 0 0', text: 'Matched by name only (no email or order-number match). Check it is the same person.' }) : null)
    const threads = m.threads.map((t) => h('div', { class: 'mailthread' },
      h('div', { class: 'mt-head' }, h('a', { href: t.link, target: '_blank', rel: 'noopener', text: t.subject }), h('span', { class: 'muted', text: ` · ${day(t.firstIn)} to ${day(t.lastIn)} · ${t.msgsIn} from customer, ${t.msgsOut} from us · matched by ${t.matchedBy}` })),
      t.said ? h('div', { class: 'said', text: '\u201c' + t.said + '\u201d' }) : null))
    return h('div', null, head, summary, ...threads, h('div', { class: 'row-actions' }, ext(m.searchLink, 'All emails from this customer')))
  }
  function orderPop() {
    const o = state.order
    const close = () => { state.order = null; render() }
    const body = o.loading ? h('p', { class: 'muted', text: 'Loading from Shopify…' }) : o.error ? h('p', { class: 'muted', text: o.error })
      : o.notFound ? h('div', null, h('p', { class: 'muted', text: `Shopify has no order ${o.name} that this page can see. Either it doesn't exist, or it's more than 60 days old (the app can only see 60 days of orders without read_all_orders).` }), h('div', { class: 'row-actions' }, ext(o.link, 'Search for it in Shopify')))
      : orderFull(o)
    return h('div', { class: 'order-pop' }, h('div', { class: 'scrim', onclick: close }), h('div', { class: 'panel' }, h('div', { class: 'card-head' }, h('h2', { style: 'font-size:18px', text: (o.brand ? BN[o.brand] + ' ' : '') + (o.name || 'Order') }), h('div', { class: 'tools' }, h('button', { class: 'icon-btn', 'aria-label': 'Close', text: '×', onclick: close }))), body))
  }
  const zendrop = { order: '', paid: '', issue: 'Not fulfilled', cb: false, cbReason: 'PRODUCT_NOT_RECEIVED' }
  // Chargeback messages (Khethiwe, 16 Dec 2026): "Problem:" is the reason for
  // the dispute, then what Zendrop must send us. Keys are Shopify's reasons.
  const CB_REASONS = {
    PRODUCT_NOT_RECEIVED: ['Order not received', 'Please send proof of delivery.'],
    FRAUDULENT: ['Customer says they did not make this purchase', 'Please send proof of delivery to the shipping address.'],
    UNRECOGNIZED: ['Customer does not recognise the charge', 'Please send proof of delivery to the shipping address.'],
    PRODUCT_UNACCEPTABLE: ['Product not as described or damaged', 'Please send proof of delivery and any packing photos or notes for this order.'],
    SUBSCRIPTION_CANCELLED: ['Customer says the subscription was cancelled', 'Please send proof of fulfilment and the ship date.'],
    CREDIT_NOT_PROCESSED: ['Customer says a refund was not processed', 'Please confirm whether this order shipped or was cancelled, with tracking.'],
    DUPLICATE: ['Customer says they were charged twice', 'Please confirm whether this order shipped, with tracking.'],
    GENERAL: ['Chargeback (no specific reason)', 'Please send proof of fulfilment and delivery.'],
  }
  function zText() {
    const paidCb = zendrop.paid ? parseYmd(zendrop.paid).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : '[date]'
    if (zendrop.cb) {
      const [why, need] = CB_REASONS[zendrop.cbReason] || CB_REASONS.GENERAL
      return `Hi team, @Madel @Rachel Zhang\n\nOrder ${zendrop.order || '[order]'} was paid on ${paidCb}. Problem: ${why}. ${need}\n\nThe customer has opened a chargeback, so this is urgent: we need proof of fulfilment and tracking as soon as possible.\n\nPlease confirm once done. Thank you.`
    }
    const ask = { 'Hold: customer asked to cancel or refund': 'Please hold this order and do not ship it until we confirm. If it has already left the warehouse, send us the tracking number today.', 'Not fulfilled': 'Please fulfil it today and send the tracking number.', 'No tracking uploaded': 'Please upload the tracking number today.', 'Tracking not moving': 'Please open a trace with the carrier and tell us where the parcel is.', 'Wrong item sent': 'Please send the correct item and confirm the new tracking.', Damaged: 'Please send a replacement and confirm the new tracking.' }[zendrop.issue]
    const paid = zendrop.paid ? parseYmd(zendrop.paid).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : '[date]'
    return `Hi team, @Madel @Rachel Zhang\n\nOrder ${zendrop.order || '[order]'} was paid on ${paid}. ${zendrop.issue === 'Hold: customer asked to cancel or refund' ? 'The customer has asked us to cancel or refund it.' : 'Problem: ' + zendrop.issue.toLowerCase() + '.'}\n${ask}${zendrop.cb ? '\n\nThe customer has opened a chargeback, so this is urgent: we need proof of fulfilment and tracking as soon as possible.' : ''}\n\nPlease confirm once done. Thank you.`
  }
  function orderRow(o) {
    const k = 'o' + o.id, open = state.open.has(k)
    const vip = (o.orders != null && o.orders >= 2) || o.total >= 100
    const sum = h('button', { class: 'tsum', 'aria-expanded': String(open), onclick: () => { open ? state.open.delete(k) : state.open.add(k); render() } },
      h('span', { class: 'sla ' + (o.ageH > 72 ? 'bad' : 'warn'), text: ageTxt(o.ageH) }),
      h('span', { class: 'who' }, h('b', { text: o.name })),
      h('span', { class: 'subj' }, h('b', { text: o.customer || 'Customer' }), h('span', { text: (o.items || []).map((i) => `${i.qty} × ${i.title}`).join(', ') })),
      h('span', { class: 'tags' }, h('span', { class: 'tag ' + (o.fulfilment === 'ON_HOLD' ? 'bad' : 'warn'), text: lowStatus(o.fulfilment) }), vip ? h('span', { class: 'tag good', text: 'VIP' }) : null, o.refunded ? h('span', { class: 'tag', text: 'Part refunded' }) : null))
    return h('div', { class: 'trow' + (open ? ' open' : o.ageH > 72 ? ' back' : '') }, sum, open ? h('div', { class: 'tdetail one' }, orderFull(o)) : null)
  }
  function fulfilView() {
    const b = state.brand, d = state.shop[b].fulfil, lk = `shop_${b}_fulfil`
    need('fulfil')
    const head = [brandBar('Fulfilment, live from Shopify', d?.checkedAt ? h('span', null, `Checked ${fmtWhen(d.checkedAt)} `, h('button', { class: 'btn ghost sm', text: state.loading[lk] ? 'Checking…' : 'Check now', disabled: !!state.loading[lk], onclick: () => loadShop('fulfil', b, true) })) : null), accessNote(b), errBox(lk, 'Could not read Shopify')]
    if (!d || d.notConnected) return h('div', null, ...head, d ? null : h('div', { class: 'empty', text: state.loading[lk] ? `Reading ${BN[b]} orders from Shopify…` : 'No data yet.' }))
    const rows = d.unshipped || [], oldest = rows[0]
    const f = b === 'INN' ? state.desk?.fulfilment : null
    const recent60 = (r) => r.ageH <= 60 * 24
    const noTrack = f && !f.error ? (f.noTracking || []).filter((r) => r.fulfilledAt && recent60(r)) : []
    const tbl = (rs, cols) => h('div', { class: 'scrollx' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, cols.map(([l, , n]) => h('th', { class: n ? 'num' : null, text: l })))), h('tbody', null, rs.map((r) => h('tr', null, cols.map(([, fn, n]) => h('td', { class: n ? 'num' : null }, fn(r))))))))
    const zBtn = (r, issue) => h('button', { class: 'tbtn', text: 'Zendrop', onclick: () => { zendrop.order = r.name; zendrop.paid = String(r.at).slice(0, 10); zendrop.issue = issue; render(); const z = $('#zout'); z && z.scrollIntoView({ behavior: 'smooth', block: 'center' }) } })
    const out = h('textarea', { id: 'zout', class: 'box', style: 'min-height:170px', value: zText() })
    const field = (l, el) => h('div', { class: 'field' }, h('label', { text: l }), el)
    const zo = h('input', { value: zendrop.order, oninput: (e) => { zendrop.order = e.target.value; out.value = zText() } })
    const zp = h('input', { type: 'date', value: zendrop.paid, oninput: (e) => { zendrop.paid = e.target.value; out.value = zText() } })
    const zi = h('select', { onchange: (e) => { zendrop.issue = e.target.value; out.value = zText() } }, ['Not fulfilled', 'No tracking uploaded', 'Tracking not moving', 'Wrong item sent', 'Damaged', 'Hold: customer asked to cancel or refund'].map((x) => h('option', { text: x, selected: x === zendrop.issue })))
    const zc = h('select', { onchange: (e) => { zendrop.cb = e.target.value === 'Yes'; render() } }, ['No', 'Yes'].map((x) => h('option', { text: x, selected: (x === 'Yes') === zendrop.cb })))
    const zr = h('select', { onchange: (e) => { zendrop.cbReason = e.target.value; out.value = zText() } }, Object.entries(CB_REASONS).map(([k, [l]]) => h('option', { value: k, text: l, selected: k === zendrop.cbReason })))
    const copyMsg = h('span', { class: 'note', style: 'margin:0', text: 'For Madel and Rachel Zhang at Zendrop. In Slack, pick each name from the @ list so they get notified.' })
    const synced = f ? (state.syncError ? `Order sync failed: ${state.syncError}. This list may be out of date.` : `From the synced order copy, newest change ${fmtWhen(f.lastOrderUpdate)}. Open an order to see it live.`) : null
    return h('div', null, ...head,
      h('div', { class: 'kpis section' },
        tile('Paid 24h+, not shipped', String(rows.length), 'live from Shopify, last 60 days', rows.length > 0),
        tile('Oldest waiting', oldest ? ageTxt(oldest.ageH) : '–', oldest ? oldest.name : 'nothing waiting', !!oldest && oldest.ageH > 72),
        tile('New orders, last 24h', d.newLast24h == null ? '–' : String(d.newLast24h), 'from Shopify'),
        tile('Over 3 days', String(rows.filter((r) => r.ageH > 72).length), 'chase Zendrop today', rows.some((r) => r.ageH > 72))),
      !d.complete ? h('div', { class: 'note', text: 'Shopify returned more orders than this page reads at once; the list may be missing some. Check Shopify.' }) : null,
      section('Paid more than 24 hours ago, not shipped', 'Real orders, as Shopify has them right now. Oldest first. Open one to see everything.', null,
        h('div', { class: 'tlist' }, rows.length ? rows.map(orderRow) : h('div', { class: 'empty', text: 'Every paid order from more than 24 hours ago has shipped.' }))),
      b === 'INN' ? section('Shipped without a tracking number', 'Last 60 days.', null, synced ? h('div', { class: 'note', style: 'margin:0 0 8px', text: synced }) : null,
        h('div', { class: 'card' }, noTrack.length ? tbl(noTrack, [['Order', (r) => ordLink(r.name)], ['Placed', (r) => fmtWhen(r.at)], ['Shipped', (r) => fmtWhen(r.fulfilledAt)], ['', (r) => zBtn(r, 'No tracking uploaded')]]) : h('div', { class: 'empty', text: f ? 'None.' : 'Loading…' }))) : null,
      b === 'INN' ? section('Stuck in transit', 'Shipped 15 to 60 days ago and not delivered.', null,
        h('div', { class: 'card' }, f?.stuck?.length ? tbl(f.stuck.slice(0, 40), [['Order', (r) => ordLink(r.name)], ['Shipped', (r) => `${r.daysInTransit} days ago`], ['Carrier', (r) => `${r.carrier || '–'} ${r.tracking || ''}`], ['Country', (r) => r.country || '–'], ['Last status', (r) => lowStatus(r.shipping)], ['', (r) => zBtn(r, 'Tracking not moving')]]) : h('div', { class: 'empty', text: f ? 'Nothing stuck.' : 'Loading…' })))
        : h('div', { class: 'note', text: 'Serentia tracking checks (shipped without tracking, stuck in transit) come once the Serentia order sync is set up on the connected Shopify app.' }),
      section('Message for Zendrop', 'Pick an order above, or fill it in.', null,
        h('div', { class: 'card' }, h('div', { class: 'form-grid' }, field('Order', zo), field('Paid on', zp), field('Chargeback open', zc), zendrop.cb ? field('Reason for dispute', zr) : field('Problem', zi)), h('div', { style: 'margin-top:10px' }, out),
          h('div', { class: 'row-actions' }, h('button', { class: 'btn sm', text: 'Copy message', onclick: async () => { try { await navigator.clipboard.writeText(out.value); copyMsg.textContent = 'Copied.' } catch { out.select(); copyMsg.textContent = 'Press Ctrl+C to copy.' } } }), copyMsg))))
  }

  // Disputes split by the kind of order they were raised on (renewal, first subscription order, one-time).
  const DTYPE = { renewal: 'Subscription renewal', first: 'First subscription order', 'one-time': 'One-time order', unknown: 'Order not readable' }
  function dlinkSection(b) {
    const part = state.dlinkAll ? 'dlinkall' : 'dlink'
    need(part)
    const d = state.shop[b][part], lk = `shop_${b}_${part}`
    const seg = h('span', { class: 'seg' }, [[false, 'Since 1 Sep'], [true, 'All time']].map(([v, l]) => h('button', { 'aria-pressed': String(!!state.dlinkAll === v), text: l, onclick: () => { state.dlinkAll = v; render() } })))
    const when = state.dlinkAll ? 'all time' : 'since 1 Sep'
    if (!d) return section('Disputes by order type', `Every Shopify Payments dispute, ${when}.`, seg, h('div', { class: 'card' }, h('div', { class: 'empty', text: state.loading[lk] ? 'Reading Shopify disputes…' : state.errors[lk] ? 'Could not read disputes: ' + state.errors[lk] : 'Not read yet' })))
    if (d.notConnected) return null
    const types = ['renewal', 'first', 'one-time', 'unknown'].filter((t) => t !== 'unknown' || d.byType.unknown.disputes)
    const total = d.rows.length
    const top = (r) => Object.entries(r).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${lowStatus(k)} ${n}`).join(', ') || '–'
    const per100 = (t) => t.orders ? (t.onNewOrders / t.orders * 100).toFixed(2) : '–'
    const subs = d.byType.renewal.disputes + d.byType.first.disputes
    return section('Disputes by order type', `Every Shopify Payments dispute opened ${when}, matched to its order. ${total ? Math.round(subs / total * 100) + '% came from subscription orders.' : ''} PayPal not included.${d.checkedAt ? ' Checked ' + fmtWhen(d.checkedAt) + '.' : ''}`, seg,
      h('div', { class: 'card scrollx' }, total ? h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, ['Order type', 'Disputes', 'Share', 'Amount', 'Orders since 1 Sep', 'Per 100 orders', 'Top reasons'].map((x, i) => h('th', { class: i && i < 6 ? 'num' : null, text: x })))),
        h('tbody', null, types.map((k) => { const t = d.byType[k]; return h('tr', null, h('td', { text: DTYPE[k] }), h('td', { class: 'num', text: String(t.disputes) }), h('td', { class: 'num', text: Math.round(t.disputes / total * 100) + '%' }), h('td', { class: 'num', text: money(t.amount) }), h('td', { class: 'num', text: t.orders == null ? '–' : String(t.orders) }), h('td', { class: 'num', text: k === 'unknown' ? '–' : per100(t) }), h('td', { text: top(t.reasons) })) }))) : h('div', { class: 'empty', text: `No disputes ${when}.` }),
        d.denominators ? h('div', { class: 'hint', text: `Per 100 orders counts only disputes on orders placed since 1 Sep. ${d.denominators}.${d.complete ? '' : ' Shopify returned more disputes than this page reads; the oldest are left out.'}` }) : null),
      total ? h('div', { class: 'card scrollx', style: 'margin-top:12px' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, ['Month opened', 'Renewal', 'First sub order', 'One-time', 'Not readable'].map((x, i) => h('th', { class: i ? 'num' : null, text: x })))),
        h('tbody', null, d.months.map((m) => h('tr', null, h('td', { text: m.month }), ...['renewal', 'first', 'one-time', 'unknown'].map((k) => h('td', { class: 'num', text: String(m[k]) }))))))) : null,
      total ? h('details', { class: 'card', style: 'margin-top:12px' }, h('summary', { text: `All ${total} disputes` }), h('div', { class: 'scrollx' }, h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, ['Order', 'Opened', 'Order type', 'Reason', 'Status', 'Amount', ''].map((x, i) => h('th', { class: i === 5 ? 'num' : null, text: x })))),
        h('tbody', null, d.rows.map((x) => h('tr', null, h('td', null, x.order ? ordLink(x.order) : '–'), h('td', { text: fmtWhen(x.at) }), h('td', { text: DTYPE[x.type] }), h('td', { text: lowStatus(x.reason) }), h('td', { text: lowStatus(x.status) }), h('td', { class: 'num', text: money(x.amount) }),
          h('td', null, x.order ? h('button', { class: 'tbtn', text: 'Zendrop', title: 'Write the chargeback message to Zendrop', onclick: () => cbToZendrop(x) }) : null))))))) : null)
  }

  // A dispute row's "Zendrop" button: fills the chargeback message on the Fulfilment tab.
  function cbToZendrop(x) {
    zendrop.order = x.order; zendrop.paid = x.placed ? String(x.placed).slice(0, 10) : ''; zendrop.cb = true
    zendrop.cbReason = CB_REASONS[x.reason] ? x.reason : 'GENERAL'
    setView('fulfil'); setTimeout(() => { const z = $('#zout'); z && z.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, 50)
  }

  // ---------- Chargebacks & CS ----------
  function riskView() {
    const b = state.brand
    need('rates', 'month'); need('rates', 'last')
    const cur = state.shop[b].rates_month, prev = state.shop[b].rates_last, lk = `shop_${b}_rates_month`
    const risk = b === 'INN' ? state.desk?.risk : { error: 'The Serentia support inbox is not connected yet (logged in Deadlines as an access request).' }
    const dr = cur?.disputeRate
    const pfx = b === 'SER' ? /#?SER/i : /#?INN/i
    const kmsgs = (state.subs?.messages || []).filter((m) => RISK.test(m.text) && (!/#?(INN|SER)\d/i.test(m.text) || pfx.test(m.text)))
    const cases = (state.items?.case || []).filter((c) => (b === 'SER' ? /^#?SER/i.test(c.order) : !/^#?SER/i.test(c.order))).sort((a, b) => (a.status !== 'open') - (b.status !== 'open') || String(a.due || '9').localeCompare(b.due || '9'))
    const order = h('input', { placeholder: b === 'SER' ? '#SER…' : '#INN…', required: true }), amt = h('input', { type: 'number', step: '0.01' }), reason = h('select', null, ['Not received', 'Not as described', 'Fraudulent / unrecognised', 'Subscription cancelled', 'Credit not processed', 'Other'].map((x) => h('option', { text: x }))), due = h('input', { type: 'date' }), root = h('input', { placeholder: 'Why it happened' }), fix = h('input', { placeholder: 'So it never repeats' })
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
    const rateWhy = (r) => !r ? (state.loading[lk] ? 'Reading Shopify…' : state.errors[lk] || 'Not read yet') : r.notConnected ? 'Shopify not connected' : r.disputesError ? `Can't read disputes: ${r.disputesError}` : !r.orders ? 'No paid orders in this period yet' : null
    const open = cur?.openDisputes || []
    // Evidence she marked as added (saved on this page, shows at once); Shopify
    // itself moves the dispute to "under review" once it has the evidence.
    const evOf = (x) => (state.items?.evidence || []).find((e) => e.id === 'ev_' + x.id)
    const waiting = open.filter((x) => x.status === 'NEEDS_RESPONSE' && !evOf(x))
    const marked = open.filter((x) => x.status === 'NEEDS_RESPONSE' && evOf(x))
    const markEv = async (x, on) => {
      try {
        if (on) await save('evidence', { disputeId: x.id, order: x.order, at: Date.now() }, 'ev_' + x.id)
        else { await api('/api/om/items', { method: 'POST', body: { kind: 'evidence', id: 'ev_' + x.id, delete: true } }); state.items.evidence = (state.items.evidence || []).filter((e) => e.id !== 'ev_' + x.id); render() }
      } catch (e) { alert('Not saved: ' + e.message) }
    }
    const evCell = (x) => {
      const ev = evOf(x)
      if (x.status !== 'NEEDS_RESPONSE') return h('span', { class: 'muted', text: 'in Shopify' })
      if (ev) return h('span', null, h('span', { class: 'tag good', text: 'Evidence added ' + fmtWhen(ev.at) }), ' ', h('button', { class: 'btn ghost sm', text: 'Undo', onclick: () => markEv(x, false) }))
      return h('button', { class: 'btn sm', text: 'Mark evidence added', onclick: () => markEv(x, true) })
    }
    return h('div', null, brandBar('Chargebacks and CS', cur?.checkedAt ? `Checked ${fmtWhen(cur.checkedAt)}` : null), accessNote(b), errBox(lk, 'Could not read Shopify'),
      h('div', { class: 'decision hero' },
        h('div', null, h('div', { class: 'q', text: `${BN[b]} dispute rate, this month` }), h('div', { class: 'now', text: dr == null ? '–' : pct(dr) }), h('div', { class: 'nowsub', text: dr == null ? rateWhy(cur) : `${cur.disputes} disputes opened (${cur.chargebacks} chargebacks) on ${cur.orders} paid orders this month · Shopify Payments only, PayPal not included · target under 1%` })),
        h('div', { class: 'mini' }, h('div', { class: 'l', text: 'Last month' }), h('div', { class: 'v', text: prev?.disputeRate == null ? '–' : pct(prev.disputeRate) }), h('div', { class: 's', text: prev?.disputeRate == null ? (rateWhy(prev) || '') : `${prev.disputes} disputes on ${prev.orders} orders` })),
        h('div', { class: 'mini' }, h('div', { class: 'l', text: 'Disputes needing a response' }), h('div', { class: 'v', style: waiting.length ? 'color:#ff8f7d' : null, text: cur?.openDisputes ? String(waiting.length) : '–' }), h('div', { class: 's', text: cur?.openDisputes ? `${marked.length ? marked.length + ' evidence added · ' : ''}${open.filter((x) => x.status === 'UNDER_REVIEW').length} under review` : 'needs dispute access' })),
        h('div', { class: 'mini' }, h('div', { class: 'l', text: 'Risky emails waiting' }), h('div', { class: 'v', style: Array.isArray(risk) && risk.some((x) => x.waiting) ? 'color:#ff8f7d' : null, text: Array.isArray(risk) ? String(risk.filter((x) => x.waiting).length) : '–' }), h('div', { class: 's', text: b === 'INN' ? 'dispute, legal or reaction' : 'inbox not connected' }))),
      dlinkSection(b),
      cur?.openDisputes ? section('Open disputes in Shopify', 'Live. Evidence goes in before the due date; log each as a case below with its root cause.', null,
        h('div', { class: 'card scrollx' }, open.length ? h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Order', 'Opened', 'Type', 'Reason', 'Status', 'Evidence due', 'Amount', 'Evidence'].map((x, i) => h('th', { class: i === 6 ? 'num' : null, text: x })))),
          h('tbody', null, open.map((x) => h('tr', null, h('td', null, x.order ? ordLink(x.order) : '–'), h('td', { text: fmtWhen(x.at) }), h('td', { text: lowStatus(x.type) }), h('td', { text: lowStatus(x.reason) }), h('td', null, h('span', { class: 'tag ' + (x.status === 'NEEDS_RESPONSE' ? (evOf(x) ? 'good' : 'bad') : ''), text: x.status === 'NEEDS_RESPONSE' && evOf(x) ? 'evidence added' : lowStatus(x.status) })), h('td', { text: x.due ? fmtDue(String(x.due).slice(0, 10)) : '–' }), h('td', { class: 'num', text: money(x.amount) }), h('td', null, evCell(x)))))) : h('div', { class: 'empty', text: 'No open disputes.' }))) : null,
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
    const b = state.brand, P = state.rateP
    need('rates', P)
    const r = state.shop[b]['rates_' + P], lk = `shop_${b}_rates_${P}`
    const logged = new Map((state.items?.refund || []).map((x) => [x.id, x]))
    const manual = (state.items?.refund || []).filter((x) => !String(x.id).startsWith('shop_') && x.brand === BN[b]).sort((x, y) => String(y.date).localeCompare(x.date))
    const periodSeg = h('span', { class: 'seg' }, [['month', 'This month'], ['last', 'Last month'], ['30', 'Last 30 days']].map(([p, l]) => h('button', { 'aria-pressed': String(P === p), text: l, onclick: () => { state.rateP = p; render() } })))
    const head = [brandBar('Refunds and replacements, live from Shopify', periodSeg), accessNote(b), errBox(lk, 'Could not read Shopify')]
    const f = {}
    const inp = (k, props) => (f[k] = h(props.tag || 'input', props, ...(props.opts || []).map((o) => h('option', { text: o }))))
    const field = (l, k, props) => h('div', { class: 'field' }, h('label', { text: l }), inp(k, props))
    const add = async (ev) => { ev.preventDefault(); await save('refund', { date: f.date.value, brand: BN[b], order: f.order.value, type: f.type.value, amount: f.amount.value, reason: f.reason.value, rule: f.rule.value, by: f.by.value, note: f.note.value }) }
    const form = section('Log one Shopify doesn\'t show', 'PayPal refunds, store credit or anything done outside Shopify, with the reason and matrix rule.', null,
      h('form', { class: 'card form-grid', onsubmit: add }, field('Date', 'date', { type: 'date', value: today(), required: true }), field('Order', 'order', { required: true, placeholder: b === 'SER' ? '#SER…' : '#INN…' }), field('Type', 'type', { tag: 'select', opts: ['Full refund', 'Partial refund', 'Replacement', 'Store credit'] }), field('Amount ($)', 'amount', { type: 'number', step: '0.01' }), field('Reason', 'reason', { tag: 'select', opts: REF_REASONS }), field('Matrix rule', 'rule', { tag: 'select', opts: RULES }), field('Approved by', 'by', { value: 'Khethiwe' }), field('Details', 'note', {}), h('button', { class: 'btn', text: 'Log it' })))
    if (!r || r.notConnected) return h('div', null, ...head, r ? null : h('div', { class: 'empty', text: state.loading[lk] ? `Reading ${BN[b]} refunds from Shopify…` : 'No data yet.' }), form)
    const tag = (x) => logged.get(`shop_${b}_${x.id}`) || {}
    const setTag = (x, patch) => save('refund', { date: dayOf(x.at), brand: BN[b], order: x.order, type: x.full ? 'Full refund' : 'Partial refund', amount: x.amount, note: x.note || '', ...tag(x), ...patch }, `shop_${b}_${x.id}`, true)
    const untagged = r.refunds.filter((x) => !tag(x).rule).length
    const sel = (opts, val, on) => h('select', { class: 'tbtn', onchange: (e) => on(e.target.value) }, h('option', { text: '–', value: '' }), opts.map((o) => h('option', { text: o, selected: o === val })))
    const over = r.refundPlusRate != null && r.refundPlusRate >= 2
    const by = {}; r.refunds.forEach((x) => { const k = tag(x).reason || 'Not tagged yet'; by[k] = (by[k] || 0) + x.amount })
    const e = Object.entries(by).sort((x, y) => y[1] - x[1]); const mx = Math.max(1, ...e.map((x) => x[1]))
    const A = state.access?.[b]
    return h('div', null, ...head,
      h('div', { class: 'kpis section' },
        tile('Refunds + replacements', pct(r.refundPlusRate), `of ${money(r.revenue)} revenue · target under 2%`, over),
        tile('Refunded', money(r.refunded), `${r.refunds.length} refund${r.refunds.length === 1 ? '' : 's'} in Shopify · ${pct(r.refundRate)} of revenue`),
        tile('Replacements', String(r.replacements.length), `${money(r.replValue)} at list price`),
        tile('Paid orders', String(r.orders), `${r.label.toLowerCase()} · ${money(r.orders ? r.revenue / r.orders : 0)} average`)),
      h('div', { class: 'note', text: `${r.label}, ${r.from}${r.to ? ' to ' + r.to : ' to today'} (${r.zone}). Revenue is the order totals of paid orders placed in the period; replacements are $0 or replacement-tagged orders, valued at the items' list price. Checked ${fmtWhen(r.checkedAt)}.${A?.missing?.includes('read_all_orders') ? ' Refunds on orders placed more than 60 days ago are not visible until the app has read_all_orders.' : ''}${r.complete ? '' : ' Shopify returned more than this page reads at once, so totals may be low.'}` }),
      section('Every refund in Shopify', untagged ? `${untagged} still need a matrix rule. Tag each one: this is the refund log for the SOP and the 2% check.` : 'All tagged with a matrix rule.', null,
        h('div', { class: 'card scrollx' }, r.refunds.length ? h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Date', 'Order', 'Customer', 'Amount', 'What', 'Matrix rule', 'Reason', 'Approved by'].map((x, i) => h('th', { class: i === 3 ? 'num' : null, text: x })))),
          h('tbody', null, r.refunds.map((x) => { const t = tag(x); return h('tr', { class: t.rule ? null : 'untagged' },
            h('td', { text: fmtWhen(x.at) }), h('td', null, ordLink(x.order)), h('td', { text: x.customer || '–' }), h('td', { class: 'num', text: money(x.amount) + (x.full ? ' (full)' : '') }),
            h('td', { text: [x.items, x.note].filter(Boolean).join(' · ') || '–' }),
            h('td', null, sel(RULES, t.rule, (v) => setTag(x, { rule: v }))), h('td', null, sel(REF_REASONS, t.reason, (v) => setTag(x, { reason: v }))),
            h('td', null, h('input', { value: t.by || '', placeholder: 'who', style: 'width:96px;border:1px solid var(--line);border-radius:8px;padding:4px 8px;background:var(--surface)', onchange: (ev) => setTag(x, { by: ev.target.value }) }))) }))) : h('div', { class: 'empty', text: 'No refunds in Shopify in this period.' }))),
      h('div', { class: 'grid section' },
        h('div', { class: 'card c4' }, h('h3', { text: 'Refunded by reason' }), e.length ? h('div', { class: 'hbars', style: 'margin-top:10px' }, e.map(([k, v]) => h('div', { class: 'hbar' }, h('span', { class: 'n', title: k, text: k }), h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${(v / mx) * 100}%` })), h('span', { class: 'v', text: money(v) })))) : h('div', { class: 'empty', text: 'Nothing yet.' })),
        h('div', { class: 'card c8 scrollx' }, h('h3', { text: 'Replacements in Shopify' }), r.replacements.length ? h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Date', 'Order', 'Items', 'Value'].map((x, i) => h('th', { class: i === 3 ? 'num' : null, text: x })))), h('tbody', null, r.replacements.map((x) => h('tr', null, h('td', { text: fmtWhen(x.at) }), h('td', null, ordLink(x.name)), h('td', { text: x.items }), h('td', { class: 'num', text: money(x.value) }))))) : h('div', { class: 'empty', text: 'No replacement orders in this period.' }))),
      form,
      manual.length ? section('Logged by hand', null, null, h('div', { class: 'card scrollx' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Date', 'Order', 'Type', 'Reason', 'Rule', 'By', 'Amount'].map((x, i) => h('th', { class: i === 6 ? 'num' : null, text: x })))), h('tbody', null, manual.map((x) => h('tr', null, h('td', { text: x.date }), h('td', { text: x.order }), h('td', { text: x.type }), h('td', { text: x.reason }), h('td', { text: x.rule }), h('td', { text: x.by }), h('td', { class: 'num', text: money(x.amount) }))))))) : null,
      h('div', { class: 'row-actions' }, h('button', { class: 'btn ghost sm', text: 'Download refund log (CSV)', onclick: () => download(`refund-log-${b}.csv`, [['Date', 'Brand', 'Order', 'Type', 'Amount', 'Reason', 'Matrix rule', 'Approved by', 'Details'], ...r.refunds.map((x) => { const t = tag(x); return [dayOf(x.at), BN[b], x.order, x.full ? 'Full refund' : 'Partial refund', x.amount, t.reason, t.rule, t.by, [x.items, x.note].filter(Boolean).join(' · ')] }), ...manual.map((x) => [x.date, x.brand, x.order, x.type, x.amount, x.reason, x.rule, x.by, x.note])]) })))
  }

  // ---------- Offers ----------
  function offersView() {
    const b = state.brand
    need('offers')
    const d = state.shop[b].offers, lk = `shop_${b}_offers`
    const os = (state.items?.offer || []).filter((o) => o.brand === BN[b]).sort((x, y) => String(x.start).localeCompare(y.start))
    const name = h('input', { required: true, placeholder: 'e.g. New Year offer' }), start = h('input', { type: 'date', required: true }), end = h('input', { type: 'date', required: true })
    const add = async (e) => { e.preventDefault(); await save('offer', { name: name.value, brand: BN[b], start: start.value, end: end.value, checklist: {} }) }
    const field = (l, el) => h('div', { class: 'field' }, h('label', { text: l }), el)
    const live = d?.offers || []
    const when = (x) => `${x.startsAt ? fmtWhen(x.startsAt) : '–'} to ${x.endsAt ? fmtWhen(x.endsAt) : 'no end date'}`
    return h('div', null, brandBar('Offers', d?.checkedAt ? h('span', null, `Checked ${fmtWhen(d.checkedAt)} `, h('button', { class: 'btn ghost sm', text: state.loading[lk] ? 'Checking…' : 'Check now', disabled: !!state.loading[lk], onclick: () => loadShop('offers', b, true) })) : null), accessNote(b), errBox(lk, 'Could not read Shopify discounts'),
      section(`Live in ${BN[b]} Shopify now`, 'Every active or scheduled discount: codes, automatic discounts and app discounts such as Kaching bundles.', null,
        h('div', { class: 'card scrollx' }, !d || d.notConnected ? h('div', { class: 'empty', text: !d && state.loading[lk] ? 'Reading discounts from Shopify…' : `Needs ${BN[b]} Shopify access (see above).` })
          : live.length ? h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Offer', 'Type', 'Code', 'What it gives', 'Runs', 'Used', ''].map((x) => h('th', { text: x })))),
            h('tbody', null, live.map((x) => h('tr', null, h('td', null, h('b', { text: x.title }), ' ', h('span', { class: 'tag ' + (x.status === 'ACTIVE' ? 'good' : ''), text: x.status === 'ACTIVE' ? 'live' : 'scheduled' })), h('td', { text: x.app ? `App: ${x.app}` : x.type }), h('td', { class: 'mono', text: x.codes.join(', ') || '–' }), h('td', { text: x.summary || '–' }), h('td', { text: when(x) }), h('td', { text: x.used == null ? '–' : String(x.used) }), h('td', null, ext(x.link, 'Open', 'tbtn'))))))
          : h('div', { class: 'empty', text: 'No active or scheduled discounts.' }))),
      section('Planned offers', 'Ready 7 days before the start. Red: starts within 7 days and something is not done.', null,
        os.length ? h('div', { class: 'grid' }, os.map((o) => {
          const ck = o.checklist || {}, n = CHECK.filter(([k]) => ck[k]).length, p = Math.round((n / CHECK.length) * 100)
          const ds = o.start ? dayDiff(o.start) : null, de = o.end ? dayDiff(o.end) : null
          const risk = ds != null && ds >= 0 && ds <= 7 && p < 100
          return h('div', { class: 'card c4 offer' + (risk ? ' risk' : '') }, h('div', { class: 'card-head', style: 'margin:0' }, h('div', null, h('h3', { style: 'color:var(--ink);font-size:15px', text: o.name }), h('div', { class: 'hint', text: `${fmtDue(o.start)} to ${fmtDue(o.end)}` })), h('span', { class: 'tag ' + (de != null && de < 0 ? '' : ds != null && ds <= 0 ? 'good' : risk ? 'bad' : ''), text: de != null && de < 0 ? 'Ended' : ds != null && ds <= 0 ? 'Live' : `In ${ds} days` })),
            h('div', { class: 'bar' }, h('i', { style: `width:${p}%` })), h('div', { class: 'note', style: 'margin:0', text: `${p}% ready` }),
            CHECK.map(([k, l]) => h('label', null, h('input', { type: 'checkbox', checked: !!ck[k], onchange: (e) => save('offer', { checklist: { ...ck, [k]: e.target.checked } }, o.id, true) }), l)))
        })) : h('div', { class: 'card empty', text: `No ${BN[b]} offers planned. Add the next one with its start and end dates.` })),
      section(`Add a ${BN[b]} offer`, 'Start and end dates go on the calendar as reminders too: ask in the Claude session.', null, h('form', { class: 'card form-grid', onsubmit: add }, field('Offer', name), field('Starts', start), field('Ends (switch off)', end), h('button', { class: 'btn', text: 'Add offer' }))))
  }

  // ---------- Numbers ----------
  function numbersView() {
    const b = state.brand
    need('rates', 'month')
    const cur = state.shop[b].rates_month, r = null
    const live = { dispute: cur?.disputeRate != null ? pct(cur.disputeRate) : cur?.disputesError ? 'needs access' : null, refpct: cur?.refundPlusRate != null ? pct(cur.refundPlusRate) : null, aov: cur?.orders ? money(cur.revenue / cur.orders) : null }
    const nid = (k) => (b === 'INN' || k === 'soft' ? 'num_' + k : `num_${b}_${k}`)
    const by = Object.fromEntries((state.items?.number || []).map((n) => [n.id, n]))
    const un = tasks().filter((t) => t.area === 'Unowned SOP')
    return h('div', null,
      brandBar('Numbers'),
      section(`Calvin\'s numbers · ${BN[b]}`, 'Live from Shopify where it can be read (this month); type the rest in every Friday before the call.', null,
        h('div', { class: 'card scrollx' }, h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Number', 'Target', 'Live (this month)', 'Your figure', 'As of'].map((x) => h('th', { text: x })))),
          h('tbody', null, NUMS_BY[b].map(([k, l, t]) => { const n = by[nid(k)] || {}; return h('tr', null, h('td', null, h('b', { text: l })), h('td', { class: 'mono', text: t }), h('td', { text: live[k] || '–' }), h('td', null, h('input', { value: n.value || '', placeholder: '–', style: 'width:110px;border:1px solid var(--line);border-radius:8px;padding:4px 8px;background:var(--surface)', onchange: (e) => save('number', { value: e.target.value, asOf: today() }, nid(k)) })), h('td', null, n.asOf ? h('span', { class: 'tag' + (dayDiff(n.asOf) < -7 ? ' warn' : ''), text: fmtDue(n.asOf) }) : h('span', { class: 'muted', text: 'not set' }))) })))),
        r?.error ? h('div', { class: 'note', text: r.error }) : null),
      section('Written as yours, but nobody is doing them', 'Each one now has a date. Tick them off in Deadlines.', null,
        h('div', { class: 'card' }, UNOWNED.map((u) => { const t = un.find((x) => x.title === u); return h('div', { class: 'task tagged' + (t && t.status !== 'done' && t.due && dayDiff(t.due) < 0 ? ' late' : '') }, h('span', { class: 'tag ' + (t?.status === 'done' ? 'good' : t ? '' : 'warn'), text: t?.status === 'done' ? 'Covered' : t ? 'Dated' : 'No date' }), h('div', { class: 't', text: u }), h('div', { class: 'due', text: t ? fmtDue(t.due) : '' })) }))))
  }

  boot()
})()
