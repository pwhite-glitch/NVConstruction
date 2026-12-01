'use client'
// Prompt 112: small amber "No budget line" pill for a sub billing whose subcontract
// has no budget line. Warning only — never blocks anything. The full sentence from
// billingLineWarning (lib/contract-billing.js) is the hover title. Renders nothing
// when there is no warning.
export default function NoBudgetLinePill({ warning }) {
  if (!warning) return null
  return (
    <span
      title={warning}
      style={{ fontSize: '11px', fontWeight: 500, padding: '2px 8px', borderRadius: '4px', background: 'transparent', border: '1px solid #f59e0b', color: '#b45309', whiteSpace: 'nowrap', cursor: 'help' }}
    >No budget line</span>
  )
}
