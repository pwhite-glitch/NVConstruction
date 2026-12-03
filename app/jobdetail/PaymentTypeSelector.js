'use client'
import React from 'react'

export default function PaymentTypeSelector({ value, onChange, name }) {
  const opts = [
    { val: 'check', label: 'Check to vendor' },
    { val: 'reimbursement', label: 'Reimbursement' },
  ]
  return (
    <div style={{ display: 'flex', gap: '8px' }}>
      {opts.map(o => (
        <label key={o.val} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 14px', borderRadius: '6px', border: value === o.val ? '1px solid #e8590c' : '1px solid var(--nv-border-strong)', background: value === o.val ? '#fff7ed' : 'var(--nv-surface)', cursor: 'pointer', fontSize: '14px', color: value === o.val ? 'var(--nv-text-primary)' : 'var(--nv-text-tertiary)', userSelect: 'none' }}>
          <input type="radio" name={name} value={o.val} checked={value === o.val} onChange={() => onChange(o.val)} style={{ accentColor: '#e8590c' }} />
          {o.label}
        </label>
      ))}
    </div>
  )
}
