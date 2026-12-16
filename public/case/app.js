// Shareable InnaDerm case page (/case/<token>): everything about one customer
// on one screen, no login. Built live by /api/case/<token>. /case/demo shows a
// made-up case for previews.
(() => {
  const token = decodeURIComponent(location.pathname.split('/').filter(Boolean)[1] || '')
  const app = document.getElementById('app')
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
  const link = (href, text, cls) => (safeUrl(href) ? h('a', { href, target: '_blank', rel: 'noopener noreferrer', class: cls, text }) : null)
  const when = (t) => (t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–')
  const day = (t) => (t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '–')
  const money = (n, c) => (c && c !== 'USD' ? c + ' ' : '$') + (Number(n) || 0).toFixed(2)
  const words = (s) => String(s || '').toLowerCase().replace(/_/g, ' ')
  const kv = (rows) => h('dl', { class: 'kv' }, rows.filter(Boolean).map(([k, v]) => [h('dt', { text: k }), h('dd', null, v == null || v === '' ? '–' : v)]))

  function subView(s) {
    if (!s) return h('p', { class: 'muted', text: 'No subscription found in Loop for this email.' })
    if (s.error) return h('p', { class: 'muted', text: 'Could not read Loop right now.' })
    if (s.source === 'orders') return h('p', { class: 'muted', text: 'Has subscription orders (Loop not connected, so paused or cancelled is not checked).' })
    if (!(s.subs || []).length) return h('p', { class: 'muted', text: 'No subscription in Loop.' })
    const st = { ACTIVE: ['Active', 'good'], PAUSED: ['Paused', 'warn'], CANCELLED: ['Cancelled', ''], EXPIRED: ['Cancelled', ''] }
    const d = (n) => { const x = Number(n); return x ? day(x * (x < 1e12 ? 1000 : 1)) : null }
    return h('div', null, s.subs.map((x) => h('div', { style: 'margin-top:4px' }, h('span', { class: 'tag ' + ((st[x.status] || [])[1] || ''), text: (st[x.status] || [x.status])[0] }), ' ',
      x.status === 'ACTIVE' && x.next ? `next charge ${d(x.next)}` : x.status === 'PAUSED' && x.pausedUntil ? `paused until ${d(x.pausedUntil)}` : '')))
  }

  function orderCard(o) {
    const f = (o.fulfillments || [])
    return h('div', { class: 'card order' },
      h('div', { class: 'top' },
        h('div', null, h('h3', { text: o.name }), h('div', { class: 'small muted', text: `${day(o.createdAt)}${o.shipping ? ' · ' + o.shipping : ''}${o.address ? ' · ' + o.address : ''}` })),
        h('div', { style: 'text-align:right' }, h('div', { style: 'font-weight:600', text: money(o.total, o.currency) }), link(o.link, 'Open in Shopify admin', 'small'))),
      h('div', { class: 'tags' },
        h('span', { class: 'tag ' + (/PAID/.test(o.financial || '') && !/REFUND/.test(o.financial || '') ? 'good' : /REFUND/.test(o.financial || '') ? 'warn' : ''), text: words(o.financial) || 'payment unknown' }),
        h('span', { class: 'tag ' + (/FULFILLED/.test(o.fulfilment || '') && !/UN|PARTIAL/.test(o.fulfilment || '') ? 'good' : 'warn'), text: words(o.fulfilment) || 'fulfilment unknown' }),
        o.cancelledAt ? h('span', { class: 'tag bad', text: 'cancelled ' + day(o.cancelledAt) }) : null,
        o.replacement ? h('span', { class: 'tag warn', text: 'replacement' }) : null,
        (o.tags || []).some((t) => /subscri|recurring/i.test(t)) ? h('span', { class: 'tag', text: 'subscription' }) : null),
      h('ul', null, (o.items || []).map((i) => h('li', { text: `${i.qty} × ${i.title}${i.variant ? ' (' + i.variant + ')' : ''}${i.sku ? ' · ' + i.sku : ''}${i.unfulfilled ? ` · ${i.unfulfilled} not shipped` : ''}` }))),
      f.length ? h('div', { style: 'margin-top:8px' }, f.map((x) => h('div', { class: 'small' }, `Shipped ${day(x.at)} · ${words(x.status) || 'status unknown'}${x.deliveredAt ? ' · delivered ' + day(x.deliveredAt) : ''} · `,
        (x.tracking || []).length ? x.tracking.map((t) => [t.company ? t.company + ' ' : '', t.url ? link(t.url, t.number || 'track') : (t.number || '')]) : 'no tracking'))) : h('div', { class: 'small muted', style: 'margin-top:8px', text: 'Not shipped yet.' }),
      (o.refunds || []).length ? h('div', { class: 'small', style: 'margin-top:6px' }, o.refunds.map((r) => h('div', null, h('span', { class: 'tag warn', text: 'refund' }), ` ${money(r.amount, o.currency)} on ${day(r.at)}${r.note ? ' · ' + r.note : ''}`))) : null)
  }

  function threadCard(t) {
    const msgs = t.messages || []
    return h('div', { class: 'card thread' },
      h('div', { class: 'head' }, h('div', null, h('h3', { text: t.subject }), h('div', { class: 'small muted', text: `${t.category || ''}${t.status ? ' · ' + t.status : ''} · ${msgs.length} message${msgs.length === 1 ? '' : 's'}` })),
        t.main ? h('span', { class: 'tag', text: 'this ticket' }) : null),
      t.note ? h('div', { class: 'note' }, h('b', { text: 'Team note: ' }), t.note) : null,
      t.fullText ? msgs.map((m) => h('div', { class: 'msg ' + m.dir }, h('div', { class: 'who', text: `${m.from} · ${when(m.at)}` }), h('div', { class: 'text', text: m.text || '(no text synced for this message)' })))
        : [h('div', { class: 'banner', text: 'Full thread after the Gmail script update. For now: the start of the first and the latest customer message.' }),
          t.firstExcerpt ? h('div', { class: 'msg in' }, h('div', { class: 'who', text: `Customer · ${when(t.firstIn)}` }), h('div', { class: 'text', text: t.firstExcerpt })) : null,
          t.lastExcerpt && t.lastExcerpt !== t.firstExcerpt ? h('div', { class: 'msg in' }, h('div', { class: 'who', text: `Customer · ${when(t.lastIn)}` }), h('div', { class: 'text', text: t.lastExcerpt })) : null,
          h('p', { class: 'small muted', style: 'margin-top:6px', text: msgs.map((m) => `${m.from.split(' ')[0]} ${when(m.at)}`).join(' · ') })])
  }

  // Reply to the customer from this page: same Gmail thread, sent by the
  // support inbox. Needs Calvin's send passcode once per device.
  const DEV_KEY = 'inn.calvin.device'
  const getDev = () => { try { return localStorage.getItem(DEV_KEY) } catch { return null } }
  const setDev = (v) => { try { localStorage.setItem(DEV_KEY, v) } catch {} }
  const STATUS = { pending: 'queued, goes out within about 5 minutes', claimed: 'sending', sent: 'sent', failed: 'failed', cancelled: 'cancelled', replaced: 'replaced' }
  function replyBox(c) {
    const box = h('div', { class: 'card reply' })
    box.append(h('h3', { text: 'Reply to the customer' }), h('p', { class: 'small muted', text: `Goes from the support inbox into this email thread${c.canReplyTo ? ' to ' + c.canReplyTo : ''}, so the customer sees one conversation. The team sees it on the ticket as "Calvin replied". No attachments.` }))
    for (const r of c.replies || []) box.append(h('div', { class: 'msg out' }, h('div', { class: 'who', text: `${r.by || 'Calvin'} · ${when(r.at)} · ${STATUS[r.status] || r.status}${r.error ? ' (' + r.error + ')' : ''}` }), h('div', { class: 'text', text: r.text })))
    if (!c.canReplyTo) { box.append(h('p', { class: 'muted', text: 'No customer email on this ticket, so a reply cannot be sent from here.' })); return box }
    const body = h('textarea', { placeholder: 'Write to the customer…', rows: 6 })
    const sign = h('input', { type: 'text', value: 'Calvin, InnaDerm', 'aria-label': 'Sign-off', style: 'width:100%;border:1px solid var(--line);background:var(--page);color:var(--ink);border-radius:10px;padding:8px 12px;font:13.5px Poppins,system-ui,sans-serif' })
    const pass = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Send passcode', 'aria-label': 'Send passcode', style: 'width:100%;max-width:260px;border:1px solid var(--line);background:var(--page);color:var(--ink);border-radius:10px;padding:8px 12px;font:13.5px Poppins,system-ui,sans-serif' })
    const msg = h('span', { class: 'small muted' })
    const confirmBox = h('div')
    const review = h('button', { class: 'btn primary', text: 'Review email', onclick: () => {
      const text = body.value.trim()
      if (!text) { msg.textContent = 'Write the reply first.'; return }
      if (!getDev() && !pass.value.trim()) { msg.textContent = 'Enter your send passcode.'; return }
      msg.textContent = ''
      const signoff = sign.value.trim() || 'Calvin, InnaDerm'
      const full = `${text}\n\n${signoff.replace(/,\s*/, '\n')}`
      const send = h('button', { class: 'btn primary', text: `Send to ${c.canReplyTo}`, onclick: async () => {
        send.disabled = true; msg.textContent = 'Sending…'
        try {
          if (token === 'demo') { c.replies = [...(c.replies || []), { at: Date.now(), by: 'Calvin', text: full, status: 'pending' }]; render(c); return }
          const r = await fetch(`/api/case/${encodeURIComponent(token)}/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: text, signoff, confirm: true, device: getDev(), passcode: pass.value }) })
          const j = await r.json().catch(() => ({}))
          if (!r.ok) { if (j.needPasscode || r.status === 403) { try { localStorage.removeItem(DEV_KEY) } catch {} } throw new Error(j.error || 'Could not send') }
          if (j.device) setDev(j.device)
          c.replies = [...(c.replies || []), { at: Date.now(), by: 'Calvin', text: j.text || full, status: 'pending' }]; render(c)
        } catch (err) { msg.textContent = err.message; send.disabled = false }
      } })
      confirmBox.replaceChildren(h('div', { class: 'card', style: 'border-color:var(--accent)' },
        h('div', { class: 'small muted', text: `To: ${c.canReplyTo} · in the thread "${(c.threads || []).find((t) => t.main)?.subject || c.ticket?.subject || ''}"` }),
        h('div', { class: 'text', style: 'white-space:pre-wrap;margin:8px 0', text: full }),
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, send, h('button', { class: 'btn', text: 'Edit', onclick: () => confirmBox.replaceChildren() }))))
    } })
    box.append(body, h('div', { class: 'small muted', style: 'margin:8px 0 4px', text: 'Sign-off' }), sign,
      getDev() ? h('p', { class: 'small muted', style: 'margin-top:8px', text: 'This device can send (passcode remembered).' }) : h('div', { style: 'margin-top:8px' }, pass),
      h('div', { style: 'margin-top:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, review, msg), confirmBox)
    if (c.scriptCanSend === false && token !== 'demo') box.append(h('div', { class: 'banner', text: 'The Gmail script in the support inbox is too old to send. Replies wait until it is updated.' }))
    return box
  }

  function answerBox(c) {
    const box = h('div', { class: 'card' })
    const e = c.escalation || {}
    if (e.calvin) box.append(h('div', { class: 'answer' }, h('b', { text: `Your answer${e.calvinAt ? ', ' + when(e.calvinAt) : ''}: ` }), e.calvin))
    const opts = ['Approve refund', 'Cancel', 'Replace', 'Other']
    const radios = opts.map((o) => h('input', { type: 'radio', name: 'decision', value: o }))
    const note = h('textarea', { placeholder: 'Anything the team should know or do (optional)' })
    const msg = h('span', { class: 'small muted' })
    const go = h('button', { class: 'btn primary', text: e.calvin ? 'Update decision' : 'Send decision', onclick: async () => {
      const decision = (radios.find((r) => r.checked) || {}).value
      if (!decision) { msg.textContent = 'Pick a decision first.'; return }
      go.disabled = true; msg.textContent = 'Sending…'
      try {
        if (token === 'demo') { e.calvin = decision + (note.value.trim() ? ': ' + note.value.trim() : ''); e.calvinAt = Date.now(); c.escalation = e; render(c); return }
        const r = await fetch(`/api/case/${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, note: note.value }) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || 'Could not send')
        e.calvin = j.answer; e.calvinAt = Date.now(); c.escalation = e; render(c)
      } catch (err) { msg.textContent = err.message; go.disabled = false }
    } })
    box.append(h('h3', { text: 'Your decision' }), h('p', { class: 'small muted', text: 'The team sees it on the ticket straight away. You can also reply in ClickUp.' }),
      h('div', { class: 'decide' }, opts.map((o, i) => h('label', null, radios[i], o))), note, h('div', { style: 'margin-top:8px;display:flex;gap:10px;align-items:center' }, go, msg))
    return box
  }

  function render(c) {
    const e = c.escalation
    const cust = c.customer || {}
    const refundsDone = (c.orders || []).flatMap((o) => (o.refunds || []).map((r) => `${money(r.amount, o.currency)} on ${o.name} (${day(r.at)})`))
    const replacements = (c.orders || []).filter((o) => o.replacement).map((o) => `${o.name} (${day(o.createdAt)})`)
    const flagWords = (c.flags?.words || []).filter((w) => /chargeback|legal|reaction|dispute/.test(w))
    const sorted = (c.threads || []).slice().sort((a, b) => (b.main - a.main))
    app.replaceChildren(h('div', null,
      h('div', { class: 'small muted', text: `InnaDerm case · shared by ${c.sharedBy || 'the team'} on ${day(c.sharedAt)} · built live ${when(c.generatedAt)} · link works until ${day(c.expiresAt)}` }),
      h('h1', { text: `${cust.name || 'Customer'}${c.ticket?.subject ? ': ' + c.ticket.subject : ''}` }),
      h('div', { class: 'tags' }, cust.vip ? h('span', { class: 'tag good', text: 'VIP' }) : null, c.ticket?.category ? h('span', { class: 'tag', text: c.ticket.category }) : null,
        c.ticket?.status ? h('span', { class: 'tag', text: c.ticket.status }) : null, flagWords.map((w) => h('span', { class: 'tag bad', text: w + ' flagged' })),
        (c.flags?.disputes || []).length ? h('span', { class: 'tag bad', text: `${c.flags.disputes.length} dispute${c.flags.disputes.length === 1 ? '' : 's'} in Shopify` }) : null),

      h('h2', { text: 'What the team needs from you' }),
      h('div', { class: 'card ask' },
        e ? [h('div', { class: 'small muted', text: `${e.reason || 'Escalation'} · from ${e.by || 'the team'} · ${when(e.at)}` }), h('p', { class: 'q', text: e.question || '(no question written)' }),
          e.position ? h('p', { class: 'small', style: 'margin-top:6px', text: 'Customer wants: ' + e.position }) : null,
          e.khethiwe ? h('div', { class: 'note' }, h('b', { text: 'Khethiwe: ' }), e.khethiwe) : null]
          : h('p', { class: 'muted', text: 'Shared for review. No escalation question was written on this ticket.' })),
      answerBox(c),

      h('h2', { text: 'Already done and flags' }),
      h('div', { class: 'card' }, kv([
        ['Refunds', refundsDone.length ? refundsDone.join('; ') : 'None in Shopify'],
        ['Replacements', replacements.length ? replacements.join('; ') : 'None found'],
        ['Disputes', (c.flags?.disputes || []).length ? c.flags.disputes.map((d) => `${d.order}: ${words(d.kind)} ${words(d.reason)}, ${money(d.amount)}, ${words(d.status)} (${day(d.at)})`).join('; ') : 'None in Shopify Payments (PayPal not checked)'],
        ['Email flags', flagWords.length ? flagWords.join(', ') : 'None'],
      ])),

      h('h2', { text: 'Customer' }),
      h('div', { class: 'grid' },
        h('div', { class: 'card stat' }, h('div', { class: 'l', text: 'Customer' }), h('div', { style: 'font-weight:600', text: cust.name || '–' }), h('div', { class: 'small', text: cust.email || '' })),
        h('div', { class: 'card stat' }, h('div', { class: 'l', text: 'Orders' }), h('div', { class: 'v', text: String(cust.orders ?? '–') })),
        h('div', { class: 'card stat' }, h('div', { class: 'l', text: 'Total spent' }), h('div', { class: 'v', text: money(cust.spent) })),
        h('div', { class: 'card stat' }, h('div', { class: 'l', text: 'Subscription (Loop)' }), subView(c.subscription))),

      h('h2', { text: `Orders (${(c.orders || []).length})` }),
      c.ordersError ? h('div', { class: 'err', text: 'Could not read Shopify right now. Try again in a minute.' }) : (c.orders || []).length ? c.orders.map(orderCard) : h('p', { class: 'muted', text: 'No orders found for this email.' }),

      h('h2', { text: `Emails with this customer (${sorted.length} thread${sorted.length === 1 ? '' : 's'})` }),
      sorted.map(threadCard),
      replyBox(c),

      h('h2', { text: 'Internal notes' }),
      h('div', { class: 'card' }, kv([
        ['Team note', c.ticket?.note || ''], ['Customer\'s reason', c.ticket?.reason ? `${c.ticket.reason}${c.ticket.reasonNote ? ' (' + c.ticket.reasonNote + ')' : ''}` : ''],
      ]), (c.clickup?.comments || []).length ? [h('h3', { style: 'margin-top:10px', text: 'ClickUp comments' }), c.clickup.comments.map((cm) => h('div', { class: 'msg' }, h('div', { class: 'who', text: `${cm.by} · ${when(cm.at)}` }), h('div', { class: 'text', text: cm.text })))] : null),
      h('p', { class: 'small muted', style: 'margin-top:24px', text: 'This page is private to whoever has the link. It is built live each time it opens; every open is logged. The team can turn the link off at any time.' })))
  }

  const DEMO = {
    generatedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(), sharedBy: 'Kashif', sharedAt: new Date(Date.now() - 2 * 36e5).toISOString(),
    customer: { name: 'Jordan Example', email: 'jordan@example.com', orders: 2, spent: 124.85, vip: true },
    ticket: { subject: 'Where are my orders?', category: 'Chargeback / dispute threat', status: 'With Calvin', note: 'Replacement sent 2 Dec after the first parcel stalled.', reason: 'Not received / lost', reasonNote: '', flags: ['chargeback'] },
    escalation: { to: 'calvin', reason: 'Chargeback or dispute', question: 'Customer says they will report us as a scam. First order never arrived, replacement sent 2 Dec. They now want a refund and the subscription cancelled. OK to refund the first order and cancel?', position: 'Refund and cancel', by: 'Kashif', at: Date.now() - 3 * 36e5, khethiwe: '' },
    clickup: { comments: [] }, replies: [], canReplyTo: 'jordan@example.com', scriptCanSend: true,
    flags: { words: ['chargeback'], disputes: [] },
    subscription: { subs: [{ status: 'ACTIVE', next: Math.floor(Date.now() / 1000) + 9 * 86400 }] },
    orders: [
      { name: '#DEMO1002', createdAt: '2026-12-02T10:00:00Z', total: 0, currency: 'USD', financial: 'PAID', fulfilment: 'FULFILLED', replacement: true, shipping: 'USPS Express Shipping', tags: ['replacement'], items: [{ title: 'InnaDerm', variant: null, qty: 1, sku: 'DEMO-SKU' }], fulfillments: [{ at: '2026-12-03T10:00:00Z', status: 'IN_TRANSIT', tracking: [{ company: 'USPS', number: 'DEMO123', url: 'https://example.com/track/DEMO123' }] }], refunds: [], link: 'https://example.com/shopify/orders/2' },
      { name: '#DEMO1001', createdAt: '2026-11-10T10:00:00Z', total: 124.85, currency: 'USD', financial: 'PAID', fulfilment: 'FULFILLED', shipping: 'USPS Express Shipping', tags: ['Subscription', 'Subscription First Order'], items: [{ title: 'InnaDerm', variant: '3-pack', qty: 1, sku: 'DEMO-SKU-3' }], fulfillments: [{ at: '2026-11-12T10:00:00Z', status: 'FAILURE', tracking: [{ company: 'USPS', number: 'DEMO100', url: 'https://example.com/track/DEMO100' }] }], refunds: [], link: 'https://example.com/shopify/orders/1' },
    ],
    threads: [
      { main: true, subject: 'Where are my orders?', category: 'Chargeback / dispute threat', status: 'With Calvin', note: '', fullText: true, messages: [
        { dir: 'in', from: 'Customer', at: '2026-12-10T02:25:00Z', text: 'Hello? Where are my two orders?' },
        { dir: 'out', from: 'Kashif (InnaDerm)', at: '2026-12-10T09:10:00Z', text: 'Hi Jordan, I am sorry for the wait. Your replacement shipped on 3 Dec and is on its way. Tracking: DEMO123.' },
        { dir: 'in', from: 'Customer', at: '2026-12-12T21:40:00Z', text: 'Get me my money back or my orders now. I am close to reporting this company as a scam.' }] },
      { main: false, subject: 'Shipping update for order #DEMO1001', category: 'Where is my order', status: 'Done', note: '', fullText: false, firstIn: '2026-11-20T10:00:00Z', lastIn: '2026-11-22T10:00:00Z', firstExcerpt: 'My order has not moved for a week.', lastExcerpt: 'Still nothing.', messages: [{ dir: 'in', from: 'Customer', at: '2026-11-20T10:00:00Z' }, { dir: 'out', from: 'Kashif (InnaDerm)', at: '2026-11-20T15:00:00Z' }, { dir: 'in', from: 'Customer', at: '2026-11-22T10:00:00Z' }] },
    ],
  }

  ;(async () => {
    if (token === 'demo') { document.title = 'InnaDerm case (demo)'; return render(DEMO) }
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) { app.replaceChildren(h('div', { class: 'err', text: 'This link is not valid. Ask the team for a new one.' })); return }
    try {
      const r = await fetch(`/api/case/${encodeURIComponent(token)}`, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Could not open the case.')
      document.title = `InnaDerm case: ${j.customer?.name || 'customer'}`
      render(j)
    } catch (e) { app.replaceChildren(h('div', { class: 'err', text: e.message })) }
  })()
})()
