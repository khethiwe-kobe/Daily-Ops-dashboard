/* Shared bits for /backup-lock and /restore: DOM helper, admin sign-in, api. */
;(function () {
  'use strict'
  const LS_TOKEN = 'innaderm.token'
  function token() { try { return localStorage.getItem(LS_TOKEN) } catch { return null } }
  try { const t = localStorage.getItem('innaderm.theme'); if (t === 'dark' || t === 'light') document.documentElement.setAttribute('data-theme', t) } catch {}
  function h(tag, props, ...kids) {
    const el = document.createElement(tag)
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue
      if (k === 'class') el.className = v
      else if (k === 'text') el.textContent = v
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
      else if (k === 'value') el.value = v
      else if (k === 'checked') el.checked = !!v
      else el.setAttribute(k, v === true ? '' : v)
    }
    for (const kid of kids.flat(Infinity)) { if (kid == null || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))) }
    return el
  }
  async function api(path, body) {
    const headers = { Accept: 'application/json' }
    if (body) headers['Content-Type'] = 'application/json'
    const t = token(); if (t) headers.Authorization = 'Bearer ' + t
    const r = await fetch(path, { method: body ? 'POST' : 'GET', headers, credentials: 'include', body: body ? JSON.stringify(body) : undefined })
    let j = null; try { j = await r.json() } catch {}
    if (!r.ok) { const e = new Error(j?.error || `HTTP ${r.status}`); e.status = r.status; throw e }
    return j
  }
  // Resolves to the signed-in admin, or renders a sign-in note and resolves null.
  async function requireAdmin(root, title) {
    let me = null
    try { me = await api('/api/innaderm/auth/me') } catch {}
    if (me && me.role === 'admin') return me
    root.replaceChildren(h('h1', { text: title }), h('div', { class: 'card' },
      h('p', { text: me ? 'This page is for the Operations Manager (admin key) only.' : 'Sign in on the Command Center first, then come back to this page.' }),
      h('div', { class: 'row' }, h('a', { class: 'btn', href: '/om', text: 'Open the Command Center' }))))
    return null
  }
  function download(name, text, type = 'application/json') {
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name })
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1000)
  }
  function dropZone(label, accept, multiple, onFiles) {
    const input = h('input', { type: 'file', accept, multiple: multiple || null, style: 'display:none', onchange: () => { if (input.files.length) onFiles([...input.files]); input.value = '' } })
    const z = h('div', { class: 'drop', tabindex: '0', role: 'button', onclick: () => input.click(), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click() } } }, label, input)
    z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('over') })
    z.addEventListener('dragleave', () => z.classList.remove('over'))
    z.addEventListener('drop', (e) => { e.preventDefault(); z.classList.remove('over'); if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]) })
    return z
  }
  window.BK = { h, api, requireAdmin, download, dropZone }
})()
