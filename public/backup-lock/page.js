/* /backup-lock: makes the one backup lock all three apps use, and tests it.
   The passphrase and the private key never leave this tab. */
;(async () => {
  'use strict'
  const { h, api, requireAdmin, download, dropZone } = window.BK
  const L = window.BackupLock
  const root = document.getElementById('app')
  if (!(await requireAdmin(root, 'Backup lock'))) return

  const st = { made: null, busy: false, err: null, live: null, test: { lock: null, name: '', result: null, busy: false } }
  api('/api/restore', { action: 'lock' }).then((v) => { st.live = v; render() }).catch(() => {})

  async function make(pass, again) {
    st.err = null
    if (pass.length < 12) { st.err = 'Use at least 12 characters.'; return render() }
    if (pass !== again) { st.err = 'The two passphrases are not the same.'; return render() }
    st.busy = true; render()
    try {
      st.made = await L.makeLock(pass)
      p1.value = ''; p2.value = ''
      download('backup-lock.json', JSON.stringify(st.made.lock, null, 2))
    } catch (e) { st.err = 'Could not make the lock: ' + e.message }
    st.busy = false; render()
  }
  async function test(pass) {
    const t = st.test
    if (!t.lock) { t.result = { ok: false, text: 'Drop backup-lock.json first.' }; return render() }
    t.busy = true; t.result = null; render()
    try {
      const key = await L.unlock(t.lock, pass)
      const good = await L.checkLock(t.lock, key)
      t.result = good ? { ok: true, text: `OK. The passphrase opens this lock (key ${t.lock.key_id}).` } : { ok: false, text: 'The file is damaged: its key does not match.' }
    } catch (e) {
      t.result = { ok: false, text: e.message === 'wrong_passphrase' ? 'Wrong passphrase.' : e.message === 'not_a_lock_file' ? 'That is not a backup-lock.json file.' : 'Could not test: ' + e.message }
    }
    t.busy = false; render()
  }

  function liveLine() {
    const v = st.live
    if (!v) return null
    if (!v.public_key_set) return h('p', { class: 'muted', text: 'This site: BACKUP_PUBLIC_KEY is not set yet, so secret tables are left out of backups.' })
    if (!v.valid) return h('p', { class: 'bad', text: 'This site: BACKUP_PUBLIC_KEY is set but is not a valid key. Paste it again from this page.' })
    return h('p', {}, 'This site uses lock ', h('code', { text: v.key_id }), '.', st.made && st.made.keyId !== v.key_id ? ' That is not the lock you just made: update BACKUP_PUBLIC_KEY and redeploy.' : '')
  }

  // Inputs are made once so a re-render never clears what she typed.
  const p1 = h('input', { type: 'password', id: 'p1', autocomplete: 'new-password' })
  const p2 = h('input', { type: 'password', id: 'p2', autocomplete: 'new-password' })
  const tp = h('input', { type: 'password', id: 'tp', autocomplete: 'off' })
  function render() {
    const made = st.made
    root.replaceChildren(
      h('h1', { text: 'Backup lock' }),
      h('div', { class: 'card' },
        h('p', { text: 'The backup lock seals the secret parts of every backup (sign-in keys, sessions, case-link tokens). One lock serves all three dashboards. Make it once. The public half goes into each Vercel project. The locked private half is a file you keep, opened with your passphrase.' }),
        liveLine()),
      made ? h('div', { class: 'card' },
        h('h2', { text: 'Lock made: ' + made.keyId }),
        h('p', { class: 'ok', text: 'backup-lock.json has been downloaded. Keep it in Google Drive and in your password manager, with the passphrase in the password manager.' }),
        h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', onclick: () => download('backup-lock.json', JSON.stringify(made.lock, null, 2)), text: 'Download backup-lock.json again' })),
        h('h2', { style: 'margin-top:14px', text: 'Public key (not secret)' }),
        h('span', { class: 'key', text: made.publicKey }),
        h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: async (e) => { try { await navigator.clipboard.writeText(made.publicKey); e.target.textContent = 'Copied' } catch { e.target.textContent = 'Copy failed: select the text' } }, text: 'Copy public key' })),
        h('ol', { style: 'margin-top:12px' },
          h('li', { text: 'In Vercel, open each project (Command Center, SZ2, Slight Edge).' }),
          h('li', {}, 'Settings → Environment Variables → add ', h('code', { text: 'BACKUP_PUBLIC_KEY' }), ' with the copied key, for Production.'),
          h('li', { text: 'Redeploy each project so the key takes effect.' }),
          h('li', { text: 'Run the Unlock test below once, so you know the file and passphrase work together.' })),
        h('p', { class: 'muted', text: 'If you lose the file or forget the passphrase, sealed parts of old backups cannot be opened. Make a new lock and the next backups use it.' }))
        : h('div', { class: 'card' },
          h('h2', { text: 'Make the lock' }),
          h('p', { class: 'muted', text: 'Pick a backup passphrase of at least 12 characters. It is never sent anywhere. Save it in your password manager now.' }),
          h('div', { class: 'field' }, h('label', { for: 'p1', text: 'Backup passphrase' }), p1),
          h('div', { class: 'field' }, h('label', { for: 'p2', text: 'Type it again' }), p2),
          st.err ? h('p', { class: 'bad', text: st.err }) : null,
          h('div', { class: 'row' }, h('button', { class: 'btn', disabled: st.busy || null, onclick: () => make(p1.value, p2.value), text: st.busy ? 'Making the lock…' : 'Make the lock' }))),
      h('div', { class: 'card' },
        h('h2', { text: 'Unlock test' }),
        h('p', { class: 'muted', text: 'Drop backup-lock.json and type the passphrase. Nothing is sent anywhere.' }),
        dropZone(st.test.lock ? `${st.test.name} (lock ${st.test.lock.key_id})` : 'Drop backup-lock.json here, or click to choose it', '.json,application/json', false, async ([f]) => {
          try { st.test.lock = await L.readJsonFile(f); st.test.name = f.name; st.test.result = null } catch { st.test.lock = null; st.test.result = { ok: false, text: 'Could not read that file.' } }
          render()
        }),
        h('div', { class: 'field' }, h('label', { for: 'tp', text: 'Passphrase' }), tp),
        h('div', { class: 'row' }, h('button', { class: 'btn', disabled: st.test.busy || null, onclick: () => test(tp.value), text: st.test.busy ? 'Testing…' : 'Test' })),
        st.test.result ? h('p', { class: st.test.result.ok ? 'ok' : 'bad', text: st.test.result.text }) : null),
    )
  }
  render()
})()
