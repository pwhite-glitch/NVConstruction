'use client'
import { useState, useEffect } from 'react'
import { authFetch } from '../../lib/client-fetch'
import { BOT_API_DOCS_MD } from '../../lib/bot-api-docs'

// Hidden page /bot-access. Shown only to partners (lib/partners.js);
// /api/admin/bot-keys checks the same list on the server. Each partner sees their
// own bot first and can generate its key; the first Generate also creates the bot user.
// A bot can have several named keys (prompt 159). Any partner can disable or revoke any one key.

const st = {
  card: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '1rem 1.25rem', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' },
  ownCard: { border: '2px solid var(--nv-orange)', boxShadow: 'var(--nv-shadow-sm)', padding: '1.25rem 1.5rem' },
  label: { fontSize: '12px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--nv-text-secondary)', margin: '0 0 8px' },
  name: { fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)', margin: 0 },
  sub: { fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '2px 0 0' },
  mono: { fontFamily: 'monospace', fontSize: '14px', color: 'var(--nv-text-primary)' },
  btn: { padding: '7px 14px', background: '#e8590c', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' },
  btnBig: { padding: '11px 22px', fontSize: '15px', fontWeight: '700' },
  btnGray: { padding: '7px 14px', background: 'var(--nv-surface)', color: 'var(--nv-text-primary)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '13px', fontWeight: '500', cursor: 'pointer' },
  btnRed: { padding: '7px 14px', background: 'var(--nv-red-bg)', color: 'var(--nv-red)', border: '1px solid var(--nv-red-border)', borderRadius: '6px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' },
  pill: (on) => ({ padding: '2px 9px', borderRadius: '4px', fontSize: '12px', fontWeight: '600', textTransform: 'uppercase', background: on ? 'var(--nv-green-bg)' : 'var(--nv-surface-inset)', color: on ? 'var(--nv-green)' : 'var(--nv-text-secondary)', border: `1px solid ${on ? 'var(--nv-green-border)' : 'var(--nv-border)'}` }),
  overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '16px' },
  modal: { background: 'var(--nv-surface)', borderRadius: '10px', padding: '1.5rem', width: '100%', maxWidth: '560px', boxShadow: '0 10px 40px rgba(0,0,0,0.2)' },
  warn: { background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', color: 'var(--nv-yellow)', borderRadius: '6px', padding: '10px 12px', fontSize: '14px', margin: '12px 0' },
  keyBox: { fontFamily: 'monospace', fontSize: '14px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '6px', padding: '10px 12px', wordBreak: 'break-all', userSelect: 'all' },
  err: { background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '10px 12px', borderRadius: '6px', fontSize: '14px', marginBottom: '1rem' },
  keyList: { flex: '1 1 100%', minWidth: 0 },
  keyRow: { display: 'flex', alignItems: 'center', gap: '8px 16px', flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--nv-border)' },
  keyLabel: { fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)', margin: '0 0 4px', overflowWrap: 'anywhere' },
  addForm: { flex: '1 1 100%', minWidth: 0, borderTop: '1px solid var(--nv-border)', paddingTop: '12px' },
  input: { display: 'block', width: '100%', maxWidth: '420px', boxSizing: 'border-box', marginTop: '4px', padding: '8px 10px', fontSize: '14px', background: 'var(--nv-surface)', color: 'var(--nv-text-primary)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px' },
  howTo: { background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '12px 16px', margin: '0 0 1.5rem', fontSize: '14px', color: 'var(--nv-text-primary)' },
  docsPre: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'monospace', fontSize: '13px', lineHeight: 1.5, color: 'var(--nv-text-primary)', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border)', borderRadius: '6px', padding: '12px 14px', margin: '8px 0 0', maxHeight: '600px', overflow: 'auto' },
  code: { fontFamily: 'monospace', fontSize: '13px', background: 'var(--nv-surface-inset)', borderRadius: '4px', padding: '1px 5px', wordBreak: 'break-all' },
}

const fmtWhen = (ts) => ts ? new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never'
const busyKey = (bot) => bot.id || 'mine'
const keysOf = (bot) => Array.isArray(bot.keys) ? bot.keys : (bot.key ? [bot.key] : [])
const keyName = (bot, key) => key.label || `${bot.full_name} key`

export default function BotAccessPanel() {
  const [bots, setBots] = useState([])
  const [jwtReady, setJwtReady] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(null)
  const [newKey, setNewKey] = useState(null) // { botName, key }: held in state only, cleared on close
  const [copied, setCopied] = useState(false)
  const [addOpen, setAddOpen] = useState(false) // "Add another key" form on the own bot card
  const [addLabel, setAddLabel] = useState('')

  async function load() {
    setLoading(true)
    const res = await authFetch('/api/admin/bot-keys')
    const json = await res.json().catch(() => ({}))
    if (!res.ok) setError(json.error || 'Failed to load bots')
    else { setBots(json.bots || []); setJwtReady(json.jwt_secret_configured !== false); setError('') }
    setLoading(false)
  }

  useEffect(() => { load() }, [])

  async function post(body) {
    const res = await authFetch('/api/admin/bot-keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || 'Request failed')
    return json
  }

  // Own bot only: the server picks the bot from the signed-in partner, so no bot id is sent.
  async function generate(bot) {
    const botKeys = keysOf(bot)
    const verb = botKeys.length ? 'Rotate' : 'Generate'
    if (botKeys.length) {
      const names = botKeys.map(k => `${keyName(bot, k)} (${k.key_prefix}…)`).join(', ')
      if (!window.confirm(`Rotate all keys for ${bot.full_name}?\n\nAll ${botKeys.length} key(s) for this bot stop working immediately: ${names}. A single new key will be created. To keep your existing keys, cancel and use Add another key.`)) return
    }
    setBusy(busyKey(bot)); setError('')
    try {
      const json = await post({ action: 'generate' })
      setCopied(false)
      setNewKey({ botName: bot.full_name, key: json.key })
      await load()
    } catch (e) { setError(`${verb} failed: ${e.message}`) }
    setBusy(null)
  }

  function closeAdd() { setAddOpen(false); setAddLabel('') }

  // One more key for the own bot. Existing keys keep working. The server picks the bot.
  async function addKey(bot) {
    if (busy) return
    setBusy(busyKey(bot)); setError('')
    let json
    try {
      json = await post({ action: 'add_key', label: addLabel })
    } catch (e) {
      setError(`Add key failed: ${e.message}`)
      setBusy(null)
      return
    }
    setCopied(false)
    setNewKey({ botName: json.label ? `${bot.full_name}: ${json.label}` : bot.full_name, key: json.key })
    closeAdd()
    // The key exists at this point, so a failed refresh must not read as a failed add
    try { await load() } catch { setLoading(false); setError('The key was created, but the list could not be refreshed. Reload the page.') }
    setBusy(null)
  }

  async function setEnabled(bot, key) {
    setBusy(busyKey(bot)); setError('')
    try { await post({ action: 'set_enabled', key_id: key.id, enabled: !key.enabled }); await load() } catch (e) { setError(e.message) }
    setBusy(null)
  }

  async function revoke(bot, key) {
    if (!window.confirm(`Revoke "${keyName(bot, key)}" (${key.key_prefix}…) for ${bot.full_name}?\n\nOnly this key stops working immediately. The bot's other keys keep working.`)) return
    setBusy(busyKey(bot)); setError('')
    try { await post({ action: 'revoke', key_id: key.id }); await load() } catch (e) { setError(e.message) }
    setBusy(null)
  }

  async function copyKey() {
    try { await navigator.clipboard.writeText(newKey.key); setCopied(true) } catch { setCopied(false) }
  }

  function closeKey() { setNewKey(null); setCopied(false) }

  // One card for both the own bot and the others. Generate / Rotate / Add only on the own bot.
  function renderBotCard(bot) {
    const isBusy = busy === busyKey(bot)
    const locked = busy !== null // any request in flight
    const botKeys = keysOf(bot)
    const bigGenerate = bot.mine && !botKeys.length
    const canAdd = bot.mine && bot.provisioned
    return (
      <div key={bot.id || 'mine'} style={bot.mine ? { ...st.card, ...st.ownCard } : st.card}>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <p style={st.name}>{bot.full_name}</p>
          <p style={st.sub}>{bot.email}</p>
        </div>
        {bot.mine && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {canAdd && !addOpen && <button style={st.btnGray} disabled={locked} onClick={() => setAddOpen(true)}>Add another key</button>}
            <button style={{ ...st.btn, ...(bigGenerate ? st.btnBig : null), opacity: locked ? 0.6 : 1 }} disabled={locked} onClick={() => generate(bot)}>
              {isBusy && bigGenerate ? 'Generating...' : botKeys.length ? 'Rotate all keys' : 'Generate my key'}
            </button>
          </div>
        )}
        {canAdd && addOpen && (
          <form style={st.addForm} onSubmit={(e) => { e.preventDefault(); addKey(bot) }}>
            <label style={st.name}>
              Key name
              <input type="text" style={st.input} value={addLabel} maxLength={80} placeholder="Paperclip Peyton key" disabled={locked} onChange={(e) => setAddLabel(e.target.value)} />
            </label>
            <p style={{ ...st.sub, marginTop: '6px' }}>
              {`This key has the same permissions as your current key. Your existing keys keep working. Leave the name blank to use "${bot.full_name} key".`}
            </p>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
              <button type="submit" style={{ ...st.btn, opacity: locked ? 0.6 : 1 }} disabled={locked}>Create key</button>
              <button type="button" style={st.btnGray} disabled={locked} onClick={closeAdd}>Cancel</button>
            </div>
          </form>
        )}
        <div style={st.keyList}>
          {botKeys.length === 0 && <span style={st.pill(false)}>No key</span>}
          {botKeys.map(key => (
            <div key={key.id} style={st.keyRow}>
              <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                <p style={st.keyLabel}>{keyName(bot, key)}</p>
                <span style={st.pill(key.enabled)}>{key.enabled ? 'Enabled' : 'Disabled'}</span>
                <span style={{ ...st.mono, marginLeft: '10px' }}>{key.key_prefix}…</span>
                <p style={{ ...st.sub, marginTop: '4px' }}>Created: {fmtWhen(key.created_at)} · Last used: {fmtWhen(key.last_used_at)}</p>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button style={st.btnGray} disabled={locked} onClick={() => setEnabled(bot, key)}>{key.enabled ? 'Disable' : 'Enable'}</button>
                <button style={st.btnRed} disabled={locked} onClick={() => revoke(bot, key)}>Revoke</button>
              </div>
            </div>
          ))}
          {bot.mine && botKeys.length > 0 && <p style={st.sub}>Rotate all keys revokes every key for this bot and creates one new key.</p>}
        </div>
      </div>
    )
  }

  const own = bots.filter(b => b.mine)
  const others = bots.filter(b => !b.mine)

  return (
    <div>
      <div style={{ marginBottom: '1.5rem' }}>
        <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Bot Access</h2>
        <p style={{ margin: '4px 0 0', fontSize: '14px', color: 'var(--nv-text-secondary)' }}>
          API keys for the portal bots. Each bot's changes show in history under its own name. Partners only.
        </p>
        <p style={{ margin: '4px 0 0', fontSize: '14px', color: 'var(--nv-text-secondary)' }}>
          How bots use the portal: <a href="#bot-api-docs" style={{ color: 'var(--nv-orange)' }}>API docs</a>
        </p>
      </div>
      {error && <div style={st.err}>{error}</div>}
      {!loading && !jwtReady && (
        <div style={st.warn}>
          The Bot API isn't switched on yet: the server is missing SUPABASE_JWT_SECRET. You can generate your key now, but requests with it return 503 until that is added in Vercel.
        </div>
      )}
      {loading ? <p style={{ color: 'var(--nv-text-tertiary)', fontSize: '14px' }}>Loading...</p> : (
        <>
          {own.length > 0 && (
            <>
              <p style={st.label}>Your bot</p>
              {own.map(renderBotCard)}
              <div style={st.howTo}>
                <p style={{ ...st.name, marginBottom: '6px' }}>How to connect your bot</p>
                <ol style={{ margin: 0, paddingLeft: '20px', lineHeight: 1.6 }}>
                  <li>Click Generate my key.</li>
                  <li>Copy the key. It is shown once.</li>
                  <li>
                    Paste it into your bot's settings as <span style={st.code}>NVB_KEY</span>, then test: GET /api/bot/v1
                    <div style={{ ...st.sub, marginTop: '4px' }}>
                      <span style={st.code}>curl -H "Authorization: Bearer $NVB_KEY" https://portal.nv.construction/api/bot/v1</span> should list the endpoints.
                    </div>
                  </li>
                </ol>
              </div>
            </>
          )}
          {others.length > 0 && (
            <>
              <p style={st.label}>Other bots</p>
              {others.map(renderBotCard)}
            </>
          )}
        </>
      )}

      <details id="bot-api-docs" style={{ ...st.howTo, marginTop: '1.5rem' }}>
        <summary style={{ ...st.name, cursor: 'pointer' }}>API docs</summary>
        <p style={{ ...st.sub, marginTop: '8px' }}>
          Bots read the same docs at GET https://portal.nv.construction/api/bot/v1/docs with their key.
        </p>
        <pre style={st.docsPre}>{BOT_API_DOCS_MD}</pre>
      </details>

      {newKey && (
        <div style={st.overlay}>
          <div style={st.modal}>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Your key</h3>
            <p style={{ ...st.sub, overflowWrap: 'anywhere' }}>{newKey.botName}</p>
            <div style={st.warn}>
              <strong>This key is shown once. Copy it now.</strong> It can't be recovered. Anyone with it can act as this bot, so store it in a secret manager and never paste it into chat or code.
            </div>
            <div style={st.keyBox}>{newKey.key}</div>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '14px' }}>
              <button style={st.btnGray} onClick={copyKey}>{copied ? 'Copied ✓' : 'Copy'}</button>
              <button style={st.btn} onClick={closeKey}>I've saved it</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
