'use client'
import { useState, useMemo } from 'react'
import { calcTotal } from '../../../lib/calc-total'

const STAGE_MAP = {
  lead:        { label: 'Lead',        color: 'var(--nv-text-primary)', bg: 'var(--nv-surface-inset)', border: 'var(--nv-border)' },
  estimating:  { label: 'Estimating',  color: 'var(--nv-blue)', bg: 'var(--nv-blue-bg)', border: 'var(--nv-blue-border)' },
  bid_out:     { label: 'Bid Out',     color: 'var(--nv-orange-text)', bg: '#fff7ed', border: '#fdba74' },
  sent:        { label: 'Bid Out',     color: 'var(--nv-orange-text)', bg: '#fff7ed', border: '#fdba74' },
  negotiating: { label: 'Negotiating', color: 'var(--nv-yellow)', bg: 'var(--nv-tint-amber)', border: 'var(--nv-yellow-border)' },
  draft:       { label: 'Estimating',  color: 'var(--nv-blue)', bg: 'var(--nv-blue-bg)', border: 'var(--nv-blue-border)' },
}

const FILTER_OPTS = [
  { key: 'all',         label: 'All stages' },
  { key: 'lead',        label: 'Lead' },
  { key: 'estimating',  label: 'Estimating' },
  { key: 'bid_out',     label: 'Bid Out' },
  { key: 'negotiating', label: 'Negotiating' },
]

const SORT_OPTS = [
  { key: 'newest',     label: 'Newest first' },
  { key: 'oldest',     label: 'Oldest first' },
  { key: 'value_desc', label: 'Highest value' },
  { key: 'value_asc',  label: 'Lowest value' },
  { key: 'name',       label: 'Project name' },
]

// Estimate total comes from the shared helper (actual tax_rate, overrides).

function fmtDate(s) {
  if (!s) return ''
  return new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

const s = {
  toolbar: { display: 'flex', gap: '10px', marginBottom: '10px', flexWrap: 'wrap', alignItems: 'center' },
  search:  { flex: 1, minWidth: '200px', padding: '8px 12px', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', outline: 'none', background: 'var(--nv-surface)', color: 'var(--nv-text-primary)' },
  sort:    { padding: '7px 10px', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '13px', background: 'var(--nv-surface)', outline: 'none', cursor: 'pointer', color: 'var(--nv-text-primary)' },
  filters: { display: 'flex', gap: '6px', marginBottom: '1rem', flexWrap: 'wrap' },
  fBtn:    (a) => ({ padding: '5px 13px', borderRadius: '5px', fontSize: '13px', fontWeight: a ? '600' : '400', background: a ? '#fff7ed' : 'var(--nv-surface)', color: a ? 'var(--nv-orange-text)' : 'var(--nv-text-primary)', border: `1px solid ${a ? '#fdba74' : 'var(--nv-border)'}`, cursor: 'pointer', whiteSpace: 'nowrap' }),
  row:     { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '13px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', marginBottom: '6px', cursor: 'pointer' },
  left:    { flex: 1, minWidth: 0 },
  name:    { fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  meta:    { fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '3px 0 0' },
  right:   { display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0, marginLeft: '14px' },
  badge:   (status) => {
    const c = STAGE_MAP[status] || { label: status, color: 'var(--nv-text-primary)', bg: 'var(--nv-surface-inset)', border: 'var(--nv-border)' }
    return { padding: '3px 10px', borderRadius: '4px', fontSize: '12px', fontWeight: '600', letterSpacing: '0.3px', textTransform: 'uppercase', background: c.bg, color: c.color, border: `1px solid ${c.border}` }
  },
  openBtn: { padding: '5px 12px', borderRadius: '5px', fontSize: '13px', fontWeight: '600', background: 'var(--nv-surface-alt)', color: 'var(--nv-text-primary)', border: '1px solid var(--nv-border)', cursor: 'pointer' },
  empty:   { textAlign: 'center', color: 'var(--nv-text-tertiary)', fontSize: '14px', padding: '3rem 0' },
}

export default function EstimatorHome({ estimates, onOpen }) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort]     = useState('newest')

  const filtered = useMemo(() => {
    let list = estimates
    if (search.trim()) {
      const q = search.toLowerCase()
      list = list.filter(e =>
        (e.project_name   || '').toLowerCase().includes(q) ||
        (e.owner_name     || '').toLowerCase().includes(q) ||
        (e.owner_company  || '').toLowerCase().includes(q) ||
        (e.estimate_number|| '').toLowerCase().includes(q) ||
        (e.address        || '').toLowerCase().includes(q)
      )
    }
    if (filter !== 'all') {
      list = list.filter(e => {
        const st = (e.status || 'lead').toLowerCase()
        if (filter === 'bid_out')    return st === 'bid_out' || st === 'sent'
        if (filter === 'estimating') return st === 'estimating' || st === 'draft'
        return st === filter
      })
    }
    return [...list].sort((a, b) => {
      if (sort === 'newest')     return new Date(b.created_at) - new Date(a.created_at)
      if (sort === 'oldest')     return new Date(a.created_at) - new Date(b.created_at)
      if (sort === 'value_desc') return calcTotal(b) - calcTotal(a)
      if (sort === 'value_asc')  return calcTotal(a) - calcTotal(b)
      if (sort === 'name')       return (a.project_name || '').localeCompare(b.project_name || '')
      return 0
    })
  }, [estimates, search, filter, sort])

  return (
    <div>
      <div style={s.toolbar}>
        <input
          style={s.search}
          className="nv-est-search"
          placeholder="Search by project, owner, estimate number…"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <select style={s.sort} value={sort} onChange={e => setSort(e.target.value)}>
          {SORT_OPTS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
      </div>

      <div style={s.filters}>
        {FILTER_OPTS.map(o => (
          <button key={o.key} style={s.fBtn(filter === o.key)} onClick={() => setFilter(o.key)}>{o.label}</button>
        ))}
      </div>

      {filtered.length === 0 && (
        <div style={s.empty}>
          {search || filter !== 'all' ? 'No estimates match your search.' : 'No active estimates. Won / lost estimates are in Archive.'}
        </div>
      )}

      {filtered.map(est => {
        const total = calcTotal(est)
        const psf   = est.square_footage > 0 ? Math.round(total / est.square_footage) : null
        const cfg   = STAGE_MAP[est.status] || { label: est.status || 'Lead', color: 'var(--nv-text-primary)', bg: 'var(--nv-surface-inset)', border: 'var(--nv-border)' }
        return (
          <div key={est.id} style={s.row} className="nv-table-row nv-est-row" onClick={() => onOpen(est)}>
            <div style={s.left} className="nv-est-left">
              <p style={s.name} className="nv-est-name">
                {est.project_name}
                {est.project_type && <span style={{ fontSize: '12px', color: 'var(--nv-text-tertiary)', fontWeight: '400', marginLeft: '8px' }}>{est.project_type}</span>}
              </p>
              <p style={s.meta} className="nv-est-meta">
                {est.estimate_number}
                {est.owner_name    ? ' · ' + est.owner_name    : ''}
                {est.owner_company && !est.owner_name ? ' · ' + est.owner_company : ''}
                {' · '}{fmtDate(est.created_at)}
                {psf ? ` · $${psf}/sqft` : ''}
              </p>
            </div>
            <div style={s.right} className="nv-est-right">
              <span style={{ fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>
                ${Math.round(total).toLocaleString()}
              </span>
              <span style={s.badge(est.status)}>{cfg.label}</span>
              <button style={s.openBtn} onClick={e => { e.stopPropagation(); onOpen(est) }}>Open →</button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
