// Calvin's page: only the support cases escalated to him, with everything the
// team sees, and a box for his answer (it shows on the agent's ticket and on
// Khethiwe's dashboard). Signs in with the same access key as Innaderm Ops.
(() => {
  const LS_TOKEN = 'innaderm.token'
  const safeGet = (k) => { try { return localStorage.getItem(k) } catch { return null } }
  const safeSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch {} }
  // A link to one case: /calvin#esc_<ticket id>. It survives the sign-in and
  // scrolls to that case (opening "done" ones too).
  const focusId = () => (/^#esc_[A-Za-z0-9]{6,40}$/.test(location.hash) ? location.hash.slice(1) : null)
  const state = { token: safeGet(LS_TOKEN), me: null, data: null, error: null, loading: false, showDone: false, drafts: {}, busy: {}, errs: {}, focused: false }

  function h(tag, props, ...kids) {
    const el = document.createElement(tag)
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue
      if (k === 'class') el.className = v
      else if (k === 'text') el.textContent = v
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
      else if (k === 'value') el.value = v
      else el.setAttribute(k, v === true ? '' : v)
    }
    for (const kid of kids.flat(Infinity)) { if (kid == null || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))) }
    return el
  }
  const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null)
  const ext = (href, text) => (safeUrl(href) ? h('a', { class: 'btn ghost sm', href, target: '_blank', rel: 'noopener', text }) : null)
  const when = (t) => { if (!t) return '–'; const x = new Date(t); return x.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }
  const day = (t) => (t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '–')
  const age = (hrs) => (hrs == null ? '–' : hrs < 48 ? `${hrs} h` : `${Math.round(hrs / 24)} days`)
  const money = (n) => '$' + (Number(n) || 0).toFixed(2)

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
  async function load() {
    state.loading = true; render()
    try { state.data = await api('/api/calvin/cases' + (state.showDone ? '?done=1' : '')); state.error = null } catch (e) { state.error = e.message }
    state.loading = false
    const f = focusId()
    if (f && state.data && !state.showDone && !state.data.cases.some((c) => c.id === f)) { state.showDone = true; return load() }
    render()
    if (f && !state.focused) { const el = document.getElementById('case_' + f); if (el) { state.focused = true; el.scrollIntoView({ block: 'start' }) } }
  }
  addEventListener('hashchange', () => { state.focused = false; const el = focusId() && document.getElementById('case_' + focusId()); if (el) { el.scrollIntoView({ block: 'start' }); render() } })
  async function act(c, action) {
    if (action === 'done' && !confirm('Mark this case done? It leaves your list.')) return
    const text = action === 'answer' ? (state.drafts[c.id] ?? c.answer ?? '') : undefined
    state.busy[c.id] = true; render()
    try {
      await api('/api/calvin/cases', { method: 'POST', body: { id: c.id, action, text } })
      if (action === 'answer') { c.answer = text; c.answeredAt = Date.now(); c.late = false; delete state.drafts[c.id] }
      if (action === 'done') { c.done = true; if (!state.showDone) state.data.cases = state.data.cases.filter((x) => x.id !== c.id) }
      state.errs[c.id] = null
    } catch (e) { state.errs[c.id] = e.message }
    state.busy[c.id] = false; render()
  }

  function caseCard(c) {
    const t = c.ticket || {}
    const draft = state.drafts[c.id]
    const rows = [
      ['Customer', [t.customerName, t.customerEmail].filter(Boolean).join(' · ') || '–'],
      ['Customer history', t.orderCount != null ? `${t.orderCount} order${t.orderCount === 1 ? '' : 's'}, ${money(t.spent)} spent${t.vip ? ' (VIP)' : ''}` : '–'],
      ['Subscription', t.subscriptionLine || '–'],
      ['Email subject', t.subject || '–'],
      ['Ticket type', t.category || '–'],
      ['Customer\'s reason', t.reason ? `${t.reason}${t.reasonNote ? ` (${t.reasonNote})` : ''}` : '–'],
      ['Agent\'s note', t.note || '–'],
      ['Ticket status', t.boardStatus || '–'],
      ['Emails', t.msgsIn != null ? `${t.msgsIn} from the customer, ${t.msgsOut} from us. Last from the customer ${when(t.lastIn)}${t.lastOut ? `, last reply ${when(t.lastOut)}` : ''}` : '–'],
    ]
    return h('div', { class: 'card case' + (c.late ? ' late' : '') + (focusId() === c.id ? ' focus' : ''), id: 'case_' + c.id },
      h('div', { class: 'head' },
        h('div', null, h('h3', { text: `${t.customerName || 'Customer'}: ${c.reason || 'Escalation'}` }),
          h('div', { class: 'm', text: `Escalated by ${c.by || 'the team'} · ${when(c.at)} · ${age(c.ageH)} ago${c.forwardedBy ? ` · passed on by ${c.forwardedBy}` : ''}` })),
        h('div', null, c.done ? h('span', { class: 'tag', text: 'Done' }) : c.answer ? h('span', { class: 'tag good', text: 'Answered' }) : h('span', { class: 'tag ' + (c.late ? 'bad' : 'warn'), text: c.late ? 'Waiting over 24 h' : 'Waiting for you' }),
          t.vip ? h('span', { class: 'tag', style: 'margin-left:6px', text: 'VIP' }) : null)),
      h('h4', { text: 'What the team needs from you' }), h('p', { class: 'ask', text: c.question || '–' }),
      c.position ? h('p', { class: 'm', style: 'margin:0', text: 'Customer wants: ' + c.position }) : null,
      c.khethiweNote ? h('div', { class: 'note' }, h('b', { text: 'Khethiwe: ' }), c.khethiweNote) : null,
      h('h4', { text: 'Case details' }),
      h('dl', { class: 'kv' }, rows.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])),
      h('h4', { text: 'Orders' }),
      (t.orders || []).length ? h('div', { class: 'scrollx' }, h('table', null,
        h('thead', null, h('tr', null, ['Order', 'Placed', 'Payment', 'Shipping', 'Total', 'Tracking'].map((x) => h('th', { text: x })))),
        h('tbody', null, t.orders.map((o) => h('tr', null,
          h('td', null, h('b', { text: o.name }), o.subscription ? h('div', { class: 'm', text: 'subscription' }) : null, o.cancelledAt ? h('div', { class: 'm', text: 'cancelled ' + day(o.cancelledAt) }) : null),
          h('td', { text: day(o.createdAt) }), h('td', { text: o.financial || '–' }),
          h('td', { text: [o.status, o.display, o.deliveredAt ? 'delivered ' + day(o.deliveredAt) : null].filter(Boolean).join(' · ') || '–' }),
          h('td', { text: money(o.total) }),
          h('td', null, o.trackingNumber ? (safeUrl(o.trackingUrl) ? h('a', { href: o.trackingUrl, target: '_blank', rel: 'noopener', text: o.trackingNumber }) : o.trackingNumber) : '–', o.carrier ? h('div', { class: 'm', text: o.carrier }) : null)))))) : h('p', { class: 'm', text: 'No order found for this customer.' }),
      t.firstMessage ? [h('h4', { text: 'Customer\'s first message' }), h('p', { class: 'msg', text: t.firstMessage })] : null,
      t.latestMessage && t.latestMessage !== t.firstMessage ? [h('h4', { text: 'Customer\'s latest message' }), h('p', { class: 'msg', text: t.latestMessage })] : null,
      (c.clickup?.comments || []).length ? [h('h4', { text: 'ClickUp comments' }), c.clickup.comments.map((cm) => h('p', { class: 'msg', text: `${cm.by}, ${when(cm.at)}: ${cm.text}` }))] : null,
      h('h4', { text: 'Your answer (the team sees it on the ticket; Khethiwe sees it too)' }),
      h('textarea', { class: 'box', id: 'ans_' + c.id, rows: 3, value: draft ?? c.answer ?? '', placeholder: 'e.g. Approve the refund of the 1-pack, product price only.', oninput: (e) => { state.drafts[c.id] = e.target.value } }),
      h('div', { class: 'actions' },
        h('button', { class: 'btn sm', disabled: !!state.busy[c.id] || c.done, text: c.answer ? 'Update answer' : 'Send answer', onclick: () => act(c, 'answer') }),
        !c.done ? h('button', { class: 'btn ghost sm', disabled: !!state.busy[c.id], text: 'Done', onclick: () => act(c, 'done') }) : null,
        ext(t.link, 'Open the email thread'), ext(c.clickup?.url, 'ClickUp task'),
        h('a', { class: 'btn ghost sm', href: '#' + c.id, text: 'Link to this case' }),
        c.answeredAt ? h('span', { class: 'm', text: 'Answered ' + when(c.answeredAt) }) : null,
        draft != null && draft !== (c.answer || '') ? h('span', { class: 'm', text: 'Not sent yet' }) : null,
        state.errs[c.id] ? h('span', { class: 'tag bad', text: state.errs[c.id] }) : null))
  }

  function loginView() {
    const err = h('div', { class: 'err' })
    const input = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'inn_xxxxxxxx-xxxxxxxx-…', 'aria-label': 'Access key', autofocus: true })
    const btn = h('button', { class: 'btn', text: 'Open my cases' })
    const submit = async (ev) => {
      ev.preventDefault(); btn.disabled = true; err.textContent = ''
      try { const r = await api('/api/innaderm/auth/login', { method: 'POST', body: { key: input.value } }); state.token = r.token; safeSet(LS_TOKEN, r.token); state.me = { name: r.name, role: r.role }; render(); load() } catch (e) { err.textContent = e.message; btn.disabled = false }
    }
    return h('div', { class: 'login' }, h('form', { class: 'box', onsubmit: submit },
      h('div', { class: 'brand' }, h('div', { class: 'mark', text: 'IN' }), h('div', null, h('div', { class: 'name', text: 'Escalated to Calvin' }), h('div', { class: 'sub', text: 'InnaDerm support' }))),
      h('h1', { text: 'Enter your access key' }),
      h('p', { text: 'The same key as Innaderm Ops. You stay signed in on this device.' }),
      h('div', { class: 'field' }, h('label', { text: 'Access key' }), input), err, btn))
  }

  function render() {
    const app = document.getElementById('app')
    const y = scrollY
    const fa = document.activeElement, fid = fa && fa.id
    app.replaceChildren()
    if (!state.me) return app.append(loginView())
    const d = state.data
    app.append(h('header', { class: 'top' }, h('div', { class: 'top-in' },
      h('div', { class: 'brand' }, h('div', { class: 'mark', text: 'IN' }), h('div', null, h('span', { class: 'name', text: 'Escalated to Calvin' }))),
      h('div', { class: 'user' }, h('span', { class: 'muted', style: 'font-size:12px', text: state.me.name || '' })))))
    const wrap = h('main', { class: 'wrap' })
    wrap.append(h('section', { class: 'section' },
      h('div', { class: 'sec-head' }, h('h2', { text: 'Your cases' }), h('span', { class: 'why', text: 'Only the cases escalated to you, newest first, with everything the team sees. Your answer shows on the ticket.' })),
      h('div', { class: 'actions', style: 'margin-top:8px' },
        h('span', { class: 'tag' + (d?.waiting ? ' bad' : ''), text: d ? `${d.waiting} waiting for you · ${d.open} open` : '…' }),
        h('label', { class: 'm', style: 'display:flex;gap:6px;align-items:center;font-size:12.5px' }, h('input', { type: 'checkbox', checked: state.showDone || null, onchange: (e) => { state.showDone = e.target.checked; load() } }), 'Show done (last 14 days)'),
        h('button', { class: 'btn ghost sm', text: state.loading ? 'Checking…' : 'Refresh', disabled: state.loading, onclick: load })),
      state.error ? h('div', { class: 'banner', text: 'Could not load: ' + state.error }) : null,
      !d ? h('div', { class: 'empty', text: 'Loading…' }) : d.cases.length ? d.cases.map(caseCard) : h('div', { class: 'card empty', text: 'Nothing escalated to you right now.' })))
    app.append(wrap)
    scrollTo(0, y)
    if (fid) { const el = document.getElementById(fid); if (el) el.focus({ preventScroll: true }) }
  }

  ;(async () => {
    if (state.token || document.cookie.includes('inn_session')) { try { state.me = await api('/api/innaderm/auth/me') } catch { state.me = null } }
    render()
    if (state.me) load()
  })()
})()
