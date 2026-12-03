'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import { addressPartsError, ADDRESS_LIMITS } from '../../lib/sub-address'

const TRADES = [
  'Concrete', 'Masonry', 'Structural Steel', 'Carpentry / Framing',
  'Roofing', 'Drywall', 'Painting', 'Flooring', 'Doors & Windows',
  'Mechanical / HVAC', 'Electrical', 'Plumbing', 'Fire Protection',
  'Site Work / Grading', 'Landscaping', 'Insulation', 'Waterproofing',
  'Signage', 'Cleaning', 'Other',
]

const s = {
  page: { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--nv-page)', padding: '1rem' },
  card: { width: '100%', maxWidth: '480px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '2.5rem', boxShadow: 'var(--nv-shadow-panel)' },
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
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' },
}

export default function Register() {
  const router = useRouter()
  const [form, setForm] = useState({ full_name: '', company_name: '', phone: '', street: '', city: '', state: '', zip: '', email: '', password: '', trade: '', coi_expiration: '' })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const update = (f, v) => setForm(x => ({ ...x, [f]: v }))

  async function handleRegister(e) {
    e.preventDefault()
    setLoading(true)
    setError('')
    // Before signUp, so a bad address never leaves a login with no company.
    const addrErr = addressPartsError(form)
    if (addrErr) { setError(addrErr); setLoading(false); return }
    const { data, error } = await supabase.auth.signUp({
      email: form.email, password: form.password,
      options: { data: { full_name: form.full_name, role: 'subcontractor' } }
    })
    if (error) { setError(error.message); setLoading(false); return }
    if (data.user) {
      const regRes = await fetch('/api/register-company', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: data.user.id,
          company_name: form.company_name,
          contact_name: form.full_name,
          full_name: form.full_name,
          email: form.email.toLowerCase().trim(),
          phone: form.phone || null,
          address_parts: { street: form.street, city: form.city, state: form.state, zip: form.zip },
          trade: form.trade || null,
          coi_expiration: form.coi_expiration || null,
        }),
      })
      const regData = await regRes.json()
      if (!regData.ok) { setError(regData.error || 'Account created but profile setup failed'); setLoading(false); return }
    }
    router.push('/submit')
  }

  return (
    <div style={s.page}>
      <div style={s.card}>
        <div style={s.logo}>
          <img src="/logo.png" alt="NV Construction" style={s.logoImg} />
          <span style={s.logoText}>Create your account</span>
        </div>
        {error && <div style={s.err}>{error}</div>}
        <form onSubmit={handleRegister}>
          <div style={{ ...s.grid2, marginBottom: '1rem' }} className="rx-grid-2">
            <div><label style={s.label}>Your name</label><input style={s.input} value={form.full_name} onChange={e => update('full_name', e.target.value)} required placeholder="John Smith" /></div>
            <div><label style={s.label}>Company</label><input style={s.input} value={form.company_name} onChange={e => update('company_name', e.target.value)} required placeholder="ABC Concrete" /></div>
          </div>
          <div style={{ marginBottom: '1rem' }}><label style={s.label}>Phone</label><input style={s.input} value={form.phone} onChange={e => update('phone', e.target.value)} placeholder="(555) 555-5555" /></div>
          <div style={{ marginBottom: '1rem' }}><label style={s.label}>Street address *</label><input style={s.input} value={form.street} onChange={e => update('street', e.target.value)} required maxLength={ADDRESS_LIMITS.street} placeholder="123 Main St" autoComplete="street-address" /></div>
          <div style={{ ...s.grid2, marginBottom: '1rem' }} className="rx-grid-2">
            <div><label style={s.label}>City *</label><input style={s.input} value={form.city} onChange={e => update('city', e.target.value)} required maxLength={ADDRESS_LIMITS.city} placeholder="Dallas" autoComplete="address-level2" /></div>
            <div style={{ display: 'grid', gridTemplateColumns: '70px 1fr', gap: '12px' }}>
              <div><label style={s.label}>State *</label><input style={s.input} value={form.state} onChange={e => update('state', e.target.value.toUpperCase())} required maxLength={2} autoCapitalize="characters" placeholder="TX" autoComplete="address-level1" /></div>
              <div><label style={s.label}>ZIP *</label><input style={s.input} value={form.zip} onChange={e => update('zip', e.target.value)} required maxLength={10} inputMode="numeric" placeholder="75001" autoComplete="postal-code" /></div>
            </div>
          </div>
          <div style={{ marginBottom: '1rem' }}>
            <label style={s.label}>Primary trade</label>
            <select style={s.input} value={form.trade} onChange={e => update('trade', e.target.value)}>
              <option value="">Select your trade...</option>
              {TRADES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div style={{ marginBottom: '1rem' }}><label style={s.label}>COI expiration date</label><input style={s.input} type="date" value={form.coi_expiration} onChange={e => update('coi_expiration', e.target.value)} /></div>
          <div style={{ marginBottom: '1rem' }}><label style={s.label}>Email</label><input style={s.input} type="email" value={form.email} onChange={e => update('email', e.target.value)} required placeholder="you@company.com" /></div>
          <div style={{ marginBottom: '1.5rem' }}><label style={s.label}>Password</label><input style={s.input} type="password" value={form.password} onChange={e => update('password', e.target.value)} required minLength={6} placeholder="Min. 6 characters" /></div>
          <button style={{ ...s.btn, opacity: loading ? 0.6 : 1 }} type="submit" disabled={loading}>
            {loading ? 'Creating account...' : 'Create account'}
          </button>
        </form>
        <div style={s.divider} />
        <div style={s.footer}>Already have an account? <a href="/login" style={s.link}>Sign in</a></div>
      </div>
    </div>
  )
}
