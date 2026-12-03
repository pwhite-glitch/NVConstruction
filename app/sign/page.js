'use client'

import { useState, useEffect, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { fetchJson, jsonInit } from '../../lib/fetch-json'

function SignPageInner() {
  const searchParams = useSearchParams()
  const token = searchParams.get('token')

  const [request, setRequest] = useState(null)
  const [docHtml, setDocHtml] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [sigText, setSigText] = useState('')
  const [sigTitle, setSigTitle] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)
  const [signedAt, setSignedAt] = useState(null)

  useEffect(() => {
    if (!token) {
      setError('No signing token provided.')
      setLoading(false)
      return
    }
    async function fetchRequest() {
      try {
        // Status + Content-Type first; the (streamed) JSON body is read once.
        const r = await fetchJson(fetch, `/api/signing-requests/${encodeURIComponent(token)}?html=1`)
        if (!r.ok) {
          setError(r.status === 0 ? 'Failed to load signing request. Please try again.' : 'This signing link is invalid or has expired.')
          setLoading(false)
          return
        }
        const json = r.data || {}
        if (!json.data) {
          setError('Signing request not found.')
          setLoading(false)
          return
        }
        setRequest(json.data)
        setDocHtml(json.data.document_html || '')
      } catch (e) {
        setError('Failed to load signing request. Please try again.')
      } finally {
        setLoading(false)
      }
    }
    fetchRequest()
  }, [token])

  // Subcontracts (HTML documents) are signed by a person for the company: title required.
  // Metal-building order forms (PDF) keep the name-only signature.
  const titleRequired = !!request && request.document_kind !== 'pdf'
  const canSubmit = !!sigText.trim() && (!titleRequired || !!sigTitle.trim()) && agreed

  async function handleSign(e) {
    e.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    try {
      let signer_ip = ''
      try {
        const ipRes = await fetch('https://api.ipify.org?format=json')
        const ipJson = await ipRes.json()
        signer_ip = ipJson.ip || ''
      } catch {}

      const r = await fetchJson(fetch, `/api/signing-requests/${encodeURIComponent(token)}`, jsonInit('POST', titleRequired
        ? { signature_text: sigText.trim(), signer_title: sigTitle.trim(), signer_ip }
        : { signature_text: sigText.trim(), signer_ip }))
      if (!r.ok) {
        setError(r.error || 'Failed to submit signature. Please try again.')
        return
      }
      setSignedAt(new Date().toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' }))
      setDone(true)
    } catch (e) {
      setError('Failed to submit signature. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const s = {
    page: {
      minHeight: '100vh',
      background: 'var(--nv-page)',
      color: 'var(--nv-text-primary)',
      fontFamily: 'var(--nv-font)',
      padding: '0 0 60px 0',
    },
    header: {
      background: 'var(--nv-surface)',
      borderBottom: '1px solid var(--nv-border)',
      padding: '18px 24px',
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
    },
    headerTitle: {
      margin: 0,
      fontSize: '15px',
      fontWeight: '700',
      color: 'var(--nv-text-primary)',
      letterSpacing: '0.5px',
    },
    headerSub: {
      margin: 0,
      fontSize: '13px',
      color: 'var(--nv-text-secondary)',
    },
    container: {
      maxWidth: '780px',
      margin: '0 auto',
      padding: '32px 20px 0',
    },
    card: {
      background: 'var(--nv-surface)',
      border: '1px solid var(--nv-border)',
      borderRadius: 'var(--nv-radius-panel)',
      boxShadow: 'var(--nv-shadow-panel)',
      padding: '28px 32px',
      marginBottom: '20px',
    },
    label: {
      display: 'block',
      fontSize: '13px',
      fontWeight: '600',
      color: 'var(--nv-text-primary)',
      marginBottom: '8px',
    },
    input: {
      width: '100%',
      boxSizing: 'border-box',
      background: 'var(--nv-surface)',
      border: '1px solid var(--nv-border-strong)',
      borderRadius: '8px',
      padding: '12px 14px',
      fontSize: '15px',
      color: 'var(--nv-text-primary)',
      outline: 'none',
    },
    btn: {
      padding: '13px 32px',
      background: '#e8590c',
      color: '#fff',
      border: 'none',
      borderRadius: '8px',
      fontSize: '15px',
      fontWeight: '700',
      cursor: 'pointer',
    },
    btnDisabled: {
      padding: '13px 32px',
      background: 'var(--nv-surface-inset)',
      color: 'var(--nv-text-tertiary)',
      border: 'none',
      borderRadius: '8px',
      fontSize: '15px',
      fontWeight: '700',
      cursor: 'not-allowed',
    },
  }

  if (loading) {
    return (
      <div style={s.page}>
        <div style={s.header}>
          <div>
            <p style={s.headerTitle}>NV Construction — E-Signature Request</p>
          </div>
        </div>
        <div style={{ ...s.container, textAlign: 'center', paddingTop: '80px' }}>
          <p style={{ color: 'var(--nv-text-secondary)', fontSize: '15px' }}>Loading document...</p>
        </div>
      </div>
    )
  }

  if (error && !request) {
    return (
      <div style={s.page}>
        <div style={s.header}>
          <div>
            <p style={s.headerTitle}>NV Construction — E-Signature Request</p>
          </div>
        </div>
        <div style={{ ...s.container, textAlign: 'center', paddingTop: '80px' }}>
          <div style={{ fontSize: '40px', marginBottom: '16px' }}>&#8856;</div>
          <p style={{ color: 'var(--nv-red)', fontSize: '18px', fontWeight: '700', marginBottom: '8px' }}>Invalid Link</p>
          <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px' }}>{error}</p>
        </div>
      </div>
    )
  }

  if (done) {
    return (
      <div style={s.page}>
        <div style={s.header}>
          <div>
            <p style={s.headerTitle}>NV Construction — E-Signature Request</p>
          </div>
        </div>
        <div style={{ ...s.container, textAlign: 'center', paddingTop: '80px' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '80px', height: '80px', background: 'var(--nv-green-bg)', border: '2px solid var(--nv-green-border)', color: 'var(--nv-green)', borderRadius: '50%', fontSize: '36px', marginBottom: '24px' }}>
            &#10003;
          </div>
          <h1 style={{ fontSize: '28px', fontWeight: '800', color: 'var(--nv-green)', margin: '0 0 12px' }}>Document Signed</h1>
          <p style={{ fontSize: '15px', color: 'var(--nv-text-secondary)', marginBottom: '20px' }}>
            Signed by <strong style={{ color: 'var(--nv-text-primary)' }}>{sigText}</strong>
          </p>
          <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', marginBottom: '24px' }}>
            {signedAt}
          </p>
          <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', boxShadow: 'var(--nv-shadow-panel)', padding: '20px 24px', maxWidth: '420px', margin: '0 auto' }}>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: '1.6' }}>
              {request?.document_kind === 'pdf'
                ? 'Thank you. NV Construction has your signed order form and will email you about the deposit.'
                : 'You will receive a confirmation email shortly. Please keep it for your records.'}
            </p>
          </div>
        </div>
      </div>
    )
  }

  if (request && request.status !== 'signed' && request.status !== 'pending') {
    return (
      <div style={s.page}>
        <div style={s.header}>
          <div>
            <p style={s.headerTitle}>NV Construction — E-Signature Request</p>
          </div>
        </div>
        <div style={{ ...s.container, textAlign: 'center', paddingTop: '80px' }}>
          <h1 style={{ fontSize: '24px', fontWeight: '800', color: 'var(--nv-text-primary)', margin: '0 0 12px' }}>Link No Longer Valid</h1>
          <p style={{ fontSize: '15px', color: 'var(--nv-text-secondary)' }}>This signing request was cancelled or replaced. Use the most recent email from NV Construction, or contact your project manager.</p>
        </div>
      </div>
    )
  }

  if (request?.status === 'signed') {
    return (
      <div style={s.page}>
        <div style={s.header}>
          <div>
            <p style={s.headerTitle}>NV Construction — E-Signature Request</p>
          </div>
        </div>
        <div style={{ ...s.container, textAlign: 'center', paddingTop: '80px' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '80px', height: '80px', background: 'var(--nv-green-bg)', border: '2px solid var(--nv-green-border)', color: 'var(--nv-green)', borderRadius: '50%', fontSize: '36px', marginBottom: '24px' }}>
            &#10003;
          </div>
          <h1 style={{ fontSize: '24px', fontWeight: '800', color: 'var(--nv-green)', margin: '0 0 12px' }}>Already Signed</h1>
          <p style={{ fontSize: '15px', color: 'var(--nv-text-secondary)', marginBottom: '8px' }}>
            This document has already been signed.
          </p>
          {request.signed_at && (
            <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>
              Signed on {new Date(request.signed_at).toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' })}
            </p>
          )}
        </div>
      </div>
    )
  }

  return (
    <div style={s.page}>
      <div style={s.header}>
        <div>
          <p style={s.headerTitle}>NV Construction — E-Signature Request</p>
        </div>
      </div>

      <div style={s.container}>
        <div style={s.card}>
          <p style={{ margin: '0 0 4px', fontSize: '14px', color: 'var(--nv-text-secondary)' }}>You have been sent a document to sign:</p>
          <p style={{ margin: 0, fontSize: '20px', fontWeight: '800', color: 'var(--nv-text-primary)' }}>
            {request?.document_title || 'Subcontract Agreement'}
          </p>
        </div>

        {request?.document_kind === 'pdf' && request.document_url && (
          <div style={{ marginBottom: '20px' }}>
            <p style={{ fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)', marginBottom: '10px' }}>
              Order Form{request.document_file_name ? ` — ${request.document_file_name}` : ''}
            </p>
            <iframe
              src={request.document_url}
              style={{ width: '100%', height: '640px', border: '1px solid var(--nv-border)', borderRadius: '8px', background: 'var(--nv-surface)', display: 'block' }}
              title="Order Form"
            />
            <p style={{ margin: '10px 0 0', fontSize: '14px' }}>
              <a href={request.document_url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--nv-orange-text)' }}>Open the full order form</a>
              <span style={{ color: 'var(--nv-text-secondary)' }}> — review every page before signing.</span>
            </p>
          </div>
        )}

        {request?.document_kind !== 'pdf' && docHtml && (
          <div style={{ marginBottom: '20px' }}>
            <p style={{ fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)', marginBottom: '10px' }}>
              Contract Document
            </p>
            <iframe
              srcDoc={docHtml}
              style={{ width: '100%', height: '600px', border: '1px solid var(--nv-border)', borderRadius: '8px', background: 'var(--nv-surface)', display: 'block' }}
              title="Contract Document"
              sandbox="allow-same-origin"
            />
          </div>
        )}

        {request?.document_kind !== 'pdf' && request?.exhibits_url && (
          <div style={{ marginBottom: '20px' }}>
            <p style={{ fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)', marginBottom: '10px' }}>
              Exhibits (part of this contract)
            </p>
            <iframe
              src={request.exhibits_url}
              style={{ width: '100%', height: '600px', border: '1px solid var(--nv-border)', borderRadius: '8px', background: 'var(--nv-surface)', display: 'block' }}
              title="Contract Exhibits"
            />
            <p style={{ margin: '10px 0 0', fontSize: '14px' }}>
              <a href={request.exhibits_url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--nv-orange-text)' }}>Open the exhibits PDF</a>
              <span style={{ color: 'var(--nv-text-secondary)' }}> — Exhibit A (your proposal) and Exhibit B (billing schedule). Review every page before signing.</span>
            </p>
          </div>
        )}

        <div style={s.card}>
          <p style={{ margin: '0 0 20px', fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: '1.6' }}>
            By typing your full legal name below and clicking Sign, you agree to electronically sign this document.
          </p>

          <form onSubmit={handleSign}>
            {titleRequired && request?.company_name && (
              <p style={{ margin: '0 0 16px', fontSize: '14px', color: 'var(--nv-text-primary)' }}>
                Signing on behalf of <strong>{request.company_name}</strong>
              </p>
            )}
            <div style={{ marginBottom: '20px' }}>
              <label style={s.label}>Full legal name *{request?.signer_name ? ` (type: ${request.signer_name})` : ''}</label>
              <input
                type="text"
                style={s.input}
                placeholder={request?.signer_name || 'Type your full legal name'}
                value={sigText}
                onChange={e => setSigText(e.target.value)}
                required
                autoComplete="name"
              />
            </div>

            {titleRequired && (
              <div style={{ marginBottom: '20px' }}>
                <label style={s.label}>Title *</label>
                <input
                  type="text"
                  style={s.input}
                  placeholder="e.g. Owner, President, Managing Member"
                  value={sigTitle}
                  onChange={e => setSigTitle(e.target.value)}
                  required
                  autoComplete="organization-title"
                />
              </div>
            )}

            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', marginBottom: '24px' }}>
              <input
                type="checkbox"
                id="agree-check"
                checked={agreed}
                onChange={e => setAgreed(e.target.checked)}
                style={{ marginTop: '3px', width: '16px', height: '16px', accentColor: '#e8590c', flexShrink: 0 }}
              />
              <label htmlFor="agree-check" style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: '1.6', cursor: 'pointer' }}>
                I have read and understand this document and agree to sign it electronically.
              </label>
            </div>

            {error && (
              <p style={{ color: 'var(--nv-red)', background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '6px', padding: '10px 12px', fontSize: '14px', marginBottom: '16px' }}>{error}</p>
            )}

            <button
              type="submit"
              style={canSubmit ? s.btn : s.btnDisabled}
              disabled={!canSubmit || submitting}
            >
              {submitting ? 'Signing...' : 'Sign Document'}
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}

export default function SignPage() {
  return (
    <Suspense fallback={
      <div style={{ minHeight: '100vh', background: 'var(--nv-page)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <p style={{ color: 'var(--nv-text-secondary)', fontFamily: 'var(--nv-font)' }}>Loading...</p>
      </div>
    }>
      <SignPageInner />
    </Suspense>
  )
}
