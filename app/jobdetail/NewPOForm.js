'use client'
import React from 'react'
import PaymentTypeSelector from './PaymentTypeSelector'
import POPayerSelector from './POPayerSelector'

// jobPayer: the job's po_payer ('nv' | 'owner') once migration 082 is applied; until then the
// legacy payment type choice is shown.
export default function NewPOForm({ s, poForm, setPOForm, poFile, setPOFile, budgetItems, savingPO, savePO, jobPayer = null }) {
  const fmt = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  return (
    <div style={{ borderTop: '1px solid var(--nv-border)', paddingTop: '1.25rem' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
        <div>
          <label style={s.label}>Vendor / Supplier *</label>
          <input style={s.input} value={poForm.vendor_name} onChange={e => setPOForm(f => ({ ...f, vendor_name: e.target.value }))} placeholder="Vendor name" />
        </div>
        <div>
          <label style={s.label}>Description</label>
          <input style={s.input} value={poForm.description} onChange={e => setPOForm(f => ({ ...f, description: e.target.value }))} placeholder="What is this PO for?" />
        </div>
      </div>

      <div style={{ marginBottom: '12px' }}>
        {jobPayer ? <>
          <label style={s.label}>Who pays this vendor</label>
          <POPayerSelector name="po_pt_new" jobPayer={jobPayer} value={poForm.payer_override} onChange={v => setPOForm(f => ({ ...f, payer_override: v }))} />
        </> : <>
          <label style={s.label}>Payment type</label>
          <PaymentTypeSelector name="po_pt_new" value={poForm.payment_type} onChange={v => setPOForm(f => ({ ...f, payment_type: v }))} />
        </>}
      </div>

      <div style={{ marginBottom: '12px' }}>
        <label style={s.label}>Budget line item</label>
        <select style={s.input} value={poForm.budget_item_id} onChange={e => setPOForm(f => ({ ...f, budget_item_id: e.target.value }))}>
          <option value="">&mdash; Unassigned &mdash;</option>
          {budgetItems.map(b => (
            <option key={b.id} value={b.id}>{b.cost_code ? b.cost_code + ' · ' : ''}{b.description}</option>
          ))}
        </select>
      </div>

      <div style={{ marginBottom: '12px' }}>
        <label style={s.label}>Line items</label>
        <div>
          <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', overflow: 'hidden' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 90px 70px 110px 36px', gap: '0 4px', padding: '7px 10px', borderBottom: '1px solid var(--nv-border)', fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase' }}>
              <span>Description</span>
              <span style={{ textAlign: 'right' }}>Qty</span>
              <span>Unit</span>
              <span style={{ textAlign: 'right' }}>Unit Price</span>
              <span />
            </div>
            {poForm.items.map((item, idx) => (
              <div key={item.uid} style={{ display: 'grid', gridTemplateColumns: '2fr 90px 70px 110px 36px', gap: '0 4px', borderBottom: idx < poForm.items.length - 1 ? '1px solid var(--nv-border-dim)' : 'none', alignItems: 'center' }}>
                <input style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', borderRight: '1px solid var(--nv-border-dim)' }} placeholder="Item description" value={item.description}
                  onChange={e => setPOForm(f => ({ ...f, items: f.items.map((x, i) => i === idx ? { ...x, description: e.target.value } : x) }))} />
                <input type="number" min="0" max={100000} step="0.01" style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', textAlign: 'right', borderRight: '1px solid var(--nv-border-dim)' }} value={item.qty}
                  onChange={e => setPOForm(f => ({ ...f, items: f.items.map((x, i) => i === idx ? { ...x, qty: e.target.value } : x) }))} />
                <input style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', borderRight: '1px solid var(--nv-border-dim)' }} placeholder="ea" value={item.unit}
                  onChange={e => setPOForm(f => ({ ...f, items: f.items.map((x, i) => i === idx ? { ...x, unit: e.target.value } : x) }))} />
                <input type="number" min="0" step="0.01" style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', textAlign: 'right', borderRight: '1px solid var(--nv-border-dim)' }} placeholder="0.00" value={item.unit_price}
                  onChange={e => setPOForm(f => ({ ...f, items: f.items.map((x, i) => i === idx ? { ...x, unit_price: e.target.value } : x) }))} />
                <button className="nv-del" onClick={() => setPOForm(f => ({ ...f, items: f.items.filter((_, i) => i !== idx) }))} style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '16px', padding: 0, textAlign: 'center' }}>&times;</button>
              </div>
            ))}
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 90px 70px 110px 36px', gap: '0 4px', padding: '8px 10px', background: 'var(--nv-surface-alt)', borderTop: '2px solid var(--nv-border)' }}>
              <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-secondary)', gridColumn: '1/4', textAlign: 'right' }}>Total:</span>
              <span style={{ textAlign: 'right', fontWeight: '800', color: 'var(--nv-orange-text)', fontFamily: 'monospace', fontSize: '14px' }}>{fmt(poForm.items.reduce((a, i) => a + (parseFloat(i.qty) || 1) * (parseFloat(i.unit_price) || 0), 0))}</span>
              <span />
            </div>
          </div>
          <button type="button" style={{ marginTop: '8px', fontSize: '14px', color: 'var(--nv-orange-text)', background: 'none', border: '1px dashed #fdba74', borderRadius: '6px', padding: '5px 14px', cursor: 'pointer' }}
            onClick={() => setPOForm(f => ({ ...f, items: [...f.items, { uid: Date.now(), description: '', qty: '1', unit: '', unit_price: '' }] }))}>
            + Add item
          </button>
        </div>
      </div>

      <div style={{ marginBottom: '1.25rem' }}>
        <label style={s.label}>Notes</label>
        <textarea style={{ ...s.input, minHeight: '60px', resize: 'vertical' }} value={poForm.notes} onChange={e => setPOForm(f => ({ ...f, notes: e.target.value }))} placeholder="Delivery instructions, payment terms..." />
      </div>

      <div style={{ marginBottom: '1.25rem' }}>
        <label style={s.label}>Attachment {!poFile && <span style={{ color: 'var(--nv-text-tertiary)', fontWeight: 'normal' }}>(required to issue)</span>}</label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', padding: '7px 14px', background: 'var(--nv-surface)', border: poFile ? '1px solid #fdba74' : '1px dashed var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: poFile ? 'var(--nv-text-primary)' : 'var(--nv-text-secondary)' }}>
          {poFile ? poFile.name : '+ Attach file (PDF, image, etc.)'}
          <input type="file" style={{ display: 'none' }} accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg" onChange={e => setPOFile(e.target.files[0] || null)} />
        </label>
        {poFile && <button className="nv-del" onClick={() => setPOFile(null)} style={{ marginLeft: '8px', background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '14px' }}>Remove</button>}
      </div>

      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        <button style={{ ...s.btnSmallGreen, padding: '8px 20px', opacity: (savingPO || !poForm.vendor_name || !poFile) ? 0.6 : 1 }} disabled={savingPO || !poForm.vendor_name || !poFile} title={!poFile ? 'Attach a document before issuing' : ''} onClick={() => savePO(true)}>
          {savingPO ? 'Saving...' : 'Issue PO'}
        </button>
        <button style={{ ...s.btnSmall, padding: '8px 20px', opacity: (savingPO || !poForm.vendor_name) ? 0.6 : 1 }} disabled={savingPO || !poForm.vendor_name} onClick={() => savePO(false)}>
          Save as Draft
        </button>
      </div>
    </div>
  )
}
