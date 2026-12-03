'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../lib/supabase'

const s = {
  page: { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--nv-page)', padding: '1rem' },
  card: { width: '100%', maxWidth: '420px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '2.5rem', boxShadow: 'var(--nv-shadow-panel)' },
  logo: { display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '2rem' },
  logoImg: { width: '72px', height: '72px', objectFit: 'contain', marginBottom: '10px' },
  logoText: { fontSize: '12px', fontWeight: '600', letterSpacing: '3px', color: 'var(--nv-text-tertiary)', textTransform: 'uppercase' },
  label: { display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--nv-text-primary)', marginBottom: '5px' },
  input: { width: '100%', padding: '10px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none' },
  btn: { width: '100%', padding: '11px', background: '#e8590c', color: 'white', border: 'none', borderRadius: '6px', fontSize: '14px', fontWeight: '600', cursor: 'pointer', marginTop: '8px' },
  err: { background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '10px 12px', borderRadius: '6px', fontSize: '14px', marginBottom: '1rem' },
  link: { color: 'var(--nv-orange-text)', fontWeight: '600', textDecoration: 'none' },
  divider: { borderTop: '1px solid var(--nv-border-dim)', margin: '1.5rem 0' },
  footer: { textAlign: 'center', fontSize: '14px', color: 'var(--nv-text-secondary)' },
}

export default function Login() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  const [resetting, setResetting] = useState(false)

  async function handleReset() {
    if (!email) { setError('Enter your email above first.'); return }
    setResetting(true)
    setError('')
    const res = await fetch('/api/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    })
    const json = await res.json()
    if (json.error) {
      setError(json.error)
      setResetting(false)
      return
    }
    setResetSent(true)
    setResetting(false)
  }

  async function handleLogin(e) {
    e.preventDefault()
    setLoading(true)
    setError('')
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) { setError(error.message); setLoading(false); return }
    // select('*'): works before and after migration 036 adds is_bot
    const { data: prof } = await supabase.from('profiles').select('*').eq('id', data.user.id).single()
    if (prof?.is_bot) {
      await supabase.auth.signOut()
      setError('This is a bot account. It can only be used through the Bot API.')
      setLoading(false)
      return
    }
    const role = prof?.role
    if (role === 'admin') router.push('/admin')
    else if (role === 'principal' || role === 'pm' || role === 'apm' || role === 'super') router.push('/dashboard')
    else if (role === 'owner') router.push('/owner')
    else router.push('/submit')
  }

  return (
    <div style={s.page}>
      <div style={s.card}>
        <div style={s.logo}>
          <img src="/logo.png" alt="NV Construction" style={s.logoImg} />
          <span style={s.logoText}>Subcontractor Portal</span>
        </div>
        {error && <div style={s.err}>{error}</div>}
        <form onSubmit={handleLogin}>
          <div style={{ marginBottom: '1rem' }}>
            <label style={s.label}>Email</label>
            <input style={s.input} type="email" value={email} onChange={e => setEmail(e.target.value)} required placeholder="you@company.com" />
          </div>
          <div style={{ marginBottom: '1.5rem' }}>
            <label style={s.label}>Password</label>
            <input style={s.input} type="password" value={password} onChange={e => setPassword(e.target.value)} required placeholder="••••••••" />
          </div>
          <button style={{ ...s.btn, opacity: loading ? 0.6 : 1 }} type="submit" disabled={loading}>
            {loading ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
        <div style={s.divider} />
        <div style={s.footer}>
          {resetSent ? (
            <span style={{ color: 'var(--nv-green)' }}>Password reset email sent — check your inbox.</span>
          ) : (
            <span>Forgot password? <button onClick={handleReset} disabled={resetting} style={{ background: 'none', border: 'none', color: 'var(--nv-orange-text)', fontWeight: '600', cursor: 'pointer', fontSize: '14px', padding: 0 }}>{resetting ? 'Sending...' : 'Reset it'}</button></span>
          )}
        </div>
        <div style={{ ...s.divider, marginTop: '1rem' }} />
        <div style={s.footer}>
          New subcontractor? <a href="/apply" style={s.link}>Create account</a>
        </div>
      </div>
    </div>
  )
}
