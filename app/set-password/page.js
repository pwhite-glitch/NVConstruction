'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../lib/supabase'

const s = {
  page: { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--nv-page)', padding: '1rem' },
  card: { width: '100%', maxWidth: '420px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '2.5rem', boxShadow: 'var(--nv-shadow-panel)' },
  logo: { display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '2rem' },
  logoImg: { width: '80px', height: '80px', objectFit: 'contain', marginBottom: '12px' },
  logoText: { fontSize: '12px', fontWeight: '600', letterSpacing: '4px', color: 'var(--nv-text-tertiary)', textTransform: 'uppercase' },
  title: { fontSize: '20px', fontWeight: '800', color: 'var(--nv-text-primary)', marginBottom: '8px', textAlign: 'center' },
  sub: { fontSize: '14px', color: 'var(--nv-text-secondary)', textAlign: 'center', marginBottom: '2rem', lineHeight: 1.5 },
  label: { display: 'block', fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-primary)', marginBottom: '6px' },
  input: { width: '100%', padding: '12px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none' },
  btn: { width: '100%', padding: '13px', background: '#e8590c', color: 'white', border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', marginTop: '8px' },
  err: { background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '12px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' },
}

export default function SetPassword() {
  const router = useRouter()
  const [step, setStep] = useState('loading') // loading | password | profile | done
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [fullName, setFullName] = useState('')
  const [companyName, setCompanyName] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    supabase.auth.onAuthStateChange((event, session) => {
      if ((event === 'SIGNED_IN' || event === 'USER_UPDATED') && session) {
        setStep('password')
      }
    })
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) setStep('password')
    })
    // If the invite link is expired or invalid, auth never resolves — show an error after 6s
    const timeout = setTimeout(() => {
      setStep(s => s === 'loading' ? 'expired' : s)
    }, 6000)
    return () => clearTimeout(timeout)
  }, [])

  async function handleSetPassword(e) {
    e.preventDefault()
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return }
    if (password !== confirm) { setError('Passwords do not match.'); return }
    setLoading(true)
    setError('')
    const { error } = await supabase.auth.updateUser({ password })
    if (error) { setError(error.message); setLoading(false); return }

    // Check if profile is complete
    const { data: { session } } = await supabase.auth.getSession()
    const { data: prof } = await supabase.from('profiles').select('role, full_name, company_name').eq('id', session.user.id).single()
    const role = prof?.role

    // Internal users go straight to dashboard
    if (role === 'principal' || role === 'pm' || role === 'apm' || role === 'super' || role === 'admin') {
      router.push('/dashboard')
      return
    }

    // Subs: if name or company is missing, collect it before proceeding
    if (!prof?.full_name || !prof?.company_name) {
      if (prof?.full_name) setFullName(prof.full_name)
      if (prof?.company_name) setCompanyName(prof.company_name)
      setLoading(false)
      setStep('profile')
      return
    }

    router.push('/submit')
  }

  async function handleProfileSave(e) {
    e.preventDefault()
    if (!fullName.trim()) { setError('Please enter your name.'); return }
    setLoading(true)
    setError('')
    const { data: { session } } = await supabase.auth.getSession()
    const updates = { full_name: fullName.trim() }
    if (companyName.trim()) updates.company_name = companyName.trim()
    await supabase.from('profiles').update(updates).eq('id', session.user.id)
    router.push('/submit')
  }

  if (step === 'loading') {
    return (
      <div style={s.page}>
        <div style={s.card}>
          <div style={s.logo}><img src="/logo.png" alt="NV Construction" style={s.logoImg} /></div>
          <p style={{ textAlign: 'center', color: 'var(--nv-text-secondary)', fontSize: '14px' }}>Loading your account...</p>
        </div>
      </div>
    )
  }

  if (step === 'expired') {
    return (
      <div style={s.page}>
        <div style={s.card}>
          <div style={s.logo}>
            <img src="/logo.png" alt="NV Construction" style={s.logoImg} />
            <span style={s.logoText}>NV Construction</span>
          </div>
          <p style={s.title}>Link expired</p>
          <p style={s.sub}>This invite link has expired or is no longer valid. Please contact your project manager to get a new invite sent to you.</p>
          <a href="/login" style={{ ...s.btn, display: 'block', textAlign: 'center', textDecoration: 'none' }}>Back to login</a>
        </div>
      </div>
    )
  }

  if (step === 'profile') {
    return (
      <div style={s.page}>
        <div style={s.card}>
          <div style={s.logo}>
            <img src="/logo.png" alt="NV Construction" style={s.logoImg} />
            <span style={s.logoText}>NV Construction</span>
          </div>
          <p style={s.title}>Almost done</p>
          <p style={s.sub}>Tell us your name so we know who to contact on your account.</p>
          {error && <div style={s.err}>{error}</div>}
          <form onSubmit={handleProfileSave}>
            <div style={{ marginBottom: '1rem' }}>
              <label style={s.label}>Your full name *</label>
              <input style={s.input} value={fullName} onChange={e => setFullName(e.target.value)} required placeholder="John Smith" />
            </div>
            {!companyName && (
              <div style={{ marginBottom: '1.5rem' }}>
                <label style={s.label}>Company name</label>
                <input style={s.input} value={companyName} onChange={e => setCompanyName(e.target.value)} placeholder="ABC Framing LLC" />
              </div>
            )}
            <button style={{ ...s.btn, opacity: loading ? 0.6 : 1 }} type="submit" disabled={loading}>
              {loading ? 'Saving...' : 'Go to my portal →'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  return (
    <div style={s.page}>
      <div style={s.card}>
        <div style={s.logo}>
          <img src="/logo.png" alt="NV Construction" style={s.logoImg} />
          <span style={s.logoText}>NV Construction</span>
        </div>
        <p style={s.title}>Set your password</p>
        <p style={s.sub}>Choose a password to secure your account.</p>
        {error && <div style={s.err}>{error}</div>}
        <form onSubmit={handleSetPassword}>
          <div style={{ marginBottom: '1rem' }}>
            <label style={s.label}>New password</label>
            <input style={s.input} type="password" value={password} onChange={e => setPassword(e.target.value)} required placeholder="Minimum 8 characters" />
          </div>
          <div style={{ marginBottom: '1.5rem' }}>
            <label style={s.label}>Confirm password</label>
            <input style={s.input} type="password" value={confirm} onChange={e => setConfirm(e.target.value)} required placeholder="Repeat password" />
          </div>
          <button style={{ ...s.btn, opacity: loading ? 0.6 : 1 }} type="submit" disabled={loading}>
            {loading ? 'Saving...' : 'Set password & continue'}
          </button>
        </form>
      </div>
    </div>
  )
}
