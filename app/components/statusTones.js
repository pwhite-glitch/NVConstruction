// Prompt 127: shared status / money tones for the warm theme. Pure functions only: no React,
// no state, no handlers. Every color is a var(--nv-*) token defined once in app/globals.css :root.
// Presentation only: these never change a status, a label or how a number is computed.

const TONE_BY_STATUS = {
  approved: 'approved',
  paid: 'paid',
  paid_by_owner: 'paid',
  ready_to_pay: 'ready',
  ready: 'ready',
  owner_to_pay: 'funded',
  funded: 'funded',
  billed: 'funded',
  pending: 'pending',
  submitted: 'pending',
  resubmit: 'pending',
  sub_complete: 'pending',
  needs_approval: 'pending',
  waiting: 'pending',
  rejected: 'rejected',
  void: 'rejected',
  voided: 'rejected',
  over: 'rejected',
  draft: 'draft',
}

// 'approved' | 'paid' | 'ready' | 'pending' | 'rejected' | 'draft' | 'funded' | 'neutral'
// Everything else (no_invoice, issued, received, closed, active, complete, archived ...) is
// 'neutral': the unchanged outline chip (PO issued / received / closed stay neutral, prompt 119).
function statusTone(status) {
  if (status == null) return 'neutral'
  const key = String(status).trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(TONE_BY_STATUS, key) ? TONE_BY_STATUS[key] : 'neutral'
}

const PILL_BASE = { display: 'inline-block', padding: '2px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: '500', letterSpacing: 0 }

const TONES = ['approved', 'ready', 'funded', 'pending', 'rejected', 'draft']

// Inline style for a pill. 'alert' / 'warning' / 'neutral' keep the prompt 125 outline chips
// (chipStyle on both job pages delegates here with its old tone names).
function pillStyle(tone) {
  if (TONES.includes(tone)) {
    return { ...PILL_BASE, background: `var(--nv-st-${tone}-bg)`, color: `var(--nv-st-${tone}-fg)`, border: `1px solid var(--nv-st-${tone}-bd)` }
  }
  if (tone === 'paid') {
    return { ...PILL_BASE, background: 'var(--nv-st-paid-bg)', color: 'var(--nv-st-paid-fg)', border: '1px solid var(--nv-st-paid-bg)' }
  }
  return {
    ...PILL_BASE,
    background: 'var(--nv-surface)',
    color: tone === 'alert' ? 'var(--nv-red)' : tone === 'warning' ? 'var(--nv-yellow)' : 'var(--nv-text-secondary)',
    border: `1px solid ${tone === 'alert' ? 'var(--nv-red-border)' : tone === 'warning' ? 'var(--nv-yellow-border)' : 'var(--nv-border-strong)'}`,
  }
}

// 'nv-pill nv-pill--<tone>' ('' for neutral / unknown). Paid gets its check mark from CSS.
function pillClassName(tone) {
  return TONES.includes(tone) || tone === 'paid' ? `nv-pill nv-pill--${tone}` : ''
}

// % used on the EXISTING percent value: < 90 ok, 90..100 warn, > 100 over.
function pctUsedTone(pct) {
  const n = Number(pct)
  if (!(n >= 90)) return 'ok'
  return n > 100 ? 'over' : 'warn'
}
function pctUsedColor(pct) {
  return `var(--nv-pct-${pctUsedTone(pct)})`
}

// Sign of a money figure (uncommitted, remaining, variance ...).
function netTone(n) {
  const x = Number(n)
  if (x > 0) return 'pos'
  if (x < 0) return 'neg'
  return 'zero'
}
function netColor(n) {
  const t = netTone(n)
  return t === 'pos' ? 'var(--nv-green)' : t === 'neg' ? 'var(--nv-red)' : 'var(--nv-text-primary)'
}

// 'nv-tint nv-tint--blue|green|red|amber' for summary cards ('' for anything else).
function cardTintClass(tone) {
  return ['blue', 'green', 'red', 'amber'].includes(tone) ? `nv-tint nv-tint--${tone}` : ''
}

export { statusTone, pillStyle, pillClassName, pctUsedTone, pctUsedColor, netTone, netColor, cardTintClass, TONE_BY_STATUS }
