'use client'
import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { safeFileName } from '../../lib/storage-path'
import { addressPartsError, ADDRESS_LIMITS } from '../../lib/sub-address'

const TRADES = [
  'Concrete', 'Masonry', 'Structural Steel', 'Carpentry / Framing',
  'Roofing', 'Drywall', 'Painting', 'Flooring', 'Doors & Windows',
  'Mechanical / HVAC', 'Electrical', 'Plumbing', 'Fire Protection',
  'Site Work / Grading', 'Landscaping', 'Insulation', 'Waterproofing',
  'Signage', 'Cleaning', 'Other',
]

const s = {
  page: { minHeight: '100vh', background: 'var(--nv-page)', padding: '2rem 1rem' },
  container: { maxWidth: '600px', margin: '0 auto' },
  logo: { display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '2rem' },
  logoImg: { width: '64px', height: '64px', objectFit: 'contain', marginBottom: '10px' },
  logoText: { fontSize: '12px', fontWeight: '600', letterSpacing: '3px', color: 'var(--nv-text-tertiary)', textTransform: 'uppercase' },
  card: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '2rem', boxShadow: 'var(--nv-shadow-panel)' },
  stepTitle: { fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)', margin: '0 0 4px' },
  stepSub: { fontSize: '14px', color: 'var(--nv-text-secondary)', margin: '0 0 1.5rem', lineHeight: 1.5 },
  sectionLabel: { fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)', margin: '1.5rem 0 0.75rem', paddingBottom: '6px', borderBottom: '1px solid var(--nv-border)' },
  label: { display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--nv-text-primary)', marginBottom: '5px' },
  input: { width: '100%', padding: '9px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none' },
  textarea: { width: '100%', padding: '9px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none', resize: 'vertical', minHeight: '80px' },
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' },
  btn: { width: '100%', padding: '11px', background: '#e8590c', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '14px', fontWeight: '600', cursor: 'pointer', marginTop: '1.5rem' },
  btnGray: { width: '100%', padding: '11px', background: 'var(--nv-surface)', color: 'var(--nv-text-primary)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', fontWeight: '500', cursor: 'pointer', marginTop: '8px' },
  err: { background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '10px 12px', borderRadius: '6px', fontSize: '14px', marginBottom: '1rem' },
  required: { color: 'var(--nv-orange-text)', marginLeft: '2px' },
  uploadBox: { border: '1px dashed var(--nv-border-strong)', borderRadius: '6px', padding: '18px', textAlign: 'center', cursor: 'pointer', background: 'var(--nv-surface-alt)' },
  successPage: { textAlign: 'center', background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '10px', padding: '3rem 2rem' },
}

function StepIndicator({ step }) {
  const steps = ['Company', 'Account', 'Documents']
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '1.75rem', gap: 0 }}>
      {steps.map((label, i) => {
        const num = i + 1
        const active = num === step
        const done = num < step
        return (
          <div key={label} style={{ display: 'flex', alignItems: 'center' }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
              <div style={{
                width: '28px', height: '28px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '13px', fontWeight: '800',
                background: done ? 'var(--nv-green-bg)' : active ? '#e8590c' : 'var(--nv-surface-inset)',
                color: done ? 'var(--nv-green)' : active ? '#fff' : 'var(--nv-text-secondary)',
                border: `2px solid ${done ? 'var(--nv-green-border)' : active ? '#e8590c' : 'var(--nv-border-strong)'}`,
              }}>{done ? '✓' : num}</div>
              <span style={{ fontSize: '12px', fontWeight: '600', color: active ? 'var(--nv-text-primary)' : done ? 'var(--nv-green)' : 'var(--nv-text-secondary)' }}>{label}</span>
            </div>
            {i < steps.length - 1 && (
              <div style={{ width: '60px', height: '2px', background: done ? 'var(--nv-green-border)' : 'var(--nv-border)', margin: '0 4px', marginBottom: '18px' }} />
            )}
          </div>
        )
      })}
    </div>
  )
}

export default function Apply() {
  const [step, setStep] = useState(1)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  // Shown on the success screen: what happened with the W-9 / COI files.
  const [docsNote, setDocsNote] = useState('')

  const [company, setCompany] = useState({ company_name: '', trade: '', phone: '', street: '', city: '', state: '', zip: '', scope_description: '' })
  const [account, setAccount] = useState({ full_name: '', email: '', password: '', confirm: '' })
  const [docs, setDocs] = useState({ coi_expiration: '', license_number: '' })
  const [w9File, setW9File] = useState(null)
  const [coiFile, setCoiFile] = useState(null)

  const setC = (k, v) => setCompany(f => ({ ...f, [k]: v }))
  const setA = (k, v) => setAccount(f => ({ ...f, [k]: v }))
  const setD = (k, v) => setDocs(f => ({ ...f, [k]: v }))

  function goNext() {
    setError('')
    if (step === 1) {
      if (!company.company_name.trim()) return setError('Company name is required.')
      if (!company.trade) return setError('Please select your primary trade.')
      // Checked here: the login is created before /api/register-company runs.
      const addrErr = addressPartsError(company)
      if (addrErr) return setError(addrErr)
    }
    if (step === 2) {
      if (!account.full_name.trim()) return setError('Your name is required.')
      if (!account.email.trim() || !account.email.includes('@')) return setError('A valid email is required.')
      if (account.password.length < 6) return setError('Password must be at least 6 characters.')
      if (account.password !== account.confirm) return setError('Passwords do not match.')
    }
    setStep(s => s + 1)
  }

  // Upload one file to <directory id>/ through a signed URL from /api/sub-docs. Returns the path.
  async function uploadDoc(token, directoryId, file, kind) {
    const path = `${directoryId}/${Date.now()}_${kind}_${safeFileName(file.name)}`
    const res = await fetch('/api/sub-docs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'upload-url', path }),
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok || !j.signedUrl) throw new Error(`${kind === 'w9' ? 'W-9' : 'COI'}: ${j.error || 'could not get upload URL'}`)
    const up = await fetch(j.signedUrl, { method: 'PUT', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } })
    if (!up.ok) throw new Error(`${kind === 'w9' ? 'W-9' : 'COI'}: upload failed (${up.status})`)
    return path
  }

  async function handleSubmit(withDocs = true) {
    setLoading(true)
    setError('')
    try {
      const email = account.email.toLowerCase().trim()

      const { data: authData, error: authError } = await supabase.auth.signUp({
        email,
        password: account.password,
        options: { data: { full_name: account.full_name.trim(), role: 'subcontractor' } },
      })
      if (authError) throw authError
      const token = authData.session?.access_token || null

      // Server-side: create companies entry, sub_directory row (pending), and link profile
      const regRes = await fetch('/api/register-company', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          user_id: authData.user?.id,
          company_name: company.company_name.trim(),
          contact_name: account.full_name.trim(),
          full_name: account.full_name.trim(),
          email,
          phone: company.phone || null,
          address_parts: { street: company.street, city: company.city, state: company.state, zip: company.zip },
          trade: company.trade || null,
          scope_description: company.scope_description || null,
          coi_expiration: docs.coi_expiration || null,
          license_number: docs.license_number || null,
        }),
      })
      const regData = await regRes.json().catch(() => ({}))
      if (!regRes.ok || !regData.ok) throw new Error(regData.error || 'Registration failed')

      // Documents go up only after the account and directory row exist.
      const files = withDocs ? [['w9', w9File], ['coi', coiFile]].filter(([, f]) => f) : []
      if (files.length && (!token || !regData.directory_id)) {
        setDocsNote('Your account was created. Please confirm your email, log in, and upload your W-9 / COI from My Documents in the portal.')
      } else if (files.length) {
        const saved = {}
        const failed = []
        for (const [kind, file] of files) {
          try { saved[`${kind}_url`] = await uploadDoc(token, regData.directory_id, file, kind) }
          catch (e) { failed.push(e.message) }
        }
        if (Object.keys(saved).length) {
          const docRes = await fetch('/api/sub-docs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ directory_id: regData.directory_id, ...saved }),
          })
          if (!docRes.ok) {
            const j = await docRes.json().catch(() => ({}))
            failed.push('Saving document links: ' + (j.error || docRes.status))
          }
        }
        if (failed.length) {
          setDocsNote(`Your application was submitted, but some documents did not upload: ${failed.join('; ')}. Please log in and upload them from My Documents.`)
        }
      }

      setDone(true)
    } catch (err) {
      setError(err.message)
    }
    setLoading(false)
  }

  if (done) {
    return (
      <div style={s.page}>
        <div style={s.container}>
          <div style={s.logo}><img src="/logo.png" alt="NV Construction" style={s.logoImg} /></div>
          <div style={s.successPage}>
            <div style={{ fontSize: '40px', marginBottom: '12px' }}>✓</div>
            <div style={{ fontSize: '22px', fontWeight: '800', color: 'var(--nv-green)', marginBottom: '8px' }}>Application submitted!</div>
            <div style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: 1.6, marginBottom: '1.5rem' }}>
              Thank you, {account.full_name.split(' ')[0]}. We'll review your application and notify you once you're approved.<br />
              You can log in at any time to check your status or upload documents.
            </div>
            {docsNote && <div style={{ ...s.err, textAlign: 'left' }}>{docsNote}</div>}
            <a href="/login" style={{ display: 'inline-block', padding: '12px 28px', background: '#e8590c', color: '#fff', textDecoration: 'none', borderRadius: '8px', fontWeight: '700', fontSize: '14px' }}>Go to Login</a>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={s.page}>
      <div style={s.container}>
        <div style={s.logo}>
          <img src="/logo.png" alt="NV Construction" style={s.logoImg} />
          <span style={s.logoText}>Subcontractor registration</span>
        </div>

        <StepIndicator step={step} />

        <div style={s.card}>
          {error && <div style={s.err}>{error}</div>}

          {/* ── Step 1: Company ─────────────────────────────── */}
          {step === 1 && (
            <>
              <h2 style={s.stepTitle}>Company information</h2>
              <p style={s.stepSub}>Tell us about your company. You'll create your login account on the next step.</p>

              <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                <div>
                  <label style={s.label}>Company name<span style={s.required}>*</span></label>
                  <input style={s.input} value={company.company_name} onChange={e => setC('company_name', e.target.value)} placeholder="ABC Concrete Co." />
                </div>
                <div>
                  <label style={s.label}>Phone</label>
                  <input style={s.input} value={company.phone} onChange={e => setC('phone', e.target.value)} placeholder="(555) 555-5555" />
                </div>
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={s.label}>Primary trade<span style={s.required}>*</span></label>
                <select style={s.input} value={company.trade} onChange={e => setC('trade', e.target.value)}>
                  <option value="">Select your trade...</option>
                  {TRADES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={s.label}>Street address<span style={s.required}>*</span></label>
                <input style={s.input} value={company.street} onChange={e => setC('street', e.target.value)} placeholder="123 Main St" maxLength={ADDRESS_LIMITS.street} autoComplete="street-address" />
              </div>
              <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                <div>
                  <label style={s.label}>City<span style={s.required}>*</span></label>
                  <input style={s.input} value={company.city} onChange={e => setC('city', e.target.value)} placeholder="Dallas" maxLength={ADDRESS_LIMITS.city} autoComplete="address-level2" />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '70px 1fr', gap: '12px' }}>
                  <div>
                    <label style={s.label}>State<span style={s.required}>*</span></label>
                    <input style={s.input} value={company.state} onChange={e => setC('state', e.target.value.toUpperCase())} placeholder="TX" maxLength={2} autoCapitalize="characters" autoComplete="address-level1" />
                  </div>
                  <div>
                    <label style={s.label}>ZIP<span style={s.required}>*</span></label>
                    <input style={s.input} value={company.zip} onChange={e => setC('zip', e.target.value)} placeholder="75001" maxLength={10} inputMode="numeric" autoComplete="postal-code" />
                  </div>
                </div>
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={s.label}>Scope / services description</label>
                <textarea style={s.textarea} value={company.scope_description} onChange={e => setC('scope_description', e.target.value)} placeholder="Describe your services, specialties, and typical project types..." />
              </div>
              <button style={s.btn} onClick={goNext}>Next — Create account →</button>
            </>
          )}

          {/* ── Step 2: Account ──────────────────────────────── */}
          {step === 2 && (
            <>
              <h2 style={s.stepTitle}>Create your account</h2>
              <p style={s.stepSub}>You'll use this to log in, view plans, submit bids, and manage billing. <strong style={{ color: 'var(--nv-text-primary)' }}>Required — we need at least one person with a login for every company.</strong></p>

              <div style={{ marginBottom: '12px' }}>
                <label style={s.label}>Your full name<span style={s.required}>*</span></label>
                <input style={s.input} value={account.full_name} onChange={e => setA('full_name', e.target.value)} placeholder="John Smith" />
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={s.label}>Email<span style={s.required}>*</span></label>
                <input type="email" style={s.input} value={account.email} onChange={e => setA('email', e.target.value)} placeholder="john@company.com" />
              </div>
              <div style={{ ...s.grid2, marginBottom: '1.5rem' }} className="rx-grid-2">
                <div>
                  <label style={s.label}>Password<span style={s.required}>*</span></label>
                  <input type="password" style={s.input} value={account.password} onChange={e => setA('password', e.target.value)} placeholder="Min. 6 characters" />
                </div>
                <div>
                  <label style={s.label}>Confirm password<span style={s.required}>*</span></label>
                  <input type="password" style={s.input} value={account.confirm} onChange={e => setA('confirm', e.target.value)} placeholder="Repeat password" />
                </div>
              </div>
              <button style={s.btn} onClick={goNext}>Next — Upload documents →</button>
              <button style={s.btnGray} onClick={() => setStep(1)}>← Back</button>
            </>
          )}

          {/* ── Step 3: Documents ────────────────────────────── */}
          {step === 3 && (
            <>
              <h2 style={s.stepTitle}>Documents</h2>
              <p style={s.stepSub}>Upload your W-9 and certificate of insurance if you have them ready. You can also add these later after logging in.</p>

              <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                <div>
                  <label style={s.label}>W-9</label>
                  <div style={s.uploadBox} onClick={() => document.getElementById('w9-upload').click()}>
                    <div style={{ fontSize: '14px', color: w9File ? 'var(--nv-green)' : 'var(--nv-text-secondary)' }}>{w9File ? '✓ ' + w9File.name : 'Click to upload W-9'}</div>
                    <input id="w9-upload" type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} onChange={e => setW9File(e.target.files[0] || null)} />
                  </div>
                </div>
                <div>
                  <label style={s.label}>Certificate of insurance</label>
                  <div style={s.uploadBox} onClick={() => document.getElementById('coi-upload').click()}>
                    <div style={{ fontSize: '14px', color: coiFile ? 'var(--nv-green)' : 'var(--nv-text-secondary)' }}>{coiFile ? '✓ ' + coiFile.name : 'Click to upload COI'}</div>
                    <input id="coi-upload" type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} onChange={e => setCoiFile(e.target.files[0] || null)} />
                  </div>
                </div>
              </div>
              <div style={{ ...s.grid2, marginBottom: '1.5rem' }} className="rx-grid-2">
                <div>
                  <label style={s.label}>COI expiration date</label>
                  <input type="date" style={s.input} value={docs.coi_expiration} onChange={e => setD('coi_expiration', e.target.value)} />
                </div>
                <div>
                  <label style={s.label}>License number</label>
                  <input style={s.input} value={docs.license_number} onChange={e => setD('license_number', e.target.value)} placeholder="TX-12345" />
                </div>
              </div>
              <button style={{ ...s.btn, opacity: loading ? 0.6 : 1 }} disabled={loading} onClick={() => handleSubmit(true)}>
                {loading ? 'Submitting...' : 'Submit application'}
              </button>
              <button style={{ ...s.btnGray, opacity: loading ? 0.4 : 1 }} disabled={loading} onClick={() => handleSubmit(false)}>
                Skip documents — submit now
              </button>
              <button style={{ ...s.btnGray, marginTop: '4px', opacity: loading ? 0.4 : 1 }} disabled={loading} onClick={() => setStep(2)}>← Back</button>
            </>
          )}
        </div>

        {step === 1 && (
          <p style={{ textAlign: 'center', fontSize: '14px', color: 'var(--nv-text-primary)', marginTop: '1rem' }}>
            Already have an account? <a href="/login" style={{ color: 'var(--nv-orange-text)', fontWeight: '600', textDecoration: 'none' }}>Sign in</a>
          </p>
        )}
      </div>
    </div>
  )
}
