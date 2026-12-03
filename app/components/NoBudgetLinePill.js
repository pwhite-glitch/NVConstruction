'use client'
// Prompt 112: small amber "No budget line" pill for a sub billing whose subcontract
// has no budget line. Warning only — never blocks anything. The full sentence from
// billingLineWarning (lib/contract-billing.js) is the hover title.
// Prompt 129: no warning but a split subcontract (billingSplitLineCount ≥ 2) → a neutral
// grey "Split: N lines" chip (not amber, not clickable). Otherwise renders nothing.
export default function NoBudgetLinePill({ warning, splitLines = 0 }) {
  if (!warning) {
    const n = Number(splitLines) || 0
    if (n < 2) return null
    return (
      <span
        title={`This subcontract is split across ${n} budget lines.`}
        style={{ fontSize: '11px', fontWeight: 500, padding: '2px 8px', borderRadius: '4px', background: 'transparent', border: '1px solid #d1d5db', color: '#6b7280', whiteSpace: 'nowrap', cursor: 'default' }}
      >Split: {n} lines</span>
    )
  }
  return (
    <span
      title={warning}
      style={{ fontSize: '11px', fontWeight: 500, padding: '2px 8px', borderRadius: '4px', background: 'transparent', border: '1px solid #f59e0b', color: '#b45309', whiteSpace: 'nowrap', cursor: 'help' }}
    >No budget line</span>
  )
}
