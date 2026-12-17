/* /restore: put backup files from Drive back into the Command Center's data.
   Admin sign-in only. Sealed files are opened here in the browser with
   backup-lock.json and the passphrase; only the rows being restored are sent.
   Always a preview first; nothing is written until Restore is pressed. */
;(async () => {
  'use strict'
  const { h, api, requireAdmin, download, dropZone } = window.BK
  const L = window.BackupLock
  const root = document.getElementById('app')
  if (!(await requireAdmin(root, 'Restore backup'))) return

  const SUFFIX = '__secrets'
  const CHUNK_ROWS = 500
  const CHUNK_BYTES = 1500000
  const st = {
    files: [], // { file, entries: [{ name, pages }] , error }
    lock: null, lockName: '', key: null, unlockErr: null, busyUnlock: false,
    tables: new Map(), // base -> { base, info, data, problem, preview, mode, include, confirm, result }
    busy: null, log: [], downloaded: false,
  }
  const pass = h('input', { type: 'password', id: 'pass', autocomplete: 'off' })
  const say = (line) => { st.log.push(`${new Date().toLocaleTimeString('en-GB')}  ${line}`); render() }

  // ---------- reading files ----------
  const nameFromFile = (f) => { const b = f.replace(/\.gz$/i, '').replace(/\.json$/i, ''); const i = b.lastIndexOf(' - '); return (i >= 0 ? b.slice(i + 3) : b).trim() }
  function entriesOf(v, fileName) {
    if (v && Array.isArray(v.files)) return v.files.flatMap((x) => entriesOf(x, fileName))
    if (Array.isArray(v)) return v.length ? [{ name: v[0].name || nameFromFile(fileName), pages: v }] : []
    if (v && Array.isArray(v.pages)) return [{ name: v.name || v.pages[0]?.name || nameFromFile(fileName), pages: v.pages }]
    if (v && (Array.isArray(v.rows) || v.sealed)) return [{ name: v.name || nameFromFile(fileName), pages: [v] }]
    if (v && Array.isArray(v.tables)) throw new Error('this is the backup index, not a table file')
    throw new Error('not a backup table file')
  }
  async function addFiles(list) {
    for (const f of list) {
      const rec = { file: f.name, entries: [], error: null }
      try { rec.entries = entriesOf(await L.readJsonFile(f), f.name) } catch (e) { rec.error = e.message }
      st.files = st.files.filter((x) => x.file !== f.name).concat(rec)
    }
    await rebuild()
  }
  const sealedCount = () => st.files.reduce((n, f) => n + f.entries.reduce((m, e) => m + e.pages.filter((p) => p && p.sealed).length, 0), 0)

  async function unlock() {
    st.unlockErr = null; st.busyUnlock = true; render()
    try { st.key = await L.unlock(st.lock, pass.value); pass.value = '' }
    catch (e) { st.unlockErr = e.message === 'wrong_passphrase' ? 'Wrong passphrase.' : e.message === 'not_a_lock_file' ? 'That is not a backup-lock.json file.' : e.message }
    st.busyUnlock = false
    await rebuild()
  }

  // ---------- turning files into tables ----------
  async function openEntry(e) {
    let columns = null; const rows = []
    for (const p of e.pages) {
      let part = p
      if (p.sealed) {
        if (!st.key) throw new Error('sealed: unlock with backup-lock.json first')
        if (st.lock && p.sealed.key_id && p.sealed.key_id !== st.lock.key_id) throw new Error(`sealed with lock ${p.sealed.key_id}, but your lock file is ${st.lock.key_id}`)
        try { part = await L.openSealed(st.key, p.sealed) } catch { throw new Error('could not open a sealed page with this lock') }
      }
      if (!Array.isArray(part.columns) || !Array.isArray(part.rows)) throw new Error('a page has no columns or rows')
      if (!columns) columns = part.columns
      if (part.columns.join('\u0000') === columns.join('\u0000')) rows.push(...part.rows)
      else { const ix = columns.map((c) => part.columns.indexOf(c)); rows.push(...part.rows.map((r) => ix.map((i) => (i < 0 ? null : r[i])))) }
    }
    return { columns: columns || [], rows }
  }
  // Join a table's plain file and its sealed __secrets file by primary key.
  function combine(pk, plain, secret) {
    const has = (d) => d && d.columns.includes(pk)
    if (!plain && !secret) return { problem: 'no rows' }
    if (plain && !secret) return has(plain) ? { data: plain } : { problem: 'this file has no ' + pk + ' column; add the sealed ' + SUFFIX + ' file' }
    if (!plain || !has(plain)) return has(secret) ? { data: secret } : { problem: 'no ' + pk + ' column' }
    if (!has(secret)) return { data: plain }
    const columns = [...plain.columns, ...secret.columns.filter((c) => !plain.columns.includes(c))]
    const byKey = new Map()
    const put = (d) => { const pi = d.columns.indexOf(pk); for (const r of d.rows) { const k = String(r[pi]); const o = byKey.get(k) || {}; d.columns.forEach((c, j) => { o[c] = r[j] }); byKey.set(k, o) } }
    put(plain); put(secret)
    return { data: { columns, rows: [...byKey.values()].map((o) => columns.map((c) => (c in o ? o[c] : null))) } }
  }
  async function rebuild() {
    const byBase = new Map()
    for (const f of st.files) for (const e of f.entries) {
      const base = e.name.endsWith(SUFFIX) ? e.name.slice(0, -SUFFIX.length) : e.name
      const g = byBase.get(base) || { plain: null, secret: null, files: [] }
      g[e.name.endsWith(SUFFIX) ? 'secret' : 'plain'] = e
      g.files.push(f.file)
      byBase.set(base, g)
    }
    const next = new Map()
    for (const [base, g] of byBase) {
      const old = st.tables.get(base)
      const t = { base, files: g.files, info: old?.info || null, data: null, problem: null, preview: null, mode: old?.mode || 'merge', include: old ? old.include : true, confirm: '', result: null }
      try {
        if (!t.info) t.info = await api('/api/restore', { action: 'info', table: base })
        if (!t.info.exists) throw new Error('this table does not exist on the site yet')
        const pk = t.info.primary_key[0]
        const plain = g.plain ? await openEntry(g.plain) : null
        const secret = g.secret ? await openEntry(g.secret) : null
        const c = combine(pk, plain, secret)
        if (c.problem) throw new Error(c.problem)
        t.data = c.data
      } catch (e) { t.problem = e.status === 404 ? 'not a table this page can restore' : e.message }
      next.set(base, t)
    }
    st.tables = next
    render()
  }
  const ordered = () => [...st.tables.values()].sort((a, b) => (a.info?.order ?? 999) - (b.info?.order ?? 999) || a.base.localeCompare(b.base))

  function* chunks(rows) {
    let cur = [], size = 2
    for (const r of rows) {
      const n = JSON.stringify(r).length + 1
      if (cur.length && (cur.length >= CHUNK_ROWS || size + n > CHUNK_BYTES)) { yield cur; cur = []; size = 2 }
      cur.push(r); size += n
    }
    if (cur.length) yield cur
  }

  // ---------- preview, download, restore ----------
  async function previewAll() {
    st.busy = 'preview'; render()
    for (const t of ordered()) {
      if (t.problem || !t.data) continue
      try {
        t.info = await api('/api/restore', { action: 'info', table: t.base })
        const p = { add: 0, update: 0, same: 0 }
        for (const rows of chunks(t.data.rows)) {
          const r = await api('/api/restore', { action: 'preview', table: t.base, columns: t.data.columns, rows })
          p.add += r.add; p.update += r.update; p.same += r.same
        }
        p.only = Math.max(0, t.info.total - p.update - p.same)
        t.preview = p
      } catch (e) { t.preview = null; t.problem = e.message }
      render()
    }
    st.busy = null; render()
  }

  async function downloadCurrent() {
    st.busy = 'download'; render()
    const out = { app: 'ops', version: 2, kind: 'current-data', generated_at: new Date().toISOString(), files: [] }
    try {
      for (const t of ordered().filter((x) => x.include && !x.problem)) {
        const { names } = await api('/api/restore', { action: 'export_names', table: t.base })
        for (const name of names) {
          const pages = []; let offset = 0
          for (;;) {
            const p = await api('/api/restore', { action: 'export', name, offset, limit: 1000 })
            pages.push(p)
            if (p.next_offset == null) break
            offset = p.next_offset
          }
          out.files.push({ name, primary_key: pages[0]?.primary_key || null, pages })
        }
      }
      const d = new Date(); const pad = (n) => String(n).padStart(2, '0')
      download(`Ops - current data ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}.json`, JSON.stringify(out))
      st.downloaded = true
      say(`Downloaded current data for ${out.files.length} file(s).`)
    } catch (e) { say('Download failed: ' + e.message) }
    st.busy = null; render()
  }

  async function restore() {
    const list = ordered().filter((t) => t.include && t.preview && !t.problem)
    if (!list.length) return
    for (const t of list) if (t.mode === 'replace' && t.confirm !== t.base) { say(`${t.base}: type the table name to confirm Replace.`); return }
    st.busy = 'restore'; render()
    const run = 'r' + Date.now().toString(36)
    const summary = {}
    for (const t of list) {
      const res = { added: 0, updated: 0, removed: 0, error: null }
      try {
        for (const rows of chunks(t.data.rows)) {
          const r = await api('/api/restore', { action: 'apply', table: t.base, columns: t.data.columns, rows, mode: t.mode, run })
          res.added += r.added; res.updated += r.updated
          t.result = { ...res, busy: true }; render()
        }
        if (t.mode === 'replace') {
          const pi = t.data.columns.indexOf(t.info.primary_key[0])
          const r = await api('/api/restore', { action: 'prune', table: t.base, keep: t.data.rows.map((x) => String(x[pi])), confirm: t.confirm, run })
          res.removed = r.removed
        }
      } catch (e) { res.error = e.message }
      t.result = res
      summary[t.base] = { mode: t.mode, ...res }
      say(`${t.base}: ${res.error ? 'stopped: ' + res.error + '. ' : ''}${res.added} added, ${res.updated} updated${t.mode === 'replace' ? `, ${res.removed} removed` : ''}.`)
      render()
      if (res.error) break
    }
    await api('/api/restore', { action: 'done', run, files: st.files.map((f) => f.file), tables: summary }).catch(() => {})
    for (const t of list) t.preview = null
    st.busy = null; render()
  }

  // ---------- view ----------
  const fmt = (n) => (n == null ? '–' : Number(n).toLocaleString('en-GB'))
  function render() {
    const nSealed = sealedCount()
    const tables = ordered()
    const ready = tables.filter((t) => t.include && t.preview && !t.problem)
    const blocked = ready.some((t) => t.mode === 'replace' && t.confirm !== t.base)
    root.replaceChildren(
      h('h1', { text: 'Restore backup' }),
      h('div', { class: 'card' },
        h('p', { text: 'Drop the backup files from Drive (for example "Ops - om_items.json"; .json.gz works too). You get a preview per table first. Nothing changes until you press Restore.' }),
        h('div', { style: 'margin-top:10px' }, dropZone('Drop backup files here, or click to choose them', '.json,.gz,application/json,application/gzip', true, addFiles)),
        st.files.length ? h('ul', { style: 'margin-top:10px; padding-left:18px' }, st.files.map((f) => h('li', {}, f.file, f.error ? h('span', { class: 'bad', text: ' · ' + f.error }) : h('span', { class: 'muted', text: ` · ${f.entries.map((e) => e.name).join(', ')}` })))) : null,
        st.files.length ? h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', onclick: () => { st.files = []; st.tables = new Map(); render() }, text: 'Clear files' })) : null),
      nSealed ? h('div', { class: 'card' },
        h('h2', { text: `Sealed parts: ${nSealed} page(s)` }),
        st.key ? h('p', { class: 'ok', text: `Unlocked with lock ${st.lock.key_id}. The key stays in this tab until you close it.` }) : [
          h('p', { class: 'muted', text: 'Drop backup-lock.json and type your backup passphrase. They are used only in this tab.' }),
          dropZone(st.lock ? `${st.lockName} (lock ${st.lock.key_id})` : 'Drop backup-lock.json here, or click to choose it', '.json,application/json', false, async ([f]) => { try { st.lock = await L.readJsonFile(f); st.lockName = f.name; st.unlockErr = null } catch { st.lock = null; st.unlockErr = 'Could not read that file.' } render() }),
          h('div', { class: 'field' }, h('label', { for: 'pass', text: 'Backup passphrase' }), pass),
          st.unlockErr ? h('p', { class: 'bad', text: st.unlockErr }) : null,
          h('div', { class: 'row' }, h('button', { class: 'btn', disabled: !st.lock || st.busyUnlock || null, onclick: unlock, text: st.busyUnlock ? 'Unlocking…' : 'Unlock' })),
        ]) : null,
      tables.length ? h('div', { class: 'card' },
        h('h2', { text: 'Preview' }),
        h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, h('th', { text: '' }), h('th', { text: 'Table' }), h('th', { class: 'n', text: 'In backup' }), h('th', { class: 'n', text: 'Now' }), h('th', { class: 'n', text: 'Would add' }), h('th', { class: 'n', text: 'Would update' }), h('th', { class: 'n', text: 'Only in live data' }), h('th', { text: 'Mode' }))),
          h('tbody', {}, tables.map((t) => h('tr', {},
            h('td', {}, h('input', { type: 'checkbox', checked: t.include && !t.problem, disabled: !!t.problem || null, 'aria-label': 'Include ' + t.base, onchange: (e) => { t.include = e.target.checked; render() } })),
            h('td', {}, h('code', { text: t.base }), t.info?.sealed || t.files.some((f) => /__secrets/.test(f)) ? h('span', { class: 'muted', text: ' · sealed parts' }) : null,
              t.problem ? h('div', { class: 'bad', text: t.problem }) : null,
              t.result ? h('div', { class: t.result.error ? 'bad' : 'ok', text: t.result.error ? 'Stopped: ' + t.result.error : `${t.result.busy ? 'Restoring… ' : 'Done: '}${t.result.added} added, ${t.result.updated} updated${t.mode === 'replace' && !t.result.busy ? `, ${t.result.removed} removed` : ''}` }) : null),
            h('td', { class: 'n', text: fmt(t.data?.rows.length) }),
            h('td', { class: 'n', text: fmt(t.info?.total) }),
            h('td', { class: 'n', text: fmt(t.preview?.add) }),
            h('td', { class: 'n', text: fmt(t.preview?.update) }),
            h('td', { class: 'n', text: fmt(t.preview?.only) }),
            h('td', {},
              h('select', { 'aria-label': 'Mode for ' + t.base, disabled: !!t.problem || null, onchange: (e) => { t.mode = e.target.value; render() } },
                h('option', { value: 'merge', text: 'Merge', selected: t.mode === 'merge' || null }),
                h('option', { value: 'replace', text: 'Replace table', selected: t.mode === 'replace' || null })),
              t.mode === 'replace' ? h('div', { style: 'margin-top:6px' },
                h('div', { class: 'muted', style: 'font-size:12px', text: `Removes the ${fmt(t.preview?.only)} rows only in live data. Type ${t.base} to confirm:` }),
                h('input', { type: 'text', value: t.confirm, 'aria-label': 'Confirm ' + t.base, oninput: (e) => { t.confirm = e.target.value.trim(); const btn = document.getElementById('go'); if (btn) btn.disabled = ordered().some((x) => x.include && x.preview && x.mode === 'replace' && x.confirm !== x.base) || !!st.busy } })) : null)))))),
        h('p', { class: 'muted', style: 'margin-top:8px', text: 'Merge (default): adds missing rows, updates rows that differ, keeps rows that are only in the live data. Replace table: the same, then removes rows that are not in the backup.' }),
        tables.some((t) => ['inn_access_keys', 'inn_sessions'].includes(t.base) && t.include && !t.problem) ? h('p', { class: 'warnbox', text: 'Sign-in keys and sessions are in this restore. Merge is safest: Replace can sign people out, you included, if their key or session is newer than the backup.' }) : null,
        h('div', { class: 'row' },
          h('button', { class: 'btn ghost', disabled: !!st.busy || !tables.some((t) => t.include && !t.problem) || null, onclick: previewAll, text: st.busy === 'preview' ? 'Checking…' : (tables.some((t) => t.preview) ? 'Check again' : 'Preview') }),
          h('button', { class: 'btn ghost', disabled: !!st.busy || !tables.some((t) => t.include && !t.problem) || null, onclick: downloadCurrent, text: st.busy === 'download' ? 'Downloading…' : (st.downloaded ? 'Current data downloaded' : 'Download current data first') }),
          ready.length ? h('button', { id: 'go', class: 'btn danger', disabled: !!st.busy || blocked || null, onclick: restore, text: st.busy === 'restore' ? 'Restoring…' : `Restore ${ready.length} table${ready.length > 1 ? 's' : ''}` }) : null),
        ready.length && !st.downloaded ? h('p', { class: 'muted', text: 'Tip: download the current data first, so you can undo this restore.' }) : null) : null,
      st.log.length ? h('div', { class: 'card' }, h('h2', { text: 'Log' }), h('div', { class: 'log', text: st.log.join('\n') })) : null,
    )
  }
  render()
})()
