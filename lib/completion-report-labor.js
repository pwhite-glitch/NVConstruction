// Prompt 140: labor on the job completion report (app/jobdetail buildCompletionReportHtml).
// Pure — no React, DB or network imports.
//
// The report loads /api/employee-allocations itself (page state only fills when the Labor or
// Warranty tab is opened) and uses exactly the Labor tab's math, which the page's allocWeeks /
// allocWeeklyRate / allocCost now delegate to, so the tab and the report cannot drift:
//  • every allocation counts, whatever its allocation_type ('profit' and 'pm_allocation');
//  • cost = weekly rate (salary + truck + healthcare + taxes) × weeks (0.1-week rounding);
//    percentage is NOT applied; no end_date → 0 weeks → $0.
// Pay is Owner-only: for PM / APM / super the route answers payHidden and the report says that
// labor is not included instead of silently showing $0.
import { escapeReportHtml } from './completion-report-pos'

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export function laborAllocWeeks(a) {
  const ms = new Date(a.end_date) - new Date(a.start_date)
  return Math.max(0, Math.round(ms / WEEK_MS * 10) / 10)
}

export function laborAllocWeeklyRate(a) {
  const e = a.employees
  if (!e) return 0
  return num(e.weekly_salary || 0) + num(e.weekly_truck || 0) + num(e.weekly_healthcare || 0) + num(e.weekly_taxes || 0)
}

export function laborAllocCost(a) {
  return laborAllocWeeklyRate(a) * laborAllocWeeks(a)
}

export function completionReportLabor({ allocations = [], payHidden = false } = {}) {
  const list = (allocations || []).filter(Boolean)
  let total = 0
  let openEnded = 0
  const byType = {}
  for (const a of list) {
    const cost = laborAllocCost(a)
    total += cost
    const key = a.allocation_type || 'other'
    byType[key] = (byType[key] || 0) + cost
    if (!a.end_date) openEnded += 1
  }
  for (const k of Object.keys(byType)) byType[k] = round2(byType[k])
  return { total: round2(total), count: list.length, byType, openEnded, payHidden: !!payHidden }
}

export const LABOR_PAY_HIDDEN_NOTE = 'Labor costs are visible to Owners only, so Total Project Costs and Gross Profit on this report do NOT include labor. Ask an Owner to generate the report for actual profit.'

export function laborWarningHtml({ loadError = '', payHidden = false } = {}) {
  const esc = escapeReportHtml
  const open = '<p style="color:#cc0000;font-weight:700;margin-bottom:10px">'
  if (loadError) return `${open}Labor could not be loaded (${esc(loadError)}). Total Project Costs and Gross Profit do NOT include labor.</p>`
  if (payHidden) return `${open}${LABOR_PAY_HIDDEN_NOTE}</p>`
  return ''
}
