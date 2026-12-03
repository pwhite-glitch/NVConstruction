'use client'
// Prompt 114c: ask the PM which budget line a split contract's overage (approved billings past
// the revised value) goes to. Saves through PUT /api/subcontracts { id,
// overage_line_budget_item_id } (PM only, validated server-side), then calls onSaved() so the
// caller reloads its contracts. Renders nothing unless canEdit.
//   lines: [{ budget_item_id, label }] — the contract's own allocation lines.
//   value: the line already picked (or null).
//   sovOnly: the split comes only from SOV lines (no saved budget split) — can't be picked yet.
import { useEffect, useState } from 'react'
import { authFetch } from '../../lib/client-fetch'
import { fetchJson, jsonInit } from '../../lib/fetch-json'

const fmt = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })

export default function OverageLinePicker({ contractId, over, lines = [], value = null, canEdit = false, sovOnly = false, onSaved }) {
  const [pick, setPick] = useState(value || '')
  const [saving, setSaving] = useState(false)
  useEffect(() => { setPick(value || '') }, [value])
  if (!canEdit) return null
  if (sovOnly) {
    return <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', fontWeight: 400 }}>Set this contract&apos;s budget split first.</span>
  }

  async function save() {
    setSaving(true)
    const r = await fetchJson(authFetch, '/api/subcontracts', jsonInit('PUT', { id: contractId, overage_line_budget_item_id: pick || null }))
    setSaving(false)
    if (!r.ok) { alert('Could not save the budget line: ' + r.error); return }
    if (onSaved) await onSaved()
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '13px', fontWeight: 500, color: 'var(--nv-text-primary)' }}>
      <label htmlFor={`overage-line-${contractId}`}>Overage ${fmt(over)} goes to:</label>
      <select
        id={`overage-line-${contractId}`}
        value={pick}
        onChange={e => setPick(e.target.value)}
        disabled={saving}
        style={{ fontSize: '13px', padding: '3px 6px', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', background: 'var(--nv-surface)', maxWidth: '100%' }}
      >
        <option value="">Pick a budget line…</option>
        {lines.map(l => <option key={l.budget_item_id} value={l.budget_item_id}>{l.label}</option>)}
      </select>
      <button
        type="button"
        onClick={save}
        disabled={saving || (pick || '') === (value || '')}
        style={{ fontSize: '13px', padding: '3px 10px', borderRadius: '6px', border: '1px solid var(--nv-blue)', background: 'var(--nv-blue)', color: '#fff', cursor: saving ? 'wait' : 'pointer', opacity: saving || (pick || '') === (value || '') ? 0.5 : 1 }}
      >{saving ? 'Saving…' : 'Save'}</button>
    </span>
  )
}
