/* Innaderm Ops dashboard. Plain JS, no build step. Talks to /api/innaderm/*.
   Everything data-driven is inserted with textContent / createElement so a
   product name or ClickUp task title can never become markup. */
;(() => {
  'use strict'

  const API = '/api/innaderm'
  const LS_TOKEN = 'innaderm.token'
  const LS_DAYS = 'innaderm.days'
  const LS_THEME = 'innaderm.theme'
  const LS_VIEW = 'innaderm.view'
  const PERIODS = [7, 14, 30, 60, 90]
  const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)']
  const params = new URLSearchParams(location.search)
  const DEMO = params.get('demo') === '1'
  // Shared case link (/case/<token>): the Support board's ticket view for one
  // customer, no login, for Calvin. /case/demo shows made-up data.
  const CASE = (location.pathname.match(/^\/case\/([A-Za-z0-9_-]{43}|demo)\/?$/) || [])[1] || null
  const LS_MERGE = 'inn.board.merge'

  const state = {
    token: safeGet(LS_TOKEN),
    mergeCustomers: safeGet(LS_MERGE) !== 'off',
    me: null,
    days: PERIODS.includes(Number(safeGet(LS_DAYS))) ? Number(safeGet(LS_DAYS)) : 7,
    data: null,
    loading: false,
    error: null,
    scaleDays: null,
    tables: {},
    syncing: false,
    drawer: false,
    keys: null,
    newKey: null,
    view: ['ops', 'cs', 'board', 'matrix', 'serentia'].includes(params.get('tab')) ? params.get('tab') : ['cs', 'board', 'matrix', 'serentia'].includes(safeGet(LS_VIEW)) ? safeGet(LS_VIEW) : 'ops',
    board: null,
    boardLoading: false,
    boardError: null,
    cs: null,
    csLoading: false,
    csError: null,
  }

  function safeGet(k) { try { return localStorage.getItem(k) } catch { return null } }
  function safeSet(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch {} }

  // ---------- tiny DOM helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel)
  function h(tag, props, ...kids) {
    const el = document.createElement(tag)
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue
      if (k === 'class') el.className = v
      else if (k === 'text') el.textContent = v
      else if (k === 'html') el.innerHTML = v // only ever static markup from this file
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
      else if (k === 'style') el.style.cssText = v
      else el.setAttribute(k, v === true ? '' : v)
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)))
    }
    return el
  }
  const svgNS = 'http://www.w3.org/2000/svg'
  function s(tag, attrs, ...kids) {
    const el = document.createElementNS(svgNS, tag)
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null) continue
      if (k === 'text') el.textContent = v
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
      else el.setAttribute(k, v)
    }
    for (const kid of kids.flat()) if (kid) el.append(kid)
    return el
  }

  // ---------- formatting ----------
  const fmtInt = (n) => (n == null || !isFinite(n) ? '–' : Math.round(n).toLocaleString('en-US'))
  const fmtCompact = (n) => {
    if (n == null || !isFinite(n)) return '–'
    const a = Math.abs(n)
    if (a >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M'
    if (a >= 1e4) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K'
    return Math.round(n).toLocaleString('en-US')
  }
  const fmt1 = (n) => (n == null || !isFinite(n) ? '–' : (Math.round(n * 10) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 }))
  const fmtMoney = (n) => (n == null ? '–' : '$' + Math.round(n).toLocaleString('en-US'))
  const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '–')
  const fmtDateLong = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '–')
  const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '–')
  // Time today, otherwise day + time, so a sync that stopped days ago never looks current.
  const fmtWhen = (d) => { if (!d) return '–'; const x = new Date(d); return x.toDateString() === new Date().toDateString() ? fmtTime(x) : x.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }
  const gmailStale = (at) => !!at && Date.now() - new Date(at).getTime() > 60 * 60e3
  const hours = (hrs) => (hrs == null ? '–' : hrs < 48 ? fmt1(hrs) + ' h' : fmt1(hrs / 24) + ' d')
  const addDays = (n) => new Date(Date.now() + n * 86400e3)
  const dayLabel = (iso) => { const d = new Date(iso + 'T00:00:00Z'); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) }
  const pct = (a, b) => (b ? Math.round(((a - b) / b) * 100) : null)
  const inDays = (dt) => { const n = Math.round((dt - Date.now()) / 86400e3); return n < 0 ? 'overdue' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `${n} days from now` }

  function delta(cur, prev, { upGood = true, suffix = '%' } = {}) {
    if (cur == null || prev == null || !prev) return h('div', { class: 'delta' }, h('span', { class: 'flat', text: 'no prior period' }))
    const p = pct(cur, prev)
    const dir = p > 0 ? 'up' : p < 0 ? 'down' : 'flat'
    const good = dir === 'flat' ? 'flat' : (dir === 'up') === upGood ? 'up' : 'down'
    const arrow = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '•'
    return h('div', { class: 'delta' }, h('span', { class: good, text: `${arrow} ${Math.abs(p)}${suffix}` }), h('span', { class: 'muted', text: `vs prior ${state.days}d` }))
  }

  // ---------- API ----------
  async function api(path, opts = {}) {
    const headers = { Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) }
    if (state.token) headers.Authorization = 'Bearer ' + state.token
    const r = await fetch(path.startsWith('/api/') ? path : API + path, { ...opts, headers, credentials: 'include', body: opts.body ? JSON.stringify(opts.body) : undefined })
    let json = null
    try { json = await r.json() } catch { json = null }
    if (r.status === 401) { state.token = null; safeSet(LS_TOKEN, null); state.me = null; render(); throw new Error('Signed out') }
    if (!r.ok) throw new Error(json?.error || `HTTP ${r.status}`)
    return json
  }

  async function boot() {
    applyTheme()
    if (CASE) return bootCase()
    if (DEMO) { state.me = { name: 'Demo viewer', role: 'admin' }; state.data = demoData(); state.cs = demoCs(); state.board = demoBoard(); state.board.reasonStats = localReasonStats(state.board); state.ser = demoSerentia(); render(); return }
    if (state.token || document.cookie.includes('inn_session')) {
      try { state.me = await api('/auth/me') } catch { state.me = null }
    }
    render()
    if (state.me) load()
  }

  // Support keys (e.g. Kashif) see only the Support board and Refund matrix.
  const ROLE_LABELS = { admin: 'Admin', viewer: 'Viewer', support: 'Customer support' }
  const roleLabel = (r) => ROLE_LABELS[r] || r
  const ALL_TABS = [['ops', 'Operations'], ['cs', 'CS metrics'], ['board', 'Support board'], ['matrix', 'Refund matrix'], ['serentia', 'Serentia stock']]
  const tabsFor = (me) => (me?.role === 'support' ? ALL_TABS.filter(([v]) => v === 'board' || v === 'matrix') : ALL_TABS)
  function fixView() {
    if (state.me && !tabsFor(state.me).some(([v]) => v === state.view)) { state.view = 'board'; safeSet(LS_VIEW, 'board') }
  }

  async function load() {
    fixView()
    if (state.view === 'cs') return loadCs()
    if (state.view === 'board') return loadBoard()
    if (state.view === 'matrix') return render()
    if (state.view === 'serentia') return loadSerentia()
    if (DEMO) { state.data = demoData(); render(); return }
    state.loading = true; state.error = null; render()
    try {
      state.data = await api(`/overview?days=${state.days}`)
      state.loading = false
      render()
      maybeSync()
    } catch (e) {
      state.loading = false; state.error = e.message; render()
    }
  }

  // Keep pulling Shopify history until the backfill is complete, then refresh.
  async function maybeSync(force) {
    const sh = state.data?.integrations?.shopify
    if (!sh?.configured || state.syncing) return
    const st = sh.sync || {}
    const stale = !st.lastRunAt || Date.now() - new Date(st.lastRunAt).getTime() > 10 * 60e3
    // The refund/dispute history walks after the orders; keep going until it is done.
    const k = state.data?.kpi?.sync
    if (!force && st.backfilled && !stale && (k?.complete || k?.error)) return
    state.syncing = true; render()
    try {
      for (let i = 0; i < 12; i++) {
        const r = await api('/sync', { method: 'POST' })
        if (r.complete || r.error) break
      }
      state.data = await api(`/overview?days=${state.days}`)
    } catch (e) { state.error = e.message }
    state.syncing = false; render()
  }

  // ---------- theme ----------
  function applyTheme() {
    const t = safeGet(LS_THEME)
    if (t === 'dark' || t === 'light') document.documentElement.setAttribute('data-theme', t)
    else document.documentElement.removeAttribute('data-theme')
  }
  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    const next = cur === 'dark' ? 'light' : 'dark'
    safeSet(LS_THEME, next); applyTheme()
  }

  // ---------- model: the reorder maths ----------
  // Daily demand curve for the next `horizon` days: committed renewals spread
  // over 30 days + new orders at run rate, which grow scale_pct/day for N days
  // (the ad-scaling scenario) and then hold at the scaled level.
  const HORIZON = 365 // days the forecast looks ahead; cover at this value means "more than a year"
  const MAX_SCALE = 14 // longest scale run checked
  function demandCurve(d, N, horizon = HORIZON) {
    const S = d.settings
    const B = d.runRate?.newUnitsPerDay || 0
    const g = (S.scale_pct || 0) / 100
    const R = (d.renewals?.units || 0) / 30
    const out = []
    let level = B
    for (let k = 1; k <= horizon; k++) {
      if (k <= N) level = B * Math.pow(1 + g, k)
      out.push(level + (k <= 30 ? R : R)) // renewals assumed to continue at the same monthly cadence
    }
    return out
  }
  // `arrivals` are pending batches ({ day, units }): units become sellable on
  // that day, so cover is the first day stock actually runs out.
  function daysOfCover(onHand, curve, arrivals = []) {
    if (onHand == null) return null
    let left = onHand
    for (let i = 0; i < curve.length; i++) {
      for (const a of arrivals) if (a.day === i + 1) left += a.units || 0
      if (curve[i] <= 0) continue
      if (left <= curve[i]) return i + left / curve[i]
      left -= curve[i]
    }
    return curve.length
  }
  function sum(arr, n) { let t = 0; for (let i = 0; i < Math.min(n, arr.length); i++) t += arr[i]; return t }

  function decide(d, N) {
    const S = d.settings
    const curve = demandCurve(d, N)
    const base = demandCurve(d, 0)
    const backlog = d.fulfilment?.unfulfilled?.units || 0
    const finishedRaw = d.inventory.finished.units
    const finished = finishedRaw == null ? null : Math.max(0, finishedRaw - backlog)
    const packaging = d.inventory.packaging.units
    const perUnit = S.packaging_per_unit ?? 1
    const safety = S.safety_days ?? 7
    const need30 = { committed: d.renewals?.units || 0, baseline: sum(base, 30) - (d.renewals?.units || 0), scaled: sum(curve, 30) - sum(base, 30) }
    need30.total = need30.committed + need30.baseline + need30.scaled

    // Units a day selling right now (new orders + renewals, no scaling). With
    // no sales measured, cover is unknowable, not "a year": every figure that
    // divides by demand is withheld instead of showing the horizon.
    const sellPerDay = sum(base, 30) / 30
    const noSales = !!d.runRate && !(sellPerDay > 0)
    // Pending finished goods with a date (given or estimated from the bags'
    // ETA) count from the day they land, as in the stock plan below, so the
    // headline and the plan agree.
    const pending = finished == null ? [] : planArrivals(d).finished.filter((x) => x.day != null)
    const coverF = noSales ? null : daysOfCover(finished, curve, pending)
    const coverF0 = noSales ? null : daysOfCover(finished, base, pending)
    const coverP = noSales || packaging == null || !perUnit ? null : daysOfCover(packaging / perUnit, curve)
    const capped = coverF != null && coverF >= HORIZON

    // How much finished stock the next order should be: demand through the
    // lead time plus 30 days of cover and the safety buffer, less what is here.
    const leadP = S.lead_packaging
    // Packaging counts as "on hand" when it covers most of a month of baseline
    // demand - judged on the no-scale curve so the baseline verdict does not
    // move when the slider does.
    const packagingOk = packaging != null && perUnit > 0 && (packaging / perUnit) >= 0.8 * sum(base, 30)
    const leadF = packagingOk ? S.lead_finished_with_packaging : S.lead_finished_without_packaging
    const horizonF = Math.ceil(leadF + 30 + safety)
    const landing = pending.filter((x) => x.day <= horizonF).reduce((a, x) => a + (x.units || 0), 0)
    let orderFinished = Math.max(0, Math.ceil(sum(curve, horizonF) - (finished ?? 0) - landing))
    if (S.moq_finished) orderFinished = orderFinished > 0 ? Math.max(S.moq_finished, orderFinished) : 0
    let orderPackaging = packaging == null ? null : Math.max(0, Math.ceil(orderFinished * perUnit + sum(curve, leadP ? leadP + safety : 30) * perUnit - packaging))
    if (orderPackaging != null && S.moq_packaging) orderPackaging = orderPackaging > 0 ? Math.max(S.moq_packaging, orderPackaging) : 0

    // Past the horizon there is no reorder date to give, only "not this year".
    const orderFinishedBy = coverF == null || capped ? null : addDays(Math.floor(coverF - leadF - safety))
    const orderPackagingBy = coverP == null || coverP >= HORIZON || leadP == null ? null : addDays(Math.floor(coverP - leadP - safety))

    // The one answer he will use: is stock selling out faster than a new
    // batch can land?
    const rate = `Selling ~${fmt1(sellPerDay)} units/day now.`
    const restock = `${leadF}-day restock + ${safety}-day buffer`
    let verdict = 'unknown', reason = ''
    if (finished == null || !d.runRate) {
      reason = finished == null ? 'Finished-goods on hand is not known yet. Connect Shopify inventory or enter a count in Settings.' : 'No order history yet - the run rate is still syncing.'
    } else if (noSales) {
      // Orders sync oldest first, so recent sales land last: until the
      // backfill completes, zero demand means "still loading", not "no sales".
      const sync = d.integrations?.shopify?.sync
      reason = !sync?.backfilled
        ? `Shopify orders are still loading${sync?.orders ? ` (${fmtInt(sync.orders)} so far, oldest first)` : ''}, so the last ${S.baseline_days} days of sales are not in yet. Days of cover appears once they are.`
        : `No sales in the last ${S.baseline_days} days, so there is no sell rate to measure stock against.`
    } else if (coverF0 < leadF + safety) {
      verdict = 'no'
      reason = `${rate} That is faster than we can restock: finished goods run out in ${fmt1(coverF0)} days without scaling, inside the ${restock}${packagingOk ? '' : ' (no packaging on hand)'}. Order now, do not scale.`
    } else if (coverF < leadF + safety) {
      verdict = 'no'
      reason = `${rate} Scaling ${N} day${N === 1 ? '' : 's'} at ${S.scale_pct}%/day empties finished goods in ${fmt1(coverF)} days, inside the ${restock}. Stock would run out around ${fmtDate(addDays(coverF))}.`
    } else {
      verdict = 'yes'
      reason = `${rate} Under the ${N}-day scale, finished goods last ${capped ? 'more than a year' : fmt1(coverF) + ' days'}, ${capped ? 'well' : fmt1(coverF - leadF - safety) + ' days'} past the ${restock}.${packagingOk ? '' : ' Packaging is the constraint: without it the lead time is ' + S.lead_finished_without_packaging + ' days.'}`
    }
    // Largest N that still clears the lead time.
    let maxN = null
    if (finished != null && d.runRate && !noSales) {
      maxN = 0
      for (let n = 0; n <= MAX_SCALE; n++) { if (daysOfCover(finished, demandCurve(d, n), pending) >= leadF + safety) maxN = n; else break }
    }
    if (pending.length && verdict !== 'unknown') reason += ` Counts ${pending.map((x) => `${fmtInt(x.units)} ${x.estimated ? 'estimated ' : ''}arriving ${fmtDate(new Date(x.eta + 'T00:00:00'))}`).join(' and ')}.`
    const maxNLabel = maxN == null ? null : `${maxN}${maxN === MAX_SCALE ? '+' : ''} day${maxN === 1 ? '' : 's'}`
    const stockout = coverF == null || capped ? null : addDays(coverF)
    const coverLabel = coverF == null ? '–' : capped ? `${HORIZON}+` : fmt1(coverF)
    return { curve, base, backlog, finished, finishedRaw, packaging, perUnit, safety, need30, sellPerDay, noSales, capped, coverLabel, coverF, coverF0, coverP, leadF, leadP, packagingOk, orderFinished, orderPackaging, orderFinishedBy, orderPackagingBy, verdict, reason, maxN, maxNLabel, stockout }
  }

  // ---------- stock plan: day-by-day projection including pending stock ----------
  // Free stock today (on hand minus units owed to unfulfilled orders), minus
  // daily demand, plus each pending batch on its expected date. A batch that
  // is waiting for bags gets an estimated date: the bags' ETA + the
  // with-packaging lead time. Bags themselves never become sellable stock;
  // they only decide how fast the next production run can be.
  const PLAN_DAYS = 150
  const dayStart = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t.getTime() }
  const dayIdx = (iso) => Math.max(1, Math.round((new Date(iso + 'T00:00:00').getTime() - dayStart()) / 86400e3))
  const fmtDayY = (dt) => (dt ? new Date(dt).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '–')
  const ceil100 = (n) => Math.ceil(n / 100) * 100

  function planArrivals(d) {
    const S = d.settings
    const pend = (Array.isArray(S.inbound_stock) ? S.inbound_stock : []).filter((x) => x.status !== 'received')
    const bags = pend.filter((x) => x.item === 'packaging')
    const bagsEta = bags.map((x) => x.eta).filter(Boolean).sort()[0] || null
    const leadW = S.lead_finished_with_packaging ?? 10
    const out = []
    for (const x of pend.filter((x) => x.item === 'finished')) {
      let eta = x.eta, estimated = false
      if (!eta && bagsEta) { const t = new Date(bagsEta + 'T00:00:00'); t.setDate(t.getDate() + leadW); eta = t.toISOString().slice(0, 10); estimated = true }
      out.push({ ...x, eta, estimated, day: eta ? dayIdx(eta) : null })
    }
    out.sort((a, b) => (a.day ?? 1e9) - (b.day ?? 1e9))
    // Bags still free after the batches already waiting for them are made.
    const bagUnits = bags.reduce((a, x) => a + (x.units || 0), 0)
    const perUnit = S.packaging_per_unit ?? 1
    const bagsReserved = out.filter((x) => x.status === 'waiting_packaging').reduce((a, x) => a + (x.units || 0) * perUnit, 0)
    return { finished: out, bags, bagsEta, bagUnits, bagsSpare: Math.max(0, bagUnits + (d.inventory.packaging.units || 0) - bagsReserved), bagsOnHandKnown: d.inventory.packaging.units != null }
  }

  // Walk the days: stock level, first day it hits zero, and how short each batch arrives.
  function simulate(start, curve, arrivals) {
    let stock = start, outDay = null
    const events = []
    for (let k = 1; k <= Math.min(PLAN_DAYS, curve.length); k++) {
      for (const a of arrivals) if (a.day === k) { events.push({ k, a, before: stock }); stock += a.units || 0 }
      stock -= curve[k - 1]
      if (outDay == null && stock < 0) outDay = k - 1 + (stock + curve[k - 1]) / curve[k - 1]
    }
    return { outDay, events, end: stock }
  }

  function stockPlan(d, dec, N) {
    if (dec.finished == null || dec.noSales || !d.runRate) return null
    const S = d.settings
    const arr = planArrivals(d)
    const dated = arr.finished.filter((x) => x.day != null)
    const safety = S.safety_days ?? 7
    const perUnit = S.packaging_per_unit ?? 1
    const leadW = S.lead_finished_with_packaging ?? 10
    const leadWo = S.lead_finished_without_packaging ?? 22
    const scen = (curve, label) => {
      const sim = simulate(dec.finished, curve, dated)
      const out = sim.outDay
      // Gaps: a batch that lands after stock already hit zero.
      const late = sim.events.filter((e) => e.before < 0).map((e) => ({ a: e.a, short: Math.round(-e.before) }))
      // Next order: must land `safety` days before the run-out, and cover 30 days + safety after landing.
      let next = null
      if (out != null) {
        const landBy = Math.max(0, out - safety)
        const bagsOk = arr.bagsSpare > 0
        const needDays = (from) => sum(curve.slice(Math.floor(from)), 30 + safety)
        let qty = ceil100(Math.max(0, needDays(landBy)))
        if (S.moq_finished) qty = Math.max(S.moq_finished, qty)
        const bagsNeeded = Math.ceil(qty * perUnit)
        const lead = bagsOk && arr.bagsSpare >= bagsNeeded ? leadW : leadWo
        const orderBy = landBy - lead
        const bagShort = Math.max(0, bagsNeeded - arr.bagsSpare)
        next = { landBy, orderBy, lead, qty, bagsNeeded, bagShort, bagsOrderBy: S.lead_packaging != null ? orderBy - S.lead_packaging : null, lateByDays: orderBy < 0 ? Math.ceil(-orderBy) : 0 }
      }
      return { label, curve, sim, out, late, next, perDay: sum(curve, 30) / 30 }
    }
    const steady = scen(dec.base, 'No scaling')
    const scaled = N > 0 ? scen(dec.curve, `Scale ${N} day${N === 1 ? '' : 's'} at ${S.scale_pct}%/day`) : null
    // How many scale days the plan can take without running out before an order placed today could land.
    let maxN = 0
    const guard = leadW + safety
    for (let n = 0; n <= MAX_SCALE; n++) {
      const sim = simulate(dec.finished, demandCurve(d, n), dated)
      if (sim.outDay == null || sim.outDay >= guard) maxN = n; else break
    }
    return { arr, steady, scaled, maxN, guard, safety, leadW, leadWo }
  }

  function planSection(d, dec) {
    const N = state.scaleDays
    const P = stockPlan(d, dec, N)
    const sec = h('section', { class: 'section plan' }, h('div', { class: 'sec-head' }, h('h2', { text: 'Stock plan' }), h('span', { class: 'why', text: 'Is what is on order enough, and arriving in time? What to order next, and by when. Includes pending stock at its expected date.' })))
    if (!P) { sec.append(h('div', { class: 'setup' }, h('p', { text: dec.reason || 'Needs a finished-goods count and sales history.' }))); return sec }
    const S = d.settings
    const day = (k) => addDays(k)
    const A = P.arr
    const one = (sc) => {
      const pending = A.finished.reduce((a, x) => a + (x.units || 0), 0)
      const lines = []
      lines.push(h('p', null, h('b', { text: `${fmtInt(dec.finished)} free units today` }), ` (${fmtInt(dec.finishedRaw)} on hand, ${fmtInt(dec.backlog)} already owed to unfulfilled orders). Selling about `, h('b', { text: `${fmtInt(sc.perDay)} a day` }), ` on average over the next 30 days.`))
      if (pending) lines.push(h('p', null, `Pending: ${A.finished.map((x) => `${fmtInt(x.units)} ${x.day != null ? `${x.estimated ? 'estimated ' : ''}on ${fmtDayY(new Date(x.eta + 'T00:00:00'))}` : '(no date yet)'}`).join(' + ')}.`))
      const enough = sc.out == null
      const verdict = enough ? ['good', `Enough for the next ${PLAN_DAYS} days.`]
        : sc.late.length ? ['bad', `Not enough in time: stock runs out before a batch lands.`]
        : ['warn', `Pending stock arrives in time, but runs out on ${fmtDayY(day(sc.out))}.`]
      lines.unshift(h('div', { class: 'pverdict ' + verdict[0], text: verdict[1] }))
      for (const g of sc.late) lines.push(h('p', { class: 'bad-t' }, `Out of stock before the ${fmtInt(g.a.units)} batch lands on ${fmtDayY(new Date(g.a.eta + 'T00:00:00'))}: about ${fmtInt(g.short)} orders would wait. Push Zendrop/Ava for an earlier date, or slow ads until it lands.`))
      if (sc.out != null) lines.push(h('p', null, 'With everything pending, stock lasts until ', h('b', { text: fmtDayY(day(sc.out)) }), ` (${fmt1(sc.out)} days).`))
      const nx = sc.next
      if (nx) {
        const orderDate = nx.orderBy <= 0 ? 'today' : fmtDayY(day(nx.orderBy))
        lines.push(h('div', { class: 'pnext' },
          h('div', { class: 'lbl', text: 'Next order' }),
          h('p', null, h('b', { text: `${fmtInt(nx.qty)} finished units` }), nx.orderBy <= 0 ? ', ordered ' : ', ordered by ', h('b', { class: nx.orderBy <= 0 ? 'bad-t' : '', text: orderDate }), `, to land by ${fmtDayY(day(nx.landBy))} (${nx.lead}-day lead ${nx.lead === P.leadW ? 'with bags ready' : 'because bags are not ready'}).`, nx.lateByDays ? h('span', { class: 'bad-t', text: ` That date has passed: ordered today it lands ${nx.lateByDays} day${nx.lateByDays === 1 ? '' : 's'} later than it should.` }) : null),
          h('p', { class: 'muted', text: `Quantity covers 30 days + ${P.safety} days safety after it lands, at the demand above${S.moq_finished ? `, MOQ ${fmtInt(S.moq_finished)}` : ''}.` }),
          h('p', null, h('b', { text: 'Bags: ' }), nx.bagShort
            ? `the order needs ${fmtInt(nx.bagsNeeded)} bags and about ${fmtInt(A.bagsSpare)} will be spare after the waiting batch, so order `
            : `the order needs ${fmtInt(nx.bagsNeeded)} bags and about ${fmtInt(A.bagsSpare)} will be spare after the waiting batch: enough, no bag order needed.`,
            nx.bagShort ? h('b', { text: `${fmtInt(ceil100(nx.bagShort))} more bags` }) : null,
            nx.bagShort ? (nx.bagsOrderBy != null ? ` by ${nx.bagsOrderBy <= 0 ? 'today' : fmtDayY(day(nx.bagsOrderBy))} (${S.lead_packaging}-day bag lead time).` : '. Set the bag lead time in Settings to get an order-by date.') : null,
            A.bagsOnHandKnown ? null : h('span', { class: 'muted', text: ' (Bags already at the factory are not counted: enter them in Settings.)' })),
          nx.bagShort && A.bagsSpare > 0 ? h('p', null, h('b', { text: 'Faster option: ' }), `split it. Make ${fmtInt(Math.floor(A.bagsSpare / (S.packaging_per_unit ?? 1)))} units with the spare bags on the ${P.leadW}-day lead (order by ${nx.landBy - P.leadW <= 0 ? 'today' : fmtDayY(day(nx.landBy - P.leadW))}), and the remaining ${fmtInt(Math.max(0, nx.qty - Math.floor(A.bagsSpare / (S.packaging_per_unit ?? 1))))} once the new bags are in.`) : null))
      }
      return h('div', { class: 'card pcol' }, h('h3', { text: sc.label }), ...lines)
    }
    // At a glance: six cards for the scenario on the scale slider, one line of deliveries.
    const sc = P.scaled || P.steady, st = P.steady
    const shortD = (k) => (k == null ? null : addDays(k).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }))
    const sub = (text, cls = 'muted') => h('div', { class: 'delta' }, h('span', { class: cls, text }))
    const pendingUnits = A.finished.reduce((a, x) => a + (x.units || 0), 0)
    const nx = sc.next
    const outSoon = sc.out != null && sc.out < 30
    sec.append(h('div', { class: 'kpis', style: 'grid-template-columns:repeat(auto-fit,minmax(165px,1fr))' },
      tile('Free stock today', fmtInt(dec.finished), 'units', sub(`${fmtInt(dec.backlog)} owed to orders`), null),
      tile('Selling per day', fmtInt(sc.perDay), 'units', sub(P.scaled ? `${fmtInt(st.perDay)} without scaling` : 'no scaling'), null),
      tile('Runs out', sc.out == null ? 'Not soon' : addDays(sc.out).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), sc.out == null ? null : String(addDays(sc.out).getFullYear()), sub(sc.late.length ? 'before a batch lands' : sc.out == null ? `beyond ${PLAN_DAYS} days` : P.scaled && st.out != null ? `${shortD(st.out)} without scaling` : `incl. ${fmtInt(pendingUnits)} on the way`, sc.late.length || outSoon ? 'down' : 'muted'), null),
      tile('Order next', nx ? fmtInt(nx.qty) : '–', nx ? 'units' : '', sub(nx ? (nx.orderBy <= 0 ? `today · lands ${shortD(nx.landBy + nx.lateByDays)}` : `by ${shortD(nx.orderBy)}`) : 'nothing needed', nx && nx.orderBy <= 3 ? 'down' : 'muted'), null),
      tile('Bags to order', nx ? (nx.bagShort ? fmtInt(ceil100(nx.bagShort)) : 'None') : '–', nx?.bagShort ? 'bags' : '', sub(`${fmtInt(A.bagsSpare)} spare after batch 2${A.bagsOnHandKnown ? '' : '*'}`, nx?.bagShort ? 'down' : 'muted'), null),
      tile('Scale room', `${P.maxN}${P.maxN === MAX_SCALE ? '+' : ''}`, P.maxN === 1 ? 'day' : 'days', sub(`at ${S.scale_pct}%/day`), null)))
    // One line: what is on the way and whether it lands in time.
    const lateIds = new Set(sc.late.map((g) => g.a.id))
    const ways = [...A.finished.map((x) => ({ t: `${fmtInt(x.units)} units`, d: x.eta, est: x.estimated, bad: lateIds.has(x.id) })), ...A.bags.map((x) => ({ t: `${fmtInt(x.units)} bags`, d: x.eta, est: false }))]
      .sort((a, b) => String(a.d || '9').localeCompare(String(b.d || '9')))
    if (ways.length) sec.append(h('div', { class: 'pway' }, h('b', { text: 'On the way: ' }),
      ...ways.flatMap((w, i) => [i ? h('span', { class: 'sep', text: ' · ' }) : null, h('span', { class: w.bad ? 'bad-t' : '' }, `${w.t} ${w.d ? (w.est ? '~' : '') + new Date(w.d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '(no date)'}${w.bad ? ' (too late)' : ''}`)]),
      A.bagsOnHandKnown ? null : h('span', { class: 'muted', text: '   *bags at the factory not entered in Settings' })))
    // Everything else on request.
    const cols = h('div', { class: 'pcols' }, one(P.steady), P.scaled ? one(P.scaled) : null)
    const more = h('details', { class: 'pmore' }, h('summary', { text: 'Show the workings (timeline, bags, split option)' }))
    more.append(cols)
    // Timeline of what happens when, for the scenario on the slider.
    const rows = []
    rows.push([fmtDayY(addDays(0)), 'Today: free stock', '', fmtInt(dec.finished)])
    for (const e of sc.sim.events) rows.push([fmtDayY(new Date(e.a.eta + 'T00:00:00')), `${e.a.item === 'finished' ? 'Batch lands' : e.a.item}${e.a.estimated ? ' (estimated)' : ''}${e.a.note ? ': ' + e.a.note : ''}`, '+' + fmtInt(e.a.units), `${fmtInt(Math.max(0, e.before))} → ${fmtInt(Math.max(0, e.before) + e.a.units)}${e.before < 0 ? ` (${fmtInt(-e.before)} orders waiting)` : ''}`])
    for (const b of A.bags) rows.push([b.eta ? fmtDayY(new Date(b.eta + 'T00:00:00')) : '–', `Bags reach the factory${b.note ? ': ' + b.note : ''}`, '+' + fmtInt(b.units) + ' bags', '(not sellable)'])
    if (sc.next) rows.push([fmtDayY(day(Math.max(0, sc.next.orderBy))), sc.next.orderBy <= 0 ? 'Place the next finished-goods order (today: the ideal date has passed)' : 'Place the next finished-goods order (latest date)', fmtInt(sc.next.qty), ''])
    if (sc.out != null) rows.push([fmtDayY(day(sc.out)), 'Runs out if nothing more is ordered', '', '0'])
    // Stable sort by date; the 'Today: free stock' row stays first on its day.
    rows.sort((a, b) => (Date.parse(a[0]) || 0) - (Date.parse(b[0]) || 0) || (b[1].startsWith('Today') - a[1].startsWith('Today')))
    more.append(h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { text: `Timeline (${sc.label.toLowerCase()})` }), h('div', { style: 'overflow:auto' }, h('table', { class: 'tbl ptl' },
      h('thead', null, h('tr', null, ['Date', 'What happens', 'Units', 'Free stock'].map((x, i) => h('th', { class: i >= 2 ? 'num' : '', text: x })))),
      h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i >= 2 ? 'num' : '', text: c })))))))))
    more.append(h('div', { class: 'pscale card', style: 'margin-top:14px' }, h('h3', { text: 'How far can we scale?' }),
      h('p', null, `At ${S.scale_pct}%/day, stock (with the pending batches) holds for `, h('b', { text: `${P.maxN}${P.maxN === MAX_SCALE ? '+' : ''} day${P.maxN === 1 ? '' : 's'} of scaling` }), ` without running out before an order placed today could land (${P.leadW}-day lead + ${P.safety} days safety). Move the scale slider below to test other runs; both columns above update.`)))
    sec.append(more)
    return sec
  }

  // ---------- charts ----------
  const tip = $('#tooltip')
  function showTip(x, y, title, rows) {
    tip.replaceChildren(h('div', { class: 't', text: title }), ...rows.map((r) => h('div', { class: 'r' }, h('i', { style: `background:${r.color}` }), h('span', { text: r.label }), h('b', { text: r.value }))))
    tip.hidden = false
    const w = tip.offsetWidth, hh = tip.offsetHeight
    tip.style.left = Math.min(innerWidth - w - 8, x + 14) + 'px'
    tip.style.top = Math.max(8, Math.min(innerHeight - hh - 8, y - hh / 2)) + 'px'
  }
  function hideTip() { tip.hidden = true }

  // Multi-series line chart with crosshair + one tooltip for every series.
  function lineChart({ labels, series, height = 200, yFormat = fmtCompact, bandIdx = null, sparse = false, xFormat = dayLabel }) {
    const W = sparse ? 320 : 640, H = height, m = { t: 14, r: 14, b: 26, l: 36 }
    const iw = W - m.l - m.r, ih = H - m.t - m.b
    const n = labels.length
    const max = Math.max(1, ...series.flatMap((sr) => sr.values)) * 1.1
    const x = (i) => m.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw)
    const y = (v) => m.t + ih - (v / max) * ih
    const ticks = niceTicks(max, sparse ? 2 : 4)
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' })
    const grid = s('g', { class: 'grid' })
    ticks.forEach((t) => grid.append(s('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) })))
    svg.append(grid)
    svg.append(s('line', { class: 'base', x1: m.l, x2: W - m.r, y1: y(0), y2: y(0) }))
    const ax = s('g', { class: 'axis' })
    ticks.forEach((t) => ax.append(s('text', { x: m.l - 6, y: y(t) + 4, 'text-anchor': 'end', text: yFormat(t) })))
    // Label every `step`th day plus the last; drop a stepped label that would
    // sit on top of the last one. Small (sparse) charts label the ends only.
    const step = sparse ? n : Math.ceil(n / 7)
    labels.forEach((l, i) => {
      const last = i === n - 1
      if (!(i % step === 0 || last)) return
      if (!last && n - 1 - i < step / 2) return
      ax.append(s('text', { x: x(i), y: H - 8, 'text-anchor': i === 0 ? 'start' : last ? 'end' : 'middle', text: xFormat(l) }))
    })
    svg.append(ax)
    if (bandIdx != null) svg.append(s('rect', { x: x(bandIdx), y: m.t, width: Math.max(0, W - m.r - x(bandIdx)), height: ih, fill: 'var(--surface-2)', opacity: .6 }))
    series.forEach((sr, si) => {
      const pts = sr.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')
      if (sr.area) svg.append(s('polygon', { points: `${x(0)},${y(0)} ${pts} ${x(n - 1)},${y(0)}`, fill: sr.color, opacity: .1 }))
      svg.append(s('polyline', { class: 'ser', points: pts, stroke: sr.color, 'stroke-dasharray': sr.dashed ? '5 4' : null }))
      // end label + end dot (selective direct labelling)
      const last = sr.values[n - 1]
      svg.append(s('circle', { class: 'dot', cx: x(n - 1), cy: y(last), r: 4, fill: sr.color }))
    })
    const xh = s('line', { class: 'xh', x1: 0, x2: 0, y1: m.t, y2: m.t + ih, opacity: 0 })
    svg.append(xh)
    const dots = series.map((sr) => { const c = s('circle', { class: 'dot', r: 5, fill: sr.color, opacity: 0 }); svg.append(c); return c })
    const hit = s('rect', { class: 'hit', x: m.l, y: m.t, width: iw, height: ih })
    const move = (ev) => {
      const r = svg.getBoundingClientRect()
      const px = ((ev.clientX - r.left) / r.width) * W
      const i = Math.max(0, Math.min(n - 1, Math.round(((px - m.l) / iw) * (n - 1))))
      xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('opacity', 1)
      series.forEach((sr, si) => { dots[si].setAttribute('cx', x(i)); dots[si].setAttribute('cy', y(sr.values[i])); dots[si].setAttribute('opacity', 1) })
      showTip(ev.clientX, ev.clientY, xFormat(labels[i]), series.map((sr) => ({ color: sr.color, label: sr.name, value: (sr.format || fmtInt)(sr.values[i]) })))
    }
    hit.addEventListener('pointermove', move)
    hit.addEventListener('pointerleave', () => { xh.setAttribute('opacity', 0); dots.forEach((d) => d.setAttribute('opacity', 0)); hideTip() })
    svg.append(hit)
    return svg
  }
  function niceTicks(max, count) {
    const raw = max / count
    const mag = Math.pow(10, Math.floor(Math.log10(raw)))
    const stepN = [1, 2, 2.5, 5, 10].find((k) => k * mag >= raw) * mag
    const out = []
    for (let v = 0; v <= max + 1e-9; v += stepN) out.push(Math.round(v * 1000) / 1000)
    return out
  }
  function sparkline(values, color = 'var(--s1)') {
    const W = 120, H = 28, n = values.length
    const max = Math.max(1, ...values)
    const x = (i) => (n === 1 ? W / 2 : (i / (n - 1)) * W)
    const y = (v) => H - 2 - (v / max) * (H - 4)
    const pts = values.map((v, i) => `${x(i)},${y(v)}`).join(' ')
    return s('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      s('polyline', { points: pts, fill: 'none', stroke: color, 'stroke-width': 1.5, 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke' }))
  }
  // Horizontal bars, single hue (magnitude), value at the tip.
  function hbars(rows, { color = 'var(--s1)', total } = {}) {
    const max = Math.max(1, ...rows.map((r) => r.value))
    return h('div', { class: 'hbars' }, rows.map((r) => {
      const el = h('div', { class: 'hbar' },
        h('span', { class: 'n', text: r.label, title: r.label }),
        h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${(r.value / max) * 100}%;background:${r.color || color}` })),
        h('span', { class: 'v', text: fmtInt(r.value) }))
      el.addEventListener('pointermove', (ev) => showTip(ev.clientX, ev.clientY, r.label, [{ color: r.color || color, label: total ? `${Math.round((r.value / total) * 100)}% of ${fmtInt(total)}` : 'count', value: fmtInt(r.value) }]))
      el.addEventListener('pointerleave', hideTip)
      return el
    }))
  }
  function tableView(headers, rows) {
    return h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, headers.map((th, i) => h('th', { class: i ? 'num' : '', text: th })))),
      h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i ? 'num' : '', text: c }))))))
  }
  // Card with a chart/table toggle (the accessibility twin of every chart).
  function chartCard(id, title, hint, build, { headers, rows, span = 'c8', legend } = {}) {
    const showTable = !!state.tables[id]
    const card = h('div', { class: `card ${span}` })
    card.append(h('div', { class: 'card-head' },
      h('div', null, h('h3', { text: title }), hint ? h('div', { class: 'hint', text: hint }) : null),
      h('div', { class: 'tools' },
        h('button', { class: 'tbtn', 'aria-pressed': String(!showTable), text: 'Chart', onclick: () => { state.tables[id] = false; render() } }),
        h('button', { class: 'tbtn', 'aria-pressed': String(showTable), text: 'Table', onclick: () => { state.tables[id] = true; render() } }))))
    if (showTable && headers) card.append(h('div', { style: 'max-height:280px;overflow:auto' }, tableView(headers, rows)))
    else {
      card.append(h('div', { class: 'chart' }, build()))
      if (legend) card.append(h('div', { class: 'legend' }, legend.map((l) => h('span', { class: 'k' }, h('i', { class: l.square ? 'sq' : '', style: `background:${l.color}` }), l.name))))
    }
    return card
  }

  // ---------- views ----------
  function render() {
    const app = $('#app')
    app.replaceChildren()
    if (CASE) return app.append(caseView())
    if (!state.me) return app.append(loginView())
    fixView()
    app.append(topBar(), state.view === 'cs' ? csView() : state.view === 'board' ? boardView() : state.view === 'matrix' ? matrixView() : state.view === 'serentia' ? serentiaView() : mainView(), drawer())
  }

  function loginView() {
    const err = h('div', { class: 'err', text: '' })
    const input = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'inn_xxxxxxxx-xxxxxxxx-…', 'aria-label': 'Access key', autofocus: true })
    const btn = h('button', { class: 'btn', text: 'Open dashboard' })
    const submit = async (ev) => {
      ev.preventDefault()
      btn.disabled = true; err.textContent = ''
      try {
        const r = await api('/auth/login', { method: 'POST', body: { key: input.value } })
        state.token = r.token; safeSet(LS_TOKEN, r.token)
        state.me = { name: r.name, role: r.role }
        render(); load()
      } catch (e) { err.textContent = e.message; btn.disabled = false }
    }
    return h('div', { class: 'login' }, h('form', { class: 'box', onsubmit: submit },
      h('div', { class: 'brand' }, h('div', { class: 'mark', text: 'IN' }), h('div', null, h('div', { class: 'name', text: 'Innaderm' }), h('div', { class: 'sub', text: 'Operations dashboard' }))),
      h('h1', { text: 'Enter your access key' }),
      h('p', { text: 'Keys are personal and issued by the Ops team. You stay signed in on this device for 90 days.' }),
      h('div', { class: 'field' }, h('label', { text: 'Access key' }), input),
      err, btn,
      h('div', { class: 'foot', text: 'Lost your key? Ask Khethiwe for a new one; the old one can be revoked.' })))
  }

  function topBar() {
    const d = state.data
    const sh = d?.integrations?.shopify
    let sync
    if (DEMO) sync = h('span', { class: 'pill warn' }, h('i', { class: 'dot' }), 'Demo data')
    else if (state.syncing) sync = h('span', { class: 'pill busy' }, h('i', { class: 'dot' }), 'Syncing Shopify…')
    else if (sh && !sh.configured) sync = h('span', { class: 'pill bad' }, h('i', { class: 'dot' }), 'Shopify not connected')
    else if (sh?.sync?.lastRunAt) sync = h('span', { class: 'pill', title: 'Click to refresh now', onclick: () => maybeSync(true), style: 'cursor:pointer' }, h('i', { class: 'dot' }), `Updated ${fmtTime(sh.sync.lastRunAt)}`)
    else sync = h('span', { class: 'pill' }, h('i', { class: 'dot' }), state.loading ? 'Loading…' : 'Live')
    if (state.view === 'cs' && !DEMO) {
      const c = state.cs
      if (state.csLoading && !c) sync = h('span', { class: 'pill busy' }, h('i', { class: 'dot' }), 'Loading…')
      else if (c && !c.connected) sync = h('span', { class: 'pill bad' }, h('i', { class: 'dot' }), 'Gmail not connected')
      else if (c?.sync?.lastIngestAt) {
        const stale = gmailStale(c.sync.lastIngestAt)
        sync = h('span', { class: 'pill' + (stale ? ' bad' : ''), title: stale ? 'No new emails synced for over an hour: check the Apps Script' : 'Click to refresh', onclick: loadCs, style: 'cursor:pointer' }, h('i', { class: 'dot' }), stale ? `Gmail stopped ${fmtWhen(c.sync.lastIngestAt)}` : `Gmail ${fmtWhen(c.sync.lastIngestAt)}`)
      }
    }
    if (state.view === 'board' && !DEMO) {
      const at = state.board?.sync?.lastIngestAt
      sync = at ? h('span', { class: 'pill' + (gmailStale(at) ? ' bad' : ''), title: gmailStale(at) ? 'No new emails synced for over an hour: check the Apps Script' : 'Click to refresh', onclick: () => loadBoard(), style: 'cursor:pointer' }, h('i', { class: 'dot' }), gmailStale(at) ? `Gmail stopped ${fmtWhen(at)}` : `Gmail ${fmtWhen(at)}`) : h('span', { class: 'pill' + (state.boardLoading ? ' busy' : ' bad') }, h('i', { class: 'dot' }), state.boardLoading ? 'Loading…' : 'Gmail not synced')
    }
    const setView = (v) => { if (state.view === v) return; state.view = v; safeSet(LS_VIEW, v); render(); if (v === 'matrix') return; if (v === 'cs' ? !state.cs : v === 'board' ? !state.board : v === 'serentia' ? !state.ser : !state.data) load(); else render() }
    const tabs = h('div', { class: 'seg tabs', role: 'tablist', 'aria-label': 'Dashboard' }, tabsFor(state.me).map(([v, l]) => h('button', { role: 'tab', 'aria-selected': String(state.view === v), 'aria-pressed': String(state.view === v), text: l, onclick: () => setView(v) })))
    return h('header', { class: 'top' }, h('div', { class: 'top-in' },
      h('div', { class: 'brand' }, h('div', { class: 'mark', text: 'IN' }), h('div', null, h('span', { class: 'name', text: 'Innaderm' }), h('span', { class: 'sub', text: ' Ops' }))),
      tabs,
      ['board', 'matrix', 'serentia'].includes(state.view) ? null : h('div', { class: 'seg', role: 'group', 'aria-label': 'Period' }, PERIODS.map((p) => h('button', { 'aria-pressed': String(p === state.days), text: `${p}d`, onclick: () => { state.days = p; safeSet(LS_DAYS, String(p)); if (state.view === 'cs') state.data = null; else state.cs = null; load() } }))),
      sync,
      h('div', { class: 'user' },
        h('div', null, h('div', { class: 'who', text: state.me.name }), h('div', { class: 'role', text: roleLabel(state.me.role) })),
        state.me.role === 'admin' ? h('button', { class: 'icon-btn', title: 'Settings & access keys', 'aria-label': 'Settings', onclick: openDrawer, html: gear }) : null,
        h('button', { class: 'icon-btn', title: 'Light / dark', 'aria-label': 'Toggle theme', onclick: toggleTheme, html: sun }),
        h('button', { class: 'icon-btn', title: 'Sign out', 'aria-label': 'Sign out', onclick: signOut, html: exit }))))
  }
  const gear = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>'
  const sun = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
  const exit = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>'

  async function signOut() {
    try { if (!DEMO) await api('/auth/logout', { method: 'POST' }) } catch {}
    state.token = null; safeSet(LS_TOKEN, null); state.me = null; state.data = null; render()
  }

  function mainView() {
    const wrap = h('div', { class: 'wrap' + (state.loading && state.data ? ' fade' : '') })
    if (state.error) wrap.append(h('div', { class: 'banner bad' }, `Could not load: ${state.error}`, h('button', { class: 'btn sm ghost', text: 'Retry', onclick: load })))
    const d = state.data
    if (!d) { if (!state.error) wrap.append(h('div', { class: 'banner info', text: 'Loading the board…' })); return wrap }
    if (state.scaleDays == null) state.scaleDays = d.settings.scale_days_default ?? 3
    const dec = decide(d, state.scaleDays)
    wrap.append(decisionStrip(d, dec))
    wrap.append(planSection(d, dec))
    wrap.append(setupBanners(d))
    wrap.append(fulfilmentSection(d))
    wrap.append(lossSection(d))
    wrap.append(inventorySection(d, dec))
    wrap.append(needSection(d, dec))
    wrap.append(reorderSection(d, dec))
    wrap.append(opsSection(d))
    wrap.append(h('footer', { class: 'foot' },
      h('span', { text: `Generated ${fmtDateLong(d.generatedAt)} ${fmtTime(d.generatedAt)}` }),
      h('span', { text: `Store: ${d.integrations.shopify.store}` }),
      d.integrations.shopify.sync?.orders ? h('span', { text: `${fmtInt(d.integrations.shopify.sync.orders)} orders synced since ${fmtDate(d.integrations.shopify.sync.oldest)}` }) : null,
      h('span', { text: 'Period changes every chart, tile and table on this page.' })))
    return wrap
  }

  function decisionStrip(d, dec) {
    const chip = dec.verdict === 'yes' ? ['yes', 'YES'] : dec.verdict === 'no' ? ['no', 'NO'] : ['unknown', 'UNKNOWN']
    const missing = dec.finished == null ? 'needs finished-goods count' : 'needs sales history'
    const coverSub = dec.stockout ? `at ~${fmt1(dec.sellPerDay)}/day now · runs out ~${fmtDate(dec.stockout)} under this scenario`
      : dec.capped ? `at ~${fmt1(dec.sellPerDay)}/day now · lasts beyond the 1-year forecast` : missing
    const packSub = dec.orderPackagingBy ? inDays(dec.orderPackagingBy) : dec.leadP == null ? 'packaging lead time not set'
      : dec.packaging == null ? 'packaging count not set' : dec.noSales ? 'needs sales history' : 'not needed within a year'
    const finSub = dec.orderFinishedBy ? `${inDays(dec.orderFinishedBy)} · ${dec.leadF}-day lead` : dec.capped ? 'not needed within a year' : missing
    // Which stock count the answer rests on and how old it is, so a stale
    // count is visible before anyone acts on the verdict.
    const fin = d.inventory.finished
    const ageDays = fin.countedAt ? Math.floor((Date.now() - new Date(fin.countedAt)) / 86400e3) : null
    const basis = dec.finishedRaw == null ? null
      : `Based on ${fmtInt(dec.finishedRaw)} units on hand (${fin.source === 'shopify' ? 'Shopify inventory' : 'manual count'}${ageDays == null ? ', count date unknown' : ageDays === 0 ? ', counted today' : `, counted ${fmtDate(fin.countedAt)}`})${dec.backlog ? `, less ${fmtInt(dec.backlog)} owed to unfulfilled orders` : ''}.${ageDays != null && ageDays > 7 ? ` The count is ${ageDays} days old: recount before acting.` : ''}`
    return h('section', { class: 'section' }, h('div', { class: 'decision' },
      h('div', null,
        h('div', { class: 'q', text: `Can we scale ads right now? (${state.scaleDays}-day scale at ${d.settings.scale_pct}%/day)` }),
        h('div', { class: 'verdict' }, h('span', { class: `chip ${chip[0]}`, text: chip[1] }), h('span', { text: dec.verdict === 'yes' ? 'Inventory can take it' : dec.verdict === 'no' ? 'Scaling now causes a stockout' : dec.noSales ? 'No sales data yet' : 'Inputs missing' })),
        h('div', { class: 'reason', text: dec.reason + (dec.maxNLabel && dec.verdict !== 'unknown' ? ` Longest safe scale: ${dec.maxNLabel}.` : '') }),
        basis ? h('div', { class: 'reason basis', text: basis }) : null),
      h('div', { class: 'mini' }, h('div', { class: 'l', text: 'Days of cover (finished goods)' }), h('div', { class: 'v hero', text: dec.coverLabel }), h('div', { class: 's', text: coverSub })),
      h('div', { class: 'mini' }, h('div', { class: 'l', text: 'Order packaging by' }), h('div', { class: 'v', text: dec.orderPackagingBy ? fmtDate(dec.orderPackagingBy) : '–' }), h('div', { class: 's', text: packSub })),
      h('div', { class: 'mini' }, h('div', { class: 'l', text: 'Order finished goods by' }), h('div', { class: 'v', text: dec.orderFinishedBy ? fmtDate(dec.orderFinishedBy) : '–' }), h('div', { class: 's', text: finSub }))))
  }

  function setupBanners(d) {
    const box = h('div')
    const I = d.integrations
    if (!I.shopify.configured) box.append(h('div', { class: 'banner bad' }, h('span', null, h('b', null, 'Shopify is not connected. '), 'Add ', h('code', null, 'INNADERM_SHOPIFY_CLIENT_ID'), ' and ', h('code', null, 'INNADERM_SHOPIFY_CLIENT_SECRET'), ' in Vercel (Dev Dashboard app installed on the store, read orders / fulfillments / products / inventory / locations) and redeploy. Until then the fulfilment, run-rate and stock panels stay empty.')))
    if (I.shopify.configured && I.shopify.sync && !I.shopify.sync.backfilled) box.append(h('div', { class: 'banner' }, `Loading 120 days of Shopify history (${fmtInt(I.shopify.sync.orders || 0)} orders so far). Numbers firm up as it completes.`))
    if (I.shopify.error) box.append(h('div', { class: 'banner bad', text: `Shopify: ${I.shopify.error}` }))
    if (!I.loop.configured) box.append(h('div', { class: 'banner' }, h('span', null, h('b', null, 'Loop is not connected: '), 'committed renewals are estimated from recurring orders in the last 30 days. Add ', h('code', null, 'INNADERM_LOOP_TOKEN'), ' for exact renewal dates.')))
    if (I.loop.error) box.append(h('div', { class: 'banner', text: `Loop: ${I.loop.error}` }))
    if (d.inventory.packaging.units == null || d.settings.lead_packaging == null) box.append(h('div', { class: 'banner' }, h('span', null, h('b', null, 'Packaging inputs missing: '), `${d.inventory.packaging.units == null ? 'packaging on hand' : ''}${d.inventory.packaging.units == null && d.settings.lead_packaging == null ? ' and ' : ''}${d.settings.lead_packaging == null ? 'packaging lead time' : ''}. The reorder dates for packaging need both.`), state.me.role === 'admin' ? h('button', { class: 'btn sm', text: 'Enter in Settings', onclick: openDrawer }) : null))
    return box
  }

  // ----- Panel 1: fulfilment & shipping -----
  function fulfilmentSection(d) {
    const f = d.fulfilment
    const sec = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'Fulfilment & shipping' }), h('span', { class: 'why', text: `What is moving, what is stuck. Period: last ${state.days} days.` })))
    if (!f || f.error) { sec.append(h('div', { class: 'setup' }, h('h3', { text: 'Waiting for Shopify' }), h('p', { text: f?.error || 'Orders, fulfilments and deliveries appear here once the Shopify token is set and the first sync has run.' }))); return sec }
    const placed = f.series.map((r) => r.placed), fulfilled = f.series.map((r) => r.fulfilled), delivered = f.series.map((r) => r.delivered)
    const tiles = h('div', { class: 'kpis' },
      tile('Orders in transit', fmtInt(f.inTransit.count), null, h('div', { class: 'delta' }, h('span', { class: f.inTransit.buckets['15+ days'] ? 'down' : 'flat', text: `${f.inTransit.buckets['15+ days']} over 15 days` })), null),
      tile('Orders unfulfilled', fmtInt(f.unfulfilled.count), null, h('div', { class: 'delta' }, h('span', { class: f.unfulfilled.buckets['4-7 days'] + f.unfulfilled.buckets['8-14 days'] + f.unfulfilled.buckets['15+ days'] ? 'down' : 'up', text: `${fmtInt(f.unfulfilled.units)} units owed · ${f.unfulfilled.buckets['0-3 days']} under 3 days` })), null),
      tile('Delivered', fmtInt(f.delivered.count), `in ${state.days}d`, delta(f.delivered.count, f.delivered.prior), sparkline(delivered, SERIES[2])),
      tile('Avg fulfilment time', hours(f.avgFulfilHours), 'paid → fulfilled', f.priorAvgFulfilHours ? delta(f.avgFulfilHours, f.priorAvgFulfilHours, { upGood: false }) : h('div', { class: 'delta' }, h('span', { class: 'muted', text: `median ${hours(f.medFulfilHours)}` })), null),
      tile('Avg delivery time', f.avgDeliveryDays == null ? '–' : fmt1(f.avgDeliveryDays), f.avgDeliveryDays == null ? '' : 'days, fulfilled → delivered', f.priorAvgDeliveryDays ? delta(f.avgDeliveryDays, f.priorAvgDeliveryDays, { upGood: false }) : h('div', { class: 'delta' }, h('span', { class: 'muted', text: f.avgDoorDays ? `${fmt1(f.avgDoorDays)} d order → door` : 'no deliveries yet' })), null))
    sec.append(tiles)
    const grid = h('div', { class: 'grid', style: 'margin-top:14px' })
    grid.append(chartCard('flow', 'Orders per day', 'Placed, fulfilled and delivered, by day', () => lineChart({
      labels: f.series.map((r) => r.day),
      series: [{ name: 'Placed', values: placed, color: SERIES[0] }, { name: 'Fulfilled', values: fulfilled, color: SERIES[1] }, { name: 'Delivered', values: delivered, color: SERIES[2] }],
    }), { headers: ['Day', 'Placed', 'Units', 'Fulfilled', 'Delivered'], rows: f.series.map((r) => [dayLabel(r.day), fmtInt(r.placed), fmtInt(r.units), fmtInt(r.fulfilled), fmtInt(r.delivered)]), legend: [{ name: 'Placed', color: SERIES[0] }, { name: 'Fulfilled', color: SERIES[1] }, { name: 'Delivered', color: SERIES[2] }] }))
    const ageing = h('div', { class: 'card c4' },
      h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Ageing' }), h('div', { class: 'hint', text: 'How long open orders have been waiting' }))),
      h('div', { class: 'note', style: 'margin:0 0 6px' }, h('b', null, 'In transit'), ` · ${fmtInt(f.inTransit.count)} shipments`),
      hbars(Object.entries(f.inTransit.buckets).map(([k, v]) => ({ label: k, value: v })), { color: SERIES[0], total: f.inTransit.count }),
      h('div', { class: 'note', style: 'margin:14px 0 6px' }, h('b', null, 'Unfulfilled'), ` · ${fmtInt(f.unfulfilled.count)} orders`),
      hbars(Object.entries(f.unfulfilled.buckets).map(([k, v]) => ({ label: k, value: v })), { color: SERIES[1], total: f.unfulfilled.count }))
    grid.append(ageing)
    const oldestT = h('div', { class: 'card c6' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Longest in transit' }), h('div', { class: 'hint', text: 'Chase these with the carrier / Zendrop first' }))),
      f.inTransit.oldest.length ? tableView(['Order', 'Days', 'Status', 'Carrier', 'Country'], f.inTransit.oldest.map((o) => [o.name, fmtInt(o.days), (o.status || '').replace(/_/g, ' ').toLowerCase(), o.carrier || '–', o.country || '–'])) : h('p', { class: 'muted', text: 'Nothing in transit.' }))
    const oldestU = h('div', { class: 'card c6' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Oldest unfulfilled' }), h('div', { class: 'hint', text: 'Paid, not yet shipped' }))),
      f.unfulfilled.oldest.length ? tableView(['Order', 'Days', 'Units', 'Status', 'Payment'], f.unfulfilled.oldest.map((o) => [o.name, fmtInt(o.days), fmtInt(o.units), (o.status || '').replace(/_/g, ' ').toLowerCase(), (o.financial || '').toLowerCase()])) : h('p', { class: 'muted', text: 'Everything paid has shipped.' }))
    grid.append(oldestT, oldestU)
    const carriers = Object.entries(f.inTransit.carriers).sort((a, b) => b[1] - a[1]).slice(0, 6)
    if (carriers.length) grid.append(h('div', { class: 'card c4' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'In transit by carrier' }))), hbars(carriers.map(([k, v]) => ({ label: k, value: v })), { color: SERIES[0], total: f.inTransit.count })))
    grid.append(h('div', { class: 'card c8' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: `Period summary · ${state.days} days` }))),
      h('div', { class: 'kpis', style: 'grid-template-columns:repeat(auto-fit,minmax(120px,1fr))' },
        mini('Orders', fmtInt(f.period.orders), delta(f.period.orders, f.prior.orders)),
        mini('Units', fmtInt(f.period.units), delta(f.period.units, f.prior.units)),
        mini('Revenue', fmtMoney(f.period.revenue), null),
        mini('Renewal orders', fmtInt(f.period.renewals), h('div', { class: 'delta' }, h('span', { class: 'muted', text: `${f.period.orders ? Math.round((f.period.renewals / f.period.orders) * 100) : 0}% of orders` }))),
        mini('New subscriptions', fmtInt(f.period.newSubs), null),
        mini('Fulfilled of placed', f.period.orders ? Math.round((f.period.fulfilledOfCreated / f.period.orders) * 100) + '%' : '–', null))))
    sec.append(grid)
    return sec
  }
  function tile(label, value, unit, deltaEl, spark) {
    return h('div', { class: 'card tile' }, h('div', { class: 'label', text: label }), h('div', { class: 'value' }, value, unit ? h('small', { text: unit }) : null), deltaEl, spark ? h('div', { class: 'spark' }, spark) : null)
  }
  function mini(label, value, deltaEl) {
    return h('div', { class: 'tile' }, h('div', { class: 'label', text: label }), h('div', { class: 'value', style: 'font-size:22px', text: value }), deltaEl)
  }

  // ----- Refunds, exchanges & disputes (month by month since launch) -----
  // Calvin, 26 Oct: Khethiwe takes over refund approvals and is measured on
  // bringing these down. Shopify holds payouts at a 1% dispute rate, so the
  // dispute card warns from 0.8%.
  const DISPUTE_WARN = 0.8
  const monthLabel = (ym) => { const t = new Date(ym + '-01T00:00:00Z'); return `${t.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })} ’${String(t.getUTCFullYear()).slice(2)}` }
  const monthLong = (ym) => new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  // Two decimals: 0.97% and 1% are a different answer at a 1% hold.
  const pct1 = (v) => (v == null || !isFinite(v) ? '–' : v.toFixed(2) + '%')
  function lossRates(m) {
    return {
      refund: m.sales > 0 ? (m.refunded / m.sales) * 100 : null,
      refundOrders: m.orders ? (m.refundedOrders / m.orders) * 100 : null,
      replace: m.paidOrders ? (m.replacements / m.paidOrders) * 100 : null,
      dispute: m.paidOrders ? (m.disputes / m.paidOrders) * 100 : null,
    }
  }
  function lossSection(d) {
    const S = d.settings
    const K = d.kpi
    const sec = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'Refunds, exchanges & disputes' }), h('span', { class: 'why', text: 'Month by month since the first order. Each refund or dispute counts against the month its order was placed.' })))
    if (!K || K.error) { sec.append(h('div', { class: 'card setup' }, h('p', { class: 'muted', text: K?.error ? `Could not load: ${K.error}` : 'Needs Shopify connected.' }))); return sec }
    if (K.sync?.error) sec.append(h('div', { class: 'banner bad', text: `Order history for these cards: ${K.sync.error}. It retries on the next load.` }))
    else if (!K.sync?.complete) sec.append(h('div', { class: 'banner' }, `Loading the full order history for these cards, newest first (${fmtInt(K.months.reduce((a, m) => a + m.orders, 0))} orders so far). Keep this tab open.`))
    const M = K.months
    if (!M.length) { sec.append(h('div', { class: 'card setup' }, h('p', { class: 'muted', text: 'No order history yet.' }))); return sec }
    const R = M.map(lossRates)
    const cur = R[R.length - 1], prev = R.length > 1 ? R[R.length - 2] : null
    const curLbl = monthLong(M[M.length - 1].month) + ' so far'
    const measured = !!K.disputes?.ok
    const hold = S.dispute_threshold_pct ?? 1
    // Dispute rate: measured from Shopify Payments when the app may read it,
    // otherwise the rate entered in Settings.
    const disputeNow = measured ? Math.max(cur.dispute ?? 0, prev?.dispute ?? 0) : S.dispute_rate_pct
    const level = disputeNow == null ? null : disputeNow >= hold ? 'bad' : disputeNow >= DISPUTE_WARN ? 'warn' : 'good'
    if (level === 'bad') sec.append(h('div', { class: 'banner bad' }, h('b', { text: `Dispute rate ${pct1(disputeNow)}: at or over Shopify's ${hold}% hold. ` }), 'Payouts can be held. Answer open disputes with evidence today and stop refund delays that turn into chargebacks.'))
    else if (level === 'warn') sec.append(h('div', { class: 'banner' }, h('b', { text: `Dispute rate ${pct1(disputeNow)}: within ${(hold - disputeNow).toFixed(2)} points of Shopify's ${hold}% hold. ` }), 'Prioritise refund and where-is-my-order tickets older than 24 hours; slow replies are what turn into disputes.'))
    const last12 = (k) => R.slice(-12).map((r) => r[k] ?? 0)
    const ppDeltaEl = (a, b) => (a == null || b == null ? h('div', { class: 'delta' }, h('span', { class: 'flat', text: 'no prior month' }))
      : h('div', { class: 'delta' }, h('span', { class: a > b ? 'down' : a < b ? 'up' : 'flat', text: `${a > b ? '▲' : a < b ? '▼' : '•'} ${Math.abs(a - b).toFixed(2)} pts` }), h('span', { class: 'muted', text: 'vs last month' })))
    const grid = h('div', { class: 'grid' })
    grid.append(h('div', { class: 'kpis', style: 'grid-column: span 12;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))' },
      tile(`Refund rate · ${curLbl}`, pct1(cur.refund), null, h('div', null, ppDeltaEl(cur.refund, prev?.refund), h('div', { class: 'delta' }, h('span', { class: 'muted', text: `$ refunded ÷ sales · ${pct1(cur.refundOrders)} of orders had a refund` }))), sparkline(last12('refund'), 'var(--s4)')),
      tile(`Exchange / replacement rate · ${curLbl}`, pct1(cur.replace), null, h('div', null, ppDeltaEl(cur.replace, prev?.replace), h('div', { class: 'delta' }, h('span', { class: 'muted', text: '$0 or replacement-tagged orders ÷ paid orders' }))), sparkline(last12('replace'), 'var(--s3)')),
      tile(measured ? `Dispute rate · ${curLbl}` : 'Dispute rate (entered)', pct1(measured ? cur.dispute : S.dispute_rate_pct), null,
        h('div', null, measured ? ppDeltaEl(cur.dispute, prev?.dispute) : h('div', { class: 'delta' }, h('span', { class: 'muted', text: `as of ${S.dispute_rate_at || '?'} · Settings` })),
          h('div', { class: 'delta' }, h('span', { class: level === 'bad' ? 'down' : level === 'warn' ? 'down' : 'muted', text: `alert ${DISPUTE_WARN}% · hold ${hold}%` }))),
        measured ? sparkline(last12('dispute'), 'var(--s2)') : null)))
    const labels = M.map((m) => m.month)
    const table = { headers: ['Month', 'Orders', 'Sales', 'Refunded', 'Refund rate', 'Orders refunded', 'Cancelled', 'Replacements', 'Repl. rate', 'Disputes', 'Dispute rate'],
      rows: M.map((m, i) => [monthLong(m.month), fmtInt(m.orders), fmtMoney(m.sales), fmtMoney(m.refunded), pct1(R[i].refund), pct1(R[i].refundOrders), fmtInt(m.cancelled), fmtInt(m.replacements), pct1(R[i].replace), measured ? fmtInt(m.disputes) : '–', measured ? pct1(R[i].dispute) : '–']).reverse() }
    const rs = [
      { name: 'Refund rate ($)', values: R.map((r) => r.refund ?? 0), color: SERIES[3], format: pct1 },
      { name: 'Exchange / replacement rate', values: R.map((r) => r.replace ?? 0), color: SERIES[2], format: pct1 },
    ]
    grid.append(chartCard('loss', 'Refunds & replacements by month', 'Recent months rise as late refunds come in', () => lineChart({ labels, series: rs, height: 220, yFormat: (v) => v.toFixed(1) + '%', xFormat: monthLabel }),
      { span: 'c6', ...table, legend: rs.map((sr) => ({ name: sr.name, color: sr.color })) }))
    // Disputes on their own scale, so the 0.8% and 1% lines are readable.
    if (measured) {
      const ds = [
        { name: 'Dispute rate', values: R.map((r) => r.dispute ?? 0), color: SERIES[1], format: pct1 },
        { name: `Alert ${DISPUTE_WARN}%`, values: M.map(() => DISPUTE_WARN), color: 'var(--warn)', dashed: true, format: pct1 },
        { name: `Payout hold ${hold}%`, values: M.map(() => hold), color: 'var(--bad)', dashed: true, format: pct1 },
      ]
      grid.append(chartCard('disputes', 'Dispute rate by month', 'Disputes ÷ paid orders, by order month', () => lineChart({ labels, series: ds, height: 220, yFormat: (v) => v.toFixed(2) + '%', xFormat: monthLabel }),
        { span: 'c6', ...table, legend: ds.map((sr) => ({ name: sr.name, color: sr.color })) }))
    }
    const notes = [
      'Refund rate = dollars refunded ÷ sales of that month\'s orders (cancellation refunds included). Pre-shipment cancellations now refund the product only, not shipping (Calvin, 26 Oct).',
      'Exchanges / replacements are not a Shopify field here: counted as $0 orders and orders tagged replace, exchange or reship. Tag replacement orders consistently so this stays accurate.',
      measured ? `Disputes from Shopify Payments (${fmtInt(K.disputes.count)} in total), counted in their order's month. Shopify judges the rate over a rolling window, so treat a month near ${DISPUTE_WARN}% as a warning.`
        : `Disputes: Shopify Payments could not be read (${K.disputes?.error || 'not synced yet'}), so the card shows the rate entered in Settings. Ask Calvin to add the read_shopify_payments_disputes permission to the Innaderm Shopify app for the monthly trend.`,
    ]
    grid.append(h('div', { class: measured ? 'card c12' : 'card c6' }, h('h3', { text: 'How these are counted' }), h('ul', { class: 'notes' }, notes.map((n) => h('li', { text: n })))))
    sec.append(grid)
    return sec
  }

  // ----- Panel 2: inventory on hand -----
  function inventorySection(d, dec) {
    const sec = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'Inventory on hand' }), h('span', { class: 'why', text: 'Two stock lines, two lead times. Packaging on hand is what turns a 22-day reorder into a 10-day one.' })))
    const grid = h('div', { class: 'grid' })
    const need30 = dec.need30.total
    const inb = inboundSummary(d.settings)
    const pendNote = (n, what) => (n ? `+${fmtInt(n)} ${what} on the way, not counted until ${what === 'units' ? 'they show in Shopify' : 'counted at the factory'}` : null)
    grid.append(stockCard('Packaging', dec.packaging, dec.packaging == null ? null : dec.packaging / (dec.perUnit || 1), need30, d.inventory.packaging.countedAt, 'manual count', dec.coverP, d.settings.lead_packaging, [dec.perUnit !== 1 ? `${dec.perUnit} per finished unit` : null, pendNote(inb.packaging, 'bags')].filter(Boolean).join(' · ') || null))
    grid.append(stockCard('Finished goods', dec.finishedRaw, dec.finished, need30, d.inventory.finished.countedAt, d.inventory.finished.source === 'shopify' ? 'Shopify inventory' : 'manual count', dec.coverF, dec.leadF, [dec.backlog ? `${fmtInt(dec.backlog)} units already owed to unfulfilled orders are subtracted` : null, pendNote(inb.finished, 'units')].filter(Boolean).join(' · ') || null))
    const vars = d.inventory.finished.variants || []
    const tracked = vars.filter((v) => v.tracked)
    grid.append(h('div', { class: 'card c4' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'By variant (Shopify)' }), h('div', { class: 'hint', text: tracked.length ? `${tracked.length} tracked variant${tracked.length === 1 ? '' : 's'}` : 'No tracked variants returned' }))),
      tracked.length ? h('div', { style: 'max-height:230px;overflow:auto' }, tableView(['Variant', 'On hand'], tracked.sort((a, b) => b.onHand - a.onHand).map((v) => [v.title || v.sku || v.id, fmtInt(v.onHand)]))) : h('p', { class: 'muted', text: d.integrations.shopify.configured ? 'Turn on inventory tracking for the product in Shopify, or switch finished goods to a manual count in Settings.' : 'Connect Shopify to list variants.' })))
    if (inb.pending.length) grid.append(inboundCard(d, inb))
    sec.append(grid)
    return sec
  }

  // Stock on its way. Pending until it shows in Shopify; never part of on-hand or cover.
  const INBOUND_LABEL = { ordered: 'Ordered', waiting_packaging: 'Waiting for packaging', in_transit: 'In transit', received: 'Received' }
  function inboundSummary(S) {
    const list = Array.isArray(S.inbound_stock) ? S.inbound_stock : []
    const pending = list.filter((x) => x.status !== 'received')
    const sum = (item) => pending.filter((x) => x.item === item).reduce((a, x) => a + (x.units || 0), 0)
    return { list, pending, finished: sum('finished'), packaging: sum('packaging') }
  }
  function inboundCard(d, inb) {
    const today = new Date().toISOString().slice(0, 10)
    return h('div', { class: 'card c12' },
      h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Inbound stock: pending until it shows in Shopify' }),
        h('div', { class: 'hint', text: `${fmtInt(inb.finished)} finished units and ${fmtInt(inb.packaging)} bags on the way. Not counted in stock on hand, days of cover or the scale decision until marked received in Settings.` }))),
      h('div', { style: 'overflow:auto' }, h('table', { class: 'dtable' },
        h('thead', null, h('tr', null, ['What', 'Units', 'Status', 'Going to', 'Expected', 'Note'].map((x) => h('th', { text: x })))),
        h('tbody', null, inb.pending.map((x) => {
          const late = x.eta && x.eta < today
          return h('tr', null,
            h('td', null, h('b', { text: x.item === 'packaging' ? 'Packaging (bags)' : 'Finished goods' })),
            h('td', { text: fmtInt(x.units) }),
            h('td', null, h('span', { class: `status ${x.status === 'in_transit' ? 'good' : x.status === 'waiting_packaging' ? 'warn' : 'na'}`, text: INBOUND_LABEL[x.status] || x.status }), ' ', h('span', { class: 'status warn', text: 'Pending' })),
            h('td', { text: x.to || '–' }),
            h('td', null, x.eta ? fmtDateLong(x.eta + 'T12:00:00Z') : '–', x.eta_text ? h('div', { class: 'logic', text: x.eta_text }) : null, late ? h('div', { class: 'logic', style: 'color:var(--bad)', text: 'Past the expected date: check Shopify and mark received in Settings.' }) : null),
            h('td', { class: 'logic' }, x.note || '', x.source ? h('div', { text: 'Source: ' + x.source }) : null))
        })))))
  }
  function stockCard(name, units, effective, need30, countedAt, source, cover, lead, note) {
    const ratio = units == null || !need30 ? null : Math.min(1, effective / need30)
    const cls = cover == null ? 'na' : cover < (lead || 0) ? 'bad' : cover < (lead || 0) + 14 ? 'warn' : 'good'
    const label = cover == null ? 'needs input' : cover < (lead || 0) ? 'below lead time' : cover < (lead || 0) + 14 ? 'reorder window' : 'healthy'
    return h('div', { class: 'card c4 tile' },
      h('div', { class: 'card-head' }, h('div', null, h('h3', { text: name }), h('div', { class: 'hint', text: `${source}${countedAt ? ' · ' + fmtDate(countedAt) + ' ' + fmtTime(countedAt) : ''}` })), h('div', { class: 'tools' }, h('span', { class: `status ${cls}`, text: label }))),
      h('div', { class: 'value' }, units == null ? '–' : fmtInt(units), h('small', { text: 'units' })),
      h('div', { class: `meter ${cls === 'na' ? '' : cls}` },
        h('div', { class: 'row' }, h('span', { text: 'vs 30-day need' }), h('span', { text: need30 ? `${fmtInt(need30)} needed` : 'need unknown' })),
        h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${ratio == null ? 0 : ratio * 100}%` }))),
      h('div', { class: 'note' }, h('b', null, cover == null ? '–' : (cover >= HORIZON ? `${HORIZON}+` : fmt1(cover)) + ' days'), ' of cover under the current scenario', lead != null ? ` · lead time ${lead} d` : ' · lead time not set'),
      note ? h('div', { class: 'note', text: note }) : null)
  }

  // ----- Panel 3: the 30-day need -----
  function needSection(d, dec) {
    const S = d.settings
    const sec = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'The 30-day need' }), h('span', { class: 'why', text: 'Committed renewals (known) + new orders at run rate + what scaling adds. Drag the slider to test a scale.' })))
    const grid = h('div', { class: 'grid' })
    const n = dec.need30
    const total = Math.max(1, n.total)
    const parts = [
      { name: 'Committed renewals', v: n.committed, c: SERIES[2], src: d.renewals ? (d.renewals.source === 'loop' ? `Loop · ${fmtInt(d.renewals.subscriptions)} subscriptions due` : `estimate from ${fmtInt(d.renewals.subscriptions)} renewal orders in the last 30 d`) : 'no data' },
      { name: 'Baseline new orders', v: n.baseline, c: SERIES[0], src: d.runRate ? `${fmt1(d.runRate.newUnitsPerDay)} units/day over the last ${d.runRate.baselineDays} d` : 'no data' },
      { name: `Scale uplift (${state.scaleDays} d at ${S.scale_pct}%/day)`, v: n.scaled, c: SERIES[1], src: state.scaleDays ? `demand holds at ${fmt1((d.runRate?.newUnitsPerDay || 0) * Math.pow(1 + S.scale_pct / 100, state.scaleDays))} units/day after the run` : 'no scale selected' },
    ]
    const slider = h('input', { type: 'range', min: 0, max: 10, step: 1, value: state.scaleDays, 'aria-label': 'Days of scaling' })
    slider.addEventListener('input', () => { state.scaleDays = Number(slider.value); render() })
    grid.append(h('div', { class: 'card c6' },
      h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Units needed in the next 30 days' }), h('div', { class: 'hint', text: 'Three inputs, summed' }))),
      h('div', { class: 'value', style: 'font-size:34px;font-weight:600' }, fmtInt(n.total), h('small', { text: 'units' })),
      h('div', { class: 'stack' }, parts.map((p) => h('div', { style: `width:${(p.v / total) * 100}%;background:${p.c}`, title: p.name }))),
      h('div', { class: 'stack-key' }, parts.map((p) => h('div', { class: 'r' }, h('i', { style: `background:${p.c}` }), h('span', null, p.name, ' ', h('span', { class: 'src', text: '· ' + p.src })), h('b', { text: fmtInt(p.v) })))),
      h('h3', { style: 'margin-top:18px', text: 'Scale scenario' }),
      h('div', { class: 'slider' }, slider, h('div', { class: 'n' }, String(state.scaleDays), h('small', { text: ' days' }))),
      h('div', { class: 'ticks' }, ['0', '3', '7', '10'].map((t) => h('span', { text: t }))),
      h('div', { class: 'note' }, 'Budgets scale ', h('b', null, `${S.scale_pct}% per day`), ' while ads hit KPI, then hold. Last breakthrough ran 3 days; "we could technically do 7, 10 days in a row."'),
      dec.maxN != null ? h('div', { class: 'note' }, h('b', null, `Longest safe scale: ${dec.maxNLabel}`), ' before finished goods fall inside the lead time.') : null))
    // Projection: cumulative demand vs stock, next 45 days
    const H = 45
    const labels = Array.from({ length: H }, (_, i) => new Date(Date.now() + (i + 1) * 86400e3).toISOString().slice(0, 10))
    let cum = 0, cum0 = 0
    const cumS = dec.curve.slice(0, H).map((v) => (cum += v))
    const cumB = dec.base.slice(0, H).map((v) => (cum0 += v))
    const stock = labels.map(() => dec.finished ?? 0)
    const series = [{ name: 'Cumulative demand (scenario)', values: cumS, color: SERIES[1], format: fmtInt }, { name: 'Cumulative demand (no scale)', values: cumB, color: SERIES[0], format: fmtInt }]
    if (dec.finished != null) series.push({ name: 'Finished goods on hand', values: stock, color: SERIES[3], dashed: true, format: fmtInt })
    grid.append(chartCard('proj', 'Stock vs demand, next 45 days', dec.stockout ? `Scenario line crosses stock around ${fmtDate(dec.stockout)}` : 'Where the demand line crosses the stock line is the stockout', () => lineChart({ labels, series, height: 230, bandIdx: dec.coverF != null && dec.coverF < H ? Math.floor(dec.coverF) : null }),
      { span: 'c6', headers: ['Day', 'Scenario', 'No scale', 'Stock'], rows: labels.map((l, i) => [dayLabel(l), fmtInt(cumS[i]), fmtInt(cumB[i]), fmtInt(stock[i])]), legend: series.map((sr) => ({ name: sr.name, color: sr.color })) }))
    // Renewals by week
    if (d.renewals) grid.append(h('div', { class: 'card c4' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Renewals due by week' }), h('div', { class: 'hint', text: d.renewals.source === 'loop' ? 'From Loop Subscriptions' : 'Estimate: recurring orders billed in the last 30 days, by week' }))),
      hbars(d.renewals.weeks.slice(0, 5).map((v, i) => ({ label: i < 4 ? `Week ${i + 1}` : 'Days 29-30', value: v })), { color: SERIES[2], total: d.renewals.units })))
    grid.append(h('div', { class: 'card c4' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Run rate' }), h('div', { class: 'hint', text: `New (non-renewal) demand, last ${S.baseline_days} days` }))),
      h('div', { class: 'value', style: 'font-size:28px;font-weight:600' }, d.runRate ? fmt1(d.runRate.newUnitsPerDay) : '–', h('small', { text: 'units / day' })),
      d.runRate ? delta(d.runRate.newUnitsPerDay, d.runRate.priorNewUnitsPerDay) : null,
      h('div', { class: 'note' }, d.runRate ? `${fmt1(d.runRate.newOrdersPerDay)} orders/day · ${fmt1(d.runRate.unitsPerNewOrder)} units per order` : 'Waiting for order history')))
    grid.append(h('div', { class: 'card c4' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Daily demand after scaling' }), h('div', { class: 'hint', text: 'Units per day, day 1 to 30' }))),
      h('div', { class: 'chart' }, lineChart({ labels: labels.slice(0, 30), height: 150, sparse: true, series: [{ name: 'Scenario', values: dec.curve.slice(0, 30), color: SERIES[1], format: fmt1 }, { name: 'No scale', values: dec.base.slice(0, 30), color: SERIES[0], format: fmt1 }] })),
      h('div', { class: 'legend' }, h('span', { class: 'k' }, h('i', { style: `background:${SERIES[1]}` }), 'Scenario'), h('span', { class: 'k' }, h('i', { style: `background:${SERIES[0]}` }), 'No scale'))))
    sec.append(grid)
    return sec
  }

  // ----- Panel 4: the reorder decision -----
  function reorderSection(d, dec) {
    const S = d.settings
    const sec = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'Reorder decision' }), h('span', { class: 'why', text: 'The automated suggestions. Everything above is input to this table.' })))
    const grid = h('div', { class: 'grid' })
    const rows = [
      ['Days of cover remaining', dec.coverF == null ? (dec.noSales ? 'needs sales history' : '–') : `${dec.coverLabel} days`, `Finished goods on hand (${fmtInt(dec.finished)}${dec.backlog ? ', after ' + fmtInt(dec.backlog) + ' owed' : ''}) ÷ projected daily demand`, dec.coverF == null ? 'na' : dec.coverF < dec.leadF ? 'bad' : dec.coverF < dec.leadF + 14 ? 'warn' : 'good'],
      ['Order packaging by', dec.orderPackagingBy ? fmtDateLong(dec.orderPackagingBy) : 'needs packaging count + lead time', `Days of cover (packaging${dec.coverP != null ? ': ' + (dec.coverP >= HORIZON ? `${HORIZON}+` : fmt1(dec.coverP)) + ' d' : ''}) minus packaging lead time${S.lead_packaging != null ? ' (' + S.lead_packaging + ' d)' : ' (not set)'} minus ${dec.safety} d safety`, dec.orderPackagingBy ? (dec.orderPackagingBy < new Date() ? 'bad' : (dec.orderPackagingBy - Date.now()) / 86400e3 < 7 ? 'warn' : 'good') : 'na'],
      ['Order finished goods by', dec.orderFinishedBy ? fmtDateLong(dec.orderFinishedBy) : 'needs finished-goods count', `Days of cover minus ${dec.leadF} days (${dec.packagingOk ? 'packaging on hand' : 'no packaging on hand, so the full ' + S.lead_finished_without_packaging + ' d'}) minus ${dec.safety} d safety`, dec.orderFinishedBy ? (dec.orderFinishedBy < new Date() ? 'bad' : (dec.orderFinishedBy - Date.now()) / 86400e3 < 7 ? 'warn' : 'good') : 'na'],
      ['Can we scale?', dec.verdict === 'yes' ? 'Yes' : dec.verdict === 'no' ? 'No' : 'Unknown', dec.reason, dec.verdict === 'yes' ? 'good' : dec.verdict === 'no' ? 'bad' : 'na'],
    ]
    grid.append(h('div', { class: 'card c7', style: 'grid-column: span 12' },
      h('table', { class: 'dtable' }, h('thead', null, h('tr', null, h('th', { text: 'Output' }), h('th', { text: 'Today' }), h('th', { text: 'Logic' }))),
        h('tbody', null, rows.map((r, i) => h('tr', null, h('td', { class: 'out', text: r[0] }), h('td', null, h('span', { class: `status ${r[3]}`, text: r[1] })), h('td', { class: 'logic', text: r[2] })))))))
    // Suggestions
    const sug = []
    const daysTo = (dt) => Math.round((dt - Date.now()) / 86400e3)
    if (dec.verdict === 'no') sug.push({ cls: 'bad', ic: '!', t: `Do not scale ${state.scaleDays} days right now.`, s: dec.maxN != null && dec.maxN > 0 ? `Up to ${dec.maxNLabel} is safe. Re-check after the next batch lands.` : 'Place the finished-goods order first.' })
    if (dec.verdict === 'yes' && dec.maxN != null) sug.push({ cls: 'good', ic: '✓', t: `Scaling ${state.scaleDays} days is covered.`, s: dec.maxN === MAX_SCALE ? `Stock covers at least ${MAX_SCALE} days of scaling.` : `Longest safe run is ${dec.maxNLabel}. Beyond that, stock runs out before a reorder could land.` })
    const inbS = inboundSummary(S)
    if (inbS.finished) sug.push({ cls: 'warn', ic: 'I', t: `${fmtInt(inbS.finished)} finished units are already on the way (not in Shopify yet).`, s: 'Batches with a date (or an estimate from the bags\' ETA) are counted from the day they land; batches with no date are not. Mark a batch received once it shows in Shopify, or it is counted twice.' })
    if (inbS.packaging) sug.push({ cls: '', ic: 'I', t: `${fmtInt(inbS.packaging)} bags are on the way to the capsule factory.`, s: 'Not counted in packaging on hand until they arrive and are counted.' })
    if (dec.orderFinished > 0 && dec.orderFinishedBy) sug.push({ cls: daysTo(dec.orderFinishedBy) <= 7 ? 'warn' : '', ic: 'F', t: `Order ${fmtInt(dec.orderFinished)} finished units by ${fmtDateLong(dec.orderFinishedBy)}${daysTo(dec.orderFinishedBy) < 0 ? ' (overdue)' : ''}.`, s: `Covers the ${dec.leadF}-day lead time plus 30 days plus ${dec.safety} days safety under the current scenario${S.moq_finished ? ', rounded up to the ' + fmtInt(S.moq_finished) + ' MOQ' : ''}${S.unit_cost_finished ? ' · ~' + fmtMoney(dec.orderFinished * S.unit_cost_finished) : ''}.` })
    if (dec.orderPackaging != null && dec.orderPackaging > 0) sug.push({ cls: dec.orderPackagingBy && daysTo(dec.orderPackagingBy) <= 7 ? 'warn' : '', ic: 'P', t: `Order ${fmtInt(dec.orderPackaging)} packaging units${dec.orderPackagingBy ? ' by ' + fmtDateLong(dec.orderPackagingBy) : ''}.`, s: `Enough for the next finished-goods batch plus packaging lead time${S.moq_packaging ? ', rounded up to the ' + fmtInt(S.moq_packaging) + ' MOQ' : ''}. Packaging on hand is what keeps the finished-goods lead time at ${S.lead_finished_with_packaging} days instead of ${S.lead_finished_without_packaging}.` })
    if (!dec.packagingOk && dec.packaging != null) sug.push({ cls: 'warn', ic: 'P', t: 'Packaging is below one month of demand.', s: `Until it is replenished the finished-goods lead time is ${S.lead_finished_without_packaging} days, not ${S.lead_finished_with_packaging}.` })
    if (dec.packaging == null) sug.push({ cls: 'warn', ic: '?', t: 'Enter packaging on hand.', s: 'Settings → Stock on hand. Without it the packaging reorder date cannot be computed.' })
    if (S.lead_packaging == null) sug.push({ cls: 'warn', ic: '?', t: 'Confirm the packaging lead time with Calvin.', s: 'He gave 22 days for product and 10 with packaging in hand, but not how long packaging itself takes.' })
    if (!S.moq_finished || !S.moq_packaging) sug.push({ cls: '', ic: '?', t: 'Add minimum order quantities and unit costs.', s: 'Suggested quantities then round up to the MOQ and show the cash needed.' })
    if (d.fulfilment && d.fulfilment.unfulfilled.buckets['4-7 days'] + d.fulfilment.unfulfilled.buckets['8-14 days'] + d.fulfilment.unfulfilled.buckets['15+ days'] > 0) sug.push({ cls: 'warn', ic: 'Z', t: `${fmtInt(d.fulfilment.unfulfilled.count - d.fulfilment.unfulfilled.buckets['0-3 days'])} orders unfulfilled for more than 3 days.`, s: 'Raise with Zendrop today; these are the ones that turn into chargebacks.' })
    grid.append(h('div', { class: 'card', style: 'grid-column: span 12' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Suggested actions' }), h('div', { class: 'hint', text: 'Recomputed on every refresh and every slider move' }))),
      h('div', { class: 'suggest' }, sug.map((x) => h('div', { class: `s ${x.cls}` }, h('span', { class: 'ic', text: x.ic }), h('div', null, x.t, h('small', { text: x.s })))))))
    sec.append(grid)
    return sec
  }

  // ----- Panel 5: ops queues -----
  function opsSection(d) {
    const sec = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'Ops queues' }), h('span', { class: 'why', text: 'Open issues with Zendrop and escalations in ClickUp.' })))
    const grid = h('div', { class: 'grid' })
    const zd = d.ops.zendrop
    const noInnadermRows = zd && !zd.error && zd.tabs && zd.tabs.every((t) => t.error || !t.rowsInnaderm)
    if (noInnadermRows) {
      const skipped = zd.tabs.reduce((n, t) => n + (t.skippedOther || 0), 0)
      grid.append(h('div', { class: 'card c4 setup' }, h('h3', { text: 'Zendrop issues' }), h('p', { text: `No Innaderm (#INN) orders in this Zendrop sheet${skipped ? `: ${fmtInt(skipped)} rows from other stores are hidden` : ''}. If Innaderm has its own Zendrop sheet, paste its id in Settings → Sources and open issues show here.` })))
    } else if (zd && !zd.error && zd.tabs) {
      for (const t of zd.tabs) {
        if (t.error) { grid.append(h('div', { class: 'card c4' }, h('h3', { text: t.name }), h('p', { class: 'muted', text: t.error }))); continue }
        const topics = Object.entries(t.byTopic).sort((a, b) => b[1] - a[1]).slice(0, 7)
        grid.append(h('div', { class: 'card c4' },
          h('div', { class: 'card-head' }, h('div', null, h('h3', { text: `Zendrop · ${t.name}` }), h('div', { class: 'hint', text: `${fmtInt(t.open)} open · ${fmtInt(t.raised7)} raised and ${fmtInt(t.resolved7)} resolved in 7 d · oldest ${fmtInt(t.oldestDays)} d` })), h('div', { class: 'tools' }, h('a', { class: 'tbtn', href: `https://docs.google.com/spreadsheets/d/${zd.sheetId}/edit#gid=${t.gid}`, target: '_blank', rel: 'noopener', text: 'Open sheet' }))),
          topics.length ? hbars(topics.map(([k, v]) => ({ label: k, value: v })), { color: SERIES[2], total: t.open }) : h('p', { class: 'muted', text: 'No open issues.' }),
          t.openRows.length ? h('div', { class: 'list', style: 'margin-top:10px' }, t.openRows.slice(0, 5).map((r) => h('div', { class: 'it' }, h('span', null, h('b', { text: r.order }), ' ', h('span', { class: 'm', text: r.topic })), h('span', { class: 'age' + (r.ageDays > 14 ? ' bad' : ''), text: r.ageDays == null ? '' : r.ageDays + ' d' })))) : null))
      }
    } else grid.append(h('div', { class: 'card c4' }, h('h3', { text: 'Zendrop sheet' }), h('p', { class: 'muted', text: zd?.error || 'Not available' })))
    const cu = d.ops.clickup
    if (!d.integrations.clickup.configured) grid.append(h('div', { class: 'card c4 setup' }, h('h3', { text: 'ClickUp escalations' }), h('p', null, 'Add ', h('code', null, 'INNADERM_CLICKUP_TOKEN'), ' (a personal API token) in Vercel to show open Founder Escalations and Ops Overview tasks here.')))
    else if (cu?.error) grid.append(h('div', { class: 'card c4' }, h('h3', { text: 'ClickUp' }), h('p', { class: 'muted', text: cu.error })))
    else for (const l of cu?.lists || []) {
      grid.append(h('div', { class: 'card c4' },
        h('div', { class: 'card-head' }, h('div', null, h('h3', { text: `ClickUp · ${l.name}` }), h('div', { class: 'hint', text: l.error || `${fmtInt(l.total)} open · ${fmtInt(l.overdue)} overdue · ${fmtInt(l.unassigned)} unassigned` })), h('div', { class: 'tools' }, h('a', { class: 'tbtn', href: `https://app.clickup.com/90121504327/v/l/li/${l.id}`, target: '_blank', rel: 'noopener', text: 'Open list' }))),
        l.byStatus ? hbars(Object.entries(l.byStatus).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => ({ label: k, value: v })), { color: SERIES[0], total: l.total }) : null,
        l.tasks?.length ? h('div', { class: 'list', style: 'margin-top:10px' }, l.tasks.slice(0, 6).map((t) => h('div', { class: 'it' }, h('span', null, h('a', { href: t.url, target: '_blank', rel: 'noopener', text: t.name }), ' ', h('span', { class: 'm', text: t.status + (t.assignees.length ? ' · ' + t.assignees.join(', ') : '') })), h('span', { class: 'age' + (t.overdue ? ' bad' : ''), text: t.due ? (t.overdue ? 'overdue ' : 'due ') + fmtDate(t.due) : '' })))) : h('p', { class: 'muted', text: 'Nothing open.' })))
    }
    sec.append(grid)
    return sec
  }

  // ---------- settings drawer (admin) ----------
  function openDrawer() { state.drawer = true; state.newKey = null; if (!DEMO && !state.data && !state.cs && !state.boardSettings) api('/settings').then((r) => { state.boardSettings = r.settings; state.boardMeta = r.meta; render() }).catch(() => {}); if (DEMO && !state.data) state.data = demoData(); render(); if (!DEMO) api('/keys').then((r) => { state.keys = r.keys; render() }).catch(() => {}) }
  function closeDrawer() { state.drawer = false; state.inboundEdit = null; render() }
  // Inbound stock editor: status, units, ETA; "received" once it shows in Shopify.
  function inboundEditor(S) {
    const list = (state.inboundEdit ||= JSON.parse(JSON.stringify(Array.isArray(S.inbound_stock) ? S.inbound_stock : [])))
    const msg = h('span', { class: 'msg' })
    const save = async () => {
      msg.textContent = 'Saving…'
      try {
        if (DEMO) { S.inbound_stock = JSON.parse(JSON.stringify(list)); msg.textContent = 'Saved (demo)'; render(); return }
        const r = await api('/settings', { method: 'PUT', body: { inbound_stock: list } })
        msg.textContent = r.errors?.length ? r.errors.join('; ') : 'Saved'
        state.inboundEdit = null; state.data = null; state.boardSettings = null
        await load(); state.drawer = true; render()
      } catch (e) { msg.textContent = e.message }
    }
    const row = (x, i) => h('div', { class: 'inrow' },
      h('select', { onchange: (e) => { x.item = e.target.value } }, [['finished', 'Finished goods'], ['packaging', 'Packaging']].map(([v, l]) => h('option', { value: v, selected: x.item === v, text: l }))),
      h('input', { type: 'number', min: 0, value: x.units, 'aria-label': 'Units', onchange: (e) => { x.units = Number(e.target.value) } }),
      h('select', { onchange: (e) => { x.status = e.target.value } }, Object.entries(INBOUND_LABEL).map(([v, l]) => h('option', { value: v, selected: x.status === v, text: v === 'received' ? 'Received (shows in Shopify)' : l }))),
      h('input', { type: 'date', value: x.eta || '', 'aria-label': 'Expected', onchange: (e) => { x.eta = e.target.value || null } }),
      h('input', { type: 'text', value: x.note || '', placeholder: 'note', onchange: (e) => { x.note = e.target.value } }),
      h('button', { class: 'tbtn', text: 'Remove', onclick: () => { list.splice(i, 1); render() } }))
    return h('div', null,
      h('h3', { text: 'Inbound stock (pending until it shows in Shopify)' }),
      h('div', { class: 'inlist' }, list.filter((x) => x.status !== 'received').map((x) => row(x, list.indexOf(x)))),
      list.some((x) => x.status === 'received') ? h('details', { style: 'font-size:12px;margin-top:6px' }, h('summary', { text: `${list.filter((x) => x.status === 'received').length} received` }), list.filter((x) => x.status === 'received').map((x) => row(x, list.indexOf(x)))) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost sm', text: 'Add inbound', onclick: () => { list.push({ id: 'in-' + Date.now(), item: 'finished', units: 0, status: 'ordered', to: 'Zendrop', eta: null, note: '' }); render() } }), h('button', { class: 'btn sm', text: 'Save inbound', onclick: save }), msg))
  }
  function drawer() {
    if (!state.drawer || state.me.role !== 'admin') return h('div')
    const S = state.data?.settings || state.cs?.settings || state.boardSettings || {}
    const meta = state.data?.settingsMeta || state.cs?.settingsMeta || state.boardMeta || {}
    const form = {}
    const F = (key, label, help, type = 'number', opts) => {
      let input
      if (opts) { input = h('select', null, opts.map(([v, l]) => h('option', { value: v, selected: S[key] === v, text: l }))) }
      else input = h('input', { type, value: S[key] ?? '', step: 'any', min: 0, placeholder: '–' })
      form[key] = input
      const m = meta[key]
      return h('div', { class: 'field' }, h('label', { text: label }), input, h('div', { class: 'help', text: help + (m ? ` · set ${fmtDate(m.at)} by ${m.by || '?'}` : '') }))
    }
    const msg = h('div', { class: 'msg' })
    const save = async () => {
      const patch = {}
      for (const [k, el] of Object.entries(form)) patch[k] = el.value === '' ? null : el.tagName === 'SELECT' || el.type !== 'number' ? el.value : Number(el.value)
      if (patch.finished_on_hand != null) patch.finished_counted_at = new Date().toISOString()
      if (patch.packaging_on_hand != null && patch.packaging_on_hand !== S.packaging_on_hand) patch.packaging_counted_at = new Date().toISOString()
      msg.textContent = 'Saving…'
      try {
        if (DEMO) { Object.assign(S, patch); msg.textContent = 'Saved (demo, not persisted)'; render(); return }
        const r = await api('/settings', { method: 'PUT', body: patch })
        msg.textContent = r.errors?.length ? 'Saved with notes: ' + r.errors.join('; ') : 'Saved'
        if (state.view === 'cs') { state.data = null; await loadCs() } else if (state.view === 'board') { const r = await api('/settings'); state.boardSettings = r.settings; state.boardMeta = r.meta; await loadBoard(true) } else { state.cs = null; await load() }
        state.drawer = true; render()
      } catch (e) { msg.textContent = e.message }
    }
    const keyName = h('input', { type: 'text', placeholder: 'Who is this key for? e.g. Calvin' })
    const keyRole = h('select', null, h('option', { value: 'viewer', text: 'Viewer (all tabs, no settings)' }), h('option', { value: 'support', text: 'Customer support (Support board + Refund matrix only)' }), h('option', { value: 'admin', text: 'Admin (can edit inputs and keys)' }))
    const issue = async () => {
      try {
        const r = DEMO ? { key: 'inn_demo0000-demo0000-demo0000-demo0000', name: keyName.value } : await api('/keys', { method: 'POST', body: { name: keyName.value, role: keyRole.value } })
        state.newKey = r
        if (!DEMO) state.keys = (await api('/keys')).keys
        render()
      } catch (e) { alert(e.message) }
    }
    const revoke = async (k) => {
      if (!confirm(`Revoke the key for ${k.name}? They will be signed out everywhere.`)) return
      try { await api(`/keys?id=${k.id}`, { method: 'DELETE' }); state.keys = (await api('/keys')).keys; render() } catch (e) { alert(e.message) }
    }
    const panel = h('div', { class: 'panel', role: 'dialog', 'aria-label': 'Settings' },
      h('div', { style: 'display:flex;align-items:center;gap:10px' }, h('h2', { text: 'Settings' }), h('button', { class: 'btn ghost sm', style: 'margin-left:auto', text: 'Close', onclick: closeDrawer })),
      h('h3', { text: 'Stock on hand' }),
      h('div', { class: 'form' },
        F('finished_source', 'Finished goods source', 'Shopify sums every tracked variant; manual uses the count below', null, [['shopify', 'Shopify inventory'], ['manual', 'Manual count']]),
        F('finished_on_hand', 'Finished goods on hand (manual)', 'units counted; only used when source is manual'),
        F('packaging_on_hand', 'Packaging on hand', 'units of packaging ready for the manufacturer'),
        F('packaging_per_unit', 'Packaging per finished unit', 'usually 1')),
      inboundEditor(S),
      h('h3', { text: 'Lead times (days)' }),
      h('div', { class: 'form' },
        F('lead_finished_with_packaging', 'Finished goods, packaging on hand', 'Calvin: "they only need like 10 days"'),
        F('lead_finished_without_packaging', 'Finished goods, no packaging', 'Calvin: "it takes 22 days"'),
        F('lead_packaging', 'Packaging lead time', 'not given in the brief - confirm with Calvin'),
        F('safety_days', 'Safety buffer', 'days added on top of every lead time')),
      h('h3', { text: 'Order sizes & cost' }),
      h('div', { class: 'form' },
        F('moq_finished', 'MOQ finished goods', 'suggested quantities round up to this'),
        F('moq_packaging', 'MOQ packaging', ''),
        F('unit_cost_finished', 'Unit cost finished ($)', 'shows cash needed per suggestion'),
        F('unit_cost_packaging', 'Unit cost packaging ($)', '')),
      h('h3', { text: 'Demand model' }),
      h('div', { class: 'form' },
        F('baseline_days', 'Run-rate window (days)', 'new-order units per day are averaged over this window'),
        F('scale_pct', 'Scale % per day', 'Calvin: "we scale budgets by 20% per day"'),
        F('scale_days_default', 'Default scale days', 'where the slider starts')),
      h('h3', { text: 'Customer service' }),
      h('div', { class: 'form' },
        F('cs_response_target_hours', 'Reply within (hours)', 'Calvin: "keep it under 24 hours"'),
        F('dispute_rate_pct', 'Dispute rate (%)', 'from Shopify Payments; 0.9% on 12 Oct'),
        F('dispute_threshold_pct', 'Hold threshold (%)', 'processor hold at 1%'),
        F('dispute_rate_at', 'Dispute rate as of', 'date you read the rate', 'date')),
      h('h3', { text: 'Support board' }),
      h('div', { class: 'form' },
        F('cs_ship_eta_text', 'Ship date for unshipped orders', 'e.g. Friday 31 October. Blank = drafts ask the agent to confirm with Calvin', 'text'),
        F('cs_discount_code', 'Discount code in replies', 'handover: WELCOME15', 'text'),
        F('cs_minutes_per_ticket', 'Minutes per ticket', 'used for hours-saved estimates'),
        F('cs_autodraft_signature', 'Auto-draft sign-off', 'name on drafts the system writes', 'text')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', text: 'Save inputs', onclick: save }), msg),
      h('h3', { text: 'Access keys' }),
      h('p', { class: 'muted', style: 'font-size:12.5px;margin:0 0 8px', text: 'One key per person. Revoking a key signs that person out everywhere. The admin key from Vercel (INNADERM_ADMIN_KEY) is listed under your name once it has been used.' }),
      h('div', { class: 'form' }, h('div', { class: 'field' }, h('label', { text: 'Name' }), keyName), h('div', { class: 'field' }, h('label', { text: 'Role' }), keyRole)),
      h('div', { class: 'actions' }, h('button', { class: 'btn', text: 'Issue key', onclick: issue })),
      state.newKey ? h('div', { class: 'newkey' }, `New key for ${state.newKey.name}. Copy it now; it is not shown again.`, h('code', { text: state.newKey.key }), h('button', { class: 'btn sm ghost', text: 'Copy', onclick: () => navigator.clipboard?.writeText(state.newKey.key) })) : null,
      h('div', { style: 'margin-top:12px' }, (state.keys || []).map((k) => h('div', { class: 'keyrow' },
        h('div', null, h('b', { text: k.name }), k.you ? ' (you)' : '', h('div', { class: 'm', text: `${roleLabel(k.role)} · created ${fmtDate(k.createdAt)}${k.lastUsedAt ? ' · last used ' + fmtDate(k.lastUsedAt) : ' · never used'}${k.revokedAt ? ' · REVOKED ' + fmtDate(k.revokedAt) : ''}` })),
        !k.revokedAt && !k.you ? h('button', { class: 'btn sm danger', text: 'Revoke', onclick: () => revoke(k) }) : h('span')))),
      h('h3', { text: 'Sources' }),
      h('p', { class: 'muted', style: 'font-size:12.5px', text: `Shopify store: ${state.data?.integrations.shopify.store}. Zendrop sheet id: ${S.zendrop_sheet_id}. ClickUp lists: ${(S.clickup_lists || []).map((l) => l.name).join(', ')}. Change these in Vercel env / the settings API.` }))
    return h('div', { class: 'drawer open' }, h('div', { class: 'scrim', onclick: closeDrawer }), panel)
  }

  // ---------- Customer service tab (support Gmail) ----------
  // Customer address; when the full address is known it opens all their mail.
  function customerEl(t) {
    if (!t.customer) return null
    return t.customerLink ? h('a', { class: 'cust', href: t.customerLink, target: '_blank', rel: 'noopener', title: 'All emails from this customer', text: t.customer }) : t.customer
  }
  // Calvin, 12 Oct: % of tickets by type, ageing buckets, average response
  // time per agent, abnormal spikes, and which types to automate.
  async function loadCs() {
    if (DEMO) { state.cs = demoCs(); render(); return }
    state.csLoading = true; state.csError = null; render()
    try { state.cs = await api(`/cs?days=${state.days}`) } catch (e) { state.csError = e.message }
    state.csLoading = false; render()
  }

  const hrsTxt = (v) => (v == null ? '–' : v < 1 ? Math.round(v * 60) + ' min' : hours(v))
  const pctTxt = (v) => (v == null ? '–' : Math.round(v) + '%')
  const FLAG_LABEL = { chargeback: 'Chargeback', legal: 'Legal / BBB', reaction: 'Reaction', angry: 'Angry' }
  const AUTO_LABEL = { high: 'Automate', medium: 'Macro + check', low: 'Human', never: 'Never automate' }
  function tag(text, cls = '') { return h('span', { class: 'tag ' + cls, text }) }
  // Loop subscription state on each ticket (Subscribed / Paused / Cancelled).
  const SUB_CLS = { Subscribed: 'good', Paused: 'warn', Cancelled: 'bad' }
  const subWhen = (e) => (e ? new Date(e * (e < 1e12 ? 1000 : 1)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null)
  function subTag(t) {
    const s = t.subscription
    if (!s) return null
    if (s.source === 'orders') return h('span', { class: 'tag', title: 'Has subscription orders. Connect Loop (INNADERM_LOOP_TOKEN) to see if it is active, paused or cancelled.', text: 'Subscriber?' })
    if (s.error) return h('span', { class: 'tag', title: 'Could not check Loop: ' + s.error, text: 'Sub: ?' })
    if (!s.subs.length) return null
    const top = s.subs[0]
    const extra = top.status === 'ACTIVE' && top.next ? ` · bills ${subWhen(top.next)}` : top.status === 'PAUSED' && top.pausedUntil ? ` · until ${subWhen(top.pausedUntil)}` : ''
    return h('span', { class: 'tag ' + (SUB_CLS[s.state] || ''), title: s.subs.length > 1 ? `${s.subs.length} subscriptions in Loop` : 'From Loop', text: s.state + extra })
  }
  function subDetail(t, b) {
    const s = t.subscription
    if (!s) return h('p', { class: 'muted', style: 'margin:4px 0', text: b.loopReady ? 'No subscription in Loop for this email.' : 'No subscription orders. (Loop not connected, so this only checks orders.)' })
    if (s.source === 'orders') return h('p', { class: 'muted', style: 'margin:4px 0', text: 'Has subscription orders, but Loop is not connected, so active / paused / cancelled can\'t be shown. Check Loop before replying, or add INNADERM_LOOP_TOKEN in Vercel.' })
    if (s.error) return h('p', { class: 'muted', style: 'margin:4px 0', text: `Could not check Loop (${s.error}). Check Loop before replying.` })
    if (!s.subs.length) return h('p', { class: 'muted', style: 'margin:4px 0', text: 'No subscription in Loop for this email.' })
    return h('div', { style: 'display:flex;flex-wrap:wrap;gap:6px;margin:4px 0' }, s.subs.map((x) => {
      const state = { ACTIVE: 'Subscribed', PAUSED: 'Paused', CANCELLED: 'Cancelled', EXPIRED: 'Cancelled' }[x.status] || x.status
      const when = x.status === 'ACTIVE' && x.next ? `, next billing ${subWhen(x.next)}` : x.status === 'PAUSED' && x.pausedUntil ? ` until ${subWhen(x.pausedUntil)}` : x.cancelledAt ? ` ${subWhen(x.cancelledAt)}` : ''
      return h('span', { class: 'tag ' + (SUB_CLS[state] || ''), text: `${state}${when}${x.id ? ` · #${x.id}` : ''}` })
    }))
  }
  function ppDelta(cur, prev, upGood = false) {
    if (prev == null || cur == null) return h('span', { class: 'muted', text: 'new' })
    const d = Math.round(cur - prev)
    return h('span', { class: d === 0 ? 'flat' : (d > 0) === upGood ? 'up' : 'down', text: d === 0 ? '±0 pts' : `${d > 0 ? '▲' : '▼'} ${Math.abs(d)} pts` })
  }

  // Vertical bars for a 24-hour profile, hover per bar.
  function columnChart(values, labels, { color = 'var(--s1)', height = 160, name = 'Messages' } = {}) {
    const W = 380, H = height, m = { t: 10, r: 6, b: 22, l: 28 }
    const iw = W - m.l - m.r, ih = H - m.t - m.b, n = values.length
    const max = Math.max(1, ...values) * 1.1
    const bw = iw / n
    const y = (v) => m.t + ih - (v / max) * ih
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' })
    const grid = s('g', { class: 'grid' }); const ax = s('g', { class: 'axis' })
    niceTicks(max, 3).forEach((t) => { grid.append(s('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) })); ax.append(s('text', { x: m.l - 6, y: y(t) + 4, 'text-anchor': 'end', text: fmtCompact(t) })) })
    svg.append(grid)
    values.forEach((v, i) => {
      const x = m.l + i * bw + 1, w = Math.max(1, bw - 2), top = y(v), hgt = m.t + ih - top
      const r = Math.min(4, w / 2, hgt)
      svg.append(s('path', { d: hgt <= 0 ? '' : `M${x},${m.t + ih}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${m.t + ih}Z`, fill: color }))
      if (i % 6 === 0) ax.append(s('text', { x: x + w / 2, y: H - 6, 'text-anchor': 'middle', text: labels[i] }))
      const hit = s('rect', { class: 'hit', x: m.l + i * bw, y: m.t, width: bw, height: ih })
      hit.addEventListener('pointermove', (ev) => showTip(ev.clientX, ev.clientY, labels[i], [{ color, label: name, value: fmtInt(v) }]))
      hit.addEventListener('pointerleave', hideTip)
      svg.append(hit)
    })
    svg.append(s('line', { class: 'base', x1: m.l, x2: W - m.r, y1: y(0), y2: y(0) }))
    svg.append(ax)
    return svg
  }

  function csView() {
    const wrap = h('div', { class: 'wrap' + (state.csLoading && state.cs ? ' fade' : '') })
    if (state.csError) wrap.append(h('div', { class: 'banner bad' }, `Could not load: ${state.csError}`, h('button', { class: 'btn sm ghost', text: 'Retry', onclick: loadCs })))
    const c = state.cs
    if (!c) { if (!state.csError) wrap.append(h('div', { class: 'banner info', text: 'Loading customer service…' })); return wrap }
    if (!c.connected) { wrap.append(csSetup(c)); return wrap }
    const T = c.totals, target = c.target
    const tz = c.timezone

    // Headline
    const headline = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'Response time' }), h('span', { class: 'why', text: `Calvin's rule: every customer answered within ${target} hours. Slow replies turn into chargebacks.` })))
    headline.append(h('div', { class: 'kpis' },
      tile(`Answered within ${target} h`, pctTxt(T.withinTargetPct), null, T.withinTargetPctPrior != null ? h('div', { class: 'delta' }, ppDelta(T.withinTargetPct, T.withinTargetPctPrior, true), h('span', { class: 'muted', text: `vs prior ${state.days}d` })) : h('div', { class: 'delta' }, h('span', { class: 'muted', text: `${fmtInt(T.withinTargetOk)} of ${fmtInt(T.withinTargetJudged)} tickets` })), null),
      tile('Avg first response', hrsTxt(T.avgFrtHours), null, T.avgFrtHoursPrior != null ? delta(T.avgFrtHours, T.avgFrtHoursPrior, { upGood: false }) : h('div', { class: 'delta' }, h('span', { class: 'muted', text: `median ${hrsTxt(T.medFrtHours)}` })), null),
      tile('Avg response, every reply', hrsTxt(T.avgResponseHours), null, T.avgResponseHoursPrior != null ? delta(T.avgResponseHours, T.avgResponseHoursPrior, { upGood: false }) : h('div', { class: 'delta' }, h('span', { class: 'muted', text: `median ${hrsTxt(T.medResponseHours)}` })), null),
      tile('Waiting for a reply now', fmtInt(T.awaiting), null, h('div', { class: 'delta' }, h('span', { class: T.overTarget ? 'down' : 'up', text: T.overTarget ? `${fmtInt(T.overTarget)} over ${target} h` : `none over ${target} h` })), null),
      tile('New tickets', fmtInt(T.tickets), `${fmt1(T.perDay)}/day`, delta(T.tickets, T.ticketsPrior, { upGood: false }), sparkline(c.series.map((r) => r.tickets), SERIES[0]))))
    headline.append(h('div', { class: 'kpis', style: 'margin-top:14px' },
      mini('Solved in one reply', pctTxt(T.fcrPct), h('div', { class: 'delta' }, h('span', { class: 'muted', text: 'customer did not write again · target 60%' }))),
      mini('Replies sent', fmtInt(T.replies), delta(T.replies, T.repliesPrior)),
      mini('Repeat customers', fmtInt(T.repeatCustomers), h('div', { class: 'delta' }, h('span', { class: 'muted', text: `of ${fmtInt(T.uniqueCustomers)} wrote 2+ tickets` }))),
      mini('Risk-flagged tickets', fmtInt(T.flagged), h('div', { class: 'delta' }, h('span', { class: T.flaggedWaiting ? 'down' : 'flat', text: T.flaggedWaiting ? `${fmtInt(T.flaggedWaiting)} still waiting` : 'none waiting' }))),
      disputeMini(c.dispute)))
    wrap.append(headline)

    // What customers write about
    const cats = c.categories
    const topics = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'What customers write about' }), h('span', { class: 'why', text: 'Share of new tickets by type. A jump against the prior period is flagged.' })))
    const tg = h('div', { class: 'grid' })
    tg.append(chartCard('cs-cats', 'Tickets by type', `${fmtInt(T.tickets)} new tickets in ${state.days} days`, () => catBars(cats),
      { span: 'c8', headers: ['Type', 'Tickets', 'Share', 'Prior share', 'Avg first reply', 'Automation'], rows: cats.map((x) => [x.name, fmtInt(x.count), pctTxt(x.share), pctTxt(x.priorShare), hrsTxt(x.avgFrtHours), AUTO_LABEL[x.auto] || '']) }))
    const spikes = cats.filter((x) => x.spike)
    tg.append(h('div', { class: 'card c4' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Abnormal spikes' }), h('div', { class: 'hint', text: 'Types up 5+ points and 1.5x their usual share; days over twice the normal spread' }))),
      spikes.length || c.spikeDays.length
        ? h('div', { class: 'list' },
          spikes.map((x) => h('div', { class: 'it' }, h('span', null, h('b', { text: x.name }), ' ', h('span', { class: 'm', text: `${pctTxt(x.priorShare)} → ${pctTxt(x.share)} of tickets` })), tag('Spike', 'bad'))),
          c.spikeDays.map((d2) => h('div', { class: 'it' }, h('span', null, h('b', { text: dayLabel(d2.day) }), ' ', h('span', { class: 'm', text: `${fmtInt(d2.tickets)} tickets (normal ≈ ${fmtInt(d2.normal)})` })), tag('Busy day', 'warn'))))
        : h('p', { class: 'muted', text: 'Nothing abnormal in this period.' })))
    topics.append(tg)
    wrap.append(topics)

    // Automation candidates
    const autoRows = cats.filter((x) => x.auto === 'high' || x.auto === 'medium').slice(0, 6)
    const weekly = (n) => (n / state.days) * 7
    const autoTotal = autoRows.filter((x) => x.auto === 'high').reduce((a, x) => a + x.count, 0)
    const autoSec = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'What to automate first' }), h('span', { class: 'why', text: `Biggest repeatable types. Fully automatable types are ${pctTxt(T.tickets ? (autoTotal / T.tickets) * 100 : null)} of tickets (≈${fmtInt(weekly(autoTotal))} a week).` })))
    autoSec.append(h('div', { class: 'card' }, autoRows.length
      ? h('table', { class: 'dtable' }, h('thead', null, h('tr', null, h('th', { text: 'Type' }), h('th', { text: 'Share' }), h('th', { text: 'Per week' }), h('th', { text: 'How' }), h('th', { text: 'Suggested move' }))),
        h('tbody', null, autoRows.map((x) => h('tr', null, h('td', null, h('b', { text: x.name })), h('td', { text: pctTxt(x.share) }), h('td', { text: fmtInt(weekly(x.count)) }), h('td', null, tag(AUTO_LABEL[x.auto], x.auto === 'high' ? 'good' : 'warn')), h('td', { class: 'logic', text: x.play })))))
      : h('p', { class: 'muted', text: 'Not enough tickets yet.' })))
    wrap.append(autoSec)

    // Backlog & ageing
    const back = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'Backlog & ageing' }), h('span', { class: 'why', text: 'Tickets where the customer wrote last and nobody has replied. Archiving in Gmail takes a ticket off this list.' })))
    const bg = h('div', { class: 'grid' })
    bg.append(h('div', { class: 'card c4' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Waiting by age' }), h('div', { class: 'hint', text: `${fmtInt(T.awaiting)} tickets waiting · time since the customer last wrote` }))),
      hbars(Object.entries(c.ageing).map(([k, v], i) => ({ label: k, value: v, color: i === 0 ? SERIES[0] : 'var(--s4)' })), { total: T.awaiting }),
      h('div', { class: 'note', style: 'margin-top:10px;font-size:12px', text: 'Blue is inside the 24-hour rule; red is over it.' })))
    bg.append(h('div', { class: 'card c8' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Oldest waiting' }), h('div', { class: 'hint', text: 'Answer these first. The subject opens the thread in Gmail; the address opens every email from that customer.' }))),
      c.oldest.length ? h('div', { class: 'list', style: 'max-height:340px;overflow:auto' }, c.oldest.map((t) => h('div', { class: 'it' },
        h('span', null, h('a', { href: t.link, target: '_blank', rel: 'noopener', text: t.subject }), ' ', h('span', { class: 'm' }, t.category, t.customer ? ' · ' : null, customerEl(t), t.followUps ? ` · ${t.followUps} follow-up${t.followUps > 1 ? 's' : ''}` : null), ' ', (t.flags || []).map((f) => tag(FLAG_LABEL[f] || f, 'bad'))),
        h('span', { class: 'age' + (t.waitingHours > target ? ' bad' : ''), text: hrsTxt(t.waitingHours) }))))
        : h('p', { class: 'muted', text: 'Inbox zero. Nobody is waiting.' })))
    back.append(bg)
    wrap.append(back)

    // Team performance
    const team = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'Team & workload' }), h('span', { class: 'why', text: 'Who replied and how fast, taken from the name in each reply\'s sign-off.' })))
    const pg = h('div', { class: 'grid' })
    pg.append(chartCard('cs-flow', 'Tickets in, replies out', 'New tickets and replies sent per day', () => lineChart({
      labels: c.series.map((r) => r.day),
      series: [{ name: 'New tickets', values: c.series.map((r) => r.tickets), color: SERIES[0] }, { name: 'Replies sent', values: c.series.map((r) => r.replies), color: SERIES[1] }],
    }), { span: 'c8', headers: ['Day', 'New tickets', 'Customer messages', 'Replies sent'], rows: c.series.map((r) => [dayLabel(r.day), fmtInt(r.tickets), fmtInt(r.customerMsgs), fmtInt(r.replies)]), legend: [{ name: 'New tickets', color: SERIES[0] }, { name: 'Replies sent', color: SERIES[1] }] }))
    const fb = Object.entries(c.frtBuckets)
    pg.append(h('div', { class: 'card c4' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'First reply speed' }), h('div', { class: 'hint', text: 'New tickets in the period, by time to first reply' }))),
      hbars(fb.map(([k, v]) => ({ label: k, value: v, color: /24-48|48 h|No reply/.test(k) ? 'var(--s4)' : SERIES[0] })), { total: T.tickets })))
    pg.append(h('div', { class: 'card c8' }, h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'By agent' }), h('div', { class: 'hint', text: 'Unattributed = replies with no agent name in the sign-off' }))),
      c.agents.length ? h('div', { style: 'overflow:auto' }, tableView(['Agent', 'Replies', 'Avg response', 'Median', 'First replies', 'Avg first reply', `Within ${target} h`],
        c.agents.map((a) => [a.agent, fmtInt(a.replies), hrsTxt(a.avgResponseHours), hrsTxt(a.medResponseHours), fmtInt(a.firstReplies), hrsTxt(a.avgFrtHours), pctTxt(a.withinTargetPct)])))
        : h('p', { class: 'muted', text: 'No replies in this period.' })))
    const hourLabels = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0') + ':00')
    pg.append(chartCard('cs-hours', 'When customers write', `Customer messages by hour, ${tz.replace('_', ' ')} time`, () => columnChart(c.byHour, hourLabels, { color: SERIES[2], name: 'Customer messages', height: 190 }),
      { span: 'c4', headers: ['Hour', 'Messages'], rows: c.byHour.map((v, i) => [hourLabels[i], fmtInt(v)]) }))
    team.append(pg)
    wrap.append(team)

    // Risk
    const risk = h('section', { class: 'section' }, h('div', { class: 'sec-head' }, h('h2', { text: 'Dispute risk' }), h('span', { class: 'why', text: 'Tickets mentioning a chargeback, the bank, the BBB, a lawyer or a skin/stomach reaction. Escalate these to Calvin the same day.' })))
    risk.append(h('div', { class: 'card' }, c.risk.length ? h('div', { class: 'list' }, c.risk.map((r) => h('div', { class: 'it' },
      h('span', null, h('a', { href: r.link, target: '_blank', rel: 'noopener', text: r.subject }), ' ', h('span', { class: 'm' }, r.category, r.customer ? ' · ' : null, customerEl(r), ` · ${fmtDate(r.at)}`), ' ', r.flags.map((f) => tag(FLAG_LABEL[f] || f, 'bad'))),
      r.waiting ? tag('Waiting', 'bad') : tag('Replied', 'good'))))
      : h('p', { class: 'muted', text: 'No risk-flagged tickets in this period.' })))
    wrap.append(risk)

    wrap.append(h('footer', { class: 'foot' },
      h('span', { text: c.sync?.lastIngestAt ? `Gmail synced ${fmtDateLong(c.sync.lastIngestAt)} ${fmtTime(c.sync.lastIngestAt)}` : 'Gmail not synced yet' }),
      c.sync?.mailbox ? h('span', { text: `Inbox: ${c.sync.mailbox}` }) : null,
      h('span', { text: `${fmtInt(c.totalThreads)} tickets stored${c.sync?.backfillDone ? '' : ' · history still loading'}` }),
      h('span', { text: 'Ticket types are matched from the subject and the customer\'s first message.' })))
    return wrap
  }

  function catBars(cats) {
    const max = Math.max(1, ...cats.map((x) => x.count))
    return h('div', { class: 'hbars cat' }, cats.map((x) => {
      const el = h('div', { class: 'hbar' },
        h('span', { class: 'n', text: x.name, title: x.name }),
        h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${(x.count / max) * 100}%;background:${x.auto === 'never' ? 'var(--s4)' : SERIES[0]}` })),
        h('span', { class: 'v', text: pctTxt(x.share) }),
        h('span', { class: 'dd' }, ppDelta(x.share, x.priorShare)),
        h('span', { class: 'sp' }, x.spike ? tag('Spike', 'bad') : null))
      el.addEventListener('pointermove', (ev) => showTip(ev.clientX, ev.clientY, x.name, [{ color: x.auto === 'never' ? 'var(--s4)' : SERIES[0], label: 'Tickets', value: fmtInt(x.count) }, { color: 'transparent', label: 'Share now / before', value: `${pctTxt(x.share)} / ${pctTxt(x.priorShare)}` }, { color: 'transparent', label: 'Avg first reply', value: hrsTxt(x.avgFrtHours) }]))
      el.addEventListener('pointerleave', hideTip)
      return el
    }))
  }

  function disputeMini(dp) {
    if (!dp || dp.ratePct == null) return mini('Dispute rate', '–', h('div', { class: 'delta' }, h('span', { class: 'muted', text: 'enter it in Settings' })))
    const room = dp.thresholdPct - dp.ratePct
    const cls = room <= 0 ? 'down' : room <= 0.2 ? 'down' : 'flat'
    return mini('Dispute rate', `${fmt1(dp.ratePct)}%`, h('div', { class: 'delta' }, h('span', { class: cls, text: room <= 0 ? `at the ${fmt1(dp.thresholdPct)}% hold line` : `${fmt1(room)} pts under the ${fmt1(dp.thresholdPct)}% hold` }), dp.at ? h('span', { class: 'muted', text: `as of ${fmtDate(dp.at)}` }) : null))
  }

  function csSetup(c) {
    const isAdmin = state.me?.role === 'admin'
    return h('section', { class: 'section' }, h('div', { class: 'setup' },
      h('h3', { text: 'Connect the support Gmail' }),
      h('p', { text: 'Innaderm support runs on Gmail, so a small Google script inside the support inbox sends ticket timings, subjects and agent names here every 15 minutes. No full emails are stored.' }),
      isAdmin ? h('ol', { style: 'margin:10px 0 0;padding-left:18px;font-size:13px;color:var(--ink-2);display:grid;gap:4px' },
        h('li', null, 'In Vercel, add ', h('code', null, 'INNADERM_CS_INGEST_KEY'), ' (a long random string) and redeploy.'),
        h('li', null, 'Signed in as the support Gmail, open script.google.com → New project, paste ', h('code', null, 'scripts/innaderm-gmail-sync.gs'), ' from the repo, and fill in the key.'),
        h('li', null, 'Run ', h('code', null, 'setup'), ' once and approve the Gmail permission. The last 90 days load within the hour.')) : h('p', { text: 'Ask Khethiwe to finish the Gmail connection.' }),
      h('p', { style: 'margin-top:10px' }, h('a', { href: '?demo=1', text: 'Preview this tab with sample data' }))))
  }

  function demoCs() {
    const days = state.days
    let seed = 11
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
    const series = []
    for (let i = days - 1; i >= 0; i--) {
      const t = Math.round(24 + rnd() * 14 + (i === Math.min(4, days - 1) ? 22 : 0))
      series.push({ day: new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10), tickets: t, customerMsgs: Math.round(t * 1.6), replies: Math.round(t * 1.5 + rnd() * 6) })
    }
    const tickets = series.reduce((a, r) => a + r.tickets, 0)
    const mix = [['Where is my order', 31, 24, 'high', 'Auto-reply with live tracking from Shopify and the delivery window. Biggest automation win if high.', 9.2],
      ['Subscription', 17, 15, 'high', 'Auto-reply with the Loop self-serve link (pause, skip, swap, cancel) and the retention offer.', 7.4],
      ['Refund / return', 12, 11, 'medium', 'Macro with the 90-day guarantee terms; refund itself stays with a person.', 11.8],
      ['Product question', 10, 12, 'high', 'FAQ auto-reply: how to take it, ingredients, timeline to results, safe with other meds (with a disclaimer).', 6.1],
      ['Not working / results', 8, 9, 'low', 'Retention reply: consistency and the 90-day timeline, then the guarantee. Personal tone.', 14.5],
      ['Cancel order', 7, 8, 'medium', 'Auto-check fulfilment status: unfulfilled = cancel form, shipped = explain and offer return path.', 5.3],
      ['Marked delivered, not received', 5, 6, 'medium', 'Macro asking neighbours/mailbox check, then request proof of delivery from the carrier.', 10.2],
      ['Billing / payment', 4, 5, 'medium', 'Macro explaining the charge with the order lookup; double charges go to a person.', 8.8],
      ['Adverse reaction', 2, 2, 'never', 'Escalate the same day with photos. Personal reply only.', 3.1],
      ['Chargeback / dispute threat', 2, 1, 'never', 'Escalate to the Founder the same day. Never automate.', 2.4],
      ['Other', 2, 7, 'low', 'Read a sample weekly; new patterns become a category.', 12.0]]
    const categories = mix.map(([name, share, prior, auto, play, frt]) => ({ name, count: Math.round((tickets * share) / 100), prior: Math.round((tickets * prior) / 100), share, priorShare: prior, spike: share - prior >= 5 && share >= prior * 1.5, auto, play, avgFrtHours: frt }))
    const subj = [['Where is my order #IN2291?', 'Where is my order', []], ['Charged twice this month', 'Subscription', ['angry']], ['Tracking hasn’t moved in 9 days', 'Where is my order', []], ['Opening a dispute with my bank', 'Chargeback / dispute threat', ['chargeback']], ['Rash after week 2', 'Adverse reaction', ['reaction']], ['How many capsules a day?', 'Product question', []], ['Cancel my subscription please', 'Subscription', []], ['Says delivered but nothing here', 'Marked delivered, not received', []]]
    const oldest = subj.map(([subject, category, flags], i) => ({ id: 'demo' + i, subject, category, flags, customer: ['j****@gmail.com', 'm***@yahoo.com', 'r*****@icloud.com'][i % 3], waitingHours: [52, 37, 30, 26, 19, 9, 4, 1.5][i], followUps: [2, 1, 1, 0, 0, 0, 0, 0][i], link: 'https://mail.google.com' }))
    return {
      connected: true, days, target: 24, timezone: 'Africa/Johannesburg',
      sync: { lastIngestAt: new Date().toISOString(), mailbox: 'support@innaderm.com', backfillDone: true },
      totals: { tickets, ticketsPrior: Math.round(tickets * 0.88), perDay: tickets / days, perDayPrior: (tickets * 0.88) / days, avgFrtHours: 9.4, medFrtHours: 6.2, avgFrtHoursPrior: 12.8, avgResponseHours: 7.1, medResponseHours: 4.9, avgResponseHoursPrior: 8.3, withinTargetPct: 91, withinTargetOk: Math.round(tickets * 0.88), withinTargetJudged: Math.round(tickets * 0.97), withinTargetPctPrior: 84, awaiting: 23, overTarget: 4, replies: Math.round(tickets * 1.5), repliesPrior: Math.round(tickets * 1.32), fcrPct: 58, fcrPctPrior: 54, repeatCustomers: Math.round(tickets * 0.09), uniqueCustomers: Math.round(tickets * 0.86), flagged: 5, flaggedWaiting: 2 },
      series, spikeDays: [{ day: series[Math.max(0, days - 5)].day, tickets: series[Math.max(0, days - 5)].tickets, normal: 30 }],
      categories,
      ageing: { '0-24 hours': 19, '1-7 days': 4, '7-14 days': 0, '14-90 days': 0, '90+ days': 0 }, ageingByCat: {},
      oldest,
      frtBuckets: { 'Under 1 h': Math.round(tickets * 0.18), '1-6 h': Math.round(tickets * 0.31), '6-24 h': Math.round(tickets * 0.39), '24-48 h': Math.round(tickets * 0.07), '48 h +': Math.round(tickets * 0.02), 'No reply yet': Math.round(tickets * 0.03) },
      agents: [{ agent: 'Kashif', replies: Math.round(tickets * 0.9), avgResponseHours: 6.4, medResponseHours: 4.1, firstReplies: Math.round(tickets * 0.6), avgFrtHours: 8.7, withinTargetPct: 92 }, { agent: 'Khethiwe', replies: Math.round(tickets * 0.5), avgResponseHours: 8.2, medResponseHours: 5.6, firstReplies: Math.round(tickets * 0.33), avgFrtHours: 10.9, withinTargetPct: 89 }, { agent: 'Unattributed', replies: Math.round(tickets * 0.1), avgResponseHours: 9.0, medResponseHours: 7.5, firstReplies: Math.round(tickets * 0.04), avgFrtHours: 11.2, withinTargetPct: 85 }],
      byHour: [3, 2, 2, 1, 1, 1, 2, 4, 6, 8, 9, 10, 12, 14, 18, 22, 25, 24, 21, 18, 14, 10, 7, 5].map((v) => Math.round((v * tickets) / 250)),
      risk: oldest.filter((o) => o.flags.length).map((o, i) => ({ ...o, waiting: i < 2, at: new Date(Date.now() - o.waitingHours * 3600e3).toISOString() })),
      dispute: { ratePct: 0.9, thresholdPct: 1, at: '2026-10-12' },
      totalThreads: 2140,
      settings: demoData().settings, settingsMeta: {},
    }
  }

  // ---------- Support board (work the Innaderm inbox, like the Serentia board) ----------
  const LS_SIGNER = 'innaderm.signer'
  // 15 Dec 2026: the agent escalates to Khethiwe (her dashboard, /om) or straight
  // to Calvin (his page, /calvin). Policy (6 Nov): pauses and cancels go to
  // Khethiwe; refunds over $80, reactions, disputes and fraud go to Calvin.
  const ESCALATED = ['With Calvin', 'With Khethiwe']
  const CANCEL_REASON = 'Pause or cancel subscription (Loop)'
  const CALVIN_REASONS = ['Adverse reaction', 'Chargeback or dispute']
  const suggestTo = (reason) => (CALVIN_REASONS.includes(reason) ? 'Calvin' : 'Khethiwe')
  const escalatedTo = (t) => (t.clickup?.assignees?.length ? t.clickup.assignees.join(', ') : t.status === 'With Calvin' ? 'Calvin' : 'Khethiwe')
  const QUEUES = [
    ['reply', 'Needs reply', (t) => t.needsReply && !ESCALATED.includes(t.status)],
    ['back', 'They replied', (t) => t.needsReply && (t.reopened || (t.msgsOut > 0 && t.statusSet))],
    ['calvin', 'Escalated', (t) => ESCALATED.includes(t.status)],
    ['drafted', 'Drafted', (t) => t.status === 'Drafted'],
    ['waiting', 'Waiting on customer', (t) => !t.needsReply && ['Replied', 'Waiting on customer', 'With Zendrop'].includes(t.status)],
    ['open', 'All open', (t) => t.needsReply || !['Done', 'Skip'].includes(t.status)],
    ['done', 'Done', (t) => ['Done', 'Skip'].includes(t.status) && !t.reopened],
  ]
  const STATUS_CLS = { New: '', Drafted: 'warn', Replied: 'good', 'Waiting on customer': '', 'With Calvin': 'bad', 'With Khethiwe': 'bad', 'With Zendrop': 'warn', Done: 'good', Skip: '' }
  const PLACEHOLDER_RE = /\[[A-Z][A-Z0-9 ,.:;'’()/&+-]{2,}\]/g

  function signer() {
    if (CASE) return 'Calvin'
    const saved = safeGet(LS_SIGNER)
    if (saved) return saved
    const n = String(state.me?.name || '').replace(/\(.*\)/, '').trim()
    return /^admin$/i.test(n) ? '' : n.split(/\s+/)[0] || ''
  }
  const fillTpl = (body, vars) => String(body).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null && vars[k] !== '' ? vars[k] : m))

  async function loadBoard(quiet) {
    if (DEMO) { state.board = demoBoard(); state.board.reasonStats = localReasonStats(state.board); render(); return }
    if (!quiet) { state.boardLoading = true; state.boardError = null; render() }
    try { state.board = await api('/cs/board') } catch (e) { state.boardError = e.message }
    state.boardLoading = false; render()
  }
  // Refresh in the background unless someone is mid-edit. Every 10 minutes,
  // not 2: each refresh wakes the database, and a board left open all day
  // kept it awake (the Neon compute allowance ran out on 27 Nov).
  setInterval(() => {
    if (state.view !== 'board' || !state.me || document.hidden || DEMO) return
    const a = document.activeElement
    if (a && /^(TEXTAREA|INPUT|SELECT)$/.test(a.tagName)) return
    loadBoard(true)
  }, 600e3)

  // One row per customer: every open email from the same address becomes one
  // ticket. The newest email is the one we reply to; status changes apply to
  // all of them, so closing BP once closes all his emails.
  const CLOSED_LOCAL = ['Done', 'Skip', 'Replied', 'Waiting on customer']
  function mergedTickets(b) {
    if (state.mergeCustomers === false) return b.tickets
    if (b._merged) return b._merged
    const groups = new Map()
    for (const t of b.tickets) {
      const k = (t.customerEmail || '').toLowerCase() || 'id:' + t.id
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k).push(t)
    }
    const out = []
    for (const members of groups.values()) {
      if (members.length === 1) { out.push(members[0]); continue }
      members.sort((a, c) => new Date(c.lastIn || c.lastOut || 0) - new Date(a.lastIn || a.lastOut || 0))
      const p = members[0]
      const waiting = members.filter((m) => m.needsReply)
      const openOne = members.find((m) => !CLOSED_LOCAL.includes(m.status))
      const uniq = (xs) => [...new Set(xs.filter(Boolean))]
      out.push({
        ...p,
        members,
        status: CLOSED_LOCAL.includes(p.status) && openOne ? openOne.status : p.status,
        needsReply: waiting.length > 0,
        reopened: members.some((m) => m.reopened),
        waitingHours: waiting.length ? Math.max(...waiting.map((m) => m.waitingHours || 0)) : p.waitingHours,
        firstIn: members.map((m) => m.firstIn).filter(Boolean).sort()[0] || p.firstIn,
        flags: uniq(members.flatMap((m) => m.flags || [])),
        orderNumbers: uniq(members.flatMap((m) => m.orderNumbers || [])),
        msgsIn: members.reduce((a, m) => a + (m.msgsIn || 0), 0),
        msgsOut: members.reduce((a, m) => a + (m.msgsOut || 0), 0),
        clickup: p.clickup || members.find((m) => m.clickup)?.clickup || null,
        reason: p.reason || members.find((m) => m.reason)?.reason || null,
        reasonNote: p.reasonNote || members.find((m) => m.reasonNote)?.reasonNote || '',
        reasonAt: p.reasonAt || members.find((m) => m.reasonAt)?.reasonAt || null,
      })
    }
    b._merged = out
    return out
  }

  function mergedBox(t) {
    if (!t.members || t.members.length < 2) return null
    return h('div', { class: 'merged' },
      h('div', { class: 'lbl', text: `${t.members.length} emails from this customer, merged into one ticket (newest first). Status changes apply to all of them.` }),
      h('ol', { class: 'merged-list' }, t.members.map((m, i) => h('li', null,
        h('a', { href: m.link, target: '_blank', rel: 'noopener', text: m.subject || '(no subject)' }),
        h('span', { class: 'muted', text: ` · ${fmtStamp(m.lastIn || m.firstIn)}${m.orderNumbers?.length ? ' · ' + m.orderNumbers.join(', ') : ''}` }),
        ' ', h('span', { class: 'tag ' + (STATUS_CLS[m.status] || ''), text: m.status }),
        i === 0 ? h('span', { class: 'tag', text: 'replying here' }) : null,
        m.lastExcerpt ? h('div', { class: 'muted merged-ex', text: m.lastExcerpt.slice(0, 220) + (m.lastExcerpt.length > 220 ? '…' : '') }) : null))))
  }

  // Recount the reasons panel locally after a change (the server recounts on reload).
  function localReasonStats(b) {
    const since = Date.now() - 30 * 864e5, by = new Map()
    for (const t of b.tickets) if (t.reason && new Date(t.reasonAt || 0).getTime() > since) { const r = by.get(t.reason) || { reason: t.reason, n: 0, notes: [] }; r.n++; if (t.reasonNote && r.notes.length < 3) r.notes.push(t.reasonNote); by.set(t.reason, r) }
    const rows = [...by.values()].sort((a, c) => c.n - a.n || a.reason.localeCompare(c.reason))
    return { days: 30, total: rows.reduce((a, r) => a + r.n, 0), rows }
  }

  function reasonBox(t, b) {
    return h('div', { class: 'reasonbox' },
      h('div', { class: 'lbl', text: "Customer's reason (cancel, pause, refund or complaint)" }),
      h('div', { class: 'reason-row' },
        h('select', { 'aria-label': "Customer's reason", onchange: (e) => saveTicket(t, { reason: e.target.value }) },
          h('option', { value: '', text: t.reason ? 'Clear reason' : 'Pick a reason…', selected: !t.reason }),
          (b.reasons || []).map((r) => h('option', { value: r, text: r, selected: r === t.reason }))),
      ),
      h('textarea', { class: 'reason-note', rows: 2, maxlength: 500, placeholder: 'Their words, e.g. "allergic to fish oil, didn\'t know it was in it"', 'aria-label': 'Reason in their words', onchange: (e) => saveTicket(t, { reasonNote: e.target.value }) }, t.reasonNote || ''))
  }

  function reasonsPanel(b) {
    const s = b.reasonStats
    if (!s) return null
    const on = state.reasonFilter
    const panel = h('details', { class: 'card reasons', open: state.reasonsOpen !== false, ontoggle: (e) => { state.reasonsOpen = e.target.open } },
      h('summary', null, h('b', { text: 'Why customers are leaving or asking for money back' }), h('span', { class: 'muted', text: ` · last ${s.days} days · ${fmtInt(s.total)} logged` })))
    if (!s.total) { panel.append(h('p', { class: 'muted', style: 'margin:8px 0 2px', text: "Nothing logged yet. Open a cancel, pause or refund ticket and pick the customer's reason under the note." })); return panel }
    const max = Math.max(...s.rows.map((r) => r.n))
    panel.append(h('div', { class: 'rbars' }, s.rows.map((r) => h('button', { class: 'rbar' + (on === r.reason ? ' on' : ''), title: r.notes.length ? 'Latest: ' + r.notes.join(' · ') : 'Show these tickets', 'aria-pressed': String(on === r.reason), onclick: () => { state.reasonFilter = on === r.reason ? null : r.reason; state.openTicket = null; render() } },
      h('span', { class: 'rl', text: r.reason }), h('span', { class: 'rt' }, h('i', { style: `width:${Math.max(4, Math.round(r.n / max * 100))}%` })), h('b', { text: fmtInt(r.n) })))))
    if (on) panel.append(h('p', { class: 'muted', style: 'margin:6px 0 0;font-size:13px' }, `Showing tickets logged as "${on}". `, h('button', { class: 'btn sm ghost', text: 'Show all', onclick: () => { state.reasonFilter = null; render() } })))
    return panel
  }

  async function saveTicket(t, patch) {
    // A merged ticket: status goes to every email from the customer; everything
    // else is saved on the newest email.
    if (t.members && t.members.length > 1) {
      const targets = patch.status ? t.members : [t.members[0]]
      if (state.board) state.board._merged = null
      for (const m of targets) await saveTicket(m, patch)
      return
    }
    if (state.board) state.board._merged = null
    Object.assign(t, patch.status ? { status: patch.status, statusSet: true, reopened: false, needsReply: ['Done', 'Skip', 'Replied', 'Waiting on customer'].includes(patch.status) ? false : t.needsReply } : {}, patch.note !== undefined ? { note: patch.note } : {}, patch.category ? { category: patch.category } : {}, patch.reason !== undefined ? { reason: patch.reason || null, reasonAt: patch.reason ? new Date().toISOString() : null } : {}, patch.reasonNote !== undefined ? { reasonNote: patch.reasonNote } : {})
    if (patch.reason !== undefined && state.board?.reasonStats) state.board.reasonStats = localReasonStats(state.board)
    render()
    if (DEMO) return
    try { await api('/cs/board', { method: 'POST', body: { id: t.id, ...patch } }) } catch (e) { alert('Not saved: ' + e.message); loadBoard(true) }
  }

  function boardView() {
    const wrap = h('div', { class: 'wrap board' + (state.boardLoading && state.board ? ' fade' : '') })
    if (state.boardError) wrap.append(h('div', { class: 'banner bad' }, `Could not load: ${state.boardError}`, h('button', { class: 'btn sm ghost', text: 'Retry', onclick: () => loadBoard() })))
    const b = state.board
    if (!b) { if (!state.boardError) wrap.append(h('div', { class: 'banner info', text: 'Loading the support board…' })); return wrap }
    const sub = state.boardSub || 'tickets'
    wrap.append(h('div', { class: 'board-head' },
      h('div', { class: 'seg', role: 'tablist' }, [['tickets', 'Tickets'], ['auto', 'Automations'], ['templates', 'Templates']].map(([k, l]) => h('button', { 'aria-pressed': String(sub === k), text: l, onclick: () => { state.boardSub = k; render() } }))),
      h('label', { class: 'signer' }, 'Signing as ', h('input', { value: signer(), placeholder: 'your name', 'aria-label': 'Your sign-off name', onchange: (e) => { safeSet(LS_SIGNER, e.target.value.trim() || null); render() } }))))
    if (!b.sync?.lastIngestAt && !DEMO) wrap.append(h('div', { class: 'banner bad', text: 'No Gmail data yet. Check the Apps Script in the support inbox is running.' }))
    else if (gmailStale(b.sync?.lastIngestAt) && !DEMO) wrap.append(h('div', { class: 'banner bad', text: `New emails stopped arriving on ${fmtWhen(b.sync.lastIngestAt)}, so newer tickets are missing from this board. Check the "Innaderm CS sync" Apps Script in the support inbox (Executions and Triggers), then run "setup" once.${b.draftScript?.at && Date.now() - new Date(b.draftScript.at).getTime() < 15 * 60e3 ? ' The script is still running (drafts checked recently), so the problem is the email sync itself, often the INGEST_KEY.' : ''}` }))
    if (b.draftScript && !(b.draftScript.version >= 5) && !DEMO && state.me?.role === 'admin' && !gmailStale(b.sync?.lastIngestAt)) wrap.append(h('div', { class: 'banner', text: 'Update the Gmail script to version 5: it picks up website contact-form emails and checks in every 5 minutes, so a quiet inbox never shows as "stopped". Paste the updated script into script.google.com (keep your INGEST_KEY) and run "upgrade" once.' }))
    if (b.sync?.lastIngestAt && !b.draftScript && !DEMO) wrap.append(h('div', { class: 'banner', text: 'The Gmail script has not picked up drafts yet. Paste the updated script into script.google.com and run "upgrade" once, then "Put in Gmail" works.' }))
    else if (b.draftScript && !(b.draftScript.version >= 2) && !DEMO && state.me?.role === 'admin') wrap.append(h('div', { class: 'banner', text: '"Send reply" needs the latest Gmail script. Paste the updated script into script.google.com and run "upgrade" once. Until then, replies queued with Send reply wait and drafts keep working.' }))
    else if (b.draftScript && !(b.draftScript.version >= 3) && !DEMO && state.me?.role === 'admin') wrap.append(h('div', { class: 'banner', text: 'Refreshed drafts need the latest Gmail script (version 3). Paste the updated script into script.google.com and run "upgrade" once. Until then, when an order ships after its draft was written, the new draft is added next to the old one instead of replacing it.' }))
    if (sub === 'auto') wrap.append(automationView(b))
    else if (sub === 'templates') wrap.append(templatesView(b))
    else wrap.append(ticketsView(b))
    return wrap
  }

  function ticketsView(b) {
    const qKey = state.boardQueue || 'reply'
    const all = mergedTickets(b)
    const counts = Object.fromEntries(QUEUES.map(([k, , f]) => [k, all.filter(f).length]))
    const calvinNew = all.filter((t) => ESCALATED.includes(t.status) && t.clickup?.calvinReplied).length
    const frag = h('div')
    frag.append(h('div', { class: 'queues' }, QUEUES.map(([k, l]) => h('button', { class: 'q' + (k === qKey ? ' on' : ''), onclick: () => { state.boardQueue = k; state.openTicket = null; render() } },
      l, h('b', { text: fmtInt(counts[k]) }), k === 'calvin' && calvinNew ? h('span', { class: 'tag good', text: `${calvinNew} answered` }) : null)),
      h('input', { class: 'search', type: 'search', placeholder: 'Search name, email, subject, #INN…', value: state.boardSearch || '', oninput: (e) => { state.boardSearch = e.target.value; clearTimeout(state._st); state._st = setTimeout(() => { render(); const el = $('.board .search'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) } }, 250) } })))
    frag.append(reasonsPanel(b))
    const f = QUEUES.find(([k]) => k === qKey)[2]
    const needle = (state.boardSearch || '').trim().toLowerCase()
    let list = state.reasonFilter ? all.filter((t) => t.reason === state.reasonFilter) : all.filter(f)
    if (needle) list = all.filter((t) => [t.customerName, t.customerEmail, t.subject, t.lastExcerpt, ...(t.orderNumbers || []), ...(t.orders || []).map((o) => o.name)].join(' ').toLowerCase().includes(needle))
    const risk = (t) => (t.flags.some((x) => x === 'chargeback' || x === 'legal' || x === 'reaction') ? 1 : 0)
    // Sort by the customer's latest message (default: longest waiting first) or
    // by when they first wrote. Risky tickets lead only in the default order.
    const sortKey = state.boardSort || 'waiting'
    const ts = (t, k) => new Date(k === 'first' || k === 'first_new' ? t.firstIn : t.lastIn).getTime()
    const SORTS = { waiting: (a, c) => (risk(c) - risk(a)) || (ts(a) - ts(c)), newest: (a, c) => ts(c) - ts(a), oldest: (a, c) => ts(a) - ts(c), first: (a, c) => ts(a, 'first') - ts(c, 'first'), first_new: (a, c) => ts(c, 'first') - ts(a, 'first') }
    list.sort(SORTS[sortKey] || SORTS.waiting)
    const grouped = state.boardGroup !== false
    frag.append(h('div', { class: 'sortbar' },
      h('label', null, 'Sort ', h('select', { onchange: (e) => { state.boardSort = e.target.value; render() } },
        [['waiting', 'Waiting longest (risky first)'], ['newest', 'Latest message: newest first'], ['oldest', 'Latest message: oldest first'], ['first_new', 'First contact: newest first'], ['first', 'First contact: oldest first']]
          .map(([v, l]) => h('option', { value: v, selected: v === sortKey, text: l })))),
      h('label', null, h('input', { type: 'checkbox', checked: grouped, onchange: (e) => { state.boardGroup = e.target.checked; render() } }), ' Group by type'),
      h('label', null, h('input', { type: 'checkbox', checked: state.mergeCustomers !== false, onchange: (e) => { state.mergeCustomers = e.target.checked; b._merged = null; safeSet(LS_MERGE, e.target.checked ? null : 'off'); render() } }), ' Merge same customer')))
    if (!list.length) { frag.append(h('div', { class: 'card empty', text: needle ? 'Nothing matches that search.' : qKey === 'reply' ? 'Inbox zero. Nobody is waiting on us.' : 'Nothing here.' })); return frag }
    if (!grouped) { frag.append(h('div', { class: 'tlist', style: 'margin-top:12px' }, list.map((t) => ticketRow(t, b)))); return frag }
    const groups = new Map()
    for (const t of list) { if (!groups.has(t.category)) groups.set(t.category, []); groups.get(t.category).push(t) }
    const stageOf = Object.fromEntries((b.automation || []).map((a) => [a.category, a]))
    // Groups holding a dispute, legal or reaction ticket first, then the biggest.
    const ordered = sortKey === 'waiting'
      ? [...groups.entries()].sort((a, c) => (Math.max(...c[1].map(risk)) - Math.max(...a[1].map(risk))) || (c[1].length - a[1].length))
      : [...groups.entries()] // already in the chosen order of each group's first ticket
    for (const [cat, items] of ordered) {
      const st = stageOf[cat]
      const stage = b.stages.find((s) => s.key === st?.stage)
      frag.append(h('section', { class: 'tgroup' },
        h('div', { class: 'tg-head' }, h('h3', { text: cat }), h('span', { class: 'n', text: fmtInt(items.length) }), stage && stage.key !== 'manual' ? tag(stage.label, 'good') : null),
        h('div', { class: 'tlist' }, items.map((t) => ticketRow(t, b)))))
    }
    return frag
  }

  function slaChip(t) {
    if (t.waitingHours == null) return h('span', { class: 'sla done', title: t.lastOut ? 'We replied ' + agoTxt(t.lastOut) : '', text: t.lastOut ? '✓ ' + agoTxt(t.lastOut).replace(' ago', '') : '' })
    const hrs = t.waitingHours
    const urgent = t.flags.some((x) => x === 'chargeback' || x === 'legal' || x === 'reaction') || t.vip
    const cls = hrs > 24 || (urgent && hrs > 4) ? 'bad' : hrs > 6 || (urgent && hrs > 2) ? 'warn' : 'ok'
    return h('span', { class: 'sla ' + cls, title: 'Time since the customer last wrote', text: hrsTxt(hrs) })
  }
  // "Mon 26 Oct, 14:32" in the viewer's own time zone.
  const fmtStamp = (d) => (d ? new Date(d).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–')
  const agoTxt = (d) => { const hrs = (Date.now() - new Date(d)) / 3600e3; return hrs < 1 ? Math.max(1, Math.round(hrs * 60)) + 'm ago' : hrs < 48 ? Math.round(hrs) + 'h ago' : Math.round(hrs / 24) + 'd ago' }

  function ticketRow(t, b) {
    const open = state.openTicket === t.id
    const lastDraft = t.drafts[0]
    const row = h('div', { class: 'trow' + (open ? ' open' : '') + (t.reopened ? ' back' : '') })
    row.append(h('button', { class: 'tsum', 'aria-expanded': String(open), onclick: () => { if (CASE) return; state.openTicket = open ? null : t.id; render() } },
      slaChip(t),
      h('span', { class: 'who' }, h('b', { text: t.customerName || t.customerEmail || 'Unknown', title: t.customerEmail || '' }), t.vip ? tag('VIP', 'warn') : null),
      h('span', { class: 'subj' }, h('span', { class: 's', text: t.subject }), h('span', { class: 'when', title: `First contact ${fmtStamp(t.firstIn)}`, text: fmtStamp(t.lastIn) })),
      h('span', { class: 'tags' },
        t.members && t.members.length > 1 ? h('span', { class: 'tag warn', title: t.members.map((m) => m.subject).join(' · '), text: `${t.members.length} emails` }) : null,
        subTag(t),
        t.reason ? h('span', { class: 'tag', title: t.reasonNote || "Customer's reason", text: t.reason }) : null,
        t.reopened ? tag('Replied again', 'bad') : null,
        t.flags.map((x) => tag(FLAG_LABEL[x] || x, 'bad')),
        t.orders?.[0] ? tag(t.orders[0].name) : null,
        lastDraft && lastDraft.status === 'created' && lastDraft.stale ? h('span', { class: 'tag bad', title: lastDraft.stale, text: 'Draft out of date' }) :
        lastDraft && lastDraft.action === 'send' && ['pending', 'claimed'].includes(lastDraft.status) ? tag('Sending…', 'warn') : lastDraft && lastDraft.action === 'send' && lastDraft.status === 'sent' && new Date(lastDraft.at) >= new Date(t.lastIn) ? tag(lastDraft.source === 'auto' ? 'Auto-sent' : 'Reply sent', 'good') : lastDraft && ['pending', 'claimed'].includes(lastDraft.status) ? tag('Draft → Gmail…', 'warn') : lastDraft && lastDraft.status === 'created' && new Date(lastDraft.at) >= new Date(t.lastIn) ? tag(lastDraft.source === 'auto' ? 'Auto-draft in Gmail' : 'Draft in Gmail', 'good') : null,
        t.clickup ? tag(t.clickup.calvinReplied ? 'Answered' : 'With ' + escalatedTo(t), t.clickup.calvinReplied ? 'good' : 'bad') : t.esc && t.esc.status !== 'done' ? tag(t.esc.answer || t.esc.calvinAnswer ? 'Answered' : t.esc.to === 'calvin' ? 'With Calvin' : 'With Khethiwe', t.esc.answer || t.esc.calvinAnswer ? 'good' : 'bad') : null),
      h('span', { class: 'st tag ' + (STATUS_CLS[t.status] || ''), text: t.status })))
    if (open) row.append(ticketDetail(t, b))
    return row
  }

  function ticketDetail(t, b) {
    const box = h('div', { class: 'tdetail' })
    // Left: what the customer said and who they are
    const left = h('div', { class: 'tleft' })
    left.append(h('div', { class: 'meta' },
      h('a', { href: t.link, target: '_blank', rel: 'noopener', class: 'btn sm ghost', text: 'Open thread in Gmail' }),
      t.customerLink ? h('a', { href: t.customerLink, target: '_blank', rel: 'noopener', class: 'btn sm ghost', text: 'All their emails' }) : null,
      h('span', { class: 'muted', text: `${t.customerEmail || ''} · first wrote ${fmtStamp(t.firstIn)} · ${t.msgsIn} from them, ${t.msgsOut} from us` })))
    left.append(h('div', { class: 'msg' }, h('div', { class: 'lbl', text: `Their latest message · ${fmtStamp(t.lastIn)} (${agoTxt(t.lastIn)})` }), h('p', { text: t.lastExcerpt || t.excerpt || '(message text arrives with the updated Gmail script)' })))
    if (t.excerpt && t.lastExcerpt && !t.lastExcerpt.startsWith(t.excerpt.slice(0, 60))) left.append(h('details', { class: 'msg first' }, h('summary', { text: 'First message' }), h('p', { text: t.excerpt })))
    const mb = mergedBox(t); if (mb) left.append(mb)
    left.append(h('div', { class: 'lbl', style: 'margin-top:12px', text: t.orders?.length ? `Orders${t.spent ? ` · $${Math.round(t.spent)} spent` : ''}${t.vip ? ' · VIP (2+ orders or $100+)' : ''}` : 'Orders' }))
    left.append(t.orders?.length ? h('div', { style: 'overflow:auto' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, ['Order', 'Placed', 'Payment', 'Fulfilment', 'Tracking', 'Total'].map((x, i) => h('th', { class: i > 4 ? 'num' : '', text: x })))),
      h('tbody', null, t.orders.map((o) => h('tr', null,
        h('td', null, h('b', { text: o.name }), o.subscription ? ' ' : null, o.subscription ? tag('Sub') : null),
        h('td', { text: fmtDate(o.createdAt) }),
        h('td', { text: o.cancelledAt ? 'Cancelled' : (o.financial || '').replace(/_/g, ' ').toLowerCase() }),
        h('td', { text: o.deliveredAt ? `Delivered ${fmtDate(o.deliveredAt)}` : o.fulfilledAt ? `Shipped ${fmtDate(o.fulfilledAt)}` : (o.status || 'unfulfilled').replace(/_/g, ' ').toLowerCase() }),
        h('td', null, o.trackingNumber ? h('a', { href: o.trackingUrl || `https://t.17track.net/en#nums=${encodeURIComponent(o.trackingNumber)}`, target: '_blank', rel: 'noopener', text: `${o.carrier ? o.carrier + ' ' : ''}${o.trackingNumber}` }) : '–'),
        h('td', { class: 'num', text: '$' + o.total.toFixed(2) })))))) : h('p', { class: 'muted', style: 'margin:4px 0', text: b.shopifyReady ? 'No order found for this email or order number. Ask for their #INN number.' : 'Shopify not connected yet: order details appear once the Shopify keys are in.' }))
    left.append(h('div', { class: 'lbl', style: 'margin-top:12px', text: 'Subscription (Loop)' }))
    left.append(subDetail(t, b))
    // Working state (a shared case link shows it read-only)
    if (CASE) {
      left.append(h('div', { class: 'muted', style: 'font-size:12px;margin-top:10px', text: `Status: ${t.status} · Type: ${t.category}` }))
      if (t.note) left.append(h('div', { class: 'msg', style: 'margin-top:6px' }, h('div', { class: 'lbl', text: 'Internal note' }), h('p', { text: t.note })))
    } else left.append(h('div', { class: 'work' },
      h('label', null, 'Status ', h('select', { onchange: (e) => saveTicket(t, { status: e.target.value }) }, b.statuses.map((s) => h('option', { value: s, selected: s === t.status, text: s })))),
      h('label', null, 'Type ', h('select', { onchange: (e) => saveTicket(t, { category: e.target.value === t.autoCategory ? '' : e.target.value }) }, Object.keys(b.defaults).map((c) => h('option', { value: c, selected: c === t.category, text: c })))),
      h('textarea', { class: 'note', rows: 2, placeholder: 'Internal note (not sent to the customer)', onchange: (e) => saveTicket(t, { note: e.target.value }) }, t.note || '')))
    if (t.statusBy) left.append(h('div', { class: 'muted', style: 'font-size:11.5px;margin-top:4px', text: `Last change by ${t.statusBy} ${agoTxt(t.statusAt)}` }))
    if (CASE) { if (t.reason) left.append(h('div', { class: 'muted', style: 'font-size:12px;margin-top:4px', text: `Customer's reason: ${t.reason}${t.reasonNote ? ' (' + t.reasonNote + ')' : ''}` })) } else left.append(reasonBox(t, b))
    const ra = window.InnRefund ? window.InnRefund.assess(t) : null
    if (ra) left.append(refundBox(t, ra))
    left.append(calvinBox(t, b, ra))
    box.append(left, composer(t, b, ra))
    return box
  }

  function composer(t, b, ra) {
    state.compose = state.compose || {}
    const c = state.compose[t.id] || (state.compose[t.id] = { template: b.defaults[t.category] || 'general', text: null })
    const tpl = b.templates.find((x) => x.key === c.template) || b.templates[0]
    const me = signer()
    const vars = { ...t.vars, agent: me || '[YOUR NAME]' }
    if (c.text == null) c.text = fillTpl(tpl?.body || '', vars)
    const ta = h('textarea', { class: 'reply', rows: 14, spellcheck: 'true', oninput: (e) => { c.text = e.target.value; warn() } }, c.text)
    const warnBox = h('div', { class: 'warns' })
    const reply = h('button', { class: 'btn', text: 'Send reply', title: 'Sends this reply to the customer from support@innaderm.com within about a minute' })
    const send = h('button', { class: 'btn ghost', text: 'Put in Gmail as draft' })
    const msg = h('span', { class: 'msg' })
    function warn() {
      const ph = [...new Set(c.text.match(PLACEHOLDER_RE) || [])]
      const br = [...new Set(c.text.match(/\{\w+\}/g) || [])]
      warnBox.replaceChildren(...[...ph, ...br].map((p) => tag('Replace ' + p, 'bad')))
      send.disabled = reply.disabled = !!(ph.length || br.length) || !c.text.trim() || !me
    }
    warn()
    const queue = async (action) => {
      if (action === 'send') {
        const to = t.customerName ? `${t.customerName} <${t.customerEmail || ''}>` : t.customerEmail || 'the customer'
        if (!confirm(`Send this reply to ${to} now?\n\nIt goes out from the support inbox within about a minute, in the same email thread.${tpl?.checklist ? '\n\nBefore sending: ' + tpl.checklist : ''}`)) return
      }
      send.disabled = reply.disabled = true; msg.textContent = 'Queuing…'
      try {
        const r = DEMO || CASE === 'demo' ? { id: Date.now() } : CASE ? await caseApi('/draft', { id: t.id, body: c.text, template: c.template, category: t.category, action }) : await api('/cs/board/draft', { method: 'POST', body: { id: t.id, body: c.text, template: c.template, category: t.category, action } })
        t.drafts.unshift({ id: r.id, action, status: 'pending', source: 'agent', at: new Date().toISOString(), by: CASE ? 'Calvin' : state.me.name })
        if (action === 'draft') { t.status = 'Drafted'; t.statusSet = true }
        if (action === 'send' && b.draftScript && !(b.draftScript.version >= 2)) msg.textContent = 'Queued, but the Gmail script needs updating before it can send: paste the new script and run "upgrade".'
        else msg.textContent = action === 'send' ? 'Sending. It goes out within about a minute; you can cancel below until then.' : 'Queued. It appears as a draft in the Gmail thread within a minute or two; check it there and press Send.'
        setTimeout(render, 2500)
      } catch (e) { msg.textContent = e.message; warn() }
    }
    reply.onclick = () => queue('send')
    send.onclick = () => queue('draft')
    const copy = h('button', { class: 'btn ghost', text: 'Copy', onclick: async () => { try { await navigator.clipboard.writeText(c.text); msg.textContent = 'Copied.' } catch { ta.select(); msg.textContent = 'Press Ctrl+C to copy.' } } })
    const pick = h('select', { 'aria-label': 'Template', onchange: (e) => { c.template = e.target.value; c.text = null; render() } },
      b.templates.map((x) => h('option', { value: x.key, selected: x.key === c.template, text: `${x.title}${x.approved ? '' : ' (not approved)'}` })))
    const reset = h('button', { class: 'tbtn', text: 'Reset', title: 'Refill from the template', onclick: () => { c.text = null; render() } })
    const useMatrix = ra && ra.reply ? h('button', { class: 'tbtn', text: `Use ${ra.row} reply`, title: 'Fill in the refund-matrix reply for this ticket', onclick: () => { c.text = ra.reply.replace(/\{agent\}/g, me || '[YOUR NAME]'); render() } }) : null
    const box = h('div', { class: 'tright' },
      h('div', { class: 'lbl' }, 'Reply ', pick, ' ', reset, useMatrix ? ' ' : null, useMatrix),
      tpl?.checklist ? h('div', { class: 'check' }, h('b', { text: 'Before sending: ' }), tpl.checklist) : null,
      !me ? h('div', { class: 'banner', style: 'margin:6px 0', text: 'Set your sign-off name in "Signing as" above.' }) : null,
      CASE ? h('div', { class: 'muted', style: 'font-size:12px;margin:4px 0', text: 'Signing as Calvin. It goes from the support inbox into the customer\'s latest email thread, so they see one conversation.' }) : null,
      ta, warnBox,
      h('div', { class: 'actions' }, reply, send, copy, msg))
    const drafts = t.drafts.slice(0, 3)
    const STATE = { created: 'in Gmail drafts', sent: 'sent to the customer', pending: 'waiting for the Gmail script', claimed: 'being processed by Gmail', failed: 'failed', cancelled: 'cancelled', replaced: 'replaced by a newer one' }
    const cancel = async (d) => {
      try { if (CASE && CASE !== 'demo') await caseApi('/draft', { id: t.id, cancel: d.id }); else if (!DEMO && !CASE) await api('/cs/board/draft', { method: 'POST', body: { id: t.id, cancel: d.id } }); d.status = 'cancelled'; render() } catch (e) { alert(e.message); if (!CASE) loadBoard(true) }
    }
    if (drafts.length) box.append(h('div', { class: 'muted', style: 'font-size:11.5px;margin-top:6px' }, drafts.map((d) => h('div', null,
      `${d.source === 'auto' ? 'Auto-draft' : (d.action === 'send' ? 'Reply by ' : 'Draft by ') + (d.by || '?')} · ${fmtStamp(d.at)}: ${STATE[d.status] || d.status}${d.error ? ' (' + d.error + ')' : ''}`,
      d.status === 'pending' && d.id ? h('button', { class: 'tbtn', style: 'margin-left:6px', text: d.action === 'send' ? 'Cancel send' : 'Cancel', onclick: () => cancel(d) }) : null))))
    return box
  }

  // Share case link (16 Dec 2026): a no-login page with the whole case for
  // Calvin (orders, Loop, every email in full, the escalation). 30 days, revocable.
  function shareBox(t) {
    const L = t.caseLink
    const call = async (body, btn) => {
      btn.disabled = true
      try {
        if (DEMO) { t.caseLink = body.revoke ? null : { url: location.origin + '/case/demo', expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(), opens: 0, createdBy: 'demo', note: body.note ?? t.caseLink?.note ?? '' }; render(); return }
        const r = await api('/cs/board/caselink', { method: 'POST', body: { id: t.id, ...body } })
        t.caseLink = body.revoke ? null : r.link; render()
      } catch (e) { alert(e.message); btn.disabled = false }
    }
    const noteForm = (label) => {
      const ta = h('textarea', { class: 'note', rows: 3, placeholder: 'Message for Calvin: what you need him to decide or do. He sees it first.' }, L?.note ?? (t.esc?.question ? `${t.esc.reason ? t.esc.reason + ': ' : ''}${t.esc.question}` : ''))
      const go = h('button', { class: 'btn sm', text: label, onclick: () => { state.sharing = null; call({ note: ta.value }, go) } })
      return h('div', { class: 'share', style: 'margin:6px 0' }, ta, h('div', { class: 'actions', style: 'margin-top:6px' }, go, h('button', { class: 'btn ghost sm', text: 'Cancel', onclick: () => { state.sharing = null; render() } })))
    }
    if (state.sharing === t.id) return noteForm(L ? 'Save message' : 'Create link')
    if (!L) {
      const b1 = h('button', { class: 'btn ghost sm', text: 'Share case link', title: 'A page with this ticket that opens without a login. Paste it into ClickUp for Calvin. Works 30 days.', onclick: () => { state.sharing = t.id; render() } })
      return h('div', { class: 'share', style: 'margin:6px 0' }, b1)
    }
    const copy = h('button', { class: 'tbtn', text: 'Copy', onclick: (ev) => { try { navigator.clipboard.writeText(L.url); ev.target.textContent = 'Copied' } catch { ev.target.textContent = 'Copy failed' } } })
    const fresh = h('button', { class: 'tbtn', text: 'New link', onclick: () => { if (confirm('Make a new link? The old one keeps working until you revoke it.')) call({ fresh: true }, fresh) } })
    const rev = h('button', { class: 'tbtn', text: 'Revoke', onclick: () => { if (confirm('Turn off every share link for this ticket? Anyone with the link loses access.')) call({ revoke: true }, rev) } })
    return h('div', { class: 'share muted', style: 'font-size:11.5px;margin:6px 0' }, 'Case link (no login): ', h('a', { href: L.url, target: '_blank', rel: 'noopener', text: L.url.replace(/^https?:\/\//, '').slice(0, 48) + '…' }), ' ', copy, ' ',
      `· works until ${new Date(L.expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · opened ${L.opens || 0}× `, fresh, ' ', rev,
      h('div', { style: 'margin-top:4px' }, L.note ? `Message for Calvin: ${L.note} ` : 'No message for Calvin yet. ', h('button', { class: 'tbtn', text: L.note ? 'Edit message' : 'Add message', onclick: () => { state.sharing = t.id; render() } })))
  }

  function calvinBox(t, b, ra) {
    const box = h('div', { class: 'calvin' })
    if (!CASE) box.append(shareBox(t))
    // Escalations live on the dashboards (Khethiwe: /om, Calvin: /calvin); the answers show here.
    if (t.esc && (t.esc.status !== 'done' || t.esc.answer || t.esc.calvinAnswer || (t.esc.replies || []).length)) {
      const e = t.esc, toCalvin = e.to === 'calvin'
      const ago = (ms) => (ms ? agoTxt(new Date(ms).toISOString()) : '')
      box.append(h('div', { class: 'lbl', text: `Escalated to ${toCalvin && !e.answer ? 'Calvin' : 'Khethiwe'} by ${e.by || 'the team'} · ${ago(e.at)}${toCalvin && e.answer ? ' · Khethiwe passed it to Calvin' : ''}${e.status === 'done' ? ' · closed' : ''}` }))
      if (e.question) box.append(h('p', { class: 'muted', style: 'margin:4px 0', text: `${e.reason ? e.reason + ': ' : ''}${e.question}` }))
      if (e.answer) box.append(h('div', { class: 'cmt calvin' }, h('b', { text: 'Khethiwe ' }), h('span', { class: 'muted', text: ago(e.answeredAt) }), h('p', { text: e.answer })))
      if (e.calvinAnswer) box.append(h('div', { class: 'cmt calvin' }, h('b', { text: 'Calvin ' }), h('span', { class: 'muted', text: ago(e.calvinAnsweredAt) }), h('p', { text: e.calvinAnswer })))
      for (const rp of e.replies || []) box.append(h('div', { class: 'cmt calvin' }, h('b', { text: `${rp.by || 'Calvin'} replied to the customer ` }), h('span', { class: 'muted', text: ago(rp.at) + ' · don\'t reply again' }), h('p', { text: rp.text })))
      for (const cm of e.calvin?.comments || []) box.append(h('div', { class: 'cmt calvin' }, h('b', { text: 'Calvin (ClickUp) ' }), h('span', { class: 'muted', text: agoTxt(cm.at) }), h('p', { text: cm.text })))
      if (!e.answer && !e.calvinAnswer && !(e.replies || []).length && !(e.calvin?.comments || []).length) box.append(h('p', { class: 'muted', style: 'margin:4px 0', text: `No answer from ${toCalvin ? 'Calvin' : 'Khethiwe'} yet.` }))
      if (e.status !== 'done' && (e.question || e.answer || e.calvinAnswer)) return box
    }
    if (t.clickup) {
      box.append(h('div', { class: 'lbl' }, `With ${escalatedTo(t)} in ClickUp `, h('a', { href: t.clickup.url, target: '_blank', rel: 'noopener', text: 'Open task' }), t.clickup.status ? ` · ${t.clickup.status}` : ''))
      if (t.clickup.error) box.append(h('p', { class: 'muted', text: 'Could not read the task: ' + t.clickup.error }))
      for (const cm of t.clickup.comments || []) box.append(h('div', { class: 'cmt' + (cm.fromCalvin ? ' calvin' : '') }, h('b', { text: cm.by + ' ' }), h('span', { class: 'muted', text: agoTxt(cm.at) }), h('p', { text: cm.text })))
      if (!(t.clickup.comments || []).length) box.append(h('p', { class: 'muted', style: 'margin:4px 0', text: `No reply from ${escalatedTo(t)} yet.` }))
      return box
    }
    if (CASE) return box
    if (!state.escalating || state.escalating !== t.id) {
      box.append(h('button', { class: 'btn ghost sm', text: 'Escalate to Khethiwe', title: "Pauses, cancels and most questions. Goes to Khethiwe's dashboard; her answer shows here.", onclick: () => { state.escalating = t.id; state.escTo = 'Khethiwe'; render() } }), ' ',
        h('button', { class: 'btn ghost sm', text: 'Escalate to Calvin', title: 'Refunds over $80, skin reactions, disputes or chargebacks, fraud. Goes to Calvin\'s page; his answer shows here.', onclick: () => { state.escalating = t.id; state.escTo = 'Calvin'; render() } }),
        h('div', { class: 'muted', style: 'font-size:11.5px;margin-top:6px', text: 'Khethiwe: pauses, cancels and most questions. Calvin: refunds over $80, skin reactions, disputes or chargebacks, fraud. The answer shows here.' }))
      return box
    }
    const preReason = ['R1', 'R9'].includes(ra?.row) && !ra?.escalate ? CANCEL_REASON : ra?.escalate ? (ra.row === 'R7' ? 'Adverse reaction' : ['R12', 'R13'].includes(ra.row) ? 'Chargeback or dispute' : ['R3', 'R4', 'R5'].includes(ra.row) ? 'Replacement / reship' : 'Refund approval') : null
    const reason = h('select', { onchange: () => syncTarget() }, ['Refund approval', 'Pause or cancel subscription (Loop)', 'Replacement / reship', 'Adverse reaction', 'Chargeback or dispute', 'Not sure how to answer', 'Other'].map((r) => h('option', { value: r, text: r, selected: preReason ? r === preReason : (r === 'Adverse reaction' && t.flags.includes('reaction')) || (r === 'Chargeback or dispute' && t.flags.includes('chargeback')) })))
    const question = h('textarea', { rows: 3, placeholder: 'What do you need decided or done? e.g. "Approve a refund of the 1-pack ($59.99)?" or "Please cancel her subscription in Loop: reason \'only wanted one order\'."' }, ra?.escalate ? `Refund matrix ${ra.row} (${ra.def.title}). ${ra.escalate}. Recommended: ${ra.decision}${ra.order ? ` Order ${ra.order.name}, $${ra.order.total.toFixed(2)} incl. shipping.` : ''}` : '')
    const position = h('input', { type: 'text', placeholder: 'What the customer wants (optional)' })
    const msg = h('span', { class: 'msg' })
    const head = h('div', { class: 'lbl' })
    const go = h('button', { class: 'btn sm', onclick: async () => {
      go.disabled = true; msg.textContent = 'Creating…'
      try {
        const to = state.escTo === 'Calvin' ? 'Calvin' : 'Khethiwe'
        const r = DEMO ? { escalation: { reason: reason.value, question: question.value, by: 'demo', at: Date.now(), status: 'open', to: to.toLowerCase() } } : await api('/cs/board/escalate', { method: 'POST', body: { id: t.id, to, reason: reason.value, question: question.value, customerPosition: position.value } })
        const e = r.escalation || {}
        t.esc = { reason: e.reason, question: e.question, by: e.by, at: e.at || Date.now(), status: 'open', to: to.toLowerCase(), answer: '', calvinAnswer: '' }; t.status = 'With ' + to; t.statusSet = true
        if (r.caseLink) t.caseLink = r.caseLink
        state.escalating = null; render()
      } catch (e) { msg.textContent = e.message; go.disabled = false }
    } })
    const hint = h('div', { class: 'muted', style: 'font-size:11.5px' })
    function syncTarget() {
      const to = state.escTo === 'Calvin' ? 'Calvin' : 'Khethiwe', other = to === 'Calvin' ? 'Khethiwe' : 'Calvin'
      head.replaceChildren(`Escalate to ${to} (${to === 'Calvin' ? 'his' : 'her'} dashboard) `, h('a', { href: '#', class: 'muted', style: 'font-size:11.5px', text: `send to ${other} instead`, onclick: (ev) => { ev.preventDefault(); state.escTo = other; syncTarget() } }))
      go.textContent = `Send to ${to}`
      const s = suggestTo(reason.value)
      hint.textContent = s !== to ? `Usually ${s} handles "${reason.value}". You can still send it to ${to}.` : ''
    }
    syncTarget()
    box.append(h('div', { class: 'esc' }, head, reason, hint, question, position,
      h('div', { class: 'actions' }, go, h('button', { class: 'btn ghost sm', text: 'Cancel', onclick: () => { state.escalating = null; render() } }), msg)))
    return box
  }

  function automationView(b) {
    const isAdmin = state.me?.role === 'admin'
    const rows = b.automation || []
    const saved = rows.reduce((a, r) => a + r.savedHoursPerWeek, 0)
    const total = rows.reduce((a, r) => a + r.hoursPerWeek, 0)
    const auto = b.stages.find((s) => s.key === 'autodraft').save
    const potential = rows.filter((r) => r.potential !== 'never' && r.potential !== 'low').reduce((a, r) => a + Math.max(r.savedHoursPerWeek, r.hoursPerWeek * auto), 0) + rows.filter((r) => r.potential === 'low' || r.potential === 'never').reduce((a, r) => a + r.savedHoursPerWeek, 0)
    const sec = h('div')
    sec.append(h('div', { class: 'kpis', style: 'margin-top:4px' },
      tile('Support hours per week', fmt1(total), 'h', h('div', { class: 'delta' }, h('span', { class: 'muted', text: `tickets × ${b.minutes || 6} min each` })), null),
      tile('Saved by automation now', fmt1(saved), 'h/wk', h('div', { class: 'delta' }, h('span', { class: saved ? 'up' : 'flat', text: total ? `${Math.round((saved / total) * 100)}% of support time` : '' })), null),
      tile('If every safe type is auto-drafted', fmt1(potential), 'h/wk', h('div', { class: 'delta' }, h('span', { class: 'muted', text: 'adverse reactions and disputes stay personal' })), null)))
    sec.append(h('div', { class: 'card', style: 'margin-top:14px' },
      h('div', { class: 'card-head' }, h('div', null, h('h3', { text: 'Automation ladder' }), h('div', { class: 'hint', text: 'Move each ticket type up one step at a time. A type can only be auto-drafted once its template is approved. Auto-send comes after a Claude reply step.' }))),
      h('div', { class: 'ladder' }, b.stages.map((s, i) => h('div', { class: 'rung' }, h('b', { text: `${i}. ${s.label}` }), h('span', { text: s.help }), h('span', { class: 'muted', text: `saves about ${Math.round(s.save * 100)}% of handling time` })))),
      h('div', { style: 'overflow:auto;margin-top:12px' }, h('table', { class: 'dtable auto' },
        h('thead', null, h('tr', null, ['Ticket type', 'Per week', 'Stage', 'Template', 'Drafts (28 d)', 'Saved now', 'Owner / next step'].map((x) => h('th', { text: x })))),
        h('tbody', null, rows.map((r) => {
          const stageSel = isAdmin && r.potential !== 'never'
            ? h('select', { onchange: async (e) => { const v = e.target.value; if (v === 'autosend' && !confirm(`Switch ${r.category} to auto-send? Replies will go to customers without a person checking them, but only when there is exactly one shipped or delivered order and it is the customer's first message. Everything else is still drafted.`)) { render(); return } try { if (!DEMO) await api('/cs/automation', { method: 'PUT', body: { category: r.category, stage: v } }); r.stage = v; loadBoard(true) } catch (err) { alert(err.message); render() } } },
              b.stages.map((s) => h('option', { value: s.key, selected: s.key === r.stage, disabled: (s.key === 'autosend' && !r.autosendAllowed) || (s.key === 'autodraft' && !r.template?.approved), text: s.label + (s.key === 'autosend' && r.autosendAllowed && r.autoTested < r.autoTestMin ? ` (test ${r.autoTested}/${r.autoTestMin})` : '') })))
            : h('span', { text: r.potential === 'never' ? 'Never automate' : b.stages.find((s) => s.key === r.stage)?.label })
          const owner = isAdmin ? h('input', { value: r.owner || '', placeholder: 'owner', style: 'width:90px', onchange: (e) => DEMO || api('/cs/automation', { method: 'PUT', body: { category: r.category, owner: e.target.value } }) }) : h('span', { text: r.owner || '' })
          const next = isAdmin ? h('input', { value: r.nextStep || '', placeholder: 'next step', style: 'width:200px', onchange: (e) => DEMO || api('/cs/automation', { method: 'PUT', body: { category: r.category, nextStep: e.target.value } }) }) : h('span', { text: r.nextStep || '' })
          return h('tr', null,
            h('td', null, h('b', { text: r.category }), h('div', { class: 'logic', text: r.play })),
            h('td', { text: fmt1(r.perWeek) }),
            h('td', null, stageSel, r.stageSince && r.stage !== 'manual' ? h('div', { class: 'logic', text: 'since ' + fmtDate(r.stageSince) }) : null),
            h('td', null, r.template ? h('span', null, r.template.title, ' ', tag(r.template.approved ? 'Approved' : 'Not approved', r.template.approved ? 'good' : 'warn')) : '–'),
            h('td', { text: `${fmtInt(r.draftsAgent28)} agent · ${fmtInt(r.draftsAuto28)} auto` }),
            h('td', { text: r.savedHoursPerWeek ? fmt1(r.savedHoursPerWeek) + ' h/wk' : '–' }),
            h('td', null, owner, ' ', next))
        }))))))
    sec.append(h('p', { class: 'muted', style: 'font-size:12px;margin-top:10px', text: `Hours are estimates: tickets in the last 28 days, ${b.minutes || 6} minutes each (change in Settings), times the share each stage saves. Drafts counts what the team actually put into Gmail from the board, so you can see each step being used.` }))
    return sec
  }

  function templatesView(b) {
    const isAdmin = state.me?.role === 'admin'
    const sec = h('div')
    sec.append(h('p', { class: 'muted', style: 'font-size:12.5px', text: 'Templates fill in {first_name}, {order_status} (live from Shopify: shipped, tracking, delivered or not yet shipped), {order_number}, {order_or_ask}, {discount_code} and {agent}. Anything in [CAPITALS IN BRACKETS] must be replaced by the agent; drafts with one left are never put into Gmail. Only approved templates can be auto-drafted.' }))
    const sample = (b.tickets.find((t) => t.orders?.length) || b.tickets[0])?.vars || { first_name: 'Jamie', order_status: 'Your order #INN17489 shipped on October 20 with USPS.', order_number: '#INN17489', order_or_ask: 'Confirmation that the order is #INN17489', discount_code: b.settings.cs_discount_code }
    for (const t of b.templates) {
      const ed = (state.tplEdit ||= {})[t.key] || (state.tplEdit[t.key] = { ...t, categories: [...t.categories] })
      const msg = h('span', { class: 'msg' })
      const card = h('div', { class: 'card tpl' })
      card.append(h('div', { class: 'card-head' }, h('div', null, h('h3', { text: t.title }), h('div', { class: 'hint', text: (t.categories.join(', ') || 'Not the default for any type') + (t.updatedBy ? ` · edited by ${t.updatedBy} ${fmtDate(t.updatedAt)}` : '') })), h('div', { class: 'tools' }, tag(t.approved ? 'Approved' : 'Not approved', t.approved ? 'good' : 'warn'))))
      if (isAdmin) {
        card.append(h('div', { class: 'tpl-grid' },
          h('div', null,
            h('input', { value: ed.title, oninput: (e) => { ed.title = e.target.value } }),
            h('textarea', { rows: 10, oninput: (e) => { ed.body = e.target.value } }, ed.body),
            h('input', { value: ed.checklist || '', placeholder: 'Before-sending check shown to the agent', oninput: (e) => { ed.checklist = e.target.value } }),
            h('div', { class: 'cats' }, Object.keys(b.defaults).map((c) => h('label', null, h('input', { type: 'checkbox', checked: ed.categories.includes(c), onchange: (e) => { ed.categories = e.target.checked ? [...ed.categories, c] : ed.categories.filter((x) => x !== c) } }), c))),
            h('label', { class: 'appr' }, h('input', { type: 'checkbox', checked: ed.approved, onchange: (e) => { ed.approved = e.target.checked } }), ' Approved (safe to send after a quick check; allows auto-drafts)'),
            h('div', { class: 'actions' }, h('button', { class: 'btn sm', text: 'Save template', onclick: async () => { msg.textContent = 'Saving…'; try { if (!DEMO) await api('/cs/templates', { method: 'PUT', body: ed }); Object.assign(t, ed); msg.textContent = 'Saved'; loadBoard(true) } catch (e) { msg.textContent = e.message } } }), msg)),
          h('div', { class: 'preview' }, h('div', { class: 'lbl', text: 'Preview with a real ticket' }), h('pre', { text: fillTpl(ed.body, { ...sample, agent: signer() || 'Kashif' }) }))))
      } else card.append(h('pre', { class: 'preview', text: fillTpl(t.body, { ...sample, agent: signer() || 'Kashif' }) }))
      sec.append(card)
    }
    return sec
  }

  // ---------- Serentia stock (/api/serentia/stock) ----------
  async function loadSerentia() {
    if (DEMO) { state.ser = demoSerentia(); render(); return }
    state.serLoading = true; state.serError = null; render()
    try { state.ser = await api('/api/serentia/stock') } catch (e) { state.serError = e.message }
    state.serLoading = false; render()
  }
  const SER_STATUS = { out: ['Out of stock', 'bad'], reorder: ['Reorder now', 'bad'], soon: ['Reorder soon', 'warn'], ok: ['OK', 'good'], unknown: ['No sales rate', ''], discontinued: ['Discontinued', ''] }
  const OTHER_STATUS = { out: ['Out of stock', 'bad'], low: ['Low stock · cover unknown', 'warn'], ok: ['', ''] }
  const dayTxt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '–')

  function serentiaView() {
    const wrap = h('div', { class: 'wrap ser' + (state.serLoading && state.ser ? ' fade' : '') })
    if (state.serError) wrap.append(h('div', { class: 'banner bad' }, `Could not load: ${state.serError}`, h('button', { class: 'btn sm ghost', text: 'Retry', onclick: loadSerentia })))
    const d = state.ser
    if (!d) { if (!state.serError) wrap.append(h('div', { class: 'banner info', text: 'Loading Serentia stock…' })); return wrap }
    const src = d.sources
    if (src.zendrop.error) wrap.append(h('div', { class: 'banner bad', text: `Zendrop sheet: ${src.zendrop.error}${src.zendrop.stale ? ' (showing the last copy)' : ''}` }))
    const man = src.manual
    if (!src.shopify.configured && !man) wrap.append(h('div', { class: 'banner' }, h('b', { text: 'No sales yet. ' }), 'Upload a Shopify sales report in the box below the table, or add the Serentia Shopify keys in Vercel for live sales.'))
    else if (!src.shopify.configured && man) wrap.append(h('div', { class: 'banner info' }, h('b', { text: 'Sales from a pasted Shopify report' }), ` · ${man.period || `last ${man.days} days`} · saved ${agoTxt(man.savedAt)} by ${man.by || '?'}${man.shadeLevel ? '' : ' · totals only: upload the report split by variant for per-shade dates'}`))
    else if (src.shopify.error) wrap.append(h('div', { class: 'banner bad', text: `Serentia Shopify: ${src.shopify.error}` }))
    const t = d.totals || {}
    const S = d.shades || []
    const out = S.filter((x) => x.status === 'out'), now = S.filter((x) => x.status === 'reorder'), soon = S.filter((x) => x.status === 'soon')
    wrap.append(h('div', { class: 'kpis', style: 'margin-top:16px;grid-template-columns:repeat(auto-fit,minmax(165px,1fr))' },
      tile('Units at Zendrop', fmtInt(t.onHand), null, h('div', { class: 'delta' }, h('span', { class: 'muted', text: d.updated ? `Zendrop updated ${dayTxt(d.updated)}` : '' })), null),
      tile('Selling per day', t.rate == null ? '–' : fmtInt(t.rate), t.rate == null ? '' : 'units', h('div', { class: 'delta' }, h('span', { class: 'muted', text: src.shopify.configured && !src.shopify.error ? `Shopify, last ${d.settings.baselineDays} days` : man ? `report, ${man.days} days${t.rate ? ` · ~${fmtInt(t.onHand / t.rate)} days of total stock` : ''}` : 'needs sales' })), null),
      tile('Subscriber renewals', t.renew30 == null ? '–' : fmtInt(t.renew30), t.renew30 == null ? '' : 'units / 30d', h('div', { class: 'delta' }, h('span', { class: src.loop?.error ? 'down' : 'muted', text: src.loop?.error ? 'Loop error' : src.loop?.manual ? `${fmtInt(t.subscriptions)} subscriptions · ${src.loop.snapshot ? 'Loop snapshot ' + fmtDayY(src.loop.savedAt) : 'pasted ' + agoTxt(src.loop.savedAt)}` : src.loop?.configured ? `${fmtInt(t.subscriptions)} subscriptions renewing` : 'paste Loop rows below' })), null),
      tile(`Needed to ${d.demand?.through ? new Date(d.demand.through + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '31 Dec'}`, t.needThrough == null ? '–' : fmtInt(t.needThrough), t.needThrough == null ? '' : 'units', h('div', { class: 'delta' }, h('span', { class: t.shortThrough ? 'down' : 'muted', text: t.needThrough == null ? 'needs sales per shade' : t.shortThrough ? `short ${fmtInt(t.shortThrough)} across shades` : 'covered by stock on hand' })), null),
      tile('Out of stock', fmtInt(out.length), out.length === 1 ? 'shade' : 'shades', h('div', { class: 'delta' }, h('span', { class: out.length ? 'down' : 'flat', text: out.map((x) => x.variant + (x.oversold ? ` (−${fmtInt(x.oversold)})` : '')).join(', ') || 'none' })), null),
      tile('Reorder now', fmtInt(now.length + out.length), now.length + out.length === 1 ? 'shade' : 'shades', h('div', { class: 'delta' }, h('span', { class: now.length ? 'down' : 'flat', text: [...out, ...now].map((x) => x.variant).join(', ') || (soon.length ? `${soon.length} soon` : 'none') })), null),
      tile('Suggested order', t.suggest ? fmtInt(t.suggest) : '0', 'units', h('div', { class: 'delta' }, h('span', { class: t.belowMoq ? 'down' : 'muted', text: t.moq ? `MOQ ${fmtInt(t.moq)}${t.belowMoq ? ': top up to the MOQ' : ''}` : '' })), null)))
    const lead = S[0]?.leadDays ?? 10
    const throughLbl = d.demand?.through ? new Date(d.demand.through + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '31 Dec'
    const part = (x, kanary) => x.parts.filter((p) => /kanary/i.test(p.product) === kanary).reduce((a, p) => (p.count == null ? a : (a ?? 0) + p.count), null)
    const tbl = h('table', { class: 'tbl stbl' },
      h('thead', null, h('tr', null, ['Shade', 'Original SKU', 'Kanary SKU', 'On hand', 'Sold / day', 'Renewals 30d', `Need to ${throughLbl}`, 'Days of cover', 'Runs out', 'Reorder by', 'Status', 'Suggest'].map((x, i) => h('th', { class: i && i !== 10 ? 'num' : '', title: x === 'Renewals 30d' ? 'Units due to Loop subscribers in the next 30 days' : i === 6 ? 'Units needed from today to that date at the planned demand (campaign + Black Friday), plus any oversold' : null, text: x })))),
      h('tbody', null, S.map((x) => h('tr', null,
        h('td', null, h('b', { text: x.variant })),
        h('td', { class: 'num muted', text: fmtInt(part(x, false)) }),
        h('td', { class: 'num muted', text: fmtInt(part(x, true)) }),
        h('td', { class: 'num' }, h('b', { text: fmtInt(x.onHand) }), x.oversold ? ' ' : null, x.oversold ? h('span', { class: 'tag bad', title: 'Zendrop shows a negative count: orders taken with no stock behind them', text: `oversold ${fmtInt(x.oversold)}` }) : null),
        h('td', { class: 'num', title: x.rateSource === 'loop' ? 'Loop renewals only (a floor): real sales are higher' : x.sold != null ? `${fmtInt(x.sold)} units in ${x.rateSource === 'manual' ? man?.days : d.settings.baselineDays} days (${x.rateSource === 'manual' ? 'pasted report' : 'Shopify'})` : 'Needs per-shade sales' }, x.rate == null ? '–' : fmt1(x.rate), x.rateSource === 'loop' ? h('small', { class: 'muted', title: 'Renewals only: real sales are higher', text: ' renewals' }) : null),
        h('td', { class: 'num', title: x.renewBeforeRestock != null ? `${fmtInt(x.renewBeforeRestock)} due within the ${x.leadDays}-day lead time` : 'Needs SERENTIA_LOOP_TOKEN' }, x.renew30 == null ? '–' : fmtInt(x.renew30), x.renewBeforeRestock > x.onHand ? ' ' : null, x.renewBeforeRestock > x.onHand ? h('span', { class: 'tag bad', title: 'More renewals due before a new batch can land than units on hand', text: 'short' }) : null),
        h('td', { class: 'num' }, x.needThrough == null ? '–' : fmtInt(x.needThrough), x.shortThrough ? ' ' : null, x.shortThrough ? h('span', { class: 'tag bad', title: `On hand covers ${fmtInt(x.onHand)} of ${fmtInt(x.needThrough)}`, text: `short ${fmtInt(x.shortThrough)}` }) : null),
        h('td', { class: 'num', text: x.status === 'discontinued' ? '–' : x.cover == null ? (x.status === 'out' ? '0' : '–') : x.cover >= 365 ? '365+' : fmtInt(x.cover) }),
        h('td', { class: 'num', text: x.status === 'discontinued' ? '–' : x.status === 'out' ? 'now' : x.cover >= 365 ? '1+ year' : dayTxt(x.runsOut) }),
        h('td', { class: 'num', text: x.status === 'discontinued' ? 'no reorder' : ['out', 'reorder'].includes(x.status) ? 'today' : x.cover != null && x.cover - x.leadDays - d.settings.safetyDays >= 365 ? '1+ year' : dayTxt(x.reorderBy) }),
        h('td', null, tag(SER_STATUS[x.status][0], SER_STATUS[x.status][1])),
        h('td', { class: 'num', text: x.suggest ? fmtInt(x.suggest) : '–' })))))
    wrap.append(demandBox(d.demand))
    wrap.append(h('section', { class: 'section' },
      h('div', { class: 'sec-head' }, h('h2', { text: 'Elixir+ Cream by shade' }), h('span', { class: 'why', text: `Reorder point = ${lead}-day lead time + ${d.settings.safetyDays} days safety. A suggested order covers ${d.settings.targetDays} days after it lands.` })),
      h('div', { class: 'card', style: 'overflow:auto' }, S.length ? tbl : h('p', { class: 'muted', text: 'No shades found in the Zendrop Inventory tab.' }))))
    if (src.loop?.error) wrap.append(h('div', { class: 'banner bad', text: `Serentia Loop: ${src.loop.error}` }))
    if (!src.shopify.configured) wrap.append(salesBox(man))
    if (!src.loop?.configured || src.loop?.manual) wrap.append(renewalsBox(src.loop))
    const notes = []
    const gone = S.filter((x) => x.status === 'discontinued')
    if (gone.length) notes.push(`${gone.map((x) => x.variant).join(', ')} ${gone.length === 1 ? 'is' : 'are'} discontinued: no reorder is suggested.${gone.some((x) => x.oversold) ? ` ${gone.filter((x) => x.oversold).map((x) => `${fmtInt(x.oversold)} ${x.variant}`).join(', ')} order${gone.reduce((a, x) => a + x.oversold, 0) === 1 ? ' was' : 's were'} taken with no stock: offer those customers a refund or a swap to the nearest shade.` : ''} Keep ${gone.length === 1 ? 'it' : 'them'} unbuyable in Shopify (stock 0, "continue selling when out of stock" off, no pre-order).`)
    const lowOther = (d.others || []).filter((o) => o.status === 'low')
    if (lowOther.length) notes.push(`${lowOther.map((o) => `${o.product}${o.variant && !/default title/i.test(o.variant) ? ' · ' + o.variant : ''} (${fmtInt(o.count)})`).join(', ')}: low at Zendrop and days of cover unknown, because its sales are not tracked here. Turn on inventory tracking for it in Shopify and check how fast it sells before it runs out.`)
    const over = S.filter((x) => x.oversold && x.status !== 'discontinued')
    if (over.length) notes.push(`${over.map((x) => `${x.variant} (${fmtInt(x.oversold)})`).join(', ')}: Zendrop shows a negative count, so orders were taken with no stock behind them. Those customers are waiting; ask Zendrop when the next batch lands, and keep the pre-order widget's dates honest.`)
    const zero = out.filter((x) => !x.oversold)
    if (zero.length) notes.push(`${zero.map((x) => x.variant).join(', ')} ${zero.length === 1 ? 'is' : 'are'} at zero. Make sure the pre-order widget is live for ${zero.length === 1 ? 'it' : 'them'} (Sell when out of stock on, real batch dates), or customers buy a shade that cannot ship.`)
    notes.push('Each shade is the original Elixir+ listing (3064479) plus the "Kanary new product" listing (3373424) added together. Stock moved to the Kanary rows in October.')
    if (!src.loop?.configured) notes.push('No subscriber renewals yet: paste the Loop subscription rows in the box above, or add SERENTIA_LOOP_TOKEN in Vercel.')
    else if (src.loop.manual && Date.now() - new Date(src.loop.savedAt).getTime() > 7 * 864e5) notes.push(`The pasted Loop rows are ${agoTxt(src.loop.savedAt)} old: next order dates move every month, so paste them again.`)
    else if (S.some((x) => x.renewBeforeRestock > x.onHand)) notes.push(`Short for subscribers: ${S.filter((x) => x.renewBeforeRestock > x.onHand).map((x) => x.variant).join(', ')} ${S.filter((x) => x.renewBeforeRestock > x.onHand).length === 1 ? 'has' : 'have'} more renewals due within the lead time than units on hand. Reorder now, or move those subscribers' next date in Loop.`)
    if (src.loop?.untitled) notes.push(`${fmtInt(src.loop.untitled)} renewal units in Loop had no product title, so they are not in any shade.`)
    if (S.some((x) => x.status === 'unknown')) notes.push('Days of cover and reorder dates need sales per shade: add the Serentia Shopify keys in Vercel.')
    if (src.shopify.truncated) notes.push('More than 3,000 orders in the window: sales are undercounted.')
    notes.push('Bundles: a variant title like "Buy 2 Get 1" counts as 3 units. Shopify variant names must contain the shade name.')
    wrap.append(h('div', { class: 'grid2s' },
      h('div', { class: 'card' }, h('h3', { text: 'Read this first' }), h('ul', { class: 'notes' }, notes.map((n) => h('li', { text: n })))),
      h('div', { class: 'card' }, h('h3', { text: 'Sources' }), h('ul', { class: 'notes' },
        h('li', null, 'Stock: Zendrop sheet, Inventory tab ', h('a', { href: `https://docs.google.com/spreadsheets/d/${src.zendrop.sheetId}/edit`, target: '_blank', rel: 'noopener', text: 'open' }), src.zendrop.cachedAt ? ` · read ${agoTxt(src.zendrop.cachedAt)}` : ''),
        h('li', { text: src.loop?.manual ? `Renewals: ${src.loop.snapshot ? 'built-in Loop snapshot of ' + fmtDayY(src.loop.savedAt) : `Loop rows pasted ${agoTxt(src.loop.savedAt)} by ${src.loop.by || '?'}`} (${fmtInt(src.loop.monthly)} units a cycle)` : src.loop?.configured ? `Renewals: Loop${src.loop.cachedAt ? `, read ${agoTxt(src.loop.cachedAt)}` : ''}` : 'Renewals: not connected' }),
        h('li', null, 'Live count: ', h('a', { href: 'https://app.zendrop.com/inventory', target: '_blank', rel: 'noopener', text: 'app.zendrop.com/inventory' })),
        h('li', { text: src.shopify.configured ? `Sales: Shopify ${src.shopify.store || ''}${src.shopify.orders != null ? `, ${fmtInt(src.shopify.orders)} orders in ${d.settings.baselineDays} days` : ''}` : man ? `Sales: Shopify report pasted ${agoTxt(man.savedAt)} (${man.days} days)` : 'Sales: not connected yet' }))),
      (d.others || []).length ? h('div', { class: 'card' }, h('h3', { text: 'Other products at Zendrop' }), h('table', { class: 'tbl' },
        h('thead', null, h('tr', null, h('th', { text: 'Product' }), h('th', { text: 'SKU' }), h('th', { class: 'num', text: 'Count' }), h('th', { text: 'Status' }))),
        h('tbody', null, d.others.map((o) => h('tr', null, h('td', { text: `${o.product}${o.variant && !/default title/i.test(o.variant) ? ' · ' + o.variant : ''}` }), h('td', { text: o.sku }), h('td', { class: 'num', text: fmtInt(o.count) }),
          h('td', null, OTHER_STATUS[o.status]?.[0] ? tag(OTHER_STATUS[o.status][0], OTHER_STATUS[o.status][1]) : null)))))) : null))
    return wrap
  }

  // Shopify report upload, used until the Serentia Shopify keys are in Vercel.
  function salesBox(man) {
    state.serPaste = state.serPaste || { text: '', days: '', period: '' }
    const P = state.serPaste
    const msg = h('span', { class: 'msg' })
    const ta = h('textarea', { rows: 5, placeholder: 'Paste the report rows here (or lines like "Ivory 120"), or choose the CSV file above.', oninput: (e) => { P.text = e.target.value } }, P.text)
    const daysIn = h('input', { type: 'number', min: 1, max: 366, value: P.days || '', placeholder: '30', style: 'width:70px', oninput: (e) => { P.days = e.target.value } })
    const file = h('input', { type: 'file', accept: '.csv,text/csv', onchange: async (e) => {
      const f = e.target.files?.[0]; if (!f) return
      P.text = await f.text(); ta.value = P.text
      // Shopify names exports "..._-_2026-09-26_-_2026-10-26.csv": take the window from it.
      const m = f.name.match(/(\d{4}-\d{2}-\d{2})\D+(\d{4}-\d{2}-\d{2})/)
      if (m) { const n = Math.round((Date.parse(m[2]) - Date.parse(m[1])) / 864e5) + 1; P.days = String(n); daysIn.value = P.days; P.period = `${dayTxt(m[1])} to ${dayTxt(m[2])}` }
      msg.textContent = `Loaded ${f.name}${m ? ` (${P.days} days)` : ''}. Check the days, then Save.`
    } })
    const save = h('button', { class: 'btn sm', text: 'Save sales', onclick: async () => {
      if (DEMO) { msg.textContent = 'Demo: nothing saved.'; return }
      save.disabled = true; msg.textContent = 'Saving…'
      try {
        await api('/api/serentia/sales', { method: 'POST', body: { text: P.text, days: Number(P.days || 30), period: P.period } })
        state.serPaste = null; await loadSerentia()
      } catch (e) { msg.textContent = e.message; save.disabled = false }
    } })
    const clear = man ? h('button', { class: 'btn sm ghost', text: 'Clear saved sales', onclick: async () => { if (DEMO) return; try { await api('/api/serentia/sales', { method: 'DELETE' }); await loadSerentia() } catch (e) { msg.textContent = e.message } } }) : null
    const card = h('div', { class: 'card salesbox', style: 'margin-top:16px' },
      h('h3', { text: 'Sales from a Shopify report' }),
      h('p', { class: 'muted', style: 'margin:2px 0 8px;font-size:12.5px' }, 'Until the Serentia Shopify keys are in Vercel. In Shopify: Analytics → Reports → "Total sales by product", set the dates (e.g. last 30 days), split it by ', h('b', { text: 'product variant' }), ' so each shade has its own row, then Export → CSV. All Elixir+ listings count towards the same shades; brush and Hydra-Prep are left out. "Buy 2 Get 1" counts as 3 units.'))
    if (man) {
      const byShade = {}
      for (const m of man.matched || []) if (m.shade) byShade[m.shade] = (byShade[m.shade] || 0) + m.tubes
      card.append(h('p', { style: 'margin:0 0 8px;font-size:13px' }, h('b', { text: 'Saved: ' }), `${fmtInt(man.creamTotal)} units over ${man.days} days${man.period ? ` (${man.period})` : ''}. `,
        man.shadeLevel ? Object.entries(byShade).map(([k, v]) => `${k} ${fmtInt(v)}`).join(' · ') : h('span', { class: 'tag warn', text: 'totals only, no shade rows' }),
        (man.skipped || []).length ? h('span', { class: 'muted', text: ` · left out: ${man.skipped.slice(0, 4).join(', ')}${man.skipped.length > 4 ? '…' : ''}` }) : null))
    }
    card.append(h('div', { class: 'row', style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:6px' }, file, h('label', null, 'Days in the report ', daysIn)), ta,
      h('div', { class: 'actions', style: 'display:flex;gap:8px;align-items:center;margin-top:6px;flex-wrap:wrap' }, save, clear, msg))
    return card
  }

  // Planned demand: campaign uplift and Black Friday, shared by everyone.
  function demandBox(dm) {
    dm = dm || {}
    const P = (state.serPlan ||= { upliftPct: dm.upliftPct ?? 0, bfFrom: dm.bfFrom || '', bfTo: dm.bfTo || '', bfMultiplier: dm.bfMultiplier ?? 1, through: dm.through || '', discontinued: (dm.discontinued || []).join(', ') })
    const msg = h('span', { class: 'msg' })
    const inp = (k, type, w, extra = {}) => h('input', { type, value: P[k], style: `width:${w}`, oninput: (e) => { P[k] = e.target.value }, ...extra })
    const save = h('button', { class: 'btn sm', text: 'Save plan', onclick: async () => {
      if (DEMO) { msg.textContent = 'Demo: nothing saved.'; return }
      save.disabled = true; msg.textContent = 'Saving…'
      try { await api('/api/serentia/plan', { method: 'POST', body: { ...P, upliftPct: Number(P.upliftPct), bfMultiplier: Number(P.bfMultiplier) } }); state.serPlan = null; await loadSerentia() } catch (e) { msg.textContent = e.message; save.disabled = false }
    } })
    return h('div', { class: 'card dplan', style: 'margin-top:16px' },
      h('h3', { text: 'Planned demand' }),
      h('p', { class: 'muted', style: 'margin:2px 0 10px;font-size:12.5px' }, 'Measured sales per shade × these factors drive days of cover, the Q4 need and suggestions. ',
        dm.saved ? `Saved ${agoTxt(dm.savedAt)} by ${dm.by || '?'}.` : h('b', { class: 'bad-t', text: 'These are starting guesses, not history: set them from last year\'s Black Friday and the campaign plan.' })),
      h('div', { class: 'dgrid' },
        h('label', null, 'Campaign uplift ', inp('upliftPct', 'number', '80px', { min: -90, max: 1000, step: 5 }), ' % on every day'),
        h('label', null, 'Black Friday ', inp('bfFrom', 'date', '150px'), ' to ', inp('bfTo', 'date', '150px')),
        h('label', null, 'Black Friday sells ', inp('bfMultiplier', 'number', '70px', { min: 1, max: 50, step: 0.5 }), ' × normal'),
        h('label', null, 'Plan stock through ', inp('through', 'date', '150px')),
        h('label', null, 'Discontinued (no reorder) ', inp('discontinued', 'text', '220px', { placeholder: 'e.g. Honey Almond' }))),
      h('div', { class: 'actions', style: 'display:flex;gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap' }, save, msg))
  }

  // Loop subscription rows pasted from the Loop admin, until SERENTIA_LOOP_TOKEN exists.
  function renewalsBox(L) {
    state.serLoop = state.serLoop || { text: '' }
    const P = state.serLoop
    const msg = h('span', { class: 'msg' })
    const ta = h('textarea', { rows: 5, placeholder: 'Paste the Loop subscription rows here (every page).', oninput: (e) => { P.text = e.target.value } }, P.text)
    const save = h('button', { class: 'btn sm', text: 'Save renewals', onclick: async () => {
      if (DEMO) { msg.textContent = 'Demo: nothing saved.'; return }
      save.disabled = true; msg.textContent = 'Saving…'
      try { await api('/api/serentia/renewals', { method: 'POST', body: { text: P.text } }); state.serLoop = null; await loadSerentia() } catch (e) { msg.textContent = e.message; save.disabled = false }
    } })
    const clear = L?.manual && !L.snapshot ? h('button', { class: 'btn sm ghost', text: 'Clear saved renewals', onclick: async () => { if (DEMO) return; try { await api('/api/serentia/renewals', { method: 'DELETE' }); await loadSerentia() } catch (e) { msg.textContent = e.message } } }) : null
    return h('div', { class: 'card salesbox', style: 'margin-top:16px' },
      h('h3', { text: 'Subscriber renewals from Loop' }),
      h('p', { class: 'muted', style: 'margin:2px 0 8px;font-size:12.5px' }, 'Until the Loop API token is in Vercel. In Loop: Subscriptions → Status: Active. On each page, select the table rows (from the first subscription ID to the last price), copy, and paste here one page after another. The page reads each row\'s next order date and items ("Elixir+ CC Cream - Buff Beige x 1"). Paste again every week or two: next order dates move.'),
      L?.manual ? h('p', { style: 'margin:0 0 8px;font-size:13px' }, h('b', { text: L.snapshot ? 'Using: ' : 'Saved: ' }), `${fmtInt(L.subscriptions)} subscriptions, ${fmtInt(L.monthly)} units a cycle, ${fmtInt(L.units)} due in the next 30 days · ${L.snapshot ? `built-in Loop snapshot of ${fmtDayY(L.savedAt)}: paste fresh rows to update it` : `pasted ${agoTxt(L.savedAt)} by ${L.by || '?'}`}`) : null,
      ta, h('div', { class: 'actions', style: 'display:flex;gap:8px;align-items:center;margin-top:6px;flex-wrap:wrap' }, save, clear, msg))
  }

  function demoSerentia() {
    // Snapshot of 26 Oct 2026: Zendrop sheet (23 Oct), Shopify net items sold per shade 26 Sep-26 Oct (31 days), Loop active subscriptions.
    const RENEW = { Ivory: [9, 5], 'Buff Beige': [20, 11], 'Warm Honey': [21, 12], 'Honey Almond': [5, 1], 'Caramel Glow': [4, 2], 'Deep Mocha': [0, 0], Hazelnut: [0, 0] }
    const mk = (variant, orig, kan, rate) => ({ variant, renew30: RENEW[variant][0], renewBeforeRestock: RENEW[variant][1], parts: [{ product: 'Serentia Elixir+ Cream', count: orig }, { product: 'Kanary new product', count: kan }].filter((p) => p.count != null), rate, leadDays: 10, moq: 2500 })
    const rows = [mk('Ivory', 0, 5018, 268 / 31), mk('Buff Beige', 0, 3861, 277 / 31), mk('Warm Honey', 0, 4023, 253 / 31), mk('Honey Almond', 0, -28, 85 / 31), mk('Caramel Glow', 140, 1911, 29 / 31), mk('Deep Mocha', 857, 1952, 11 / 31), mk('Hazelnut', null, 1943, 3 / 31)]
    const now = Date.now(), point = 17
    const shades = rows.map((r) => {
      const net = r.parts.reduce((a, p) => a + p.count, 0), onHand = Math.max(0, net), oversold = net < 0 ? -net : 0
      const cover = onHand / r.rate
      const status = r.variant === 'Honey Almond' ? 'discontinued' : onHand <= 0 ? 'out' : cover <= point ? 'reorder' : cover <= point + 14 ? 'soon' : 'ok'
      return { ...r, onHand, oversold, sold: Math.round(r.rate * 31), rateSource: 'manual', cover: onHand ? cover : null, status,
        runsOut: new Date(now + cover * 86400e3).toISOString(), reorderBy: new Date(now + Math.max(0, cover - point) * 86400e3).toISOString(),
        suggest: ['out', 'reorder', 'soon'].includes(status) ? Math.ceil((r.rate * (point + 30) - onHand + oversold) / 100) * 100 : 0 }
    }).sort((a, b) => ({ out: 0, reorder: 1, soon: 2, ok: 4, discontinued: 5 }[a.status] - { out: 0, reorder: 1, soon: 2, ok: 4, discontinued: 5 }[b.status]) || (a.cover ?? 0) - (b.cover ?? 0))
    const suggest = shades.reduce((a, x) => a + x.suggest, 0)
    for (const x of shades) { if (x.status === 'discontinued') { Object.assign(x, { needThrough: null, shortThrough: null, rate: null, renew30: null, renewBeforeRestock: null, runsOut: null, reorderBy: null }); continue } const days = Math.round((Date.parse('2026-12-31') - Date.now()) / 864e5) + 1; x.needThrough = Math.ceil(x.rate * (Math.max(0, days) + 5 * 2) + x.oversold); x.shortThrough = Math.max(0, x.needThrough - x.onHand) }
    const live = shades.filter((x) => x.status !== 'discontinued')
    return { demand: { upliftPct: 0, bfFrom: '2026-11-27', bfTo: '2026-12-01', bfMultiplier: 3, through: '2026-12-31', discontinued: ['Honey Almond'], saved: false }, settings: { baselineDays: 31, safetyDays: 7, targetDays: 30 }, updated: '10/23/2026',
      sources: { zendrop: { sheetId: '1gV5MPamT9f0AKpvVCSBevZpjlwSoKFkVbPTITUg7_kY', cachedAt: new Date().toISOString() }, shopify: { configured: false }, loop: { configured: true, manual: true, subscriptions: 64, monthly: 73, units: 59, savedAt: new Date().toISOString(), by: 'Demo' },
        manual: { days: 31, period: '26 Sept to 26 Oct 2026', savedAt: new Date().toISOString(), by: 'Demo', creamTotal: rows.reduce((a, r) => a + Math.round(r.rate * 31), 0), shadeLevel: true, matched: rows.map((r) => ({ shade: r.variant, tubes: Math.round(r.rate * 31) })), skipped: ['Serentia™ Essence Blending Brush', 'Hydra-Prep Cream'] } },
      others: [{ product: 'Serentia™ Essence Blending Brush', variant: 'Default Title', sku: 'E9FQVK5NWV', count: 0, status: 'out' }, { product: 'Hydra-Prep Cream', variant: '', sku: 'OSM0HYDR', count: 64, status: 'low' }],
      shades, totals: { needThrough: live.reduce((a, x) => a + x.needThrough, 0), shortThrough: live.reduce((a, x) => a + x.shortThrough, 0), renew30: live.reduce((a, x) => a + x.renew30, 0), subscriptions: 64, onHand: shades.reduce((a, x) => a + x.onHand, 0), oversold: shades.reduce((a, x) => a + x.oversold, 0), rate: live.reduce((a, x) => a + x.rate, 0), suggest, moq: 2500, belowMoq: suggest > 0 && suggest < 2500 } }
  }

  // ---------- Refund matrix (public/innaderm/refund.js) ----------
  const CHECK_CLS = { ok: 'good', bad: 'bad', warn: 'warn', info: '' }
  const CHECK_TXT = { ok: '✓', bad: '✕', warn: '?', info: '·' }

  function refundBox(t, ra) {
    const box = h('div', { class: 'refund' })
    box.append(h('div', { class: 'lbl' }, 'Refund check ', tag(ra.row, 'warn'), ' ', h('span', { text: ra.def.title }), ' ',
      h('a', { href: '#', class: 'muted', style: 'font-size:11.5px', text: 'see matrix', onclick: (e) => { e.preventDefault(); state.matrixRow = ra.row; state.view = 'matrix'; safeSet(LS_VIEW, 'matrix'); render(); window.scrollTo(0, 0) } })))
    box.append(h('ul', { class: 'rchecks' }, ra.checks.map((c) => h('li', null, h('span', { class: 'tag ' + (CHECK_CLS[c.state] || ''), text: CHECK_TXT[c.state] || '·' }), h('b', { text: ' ' + c.label + ' ' }), h('span', { text: c.value })))))
    box.append(h('p', { class: 'rdecide' }, h('b', { text: 'Policy: ' }), ra.def.policy))
    box.append(h('p', { class: 'rdecide' }, h('b', { text: 'Next step: ' }), ra.decision))
    if (ra.escalate) {
      box.append(h('div', { class: 'rcalvin' }, h('b', { text: 'Escalate to Calvin: ' }), ra.escalate,
        !t.clickup && !(t.esc && t.esc.status !== 'done') ? h('button', { class: 'btn sm ghost', style: 'margin-left:8px', text: 'Escalate to Calvin', onclick: () => { state.escalating = t.id; state.escTo = 'Calvin'; render() } }) : null))
    } else box.append(h('div', { class: 'rok', text: 'The team can handle this without escalating.' }))
    return box
  }

  function matrixView() {
    const R = window.InnRefund
    const wrap = h('div', { class: 'wrap matrix' })
    if (!R) { wrap.append(h('div', { class: 'banner bad', text: 'The refund matrix did not load. Refresh the page.' })); return wrap }
    wrap.append(h('div', { class: 'banner' + (R.STATUS.approved ? ' info' : '') }, h('b', { text: R.STATUS.approved ? 'Approved by Calvin. ' : 'Draft. ' }), R.STATUS.note))
    wrap.append(h('div', { class: 'card', style: 'margin-top:16px' },
      h('h2', { text: 'Published refund policy' }),
      h('p', { class: 'muted', style: 'margin:2px 0 10px' }, `innaderm.com/policies/refund-policy, last updated ${R.STATUS.policyUpdated}. The page is what customers and card networks hold us to: where this tab and the page differ, the page wins.`),
      h('dl', { class: 'policy' }, R.POLICY.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]))))
    const needle = (state.matrixSearch || '').toLowerCase()
    const rows = R.ROWS.filter((r) => !needle || [r.id, r.title, r.policy, r.team, r.calvin].join(' ').toLowerCase().includes(needle))
    const tbl = h('table', { class: 'tbl mtbl' },
      h('thead', null, h('tr', null, ['#', 'Situation', 'Policy says', 'Team decision (no escalation)', 'Escalate to Khethiwe when'].map((x) => h('th', { text: x })))),
      h('tbody', null, rows.map((r) => h('tr', { id: 'm-' + r.id, class: state.matrixRow === r.id ? 'hl' : '' },
        h('td', null, h('b', { text: r.id })), h('td', null, h('b', { text: r.title })), h('td', { text: r.policy }), h('td', { text: r.team }), h('td', { text: r.calvin })))))
    wrap.append(h('div', { class: 'card', style: 'margin-top:16px' },
      h('div', { class: 'mhead' }, h('h2', { text: 'The matrix' }),
        h('input', { class: 'search', type: 'search', placeholder: 'Search: lost, renewal, rash, R8…', value: state.matrixSearch || '', oninput: (e) => { state.matrixSearch = e.target.value; clearTimeout(state._ms); state._ms = setTimeout(() => { render(); const el = $('.matrix .search'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length) } }, 200) } })),
      h('p', { class: 'muted', style: 'margin:2px 0 10px' }, 'Before any row, check: is it their first order, the carrier delivery date, any earlier guarantee refund (same person, household, address or card), any chargeback. Open a ticket on the Support board to see these filled in from Shopify.'),
      h('div', { style: 'overflow:auto' }, tbl)))
    wrap.append(h('div', { class: 'grid2', style: 'margin-top:16px' },
      h('div', { class: 'card' }, h('h2', { text: 'Always escalate to Calvin' }), h('ul', null, R.ALWAYS_CALVIN.map((x) => h('li', { text: x })))),
      h('div', { class: 'card' }, h('h2', { text: R.STATUS.approved ? 'Decided' : 'Waiting on Calvin' }), h('ol', null, R.DECISIONS.map((x) => h('li', { text: x }))),
        (R.DECIDED || []).length ? h('h3', { style: 'margin-top:12px', text: 'Also decided by Calvin, 26 Oct' }) : null,
        (R.DECIDED || []).length ? h('ul', { class: 'notes' }, R.DECIDED.map((x) => h('li', { text: x }))) : null)))
    wrap.append(h('p', { class: 'muted', style: 'margin-top:12px;font-size:11.5px', text: 'Built from the published policy and 116 past refund cases in support@innaderm.com (2 Jun to 24 Oct 2026). Suggestions only: nothing here refunds, cancels or sends anything. A person does the action, checks it happened, then sends.' }))
    if (state.matrixRow) setTimeout(() => { const el = document.getElementById('m-' + state.matrixRow); if (el) el.scrollIntoView({ block: 'center' }); state.matrixRow = null }, 50)
    return wrap
  }

  // ---------- Shared case link (case mode) ----------
  async function caseApi(path, body) {
    const r = await fetch(`/api/case/${encodeURIComponent(CASE)}${path}`, { method: body ? 'POST' : 'GET', headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' })
    let j = null
    try { j = await r.json() } catch {}
    if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`)
    return j
  }
  async function bootCase() {
    state.me = { name: 'Calvin', role: 'case' }; state.view = 'board'
    render()
    try {
      if (CASE === 'demo') {
        const b = demoBoard()
        const main = b.tickets.find((t) => t.flags.includes('chargeback')) || b.tickets[0]
        b.tickets = b.tickets.filter((t) => t.id === main.id || (main.customerEmail && t.customerEmail === main.customerEmail))
        b.caseMode = { mainId: main.id, sharedBy: 'Kashif', sharedAt: new Date(Date.now() - 2 * 3600e3).toISOString(), expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(), note: 'Customer says the order never arrived and wants a refund. Tracking stopped 10 days ago. OK to refund the order, or send a replacement?' }
        b.threads = Object.fromEntries(b.tickets.map((x) => [x.id, [
          { at: x.firstIn, dir: 'in', from: 'Customer', text: x.excerpt || 'Hi, where is my order?' },
          { at: new Date(new Date(x.firstIn).getTime() + 5 * 3600e3).toISOString(), dir: 'out', from: 'Kashif', text: 'Hi, thanks for your patience. Let me check the tracking for you and come back today.' },
          { at: x.lastIn, dir: 'in', from: 'Customer', text: x.lastExcerpt || 'Still nothing. I want a refund.' }]]))
        state.board = b
      } else state.board = await caseApi('')
      const all = mergedTickets(state.board)
      const t = all.find((x) => x.id === state.board.caseMode.mainId || (x.members || []).some((m) => m.id === state.board.caseMode.mainId)) || all[0]
      state.openTicket = t?.id || null
      document.title = `InnaDerm case: ${t?.customerName || t?.customerEmail || 'customer'}`
    } catch (e) { state.boardError = e.message }
    render()
  }
  function caseView() {
    const b = state.board, cm = b?.caseMode
    const frag = h('div')
    frag.append(h('header', { class: 'top' }, h('div', { class: 'top-in' },
      h('div', { class: 'brand' }, h('div', { class: 'mark', text: 'IN' }), h('div', null, h('span', { class: 'name', text: 'InnaDerm' }), h('span', { class: 'sub', text: 'Shared case' }))),
      cm ? h('span', { class: 'muted', style: 'font-size:12px', text: `Shared by ${cm.sharedBy || 'the team'} · link works until ${fmtDate(cm.expiresAt)}` }) : null,
      h('button', { class: 'icon-btn', title: 'Light / dark', 'aria-label': 'Toggle theme', onclick: toggleTheme, html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/></svg>' }))))
    const main = h('main', { class: 'wrap' })
    if (state.boardError) main.append(h('div', { class: 'banner', style: 'margin-top:16px', text: state.boardError }))
    else if (!b) main.append(h('p', { class: 'muted', style: 'margin-top:16px', text: 'Loading the case…' }))
    else {
      const t = mergedTickets(b).find((x) => x.id === state.openTicket)
      if (!t) main.append(h('p', { class: 'muted', text: 'This case has no ticket.' }))
      else main.append(fromKashifBox(t, cm), h('div', { class: 'tlist', style: 'margin-top:14px' }, ticketRow(t, b)), allEmailsBox(t, b), messageKashifBox(t))
    }
    frag.append(main)
    return frag
  }
  // What Kashif (or whoever shared it) wants from Calvin: first thing on the page.
  function fromKashifBox(t, cm) {
    const e = t.esc || {}
    const note = cm?.note || (e.question ? `${e.reason ? e.reason + ': ' : ''}${e.question}` : '')
    return h('div', { class: 'card', style: 'margin-top:16px;border-left:4px solid var(--ink)' },
      h('div', { class: 'lbl', text: `From ${cm?.sharedBy || e.by || 'the team'}${cm?.sharedAt ? ' · ' + fmtStamp(cm.sharedAt) : ''}` }),
      h('p', { style: 'font-size:16px;font-weight:500;white-space:pre-wrap;margin:6px 0 0', text: note || 'No message was added. The ticket is below.' }),
      e.answer ? h('div', { class: 'cmt calvin', style: 'margin-top:8px' }, h('b', { text: 'Khethiwe ' }), h('p', { text: e.answer })) : null)
  }
  // Every email with this customer, each thread collapsible (the one being replied to open).
  function allEmailsBox(t, b) {
    const members = (t.members && t.members.length ? t.members : [t])
    const msgs = b.threads || {}
    return h('div', { class: 'card', style: 'margin-top:14px' },
      h('div', { class: 'lbl', text: `All emails with this customer (${members.length} thread${members.length === 1 ? '' : 's'})` }),
      members.map((m, i) => {
        const list = msgs[m.id] || []
        return h('details', { class: 'msg', open: i === 0 ? true : null, style: 'margin-top:8px' },
          h('summary', { style: 'cursor:pointer' }, h('b', { text: m.subject || '(no subject)' }), h('span', { class: 'muted', text: ` · ${fmtStamp(m.lastIn || m.firstIn)} · ${list.length || (m.msgsIn + m.msgsOut)} messages · ${m.status}` }), i === 0 ? ' ' : null, i === 0 ? tag('replying here') : null),
          list.length ? list.map((x) => h('div', { style: 'margin-top:10px;padding-top:8px;border-top:1px solid var(--hair)' },
            h('div', { class: 'muted', style: 'font-size:12px', text: `${x.dir === 'out' ? (x.from === 'InnaDerm support' ? x.from : x.from + ' (InnaDerm)') : (m.customerName || 'Customer')} · ${fmtStamp(x.at)}${x.partial ? ' · start of the message' : ''}` }),
            h('p', { style: 'white-space:pre-wrap;margin:4px 0 0', text: x.text || '(full text shows after the Gmail script update)' })))
            : h('p', { class: 'muted', text: m.lastExcerpt || m.excerpt || 'No message text yet.' }))
      }))
  }
  function messageKashifBox(t) {
    const e = t.esc || {}
    const ta = h('textarea', { class: 'note', rows: 3, style: 'width:100%;min-height:90px;font:inherit;padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:var(--page);color:var(--ink)', placeholder: 'Message Kashif: what to do, or anything he should know. Not sent to the customer.' }, state.caseNote || '')
    ta.oninput = (ev) => { state.caseNote = ev.target.value }
    const msg = h('span', { class: 'msg' })
    const go = h('button', { class: 'btn', text: 'Message Kashif', onclick: async () => {
      const text = ta.value.trim()
      if (!text) { msg.textContent = 'Write the message first.'; return }
      go.disabled = true; msg.textContent = 'Sending…'
      try {
        if (CASE !== 'demo') await caseApi('', { message: text })
        t.esc = { ...(t.esc || {}), calvinAnswer: text, calvinAnsweredAt: Date.now(), status: 'answered' }; state.caseNote = ''; render()
      } catch (err) { msg.textContent = err.message; go.disabled = false }
    } })
    return h('div', { class: 'card', style: 'margin-top:14px' },
      h('div', { class: 'lbl', text: 'Message Kashif' }),
      e.calvinAnswer ? h('div', { class: 'cmt calvin' }, h('b', { text: 'You ' }), h('span', { class: 'muted', text: e.calvinAnsweredAt ? agoTxt(new Date(e.calvinAnsweredAt).toISOString()) : '' }), h('p', { text: e.calvinAnswer })) : null,
      h('p', { class: 'muted', style: 'font-size:12px;margin:4px 0 8px', text: 'Shows on the ticket for Kashif and on Khethiwe\'s dashboard. To answer the customer, use the reply box above.' }),
      ta, h('div', { class: 'actions', style: 'margin-top:8px' }, go, msg))
  }

  function demoBoard() {
    const ago = (h2) => new Date(Date.now() - h2 * 3600e3).toISOString()
    const mk = (id, name, email, subject, category, last, waiting, extra = {}) => ({
      id, subject, customerName: name, customerEmail: email, category, autoCategory: category, flags: [], excerpt: last, lastExcerpt: last,
      orderNumbers: [], firstIn: ago(waiting + 30), lastIn: ago(waiting), lastOut: ago(waiting + 20), lastFrom: 'in', msgsIn: 2, msgsOut: 1, inInbox: true,
      waitingHours: waiting, status: 'New', statusSet: false, note: '', reopened: false, needsReply: true, clickup: null, drafts: [], link: 'https://mail.google.com', customerLink: 'https://mail.google.com', orders: [], vip: false, spent: 0, ...extra,
    })
    const ord = (name, o) => ({ name, createdAt: ago(240), cancelledAt: null, financial: 'PAID', status: 'FULFILLED', total: 59.99, subscription: false, fulfilledAt: ago(150), deliveredAt: null, carrier: 'USPS', trackingNumber: '9400111899223344556677', trackingUrl: null, ...o })
    const tickets = [
      mk('d1', 'Diana Lopez', 'diana@example.com', 'Where is my order?', 'Where is my order', 'Hi, I ordered 10 days ago and still have nothing. Can you tell me where it is? Order #INN17481', 30, { subscription: { state: 'Subscribed', source: 'loop', subs: [{ id: 4410021, status: 'ACTIVE', next: Math.floor(Date.now() / 1000) + 9 * 86400 }] }, orders: [ord('#INN17481', {})], orderNumbers: ['#INN17481'] }),
      mk('d2', 'Brittany Cole', 'brit@example.com', 'Cancel my subscription', 'Subscription', 'Please cancel, I have too many bottles at home right now.', 9, { orders: [ord('#INN17440', { subscription: true }), ord('#INN16012', { subscription: true, deliveredAt: ago(500) })], vip: true, spent: 119.98, subscription: { state: 'Paused', source: 'loop', subs: [{ id: 4398710, status: 'PAUSED', pausedUntil: Math.floor(Date.now() / 1000) + 30 * 86400 }] } }),
      mk('d2b', 'Brittany Cole', 'brit@example.com', 'Re: Cancel my subscription (2nd ask)', 'Subscription', 'Following up, please cancel before my next order ships.', 30, { orders: [] }),
      mk('d3', 'Dawn Reyes', 'dawn@example.com', 'Bad reaction', 'Adverse reaction', 'I got a rash on my neck after a week of taking these. Should I stop?', 3, { flags: ['reaction'], orders: [ord('#INN17390', { deliveredAt: ago(200) })], subscription: { state: 'Cancelled', source: 'loop', subs: [{ id: 4371102, status: 'CANCELLED', cancelledAt: Math.floor(Date.now() / 1000) - 2 * 86400 }] } }),
      mk('d4', 'Tyler Brooks', 'tyler@example.com', 'Refund', 'Refund / return', 'It has not done anything for my dandruff after 3 weeks, I want my money back.', 52, { status: 'With Calvin', statusSet: true, clickup: { id: 'x', url: 'https://app.clickup.com', status: 'founder responded', calvinReplied: true, comments: [{ by: 'Calvin Beck', fromCalvin: true, at: ago(2), text: 'Offer 3 packs at 50% first. If he insists, refund the 1-pack.' }] } }),
      mk('d5', 'Kevin Ng', 'kevin@example.com', 'Re: Your order', 'Where is my order', 'Thanks, but tracking has not moved in a week.', 1.5, { reopened: true, statusSet: true, status: 'Done', orders: [ord('#INN17501', { fulfilledAt: ago(170) })], drafts: [] }),
      mk('d6', 'Patrice Hall', 'patrice@example.com', 'Question before buying', 'Product question', 'Can I take this with my thyroid medication?', 20),
      mk('d7', null, 'mickeyapplegate55@gmail.com', 'Re: Upcoming order for subscription #83611484229', 'Subscription', 'Ok thanks', null, { lastFrom: 'out', lastOut: ago(42), needsReply: false, status: 'Replied', vip: true }),
      mk('d7', 'Juhi Patel', 'juhi@example.com', '90 day refund request', 'Not working / results', 'I took it every morning for the full 90 days and my scalp is the same. I would like my money back under the guarantee.', 26, { orders: [ord('#INN16399', { total: 79.98, createdAt: ago(24 * 100), fulfilledAt: ago(24 * 92), deliveredAt: ago(24 * 82), subscription: true })], orderNumbers: ['#INN16399'], orderCount: 1 }),
      mk('d8', 'Steve Marsh', 'steve@example.com', 'Re: Order #INN18462 confirmed', 'Cancel order', 'I want to cancel this order please, I only placed it this morning.', 4, { orders: [ord('#INN18462', { total: 54.87, createdAt: ago(8), status: 'UNFULFILLED', fulfilledAt: null, trackingNumber: null })], orderNumbers: ['#INN18462'], orderCount: 1 }),
    ]
    const tplDemo = [
      { key: 'wismo', title: 'Where is my order', categories: ['Where is my order'], approved: true, checklist: 'Check the order line matches Shopify.', body: "Hi {first_name},\n\nThank you for reaching out, and sorry for the wait.\n\n{order_status}\n\nIf anything looks off, just reply here and I'll chase it for you.\n\n{agent}\nInnaderm" },
      { key: 'sub_change', title: 'Subscription: wants to cancel or pause', categories: ['Subscription'], approved: true, checklist: 'If they confirm: escalate to Khethiwe (Loop).', body: "Hi {first_name},\n\nThanks for letting me know. Before I make any changes, may I ask what prompted this? If it's timing or having too many on hand, I can pause your subscription or move your next delivery back instead, so nothing ships until you're ready.\n\n{agent}\nInnaderm" },
      { key: 'reaction', title: 'Adverse reaction', categories: ['Adverse reaction'], approved: false, checklist: 'Escalate to Calvin the same day.', body: "Hi {first_name},\n\nI'm really sorry to hear this. Please stop taking the capsules for now, and if the reaction is severe or doesn't settle, please speak to a doctor or pharmacist.\n\n{agent}\nInnaderm" },
      { key: 'refund', title: 'Refund request (first reply)', categories: ['Refund / return'], approved: false, checklist: 'Any refund needs Khethiwe.', body: 'Hi {first_name},\n\nThank you for getting in touch...\n\n{agent}\nInnaderm' },
      { key: 'product_q', title: 'Product question', categories: ['Product question'], approved: false, checklist: 'Only answer from innaderm.com.', body: "Hi {first_name},\n\nThanks for your question!\n\n[ANSWER FROM THE PRODUCT PAGE OR CALVIN]\n\nIf you'd like to give it a try, here's 15% off your order: {discount_code}.\n\n{agent}\nInnaderm" },
      { key: 'general', title: 'General reply', categories: ['Other'], approved: false, body: 'Hi {first_name},\n\n[YOUR REPLY]\n\n{agent}\nInnaderm' },
    ]
    const vars = (t) => ({ first_name: (t.customerName || 'there').split(' ')[0], order_number: t.orders[0]?.name || '[ORDER NUMBER]', order_status: t.orders[0] ? (t.orders[0].fulfilledAt ? `Your order ${t.orders[0].name} shipped on ${fmtDate(t.orders[0].fulfilledAt)} with USPS. Your tracking number is ${t.orders[0].trackingNumber}.` : `Your order ${t.orders[0].name} hasn't shipped yet.`) : "Could you send me your order number (it starts with #INN)?", order_or_ask: 'Your order number', discount_code: 'WELCOME15' })
    for (const t of tickets) t.vars = vars(t)
    const cats = ['Where is my order', 'Subscription', 'Refund / return', 'Product question', 'Not working / results', 'Cancel order', 'Marked delivered, not received', 'Billing / payment', 'Address change', 'Damaged / wrong / missing item', 'Discount / offer', 'Adverse reaction', 'Chargeback / dispute threat', 'Other']
    const defaults = Object.fromEntries(cats.map((c) => [c, (tplDemo.find((x) => x.categories.includes(c)) || tplDemo[tplDemo.length - 1]).key]))
    const pw = { 'Where is my order': 52, Subscription: 31, 'Refund / return': 18, 'Product question': 16, 'Not working / results': 12, 'Cancel order': 9, 'Marked delivered, not received': 7, 'Billing / payment': 6, 'Address change': 4, 'Damaged / wrong / missing item': 3, 'Discount / offer': 3, 'Adverse reaction': 2, 'Chargeback / dispute threat': 2, Other: 8 }
    const never = new Set(['Adverse reaction', 'Chargeback / dispute threat'])
    const stagesDemo = [{ key: 'manual', label: 'Manual', save: 0, help: 'Written from scratch each time.' }, { key: 'template', label: 'Approved template', save: 0.4, help: 'Agent picks the template; name, order and tracking fill in.' }, { key: 'autodraft', label: 'Auto-drafted in Gmail', save: 0.7, help: 'A filled draft is waiting in the Gmail thread when the ticket arrives. Agent checks and sends.' }, { key: 'autosend', label: 'Auto-send', save: 0.95, help: 'Sent without a person. Only Where is my order, after a test run of auto-drafts; anything the rules cannot answer for certain is still drafted.' }]
    const stageOf = { 'Where is my order': 'autodraft', Subscription: 'template' }
    const automation = cats.map((c) => { const st = stagesDemo.find((s) => s.key === (stageOf[c] || 'manual')); const tpl = tplDemo.find((x) => x.key === defaults[c]); return { category: c, potential: never.has(c) ? 'never' : ['Not working / results', 'Other'].includes(c) ? 'low' : 'high', play: '', stage: st.key, stageSince: st.key !== 'manual' ? ago(24 * 6) : null, owner: st.key !== 'manual' ? 'Khethiwe' : '', nextStep: c === 'Subscription' ? 'Approve wording with Calvin, then auto-draft' : '', perWeek: pw[c], hoursPerWeek: (pw[c] * 6) / 60, savedHoursPerWeek: (pw[c] * 6 * st.save) / 60, template: tpl ? { key: tpl.key, title: tpl.title, approved: tpl.approved } : null, draftsAgent28: st.key === 'template' ? 41 : 3, draftsAuto28: st.key === 'autodraft' ? 166 : 0, tickets28: pw[c] * 4 } })
    const dr = { d2: ['Have enough product', 'too many bottles at home'], d3: ['Side effect or reaction', 'rash on neck after a week'] }
    for (const tk of tickets) if (dr[tk.id]) { tk.reason = dr[tk.id][0]; tk.reasonNote = dr[tk.id][1]; tk.reasonAt = new Date().toISOString() }
    return { tickets, templates: tplDemo, statuses: ['New', 'Drafted', 'Replied', 'Waiting on customer', 'With Calvin', 'With Khethiwe', 'With Zendrop', 'Done', 'Skip'], defaults, automation, stages: stagesDemo, settings: { cs_discount_code: 'WELCOME15' }, clickupReady: true, shopifyReady: true, loopReady: true, sync: { lastIngestAt: new Date().toISOString() }, draftScript: { at: new Date().toISOString(), version: 5 }, minutes: 6, reasons: ["Didn't know it was a subscription", 'Only wanted one order', 'Too expensive', 'Not seeing results', 'Side effect or reaction', 'Allergy (e.g. fish)', 'Where it is made / quality concern', 'Shipping too slow', 'Not received / lost', 'Damaged or wrong item', 'Have enough product', 'Found an alternative', 'Charged unexpectedly / billing', 'Other'], reasonStats: null }
  }

  // ---------- demo data (layout check without secrets: /innaderm?demo=1) ----------
  function demoData() {
    const days = state.days
    let seed = 7
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
    const series = []
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10)
      const placed = Math.round(38 + rnd() * 22 + (i < 3 ? 15 : 0))
      series.push({ day: d, placed, units: Math.round(placed * 1.3), fulfilled: Math.round(placed * (0.8 + rnd() * 0.3)), delivered: Math.round(placed * (0.7 + rnd() * 0.4)) })
    }
    return {
      generatedAt: new Date().toISOString(), days,
      integrations: { shopify: { configured: true, store: 'f4f3a5-ad.myshopify.com', sync: { lastRunAt: new Date().toISOString(), backfilled: true, orders: 4812, oldest: new Date(Date.now() - 120 * 86400e3).toISOString() } }, loop: { configured: true }, clickup: { configured: true }, zendrop: { configured: true } },
      fulfilment: {
        days, period: { orders: 412, units: 536, revenue: 24870, renewals: 131, newSubs: 64, fulfilledOfCreated: 371 }, prior: { orders: 358, units: 462 },
        inTransit: { count: 287, buckets: { '0-3 days': 96, '4-7 days': 112, '8-14 days': 61, '15+ days': 18 }, carriers: { 'USPS': 141, 'YunExpress': 88, 'UPS': 40, 'Unknown': 18 }, oldest: [{ name: '#IN2041', days: 23, status: 'IN_TRANSIT', carrier: 'YunExpress', tracking: 'YT25…', country: 'US' }, { name: '#IN2106', days: 19, status: 'IN_TRANSIT', carrier: 'USPS', country: 'US' }, { name: '#IN2133', days: 17, status: 'ATTEMPTED_DELIVERY', carrier: 'USPS', country: 'CA' }] },
        unfulfilled: { count: 54, units: 71, buckets: { '0-3 days': 41, '4-7 days': 9, '8-14 days': 3, '15+ days': 1 }, oldest: [{ name: '#IN2310', days: 16, status: 'UNFULFILLED', units: 2, financial: 'PAID' }, { name: '#IN2388', days: 9, status: 'ON_HOLD', units: 1, financial: 'PAID' }] },
        delivered: { count: 338, prior: 301 }, avgFulfilHours: 31.4, medFulfilHours: 26, priorAvgFulfilHours: 36.9, avgDeliveryDays: 8.7, medDeliveryDays: 8, priorAvgDeliveryDays: 9.4, avgDoorDays: 10.1, series,
      },
      runRate: { baselineDays: 14, newUnitsPerDay: 41.2, priorNewUnitsPerDay: 33.5, newOrdersPerDay: 31.8, unitsPerNewOrder: 1.3 },
      renewals: { subscriptions: 1180, units: 1294, weeks: [310, 335, 298, 301, 50], source: 'loop' },
      inventory: { finished: { units: 2140, source: 'shopify', countedAt: new Date().toISOString(), variants: [{ id: '1', title: 'Gut Skin Support · 60 caps', sku: 'GSS-60', onHand: 1710, tracked: true }, { id: '2', title: 'Gut Skin Support · 3-pack', sku: 'GSS-180', onHand: 430, tracked: true }] }, packaging: { units: 3600, countedAt: new Date(Date.now() - 2 * 86400e3).toISOString() } },
      ops: {
        zendrop: { sheetId: '1gV5MPamT9f0AKpvVCSBevZpjlwSoKFkVbPTITUg7_kY', tabs: [{ name: 'Fulfillment Issues', gid: '1279079658', open: 23, raised7: 9, resolved7: 12, oldestDays: 31, byTopic: { 'Stuck In Transit': 9, 'Unfulfilled': 7, 'Cancellation': 4, 'HOLD': 3 }, rowsInnaderm: 40, skippedOther: 0, openRows: [{ order: '#INN70312', topic: 'Stuck In Transit', ageDays: 31 }, { order: '#INN71044', topic: 'Unfulfilled', ageDays: 12 }] }, { name: 'Zendrop Order Issues', gid: '124374285', open: 11, raised7: 4, resolved7: 6, oldestDays: 19, byTopic: { 'Incomplete Shipping Address': 8, 'Customer Phone Number Needed': 3 }, rowsInnaderm: 17, skippedOther: 0, openRows: [{ order: '#INN70980', topic: 'Incomplete Shipping Address', ageDays: 19 }] }] },
        clickup: { lists: [{ id: '901222538715', name: 'Founder Escalations', total: 6, overdue: 2, unassigned: 1, byStatus: { 'to do': 4, 'in progress': 2 }, tasks: [{ id: 'a', name: 'Chargeback #IN1988 – evidence pack', status: 'in progress', url: 'https://app.clickup.com', due: new Date(Date.now() - 86400e3).toISOString(), overdue: true, assignees: ['Khethiwe'] }, { id: 'b', name: 'Pre-order button test on Serentia', status: 'to do', url: 'https://app.clickup.com', due: new Date(Date.now() + 3 * 86400e3).toISOString(), overdue: false, assignees: [] }] }, { id: '901216052461', name: 'Ops Overview', total: 14, overdue: 3, unassigned: 2, byStatus: { 'to do': 9, 'in progress': 5 }, tasks: [{ id: 'c', name: 'Weekly Zendrop reconciliation', status: 'to do', url: 'https://app.clickup.com', due: new Date(Date.now() + 86400e3).toISOString(), overdue: false, assignees: ['Khethiwe'] }] }] },
      },
      kpi: (() => {
        // Made-up months for the layout check only.
        const months = []
        for (let i = 12; i >= 0; i--) {
          const t = new Date(); t.setUTCDate(1); t.setUTCMonth(t.getUTCMonth() - i)
          const orders = Math.round(900 + (12 - i) * 85 + (i % 3) * 40), paid = orders - Math.round(orders * 0.02)
          months.push({ month: t.toISOString().slice(0, 7), orders, paidOrders: paid, sales: paid * 58, refunded: paid * 58 * (0.07 - i * 0.002 + (i % 2) * 0.006), refundedOrders: Math.round(orders * 0.06), cancelled: Math.round(orders * 0.025), replacements: orders - paid, disputes: Math.round(paid * (0.0045 + (12 - i) * 0.0004)) })
        }
        return { sync: { complete: true, completedAt: new Date().toISOString() }, disputes: { ok: true, count: months.reduce((a, m) => a + m.disputes, 0) }, months }
      })(),
      settings: { finished_source: 'shopify', finished_on_hand: null, packaging_on_hand: 3600, lead_finished_with_packaging: 10, lead_finished_without_packaging: 22, lead_packaging: 14, moq_finished: 2500, moq_packaging: 5000, unit_cost_finished: 4.1, unit_cost_packaging: 0.35, baseline_days: 14, scale_pct: 20, scale_days_default: 3, safety_days: 7, packaging_per_unit: 1, tracked_variant_ids: [], clickup_lists: [{ id: '901222538715', name: 'Founder Escalations' }, { id: '901216052461', name: 'Ops Overview' }], zendrop_sheet_id: '1gV5MPamT9f0AKpvVCSBevZpjlwSoKFkVbPTITUg7_kY', inbound_stock: [{ id: 'a', item: 'finished', units: 2374, status: 'in_transit', to: 'Zendrop', eta: '2026-11-03', eta_text: 'early next week', note: 'Part 1 of 3,000.', source: 'Ava on Slack' }, { id: 'b', item: 'finished', units: 626, status: 'waiting_packaging', to: 'Zendrop', eta: null, eta_text: 'next batch', note: 'Held back: not enough bags.' }, { id: 'c', item: 'packaging', units: 4000, status: 'ordered', to: 'Capsule factory', eta: '2026-11-06', eta_text: 'early November', note: 'Bags for the next batches.' }] },
      settingsMeta: {},
      viewer: { name: 'Demo viewer', role: 'admin' },
    }
  }

  boot()
})()
