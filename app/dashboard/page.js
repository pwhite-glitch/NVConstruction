'use client'
import { useState, useEffect, useRef, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import { sendEmail, emailWrap, billingOpenEmail } from '../../lib/email'
import { authFetch } from '../../lib/client-fetch'
import { fetchJson, jsonInit } from '../../lib/fetch-json'
import { uploadThenSend, putToSignedUrl } from '../../lib/file-upload-client'
import { vehicleLogLabel } from '../../lib/vehicle-log-types'
import { coiState, coiNeedsReminder, fmtCoiDate, isCoiDate } from '../../lib/coi-status'
import LevelingMatrix, { loadLevelingEntries as fetchLevelingEntries } from '../components/bid/LevelingMatrix'
import { canEditBidPackage } from '../../lib/bid-access'
import { notificationLabel } from '../../lib/notification-labels'
import { localToday, mondayOf } from '../../lib/lookahead-dates'
import { stageLabel, lookaheadStage } from '../../lib/lookahead-fields'
import { openStorageFile } from '../../lib/open-file'
import { exportEstimateProposal } from '../../lib/generate-estimate-pdf'
import { DC_APPROVER_ROLES, daysWaiting, queueTotal, signedAmount, budgetLineLabel, suggestBudgetLine, splitForApproval } from '../../lib/direct-cost-queue'
import { CompanyPeoplePanel } from '../components/SubCompanyPeople'
import { sameCompany, companyKey } from '../../lib/company-name'
import { prepareDirectorySave } from '../../lib/company-identity'
import { rollupRatingsByCompany, averageStars, ratingScoresError } from '../../lib/sub-ratings'
import { EstimatingHeader, BidWorkspaceNav, ScopeReview, QuickEstimateIntro } from '../components/estimating/EstimatingWorkspace'
import EstimatorHome from '../components/estimating/EstimatorHome'
import EstimateWorkspace from '../components/estimating/EstimateWorkspace'
import { openMaintenanceReportPrint } from '../../lib/maintenance-report-print'
import { todayCentral, isBeforeTodayCentral } from '../../lib/central-date'
import { formatDuePill } from '../../lib/meeting-parse'
import { isConverted } from '../../lib/estimate-pipeline'
import { calcTotal as estimateCalcTotal, estimateBreakdown, validateTaxRate, normalizeTaxRateInput, taxLabel, isMissingTaxRateColumn, DEFAULT_TAX_RATE, MAX_TAX_RATE, TAX_RATE_MIGRATION_MSG } from '../../lib/calc-total'
import { estimateTotal, mapEstimateLinesToBudget } from '../../lib/estimate-to-job'
import { inActiveJobList, inCompletedJobList, isActiveStatusJob, isHiddenJob, HIDDEN_TEST_JOB_IDS_IN } from '../../lib/job-lifecycle'
import { isPrincipal, atLeastPM, isJobLimited, rolePill, roleLabel, accessibleJobIds, homePathForRole } from '../../lib/roles'
import { resolveDashboardTab, tabFromSearch, dashboardUrlForTab } from '../../lib/dashboard-tabs'
import { estimatorSubFromSearch, estimateHrefFromPipeline } from '../../lib/estimate-nav'
import { jobHref, jobHrefById, isResidentialJob } from '../../lib/job-links'
import { ownerDrawFunding, pctFunded } from '../../lib/owner-draws'
import CashOutlookCard from '../components/CashOutlookCard'
import { SHOW_CASH_OUTLOOK } from '../../lib/feature-flags'
import { statusTone, pillStyle, pillClassName } from '../components/statusTones'
import JobNumberHint from '../components/JobNumberHint'
import { useJobNumbers, confirmJobNumberFree } from '../../lib/use-job-numbers'
import { jobNumberSaveError } from '../../lib/job-numbers'
import { getSiteUrl } from '../../lib/site-url'
import { retainagePctOrDefault } from '../../lib/retainage-pct'
import { findDuplicateBillings, duplicateTooltip } from '../../lib/billing-duplicates'
import { confirmCoiForCompany } from '../../lib/coi-warning'
import { currentCompletionDate, daysLeftFromToday, completionFlag } from '../../lib/contract-time'
import { DEFAULT_BILLING_TYPE } from '../../lib/billing-type'
import { isBlankAddress } from '../../lib/sub-address'

const TRADES = [
  'Concrete', 'Masonry', 'Structural Steel', 'Carpentry / Framing',
  'Roofing', 'Drywall', 'Painting', 'Flooring', 'Doors & Windows',
  'Mechanical / HVAC', 'Electrical', 'Plumbing', 'Fire Protection',
  'Site Work / Grading', 'Landscaping', 'Insulation', 'Waterproofing',
  'Signage', 'Cleaning', 'Other'
]

function fmtDate(val) {
  if (!val) return '—'
  // For date-only strings (YYYY-MM-DD), parse as local noon to avoid timezone shift
  const d = /^\d{4}-\d{2}-\d{2}$/.test(val) ? new Date(val + 'T12:00:00') : new Date(val)
  if (isNaN(d.getTime()) || d.getFullYear() < 2000 || d.getFullYear() > 2100) return '—'
  return d.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric' })
}

function fmtMoney(val) {
  const n = parseFloat(val)
  if (isNaN(n)) return '—'
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// Prompt 117: copied from app/jobdetail/page.js (116a/116b) so the dashboard job lists share
// the job pages' chips and number colors. Display-only; never used for comparisons.
const sentenceLabel = v => {
  const t = String(v ?? '').replace(/_/g, ' ')
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t
}
const CHIP_RADIUS = '4px'
// Prompt 127: same delegation as both job pages (12px pill floor; alert / warning / neutral keep the outline chip).
const chipStyle = (tone) => ({ ...pillStyle(tone), borderRadius: CHIP_RADIUS })
const filterChipStyle = (active) => ({
  padding: '3px 11px', borderRadius: CHIP_RADIUS, fontSize: '13px', fontWeight: active ? '600' : '500', cursor: 'pointer',
  border: `1px solid ${active ? 'var(--nv-text-secondary)' : 'var(--nv-border-strong)'}`,
  background: active ? 'var(--nv-surface-inset)' : 'transparent',
  color: active ? 'var(--nv-text-primary)' : 'var(--nv-text-secondary)',
})
const STAT_ALERT = ['#dc2626', '#b91c1c', '#ef4444']
const STAT_WARNING = ['#d97706', '#a16207', '#c2410c']
const statColor = (accent) => STAT_ALERT.includes(accent) ? 'var(--nv-red)' : STAT_WARNING.includes(accent) ? 'var(--nv-yellow)' : 'var(--nv-text-primary)'

const s = {
  // ── Page layout ──
  page: { minHeight: '100vh', background: 'var(--nv-page)', display: 'flex' },

  // ── Sidebar — dark charcoal navigation ──
  sidebar: { width: '224px', flexShrink: 0, background: '#1a2332', borderRight: '1px solid rgba(0,0,0,0.25)', position: 'sticky', top: 0, height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  sidebarTop: { padding: '1.25rem 1rem 1rem', borderBottom: '1px solid rgba(255,255,255,0.06)' },
  sidebarLogo: { width: '28px', height: '28px', objectFit: 'contain', display: 'block', marginBottom: '8px', filter: 'brightness(0) invert(1)' },
  sidebarBrand: { fontSize: '14px', fontWeight: '700', color: '#fff', letterSpacing: '0.5px', margin: '0 0 1px' },
  sidebarRole: { fontSize: '13px', color: 'rgba(255,255,255,0.65)', letterSpacing: 0, margin: 0 },
  sidebarUser: { fontSize: '13px', color: 'rgba(255,255,255,0.65)', margin: '8px 0 0' },
  sidebarNav: { flex: 1, padding: '0.5rem 0', overflowY: 'auto' },
  navItem: (active) => ({
    display: 'flex', alignItems: 'center', gap: '9px',
    padding: active ? '9px 1rem 9px calc(1rem - 3px)' : '9px 1rem',
    cursor: 'pointer',
    background: active ? 'rgba(232,89,12,0.14)' : 'transparent',
    color: active ? '#e8590c' : 'rgba(255,255,255,0.72)',
    fontSize: '14px', fontWeight: active ? '600' : '400',
    border: 'none',
    borderLeft: active ? '3px solid #e8590c' : '3px solid transparent',
    width: '100%', textAlign: 'left', outline: 'none',
  }),
  // Prompt 117: nav counts are a quiet outline chip on the navy rail (no solid orange pill).
  navBadge: { background: 'transparent', color: 'rgba(255,255,255,0.72)', border: '1px solid rgba(255,255,255,0.22)', fontSize: '12px', fontWeight: '500', borderRadius: CHIP_RADIUS, padding: '0 5px', fontVariantNumeric: 'tabular-nums', marginLeft: 'auto', flexShrink: 0 },
  // Prompt 127 B0b: group labels read as section headers, not links (15px / 700, ~13.5:1 on #1a2332; no hover, no pointer).
  navGroupLabel: { fontSize: '15px', fontWeight: '700', color: 'rgba(255,255,255,0.92)', letterSpacing: 0, cursor: 'default', userSelect: 'none' },
  sidebarBottom: { padding: '0.875rem 1rem', borderTop: '1px solid rgba(255,255,255,0.06)' },
  sidebarSignOut: { width: '100%', padding: '8px 12px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '6px', color: 'rgba(255,255,255,0.65)', cursor: 'pointer', fontSize: '13px', fontWeight: '500', textAlign: 'left' },

  // ── Content area ──
  content: { flex: 1, minHeight: '100vh', padding: '2rem', overflowX: 'hidden' },

  // ── Overview ──
  ovGreeting: { fontSize: '20px', fontWeight: '700', color: 'var(--nv-text-primary)', margin: '0 0 2px' },
  ovDate: { fontSize: '14px', color: 'var(--nv-text-secondary)', margin: '0 0 1.5rem' },
  ovGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '1rem', marginBottom: '1.75rem' },
  ovCard: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '20px 22px', boxShadow: 'var(--nv-shadow-panel)', minWidth: 0 },
  ovLabel: { fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)', letterSpacing: 0, textTransform: 'none', marginBottom: '8px', marginTop: 0 },
  ovValue: (accent) => ({ fontSize: '28px', fontWeight: '700', color: accent || 'var(--nv-text-primary)', margin: '0 0 4px', lineHeight: 1 }),
  ovSub: { fontSize: '13px', color: 'var(--nv-text-secondary)', margin: 0 },
  ovSectionTitle: { fontSize: '15px', fontWeight: '600', color: 'var(--nv-text-primary)', letterSpacing: 0, textTransform: 'none', margin: '0 0 1rem' },

  // ── Section containers ──
  sectionTitle: { fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)', margin: 0 },
  cardTitle: { fontSize: '15px', fontWeight: '600', color: 'var(--nv-text-primary)', letterSpacing: '0', textTransform: 'none', margin: '0 0 16px' },
  sectionCard: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', overflow: 'hidden', boxShadow: 'var(--nv-shadow-panel)' },
  // Prompt 127: panel recipe (the employees tab already spread s.card, which did not exist).
  card: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '20px 22px', boxShadow: 'var(--nv-shadow-panel)', marginBottom: '24px' },
  sectionPad: { padding: '1.5rem' },

  // ── Form elements ──
  label: { display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--nv-text-primary)', marginBottom: '5px', letterSpacing: '0' },
  input: { width: '100%', padding: '9px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none' },

  // ── Grids ──
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' },
  grid3: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' },

  // ── Buttons ──
  btn: { padding: '9px 20px', background: '#e8590c', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '14px', fontWeight: '600', cursor: 'pointer' },
  btnGray: { padding: '9px 20px', background: 'var(--nv-surface)', color: 'var(--nv-text-primary)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', fontWeight: '500', cursor: 'pointer' },
  btnSm: (color) => ({
    padding: '5px 13px',
    background: color === 'red' ? 'var(--nv-red-bg)' : color === 'green' ? 'var(--nv-green-bg)' : color === 'orange' ? '#fff7ed' : 'var(--nv-surface-alt)',
    color: color === 'red' ? 'var(--nv-red)' : color === 'green' ? 'var(--nv-green)' : color === 'orange' ? 'var(--nv-orange-text)' : 'var(--nv-text-primary)',
    border: `1px solid ${color === 'red' ? 'var(--nv-red-border)' : color === 'green' ? 'var(--nv-green-border)' : color === 'orange' ? '#fdba74' : 'var(--nv-border)'}`,
    borderRadius: '5px', fontSize: '13px', fontWeight: '600', cursor: 'pointer'
  }),

  // ── Filters ──
  filterRow: { display: 'flex', gap: '10px', marginBottom: '1.25rem', flexWrap: 'wrap', alignItems: 'center' },
  filterSelect: { padding: '8px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', outline: 'none' },
  filterInput: { padding: '8px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', outline: 'none', flex: 1, minWidth: '180px' },

  // ── Table rows ──
  row: { display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: '1rem', padding: '12px 16px', cursor: 'pointer', borderRadius: '0' },
  rowBorder: { borderBottom: '1px solid var(--nv-border-dim)' },
  company: { margin: 0, fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' },
  meta: { margin: 0, fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '2px' },

  // ── Expanded detail row ──
  detail: { background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '6px', padding: '1.25rem', marginBottom: '8px' },
  detailGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' },
  detailLabel: { fontSize: '13px', color: 'var(--nv-text-secondary)', marginBottom: '2px', letterSpacing: 0, textTransform: 'none' },
  detailValue: { fontSize: '14px', color: 'var(--nv-text-primary)' },

  // ── Empty state ──
  emptyMsg: { textAlign: 'center', color: 'var(--nv-text-secondary)', fontSize: '14px', padding: '3rem 0' },

  // ── Status badges ──
  // Prompt 127: status pills share the job pages' tones (statusTones.js); label text unchanged.
  badge: (status) => ({ ...pillStyle(statusTone(status)), padding: '2px 10px', fontWeight: '600', letterSpacing: '0.25px', textTransform: 'uppercase' }),
  // Prompt 117: job status is an outline chip (status is not an alert).
  jobBadge: () => chipStyle('neutral'),
  // Prompt 117: job-list banners are a typographic strip (mirrors jobdetail s.statRow/statLabel/statValue).
  jobsStrip: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '0.75rem 2rem', padding: '0.75rem 0', borderTop: '1px solid var(--nv-border)', borderBottom: '1px solid var(--nv-border)', background: 'none', marginBottom: '14px', maxWidth: '100%', boxSizing: 'border-box' },
  jobsStripLabel: { fontSize: '13px', fontWeight: '500', color: 'var(--nv-text-secondary)', letterSpacing: 0, textTransform: 'none', marginBottom: '2px' },
  jobsStripValue: (accent, big) => ({ fontSize: big ? '20px' : '15px', fontWeight: '600', fontVariantNumeric: 'tabular-nums', color: statColor(accent), maxWidth: '100%' }),
  // Prompt 117: job-list table (flat, hairline rows) and grid-card figures.
  jobsTable: { width: '100%', minWidth: '880px', borderCollapse: 'collapse', fontSize: '14px', color: 'var(--nv-text-primary)', borderTop: '1px solid var(--nv-border)' },
  jobsTh: (align) => ({ textAlign: align || 'left', padding: '10px 10px', fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)', letterSpacing: 0, background: 'var(--nv-surface-alt)', borderBottom: '1px solid var(--nv-border)', whiteSpace: 'nowrap' }),
  jobsTd: { padding: '12px 10px', borderBottom: '1px solid var(--nv-border-dim)', verticalAlign: 'middle' },
  jobsTdMoney: (accent) => ({ padding: '12px 10px', borderBottom: '1px solid var(--nv-border-dim)', verticalAlign: 'middle', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: statColor(accent) }),
  jobsFigLabel: { fontSize: '12px', fontWeight: '500', color: 'var(--nv-text-secondary)', marginBottom: '1px' },
  jobsFigValue: (accent) => ({ fontSize: '14px', fontWeight: '600', fontVariantNumeric: 'tabular-nums', color: statColor(accent) }),
  jobsTrack: { height: '2px', background: 'var(--nv-border)', marginTop: '6px' },
  jobsTrackFill: (pct, over) => ({ height: '100%', width: Math.min(100, pct) + '%', background: over ? 'var(--nv-red)' : 'var(--nv-text-tertiary)' }),
  coiWarning: { background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '6px', padding: '10px 14px', fontSize: '14px', color: 'var(--nv-yellow)', marginBottom: '1rem' },
  roleBadge: (role) => ({
    padding: '2px 10px', borderRadius: '4px', fontSize: '12px', fontWeight: '600', letterSpacing: '0.25px', textTransform: 'uppercase',
    background: rolePill(role).background,
    color: rolePill(role).color,
    border: `1px solid ${rolePill(role).border}`
  }),

  // ── Form containers ──
  formBox: { background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '1.25rem', marginBottom: '1.5rem' },
  formTitle: { fontSize: '15px', fontWeight: '600', color: 'var(--nv-text-primary)', letterSpacing: 0, textTransform: 'none', marginTop: 0, marginBottom: '1rem' },
  applyLink: { background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' },
  applyLinkText: { fontSize: '14px', color: 'var(--nv-text-secondary)' },
  applyLinkUrl: { fontSize: '14px', color: 'var(--nv-orange-text)', fontWeight: '600', cursor: 'pointer' },
  assignBox: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '1rem', marginTop: '1rem' },
  assignTitle: { fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)', letterSpacing: 0, textTransform: 'none', marginTop: 0, marginBottom: '0.75rem' },

  // ── Inline status text ──
  successInline: { fontSize: '13px', color: 'var(--nv-green)' },
  errorInline: { fontSize: '13px', color: 'var(--nv-red)' },
}

const IconHome     = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9,22 9,12 15,12 15,22"/></svg>
const IconBriefcase= () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
const IconDollar   = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
const IconUsers    = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
const IconBuilding = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="M3 9h6"/><path d="M3 15h6"/><path d="M15 9h3"/><path d="M15 15h3"/></svg>
const IconCalc     = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><circle cx="8" cy="11" r="1" fill="currentColor"/><circle cx="12" cy="11" r="1" fill="currentColor"/><circle cx="16" cy="11" r="1" fill="currentColor"/><circle cx="8" cy="15" r="1" fill="currentColor"/><circle cx="12" cy="15" r="1" fill="currentColor"/><circle cx="8" cy="19" r="1" fill="currentColor"/><circle cx="12" cy="19" r="1" fill="currentColor"/></svg>
const IconTrend    = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>
const IconCal      = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
const IconTruck    = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M1 3h15v13H1z"/><path d="M16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
const IconWrench   = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
const IconLogout   = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16,17 21,12 16,7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
const IconKey      = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="7.5" cy="15.5" r="5.5"/><path d="M21 2l-9.6 9.6"/><path d="M15.5 7.5l3 3L22 7l-3-3"/></svg>

const PERM_ROLES = [
  { key: 'pm', label: 'PM' }, { key: 'apm', label: 'APM' }, { key: 'super', label: 'Super' },
  { key: 'admin', label: 'Admin' }, { key: 'subcontractor', label: 'Sub' },
  { key: 'sub_pm', label: 'Sub PM' }, { key: 'sub_admin', label: 'Sub Admin' }, { key: 'sub_estimator', label: 'Sub Est' },
]
const PERM_GROUPS = [
  { label: 'Dashboard Tabs', features: [
    { key: 'tab.overview', label: 'Overview', desc: 'Home / overview tab' },
    { key: 'tab.jobs', label: 'Commercial', desc: 'Commercial jobs list' },
    { key: 'tab.residential', label: 'Residential', desc: 'Residential jobs list' },
    { key: 'tab.billing', label: 'Billing', desc: 'Billing submissions tab' },
    { key: 'tab.orders', label: 'Orders', desc: 'Purchase orders tab' },
    { key: 'tab.directory', label: 'Companies', desc: 'Sub-vendor directory' },
    { key: 'tab.nv_team', label: 'NV Team', desc: 'Internal team member list' },
    { key: 'tab.employees', label: 'Employees', desc: 'Employee management' },
    { key: 'tab.vehicles', label: 'Fleet', desc: 'Vehicle / fleet management' },
    { key: 'tab.tools', label: 'Tools', desc: 'Tool inventory' },
    { key: 'tab.estimator', label: 'Estimator', desc: 'Estimating workspace' },
    { key: 'tab.bd', label: 'Business Dev', desc: 'Business development pipeline' },
    { key: 'tab.calendar', label: 'Calendar', desc: 'Project calendar' },
  ]},
  { label: 'Job Detail', features: [
    { key: 'jobdetail.labor', label: 'Labor Tab', desc: 'Labor allocation in job detail' },
  ]},
  { label: 'Billing', features: [
    { key: 'billing.approve', label: 'Approve / Reject', desc: 'Approve or reject billing submissions' },
    { key: 'billing.mark_paid', label: 'Mark Ready to Pay', desc: 'Mark billing ready for payment processing' },
    { key: 'billing.delete_submission', label: 'Delete Submissions', desc: 'Permanently delete a billing submission' },
  ]},
  { label: 'Purchase Orders', features: [
    { key: 'po.mark_paid', label: 'Mark PO Invoices Paid', desc: 'Record checks on approved PO invoices (Orders → Ready to pay). Approving stays with the job PM/APM or an Owner.' },
  ]},
  { label: 'Direct Costs', features: [
    { key: 'costs.approve', label: 'Approve Costs', desc: 'Approve submitted direct costs' },
    { key: 'costs.apm_auto_approve', label: 'Auto-Approve Own Costs', desc: "When on, this role's costs are auto-approved; when off they go to pending" },
  ]},
  { label: 'Drawings', features: [
    { key: 'drawings.upload', label: 'Upload Drawings', desc: 'Upload drawings to a job' },
    { key: 'drawings.delete', label: 'Delete Drawings', desc: 'Delete uploaded drawings' },
  ]},
  { label: 'User Management', features: [
    { key: 'users.manage_roles', label: 'Manage Roles', desc: 'Change team member roles' },
    { key: 'users.invite_internal', label: 'Invite Internal Team', desc: 'Invite PMs, APMs, supers, admins' },
    { key: 'users.invite_subs', label: 'Invite Subcontractors', desc: 'Invite and manage subcontractors' },
  ]},
  { label: 'Admin', features: [
    { key: 'admin.merge_companies', label: 'Merge Companies', desc: 'Merge duplicate company records' },
    { key: 'admin.apm_bid_access', label: 'APM Bid Access', desc: 'Control APM access to bid packages' },
    { key: 'admin.permissions', label: 'Edit Permissions', desc: 'Access this permissions editor' },
  ]},
  { label: 'Sub Portal Tabs', features: [
    { key: 'submit.billing_tab', label: 'Submit Billing', desc: 'Billing submission form' },
    { key: 'submit.contracts_tab', label: 'My Contracts', desc: 'Contract and SOV view' },
    { key: 'submit.bids_tab', label: 'Bid Invites', desc: 'Bid invitation and submission' },
    { key: 'submit.docs_tab', label: 'My Documents', desc: 'W-9 and COI upload' },
    { key: 'submit.rfis_tab', label: 'RFIs', desc: 'Request for information' },
    { key: 'submit.punch_tab', label: 'Punch List', desc: 'Assigned punch list items' },
    { key: 'submit.messages_tab', label: 'Messages', desc: 'Direct messages' },
    { key: 'submit.team_tab', label: 'My Team', desc: 'Company team member management' },
  ]},
]
const IconBox      = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
const IconResidential = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M3 10.5L12 3l9 7.5V21a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V10.5z"/><path d="M9 22V14h6v8"/><path d="M15 3v3"/></svg>
const IconClipboard = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1" ry="1"/><line x1="9" y1="12" x2="15" y2="12"/><line x1="9" y1="16" x2="13" y2="16"/></svg>
const IconReceipt   = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M4 2v20l3-2 3 2 2-2 2 2 3-2 3 2V2l-3 2-3-2-2 2-2-2-3 2z"/><line x1="8" y1="9" x2="16" y2="9"/><line x1="8" y1="13" x2="14" y2="13"/></svg>
const IconBell      = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>

export default function Dashboard() {
  const router = useRouter()
  // Shared job-number suggestion + duplicate warning for the four new-job forms here.
  const jobNums = useJobNumbers()
  const [profile, setProfile] = useState(null)
  const [userPerms, setUserPerms] = useState(null)
  const [rolePerms, setRolePerms] = useState(null)
  const [permsLoading, setPermsLoading] = useState(false)
  const [submissions, setSubmissions] = useState([])
  const [jobs, setJobs] = useState([])
  const [assignments, setAssignments] = useState([])
  const [directory, setDirectory] = useState([])
  // true only after a successful sub_directory load (billing COI confirm waits for it)
  const [directoryLoaded, setDirectoryLoaded] = useState(false)
  const [expanded, setExpanded] = useState(null)
  const [expandedDir, setExpandedDir] = useState(null)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTabValue] = useState('overview')
  const [scopeDirty, setScopeDirty] = useState(false)
  function leaveScope() {
    if (scopeDirty && !window.confirm('Discard unsaved scope changes?')) return false
    setScopeDirty(false)
    return true
  }
  function setActiveTab(tab) { if (tab === activeTab || leaveScope()) setActiveTabValue(tab) }
  // ?tab= handling: the inbound tab waits until the role's nav is known (then it is
  // checked against it), the open tab is mirrored into the URL, back/forward work.
  const inboundTabRef = useRef(null)   // ?tab= on arrival, until applied
  const inboundSubRef = useRef(null)   // ?sub= (Estimator inner tab) on arrival, until applied
  const navKeysRef = useRef([])        // tab keys this (effective) role can open
  const popRef = useRef(false)         // the current tab change came from back/forward
  const activeTabRef = useRef('overview')
  const scopeDirtyRef = useRef(false)
  const scopedLoadRef = useRef(false)  // last job load was assignment-scoped (PM/APM)
  activeTabRef.current = activeTab
  scopeDirtyRef.current = scopeDirty
  const [jobsLoadError, setJobsLoadError] = useState('')
  const [resDraws, setResDraws] = useState({ byJob: {}, unknownFields: false, error: '' })
  const [resPrimeCOs, setResPrimeCOs] = useState({})
  // Approved owner-CO days_added per commercial job (prompt 71, migration 069).
  const [coDaysByJob, setCoDaysByJob] = useState({})
  const [resJobSort, setResJobSort] = useState('name')
  const [filterStatus, setFilterStatus] = useState('pending')
  const [filterJob, setFilterJob] = useState('')
  const [filterTrade, setFilterTrade] = useState('')
  const [filterDirStatus, setFilterDirStatus] = useState('')
  const [coiFilter, setCoiFilter] = useState('')
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  const [searchDir, setSearchDir] = useState('')
  const [newJob, setNewJob] = useState({ job_number: '', project_name: '', start_date: '', pm_email: '', nv_role: 'gc', sub_billing_start: '', sub_billing_frequency: 'monthly', sub_billing_due: '', sub_billing_anchor: '', owner_billing_start: '', owner_billing_frequency: 'monthly', owner_billing_due: '', owner_billing_anchor: '' })
  const [rejectingSubId, setRejectingSubId] = useState(null)
  const [rejectionReasonDraft, setRejectionReasonDraft] = useState('')
  const [billingPage, setBillingPage] = useState(1)
  const [calMonth, setCalMonth] = useState(() => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() } })
  const [orders, setOrders] = useState([])
  const [orderTemplates, setOrderTemplates] = useState([])
  const [ordersLoaded, setOrdersLoaded] = useState(false)
  const [showNewOrder, setShowNewOrder] = useState(false)
  const [newOrderForm, setNewOrderForm] = useState({ job_id: '', vendor: '', description: '', quantity: '1', unit: 'each', amount: '', po_number: '', tracking_number: '', carrier: 'UPS', status: 'ordered', ordered_at: todayCentral(), notes: '' })
  const [savingOrder, setSavingOrder] = useState(false)
  const [showNewTemplate, setShowNewTemplate] = useState(false)
  const [newTplForm, setNewTplForm] = useState({ name: '', description: '' })
  const [newTplItems, setNewTplItems] = useState([{ item_name: '', category: '', default_qty: '1', unit: 'each' }])
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [expandedTpl, setExpandedTpl] = useState(null)
  const [ordersJobFilter, setOrdersJobFilter] = useState('')
  const [ordersStatusFilter, setOrdersStatusFilter] = useState('')
  const [updatingOrderId, setUpdatingOrderId] = useState(null)
  const [showNewJobForm, setShowNewJobForm] = useState(false)
  const [showCompletedJobs, setShowCompletedJobs] = useState(false)
  const [showStarredJobs, setShowStarredJobs] = useState(false)
  const [starredJobIds, setStarredJobIds] = useState(new Set())
  const [jobSearch, setJobSearch] = useState('')
  const [jobSort, setJobSort] = useState('name')
  const [resJobSearch, setResJobSearch] = useState('')
  const [viewMode, setViewMode] = useState(() => { try { return localStorage.getItem('nvc_proj_view') || 'grid' } catch { return 'grid' } })
  const [coverUrls, setCoverUrls] = useState({})
  const [coverPickerJob, setCoverPickerJob] = useState(null)
  const [coverPickerPhotos, setCoverPickerPhotos] = useState([])
  const [coverPickerPhotoUrls, setCoverPickerPhotoUrls] = useState({})
  const [coverPickerLoading, setCoverPickerLoading] = useState(false)
  const [uploadingCover, setUploadingCover] = useState(false)
  const [coverMsg, setCoverMsg] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteJobId, setInviteJobId] = useState('')
  const [jobMsg, setJobMsg] = useState('')
  const [inviteMsg, setInviteMsg] = useState('')
  const [showInviteForm, setShowInviteForm] = useState(false)
  const [showNewResJobForm, setShowNewResJobForm] = useState(false)
  const [showCompletedResJobs, setShowCompletedResJobs] = useState(false)
  const [showStarredResJobs, setShowStarredResJobs] = useState(false)
  const [newResJob, setNewResJob] = useState({ job_number: '', project_name: '', location: '', start_date: '', owner_name: '', owner_phone: '', owner_email: '', contract_value: '', pm_email: '', sub_billing_start: '', sub_billing_frequency: 'monthly', sub_billing_due: '', sub_billing_anchor: '' })
  const [resJobMsg, setResJobMsg] = useState('')
  const [myWork, setMyWork] = useState(null)
  const [myWorkLoading, setMyWorkLoading] = useState(false)
  const [pmNotifications, setPmNotifications] = useState([])
  const [pmNotifUnread, setPmNotifUnread] = useState(0)
  const [pmNotifLoaded, setPmNotifLoaded] = useState(false)
  // Lookahead tab: submitted lookaheads waiting for review (also the nav badge) and this week's per job
  const [lookaheadReview, setLookaheadReview] = useState([])
  const [lookaheadThisWeek, setLookaheadThisWeek] = useState(null)
  const [lookaheadSearch, setLookaheadSearch] = useState('')
  // Costs to Approve tab: pending direct costs across visible jobs (also the nav badge and Overview tile)
  const [dcQueue, setDcQueue] = useState(null)
  const [dcQueueJob, setDcQueueJob] = useState('all')
  const [dcSelected, setDcSelected] = useState(new Set())
  const [dcBusy, setDcBusy] = useState(false)
  const [dcRejectingId, setDcRejectingId] = useState(null)
  const [dcRejectNote, setDcRejectNote] = useState('')
  const [dcQueueMsg, setDcQueueMsg] = useState(null)
  const [dcBudgetLines, setDcBudgetLines] = useState({}) // { [job_id]: [{ id, cost_code, description }] }
  const [dcPicks, setDcPicks] = useState({})             // { [cost_id]: budget_item_id } picked, not yet saved
  const [dcNeedLine, setDcNeedLine] = useState(new Set()) // cost ids skipped by bulk approve for lack of a line

  // Per-sub assign-to-job state
  const [assignTarget, setAssignTarget] = useState({}) // { [dirSubId]: jobId }
  const [assignMsg, setAssignMsg] = useState({})       // { [dirSubId]: { text, ok } }
  const [assigningId, setAssigningId] = useState(null)
  const [chipBillingPanel, setChipBillingPanel] = useState(null) // `${dirSubId}:${jobId}` while the "turn billing on" confirm is open
  const [chipBillingEmail, setChipBillingEmail] = useState(false)
  const [savingChipBilling, setSavingChipBilling] = useState(null)

  // Billing edit state
  const [editingBilling, setEditingBilling] = useState(null)
  const [editBillingForm, setEditBillingForm] = useState({})
  const [editBillingFile, setEditBillingFile] = useState(null)

  // Manual sub add state
  const [showAddSubManual, setShowAddSubManual] = useState(false)
  const [newSubManual, setNewSubManual] = useState({ company_name: '', contact_name: '', email: '', phone: '', address: '', trade: '', license_number: '', coi_expiration: '' })
  const [addingSubManual, setAddingSubManual] = useState(false)
  const [addSubManualError, setAddSubManualError] = useState('')

  // Sub directory edit state
  const [editingSubId, setEditingSubId] = useState(null)
  const [editSubForm, setEditSubForm] = useState({})
  const [savingSubEdit, setSavingSubEdit] = useState(false)
  const [subEditMsg, setSubEditMsg] = useState(null)
  const [companiesData, setCompaniesData] = useState([])
  const [subProfiles, setSubProfiles] = useState([])
  const [subTeamInviteForm, setSubTeamInviteForm] = useState({})
  const [subTeamInviteLoading, setSubTeamInviteLoading] = useState(null)
  const [mergeSearchA, setMergeSearchA] = useState('')
  const [mergeSearchB, setMergeSearchB] = useState('')
  const [mergePersonA, setMergePersonA] = useState(null)
  const [mergePersonB, setMergePersonB] = useState(null)
  const [mergeKeep, setMergeKeep] = useState('a')
  const [mergingCompanies, setMergingCompanies] = useState(false)
  const [mergeResult, setMergeResult] = useState(null)
  const [subTeamInviteResult, setSubTeamInviteResult] = useState({})
  const [repairingCompanyFor, setRepairingCompanyFor] = useState(null)
  const [repairMsg, setRepairMsg] = useState({})
  const [linkReview, setLinkReview] = useState({}) // dirId → { company, candidates, excluded, selected }
  const [syncEmail, setSyncEmail] = useState({})
  const [syncLoading, setSyncLoading] = useState(null)
  const [syncMsg, setSyncMsg] = useState({})
  const [addMemberOpenFor, setAddMemberOpenFor] = useState(null)
  const [editingSubUser, setEditingSubUser] = useState(null)
  const [subUserActionLoading, setSubUserActionLoading] = useState(null)
  const [mergingDuplicates, setMergingDuplicates] = useState(false)
  const [showDuplicateReview, setShowDuplicateReview] = useState(false)
  const [reviewGroupIdx, setReviewGroupIdx] = useState(0)
  const [reviewKeepId, setReviewKeepId] = useState(null)
  const [mergingGroup, setMergingGroup] = useState(false)

  // Bid invites state
  const [bidPackages, setBidPackages] = useState([])
  const [expandedBid, setExpandedBid] = useState(null)
  const [showCreateBid, setShowCreateBid] = useState(false)
  const [bidForm, setBidForm] = useState({ title: '', description: '', scope_of_work: '', due_date: '', job_id: '', project_address: '', owner_name: '', insurance_req: '', bid_instructions: '' })
  const [creatingBid, setCreatingBid] = useState(false)
  const [createBidError, setCreateBidError] = useState('')
  const [bidDetails, setBidDetails] = useState({})
  const [editingBidId, setEditingBidId] = useState(null)
  const [editBidDueDate, setEditBidDueDate] = useState('')
  const [uploadingPlanFor, setUploadingPlanFor] = useState(null)
  const [uploadingW9For, setUploadingW9For] = useState(null)
  const [uploadingCoiFor, setUploadingCoiFor] = useState(null)
  const [pendingCoi, setPendingCoi] = useState(null) // { dirId, file, exp } while asking for the new expiration
  const [requestingDoc, setRequestingDoc] = useState(null)
  const [docRequestSent, setDocRequestSent] = useState({})
  const [showInviteFor, setShowInviteFor] = useState(null)
  const [selectedEmails, setSelectedEmails] = useState([])
  const [sendingInvites, setSendingInvites] = useState(false)
  const [quickInviteEmail, setQuickInviteEmail] = useState({})
  const [quickInviteSending, setQuickInviteSending] = useState(null)
  const [quickInviteMsg, setQuickInviteMsg] = useState({})
  const [showManualBidFor, setShowManualBidFor] = useState(null)
  const [manualBidForm, setManualBidForm] = useState({ company_name: '', amount: '', notes: '' })
  const [manualBidFile, setManualBidFile] = useState(null)
  const [showBidCompare, setShowBidCompare] = useState(null)
  const [dirRatings, setDirRatings] = useState({}) // keyed by companyKey(company name), or 'email:<addr>'
  const [submittingManualBid, setSubmittingManualBid] = useState(false)

  // Role / APM filtering
  const [assignedJobIds, setAssignedJobIds] = useState(null) // null = no filter (PM), array = APM filter

  // NV Directory state
  const [teamMembers, setTeamMembers] = useState([])
  const [teamLoadError, setTeamLoadError] = useState('')
  const [pmJobAssigns, setPmJobAssigns] = useState([])
  const [teamExpandedId, setTeamExpandedId] = useState(null)
  const [teamAssignTarget, setTeamAssignTarget] = useState({})
  const [teamAssignMsg, setTeamAssignMsg] = useState({})
  const [teamAssigningId, setTeamAssigningId] = useState(null)
  const [updatingRoleId, setUpdatingRoleId] = useState(null)
  const [roleMsg, setRoleMsg] = useState({})
  const [editingTeamId, setEditingTeamId] = useState(null)
  const [editTeamForm, setEditTeamForm] = useState({})
  const [savingTeamEdit, setSavingTeamEdit] = useState(false)
  const [teamEditMsg, setTeamEditMsg] = useState(null)
  const [showTeamInviteForm, setShowTeamInviteForm] = useState(false)
  const [teamInviteForm, setTeamInviteForm] = useState({ email: '', full_name: '', role: 'apm', phone: '' })
  const [teamInviting, setTeamInviting] = useState(false)
  const [teamInviteMsg, setTeamInviteMsg] = useState(null)
  const [fixProfileForm, setFixProfileForm] = useState({ email: '', role: 'super' })
  const [fixingProfile, setFixingProfile] = useState(false)
  const [fixProfileMsg, setFixProfileMsg] = useState(null)

  // Estimates state
  const [estimates, setEstimates] = useState([])
  const [expandedEstimate, setExpandedEstimate] = useState(null)
  const [openEstimate, setOpenEstimate] = useState(null)
  const [showNewEstimate, setShowNewEstimate] = useState(false)
  const [estimateForm, setEstimateForm] = useState({ project_name: '', address: '', owner_name: '', owner_company: '', owner_email: '', owner_phone: '', notes: '', markup_pct: '', markup_flat: '', taxable: false, tax_rate: String(DEFAULT_TAX_RATE), square_footage: '', project_type: '' })
  const [estimateLines, setEstimateLines] = useState([{ description: '', amount: '', scope: '' }])
  const [savingEstimate, setSavingEstimate] = useState(false)
  const [editingEstimate, setEditingEstimate] = useState(null)
  const [editEstimateForm, setEditEstimateForm] = useState({})
  const [editEstimateBase, setEditEstimateBase] = useState(null) // updated_at the edit form was loaded from
  const [editEstimateLines, setEditEstimateLines] = useState([])
  const [savingEstimateEdit, setSavingEstimateEdit] = useState(false)
  const [estimatorInnerTab, setEstimatorInnerTab] = useState('estimates')
  const [bidWorkspaceStep, setBidWorkspaceStep] = useState('plans')
  const [bidWorkspaceLoading, setBidWorkspaceLoading] = useState({})
  const [bidWorkspaceErrors, setBidWorkspaceErrors] = useState({})
  const [convertingEst, setConvertingEst] = useState(null)
  const [convertJobForm, setConvertJobForm] = useState({ job_number: '', start_date: '' })
  const [convertingJob, setConvertingJob] = useState(false)
  const [uploadingEstDoc, setUploadingEstDoc] = useState(null)
  const [estDocs, setEstDocs] = useState({})
  const [scopeItems, setScopeItems] = useState({})
  const [levelingEntries, setLevelingEntries] = useState({})
  const [addingScopeItem, setAddingScopeItem] = useState(null)
  const [newScopeItemForm, setNewScopeItemForm] = useState({ description: '', budget_amount: '', trade: '' })
  const [showScopeTemplate, setShowScopeTemplate] = useState(null)

  // Phase 4: Bid → Job handoff
  const [showCreateJobFor, setShowCreateJobFor] = useState(null)
  const [createJobFromBidForm, setCreateJobFromBidForm] = useState({ job_number: '', start_date: '', contract_value: '' })
  const [createJobFromBidError, setCreateJobFromBidError] = useState('')
  const [creatingJobFromBid, setCreatingJobFromBid] = useState(false)
  const [showScopeMatrix, setShowScopeMatrix] = useState(null)

  // Business Development state
  const [bdBidPackages, setBdBidPackages] = useState([])
  const [bdOpportunities, setBdOpportunities] = useState([])
  const [bdGoals, setBdGoals] = useState([])
  const [bdYear, setBdYear] = useState(new Date().getFullYear())
  const [bdFilterStage, setBdFilterStage] = useState('all')
  const [showAddBd, setShowAddBd] = useState(false)
  const [addBdForm, setAddBdForm] = useState({ project_name: '', client_name: '', stage: 'prospect', bid_amount: '', contract_value: '', bid_date: '', trade_type: '', notes: '' })
  const [savingBd, setSavingBd] = useState(false)
  const [expandedBd, setExpandedBd] = useState(null)
  const [editingBdId, setEditingBdId] = useState(null)
  const [editBdForm, setEditBdForm] = useState({})
  const [savingBdEdit, setSavingBdEdit] = useState(false)
  const [bdMsg, setBdMsg] = useState(null)
  const [bdGoalInput, setBdGoalInput] = useState('')
  const [savingBdGoal, setSavingBdGoal] = useState(false)
  const [bdLoaded, setBdLoaded] = useState(false)
  const [bdProfits, setBdProfits] = useState({})

  // Vehicles state (PM-only)
  const [vehicles, setVehicles] = useState([])
  const [vehiclesLoaded, setVehiclesLoaded] = useState(false)

  // Maintenance report state (Landon Moore only)
  const [mxReports, setMxReports] = useState([])
  const [mxForm, setMxForm] = useState({ report_date: '', equipment_name: '', current_hours: '', description: '' })
  const [mxPhotos, setMxPhotos] = useState([])
  const [mxPhotoUrls, setMxPhotoUrls] = useState({})
  const [uploadingMxPhoto, setUploadingMxPhoto] = useState(false)
  const [submittingMx, setSubmittingMx] = useState(false)
  const [sendingMxReport, setSendingMxReport] = useState(null)
  const [mxLoaded, setMxLoaded] = useState(false)
  const [showAddVehicle, setShowAddVehicle] = useState(false)
  const [vehicleForm, setVehicleForm] = useState({ name: '', make: '', model: '', year: '', vin: '', license_plate: '', color: '', assigned_to: '', notes: '' })
  const [savingVehicle, setSavingVehicle] = useState(false)
  const [vehicleMsg, setVehicleMsg] = useState(null)
  const [expandedVehicleId, setExpandedVehicleId] = useState(null)
  const [vehicleLogs, setVehicleLogs] = useState({})
  const [editingVehicleId, setEditingVehicleId] = useState(null)
  const [editVehicleForm, setEditVehicleForm] = useState({})
  const [savingVehicleEdit, setSavingVehicleEdit] = useState(false)
  const [apmVehicleLogForm, setApmVehicleLogForm] = useState({ log_type: 'Weekly Miles', mileage: '', notes: '', log_date: todayCentral() })
  const [loggingApmVehicle, setLoggingApmVehicle] = useState(false)
  const [apmVehicleLogMsg, setApmVehicleLogMsg] = useState(null)

  // Tools state (PM-only)
  const [tools, setTools] = useState([])
  const [toolsLoaded, setToolsLoaded] = useState(false)
  const [toolLogs, setToolLogs] = useState({})
  const [expandedToolId, setExpandedToolId] = useState(null)
  const [showAddTool, setShowAddTool] = useState(false)
  const [toolForm, setToolForm] = useState({ name: '', brand: '', model: '', serial_number: '', category: 'Power Tools', purchase_date: '', purchase_cost: '', condition: 'good', assigned_to: '', job_site: '', notes: '' })
  const [savingTool, setSavingTool] = useState(false)
  const [toolMsg, setToolMsg] = useState(null)
  const [editingToolId, setEditingToolId] = useState(null)
  const [editToolForm, setEditToolForm] = useState({})
  const [savingToolEdit, setSavingToolEdit] = useState(false)
  const [toolStatusFilter, setToolStatusFilter] = useState('all')
  const [toolCategoryFilter, setToolCategoryFilter] = useState('all')

  // Employees state (PM-only)
  const [employees, setEmployees] = useState([])
  const [empLoaded, setEmpLoaded] = useState(false)
  const [empAllocations, setEmpAllocations] = useState({}) // keyed by employee_id
  const [expandedEmpId, setExpandedEmpId] = useState(null)
  const [showAllocFormFor, setShowAllocFormFor] = useState(null)
  const [allocForm, setAllocForm] = useState({ job_id: '', allocation_type: 'profit', start_date: '', end_date: '', budget_line: '', budget_item_id: '', notes: '', percentage: 100 })
  const [savingAlloc, setSavingAlloc] = useState(false)
  const [allocBudgetItems, setAllocBudgetItems] = useState([])
  const [editingAllocBudget, setEditingAllocBudget] = useState(null) // { allocId, jobId, items: [] }
  const [showAddEmp, setShowAddEmp] = useState(false)
  const [empForm, setEmpForm] = useState({ name: '', title: '', type: 'w2', weekly_salary: '', weekly_truck: '', weekly_healthcare: '', weekly_taxes: '' })
  const [savingEmp, setSavingEmp] = useState(false)
  const [empMsg, setEmpMsg] = useState(null)
  const [editingEmpId, setEditingEmpId] = useState(null)
  const [editEmpForm, setEditEmpForm] = useState({})
  const [savingEmpEdit, setSavingEmpEdit] = useState(false)

  const [pipelineExportOpen, setPipelineExportOpen] = useState(false)
  const [pipelineExportStages, setPipelineExportStages] = useState({ lead: true, estimating: true, bid_out: true, negotiating: true, won: true, under_construction: true })
  const [subcontractModal, setSubcontractModal] = useState(null) // { pkg, sub }
  const [subcontractForm, setSubcontractForm] = useState({ contract_value: '', retainage_pct: '10', start_date: '', special_terms: '', description: '' })
  const [subcontractRowId, setSubcontractRowId] = useState(null)
  const [loadingSubcontractModal, setLoadingSubcontractModal] = useState(false)
  const [savingSubcontract, setSavingSubcontract] = useState(false)

  useEffect(() => {
    async function load() {
      inboundTabRef.current = tabFromSearch(window.location.search)
      inboundSubRef.current = estimatorSubFromSearch(window.location.search)
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { router.push('/login'); return }
      const { data: prof } = await supabase.from('profiles').select('*').eq('id', session.user.id).single()
      if (!prof) { router.push('/login'); return }
      if (prof.role === 'super') { router.push('/field'); return }
      if (prof.role === 'roofing_rep') { router.push('/sales?division=commercial_roofing'); return }
      if (prof.role === 'metal_rep') { router.push('/sales?division=metal_buildings'); return }
      if (!isPrincipal(prof.role) && prof.role !== 'pm' && prof.role !== 'apm' && prof.role !== 'admin') { router.push(homePathForRole(prof.role)); return }
      // Dev role switcher / preview is Owner (principal) only
      if (isPrincipal(prof.role)) localStorage.setItem('nvc_pm_session', '1')
      else if (!document.cookie.includes('nvc_preview_role=')) localStorage.removeItem('nvc_pm_session')
      const devRole = localStorage.getItem('nvc_dev_role')
      const effectiveProf = (devRole && isPrincipal(prof.role)) ? { ...prof, role: devRole } : prof
      setProfile(effectiveProf)
      // Load permission flags for this role so navGroups and feature gates use the DB values
      fetch(`/api/role-permissions?role=${effectiveProf.role}`, {
        headers: { Authorization: `Bearer ${session?.access_token}` },
      }).then(r => r.json()).then(d => {
        if (d.features) setUserPerms(new Set(d.features))
      }).catch(() => {})
      try {
        const stored = localStorage.getItem(`nvc_starred_jobs_${prof.id}`)
        if (stored) setStarredJobIds(new Set(JSON.parse(stored)))
      } catch {}
      // PM/APM: only their jobs (assignment OR pm_email). Principal/admin: every job.
      const jobIds = await myJobIds(effectiveProf.role, session)
      // null (Owner/admin: every job) also clears an older role's assignment list
      setAssignedJobIds(jobIds)
      scopedLoadRef.current = jobIds !== null
      await loadAll(jobIds)
      loadTeamData()
      loadLookaheadReview()
      loadDcQueue()
      // ?tab= is applied by the effect below once the role's nav items are known
      setLoading(false)
    }
    load()

    async function handleVisibilityChange() {
      if (document.visibilityState !== 'visible') return
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const { data: prof } = await supabase.from('profiles').select('role').eq('id', session.user.id).single()
      const devRole = localStorage.getItem('nvc_dev_role')
      const role = (devRole && isPrincipal(prof?.role)) ? devRole : prof?.role
      // PM/APM: refresh their job list. Owner/admin after a scoped (PM/APM) load:
      // drop the old assignment filter and load every job again.
      if (isJobLimited(role) || scopedLoadRef.current) {
        const jobIds = await myJobIds(role, session)
        setAssignedJobIds(jobIds)
        scopedLoadRef.current = jobIds !== null
        await loadAll(jobIds)
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [router])

  // Notifications badge: real unread count on load, every few minutes and on focus
  // (not only once the Notifications tab has been opened).
  useEffect(() => {
    if (!profile?.id) return
    loadPmNotifications()
    const t = setInterval(loadPmNotifications, 3 * 60 * 1000)
    const onFocus = () => loadPmNotifications()
    window.addEventListener('focus', onFocus)
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus) }
  }, [profile?.id])

  // Apply ?tab= once (checked against the role's nav), then keep the URL in step.
  // Invalid or not-allowed keys fall back to Overview (no loop: Overview is always allowed).
  useEffect(() => {
    if (loading || !profile) return
    const allowed = navKeysRef.current
    if (!allowed.length) return
    if (inboundTabRef.current !== null) {
      const t = resolveDashboardTab(inboundTabRef.current, allowed)
      inboundTabRef.current = null
      // ?sub= picks the Estimator inner tab (only when Estimator is the tab opened), then is dropped from the URL
      const sub = inboundSubRef.current
      inboundSubRef.current = null
      if (t === 'estimator' && sub) setEstimatorInnerTab(sub)
      const params = new URLSearchParams(window.location.search)
      params.delete('sub')
      const qs = params.toString()
      window.history.replaceState(window.history.state, '', dashboardUrlForTab({ pathname: window.location.pathname, search: qs ? '?' + qs : '', hash: window.location.hash }, t))
      if (t !== activeTab) { setActiveTabValue(t); return }
    }
    if (!allowed.includes(activeTab)) { popRef.current = true; setActiveTabValue('overview'); return }
    const want = dashboardUrlForTab(window.location, activeTab)
    const cur = window.location.pathname + window.location.search + window.location.hash
    if (want !== cur) {
      if (popRef.current) window.history.replaceState(window.history.state, '', want)
      else window.history.pushState(window.history.state, '', want)
    }
    popRef.current = false
  }, [loading, profile, activeTab, userPerms])

  useEffect(() => {
    function onPop() {
      const next = resolveDashboardTab(tabFromSearch(window.location.search), navKeysRef.current)
      if (next === activeTabRef.current) return
      if (scopeDirtyRef.current && !window.confirm('Discard unsaved scope changes?')) {
        window.history.pushState(window.history.state, '', dashboardUrlForTab(window.location, activeTabRef.current))
        return
      }
      setScopeDirty(false)
      popRef.current = true
      setActiveTabValue(next)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    if (activeTab === 'estimator') { loadEstimates(); loadBidPackages(assignedJobIds) }
    if (activeTab === 'nv-directory') loadTeamData()
    if (activeTab === 'bd' && !bdLoaded) loadBD()
    if (activeTab === 'employees' && !empLoaded) loadEmployees()
    if (activeTab === 'vehicles' && !vehiclesLoaded) loadVehicles()
    if (activeTab === 'tools' && !toolsLoaded) loadTools()
    if (activeTab === 'directory') loadDirRatings()
    if (activeTab === 'orders' && !ordersLoaded) loadOrders()
    if (activeTab === 'permissions') loadAllPermissions()
    if (activeTab === 'my-work' && !myWork && !myWorkLoading) loadMyWork()
    if (activeTab === 'notifications' && !pmNotifLoaded) loadPmNotifications()
    if (activeTab === 'maintenance' && !mxLoaded) { loadMxReports(); if (!vehiclesLoaded) loadVehicles() }
    if (activeTab === 'lookahead') { loadLookaheadReview(); if (!lookaheadThisWeek) loadLookaheadThisWeek() }
    if (activeTab === 'direct-costs') loadDcQueue()
  }, [activeTab])

  // Job ids for a PM/APM (lib/roles accessibleJobIds: assignment OR pm_email), else null = all jobs.
  async function myJobIds(role, session) {
    if (!isJobLimited(role)) return null
    const { ids } = await accessibleJobIds(supabase, { role, userId: session.user.id, email: session.user.email })
    return ids ? [...ids] : []
  }

  async function loadDcQueue() {
    try {
      const res = await authFetch('/api/direct-costs?status=pending')
      const json = await res.json()
      if (!res.ok) { setDcQueueMsg({ type: 'error', text: json.error || 'Could not load pending costs.' }); return }
      const list = Array.isArray(json.data) ? json.data : []
      setDcQueue(list)
      setDcBudgetLines(json.budget_lines && typeof json.budget_lines === 'object' ? json.budget_lines : {})
      // Drop selections, picks and highlights for costs that are no longer pending
      const stillPending = new Set(list.map(c => c.id))
      setDcSelected(prev => new Set([...prev].filter(id => stillPending.has(id))))
      setDcNeedLine(prev => new Set([...prev].filter(id => stillPending.has(id))))
      setDcPicks(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => stillPending.has(id))))
    } catch { setDcQueueMsg({ type: 'error', text: 'Could not load pending costs.' }) }
  }

  // Same endpoint and actions the job page uses (/api/dc-review)
  async function dcReview(action, id, extra = {}) {
    const r = await fetchJson(authFetch, '/api/dc-review', jsonInit('POST', { action, id, ...extra }))
    return r.ok ? { ok: true } : { error: r.error }
  }

  // Only costs that already have a line on their own job, or just got one picked, are sent.
  // The rest stay selected and highlighted so the approver can pick a line and retry.
  async function approveDcCosts(costs) {
    if (!costs.length) return
    const { ready, needLine, notAllowed } = splitForApproval(costs, dcPicks)
    const plural = n => `${n} cost${n !== 1 ? 's' : ''}`
    const skipNote = [
      needLine.length ? `Pick a budget line for ${plural(needLine.length)}.` : '',
      notAllowed.length ? `${plural(notAllowed.length)} skipped: you are not assigned to ${notAllowed.length === 1 ? 'that job' : 'those jobs'}.` : '',
    ].filter(Boolean).join(' ')
    setDcNeedLine(new Set(needLine.map(c => c.id)))
    if (!ready.length) { setDcQueueMsg({ type: 'error', text: skipNote }); return }

    const toSend = ready.map(r => r.cost)
    const total = queueTotal(toSend)
    const noReceipt = toSend.filter(c => !c.receipt_url).length
    const skipped = needLine.length + notAllowed.length
    const msg = costs.length === 1
      ? (noReceipt ? 'This cost has no receipt attached. Approve without one?' : null)
      : `Approve ${plural(toSend.length)} totaling ${fmtMoney(total)}?${noReceipt ? `\n\n${noReceipt} of them have no receipt attached.` : ''}${skipped ? `\n\n${plural(skipped)} will be skipped. ${skipNote}` : ''}`
    if (msg && !window.confirm(msg)) return
    setDcBusy(true); setDcQueueMsg(null)
    const results = await Promise.all(ready.map(({ cost: c, budget_item_id }) =>
      dcReview('approve', c.id, budget_item_id ? { budget_item_id } : {}).then(r => ({ c, ...r }))))
    const failed = results.filter(r => r.error)
    const done = results.length - failed.length
    const parts = [`${plural(done)} approved.`]
    if (failed.length) parts.push(`${failed.length} failed: ${failed.map(f => `${f.c.description || 'cost'} (${f.error})`).join('; ')}`)
    if (skipNote) parts.push(skipNote)
    setDcQueueMsg({ type: failed.length || skipped ? 'error' : 'success', text: parts.join(' ') })
    await loadDcQueue()
    setDcBusy(false)
  }

  async function rejectDcCost(c) {
    const rejection_reason = dcRejectNote.trim()
    if (!rejection_reason) return
    setDcBusy(true); setDcQueueMsg(null)
    const r = await dcReview('reject', c.id, { rejection_reason })
    if (r.error) setDcQueueMsg({ type: 'error', text: 'Reject failed: ' + r.error })
    else { setDcRejectingId(null); setDcRejectNote(''); setDcQueueMsg({ type: 'success', text: 'Cost rejected. The submitter has been notified.' }) }
    await loadDcQueue()
    setDcBusy(false)
  }

  async function loadLookaheadReview() {
    try {
      const res = await authFetch('/api/lookaheads?status=submitted&summary=1')
      if (!res.ok) return
      const { data } = await res.json()
      setLookaheadReview(Array.isArray(data) ? data : [])
    } catch {}
  }

  async function loadLookaheadThisWeek() {
    try {
      const res = await authFetch(`/api/lookaheads?week_start=${mondayOf(localToday())}&summary=1`)
      if (!res.ok) return
      const { data } = await res.json()
      setLookaheadThisWeek(Array.isArray(data) ? data : [])
    } catch { setLookaheadThisWeek([]) }
  }

  async function loadAllPermissions() {
    setPermsLoading(true)
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/role-permissions', { headers: { Authorization: `Bearer ${session?.access_token}` } })
    const data = await res.json()
    if (data.matrix) setRolePerms(data.matrix)
    setPermsLoading(false)
  }

  async function togglePermission(role, featureKey, currentEnabled) {
    const newVal = !currentEnabled
    setRolePerms(prev => ({ ...prev, [role]: { ...(prev?.[role] || {}), [featureKey]: newVal } }))
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/role-permissions', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${session?.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role, feature_key: featureKey, enabled: newVal }),
    })
    if (!res.ok) {
      setRolePerms(prev => ({ ...prev, [role]: { ...(prev?.[role] || {}), [featureKey]: currentEnabled } }))
    }
  }

  async function loadDirRatings() {
    const [{ data, error }, { data: companies }] = await Promise.all([
      supabase.from('sub_ratings').select('sub_id, quality, timeliness, communication, profiles!sub_ratings_sub_id_fkey(company_id, company_name, invite_email), jobs(job_number, project_name)'),
      supabase.from('companies').select('id, name'),
    ])
    if (error) { console.error('[loadDirRatings]', error.message); return }
    if (!data) return
    // Roll up by company (companyKey of the company's name), not by one person's email
    setDirRatings(rollupRatingsByCompany(data, companies, companyKey))
  }

  async function loadPmNotifications() {
    try {
      const res = await authFetch('/api/notifications')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setPmNotifications(Array.isArray(data?.notifications) ? data.notifications : [])
      setPmNotifUnread(data?.unread || 0)
      setPmNotifLoaded(true)
    } catch { setPmNotifLoaded(true) }
  }

  async function markPmNotifRead(id) {
    await authFetch('/api/notifications', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    setPmNotifications(prev => prev.map(n => n.id === id ? { ...n, read_at: new Date().toISOString() } : n))
    setPmNotifUnread(prev => Math.max(0, prev - 1))
  }

  async function markAllPmNotifRead() {
    await authFetch('/api/notifications', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mark_all_read: true }) })
    setPmNotifications(prev => prev.map(n => ({ ...n, read_at: n.read_at || new Date().toISOString() })))
    setPmNotifUnread(0)
  }

  async function loadMyWork() {
    setMyWorkLoading(true)
    try {
      const res = await authFetch('/api/my-work')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setMyWork({
        rfis:        Array.isArray(data?.rfis)        ? data.rfis        : [],
        billing:     Array.isArray(data?.billing)     ? data.billing     : [],
        actionItems: Array.isArray(data?.actionItems) ? data.actionItems : [],
        milestones:  Array.isArray(data?.milestones)  ? data.milestones  : [],
      })
    } catch (e) {
      setMyWork({ error: e.message, rfis: [], billing: [], actionItems: [], milestones: [] })
    } finally {
      setMyWorkLoading(false)
    }
  }

  async function loadOrders() {
    const [ordersRes, tplRes] = await Promise.all([
      fetch('/api/orders?all=1'),
      fetch('/api/order-templates'),
    ])
    const { data: ords } = await ordersRes.json()
    const { data: tpls } = await tplRes.json()
    setOrders(ords || [])
    setOrderTemplates(tpls || [])
    setOrdersLoaded(true)
  }

  async function saveOrder(e) {
    e.preventDefault()
    setSavingOrder(true)
    try {
      const res = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(newOrderForm) })
      const { data, error: err } = await res.json()
      if (err) { alert(err); return }
      setOrders(prev => [data, ...prev])
      setNewOrderForm({ job_id: '', vendor: '', description: '', quantity: '1', unit: 'each', amount: '', po_number: '', tracking_number: '', carrier: 'UPS', status: 'ordered', ordered_at: todayCentral(), notes: '' })
      setShowNewOrder(false)
    } finally {
      setSavingOrder(false)
    }
  }

  async function updateOrderStatus(id, status) {
    setUpdatingOrderId(id)
    const res = await fetch('/api/orders', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, status }) })
    const { data } = await res.json()
    if (data) setOrders(prev => prev.map(o => o.id === id ? { ...o, ...data } : o))
    setUpdatingOrderId(null)
  }

  async function deleteOrder(id) {
    if (!confirm('Delete this order?')) return
    await fetch('/api/orders', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    setOrders(prev => prev.filter(o => o.id !== id))
  }

  async function saveTemplate(e) {
    e.preventDefault()
    setSavingTemplate(true)
    try {
      const res = await fetch('/api/order-templates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...newTplForm, items: newTplItems, created_by: profile?.id }) })
      const { data, error: err } = await res.json()
      if (err) { alert(err); return }
      setOrderTemplates(prev => [...prev, data])
      setNewTplForm({ name: '', description: '' })
      setNewTplItems([{ item_name: '', category: '', default_qty: '1', unit: 'each' }])
      setShowNewTemplate(false)
    } finally {
      setSavingTemplate(false)
    }
  }

  async function deleteTemplate(id) {
    if (!confirm('Delete this template and all its items?')) return
    await fetch('/api/order-templates', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    setOrderTemplates(prev => prev.filter(t => t.id !== id))
    if (expandedTpl === id) setExpandedTpl(null)
  }

  function toggleStar(jobId) {
    setStarredJobIds(prev => {
      const next = new Set(prev)
      if (next.has(jobId)) next.delete(jobId); else next.add(jobId)
      try { localStorage.setItem(`nvc_starred_jobs_${profile?.id}`, JSON.stringify([...next])) } catch {}
      return next
    })
  }

  async function loadAll(jobIds = null) {
    const ids = jobIds !== undefined ? jobIds : assignedJobIds
    let billingQ = supabase.from('billing_submissions').select('*, jobs(job_number, project_name)').order('submitted_at', { ascending: false })
    // prompt115: role-preview seed jobs never load on the dashboard (column is NOT NULL DEFAULT false)
    // prompt122: nor the test/QA allowlist (TEST-QA-1013 is is_preview_data=false)
    let jobsQ = supabase.from('jobs').select('*').eq('is_preview_data', false).not('id', 'in', HIDDEN_TEST_JOB_IDS_IN).order('project_name', { ascending: true })
    let asgnQ = supabase.from('job_assignments').select('*, jobs(job_number, project_name)').order('invited_at', { ascending: false })
    if (ids !== null && ids.length > 0) {
      billingQ = billingQ.in('job_id', ids)
      jobsQ = jobsQ.in('id', ids)
      asgnQ = asgnQ.in('job_id', ids)
    } else if (ids !== null && ids.length === 0) {
      setSubmissions([]); setJobs([]); setAssignments([])
      const [{ data: dir, error: dirErr1 }, { data: cos }, membersRes1] = await Promise.all([
        supabase.from('sub_directory').select('*').order('company_name'),
        supabase.from('companies').select('*'),
        authFetch('/api/company-members').then(r => r.json()),
      ])
      setDirectory(dir || []); setCompaniesData(cos || []); setSubProfiles(membersRes1.members || [])
      if (dirErr1) console.warn('sub_directory load failed:', dirErr1.message || dirErr1); else setDirectoryLoaded(true)
      return
    }
    const { data: subs } = await billingQ
    setSubmissions(subs || [])
    const { data: jobList, error: jobsErr } = await jobsQ
    setJobsLoadError(jobsErr ? jobsErr.message : '')
    setJobs((jobList || []).filter(j => !isHiddenJob(j)))
    if (jobList?.length) loadCoverUrls(jobList)
    loadResidentialStats(jobList || [])
    loadCommercialCoDays(jobList || [])
    const { data: asgn } = await asgnQ
    setAssignments(asgn || [])
    const [{ data: dir, error: dirErr2 }, { data: cos }, membersRes2] = await Promise.all([
      supabase.from('sub_directory').select('*').order('company_name'),
      supabase.from('companies').select('*'),
      authFetch('/api/company-members').then(r => r.json()),
    ])
    setDirectory(dir || []); setCompaniesData(cos || []); setSubProfiles(membersRes2.members || [])
    if (dirErr2) console.warn('sub_directory load failed:', dirErr2.message || dirErr2); else setDirectoryLoaded(true)
  }

  // Commercial COI warning before approving a sub billing (warning only, Cancel = no write).
  // Residential jobs are skipped. Directory not loaded yet → fetch it once; still failing → no confirm.
  async function confirmBillingCoiApprove(jobId, companyName) {
    const job = jobs.find(j => j.id === jobId)
    if (job && isResidentialJob(job)) return true
    let rows = directoryLoaded ? directory : null
    if (!rows) {
      try {
        const { data, error } = await supabase.from('sub_directory').select('*').order('company_name')
        if (error) console.warn('sub_directory load failed:', error.message || error)
        else { rows = data || []; setDirectory(rows); setDirectoryLoaded(true) }
      } catch (e) { console.warn('sub_directory load failed:', e?.message || e) }
    }
    return confirmCoiForCompany(rows, companyName, 'approve')
  }

  // Commercial completion badge (prompt 71): approved owner-CO days_added for the active
  // commercial jobs that have a contract completion date, in one query. Before migration
  // 069 no job has the date (no query); if days_added is missing, every CO counts 0 days.
  async function loadCommercialCoDays(jobList) {
    const ids = jobList.filter(j => !isResidentialJob(j) && inActiveJobList(j) && j.contract_completion_date).map(j => j.id)
    if (!ids.length) { setCoDaysByJob({}); return }
    const { data, error } = await supabase.from('prime_change_orders').select('job_id, days_added, status').in('job_id', ids).eq('status', 'approved')
    if (error) { setCoDaysByJob({}); return }
    const byJob = {}
    for (const c of data || []) if (c.status === 'approved') byJob[c.job_id] = (byJob[c.job_id] || 0) + (Math.trunc(Number(c.days_added || 0)) || 0)
    setCoDaysByJob(byJob)
  }

  // Active commercial job → null | { kind: 'due'|'today'|'overdue', label } (≤ 14 days).
  const jobCompletionFlag = j => {
    if (isResidentialJob(j) || !inActiveJobList(j) || !j.contract_completion_date) return null
    return completionFlag(daysLeftFromToday(currentCompletionDate(j.contract_completion_date, coDaysByJob[j.id] || 0)))
  }
  // Prompt 117: outline chips. overdue = alert; due / today = warning.
  const completionBadgeStyle = f => chipStyle(f.kind === 'overdue' ? 'alert' : 'warning')

  async function loadCoverUrls(jobList) {
    const withCovers = (jobList || []).filter(j => j.cover_image_path)
    if (!withCovers.length) return
    const paths = withCovers.map(j => j.cover_image_path)
    const { data } = await supabase.storage.from('daily-report-photos').createSignedUrls(paths, 7200)
    if (data) {
      const urls = {}
      data.forEach(d => {
        if (d.signedUrl) { const job = withCovers.find(jj => jj.cover_image_path === d.path); if (job) urls[job.id] = d.signedUrl }
      })
      setCoverUrls(prev => ({ ...prev, ...urls }))
    }
  }

  // Residential cards: owner/lender draws and approved homeowner COs for every
  // residential job in two queries (no per-job requests). amount_funded is the
  // PROPOSED 046 column; before it exists funded cash is "unknown", never assumed.
  async function loadResidentialStats(jobList) {
    const ids = jobList.filter(isResidentialJob).map(j => j.id)
    if (!ids.length) { setResDraws({ byJob: {}, unknownFields: false, error: '' }); setResPrimeCOs({}); return }
    let unknownFields = false
    let { data: draws, error } = await supabase.from('res_owner_draws').select('job_id, status, amount_requested, amount_funded').in('job_id', ids)
    if (error && /amount_funded|does not exist|schema cache/i.test(error.message || '')) {
      unknownFields = true
      ;({ data: draws, error } = await supabase.from('res_owner_draws').select('job_id, status, amount_requested').in('job_id', ids))
    }
    const byJob = {}
    for (const d of draws || []) (byJob[d.job_id] ||= []).push(d)
    setResDraws({ byJob, unknownFields, error: error ? error.message : '' })
    const { data: cos } = await supabase.from('prime_change_orders').select('job_id, amount, status').in('job_id', ids).eq('status', 'approved')
    const coByJob = {}
    for (const c of cos || []) coByJob[c.job_id] = (coByJob[c.job_id] || 0) + Number(c.amount || 0)
    setResPrimeCOs(coByJob)
  }

  async function compressForCover(file) {
    return new Promise(resolve => {
      const img = new Image()
      const url = URL.createObjectURL(file)
      img.onload = () => {
        URL.revokeObjectURL(url)
        const MAX = 1200
        const scale = Math.min(1, MAX / Math.max(img.width, img.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
        canvas.toBlob(blob => resolve(blob || file), 'image/jpeg', 0.82)
      }
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file) }
      img.src = url
    })
  }

  async function openCoverPicker(job) {
    setCoverPickerJob(job)
    setCoverPickerLoading(true)
    setCoverPickerPhotos([])
    setCoverPickerPhotoUrls({})
    setCoverMsg('')
    const { data } = await supabase.from('job_photos').select('*').eq('job_id', job.id).order('taken_at', { ascending: false }).limit(24)
    // Rows without a storage_path (old residential uploads) can't be shown; skip them.
    const photos = (data || []).filter(p => typeof p.storage_path === 'string' && p.storage_path)
    setCoverPickerPhotos(photos)
    if (photos.length) {
      const thumbs = photos.map(p => p.storage_path.replace(/\.jpg$/i, '_thumb.jpg'))
      const { data: signed } = await supabase.storage.from('daily-report-photos').createSignedUrls([...thumbs, ...photos.map(p => p.storage_path)], 3600)
      if (signed) { const m = {}; signed.forEach(s => { if (s.signedUrl) m[s.path] = s.signedUrl }); setCoverPickerPhotoUrls(m) }
    }
    setCoverPickerLoading(false)
  }

  async function saveCover(jobId, storagePath) {
    await supabase.from('jobs').update({ cover_image_path: storagePath }).eq('id', jobId)
    setJobs(prev => prev.map(j => j.id === jobId ? { ...j, cover_image_path: storagePath } : j))
    const { data } = await supabase.storage.from('daily-report-photos').createSignedUrl(storagePath, 7200)
    if (data?.signedUrl) setCoverUrls(prev => ({ ...prev, [jobId]: data.signedUrl }))
    setCoverPickerJob(null)
    setCoverMsg('')
  }

  async function uploadCover(file, jobId) {
    // No portal size cap: the image is compressed in the browser and goes straight to Storage.
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setCoverMsg('Unsupported type. Use JPEG, PNG, or WebP.'); return }
    setUploadingCover(true)
    setCoverMsg('')
    try {
      const compressed = await compressForCover(file)
      const path = `covers/${jobId}/${Date.now()}.jpg`
      const { error } = await supabase.storage.from('daily-report-photos').upload(path, compressed, { contentType: 'image/jpeg' })
      if (error) { setCoverMsg('Upload failed: ' + error.message); setUploadingCover(false); return }
      await saveCover(jobId, path)
    } catch (e) { setCoverMsg('Upload error: ' + (e.message || 'Unknown error')) }
    setUploadingCover(false)
  }

  async function removeCover(jobId) {
    await supabase.from('jobs').update({ cover_image_path: null }).eq('id', jobId)
    setJobs(prev => prev.map(j => j.id === jobId ? { ...j, cover_image_path: null } : j))
    setCoverUrls(prev => { const u = { ...prev }; delete u[jobId]; return u })
    setCoverPickerJob(null)
  }

  // Approve / reject through /api/billing-entry so the status check, change log,
  // in-app notification and the email to the sub (real recipient looked up server side) all run.
  // Approving also sends the lien waiver there.
  async function updateStatus(sub, status, rejectionReason = '') {
    if (status === 'rejected' && !String(rejectionReason || '').trim()) { alert('Enter a rejection reason for the sub.'); return }
    if (status === 'approved') {
      if (!(await confirmBillingCoiApprove(sub.job_id, sub.company_name))) return
      const dupMatches = findDuplicateBillings(submissions)[sub.id]
      if (dupMatches?.length && !window.confirm(`This billing looks like a possible duplicate of:\n${duplicateTooltip(dupMatches, submissions)}\n\nApprove anyway?`)) return
    }
    const r = await fetchJson(authFetch, '/api/billing-entry', jsonInit('PATCH', {
      id: sub.id,
      status,
      reviewed_at: new Date().toISOString(),
      ...(status === 'rejected' ? { rejection_reason: String(rejectionReason).trim() } : {}),
      email_sub: true,
    }))
    if (!r.ok) { alert(`Could not mark billing ${status}: ` + r.error); return }
    const out = r.data || {}
    // Approving sends the lien waiver server side (billing-entry), so no second request here.
    if (out.emailError) alert(`Billing ${status}, but the email to the sub was not sent: ${out.emailError}`)
    if (out.waiverError) alert(`Billing approved, but the lien waiver was not sent: ${out.waiverError}`)
    setRejectingSubId(null)
    setRejectionReasonDraft('')
    await loadAll()
    setExpanded(null)
  }

  async function addSubManually(e) {
    e.preventDefault()
    setAddingSubManual(true)
    setAddSubManualError('')
    const res = await authFetch('/api/sub-docs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'insert', ...newSubManual }),
    })
    const data = await res.json()
    if (!data.ok) {
      setAddSubManualError(data.error || 'Failed to add company')
      setAddingSubManual(false)
      return
    }
    // Send invite if email provided
    if (newSubManual.email) {
      authFetch('/api/invite-sub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ directory_id: data.id, company_id: data.company_id }),
      })
    }
    setShowAddSubManual(false)
    setNewSubManual({ company_name: '', contact_name: '', email: '', phone: '', address: '', trade: '', license_number: '', coi_expiration: '' })
    setAddSubManualError('')
    await loadAll()
    setAddingSubManual(false)
  }

  async function loadBidPackages(jobIds = null) {
    const { data: { session } } = await supabase.auth.getSession()
    if (profile?.role === 'apm') {
      // Server-filtered: only packages this APM is listed on (APM Access).
      const res = await fetch('/api/bid-packages', { headers: { 'Authorization': `Bearer ${session?.access_token}` } })
      const out = await res.json().catch(() => ({}))
      setBidPackages(res.ok ? (out.packages || []) : [])
      return
    }
    const ids = jobIds !== undefined ? jobIds : assignedJobIds
    let q = supabase.from('bid_packages').select('*').order('created_at', { ascending: false })
    // PM: packages on their jobs, plus packages not tied to a job yet (pre-award bids)
    if (ids !== null && ids.length > 0) q = q.or(`job_id.is.null,job_id.in.(${ids.join(',')})`)
    else if (ids !== null && ids.length === 0) q = q.is('job_id', null)
    const { data } = await q
    setBidPackages(data || [])
  }

  async function loadBidDetail(bidId) {
    setBidWorkspaceLoading(prev => ({ ...prev, [bidId]: true }))
    setBidWorkspaceErrors(prev => ({ ...prev, [bidId]: '' }))
    try {
      const results = await Promise.all([
        supabase.from('bid_plans').select('*').eq('bid_package_id', bidId).order('uploaded_at'),
        supabase.from('bid_invitations').select('*').eq('bid_package_id', bidId).order('sent_at'),
        supabase.from('bid_submissions').select('*').eq('bid_package_id', bidId).order('submitted_at'),
      ])
      const failure = results.find(r => r.error)
      if (failure) throw failure.error
      setBidDetails(prev => ({ ...prev, [bidId]: { plans: results[0].data || [], invitations: results[1].data || [], submissions: results[2].data || [] } }))
    } catch (error) {
      setBidWorkspaceErrors(prev => ({ ...prev, [bidId]: 'Could not load package details. Please try again.' }))
    } finally { setBidWorkspaceLoading(prev => ({ ...prev, [bidId]: false })) }
  }

  async function toggleEstimateAccess(estId, userId) {
    const est = estimates.find(e => e.id === estId)
    const current = est?.allowed_users || []
    const updated = current.includes(userId) ? current.filter(id => id !== userId) : [...current, userId]
    await supabase.from('estimates').update({ allowed_users: updated }).eq('id', estId)
    setEstimates(prev => prev.map(e => e.id === estId ? { ...e, allowed_users: updated } : e))
  }

  async function toggleBidAccess(bidId, userId) {
    const pkg = bidPackages.find(b => b.id === bidId)
    const current = pkg?.allowed_users || []
    const updated = current.includes(userId) ? current.filter(id => id !== userId) : [...current, userId]
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/bid-packages', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` }, body: JSON.stringify({ id: bidId, allowed_users: updated }) })
    if (!res.ok) { const out = await res.json().catch(() => ({})); alert('APM Access was not changed: ' + (out.error || `HTTP ${res.status}`)); return }
    setBidPackages(prev => prev.map(b => b.id === bidId ? { ...b, allowed_users: updated } : b))
  }

  async function createBidPackage(e) {
    e.preventDefault()
    setCreatingBid(true)
    setCreateBidError('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/bid-packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
        body: JSON.stringify(bidForm),
      })
      const json = await res.json()
      if (!res.ok) {
        setCreateBidError(json.error || 'Failed to create package')
      } else {
        setShowCreateBid(false)
        setCreateBidError('')
        setBidForm({ title: '', description: '', scope_of_work: '', due_date: '', job_id: '', project_address: '', owner_name: '', insurance_req: '', bid_instructions: '' })
        await loadBidPackages()
        if (bdLoaded) loadBD()
      }
    } catch (err) {
      setCreateBidError(err.message || 'Unexpected error — check console')
    }
    setCreatingBid(false)
  }

  async function uploadPlan(bidId, file) {
    setUploadingPlanFor(bidId)
    const path = `${bidId}/${Date.now()}-${file.name}`
    // Get signed upload URL via service role
    const urlRes = await fetchJson(fetch, '/api/bid-plan', jsonInit('POST', { action: 'upload-url', path }))
    if (!urlRes.ok || !urlRes.data?.signedUrl) { alert('Upload error: ' + (urlRes.ok ? 'no upload link returned' : urlRes.error)); setUploadingPlanFor(null); return }
    // Upload directly to signed URL
    const uploadRes = await putToSignedUrl(fetch, urlRes.data.signedUrl, file)
    if (!uploadRes.ok) { alert(uploadRes.error + ' Please try again.'); setUploadingPlanFor(null); return }
    // Insert record
    const insertRes = await fetchJson(fetch, '/api/bid-plan', jsonInit('POST', { action: 'insert', bid_package_id: bidId, file_name: file.name, storage_path: path }))
    if (!insertRes.ok) { alert('Upload error: ' + insertRes.error); setUploadingPlanFor(null); return }
    await loadBidDetail(bidId)
    setUploadingPlanFor(null)
  }

  async function openPlan(storagePath) {
    const res = await fetch('/api/bid-plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'signed-url', path: storagePath }) })
    const data = await res.json()
    if (data.url) window.open(data.url, '_blank')
  }

  async function deletePlan(plan, bidId) {
    if (!window.confirm(`Delete "${plan.file_name}"? This cannot be undone.`)) return
    await fetch('/api/bid-plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', path: plan.storage_path }) })
    await loadBidDetail(bidId)
  }

  async function uninviteSub(invitationId, bidId) {
    await supabase.from('bid_invitations').delete().eq('id', invitationId)
    await loadBidDetail(bidId)
  }

  async function inviteSubs(bidId, pkg) {
    if (selectedEmails.length === 0) return
    setSendingInvites(true)

    // Fetch plans and generate 30-day signed URLs for email download links
    const { data: pkgPlans } = await supabase.from('bid_plans').select('*').eq('bid_package_id', bidId).order('uploaded_at')
    let planSignedUrls = {}
    if (pkgPlans?.length > 0) {
      const bulkRes = await fetch('/api/bid-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'bulk-signed-urls', paths: pkgPlans.map(p => p.storage_path), expiry: 2592000 }),
      })
      if (bulkRes.ok) {
        const { urls } = await bulkRes.json()
        planSignedUrls = urls || {}
      }
    }
    const plansHtml = pkgPlans?.length > 0 ? `
      <div style="background:#111;border:1px solid #1e3a1e;border-left:3px solid #22c55e;border-radius:6px;padding:14px 16px;margin:16px 0">
        <p style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#22c55e;margin:0 0 10px">Project Plans &amp; Documents</p>
        ${pkgPlans.map(plan => {
          const url = planSignedUrls[plan.storage_path]
          return url
            ? `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #1a1a1a">
                <span style="font-size:13px;color:#ccc">📄 ${plan.file_name}</span>
                <a href="${url}" style="display:inline-block;padding:5px 14px;background:#1a3a1a;color:#4ade80;text-decoration:none;border-radius:4px;font-size:12px;font-weight:600;border:1px solid #1e4a1e">Download</a>
              </div>`
            : `<div style="padding:8px 0;border-bottom:1px solid #1a1a1a"><span style="font-size:13px;color:#ccc">📄 ${plan.file_name}</span></div>`
        }).join('')}
        <p style="font-size:11px;color:#444;margin:8px 0 0">Download links expire in 30 days. Log in to the portal to access plans at any time.</p>
      </div>` : ''

    // Build full send list: selected sub_directory emails + estimator portal users for those companies
    const allEmails = new Set(selectedEmails.map(e => e.toLowerCase()))
    for (const email of selectedEmails) {
      const sub = directory.find(d => d.email?.toLowerCase() === email.toLowerCase())
      if (!sub) continue
      const company = companyFor(sub)
      const estimators = subProfiles.filter(p =>
        p.role === 'sub_estimator' &&
        ((company && p.company_id === company.id) || p.company_name?.toLowerCase().trim() === sub.company_name?.toLowerCase().trim())
      )
      estimators.forEach(p => { if (p.invite_email) allEmails.add(p.invite_email.toLowerCase()) })
    }
    for (const email of allEmails) {
      await supabase.from('bid_invitations').upsert({ bid_package_id: bidId, sub_email: email }, { onConflict: 'bid_package_id,sub_email' })
      const pkgScopeItems = scopeItems[bidId] || []
      const byTrade = {}
      pkgScopeItems.forEach(item => { const t = item.trade || 'General'; if (!byTrade[t]) byTrade[t] = []; byTrade[t].push(item) })
      const dueStr = pkg.due_date ? new Date(pkg.due_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : null
      const scopeTableHtml = pkgScopeItems.length > 0 ? `
        <div style="margin:20px 0">
          <p style="font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#e8590c;margin:0 0 10px">Scope Items — Confirm Coverage in Your Bid</p>
          ${Object.entries(byTrade).map(([trade, tItems]) => `
            <p style="font-size:10px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#888;margin:12px 0 4px;border-bottom:1px solid #222;padding-bottom:4px">${trade}</p>
            ${tItems.map((item, i) => `<p style="font-size:13px;color:#ccc;margin:4px 0;padding-left:12px">${i + 1}. ${item.description}</p>`).join('')}
          `).join('')}
        </div>` : ''
      sendEmail(email, `Invitation to Bid — ${pkg.title}`,
        emailWrap(`
          <p style="font-size:11px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:#e8590c;margin:0 0 8px">Invitation to Bid</p>
          <h2 style="color:#f1f1f1;margin:0 0 6px;font-size:20px">${pkg.title}</h2>
          ${pkg.project_address ? `<p style="color:#555;font-size:12px;margin:0 0 16px">${pkg.project_address}</p>` : ''}
          ${dueStr ? `<div style="background:#1a0800;border:1px solid #3a1a00;border-left:3px solid #e8590c;border-radius:4px;padding:14px 18px;margin:16px 0">
            <p style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#e8590c;margin:0 0 4px">Bids Due</p>
            <p style="font-size:18px;font-weight:900;color:#fff;margin:0">${dueStr}</p>
            <p style="font-size:11px;color:#888;margin:4px 0 0">Late submissions will not be accepted</p>
          </div>` : ''}
          ${pkg.scope_of_work ? `<div style="background:#111;border:1px solid #222;border-radius:6px;padding:14px 16px;margin:16px 0">
            <p style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#888;margin:0 0 6px">Scope Narrative</p>
            <p style="color:#aaa;font-size:13px;line-height:1.7;margin:0;white-space:pre-wrap">${pkg.scope_of_work}</p>
          </div>` : ''}
          ${scopeTableHtml}
          ${plansHtml}
          ${pkg.insurance_req ? `<div style="background:#111;border:1px solid #222;border-radius:6px;padding:14px 16px;margin:16px 0">
            <p style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#888;margin:0 0 6px">Insurance &amp; Bonding Requirements</p>
            <p style="color:#aaa;font-size:13px;line-height:1.7;margin:0;white-space:pre-wrap">${pkg.insurance_req}</p>
          </div>` : ''}
          <p style="color:#888;font-size:13px;margin:20px 0 8px;line-height:1.6">Log in to the NV Construction sub portal to view plans and submit your bid. All questions and clarifications must be submitted through the portal.</p>
          <a href="${getSiteUrl()}/submit" style="display:inline-block;padding:12px 28px;background:#e8590c;color:#fff;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px;letter-spacing:1px">Submit Bid in Portal →</a>
          <p style="color:#444;font-size:11px;margin-top:20px;line-height:1.7">This invitation is confidential and intended solely for invited bidders. NV Construction reserves the right to reject any or all bids.</p>
        `)
      )
    }
    setShowInviteFor(null)
    setSelectedEmails([])
    await loadBidDetail(bidId)
    setSendingInvites(false)
  }

  async function sendQuickInvite(bidId, pkg) {
    const email = (quickInviteEmail[bidId] || '').trim().toLowerCase()
    if (!email || !email.includes('@')) return
    setQuickInviteSending(bidId)
    const siteUrl = getSiteUrl()
    await supabase.from('bid_invitations').upsert({ bid_package_id: bidId, sub_email: email }, { onConflict: 'bid_package_id,sub_email' })
    sendEmail(email, `You're invited to bid — ${pkg.title}`,
      emailWrap(`
        <h2 style="color:#f1f1f1;margin:0 0 1rem">Bid invitation</h2>
        <p style="color:#aaa">NV Construction has invited you to submit a bid for <strong style="color:#f1f1f1">${pkg.title}</strong>.</p>
        ${pkg.due_date ? `<p style="color:#888;font-size:13px">Bids due: <strong style="color:#f1f1f1">${new Date(pkg.due_date + 'T00:00:00').toLocaleDateString()}</strong></p>` : ''}
        ${pkg.scope_of_work ? `<div style="background:#111;border:1px solid #222;border-radius:8px;padding:1rem;margin:1rem 0"><p style="color:#888;font-size:11px;text-transform:uppercase;letter-spacing:1px;margin:0 0 6px">Scope of work</p><p style="color:#aaa;font-size:13px;line-height:1.6;margin:0">${pkg.scope_of_work}</p></div>` : ''}
        <p style="color:#aaa;margin:1rem 0">To view the plans and submit your bid, you'll need to add yourself to our subcontractor directory first. It only takes a minute:</p>
        <a href="${siteUrl}/apply" style="display:inline-block;padding:12px 28px;background:#e8590c;color:#fff;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;letter-spacing:1px">Register &amp; View Plans</a>
        <p style="color:#555;font-size:12px;margin-top:1.25rem">Once you're registered and approved you'll have access to the plans and can submit your bid through our sub portal.</p>
      `)
    )
    setQuickInviteMsg(prev => ({ ...prev, [bidId]: `Invite sent to ${email}` }))
    setQuickInviteEmail(prev => ({ ...prev, [bidId]: '' }))
    setTimeout(() => setQuickInviteMsg(prev => { const n = { ...prev }; delete n[bidId]; return n }), 5000)
    await loadBidDetail(bidId)
    setQuickInviteSending(null)
  }

  async function awardBid(submission, bidId) {
    if (!window.confirm(`Award this bid to ${submission.company_name} for $${Number(submission.amount).toLocaleString()}?`)) return
    const { data: { session } } = await supabase.auth.getSession()
    await supabase.from('bid_submissions').update({ status: 'awarded' }).eq('id', submission.id)
    await supabase.from('bid_submissions').update({ status: 'rejected' }).eq('bid_package_id', bidId).neq('id', submission.id)
    await fetch('/api/bid-packages', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` }, body: JSON.stringify({ id: bidId, status: 'awarded' }) })
    const pkg = bidPackages.find(p => p.id === bidId)
    if (submission.sub_email) {
      sendEmail(submission.sub_email, `Your bid has been awarded — ${pkg?.title || 'Bid Package'}`,
        emailWrap(`
          <h2 style="color:#4ade80;margin:0 0 1rem">Congratulations!</h2>
          <p style="color:#aaa">Your bid of <strong style="color:#f1f1f1">$${Number(submission.amount).toLocaleString()}</strong> for <strong style="color:#f1f1f1">${pkg?.title || 'Bid Package'}</strong> has been awarded.</p>
          <p style="color:#888;font-size:13px">NV Construction will be in touch with next steps.</p>
        `)
      )
    }
    await loadBidPackages()
    await loadBidDetail(bidId)
  }

  async function submitManualBid(pkgId) {
    if (!manualBidForm.company_name || !manualBidForm.amount) return
    setSubmittingManualBid(true)
    let doc_url = null
    if (manualBidFile) {
      const path = `${pkgId}/manual-${Date.now()}-${manualBidFile.name}`
      const { error: upErr } = await supabase.storage.from('bid-docs').upload(path, manualBidFile)
      if (!upErr) doc_url = path
    }
    await supabase.from('bid_submissions').insert({
      bid_package_id: pkgId,
      sub_id: null,
      sub_email: manualBidForm.company_name,
      company_name: manualBidForm.company_name,
      amount: parseFloat(manualBidForm.amount),
      notes: manualBidForm.notes || null,
      doc_url,
    })
    setManualBidForm({ company_name: '', amount: '', notes: '' })
    setManualBidFile(null)
    setShowManualBidFor(null)
    setSubmittingManualBid(false)
    await loadBidDetail(pkgId)
  }

  async function setBidStatus(bidId, status) {
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetchJson(fetch, '/api/bid-packages', jsonInit('PATCH', { id: bidId, status }, { headers: { 'Authorization': `Bearer ${session?.access_token}` } }))
    if (!res.ok) { alert('Could not update bid status: ' + res.error); return }
    await loadBidPackages()
  }

  async function deleteBidPackage(bidId) {
    if (!window.confirm('Delete this bid package and all its plans and bids?')) return
    const { data: { session } } = await supabase.auth.getSession()
    await fetch('/api/bid-packages', { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` }, body: JSON.stringify({ id: bidId }) })
    setExpandedBid(null)
    await loadBidPackages()
  }

  async function saveBidDueDate(bidId) {
    const { data: { session } } = await supabase.auth.getSession()
    await fetch('/api/bid-packages', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` }, body: JSON.stringify({ id: bidId, due_date: editBidDueDate || null }) })
    setBidPackages(prev => prev.map(p => p.id === bidId ? { ...p, due_date: editBidDueDate || null } : p))
    setEditingBidId(null)
  }

  async function saveBillingEdit() {
    const savedForCoi = submissions.find(x => x.id === editingBilling)
    if (editBillingForm.status === 'approved' && savedForCoi?.status !== 'approved'
      && !(await confirmBillingCoiApprove(savedForCoi?.job_id, editBillingForm.company_name || savedForCoi?.company_name))) return
    const now = new Date().toISOString()
    const patchData = {
      id: editingBilling,
      company_name: editBillingForm.company_name,
      contact_name: editBillingForm.contact_name || null,
      contact_info: editBillingForm.contact_info || null,
      pct_complete: editBillingForm.pct_complete !== '' ? parseFloat(editBillingForm.pct_complete) : null,
      work_description: editBillingForm.work_description || null,
      status: editBillingForm.status,
      reviewed_at: editBillingForm.status !== 'pending' ? now : null,
    }
    // A new file goes straight to Storage; none keeps the saved one. A failed save keeps the
    // editor open (form + file) and shows why.
    const r = await uploadThenSend({
      fetchFn: authFetch, putFn: fetch, file: editBillingFile, target: 'billing-doc',
      context: { job_id: savedForCoi?.job_id, record_id: editingBilling },
      send: attachment => fetchJson(authFetch, '/api/billing-entry', jsonInit('PATCH', attachment ? { ...patchData, attachment } : patchData)),
    })
    if (!r.ok) { alert('Could not save the billing: ' + (r.stage === 'upload' ? 'file upload failed — ' : '') + r.error); return }
    const out = r.data || {}
    if (out.waiverVoided) {
      alert('Lien waiver voided — the signed waiver no longer matches this billing. ' + (out.waiverError
        ? 'Saved, but the new lien waiver was not sent: ' + out.waiverError
        : out.waiverSent ? 'A new waiver was sent to the sub now.' : 'A new waiver is sent to the sub when the billing is approved again.'))
    }
    setEditingBilling(null)
    setEditBillingFile(null)
    await loadAll()
  }

  async function updateDirStatus(id, status) {
    await supabase.from('sub_directory').update({ status, reviewed_at: new Date().toISOString() }).eq('id', id)
    await loadAll()
  }

  async function deleteDirEntry(id) {
    if (!window.confirm('Are you sure you want to permanently delete this subcontractor? This will also revoke their portal access.')) return
    const res = await fetchJson(authFetch, '/api/delete-sub', jsonInit('POST', { directory_id: id }))
    if (!res.ok) { alert('Delete error: ' + res.error); return }
    setDirectory(prev => prev.filter(s => s.id !== id))
    setExpandedDir(null)
  }

  async function saveSubEdit(id) {
    setSavingSubEdit(true)
    setSubEditMsg(null)
    try {
      // A company-name change is a reviewed rename (confirm lists what changes);
      // a contact edit never rewrites contracts or change orders.
      const original = directory.find(d => d.id === id)
      const prep = await prepareDirectorySave({ fetchFn: authFetch, confirmFn: msg => window.confirm(msg), directoryId: id, originalName: original?.company_name, newName: editSubForm.company_name })
      if (prep.error) { setSubEditMsg({ ok: false, text: 'Error: ' + prep.error }); return }
      if (!prep.proceed) return
      const res = await authFetch('/api/sub-docs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ directory_id: id, ...editSubForm, ...prep.extra }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.error) {
        setSubEditMsg({ ok: false, text: 'Error: ' + (data.error || 'Save failed') })
      } else {
        setSubEditMsg({ ok: true, text: data.renamed ? `Saved. Renamed to "${data.renamed.to}"${data.renamed.company_renamed ? ' (company record too)' : ''}; existing contracts keep their recorded name.` : 'Saved.' })
        setEditingSubId(null)
        await loadAll()
        setTimeout(() => setSubEditMsg(null), 3000)
      }
    } finally {
      setSavingSubEdit(false)
    }
  }

  async function addJob(e) {
    e.preventDefault()
    if (!(await confirmJobNumberFree(newJob.job_number))) return
    const { data, error } = await supabase.from('jobs').insert({
      job_number: newJob.job_number,
      project_name: newJob.project_name,
      status: 'active',
      start_date: newJob.start_date || null,
      sub_billing_start: newJob.sub_billing_start || null,
      sub_billing_frequency: newJob.sub_billing_frequency || 'monthly',
      sub_billing_due: newJob.sub_billing_due ? parseInt(newJob.sub_billing_due) : null,
      sub_billing_anchor: newJob.sub_billing_anchor || null,
      owner_billing_start: newJob.owner_billing_start || null,
      owner_billing_frequency: newJob.owner_billing_frequency || 'monthly',
      owner_billing_due: newJob.owner_billing_due ? parseInt(newJob.owner_billing_due) : null,
      owner_billing_anchor: newJob.owner_billing_anchor || null,
      pm_email: newJob.pm_email || null,
      billing_type: DEFAULT_BILLING_TYPE, // prompt 95: every job bills by draw request
      nv_role: newJob.nv_role || 'gc',
      job_type: 'commercial',
    }).select('id').single()
    if (error) { setJobMsg('Error: ' + jobNumberSaveError(error, newJob.job_number)); return }
    if (isJobLimited(profile?.role)) {
      const { data: { session } } = await supabase.auth.getSession()
      await supabase.from('pm_job_assignments').insert({ job_id: data.id, user_id: session.user.id, assigned_by: session.user.id })
    }
    router.push(`/jobdetail?id=${data.id}`)
  }

  async function addResidentialJob(e) {
    e.preventDefault()
    if (!(await confirmJobNumberFree(newResJob.job_number))) return
    const { data, error } = await supabase.from('jobs').insert({
      job_number: newResJob.job_number,
      project_name: newResJob.project_name,
      location: newResJob.location || null,
      start_date: newResJob.start_date || null,
      owner_name: newResJob.owner_name || null,
      owner_phone: newResJob.owner_phone || null,
      owner_email: newResJob.owner_email || null,
      contract_value: newResJob.contract_value || null,
      pm_email: newResJob.pm_email || null,
      status: 'active',
      nv_role: 'gc',
      billing_type: DEFAULT_BILLING_TYPE,
      job_type: 'residential',
      sub_billing_start: newResJob.sub_billing_start || null,
      sub_billing_frequency: newResJob.sub_billing_frequency || 'monthly',
      sub_billing_due: newResJob.sub_billing_due ? parseInt(newResJob.sub_billing_due) : null,
      sub_billing_anchor: newResJob.sub_billing_anchor || null,
    }).select('id').single()
    if (error) { setResJobMsg('Error: ' + jobNumberSaveError(error, newResJob.job_number)); return }
    if (isJobLimited(profile?.role)) {
      const { data: { session } } = await supabase.auth.getSession()
      await supabase.from('pm_job_assignments').insert({ job_id: data.id, user_id: session.user.id, assigned_by: session.user.id })
    }
    router.push(`/residentialjobdetail?id=${data.id}`)
  }

  async function inviteSub(e) {
    e.preventDefault()
    const res = await authFetch('/api/job-assignments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job_id: inviteJobId, sub_email: inviteEmail.toLowerCase().trim() }) })
    const result = await res.json()
    if (!res.ok) { setInviteMsg(res.status === 409 ? 'Already invited to this job.' : 'Error: ' + result.error); return }
    await syncAssignments()
    setInviteEmail('')
    await loadAll()
  }

  async function syncAssignments() {
    const { error } = await supabase.rpc('sync_job_assignments')
    if (!error) {
      setInviteMsg('Invite sent and synced.')
      await loadAll()
      setTimeout(() => setInviteMsg(''), 3000)
    } else {
      setInviteMsg('Error syncing: ' + error.message)
    }
  }

  async function refreshSubProfiles() {
    try {
      const result = await authFetch('/api/company-members').then(r => r.json())
      if (Array.isArray(result?.members)) setSubProfiles(result.members)
    } catch (_) {}
  }

  async function refreshDirectoryData() {
    const [dirRes, cosRes, membersRes] = await Promise.all([
      supabase.from('sub_directory').select('*').order('company_name'),
      supabase.from('companies').select('*'),
      authFetch('/api/company-members').then(r => r.json()),
    ])
    if (dirRes.data) setDirectory(dirRes.data)
    if (cosRes.data) setCompaniesData(cosRes.data)
    if (membersRes?.members) setSubProfiles(membersRes.members)
  }

  // Fix Company Links: read-only review list first (Owner/PM), then link only
  // the people ticked here. Never links by name alone and never relinks contracts.
  async function openLinkReview(dirId) {
    setRepairingCompanyFor(dirId)
    setRepairMsg(prev => ({ ...prev, [dirId]: null }))
    try {
      const res = await authFetch(`/api/repair-company-links?directory_id=${encodeURIComponent(dirId)}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not load the review list')
      setLinkReview(prev => ({ ...prev, [dirId]: { ...json, selected: [] } }))
    } catch (err) {
      setRepairMsg(prev => ({ ...prev, [dirId]: { type: 'err', text: err.message } }))
    } finally {
      setRepairingCompanyFor(null)
    }
  }

  function toggleLinkPick(dirId, profileId) {
    setLinkReview(prev => {
      const r = prev[dirId]
      if (!r) return prev
      const selected = r.selected.includes(profileId) ? r.selected.filter(x => x !== profileId) : [...r.selected, profileId]
      return { ...prev, [dirId]: { ...r, selected } }
    })
  }

  async function createCompanyForLinks(dirId) {
    setRepairingCompanyFor(dirId)
    try {
      const res = await authFetch('/api/repair-company-links', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create-company', directory_id: dirId }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Could not create the company record')
    } catch (err) {
      setRepairMsg(prev => ({ ...prev, [dirId]: { type: 'err', text: err.message } }))
      setRepairingCompanyFor(null)
      return
    }
    await refreshDirectoryData()
    await openLinkReview(dirId)
  }

  async function linkSelectedPeople(dirId) {
    const r = linkReview[dirId]
    if (!r?.company?.id || !r.selected.length) return
    setRepairingCompanyFor(dirId)
    setRepairMsg(prev => ({ ...prev, [dirId]: null }))
    try {
      const res = await authFetch('/api/repair-company-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company_id: r.company.id, directory_id: dirId, profile_ids: r.selected }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Linking failed')
      const parts = [`Linked ${json.linked.length} ${json.linked.length === 1 ? 'person' : 'people'} to ${r.company.name}.`]
      for (const x of json.skipped || []) parts.push(`Skipped ${x.name || x.id}: ${x.reason}`)
      for (const x of json.failed || []) parts.push(`Failed ${x.name || x.id}: ${x.reason}`)
      setRepairMsg(prev => ({ ...prev, [dirId]: { type: json.ok && !(json.skipped || []).length ? 'ok' : 'err', text: parts.join(' ') } }))
      setLinkReview(prev => { const n = { ...prev }; delete n[dirId]; return n })
      await refreshDirectoryData()
    } catch (err) {
      setRepairMsg(prev => ({ ...prev, [dirId]: { type: 'err', text: err.message } }))
    } finally {
      setRepairingCompanyFor(null)
    }
  }

  async function syncSubProfile(dirId, companyName) {
    const email = (syncEmail[dirId] || '').trim().toLowerCase()
    if (!email) return
    setSyncLoading(dirId)
    setSyncMsg(prev => ({ ...prev, [dirId]: null }))
    try {
      const company = companiesData.find(c => c.name?.toLowerCase().trim() === companyName?.toLowerCase().trim())
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/fix-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
        body: JSON.stringify({ email, role: 'subcontractor', company_name: companyName, company_id: company?.id || undefined, invite_email: email }),
      })
      const json = await res.json()
      if (!res.ok) {
        setSyncMsg(prev => ({ ...prev, [dirId]: { type: 'err', text: json.error || 'Sync failed' } }))
      } else {
        setSyncMsg(prev => ({ ...prev, [dirId]: { type: 'ok', text: `Profile ${json.action} for ${email}` } }))
        setSyncEmail(prev => ({ ...prev, [dirId]: '' }))
        await refreshSubProfiles()
      }
    } catch (err) {
      setSyncMsg(prev => ({ ...prev, [dirId]: { type: 'err', text: err.message } }))
    } finally {
      setSyncLoading(null)
    }
  }

  async function inviteSubTeamMember(dirId, companyName) {
    const form = subTeamInviteForm[dirId] || {}
    const email = (form.email || '').trim().toLowerCase()
    const name = (form.name || '').trim()
    const role = form.role || 'sub_estimator'
    if (!email) return
    setSubTeamInviteLoading(dirId)
    let company = companiesData.find(c => c.name?.toLowerCase().trim() === companyName?.toLowerCase().trim())
    if (!company) {
      const { data: newCo } = await supabase.from('companies').insert({ name: companyName }).select().single()
      if (newCo) { company = newCo; setCompaniesData(prev => [...prev, newCo]) }
    }
    const res = await authFetch('/api/invite-sub', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, company_id: company?.id, company_name: companyName, full_name: name || undefined, role }),
    })
    const json = await res.json()
    if (res.ok && json.profile_warning) {
      setSubTeamInviteResult(prev => ({ ...prev, [dirId]: `sent — but profile save failed: ${json.profile_warning}. Try "Fix Company Links" or re-add them.` }))
    } else {
      setSubTeamInviteResult(prev => ({ ...prev, [dirId]: res.ok ? 'sent' : (json.error || 'error') }))
    }
    if (res.ok) {
      setSubTeamInviteForm(prev => ({ ...prev, [dirId]: { name: '', email: '' } }))
      setAddMemberOpenFor(null)
    }
    setSubTeamInviteLoading(null)
    await refreshSubProfiles()
  }

  async function resendSubInvite(userId, email, companyId, companyName) {
    setSubUserActionLoading(userId)
    await authFetch('/api/invite-sub', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, company_id: companyId, company_name: companyName }),
    })
    setSubUserActionLoading(null)
  }

  async function saveSubUserEdit() {
    if (!editingSubUser) return
    setSubUserActionLoading(editingSubUser.id)
    const { id, full_name, phone, role, company_name, company_id } = editingSubUser
    const res = await authFetch('/api/manage-sub-user', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: id, full_name, phone, role, company_name, company_id }),
    })
    if (res.ok) {
      setEditingSubUser(null)
      await refreshSubProfiles()
    } else {
      const j = await res.json().catch(() => ({}))
      alert('Could not save user: ' + (j.error || res.status))
    }
    setSubUserActionLoading(null)
  }

  async function revokeSubUser(userId, email, companyName) {
    if (!confirm(`Remove ${email} from ${companyName}?\n\nThey will immediately lose portal access and any pending invite links will be invalidated.`)) return
    setSubUserActionLoading(userId)
    const res = await authFetch('/api/manage-sub-user', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    })
    if (res.ok) await refreshSubProfiles()
    else {
      const j = await res.json().catch(() => ({}))
      alert('Could not remove user: ' + (j.error || res.status))
    }
    setSubUserActionLoading(null)
  }

  async function mergeAllDuplicates() {
    setMergingDuplicates(true)
    // Group directory entries by normalized company name
    const groups = {}
    directory.forEach(s => {
      const k = s.company_name?.toLowerCase().trim() || ''
      if (!groups[k]) groups[k] = []
      groups[k].push(s)
    })
    for (const entries of Object.values(groups)) {
      if (entries.length < 2) continue
      // Score each entry: approved status worth most, then count of non-empty fields
      const scored = entries.map(e => ({
        ...e,
        _score: (e.status === 'approved' ? 100 : 0) +
          [e.email, e.phone, e.contact_name, e.address, e.trade, e.license_number, e.coi_url, e.w9_url, e.scope_description].filter(Boolean).length
      })).sort((a, b) => b._score - a._score)
      const [primary, ...dups] = scored
      for (const dup of dups) {
        await authFetch('/api/merge-sub-directory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ primaryId: primary.id, duplicateId: dup.id }),
        })
      }
    }
    // Reload directory and related data
    const { data } = await supabase.from('sub_directory').select('*').order('company_name')
    if (data) setDirectory(data)
    await refreshSubProfiles()
    setMergingDuplicates(false)
  }

  async function mergeGroup(group, keepId) {
    setMergingGroup(true)
    for (const entry of group.filter(e => e.id !== keepId)) {
      await authFetch('/api/merge-sub-directory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ primaryId: keepId, duplicateId: entry.id }),
      })
    }
    const { data } = await supabase.from('sub_directory').select('*').order('company_name')
    if (data) setDirectory(data)
    await refreshSubProfiles()
    setMergingGroup(false)
    setReviewKeepId(null)
  }

  async function removeJobAssignment(assignmentId) {
    await supabase.from('job_assignments').delete().eq('id', assignmentId)
    setAssignments(prev => prev.filter(a => a.id !== assignmentId))
  }

  async function assignToJob(sub) {
    const jobId = assignTarget[sub.id]
    if (!jobId) return
    setAssigningId(sub.id)
    // Put the COMPANY on the job (billing off, no email). Who sees it, billing and
    // notifications are set from the job chip's "Manage" panel below.
    let error = null
    const coRes = sub.company_name ? await authFetch('/api/companies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: sub.company_name, find_or_create: true }) }) : null
    const companyId = coRes ? (await coRes.json().catch(() => ({}))).company?.id : null
    if (companyId) {
      const res = await authFetch('/api/company-job-access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job_id: jobId, company_id: companyId, action: 'add_company' }) })
      if (!res.ok) error = { message: (await res.json().catch(() => ({}))).error || 'Assignment failed' }
    } else {
      ({ error } = await supabase.from('job_assignments').insert({
        job_id: jobId,
        sub_email: sub.email.toLowerCase().trim(),
        billing_enabled: false,
      }))
    }
    if (error) {
      const text = error.code === '23505' ? 'Already assigned to this job.' : 'Error: ' + error.message
      setAssignMsg(prev => ({ ...prev, [sub.id]: { text, ok: false } }))
    } else {
      await supabase.rpc('sync_job_assignments')
      await loadAll()
      setAssignTarget(prev => ({ ...prev, [sub.id]: '' }))
      setAssignMsg(prev => ({ ...prev, [sub.id]: { text: 'Company added to the job with billing off. No email sent. Click "Manage" on the job below to choose who sees it, turn billing on, and email people.', ok: true } }))
      setTimeout(() => setAssignMsg(prev => { const n = { ...prev }; delete n[sub.id]; return n }), 4000)
    }
    setAssigningId(null)
  }

  // Directory row → companies row: loose name match, else the company of the
  // portal user whose email is the directory contact (e.g. Justin → J2).
  function companyFor(sub) {
    const byName = companiesData.find(c => sameCompany(c.name, sub.company_name))
    if (byName) return byName
    const email = sub.email?.toLowerCase().trim()
    const prof = email && subProfiles.find(p => p.company_id && p.invite_email?.toLowerCase().trim() === email)
    return (prof && companiesData.find(c => c.id === prof.company_id)) || null
  }

  // One representative row per job this directory company is on (company-level rows,
  // the directory contact's row, or any teammate's row).
  function companyJobs(sub) {
    const co = companyFor(sub)
    const email = sub.email?.toLowerCase().trim()
    const memberIds = new Set(co ? subProfiles.filter(p => p.company_id === co.id).map(p => p.id) : [])
    const seen = new Set()
    return assignments.filter(a => {
      const mine = (email && a.sub_email?.toLowerCase().trim() === email) || (co && a.company_id === co.id) || (a.sub_id && memberIds.has(a.sub_id))
      if (!mine || seen.has(a.job_id)) return false
      seen.add(a.job_id)
      return true
    })
  }

  async function removeCompanyFromJob(sub, a) {
    const co = companyFor(sub)
    const label = `#${a.jobs?.job_number} — ${a.jobs?.project_name}`
    if (!co) { await removeJobAssignment(a.id); return }
    if (!window.confirm(`Remove ${sub.company_name} and everyone at it from ${label}?\n\nNo email is sent. An active subcontract on the job still gives them access until it's moved back to draft.`)) return
    await authFetch('/api/company-job-access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job_id: a.job_id, company_id: co.id, action: 'remove_company' }) })
    await loadAll()
  }

  // Assignment rows for this directory company on one job: the contact's own row plus any company-linked rows.
  // Billing is toggled on all of them together, matching the job page's Companies tab.
  function companyJobRows(sub, jobId) {
    const co = companyFor(sub)
    const email = sub.email?.toLowerCase().trim()
    const memberIds = new Set(co ? subProfiles.filter(p => p.company_id === co.id).map(p => p.id) : [])
    return assignments.filter(a => a.job_id === jobId && ((email && a.sub_email?.toLowerCase().trim() === email) || (co && a.company_id === co.id) || (a.sub_id && memberIds.has(a.sub_id))))
  }

  // Turns billing on/off for a company on one job. Emails only when enabling AND "Email these contacts" is ticked.
  async function setChipBilling(sub, jobId, enable, emailContacts) {
    const rows = companyJobRows(sub, jobId)
    const ids = rows.map(r => r.id)
    if (ids.length === 0) return
    setSavingChipBilling(`${sub.id}:${jobId}`)
    const res = await authFetch('/api/job-assignments', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, billing_enabled: enable }) })
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      setAssignMsg(prev => ({ ...prev, [sub.id]: { text: 'Billing update failed: ' + (j.error || res.status), ok: false } }))
      setSavingChipBilling(null)
      return
    }
    setAssignments(prev => prev.map(a => ids.includes(a.id) ? { ...a, billing_enabled: enable } : a))
    const jobLabel = rows[0]?.jobs ? `#${rows[0].jobs.job_number} — ${rows[0].jobs.project_name}` : 'this job'
    let emailed = []
    if (enable && emailContacts) {
      emailed = [...new Set(rows.map(r => r.sub_email?.toLowerCase().trim()).filter(Boolean))]
      for (const to of emailed) {
        const name = to === sub.email?.toLowerCase().trim() ? sub.contact_name : subProfiles.find(p => p.invite_email?.toLowerCase() === to)?.full_name
        const { subject, html } = billingOpenEmail({ firstName: name?.split(' ')[0], projectName: rows[0]?.jobs?.project_name })
        await sendEmail(to, subject, html)
      }
    }
    setSavingChipBilling(null)
    setChipBillingPanel(null)
    setChipBillingEmail(false)
    setAssignMsg(prev => ({ ...prev, [sub.id]: { ok: true, text: enable
      ? `Billing on for ${jobLabel}. ${emailed.length ? `Email sent to ${emailed.join(', ')}.` : 'No email sent.'}`
      : `Billing off for ${jobLabel}. No email sent.` } }))
    setTimeout(() => setAssignMsg(prev => { const n = { ...prev }; delete n[sub.id]; return n }), 6000)
  }

  async function getDocUrl(filePath) {
    const res = await authFetch('/api/sub-docs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'signed-url', file_path: filePath }) })
    const data = await res.json()
    if (data?.url) window.open(data.url, '_blank')
  }

  async function downloadDoc(filePath, fileName) {
    const res = await authFetch('/api/sub-docs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'signed-url', file_path: filePath, download: true }) })
    const data = await res.json()
    if (data?.url) {
      const a = document.createElement('a'); a.href = data.url; a.download = fileName || 'document'
      document.body.appendChild(a); a.click(); document.body.removeChild(a)
    }
  }

  // Office upload / replace of a W-9 or COI. A COI needs its new expiration date
  // (saved with the file, so the badges and reminders use the new date).
  async function uploadSubDoc(dirId, type, file, coiExpiration) {
    if (type === 'coi' && !isCoiDate(coiExpiration || '')) { alert('Enter the new COI expiration date.'); return false }
    if (type === 'w9') setUploadingW9For(dirId)
    else setUploadingCoiFor(dirId)
    const done = () => { if (type === 'w9') setUploadingW9For(null); else setUploadingCoiFor(null) }
    try {
      const ext = file.name.split('.').pop()
      const path = `${dirId}/${type}-${Date.now()}.${ext}`
      const urlRes = await fetchJson(authFetch, '/api/sub-docs', jsonInit('POST', { action: 'upload-url', path }))
      if (!urlRes.ok || !urlRes.data?.signedUrl) { alert('Upload error: ' + (urlRes.ok ? 'no upload link returned' : urlRes.error)); done(); return false }
      const put = await putToSignedUrl(fetch, urlRes.data.signedUrl, file)
      if (!put.ok) { alert(put.error + ' The file was not saved.'); done(); return false }
      const fields = type === 'w9' ? { w9_url: path } : { coi_url: path, coi_expiration: coiExpiration }
      const saveRes = await fetchJson(authFetch, '/api/sub-docs', jsonInit('POST', { directory_id: dirId, ...fields }))
      if (!saveRes.ok) { alert('The file uploaded but was not saved to the directory: ' + saveRes.error); done(); return false }
    } catch (e) {
      alert('Upload error: ' + (e?.message || 'unknown')); done(); return false
    }
    done()
    const { data } = await supabase.from('sub_directory').select('*').order('company_name')
    setDirectory(data || [])
    return true
  }

  async function sendDocRequest(dirId, type) {
    const key = `${dirId}-${type}`
    setRequestingDoc(key)
    try {
      const res = await authFetch('/api/doc-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ directory_id: dirId, type }) })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.ok) setDocRequestSent(prev => ({ ...prev, [key]: true }))
      else alert('Failed to send: ' + (data?.error || `HTTP ${res.status}`))
    } catch (e) {
      alert('Failed to send: ' + (e?.message || 'Unknown error'))
    }
    setRequestingDoc(null)
  }

  function openBillingDoc(path) {
    return openStorageFile(supabase, 'billing-docs', path, 3600)
  }

  async function openBidDoc(path) {
    const { data } = await supabase.storage.from('bid-docs').createSignedUrl(path, 3600)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  // /api/team-members needs the session token (requirePM). A failed load is
  // shown as an error, not as an empty team.
  async function loadTeamMembers() {
    try {
      const res = await authFetch('/api/team-members')
      const json = await res.json().catch(() => ({}))
      if (!res.ok || json.error) { setTeamLoadError(json.error || `HTTP ${res.status}`); return }
      setTeamLoadError('')
      setTeamMembers(json.members || [])
    } catch (e) {
      setTeamLoadError(e?.message || 'network error')
    }
  }

  async function loadTeamData() {
    const [, { data: assigns }] = await Promise.all([
      loadTeamMembers(),
      supabase.from('pm_job_assignments').select('*, jobs(id, job_number, project_name)').order('assigned_at'),
    ])
    setPmJobAssigns(assigns || [])
  }

  async function assignApmToJob(member) {
    const jobId = teamAssignTarget[member.id]
    if (!jobId) return
    setTeamAssigningId(member.id)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await authFetch('/api/pm-job-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_id: jobId, user_id: member.id, assigned_by: session?.user?.id }),
      })
      const json = await res.json()
      if (json.error) {
        setTeamAssignMsg(prev => ({ ...prev, [member.id]: { text: json.error === 'already_assigned' ? 'Already assigned.' : 'Error: ' + json.error, ok: false } }))
      } else {
        await loadTeamData()
        setTeamAssignTarget(prev => ({ ...prev, [member.id]: '' }))
        setTeamAssignMsg(prev => ({ ...prev, [member.id]: { text: 'Assigned.', ok: true } }))
        setTimeout(() => setTeamAssignMsg(prev => { const n = { ...prev }; delete n[member.id]; return n }), 3000)
      }
    } catch (e) {
      setTeamAssignMsg(prev => ({ ...prev, [member.id]: { text: 'Error: ' + e.message, ok: false } }))
    } finally {
      setTeamAssigningId(null)
    }
  }

  async function removeApmFromJob(assignId) {
    const res = await authFetch('/api/pm-job-assignments', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: assignId }),
    }).catch(e => ({ ok: false, json: async () => ({ error: e?.message || 'network error' }) }))
    if (!res.ok) { const j = await res.json().catch(() => ({})); alert('Could not remove the assignment: ' + (j.error || `HTTP ${res.status}`)) }
    await loadTeamData()
  }

  async function updateTeamRole(userId, role) {
    setUpdatingRoleId(userId)
    setRoleMsg(prev => ({ ...prev, [userId]: null }))
    // Owner-only server route: allow-listed roles, last-Owner guard, logged from the session.
    let error = null
    try {
      const res = await authFetch('/api/fix-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'team_role', user_id: userId, role }) })
      const out = await res.json().catch(() => ({}))
      if (!res.ok || out.error) error = { message: out.error || `HTTP ${res.status}` }
    } catch (e) { error = { message: e?.message || 'network error' } }
    if (error) {
      setRoleMsg(prev => ({ ...prev, [userId]: { ok: false, text: 'Failed: ' + (error.message || 'permission denied') } }))
      await loadTeamData()
    } else {
      await loadTeamData()
      setRoleMsg(prev => ({ ...prev, [userId]: { ok: true, text: 'Saved' } }))
      setTimeout(() => setRoleMsg(prev => { const n = { ...prev }; delete n[userId]; return n }), 3000)
    }
    setUpdatingRoleId(null)
  }

  async function inviteTeamMember() {
    if (!teamInviteForm.email) return
    setTeamInviting(true)
    setTeamInviteMsg(null)
    const res = await authFetch('/api/invite-team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(teamInviteForm),
    })
    const json = await res.json()
    if (json.error) {
      setTeamInviteMsg({ ok: false, text: json.error })
    } else if (json.emailError) {
      setTeamInviteMsg({ ok: false, text: `Account created but email failed (${json.emailError}). Send them this link: ${json.inviteUrl}` })
    } else {
      setTeamInviteMsg({ ok: true, text: `Invite sent to ${teamInviteForm.email}` })
      setTeamInviteForm({ email: '', full_name: '', role: 'apm', phone: '' })
      setShowTeamInviteForm(false)
      await loadTeamData()
    }
    setTeamInviting(false)
  }

  async function fixProfile() {
    if (!fixProfileForm.email) return
    setFixingProfile(true)
    setFixProfileMsg(null)
    const res = await authFetch('/api/fix-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fixProfileForm),
    })
    const json = await res.json()
    if (json.error) {
      setFixProfileMsg({ ok: false, text: json.error })
    } else {
      setFixProfileMsg({ ok: true, text: `Done — ${fixProfileForm.email} is now set as ${fixProfileForm.role.toUpperCase()}.` })
      setFixProfileForm({ email: '', role: 'super' })
      await loadTeamData()
    }
    setFixingProfile(false)
  }

  async function deleteTeamMember(member) {
    if (!window.confirm(`Remove ${member.full_name || member.email} from the team? This cannot be undone.`)) return
    const res = await authFetch('/api/invite-team', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: member.id }),
    })
    const json = await res.json()
    if (json.error) { alert('Error: ' + json.error); return }
    setTeamExpandedId(null)
    await loadTeamData()
  }

  async function saveTeamEdit() {
    setSavingTeamEdit(true)
    setTeamEditMsg(null)
    try {
      const { error: profError } = await supabase.from('profiles').update({
        full_name: editTeamForm.full_name || null,
        phone: editTeamForm.phone || null,
        company_name: editTeamForm.company_name || null,
      }).eq('id', editingTeamId)
      if (profError) { setTeamEditMsg({ ok: false, text: 'Save failed: ' + profError.message }); setSavingTeamEdit(false); return }

      const originalMember = teamMembers.find(m => m.id === editingTeamId)
      if (editTeamForm.email && editTeamForm.email !== originalMember?.email) {
        const res = await authFetch('/api/invite-team', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user_id: editingTeamId,
            email: editTeamForm.email,
            full_name: editTeamForm.full_name,
            role: originalMember?.role,
          }),
        })
        const json = await res.json()
        if (json.error) { setTeamEditMsg({ ok: false, text: 'Email update failed: ' + json.error }); setSavingTeamEdit(false); return }
        if (json.emailError) { setTeamEditMsg({ ok: false, text: `Email updated. Send them this link to set their password: ${json.resetUrl}` }); setSavingTeamEdit(false); return }
      }

      setEditingTeamId(null)
      await loadTeamData()
    } catch (e) {
      setTeamEditMsg({ ok: false, text: 'Unexpected error: ' + e.message })
    }
    setSavingTeamEdit(false)
  }

  // ── Estimates ───────────────────────────────────────────────
  async function loadEstimates() {
    const { data: { session } } = await supabase.auth.getSession()
    let q = supabase.from('estimates').select('*, estimate_line_items(*)').order('created_at', { ascending: false })
    // APMs see all estimates (not filtered by allowed_users)
    const { data } = await q
    setEstimates((data || []).map(e => ({ ...e, estimate_line_items: (e.estimate_line_items || []).sort((a, b) => a.sort_order - b.sort_order) })))
  }

  async function saveEstimate() {
    if (!estimateForm.project_name) return
    const newTax = validateTaxRate(normalizeTaxRateInput(estimateForm.tax_rate))
    if (newTax.error) { alert(newTax.error); return }
    setSavingEstimate(true)
    const { data: { session } } = await supabase.auth.getSession()
    const year = new Date().getFullYear()
    const yearEstimates = estimates.filter(e => e.estimate_number?.startsWith(`EST-${year}-`))
    const maxNum = yearEstimates.reduce((max, e) => {
      const n = parseInt(e.estimate_number?.split('-')[2] || '0', 10)
      return n > max ? n : max
    }, 0)
    const nextNum = String(maxNum + 1).padStart(3, '0')
    const insertEstimate = (extra) => supabase.from('estimates').insert({
      ...extra,
      created_by: session.user.id,
      estimate_number: `EST-${year}-${nextNum}`,
      project_name: estimateForm.project_name,
      address: estimateForm.address || null,
      owner_name: estimateForm.owner_name || null,
      owner_company: estimateForm.owner_company || null,
      owner_email: estimateForm.owner_email || null,
      owner_phone: estimateForm.owner_phone || null,
      notes: estimateForm.notes || null,
      markup_pct: parseFloat(estimateForm.markup_pct) || 0,
      markup_flat: parseFloat(estimateForm.markup_flat) || 0,
      taxable: estimateForm.taxable || false,
      square_footage: parseFloat(estimateForm.square_footage) || null,
      project_type: estimateForm.project_type || null,
      status: 'lead',
    }).select().single()
    let { data: est, error } = await insertEstimate({ tax_rate: newTax.value })
    // Before migration 048 there is no tax_rate column: the default rate can
    // be omitted safely (math treats missing as 8.25); a custom rate cannot.
    if (error && isMissingTaxRateColumn(error)) {
      if (newTax.value !== DEFAULT_TAX_RATE) { alert(TAX_RATE_MIGRATION_MSG); setSavingEstimate(false); return }
      ;({ data: est, error } = await insertEstimate({}))
    }
    if (error) alert('Could not save estimate: ' + error.message)
    if (!error && est) {
      const validLines = estimateLines.filter(l => l.description)
      if (validLines.length > 0) {
        await supabase.from('estimate_line_items').insert(validLines.map((l, i) => ({ estimate_id: est.id, description: l.description, amount: parseFloat(l.amount) || 0, scope: l.scope || null, sort_order: i, markup_pct: l.markup_pct !== '' && l.markup_pct !== undefined ? parseFloat(l.markup_pct) : null, markup_flat: parseFloat(l.markup_flat) || null })))
      }
      setShowNewEstimate(false)
      setEstimateForm({ project_name: '', address: '', owner_name: '', owner_company: '', owner_email: '', owner_phone: '', notes: '', markup_pct: '', markup_flat: '', taxable: false, tax_rate: String(DEFAULT_TAX_RATE), square_footage: '', project_type: '' })
      setEstimateLines([{ description: '', amount: '', scope: '' }])
      await loadEstimates()
      // Navigate to the dedicated estimate workspace
      if (est?.id) router.push('/estimate/' + est.id)
    }
    setSavingEstimate(false)
  }

  async function saveEstimateEdit() {
    const editTax = validateTaxRate(normalizeTaxRateInput(editEstimateForm.tax_rate))
    if (editTax.error) { alert(editTax.error); return }
    setSavingEstimateEdit(true)
    const validLines = editEstimateLines.filter(l => l.description)
    const { data: { session: eSess } } = await supabase.auth.getSession()
    const res = await fetch('/api/estimates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(eSess?.access_token ? { Authorization: `Bearer ${eSess.access_token}` } : {}) },
      body: JSON.stringify({
        action: 'update',
        id: editingEstimate,
        expected_updated_at: editEstimateBase,
        fields: {
          project_name: editEstimateForm.project_name,
          address: editEstimateForm.address || null,
          owner_name: editEstimateForm.owner_name || null,
          owner_company: editEstimateForm.owner_company || null,
          owner_email: editEstimateForm.owner_email || null,
          owner_phone: editEstimateForm.owner_phone || null,
          notes: editEstimateForm.notes || null,
          markup_pct: parseFloat(editEstimateForm.markup_pct) || 0,
          markup_flat: parseFloat(editEstimateForm.markup_flat) || 0,
          taxable: editEstimateForm.taxable || false,
          tax_rate: normalizeTaxRateInput(editEstimateForm.tax_rate),
          square_footage: parseFloat(editEstimateForm.square_footage) || null,
          project_type: editEstimateForm.project_type || null,
          status: editEstimateForm.status,
        },
        line_items: validLines.map((l, i) => ({
          estimate_id: editingEstimate,
          description: l.description,
          amount: parseFloat(l.amount) || 0,
          scope: l.scope || null,
          sort_order: i,
          markup_pct: l.markup_pct !== '' && l.markup_pct !== undefined ? parseFloat(l.markup_pct) : null,
          markup_flat: parseFloat(l.markup_flat) || null,
        })),
      }),
    })
    let result = {}
    try { result = await res.json() } catch {}
    if (res.status === 409) {
      alert('Someone else saved this estimate. Reload to see the latest.')
      await loadEstimates()
      setSavingEstimateEdit(false)
      return
    }
    if (!res.ok || result.error) {
      alert('Save failed: ' + (result.error || res.status))
      setSavingEstimateEdit(false)
      return
    }
    setEditEstimateBase(result.updated_at ?? null)
    setEditingEstimate(null)
    await loadEstimates()
    setSavingEstimateEdit(false)
  }

  async function deleteEstimate(estimateId) {
    if (!window.confirm('Delete this estimate?')) return
    await supabase.from('estimates').delete().eq('id', estimateId)
    if (expandedEstimate === estimateId) setExpandedEstimate(null)
    await loadEstimates()
  }

  async function moveEstimateStage(estimateId, newStage) {
    const { error } = await supabase.from('estimates').update({ status: newStage, updated_at: new Date().toISOString() }).eq('id', estimateId)
    if (error) { alert('Error: ' + error.message); return }
    await loadEstimates()
  }

  function generatePipelineReport(enabledStages) {
    const calcTotal = estimateCalcTotal // shared estimate math (lib/calc-total.js)
    const STAGE_META = {
      lead:        { label: 'Lead',         color: 'var(--nv-text-secondary)' },
      estimating:  { label: 'Estimating',   color: 'var(--nv-blue)' },
      bid_out:     { label: 'Bid Out',      color: 'var(--nv-orange-text)' },
      negotiating: { label: 'Negotiating',  color: 'var(--nv-yellow)' },
      won:         { label: 'Won',          color: 'var(--nv-green)' },
    }
    const getStage = (est) => {
      const s = (est.status || 'lead').toLowerCase()
      if (s === 'won' || s === 'accepted') return 'won'
      if (s === 'sent' || s === 'bid_out') return 'bid_out'
      if (s === 'negotiating') return 'negotiating'
      if (s === 'lead') return 'lead'
      return 'estimating'
    }
    const fmt = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
    const fmtFull = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })

    const stageKeys = Object.keys(STAGE_META).filter(k => enabledStages[k])
    const rows = stageKeys.flatMap(k => {
      // Won estimates already converted to a job appear only as that job.
      const ests = estimates.filter(e => getStage(e) === k && !(k === 'won' && isConverted(e, jobs)))
      return ests.map(e => ({ ...e, _stage: k, _total: calcTotal(e) }))
    })
    const activeJobs = (jobs || []).filter(j => isActiveStatusJob(j) && !isHiddenJob(j))
    const showConstruction = !!enabledStages['under_construction']
    const constructionGCTotal = showConstruction ? activeJobs.filter(j => j.nv_role !== 'sub').reduce((a, j) => a + (parseFloat(j.adjusted_contract_value || j.contract_value) || 0), 0) : 0
    const constructionSubTotal = showConstruction ? activeJobs.filter(j => j.nv_role === 'sub').reduce((a, j) => a + (parseFloat(j.adjusted_contract_value || j.contract_value) || 0), 0) : 0
    const constructionTotal = constructionGCTotal + constructionSubTotal
    const grandTotal = rows.reduce((a, r) => a + r._total, 0) + constructionTotal

    const w = window.open('', '_blank')
    w.document.write(`<!DOCTYPE html><html><head>
<title>Pipeline Report — ${today}</title>
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 12px; color: #111; background: #fff; line-height: 1.5; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@page { margin: 0.75in; }
@media print { .no-print { display: none !important; } }
.no-print { position: fixed; top: 0; left: 0; right: 0; z-index: 100; padding: 12px 32px; background: #111; display: flex; gap: 10px; align-items: center; }
body { padding-top: 50px; }
@media print { body { padding-top: 0; } }
.btn { padding: 8px 22px; background: #e8590c; color: #fff; border: none; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: 700; }
.btn-outline { padding: 8px 16px; background: transparent; color: #888; border: 1px solid #333; border-radius: 4px; cursor: pointer; font-size: 12px; }
.page { max-width: 900px; margin: 0 auto; padding: 0 0 48px; }
.header { border-bottom: 3px solid #111; padding-bottom: 18px; margin-bottom: 28px; display: flex; justify-content: space-between; align-items: flex-end; }
.co-name { font-size: 22px; font-weight: 900; letter-spacing: 2px; text-transform: uppercase; color: #111; }
.doc-title { font-size: 10px; color: #888; letter-spacing: 3px; text-transform: uppercase; margin-top: 4px; }
.report-meta { text-align: right; }
.report-date { font-size: 11px; color: #888; }
.report-label { font-size: 9px; color: #bbb; letter-spacing: 2px; text-transform: uppercase; }
.summary-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 32px; }
.summary-card { border: 1px solid #e5e5e5; border-radius: 6px; padding: 14px 18px; }
.summary-card .label { font-size: 9px; font-weight: 700; color: #aaa; letter-spacing: 2px; text-transform: uppercase; margin-bottom: 4px; }
.summary-card .val { font-size: 26px; font-weight: 800; color: #111; font-variant-numeric: tabular-nums; }
.summary-card .sub { font-size: 11px; color: #aaa; margin-top: 3px; }
.stage-section { margin-bottom: 28px; }
table { width: 100%; border-collapse: collapse; }
.stage-label { font-size: 9px; font-weight: 800; letter-spacing: 2.5px; text-transform: uppercase; color: #fff; }
.stage-total { font-size: 13px; font-weight: 800; color: #fff; font-variant-numeric: tabular-nums; }
th { font-size: 9px; font-weight: 700; color: #888; letter-spacing: 1.5px; text-transform: uppercase; padding: 8px 14px; text-align: left; border-bottom: 1px solid #e5e5e5; background: #fafafa; }
th.right { text-align: right; }
td { padding: 9px 14px; border-bottom: 1px solid #f0f0f0; vertical-align: top; }
td.right { text-align: right; font-variant-numeric: tabular-nums; }
.proj-name { font-weight: 700; font-size: 13px; color: #111; }
.proj-sub { font-size: 11px; color: #888; margin-top: 1px; }
.type-pill { display: inline-block; font-size: 9px; color: #888; background: #f5f5f5; border: 1px solid #e5e5e5; border-radius: 3px; padding: 1px 5px; margin-top: 3px; }
.total-row td { border-bottom: none; border-top: 2px solid #111; font-weight: 800; font-size: 13px; padding-top: 10px; background: #f9f9f9; }
.grand-total { border-top: 3px double #111; margin-top: 32px; padding-top: 16px; display: flex; justify-content: space-between; align-items: center; }
.grand-label { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; color: #555; }
.grand-val { font-size: 28px; font-weight: 900; color: #111; font-variant-numeric: tabular-nums; }
.footer { margin-top: 40px; padding-top: 14px; border-top: 1px solid #e5e5e5; display: flex; justify-content: space-between; font-size: 10px; color: #bbb; }
.disclaimer { margin-top: 20px; font-size: 10px; color: #aaa; line-height: 1.6; font-style: italic; }
</style>
</head><body>
<div class="no-print">
  <button class="btn" onclick="window.print()">Print / Save PDF</button>
  <button class="btn-outline" onclick="window.close()">Close</button>
</div>
<div class="page">
  <div class="header">
    <div>
      <div class="co-name">NV Construction</div>
      <div class="doc-title">Work-In-Progress &amp; Pipeline Report</div>
    </div>
    <div class="report-meta">
      <div class="report-label">Prepared</div>
      <div class="report-date">${today}</div>
    </div>
  </div>

  <div class="summary-grid">
    <div class="summary-card">
      <div class="label">Total Pipeline Value</div>
      <div class="val">${fmt(grandTotal)}</div>
      <div class="sub">${rows.length} project${rows.length !== 1 ? 's' : ''} across ${stageKeys.length} stage${stageKeys.length !== 1 ? 's' : ''}</div>
    </div>
    <div class="summary-card">
      <div class="label">Stages Included</div>
      <div class="val" style="font-size:18px">${stageKeys.map(k => STAGE_META[k].label).join(', ')}</div>
      <div class="sub">Selected by preparer</div>
    </div>
    <div class="summary-card">
      <div class="label">Report Date</div>
      <div class="val" style="font-size:18px">${today}</div>
      <div class="sub">Figures are estimates — not guaranteed</div>
    </div>
    ${showConstruction && constructionTotal > 0 ? `<div class="summary-card" style="border-color:#bfdbfe">
      <div class="label">Active Contract Sum</div>
      <div class="val" style="color:#1d4ed8">${fmt(constructionTotal)}</div>
      <div class="sub">${activeJobs.length} job${activeJobs.length !== 1 ? 's' : ''} under construction${constructionSubTotal > 0 ? ' · incl. ' + fmt(constructionSubTotal) + ' sub' : ''}</div>
    </div>` : ''}
  </div>

  ${stageKeys.map(stageKey => {
    const meta = STAGE_META[stageKey]
    const stageRows = rows.filter(r => r._stage === stageKey)
    if (stageRows.length === 0) return ''
    const stageTotal = stageRows.reduce((a, r) => a + r._total, 0)
    const bgColor = stageKey === 'lead' ? '#6b7280' : stageKey === 'estimating' ? '#2563eb' : stageKey === 'bid_out' ? '#c2410c' : stageKey === 'negotiating' ? '#a16207' : '#16a34a'
    return `
    <div class="stage-section">
      <table>
        <tbody>
          <tr><td colspan="5" style="background:${bgColor};padding:8px 14px;border-radius:4px 4px 0 0;border-bottom:none"><div style="display:flex;justify-content:space-between;align-items:center"><span class="stage-label">${meta.label}</span><span class="stage-total">${fmt(stageTotal)} · ${stageRows.length} project${stageRows.length !== 1 ? 's' : ''}</span></div></td></tr>
          <tr style="background:#fafafa"><th>Project</th><th>Owner / Company</th><th>Type</th><th class="right">Contract Value</th><th class="right">$/SqFt</th></tr>
          ${stageRows.map(est => {
            const psf = est.square_footage > 0 ? Math.round(est._total / est.square_footage) : null
            return `<tr>
              <td><div class="proj-name">${est.project_name || '—'}</div>${est.address ? `<div class="proj-sub">${est.address}</div>` : ''}</td>
              <td><div style="font-size:12px;color:#333">${est.owner_company || est.owner_name || '—'}</div>${est.owner_company && est.owner_name ? `<div class="proj-sub">${est.owner_name}</div>` : ''}</td>
              <td>${est.project_type ? `<span class="type-pill">${est.project_type}</span>` : '<span style="color:#ccc">—</span>'}</td>
              <td class="right" style="font-weight:700;font-size:13px">${fmtFull(est._total)}</td>
              <td class="right" style="color:#888">${psf ? `$${psf}` : '—'}</td>
            </tr>`
          }).join('')}
          <tr class="total-row">
            <td colspan="3">Stage Total — ${meta.label}</td>
            <td class="right">${fmtFull(stageTotal)}</td>
            <td></td>
          </tr>
        </tbody>
      </table>
    </div>`
  }).join('')}

  ${showConstruction && activeJobs.length > 0 ? `
  <div class="stage-section">
    <table>
      <tbody>
        <tr><td colspan="6" style="background:#0369a1;padding:8px 14px;border-radius:4px 4px 0 0;border-bottom:none"><div style="display:flex;justify-content:space-between;align-items:center"><span class="stage-label">Under Construction</span><span class="stage-total">${fmt(constructionTotal)} · ${activeJobs.length} job${activeJobs.length !== 1 ? 's' : ''}</span></div></td></tr>
        <tr style="background:#fafafa"><th>Job #</th><th>Project</th><th>Owner</th><th>Role</th><th>Location</th><th class="right">Contract Value</th></tr>
        ${activeJobs.map(j => {
          const isSub = j.nv_role === 'sub'
          const roleLabel = isSub ? '<span style="font-size:9px;font-weight:800;padding:2px 6px;border-radius:3px;background:#dbeafe;color:#1d4ed8;border:1px solid #bfdbfe">SUB</span>' : '<span style="font-size:9px;font-weight:800;padding:2px 6px;border-radius:3px;background:#f0fdf4;color:#166534;border:1px solid #bbf7d0">GC</span>'
          return `<tr>
          <td style="font-weight:700;color:#0369a1">#${j.job_number}</td>
          <td><div class="proj-name">${j.project_name || '—'}</div></td>
          <td style="font-size:12px;color:#555">${j.owner_name || '—'}</td>
          <td>${roleLabel}</td>
          <td style="font-size:12px;color:#888">${j.location || '—'}</td>
          <td class="right" style="font-weight:700;font-size:13px;color:${isSub ? '#1d4ed8' : '#111'}">${(j.adjusted_contract_value || j.contract_value) ? fmtFull(parseFloat(j.adjusted_contract_value || j.contract_value)) : '<span style="color:#ccc;font-weight:400">— not set</span>'}</td>
        </tr>`}).join('')}
        <tr class="total-row">
          <td colspan="5">Stage Total — Under Construction${constructionSubTotal > 0 ? ` (GC: ${fmtFull(constructionGCTotal)} · Sub: ${fmtFull(constructionSubTotal)})` : ''}</td>
          <td class="right">${fmtFull(constructionTotal)}</td>
        </tr>
      </tbody>
    </table>
  </div>` : ''}

  <div class="grand-total">
    <div class="grand-label">Total Pipeline Value</div>
    <div class="grand-val">${fmtFull(grandTotal)}</div>
  </div>

  <div class="disclaimer">This report was prepared for informational purposes only. All values are internal estimates and are subject to change based on final contract negotiations, scope revisions, and bid results. This document does not constitute a financial guarantee or commitment.</div>

  <div class="footer">
    <span>NV Construction — Confidential</span>
    <span>Generated ${today}</span>
  </div>
</div>
</body></html>`)
    w.document.close()
  }

  async function loadScopeItems(bidId) {
    const { data, error } = await supabase.from('bid_scope_items').select('*').eq('bid_package_id', bidId).order('sort_order')
    if (error) { setBidWorkspaceErrors(prev => ({ ...prev, [bidId]: 'Could not load scope items. Please try again.' })); return }
    setScopeItems(prev => ({ ...prev, [bidId]: data || [] }))
  }

  // Through /api/bid-leveling: bid_leveling_entries has no browser policies.
  async function loadLevelingEntries(bidId) {
    const r = await fetchLevelingEntries(bidId)
    if (r.error) { setBidWorkspaceErrors(prev => ({ ...prev, [bidId]: r.error })); return }
    setLevelingEntries(prev => ({ ...prev, [bidId]: r.entries }))
  }

  // One saved cell from the leveling matrix → merge into the package's entries.
  function mergeLevelingEntry(bidId, entry) {
    setLevelingEntries(prev => {
      const list = prev[bidId] || []
      const i = list.findIndex(e => e.id === entry.id || (e.bid_submission_id === entry.bid_submission_id && e.bid_scope_item_id === entry.bid_scope_item_id))
      return { ...prev, [bidId]: i >= 0 ? list.map((e, j) => (j === i ? entry : e)) : [...list, entry] }
    })
  }

  async function addScopeItem(bidId) {
    if (!newScopeItemForm.description) return
    const items = scopeItems[bidId] || []
    const { error } = await supabase.from('bid_scope_items').insert({
      bid_package_id: bidId,
      description: newScopeItemForm.description,
      budget_amount: parseFloat(newScopeItemForm.budget_amount) || 0,
      trade: newScopeItemForm.trade || null,
      sort_order: items.length,
    })
    if (error) { alert(error.message); return }
    setNewScopeItemForm({ description: '', budget_amount: '', trade: '' })
    await loadScopeItems(bidId)
  }

  async function bulkAddScopeItems(bidId, templateItems) {
    const existing = scopeItems[bidId] || []
    const inserts = templateItems.map((item, i) => ({
      bid_package_id: bidId,
      description: item.description,
      trade: item.trade || null,
      budget_amount: 0,
      sort_order: existing.length + i,
    }))
    const { error } = await supabase.from('bid_scope_items').insert(inserts)
    if (error) { alert(error.message); return }
    setShowScopeTemplate(null)
    await loadScopeItems(bidId)
  }

  async function deleteScopeItem(itemId, bidId) {
    await supabase.from('bid_scope_items').delete().eq('id', itemId)
    await loadScopeItems(bidId)
  }

  // Prompt 105: the awarded sub's bid PDF becomes Exhibit A (copied server-side into the job's
  // proposal folder). Only fills an empty Exhibit A; never blocks the save that called it.
  async function attachBidAsExhibitA(subcontractId, submission) {
    if (!subcontractId || !submission?.doc_url) return { ok: true, skipped: true }
    try {
      const res = await fetch('/api/subcontracts/attach-bid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subcontract_id: subcontractId, source: 'bid_submission', id: submission.id }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.error) return { ok: false, error: data.error || `HTTP ${res.status}`, code: data.code || null }
      return { ok: true, ...data }
    } catch (e) {
      return { ok: false, error: e?.message || String(e), code: null }
    }
  }

  async function createJobFromBid(pkg) {
    if (!createJobFromBidForm.job_number.trim()) { setCreateJobFromBidError('Job number is required.'); return }
    if (!(await confirmJobNumberFree(createJobFromBidForm.job_number))) return
    setCreatingJobFromBid(true)
    setCreateJobFromBidError('')
    try {
      const det = bidDetails[pkg.id] || {}
      const subs = det.submissions || []
      const awardedSub = subs.find(s => s.status === 'awarded')
      const contractVal = parseFloat(createJobFromBidForm.contract_value) || (awardedSub ? Number(awardedSub.amount) : null)

      const { data: job, error: jobErr } = await supabase.from('jobs').insert({
        job_number: createJobFromBidForm.job_number.trim(),
        project_name: pkg.title,
        location: pkg.project_address || null,
        contract_value: contractVal || null,
        start_date: createJobFromBidForm.start_date || null,
        status: 'active',
        job_type: 'commercial',
        nv_role: 'gc',
        billing_type: DEFAULT_BILLING_TYPE,
        sub_billing_frequency: 'monthly',
        owner_billing_frequency: 'monthly',
      }).select('id').single()
      if (jobErr) { setCreateJobFromBidError('DB error: ' + jobNumberSaveError(jobErr, createJobFromBidForm.job_number)); setCreatingJobFromBid(false); return }

      const { data: { session: jobSess } } = await supabase.auth.getSession()
      await fetch('/api/bid-packages', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${jobSess?.access_token}` }, body: JSON.stringify({ id: pkg.id, job_id: job.id }) })

      if (awardedSub) {
        const items = scopeItems[pkg.id] || []
        const entries = levelingEntries[pkg.id] || []
        const coveredItems = entries.length > 0
          ? items.filter(item => {
              const e = entries.find(en => en.bid_scope_item_id === item.id && en.bid_submission_id === awardedSub.id)
              return !e || e.included !== false
            })
          : items
        const scopeDesc = coveredItems.length > 0
          ? coveredItems.map(i => (i.trade ? `[${i.trade}] ` : '') + i.description).join('\n')
          : pkg.scope_of_work || null
        const { data: { session } } = await supabase.auth.getSession()
        const scRes = await fetch('/api/subcontracts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
          body: JSON.stringify({ job_id: job.id, vendor_name: awardedSub.company_name, description: scopeDesc, contract_value: Number(awardedSub.amount), status: 'active', created_by: session.user.id }),
        })
        const scData = await scRes.json().catch(() => ({ error: `HTTP ${scRes.status}` }))
        if (scData.error) {
          alert('Job created, but the subcontract was not saved: ' + scData.error)
        } else if (scData.id && awardedSub.doc_url) {
          const att = await attachBidAsExhibitA(scData.id, awardedSub)
          if (!att.ok && att.code !== 'has_proposal') {
            alert(`Job created, but the bid PDF was not attached as Exhibit A: ${att.error}. Use "Choose Exhibit A" in Gen Contract.`)
          }
        }
      }

      setCreatingJobFromBid(false)
      setShowCreateJobFor(null)
      setCreateJobFromBidForm({ job_number: '', start_date: '', contract_value: '' })
      setCreateJobFromBidError('')
      await loadBidPackages()
      router.push(`/jobdetail?id=${job.id}`)
    } catch (err) {
      setCreateJobFromBidError('Unexpected error: ' + err.message)
      setCreatingJobFromBid(false)
    }
  }

  async function openSubcontractModal(pkg, sub) {
    setSubcontractModal({ pkg, sub })
    setSubcontractRowId(null)
    setLoadingSubcontractModal(true)
    if (!scopeItems[pkg.id]) await loadScopeItems(pkg.id)
    const items = scopeItems[pkg.id] || []
    const entries = levelingEntries[pkg.id] || []
    const covered = entries.length > 0
      ? items.filter(item => { const e = entries.find(en => en.bid_scope_item_id === item.id && en.bid_submission_id === sub.id); return !e || e.included !== false })
      : items
    const defaultScope = covered.map(i => (i.trade ? `[${i.trade}] ` : '') + i.description).join('\n') || pkg.scope_of_work || ''
    const defaults = { contract_value: String(sub.amount || ''), retainage_pct: '10', start_date: '', special_terms: '', description: defaultScope }

    if (pkg.job_id) {
      try {
        const res = await fetch(`/api/subcontracts?job_id=${pkg.job_id}&vendor_name=${encodeURIComponent(sub.company_name)}`)
        if (res.ok) {
          const data = await res.json()
          if (data.row) {
            setSubcontractRowId(data.row.id)
            setSubcontractForm({
              contract_value: String(data.row.contract_value || sub.amount || ''),
              retainage_pct: String(data.row.retainage_pct ?? 10),
              start_date: data.row.start_date || '',
              special_terms: data.row.special_terms || '',
              description: data.row.description || defaultScope,
            })
            setLoadingSubcontractModal(false)
            return
          }
        }
      } catch {}
    }
    setSubcontractForm(defaults)
    setLoadingSubcontractModal(false)
  }

  async function saveSubcontract() {
    setSavingSubcontract(true)
    const { pkg, sub } = subcontractModal
    const body = {
      vendor_name: sub.company_name,
      contract_value: parseFloat(subcontractForm.contract_value) || 0,
      retainage_pct: retainagePctOrDefault(subcontractForm.retainage_pct),
      start_date: subcontractForm.start_date || null,
      special_terms: subcontractForm.special_terms || null,
      description: subcontractForm.description || null,
      status: 'active',
      ...(pkg.job_id ? { job_id: pkg.job_id } : {}),
      ...(sub.sub_id ? { sub_id: sub.sub_id } : {}),
    }
    let id = subcontractRowId
    if (id) {
      const res = await fetch('/api/subcontracts', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }) })
      const data = await res.json()
      if (data.error) { alert('Save failed: ' + data.error); setSavingSubcontract(false); return null }
      if (data.assignment_error) alert('Subcontract saved, but the sub was not added to the job: ' + data.assignment_error)
    } else {
      const res = await fetch('/api/subcontracts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json()
      if (data.error) { alert('Save failed: ' + data.error); setSavingSubcontract(false); return null }
      if (data.assignment_error) alert('Subcontract saved, but the sub was not added to the job: ' + data.assignment_error)
      id = data.id
      setSubcontractRowId(id)
    }
    // Prompt 105: the bid PDF becomes Exhibit A when the contract has none yet ('has_proposal' is silent).
    if (id && pkg.job_id && sub?.doc_url) {
      const att = await attachBidAsExhibitA(id, sub)
      if (!att.ok && att.code !== 'has_proposal') alert('Subcontract saved, but the bid PDF was not attached as Exhibit A: ' + att.error)
    }
    setSavingSubcontract(false)
    return id
  }

  async function generateSubcontractPDF(pkg, sub, formData) {
    if (!scopeItems[pkg.id]) await loadScopeItems(pkg.id)
    const items = scopeItems[pkg.id] || []
    const entries = levelingEntries[pkg.id] || []
    const coveredItems = entries.length > 0
      ? items.filter(item => {
          const e = entries.find(en => en.bid_scope_item_id === item.id && en.bid_submission_id === sub.id)
          return !e || e.included !== false
        })
      : items
    const tradeGroups = {}
    coveredItems.forEach(item => {
      const t = item.trade || 'General'
      if (!tradeGroups[t]) tradeGroups[t] = []
      tradeGroups[t].push(item)
    })
    const contractNum = `SC-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`
    const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    const contractValue = formData ? parseFloat(formData.contract_value) || Number(sub.amount) : Number(sub.amount)
    const retainagePct = formData ? retainagePctOrDefault(formData.retainage_pct) : 10
    const startDateStr = formData?.start_date ? new Date(formData.start_date + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : null
    const specialTerms = formData?.special_terms || null
    const w = window.open('', '_blank')
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Subcontract — ${sub.company_name}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; background: #fff; color: #111; font-size: 13px; }
  .header { background: #e8590c; padding: 28px 40px 22px; display: flex; justify-content: space-between; align-items: flex-start; }
  .header-left h1 { font-size: 22px; font-weight: 800; color: #fff; letter-spacing: -0.5px; }
  .header-left p { font-size: 11px; color: rgba(255,255,255,0.75); letter-spacing: 2px; text-transform: uppercase; margin-top: 3px; }
  .header-right { text-align: right; }
  .header-right .doc-type { font-size: 13px; font-weight: 700; color: #fff; letter-spacing: 3px; text-transform: uppercase; }
  .header-right .doc-num { font-size: 11px; color: rgba(255,255,255,0.7); margin-top: 4px; }
  .header-right .doc-date { font-size: 11px; color: rgba(255,255,255,0.7); }
  .body { padding: 32px 40px; }
  .section { margin-bottom: 28px; }
  .section-title { font-size: 10px; font-weight: 700; color: #e8590c; letter-spacing: 3px; text-transform: uppercase; border-bottom: 1px solid #e8e8e8; padding-bottom: 6px; margin-bottom: 14px; }
  .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
  .party-card { background: #f8f8f8; border: 1px solid #eee; border-radius: 6px; padding: 14px 16px; }
  .party-role { font-size: 10px; font-weight: 700; color: #888; letter-spacing: 2px; text-transform: uppercase; margin-bottom: 6px; }
  .party-name { font-size: 15px; font-weight: 800; color: #111; margin-bottom: 2px; }
  .party-sub { font-size: 12px; color: #666; }
  .amount-box { background: #111; border-radius: 8px; padding: 20px 24px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; }
  .amount-label { font-size: 11px; font-weight: 700; color: #888; letter-spacing: 2px; text-transform: uppercase; }
  .amount-value { font-size: 32px; font-weight: 900; color: #e8590c; }
  .scope-group { margin-bottom: 16px; }
  .trade-label { font-size: 10px; font-weight: 700; color: #888; letter-spacing: 2px; text-transform: uppercase; background: #f4f4f4; padding: 4px 10px; border-radius: 4px; margin-bottom: 6px; display: inline-block; }
  .scope-item { padding: 7px 10px; border-bottom: 1px solid #f0f0f0; color: #333; font-size: 13px; display: flex; gap: 8px; align-items: flex-start; }
  .scope-item:last-child { border-bottom: none; }
  .scope-check { color: #4ade80; font-weight: 700; flex-shrink: 0; }
  .terms { background: #f9f9f9; border: 1px solid #eee; border-radius: 6px; padding: 16px; font-size: 11.5px; color: #666; line-height: 1.7; }
  .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 32px; break-inside: avoid; page-break-inside: avoid; }
  .sig-block { border-top: 2px solid #111; padding-top: 10px; break-inside: avoid; page-break-inside: avoid; }
  .sig-label { font-size: 11px; font-weight: 700; color: #555; letter-spacing: 1.5px; text-transform: uppercase; margin-bottom: 4px; }
  .sig-name { font-size: 15px; font-weight: 700; color: #111; }
  .sig-company { font-size: 12px; color: #888; }
  .sig-line { margin-top: 20px; border-bottom: 1px solid #ccc; padding-bottom: 16px; }
  .sig-field { font-size: 11px; color: #999; margin-top: 4px; }
  @page { size: letter portrait; margin: 0.4cm 0.8cm; }
  @media print {
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; font-size: 11px; }
    .header { padding: 12px 22px 10px; }
    .header-left h1 { font-size: 17px; }
    .body { padding: 12px 22px; }
    .section { margin-bottom: 10px; }
    .section-title { margin-bottom: 8px; padding-bottom: 4px; }
    .parties { gap: 10px; }
    .party-card { padding: 8px 10px; }
    .party-name { font-size: 13px; }
    .party-sub { font-size: 11px; }
    .amount-box { padding: 8px 14px; margin-bottom: 10px; border-radius: 4px; }
    .amount-value { font-size: 20px; }
    .amount-label { font-size: 10px; }
    .scope-item { padding: 4px 8px; font-size: 11px; }
    .trade-label { font-size: 9px; padding: 3px 8px; margin-bottom: 4px; }
    .terms { font-size: 10px; line-height: 1.5; padding: 8px 10px; }
    .sigs { margin-top: 10px; gap: 16px; }
    .sig-block { padding-top: 6px; }
    .sig-name { font-size: 13px; }
    .sig-line { margin-top: 10px; padding-bottom: 10px; }
    .sig-field { font-size: 10px; }
  }
</style></head><body>
<div class="header">
  <div class="header-left">
    <h1>NV Construction</h1>
    <p>General Contractor</p>
  </div>
  <div class="header-right">
    <div class="doc-type">Subcontract Agreement</div>
    <div class="doc-num">${contractNum}</div>
    <div class="doc-date">${today}</div>
  </div>
</div>
<div class="body">
  <div class="section">
    <div class="section-title">Parties</div>
    <div class="parties">
      <div class="party-card">
        <div class="party-role">Contractor</div>
        <div class="party-name">NV Construction, LLC</div>
        <div class="party-sub">General Contractor</div>
      </div>
      <div class="party-card">
        <div class="party-role">Subcontractor</div>
        <div class="party-name">${sub.company_name}</div>
        ${sub.sub_email ? `<div class="party-sub">${sub.sub_email}</div>` : ''}
      </div>
    </div>
  </div>
  <div class="section">
    <div class="section-title">Project</div>
    <div class="parties">
      <div class="party-card">
        <div class="party-role">Project</div>
        <div class="party-name">${pkg.title}</div>
        ${pkg.project_address ? `<div class="party-sub">${pkg.project_address}</div>` : ''}
        ${pkg.owner_name ? `<div class="party-sub">Owner: ${pkg.owner_name}</div>` : ''}
      </div>
      ${pkg.due_date ? `<div class="party-card"><div class="party-role">Bid reference date</div><div class="party-name">${new Date(pkg.due_date + 'T00:00:00').toLocaleDateString('en-US', {month:'long',day:'numeric',year:'numeric'})}</div></div>` : ''}
      ${startDateStr ? `<div class="party-card"><div class="party-role">Start date</div><div class="party-name">${startDateStr}</div></div>` : ''}
    </div>
  </div>
  <div class="amount-box">
    <div><div class="amount-label">Subcontract value</div>${retainagePct > 0 ? `<div style="font-size:10px;color:#888;margin-top:4px">${retainagePct}% retainage withheld from progress payments</div>` : ''}</div>
    <div class="amount-value">$${contractValue.toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2})}</div>
  </div>
  <div class="section">
    <div class="section-title">Scope of Work</div>
    ${coveredItems.length > 0 ? Object.entries(tradeGroups).map(([trade, tItems]) => `
      <div class="scope-group">
        ${trade !== 'General' ? `<div class="trade-label">${trade}</div>` : ''}
        ${tItems.map(item => `<div class="scope-item"><span class="scope-check">✓</span>${item.description}</div>`).join('')}
      </div>`).join('') : `<p style="color:#888;font-size:13px">${(formData?.description || pkg.scope_of_work || 'See attached scope documents.').replace(/\n/g,'<br>')}</p>`}
  </div>
  <div class="section">
    <div class="section-title">Terms & Conditions</div>
    <div class="terms">
      Subcontractor shall perform the scope of work described herein in a workmanlike manner, in accordance with all applicable codes and regulations, and to the satisfaction of NV Construction, LLC. Work shall commence upon written notice to proceed and shall be completed in accordance with the project schedule. Subcontractor shall maintain general liability insurance of not less than $1,000,000 per occurrence / $2,000,000 aggregate and workers' compensation as required by law, naming NV Construction, LLC as additional insured. Subcontractor shall submit lien waivers with each payment application. Retainage of ${retainagePct}% shall be withheld from each progress payment until final completion and acceptance. This subcontract is subject to the terms of the Prime Contract between NV Construction, LLC and the project owner.${specialTerms ? `\n\n${specialTerms}` : ''}
    </div>
  </div>
  <div class="sigs">
    <div class="sig-block">
      <div class="sig-label">Contractor</div>
      <div class="sig-name">NV Construction, LLC</div>
      <div class="sig-line"></div>
      <div class="sig-field">Signature / Date</div>
      <div class="sig-line"></div>
      <div class="sig-field">Print name &amp; title</div>
    </div>
    <div class="sig-block">
      <div class="sig-label">Subcontractor</div>
      <div class="sig-name">${sub.company_name}</div>
      <div class="sig-line"></div>
      <div class="sig-field">Signature / Date</div>
      <div class="sig-line"></div>
      <div class="sig-field">Print name &amp; title</div>
    </div>
  </div>
</div>
<script>window.onload=function(){window.print()}</script>
</body></html>`)
    w.document.close()
  }

  async function generateITBDocument(pkg) {
    let logoSrc = ''
    try {
      const res = await fetch('/logo.png')
      const blob = await res.blob()
      logoSrc = await new Promise(resolve => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob) })
    } catch { /* logo optional */ }

    // Fetch plans and generate 30-day signed URLs for the PDF
    let planLinks = []
    try {
      const { data: pkgPlans } = await supabase.from('bid_plans').select('*').eq('bid_package_id', pkg.id).order('uploaded_at')
      if (pkgPlans?.length > 0) {
        const bulkRes = await fetch('/api/bid-plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'bulk-signed-urls', paths: pkgPlans.map(p => p.storage_path), expiry: 2592000 }),
        })
        if (bulkRes.ok) {
          const { urls } = await bulkRes.json()
          planLinks = pkgPlans.map(p => ({ name: p.file_name, url: urls?.[p.storage_path] || null }))
        }
      }
    } catch { /* plans optional */ }

    const items = scopeItems[pkg.id] || []
    const byTrade = {}
    items.forEach(item => { const t = item.trade || 'General'; if (!byTrade[t]) byTrade[t] = []; byTrade[t].push(item) })
    const dueStr = pkg.due_date ? new Date(pkg.due_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : null
    const genDate = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    const siteUrl = getSiteUrl()

    const w = window.open('', '_blank')
    w.document.write(`<!DOCTYPE html><html><head>
<title>ITB — ${pkg.title}</title>
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 12px; color: #1a1a1a; background: #fff; line-height: 1.5; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@media print { .no-print { display: none !important; } }
.no-print { padding: 12px 40px; background: #1a1a1a; display: flex; gap: 10px; align-items: center; }
.btn { padding: 8px 22px; background: #e8590c; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: 700; }
.btn-outline { padding: 8px 18px; background: transparent; color: #888; border: 1px solid #333; border-radius: 4px; cursor: pointer; font-size: 12px; }
.page { max-width: 860px; margin: 0 auto; }
.header-band { background: #111; padding: 32px 52px 28px; display: flex; justify-content: space-between; align-items: flex-start; }
.brand { display: flex; align-items: center; gap: 18px; }
.brand-logo { width: 56px; height: 56px; object-fit: contain; filter: brightness(0) invert(1); }
.brand-divider { width: 1px; height: 48px; background: #333; }
.co-name { font-size: 17px; font-weight: 900; letter-spacing: 2px; text-transform: uppercase; color: #fff; }
.co-tagline { font-size: 9px; color: #555; letter-spacing: 3px; text-transform: uppercase; margin-top: 4px; }
.co-contact { font-size: 10px; color: #555; margin-top: 8px; line-height: 1.9; }
.doc-block { text-align: right; }
.doc-type { font-size: 8px; font-weight: 800; letter-spacing: 4px; text-transform: uppercase; color: #e8590c; }
.doc-title { font-size: 22px; font-weight: 900; color: #fff; margin-top: 4px; }
.doc-sub { font-size: 10px; color: #555; margin-top: 6px; line-height: 1.8; }
.rule { height: 3px; background: #e8590c; }
.body { padding: 40px 52px; }
.due-box { background: #111; border: 1px solid #1e1e1e; border-left: 4px solid #e8590c; padding: 16px 22px; margin-bottom: 28px; display: flex; align-items: center; justify-content: space-between; }
.due-label { font-size: 9px; font-weight: 800; letter-spacing: 3px; text-transform: uppercase; color: #e8590c; margin-bottom: 4px; }
.due-date { font-size: 20px; font-weight: 900; color: #fff; }
.due-warn { font-size: 10px; color: #888; margin-top: 2px; }
.project-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0; border: 1px solid #e8e8e8; margin-bottom: 28px; }
.project-cell { padding: 16px 20px; }
.project-cell + .project-cell { border-left: 1px solid #e8e8e8; }
.cell-label { font-size: 8px; font-weight: 800; letter-spacing: 3px; text-transform: uppercase; color: #e8590c; margin-bottom: 6px; }
.cell-value { font-size: 14px; font-weight: 700; color: #111; }
.cell-sub { font-size: 11px; color: #777; margin-top: 3px; }
.section-eyebrow { font-size: 8px; font-weight: 800; letter-spacing: 3px; text-transform: uppercase; color: #e8590c; margin-bottom: 10px; margin-top: 24px; }
.prose { border: 1px solid #e8e8e8; border-left: 3px solid #e8590c; padding: 14px 18px; font-size: 12px; color: #444; line-height: 1.9; white-space: pre-wrap; margin-bottom: 4px; }
.scope-table { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
.trade-hdr td { padding: 6px 12px 3px; font-size: 9px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; color: #e8590c; background: #fafafa; border-top: 1px solid #e8e8e8; }
.scope-row td { padding: 8px 12px; font-size: 12px; color: #333; border-bottom: 1px solid #f0f0f0; }
.scope-num { color: #bbb; width: 28px; font-size: 10px; }
.req-box { border: 1px solid #e8e8e8; border-left: 3px solid #111; padding: 14px 18px; font-size: 12px; color: #444; line-height: 1.9; white-space: pre-wrap; margin-bottom: 4px; }
.submit-box { margin-top: 28px; background: #111; padding: 22px 28px; border-radius: 2px; }
.submit-title { font-size: 9px; font-weight: 800; letter-spacing: 3px; text-transform: uppercase; color: #e8590c; margin-bottom: 10px; }
.submit-text { font-size: 12px; color: #aaa; line-height: 1.8; margin-bottom: 14px; }
.submit-link { display: inline-block; padding: 10px 24px; background: #e8590c; color: #fff; text-decoration: none; font-size: 12px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; }
.footer { margin-top: 32px; padding-top: 14px; border-top: 1px solid #efefef; display: flex; justify-content: space-between; font-size: 9px; color: #bbb; }
.notice { margin-top: 16px; font-size: 10px; color: #bbb; font-style: italic; line-height: 1.7; }
.plans-box { border: 1px solid #e8e8e8; border-left: 3px solid #22863a; padding: 16px 20px; margin-bottom: 4px; }
.plans-row { display: flex; justify-content: space-between; align-items: center; padding: 7px 0; border-bottom: 1px solid #f4f4f4; }
.plans-row:last-child { border-bottom: none; }
.plans-name { font-size: 12px; color: #333; }
.plans-link { font-size: 11px; font-weight: 700; color: #22863a; text-decoration: none; padding: 4px 12px; border: 1px solid #22863a; border-radius: 3px; }
</style></head><body>
<div class="no-print">
  <button class="btn" onclick="window.print()">Print / Save PDF</button>
  <button class="btn-outline" onclick="window.close()">Close</button>
</div>
<div class="page">
<div class="header-band">
  <div class="brand">
    ${logoSrc ? `<img src="${logoSrc}" class="brand-logo" alt="NV" />` : ''}
    <div class="brand-divider"></div>
    <div>
      <div class="co-name">NV Construction</div>
      <div class="co-tagline">General Contractor</div>
      <div class="co-contact">management@nvim.co<br>nvconstructionco.com</div>
    </div>
  </div>
  <div class="doc-block">
    <div class="doc-type">Invitation to Bid</div>
    <div class="doc-title">${pkg.title}</div>
    <div class="doc-sub">Issued: ${genDate}</div>
  </div>
</div>
<div class="rule"></div>
<div class="body">

${dueStr ? `
<div class="due-box">
  <div>
    <div class="due-label">Bids Due</div>
    <div class="due-date">${dueStr}</div>
    <div class="due-warn">Late submissions will not be accepted</div>
  </div>
  <div style="font-size:9px;color:#555;text-align:right;">Submit via NV Construction<br>sub portal or email</div>
</div>` : ''}

<div class="project-grid">
  <div class="project-cell">
    <div class="cell-label">Project</div>
    <div class="cell-value">${pkg.title}</div>
    ${pkg.project_address ? `<div class="cell-sub">${pkg.project_address.replace(/\n/g,'<br>')}</div>` : ''}
  </div>
  <div class="project-cell">
    <div class="cell-label">Owner / Client</div>
    <div class="cell-value">${pkg.owner_name || 'NV Construction Client'}</div>
    <div class="cell-sub">c/o NV Construction, LLC — General Contractor</div>
  </div>
</div>

${pkg.description ? `<div class="section-eyebrow">Project Overview</div><div class="prose">${pkg.description.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</div>` : ''}

${pkg.scope_of_work ? `<div class="section-eyebrow">Scope of Work Narrative</div><div class="prose">${pkg.scope_of_work.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</div>` : ''}

${items.length > 0 ? `
<div class="section-eyebrow" style="margin-top:24px">Scope Items — Bidders Shall Confirm Coverage</div>
<p style="font-size:10px;color:#777;margin-bottom:10px;">For each item below, your bid shall explicitly state whether the scope is Included, Excluded, or provided as an Alternate.</p>
<table class="scope-table">
${Object.entries(byTrade).map(([trade, tItems]) => `
  <tr class="trade-hdr"><td colspan="2">${trade}</td></tr>
  ${tItems.map((item, i) => `<tr class="scope-row"><td class="scope-num">${i + 1}</td><td>${item.description}</td></tr>`).join('')}
`).join('')}
</table>` : ''}

${pkg.insurance_req ? `
<div class="section-eyebrow" style="margin-top:24px">Insurance &amp; Bonding Requirements</div>
<div class="req-box">${pkg.insurance_req.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</div>` : `
<div class="section-eyebrow" style="margin-top:24px">Insurance Requirements</div>
<div class="req-box">Subcontractors shall provide certificates of insurance naming NV Construction, LLC as additional insured. Minimum limits: General Liability $1,000,000 per occurrence / $2,000,000 aggregate. Workers Compensation as required by state law. Auto Liability $1,000,000 combined single limit.</div>`}

${pkg.bid_instructions ? `
<div class="section-eyebrow" style="margin-top:24px">Special Instructions</div>
<div class="prose">${pkg.bid_instructions.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</div>` : ''}

${planLinks.length > 0 ? `
<div class="section-eyebrow" style="margin-top:24px">Project Plans &amp; Documents</div>
<div class="plans-box">
${planLinks.map(p => p.url
  ? `<div class="plans-row"><span class="plans-name">📄 ${p.name}</span><a href="${p.url}" class="plans-link">Download</a></div>`
  : `<div class="plans-row"><span class="plans-name">📄 ${p.name}</span><span style="font-size:11px;color:#bbb;">Log in to portal</span></div>`
).join('')}
<p style="font-size:9px;color:#bbb;margin-top:10px;">Download links valid for 30 days. Plans also available at any time via the sub portal.</p>
</div>` : ''}

<div class="submit-box">
  <div class="submit-title">Bid Submission Instructions</div>
  <div class="submit-text">
    Submit your bid via the NV Construction subcontractor portal. Your submission should include your lump sum bid amount, a clear breakdown of any items you are excluding, and any qualifications or clarifications.<br><br>
    Questions regarding the scope of work or plans must be submitted no later than 48 hours before the bid due date. All addenda will be distributed through the portal.
  </div>
  <a href="${siteUrl}/submit" class="submit-link">Submit Bid in Portal</a>
</div>

<div class="notice">
  This Invitation to Bid does not commit NV Construction to award a contract. NV Construction reserves the right to reject any or all bids. Plans and specifications are available through the sub portal. This document is confidential and intended solely for invited bidders.
</div>

<div class="footer">
  <div>NV Construction, LLC &nbsp;·&nbsp; General Contractor &nbsp;·&nbsp; management@nvim.co</div>
  <div>ITB Issued ${genDate}</div>
</div>

</div>
</div>
</body></html>`)
    w.document.close()
  }

  async function loadEstDocs(estimateId) {
    const { data } = await supabase.from('estimate_docs').select('*').eq('estimate_id', estimateId).order('uploaded_at')
    setEstDocs(prev => ({ ...prev, [estimateId]: data || [] }))
  }

  // ── Business Development ─────────────────────────────────────────
  async function loadBD() {
    const [res, { data: bids }] = await Promise.all([
      fetch('/api/bd').then(r => r.json()),
      supabase.from('bid_packages').select('*, jobs(project_name, job_number, contract_value, status)').order('created_at', { ascending: false })
    ])
    setBdOpportunities(res.opportunities || [])
    setBdGoals(res.goals || [])
    setBdBidPackages(bids || [])
    const currentGoal = (res.goals || []).find(g => g.year === new Date().getFullYear())
    if (currentGoal) setBdGoalInput(String(currentGoal.revenue_goal))
    // Fetch forecast profit for all jobs
    const jobIds = nonPreviewJobs.map(j => j.id)
    if (jobIds.length > 0) {
      const pr = await authFetch('/api/job-profit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job_ids: jobIds }) })
      const pd = await pr.json()
      setBdProfits(pd.profits || {})
    }
    setBdLoaded(true)
  }

  async function loadVehicles() {
    const res = await fetch('/api/vehicles')
    const json = await res.json()
    setVehicles(json.data || [])
    setVehiclesLoaded(true)
  }

  async function loadMxReports() {
    const res = await authFetch('/api/maintenance-reports')
    const json = await res.json()
    const reports = json.data || []
    setMxReports(reports)
    const paths = reports.flatMap(r => (r.photos || []).map(p => p.path || p)).filter(Boolean)
    if (paths.length) {
      const { data } = await supabase.storage.from('daily-report-photos').createSignedUrls(paths, 3600)
      const map = {}
      data?.forEach(u => { map[u.path] = u.signedUrl })
      setMxPhotoUrls(map)
    }
    setMxLoaded(true)
  }

  async function uploadMxPhoto(file) {
    setUploadingMxPhoto(true)
    const ext = file.name.split('.').pop()
    const path = `maintenance/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
    const { error } = await supabase.storage.from('daily-report-photos').upload(path, file)
    if (!error) {
      const { data: su } = await supabase.storage.from('daily-report-photos').createSignedUrl(path, 3600)
      setMxPhotos(prev => [...prev, { path, name: file.name }])
      if (su?.signedUrl) setMxPhotoUrls(prev => ({ ...prev, [path]: su.signedUrl }))
    }
    setUploadingMxPhoto(false)
  }

  async function submitMxReport(e) {
    e.preventDefault()
    setSubmittingMx(true)
    const res = await authFetch('/api/maintenance-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...mxForm, current_hours: mxForm.current_hours || null, photos: mxPhotos }),
    })
    if (res.ok) {
      setMxForm({ report_date: '', equipment_name: '', current_hours: '', description: '' })
      setMxPhotos([])
      await loadMxReports()
    }
    setSubmittingMx(false)
  }

  async function sendMxReport(report) {
    if (sendingMxReport) return
    setSendingMxReport(report.id)
    try {
      const res = await authFetch('/api/maintenance-reports/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ report_id: report.id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Send failed')
      alert('Report sent to vivek@nvim.co and pwhite@nvim.co')
    } catch (e) {
      alert('Error sending report: ' + e.message)
    } finally {
      setSendingMxReport(null)
    }
  }

  async function deleteMxReport(id) {
    if (!confirm('Delete this report?')) return
    await authFetch(`/api/maintenance-reports?id=${id}`, { method: 'DELETE' })
    setMxReports(prev => prev.filter(r => r.id !== id))
  }

  async function printMxReport(report) {
    const paths = (report.photos || []).map(p => p.path || p).filter(Boolean)
    let signedUrls = {}
    if (paths.length) {
      const { data } = await supabase.storage.from('daily-report-photos').createSignedUrls(paths, 3600)
      data?.forEach(u => { signedUrls[u.path] = u.signedUrl })
    }
    openMaintenanceReportPrint(report, signedUrls)
  }

  async function loadVehicleLogs(vehicleId) {
    const res = await fetch(`/api/vehicle-logs?vehicle_id=${vehicleId}`)
    const json = await res.json()
    setVehicleLogs(prev => ({ ...prev, [vehicleId]: json.data || [] }))
  }

  async function submitApmVehicleLog(e, vehicleId) {
    e.preventDefault()
    setLoggingApmVehicle(true)
    setApmVehicleLogMsg(null)
    try {
      const r = await fetchJson(authFetch, '/api/vehicle-logs', jsonInit('POST', { vehicle_id: vehicleId, logged_by: profile.id, ...apmVehicleLogForm, mileage: apmVehicleLogForm.mileage || null }))
      if (!r.ok) throw new Error(r.error)
      setApmVehicleLogMsg({ type: 'ok', text: 'Log entry saved.' })
      setApmVehicleLogForm(f => ({ ...f, mileage: '', notes: '', log_date: todayCentral() }))
      loadVehicleLogs(vehicleId)
    } catch (err) {
      setApmVehicleLogMsg({ type: 'err', text: err.message })
    } finally {
      setLoggingApmVehicle(false)
    }
  }

  async function addVehicle(e) {
    e.preventDefault()
    setSavingVehicle(true)
    const body = { ...vehicleForm, year: vehicleForm.year ? parseInt(vehicleForm.year) : null, assigned_to: vehicleForm.assigned_to || null }
    const res = await fetch('/api/vehicles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const json = await res.json()
    setSavingVehicle(false)
    if (json.error) { setVehicleMsg({ type: 'err', text: json.error }); return }
    setVehicles(prev => [...prev, json.data])
    setVehicleForm({ name: '', make: '', model: '', year: '', vin: '', license_plate: '', color: '', assigned_to: '', notes: '' })
    setShowAddVehicle(false)
    setVehicleMsg({ type: 'ok', text: 'Vehicle added.' })
    setTimeout(() => setVehicleMsg(null), 3000)
  }

  async function saveVehicleEdit() {
    setSavingVehicleEdit(true)
    const body = { id: editingVehicleId, ...editVehicleForm, year: editVehicleForm.year ? parseInt(editVehicleForm.year) : null, assigned_to: editVehicleForm.assigned_to || null }
    const res = await fetch('/api/vehicles', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const json = await res.json()
    setSavingVehicleEdit(false)
    if (json.error) { setVehicleMsg({ type: 'err', text: json.error }); return }
    setVehicles(prev => prev.map(v => v.id === editingVehicleId ? json.data : v))
    setEditingVehicleId(null)
  }

  async function deleteVehicle(vehicleId) {
    if (!window.confirm('Delete this vehicle and all its logs?')) return
    await fetch('/api/vehicles', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: vehicleId }) })
    setVehicles(prev => prev.filter(v => v.id !== vehicleId))
    if (expandedVehicleId === vehicleId) setExpandedVehicleId(null)
  }

  function openVehiclePhoto(path) {
    if (!path) return
    const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/vehicle-photos/${path}`
    window.open(url, '_blank')
  }

  async function loadTools() {
    const res = await authFetch('/api/tools')
    const json = await res.json()
    // Retired tools keep their history but leave the active inventory.
    setTools((json.data || []).filter(t => t.status !== 'retired'))
    setToolsLoaded(true)
  }

  async function loadToolLogs(toolId) {
    const res = await fetch(`/api/tool-logs?tool_id=${toolId}`)
    const json = await res.json()
    setToolLogs(prev => ({ ...prev, [toolId]: json.data || [] }))
  }

  async function addTool(e) {
    e.preventDefault()
    setSavingTool(true)
    // Server sets status from the assignee (checked_out when assigned) and logs the checkout.
    const body = { ...toolForm, purchase_cost: toolForm.purchase_cost ? parseFloat(toolForm.purchase_cost) : null, assigned_to: toolForm.assigned_to || null, purchase_date: toolForm.purchase_date || null, status: toolForm.assigned_to ? 'checked_out' : 'available' }
    const res = await authFetch('/api/tools', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const json = await res.json().catch(() => ({ error: `Could not add tool (HTTP ${res.status}).` }))
    setSavingTool(false)
    if (json.error || !res.ok) { setToolMsg({ type: 'err', text: json.error || `Could not add tool (HTTP ${res.status}).` }); return }
    setTools(prev => [...prev, json.data].sort((a, b) => a.name.localeCompare(b.name)))
    setToolForm({ name: '', brand: '', model: '', serial_number: '', category: 'Power Tools', purchase_date: '', purchase_cost: '', condition: 'good', assigned_to: '', job_site: '', notes: '' })
    setShowAddTool(false)
    setToolMsg({ type: 'ok', text: 'Tool added.' })
    setTimeout(() => setToolMsg(null), 3000)
  }

  async function saveToolEdit() {
    setSavingToolEdit(true)
    const orig = tools.find(t => t.id === editingToolId)
    // Server ties status to the assignee and writes the check-in / check-out history.
    const body = { id: editingToolId, ...editToolForm, purchase_cost: editToolForm.purchase_cost ? parseFloat(editToolForm.purchase_cost) : null, assigned_to: editToolForm.assigned_to || null, purchase_date: editToolForm.purchase_date || null }
    const res = await authFetch('/api/tools', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const json = await res.json().catch(() => ({ error: `Could not save (HTTP ${res.status}).` }))
    setSavingToolEdit(false)
    if (json.error || !res.ok) { setToolMsg({ type: 'err', text: json.error || `Could not save (HTTP ${res.status}).` }); return }
    const newAssignee = editToolForm.assigned_to || null
    if ((orig?.assigned_to || null) !== newAssignee && toolLogs[editingToolId]) loadToolLogs(editingToolId)
    setTools(prev => prev.map(t => t.id === editingToolId ? json.data : t))
    setEditingToolId(null)
  }

  async function deleteTool(toolId) {
    if (!window.confirm('Retire this tool? It leaves the active inventory; its history is kept.')) return
    const res = await authFetch('/api/tools', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: toolId }) })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || json.error) { setToolMsg({ type: 'err', text: json.error || `Could not retire tool (HTTP ${res.status}).` }); return }
    setTools(prev => prev.filter(t => t.id !== toolId))
    if (expandedToolId === toolId) setExpandedToolId(null)
  }

  async function loadEmployees() {
    const res = await fetch('/api/employees')
    const data = await res.json()
    setEmployees(data.employees || [])
    setEmpLoaded(true)
  }

  async function loadEmpAllocations(employeeId) {
    const res = await fetch(`/api/employee-allocations?employee_id=${employeeId}`)
    const { data } = await res.json()
    setEmpAllocations(prev => ({ ...prev, [employeeId]: data || [] }))
  }

  async function saveEmployee() {
    if (!empForm.name.trim() || !empForm.weekly_salary) return
    setSavingEmp(true)
    const payload = {
      name: empForm.name.trim(),
      title: empForm.title.trim() || null,
      type: empForm.type,
      weekly_salary: parseFloat(empForm.weekly_salary) || 0,
      weekly_truck: empForm.weekly_truck ? parseFloat(empForm.weekly_truck) : null,
      weekly_healthcare: empForm.weekly_healthcare ? parseFloat(empForm.weekly_healthcare) : null,
      weekly_taxes: empForm.weekly_taxes ? parseFloat(empForm.weekly_taxes) : null,
    }
    const res = await fetch('/api/employees', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    const data = await res.json()
    if (data.error) { setEmpMsg({ text: data.error, ok: false }); setSavingEmp(false); return }
    setEmployees(prev => [...prev, data.employee].sort((a, b) => a.name.localeCompare(b.name)))
    setEmpForm({ name: '', title: '', type: 'w2', weekly_salary: '', weekly_truck: '', weekly_healthcare: '', weekly_taxes: '' })
    setShowAddEmp(false)
    setEmpMsg({ text: 'Employee added', ok: true })
    setSavingEmp(false)
    setTimeout(() => setEmpMsg(null), 3000)
  }

  async function updateEmployee() {
    if (!editingEmpId) return
    setSavingEmpEdit(true)
    const payload = {
      id: editingEmpId,
      name: editEmpForm.name,
      title: editEmpForm.title || null,
      type: editEmpForm.type,
      weekly_salary: parseFloat(editEmpForm.weekly_salary) || 0,
      weekly_truck: editEmpForm.weekly_truck ? parseFloat(editEmpForm.weekly_truck) : null,
      weekly_healthcare: editEmpForm.weekly_healthcare ? parseFloat(editEmpForm.weekly_healthcare) : null,
      weekly_taxes: editEmpForm.weekly_taxes ? parseFloat(editEmpForm.weekly_taxes) : null,
    }
    const res = await fetch('/api/employees', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    const data = await res.json()
    if (data.error) { setEmpMsg({ text: data.error, ok: false }); setSavingEmpEdit(false); return }
    setEmployees(prev => prev.map(e => e.id === editingEmpId ? data.employee : e))
    setEditingEmpId(null)
    setSavingEmpEdit(false)
  }

  async function archiveEmployee(id, active) {
    const res = await fetch('/api/employees', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, active: !active }) })
    const data = await res.json()
    if (data.error) return
    setEmployees(prev => prev.map(e => e.id === id ? data.employee : e))
  }

  async function saveBdOpportunity() {
    if (!addBdForm.project_name.trim()) return
    setSavingBd(true)
    const res = await fetch('/api/bd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(addBdForm) })
    const data = await res.json()
    if (data.error) { setBdMsg({ text: data.error, ok: false }); setSavingBd(false); return }
    setBdOpportunities(prev => [data.opportunity, ...prev])
    setAddBdForm({ project_name: '', client_name: '', stage: 'prospect', bid_amount: '', contract_value: '', bid_date: '', trade_type: '', notes: '' })
    setShowAddBd(false)
    setSavingBd(false)
  }

  async function updateBdOpportunity() {
    if (!editingBdId) return
    setSavingBdEdit(true)
    const res = await fetch('/api/bd', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: editingBdId, ...editBdForm }) })
    const data = await res.json()
    if (data.error) { setBdMsg({ text: data.error, ok: false }); setSavingBdEdit(false); return }
    setBdOpportunities(prev => prev.map(o => o.id === editingBdId ? { ...o, ...editBdForm } : o))
    setEditingBdId(null)
    setSavingBdEdit(false)
    setBdMsg({ text: 'Saved', ok: true })
    setTimeout(() => setBdMsg(null), 2000)
  }

  async function deleteBdOpportunity(id) {
    if (!confirm('Delete this opportunity?')) return
    await fetch('/api/bd', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    setBdOpportunities(prev => prev.filter(o => o.id !== id))
    if (expandedBd === id) setExpandedBd(null)
  }

  async function saveBdGoal() {
    setSavingBdGoal(true)
    const res = await fetch('/api/bd', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'goal', year: bdYear, revenue_goal: bdGoalInput }) })
    const data = await res.json()
    if (!data.error) {
      setBdGoals(prev => {
        const exists = prev.find(g => g.year === bdYear)
        if (exists) return prev.map(g => g.year === bdYear ? { ...g, revenue_goal: parseFloat(bdGoalInput) || 0 } : g)
        return [...prev, { year: bdYear, revenue_goal: parseFloat(bdGoalInput) || 0 }]
      })
      setBdMsg({ text: 'Goal saved', ok: true })
      setTimeout(() => setBdMsg(null), 2000)
    }
    setSavingBdGoal(false)
  }

  async function uploadEstDoc(estimateId, file) {
    setUploadingEstDoc(estimateId)
    const path = `${estimateId}/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('estimate-docs').upload(path, file)
    if (!error) {
      await supabase.from('estimate_docs').insert({ estimate_id: estimateId, file_name: file.name, storage_path: path })
      await loadEstDocs(estimateId)
    } else {
      alert('Upload error: ' + error.message)
    }
    setUploadingEstDoc(null)
  }

  async function openEstDoc(path) {
    const { data } = await supabase.storage.from('estimate-docs').createSignedUrl(path, 3600)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  async function convertToJob(estimate) {
    if (!convertJobForm.job_number.trim()) { alert('Job number is required.'); return }
    if (!(await confirmJobNumberFree(convertJobForm.job_number))) return
    setConvertingJob(true)
    const lines = estimate.estimate_line_items || []
    // Shared estimate math (per-line % / flat overrides, global flat, actual
    // tax_rate on raw cost, tax not marked up) — same as the Estimator and
    // /api/estimates/to-job. Budget lines include one sales-tax line so the
    // budget reconciles with the contract total.
    const total = estimateTotal(estimate, lines)
    const budgetLines = mapEstimateLinesToBudget(estimate, lines)
    const { data: job, error: jobError } = await supabase.from('jobs').insert({
      job_number: convertJobForm.job_number.trim(),
      project_name: estimate.project_name,
      location: estimate.address || null,
      contract_value: total || null,
      start_date: convertJobForm.start_date || null,
      status: 'active',
    }).select('id').single()
    if (jobError) { alert('Error creating job: ' + jobNumberSaveError(jobError, convertJobForm.job_number)); setConvertingJob(false); return }
    if (budgetLines.length > 0) {
      const { error: budgetErr } = await supabase.from('budget_items').insert(
        budgetLines.map(l => ({
          job_id: job.id,
          description: l.description,
          budget_amount: l.budget_amount,
          owner_amount: l.owner_amount,
          sort_order: l.sort_order,
          category: 'General',
        }))
      )
      if (budgetErr) alert('Job created, but its budget lines could not be saved: ' + budgetErr.message + '\nAdd them on the job Budget tab.')
    }
    await supabase.from('estimates').update({ status: 'won' }).eq('id', estimate.id)
    setConvertingJob(false)
    setConvertingEst(null)
    router.push(`/jobdetail?id=${job.id}&tab=budget`)
  }

  // prompt115: every dashboard job list / count / picker reads this, so a later setJobs can't
  // bring the role-preview seed jobs back. Kept above the loading early return (hook order).
  const nonPreviewJobs = useMemo(() => (jobs || []).filter(j => !isHiddenJob(j)), [jobs]) // prompt122: preview seeds + test allowlist

  if (loading) return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--nv-surface-alt)', color: 'var(--nv-text-secondary)' }}>Loading...</div>

  // "Possible duplicate" on the billing review list (same company + invoice #, or amount + period)
  const billingDups = findDuplicateBillings(submissions)
  const filtered = submissions.filter(s => {
    if (filterStatus === 'unsigned_waiver') return s.status === 'approved' && !s.lien_waiver_signed_at
    return (!filterStatus || s.status === filterStatus) && (!filterJob || s.jobs?.job_number === filterJob)
  }).sort((a, b) => filterStatus === 'unsigned_waiver' ? new Date(a.submitted_at) - new Date(b.submitted_at) : 0)
  const pending = submissions.filter(s => s.status === 'pending')
  const totalThisWeek = submissions.filter(s => new Date(s.submitted_at) > new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)).reduce((a, s) => a + (s.amount_billed || 0), 0)
  const thirtyDaysFromNow = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
  // A COI is still valid on its expiration date; expired starts the day after (Central), same as the directory list.
  const expiredCOIs = directory.filter(s => s.status === 'approved' && s.coi_expiration && isBeforeTodayCentral(s.coi_expiration))
  const expiringSoonCOIs = directory.filter(s => s.status === 'approved' && s.coi_expiration && !isBeforeTodayCentral(s.coi_expiration) && new Date(s.coi_expiration + 'T00:00:00') < thirtyDaysFromNow)
  const missingCOIs = directory.filter(s => s.status === 'approved' && !s.coi_url)
  const expiringCOIs = [...expiredCOIs, ...expiringSoonCOIs]
  const filteredDir = directory.filter(s => {
    if (filterDirStatus && s.status !== filterDirStatus) return false
    if (filterTrade && s.trade !== filterTrade) return false
    if (searchDir && !s.company_name?.toLowerCase().includes(searchDir.toLowerCase()) && !s.contact_name?.toLowerCase().includes(searchDir.toLowerCase())) return false
    if (coiFilter === 'expired') return expiredCOIs.some(e => e.id === s.id)
    if (coiFilter === 'expiring') return expiringSoonCOIs.some(e => e.id === s.id)
    if (coiFilter === 'missing') return missingCOIs.some(e => e.id === s.id)
    return true
  })
  const dupGroupsMap = {}
  directory.forEach(s => {
    const k = s.company_name?.toLowerCase().trim() || ''
    if (!k) return
    if (!dupGroupsMap[k]) dupGroupsMap[k] = []
    dupGroupsMap[k].push(s)
  })
  const duplicateGroups = Object.values(dupGroupsMap)
    .filter(g => g.length > 1)
    .map(g => g.map(e => ({
      ...e,
      _score: (e.status === 'approved' ? 100 : 0) +
        [e.email, e.phone, e.contact_name, e.address, e.trade, e.license_number, e.coi_url, e.w9_url, e.scope_description].filter(Boolean).length
    })).sort((a, b) => b._score - a._score))
  const duplicateNames = new Set(duplicateGroups.flatMap(g => g.map(e => e.company_name?.toLowerCase().trim())))
  const pendingApps = directory.filter(s => s.status === 'pending').length
  const activeJobs = nonPreviewJobs.filter(isActiveStatusJob)
  const billedByJob = submissions.reduce((map, sub) => {
    if (sub.status === 'approved') map[sub.job_id] = (map[sub.job_id] || 0) + (sub.amount_billed || 0)
    return map
  }, {})
  const pendingByJob = submissions.reduce((map, sub) => {
    if (sub.status === 'pending') { map[sub.job_id] = (map[sub.job_id] || 0) + 1 }
    return map
  }, {})
  const PAGE_SIZE = 25
  const pagedFiltered = filtered.slice(0, billingPage * PAGE_SIZE)

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'
  const firstName = profile?.full_name?.split(' ')[0] || 'there'
  const isLandon = profile?.full_name?.toLowerCase() === 'landon moore'
  const todayStr = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  const pendingTotal = pending.reduce((sum, sub) => sum + (sub.amount_billed || 0), 0)
  const unsignedWaivers = submissions.filter(s => s.status === 'approved' && !s.lien_waiver_signed_at)
  const billingBadge = pending.length || null
  const dirBadge = (pendingApps + expiredCOIs.length + expiringSoonCOIs.length + missingCOIs.length) || null
  const myWorkTotal = myWork ? ((myWork.salesTasks?.length || 0) + (myWork.rfis?.length || 0) + (myWork.billing?.length || 0) + (myWork.actionItems?.length || 0) + (myWork.milestones?.length || 0)) : null
  const myWorkBadge = myWorkTotal || null
  const notifBadge = pmNotifUnread || null
  const visibleJobIds = new Set(nonPreviewJobs.map(j => j.id))
  const lookaheadsToReview = lookaheadReview.filter(l => visibleJobIds.has(l.job_id))
  const lookaheadBadge = lookaheadsToReview.length || null
  const canApproveDc = DC_APPROVER_ROLES.has(profile?.role)
  const dcPending = dcQueue || []
  const dcBadge = (canApproveDc && dcPending.length) || null

  // p() checks the permissions table when loaded, falls back to role-based defaults while loading
  const p = userPerms
  const can = (key, fallback) => isPrincipal(profile?.role) ? true : p ? p.has(key) : fallback

  const navGroups = [
    {
      items: [
        { tab: 'overview',      label: 'Overview',       icon: <IconHome /> },
        { tab: 'my-work',       label: 'My Work',        icon: <IconClipboard />, badge: myWorkBadge },
        { tab: 'notifications', label: 'Notifications',  icon: <IconBell />,      badge: notifBadge },
      ]
    },
    {
      label: 'Projects',
      items: [
        { tab: 'jobs',        label: 'Commercial',  icon: <IconBriefcase /> },
        { tab: 'residential', label: 'Residential', icon: <IconResidential /> },
        { tab: 'lookahead',   label: 'Lookahead',   icon: <IconCal />, badge: lookaheadBadge },
      ]
    },
    {
      label: 'Financials',
      items: [
        { tab: 'billing', label: 'Billing', icon: <IconDollar />, badge: billingBadge },
        ...(canApproveDc ? [{ tab: 'direct-costs', label: 'Costs to Approve', icon: <IconReceipt />, badge: dcBadge }] : []),
        { tab: 'orders',  label: 'Orders',  icon: <IconBox /> },
      ]
    },
    {
      label: 'People',
      items: [
        { tab: 'directory', label: 'Companies', icon: <IconUsers />, badge: dirBadge },
        ...(isPrincipal(profile?.role) ? [{ tab: 'nv-directory', label: 'NV Team',   icon: <IconBuilding /> }] : []),
        ...(isPrincipal(profile?.role) ? [{ tab: 'employees',    label: 'Employees', icon: <IconUsers /> }]    : []),
      ]
    },
    ...(can('tab.vehicles', ['principal', 'pm', 'apm'].includes(profile?.role)) ? [{
      label: 'Equipment',
      items: [
        { tab: 'vehicles', label: profile?.role === 'apm' ? 'My Vehicle' : 'Fleet', icon: <IconTruck /> },
        ...(can('tab.tools', ['principal', 'pm', 'apm'].includes(profile?.role)) ? [{ tab: 'tools', label: 'Tools', icon: <IconWrench /> }] : []),
        ...(isLandon ? [{ tab: 'maintenance', label: 'Maintenance Report', icon: <IconWrench /> }] : []),
      ]
    }] : []),
    {
      label: 'Business',
      items: [
        ...(can('tab.estimator', true) ? [{ tab: 'estimator', label: 'Estimator', icon: <IconCalc /> }] : []),
        ...(isPrincipal(profile?.role) ? [{ tab: 'bd', label: 'Business Dev', icon: <IconTrend /> }] : []),
        ...(can('tab.calendar',  true) ? [{ tab: 'calendar', label: 'Calendar', icon: <IconCal /> }] : []),
      ]
    },
    ...(isPrincipal(profile?.role) ? [{
      items: [{ tab: 'permissions', label: 'Permissions', icon: <IconKey /> }]
    }] : []),
  ].filter(g => !g.items || g.items.length > 0)
  const navItems = navGroups.flatMap(g => g.items)
  navKeysRef.current = navItems.map(i => i.tab)

  return (
    <div style={s.page}>
      <style>{`
        /* Nav sidebar interactions */
        .nv-nav-btn { transition: background 0.12s ease, color 0.12s ease !important; }
        .nv-nav-btn:hover { background: rgba(255,255,255,0.06) !important; color: rgba(255,255,255,0.85) !important; }
        /* !important: s.navItem sets an inline outline: none */
        .nv-nav-btn:focus-visible { outline: 2px solid #e8590c !important; outline-offset: -2px; }

        /* Inner section tabs */
        .nv-inner-tab { transition: color 0.12s ease, border-color 0.12s ease !important; position: relative; }
        .nv-inner-tab:hover { color: var(--nv-orange-text) !important; }

        /* Stat cards */
        .nv-stat-card { transition: border-color 0.15s ease, box-shadow 0.15s ease !important; cursor: default; }
        /* Prompt 160A: no hover change on plain cards (these also cancel the shared globals.css glow on this page) */
        .nv-stat-card:hover { border-color: var(--nv-border) !important; box-shadow: var(--nv-shadow-panel) !important; }
        .nv-stat-card.nv-dash-kpi-link:hover { border-color: var(--nv-border-strong) !important; }
        @media (max-width: 640px) { .nv-dash-kpi { padding: 14px !important; } }

        /* Kanban / list cards */
        .nv-kanban-card { transition: box-shadow 0.12s ease, border-color 0.12s ease !important; }
        .nv-kanban-card:hover { box-shadow: 0 1px 3px rgba(31,35,40,0.08) !important; border-color: var(--nv-border-strong) !important; }

        /* Metric cards */
        .nv-metric-card { transition: border-color 0.15s ease, box-shadow 0.15s ease !important; }
        .nv-metric-card:hover { border-color: var(--nv-border) !important; box-shadow: none !important; }

        /* Prompt 160A: Billing Calendar cells and chips */
        .nv-dash-cal-cell { min-width: 0; min-height: 80px; padding: 6px; }
        .nv-dash-cal-chip { padding: 2px 5px; overflow-wrap: anywhere; }
        @media (max-width: 640px) {
          .nv-dash-cal-cell { min-height: 56px; padding: 3px; }
          .nv-dash-cal-chip { padding: 1px 3px; }
        }

        /* Prompt 117: nav badge pulse and sidebar orange accent line removed (quiet nav). */
        /* Mobile more drawer */
        @media (max-width: 640px) { .rx-more-drawer { display: block !important; } }

        /* Costs to Approve: table on wide screens, stacked cards on narrow ones */
        .dcq-row { display: grid; grid-template-columns: 28px minmax(130px,1.3fr) minmax(90px,1fr) minmax(130px,1.6fr) minmax(160px,1.4fr) 100px 86px minmax(90px,1fr) 64px 230px; gap: 10px; align-items: center; padding: 14px 14px; border-bottom: 1px solid var(--nv-border-dim); font-size: 14px; color: var(--nv-text-primary); }
        .dcq-head { font-size: 13px; font-weight: 600; color: var(--nv-text-secondary); background: var(--nv-surface-alt); }
        .dcq-lbl { display: none; }
        .dcq-num { text-align: right; font-variant-numeric: tabular-nums; }
        .dcq-actions { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
        @media (max-width: 1100px) {
          .dcq-head { display: none; }
          .dcq-row { grid-template-columns: 28px 1fr 1fr; gap: 6px 12px; padding: 14px; }
          .dcq-row > .dcq-check { grid-row: span 6; align-self: start; }
          .dcq-row > .dcq-wide, .dcq-row > .dcq-line { grid-column: 2 / -1; }
          .dcq-lbl { display: block; font-size: 12px; font-weight: 600; color: var(--nv-text-secondary); }
          .dcq-num { text-align: left; }
          .dcq-actions { justify-content: flex-start; }
          .dcq-actions button { flex: 1 1 auto; min-height: 40px; }
        }

        /* Buttons */
        .nv-btn { transition: opacity 0.12s ease !important; }
        .nv-btn:hover { opacity: 0.88 !important; }
        .nv-btn:active { opacity: 0.75 !important; }

        /* Table row hover */
        .nv-table-row:hover { background: #F8F7F3 !important; }

        /* Bottom nav (mobile) */
        .rx-bottom-nav { background: var(--nv-surface) !important; border-top: 1px solid var(--nv-border) !important; }

        /* Prompt 160B: dashboard content width and padding (main only; the nav is not touched) */
        main.rx-content { min-width: 0; box-sizing: border-box; }
        main.rx-content.nv-estimator { padding: 32px !important; }
        @media (min-width: 641px) and (max-width: 900px) {
          main.rx-content { padding-left: 16px !important; padding-right: 16px !important; }
          main.rx-content.nv-estimator { padding: 16px !important; }
        }
        @media (max-width: 640px) {
          main.rx-content.nv-estimator { padding: calc(1rem + env(safe-area-inset-top)) 12px 0 !important; }
          /* after the shorthand above: every tab clears the bottom nav */
          main.rx-content, main.rx-content.nv-estimator { padding-bottom: calc(96px + env(safe-area-inset-bottom)) !important; }
        }

        /* Prompt 160B: estimate list (EstimatorHome.js) */
        .nv-est-row { gap: 12px; }
        .nv-est-name { white-space: normal !important; overflow: visible !important; overflow-wrap: break-word; }
        .nv-est-meta { white-space: normal; overflow-wrap: break-word; }
        @media (max-width: 1100px) {
          .nv-est-row { flex-direction: column !important; align-items: stretch !important; gap: 10px; }
          .nv-est-left { flex: 0 0 auto !important; width: 100%; }
          .nv-est-right { margin-left: 0 !important; flex-wrap: wrap; }
        }
        @media (max-width: 640px) {
          .nv-est-search { flex: 1 1 100% !important; width: 100%; min-width: 0 !important; box-sizing: border-box; }
        }

        /* Prompt 160B: Employees and Permissions tables scroll inside their own wrapper */
        .nv-dash-table-scroll { width: 100%; max-width: 100%; min-width: 0; overflow-x: auto; -webkit-overflow-scrolling: touch; position: relative; }
        .nv-dash-emp-table > thead > tr > th { white-space: nowrap; }
        .nv-dash-emp-row > td:nth-child(n+4), .nv-dash-emp-row > td:last-child button { white-space: nowrap; }
        .nv-dash-emp-name { position: sticky; left: 0; z-index: 2; background: var(--nv-surface); }
        .nv-dash-emp-type { display: inline-block; white-space: nowrap; word-break: normal; }
        .nv-dash-emp-total { display: inline-block; position: sticky; left: 12px; background: var(--nv-surface); }
        @media (max-width: 1100px) { .nv-dash-emp-table { min-width: 1080px; } }
        @media (max-width: 640px) {
          .nv-dash-emp-card { padding: 14px !important; }
          /* 132px + 8 role columns of 78px, so the first column is not stretched past 132px */
          .nv-dash-perm-table { min-width: 756px !important; }
          .nv-dash-perm-feature { width: 132px !important; min-width: 132px; max-width: 132px; white-space: normal; overflow-wrap: break-word; }
        }
        /* fixed size: the shared 44px phone tap-target rule stretched these switches */
        .nv-dash-perm-toggle { width: 34px !important; min-width: 34px !important; max-width: 34px !important; height: 19px !important; min-height: 19px !important; max-height: 19px !important; flex: 0 0 34px; flex-shrink: 0; padding: 0 !important; box-sizing: border-box; vertical-align: middle; }

        /* Prompt 160B: Commercial job cards and search */
        .nv-project-grid.nv-dash-jobs-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
        .nv-dash-jobs-grid > * { min-width: 0; }
        .nv-dash-job-figs { flex-wrap: wrap; gap: 8px 20px !important; }
        .nv-dash-job-figs > div { min-width: 0; max-width: 100%; }
        .nv-dash-job-figs > div > div:last-child { white-space: nowrap; }
        @media (max-width: 1100px) { .nv-project-grid.nv-dash-jobs-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
        @media (max-width: 640px) { .nv-project-grid.nv-dash-jobs-grid { grid-template-columns: minmax(0, 1fr); } }
        @media (min-width: 641px) and (max-width: 1100px) {
          .nv-dash-jobs-search { flex: 1 1 100% !important; width: 100%; min-width: 0 !important; box-sizing: border-box; }
        }

        /* Prompt 160B: Orders job filter. Long job names made it wider than the screen, which cut off the native arrow. */
        .nv-dash-orders-job { max-width: 100%; min-width: 0; text-overflow: ellipsis; }
        @media (max-width: 640px) {
          .nv-dash-orders-job { -webkit-appearance: none; appearance: none; padding-right: 36px !important; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none' stroke='%23565A60' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M2.5 4.5 6 8l3.5-3.5'/%3E%3C/svg%3E") !important; background-repeat: no-repeat !important; background-position: right 12px center !important; }
        }

        /* Prompt 160C: Overview and Billing Calendar */
        /* Calendar: seven equal columns; text never breaks inside a word (the full label is in each chip title) */
        .nv-dash-cal-grid { grid-template-columns: repeat(7, minmax(0, 1fr)) !important; grid-auto-columns: minmax(0, 1fr); min-width: 0; }
        .nv-dash-cal-grid > .nv-dash-cal-head,
        .nv-dash-cal-grid > .nv-dash-cal-cell { min-width: 0; max-width: 100%; box-sizing: border-box; word-break: normal; overflow-wrap: normal; hyphens: manual; }
        .nv-dash-cal-grid .nv-dash-cal-chip { display: block; min-width: 0; max-width: 100%; box-sizing: border-box; white-space: normal; word-break: normal; overflow-wrap: normal; hyphens: manual; overflow: hidden; text-overflow: ellipsis; }
        @media (max-width: 640px) {
          .nv-dash-cal-grid > .nv-dash-cal-cell { padding-left: 2px; padding-right: 2px; }
          .nv-dash-cal-grid .nv-dash-cal-chip { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 1px 2px; font-size: 12px !important; font-weight: 500 !important; letter-spacing: -0.2px !important; line-height: 1.2 !important; }
        }
        /* Overview KPI grid only (marked by its first card); other rx-stats grids are not touched */
        .rx-stats:has(> .nv-dash-kpi-first) { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; }
        @media (min-width: 901px) and (max-width: 1199px) {
          .rx-stats:has(> .nv-dash-kpi-first) { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
        }
        @media (max-width: 900px) {
          .rx-stats:has(> .nv-dash-kpi-first) { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
        }
        .rx-stats:has(> .nv-dash-kpi-first) > *,
        .rx-stats:has(> .nv-dash-kpi-first) > * * { word-break: normal; overflow-wrap: normal; hyphens: manual; }
        .nv-dash-kpi-tail { white-space: nowrap; }
      `}</style>

      {/* ── COVER PHOTO PICKER MODAL ── */}
      {coverPickerJob && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => { setCoverPickerJob(null); setCoverMsg('') }}>
          <div style={{ background: 'var(--nv-surface)', borderRadius: '12px', width: '100%', maxWidth: '580px', maxHeight: '88vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }} onClick={e => e.stopPropagation()}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--nv-border-dim)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0, background: 'var(--nv-surface)', zIndex: 1 }}>
              <div>
                <p style={{ margin: 0, fontSize: '12px', fontWeight: '700', color: 'var(--nv-orange-text)' }}>Cover Photo</p>
                <p style={{ margin: '2px 0 0', fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>#{coverPickerJob.job_number} — {coverPickerJob.project_name}</p>
              </div>
              <button onClick={() => { setCoverPickerJob(null); setCoverMsg('') }} style={{ background: 'none', border: 'none', fontSize: '22px', color: 'var(--nv-text-secondary)', cursor: 'pointer', padding: '2px 8px', lineHeight: 1 }}>✕</button>
            </div>
            <div style={{ padding: '18px 20px' }}>
              {/* Upload */}
              <div style={{ marginBottom: '20px' }}>
                <p style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-primary)', textTransform: 'uppercase' }}>Upload new cover</p>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', padding: '8px 16px', background: uploadingCover ? 'var(--nv-surface-alt)' : 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '7px', cursor: uploadingCover ? 'not-allowed' : 'pointer', fontSize: '14px', color: 'var(--nv-text-primary)', transition: 'border-color 0.1s' }}>
                  {uploadingCover ? 'Uploading…' : 'Choose photo'}
                  <input type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} disabled={uploadingCover} onChange={e => { const f = e.target.files?.[0]; if (f) uploadCover(f, coverPickerJob.id); e.target.value = '' }} />
                </label>
                <span style={{ marginLeft: '10px', fontSize: '12px', color: 'var(--nv-text-tertiary)' }}>JPEG, PNG or WebP</span>
                {coverMsg && <p style={{ margin: '8px 0 0', fontSize: '13px', color: 'var(--nv-red)' }}>{coverMsg}</p>}
              </div>
              {/* Existing photos */}
              {coverPickerLoading && <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', margin: 0 }}>Loading project photos…</p>}
              {!coverPickerLoading && coverPickerPhotos.length > 0 && (
                <div>
                  <p style={{ margin: '0 0 10px', fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-primary)', textTransform: 'uppercase' }}>Pick from project photos</p>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                    {coverPickerPhotos.map(photo => {
                      const tp = photo.storage_path.replace(/\.jpg$/i, '_thumb.jpg')
                      const url = coverPickerPhotoUrls[tp] || coverPickerPhotoUrls[photo.storage_path]
                      return (
                        <div key={photo.id} onClick={() => saveCover(coverPickerJob.id, photo.storage_path)} style={{ paddingBottom: '66%', position: 'relative', overflow: 'hidden', borderRadius: '7px', cursor: 'pointer', background: 'var(--nv-surface-inset)', border: '2px solid transparent', transition: 'border-color 0.1s' }}
                          onMouseEnter={e => e.currentTarget.style.borderColor = '#e8590c'} onMouseLeave={e => e.currentTarget.style.borderColor = 'transparent'}>
                          {url ? <img src={url} alt="" loading="lazy" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} /> : <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--nv-text-tertiary)', fontSize: '12px' }}>No preview</div>}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
              {!coverPickerLoading && coverPickerPhotos.length === 0 && (
                <p style={{ color: 'var(--nv-text-tertiary)', fontSize: '14px', margin: 0 }}>No project photos yet. Upload a cover above, or add photos via the Field portal.</p>
              )}
              {coverPickerJob.cover_image_path && (
                <div style={{ marginTop: '18px', paddingTop: '14px', borderTop: '1px solid var(--nv-border-dim)' }}>
                  <button onClick={() => removeCover(coverPickerJob.id)} style={{ fontSize: '13px', color: 'var(--nv-red)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>Remove current cover</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── SUBCONTRACT EDITOR MODAL ── */}
      {subcontractModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '10px', width: '100%', maxWidth: '640px', maxHeight: '90vh', overflow: 'auto' }}>
            <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--nv-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-orange-text)', margin: 0 }}>Subcontract</p>
                <p style={{ fontSize: '16px', fontWeight: '800', color: 'var(--nv-text-primary)', margin: '3px 0 0' }}>{subcontractModal.sub.company_name}</p>
              </div>
              <button onClick={() => setSubcontractModal(null)} style={{ background: 'none', border: 'none', color: 'var(--nv-text-secondary)', fontSize: '20px', cursor: 'pointer', padding: '4px 8px' }}>✕</button>
            </div>

            {loadingSubcontractModal ? (
              <div style={{ padding: '40px', textAlign: 'center', color: 'var(--nv-text-secondary)' }}>Loading…</div>
            ) : (
              <div style={{ padding: '24px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                  <div>
                    <label style={s.label}>Contract Value ($)</label>
                    <input style={s.input} type="number" value={subcontractForm.contract_value} onChange={e => setSubcontractForm(f => ({ ...f, contract_value: e.target.value }))} placeholder="0.00" />
                  </div>
                  <div>
                    <label style={s.label}>Retainage (%)</label>
                    <input style={s.input} type="number" value={subcontractForm.retainage_pct} onChange={e => setSubcontractForm(f => ({ ...f, retainage_pct: e.target.value }))} placeholder="10" />
                  </div>
                </div>
                <div style={{ marginBottom: '14px' }}>
                  <label style={s.label}>Start Date</label>
                  <input style={s.input} type="date" value={subcontractForm.start_date} onChange={e => setSubcontractForm(f => ({ ...f, start_date: e.target.value }))} />
                </div>
                <div style={{ marginBottom: '14px' }}>
                  <label style={s.label}>Scope of Work</label>
                  <textarea style={{ ...s.input, minHeight: '100px', resize: 'vertical', fontFamily: 'monospace', fontSize: '13px' }} value={subcontractForm.description} onChange={e => setSubcontractForm(f => ({ ...f, description: e.target.value }))} placeholder="Describe the scope of work…" />
                </div>
                <div style={{ marginBottom: '24px' }}>
                  <label style={s.label}>Special Terms / Notes <span style={{ color: 'var(--nv-text-secondary)', fontWeight: '400' }}>(optional — appended to standard terms)</span></label>
                  <textarea style={{ ...s.input, minHeight: '80px', resize: 'vertical' }} value={subcontractForm.special_terms} onChange={e => setSubcontractForm(f => ({ ...f, special_terms: e.target.value }))} placeholder="Any project-specific terms, payment schedule details, or notes…" />
                </div>
                {!subcontractModal.pkg.job_id && (
                  <div style={{ background: 'var(--nv-yellow-bg)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '6px', padding: '10px 14px', marginBottom: '16px', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                    ⚠ This bid package hasn't been converted to a job yet. Save will store the subcontract, but it won't appear in the sub portal until a job is linked.
                  </div>
                )}
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    style={{ ...s.btn('orange'), opacity: savingSubcontract ? 0.6 : 1 }}
                    disabled={savingSubcontract}
                    onClick={async () => {
                      const id = await saveSubcontract()
                      if (id) {
                        generateSubcontractPDF(subcontractModal.pkg, subcontractModal.sub, subcontractForm)
                      }
                    }}
                  >
                    {savingSubcontract ? 'Saving…' : 'Save & Print PDF'}
                  </button>
                  <button
                    style={{ ...s.btn('gray'), opacity: savingSubcontract ? 0.6 : 1 }}
                    disabled={savingSubcontract}
                    onClick={async () => {
                      await saveSubcontract()
                      if (!savingSubcontract) setSubcontractModal(null)
                    }}
                  >
                    {savingSubcontract ? 'Saving…' : subcontractRowId ? 'Save Changes' : 'Save'}
                  </button>
                  <button style={s.btn('gray')} onClick={() => setSubcontractModal(null)}>Cancel</button>
                </div>
                {subcontractRowId && <p style={{ fontSize: '12px', color: 'var(--nv-green)', marginTop: '10px' }}>✓ Saved — visible in sub portal</p>}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── SIDEBAR ── */}
      <nav style={s.sidebar} className="rx-sidebar">
        <div style={s.sidebarTop}>
          <img src="/logo.png" alt="NV" style={s.sidebarLogo} />
          <p style={s.sidebarBrand}>NV Construction</p>
          <p style={s.sidebarRole}>PM Dashboard</p>
          <p style={s.sidebarUser}>{profile?.full_name}</p>
        </div>
        <div style={s.sidebarNav}>
          {navGroups.map((group, gi) => (
            <div key={gi}>
              {group.label && (
                <div style={{ ...s.navGroupLabel, padding: gi === 0 ? '10px 1rem 4px' : '14px 1rem 4px' }}>
                  {group.label}
                </div>
              )}
              {group.items.map(({ tab, label, icon, badge }) => (
                <button key={tab} className="nv-nav-btn" style={s.navItem(activeTab === tab)} onClick={() => setActiveTab(tab)}>
                  <span style={{ flexShrink: 0, display: 'flex', alignItems: 'center' }}>{icon}</span>
                  {label}
                  {badge ? <span style={s.navBadge}>{badge}</span> : null}
                </button>
              ))}
            </div>
          ))}
          <div style={{ ...s.navGroupLabel, padding: '14px 1rem 4px' }}>Divisions</div>
          <a href="/sales?division=metal_buildings" style={{ display: 'flex', alignItems: 'center', gap: '9px', padding: '9px 1rem', cursor: 'pointer', background: 'transparent', color: 'rgba(255,255,255,0.55)', fontSize: '14px', fontWeight: '400', border: 'none', width: '100%', textAlign: 'left', textDecoration: 'none' }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
            Metal Buildings
          </a>
          <a href="/sales?division=commercial_roofing" style={{ display: 'flex', alignItems: 'center', gap: '9px', padding: '9px 1rem', cursor: 'pointer', background: 'transparent', color: 'rgba(255,255,255,0.55)', fontSize: '14px', fontWeight: '400', border: 'none', width: '100%', textAlign: 'left', textDecoration: 'none' }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
            Commercial Roofing
          </a>
        </div>
        <div style={s.sidebarBottom}>
          <button style={s.sidebarSignOut} onClick={async () => { await supabase.auth.signOut(); router.push('/login') }}>Sign out</button>
        </div>
      </nav>

      {/* ── BOTTOM NAV (mobile only) ── */}
      <div className="rx-bottom-nav" style={{ display: 'none' }}>
        {(isLandon ? [
          { tab: 'overview',     icon: <IconHome />,       label: 'Home' },
          { tab: 'jobs',         icon: <IconBriefcase />,  label: 'Jobs' },
          { tab: 'billing',      icon: <IconDollar />,     label: 'Billing' },
          { tab: 'maintenance',  icon: <IconWrench />,     label: 'Maintenance' },
        ] : [
          { tab: 'overview',  icon: <IconHome />,       label: 'Home' },
          { tab: 'jobs',      icon: <IconBriefcase />,  label: 'Jobs' },
          { tab: 'billing',   icon: <IconDollar />,     label: 'Billing' },
          { tab: 'directory', icon: <IconUsers />,      label: 'Subs' },
        ]).map(({ tab, icon, label }) => (
          <button key={tab}
            onClick={() => { setActiveTab(tab); setMobileMoreOpen(false) }}
            style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', color: activeTab === tab ? 'var(--nv-orange-text)' : 'var(--nv-text-tertiary)', cursor: 'pointer', gap: '3px', fontSize: '12px', fontWeight: activeTab === tab ? '700' : '400', padding: '8px 0' }}>
            {icon}
            {label}
          </button>
        ))}
        <button onClick={() => setMobileMoreOpen(v => !v)} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', color: mobileMoreOpen ? 'var(--nv-orange-text)' : 'var(--nv-text-tertiary)', cursor: 'pointer', gap: '3px', fontSize: '12px', fontWeight: mobileMoreOpen ? '700' : '400', padding: '8px 0' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>
          More
        </button>
      </div>
      {/* ── MORE DRAWER (mobile) ── */}
      {mobileMoreOpen && (
        <div style={{ position: 'fixed', bottom: 'calc(60px + env(safe-area-inset-bottom))', left: 0, right: 0, background: 'var(--nv-surface)', borderTop: '1px solid var(--nv-border)', zIndex: 200, display: 'none' }} className="rx-more-drawer">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 0 }}>
            {navItems.filter(n => !(isLandon ? ['overview','jobs','billing','maintenance'] : ['overview','jobs','billing','directory']).includes(n.tab)).map(({ tab, icon, label, badge }) => (
              <button key={tab} onClick={() => { setActiveTab(tab); setMobileMoreOpen(false) }} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', padding: '14px 8px', background: 'none', border: 'none', cursor: 'pointer', color: activeTab === tab ? 'var(--nv-orange-text)' : 'var(--nv-text-primary)', fontSize: '12px', fontWeight: activeTab === tab ? '700' : '400', position: 'relative' }}>
                {icon}
                {label}
                {badge ? <span style={{ position: 'absolute', top: '10px', right: '16px', background: 'var(--nv-surface)', color: 'var(--nv-text-secondary)', border: '1px solid var(--nv-border-strong)', fontSize: '12px', fontWeight: '500', borderRadius: CHIP_RADIUS, padding: '0 3px', minWidth: '14px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{badge}</span> : null}
              </button>
            ))}
            {/* Divisions — same links as the desktop sidebar */}
            <a href="/sales?division=metal_buildings" onClick={() => setMobileMoreOpen(false)} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', padding: '14px 8px', minHeight: '44px', boxSizing: 'border-box', color: 'var(--nv-text-primary)', fontSize: '12px', textDecoration: 'none', textAlign: 'center' }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
              Metal Buildings
            </a>
            <a href="/sales?division=commercial_roofing" onClick={() => setMobileMoreOpen(false)} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', padding: '14px 8px', minHeight: '44px', boxSizing: 'border-box', color: 'var(--nv-text-primary)', fontSize: '12px', textDecoration: 'none', textAlign: 'center' }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
              Commercial Roofing
            </a>
            <button onClick={() => supabase.auth.signOut().then(() => router.push('/login'))} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', padding: '14px 8px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--nv-text-tertiary)', fontSize: '12px' }}>
              <IconLogout />
              Sign out
            </button>
          </div>
        </div>
      )}

      {/* ── MAIN CONTENT ── */}
      <main style={s.content} className={`rx-content ${activeTab === 'estimator' ? 'nv-estimator' : ''}`}>

        {/* Overview section (stats shown above calendar) */}
        {activeTab === 'overview' && (
          <>
            <p style={s.ovGreeting}>Good {greeting}, {firstName}</p>
            <p style={s.ovDate}>{todayStr}</p>
            <div style={s.ovGrid} className="rx-stats">
              <div className="nv-stat-card nv-dash-kpi nv-dash-kpi-first" style={s.ovCard}>
                <p style={s.ovLabel}>Active jobs</p>
                <div style={s.ovValue()}>{activeJobs.length}</div>
                {/* Split so a commercial/residential mismatch is visible at a glance */}
                <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginTop: '2px' }}>{jobsLoadError ? <span style={{ color: 'var(--nv-red)' }}>Jobs failed to load</span> : `${activeJobs.filter(j => !isResidentialJob(j)).length} commercial · ${activeJobs.filter(isResidentialJob).length} residential`}</div>
              </div>
              <div className="nv-stat-card nv-dash-kpi" style={s.ovCard}>
                <p style={s.ovLabel}>Pending billing</p>
                <div style={s.ovValue(pending.length ? 'var(--nv-orange-text)' : null)}>{pending.length}</div>
                {pending.length > 0 && <p style={s.ovSub}>{fmtMoney(pendingTotal)} waiting</p>}
              </div>
              <div className="nv-stat-card nv-dash-kpi" style={s.ovCard}>
                <p style={s.ovLabel}>COI alerts</p>
                <div style={s.ovValue((expiredCOIs.length + expiringSoonCOIs.length + missingCOIs.length) ? 'var(--nv-red)' : null)}>{expiredCOIs.length + expiringSoonCOIs.length + missingCOIs.length}</div>
                {(expiredCOIs.length + expiringSoonCOIs.length + missingCOIs.length) > 0 && (
                  <p style={s.ovSub}>
                    {expiredCOIs.length > 0 && `${expiredCOIs.length} expired`}
                    {expiredCOIs.length > 0 && expiringSoonCOIs.length > 0 && ' · '}
                    {expiringSoonCOIs.length > 0 && `${expiringSoonCOIs.length} expiring`}
                    {(expiredCOIs.length > 0 || expiringSoonCOIs.length > 0) && missingCOIs.length > 0 && ' · '}
                    {missingCOIs.length > 0 && `${missingCOIs.length} missing`}
                  </p>
                )}
              </div>
              <div className="nv-stat-card nv-dash-kpi nv-dash-kpi-link" style={{ ...s.ovCard, cursor: unsignedWaivers.length ? 'pointer' : 'default' }} onClick={() => unsignedWaivers.length && setActiveTab('billing')}>
                <p style={s.ovLabel}>Unsigned waivers</p>
                <div style={s.ovValue(unsignedWaivers.length ? 'var(--nv-yellow)' : null)}>{unsignedWaivers.length}</div>
                {unsignedWaivers.length > 0 && (() => {
                  const over30 = unsignedWaivers.filter(w => (Date.now() - new Date(w.submitted_at)) > 30*24*60*60*1000).length
                  const over60 = unsignedWaivers.filter(w => (Date.now() - new Date(w.submitted_at)) > 60*24*60*60*1000).length
                  return <p style={s.ovSub}>{over60 > 0 ? `${over60} over 60d · ` : ''}{over30 > 0 ? `${over30} over 30d · ` : ''}click to review</p>
                })()}
              </div>
              <div className="nv-stat-card nv-dash-kpi nv-dash-kpi-link" style={{ ...s.ovCard, cursor: 'pointer' }} onClick={() => setActiveTab('lookahead')}>
                <p style={s.ovLabel}>Lookaheads to review</p>
                <div style={s.ovValue(lookaheadsToReview.length ? 'var(--nv-yellow)' : null)}>{lookaheadsToReview.length}</div>
                <p style={s.ovSub}>Open 2-week lookahead →</p>
              </div>
              {canApproveDc && (
                <div className="nv-stat-card nv-dash-kpi nv-dash-kpi-link" style={{ ...s.ovCard, cursor: 'pointer' }} onClick={() => setActiveTab('direct-costs')}>
                  <p style={s.ovLabel}>Direct costs to approve</p>
                  <div style={s.ovValue(dcPending.length ? 'var(--nv-orange-text)' : null)}>{dcQueue === null ? '…' : dcPending.length}</div>
                  <p style={s.ovSub}>{dcPending.length ? <>{fmtMoney(queueTotal(dcPending))} · oldest <span className="nv-dash-kpi-tail">{daysWaiting(dcPending[0]) ?? '—'}d →</span></> : <>Nothing <span className="nv-dash-kpi-tail">waiting →</span></>}</p>
                </div>
              )}
              <div className="nv-stat-card nv-dash-kpi" style={s.ovCard}>
                <p style={s.ovLabel}>Pending applications</p>
                <div style={s.ovValue(pendingApps > 0 ? 'var(--nv-orange-text)' : null)}>{pendingApps}</div>
              </div>
            </div>
            {/* Owner-only company cash outlook: its own Owner-gated fetch, not part of loadAll.
                Prompt 131: hidden while SHOW_CASH_OUTLOOK (lib/feature-flags.js) is false. */}
            {SHOW_CASH_OUTLOOK && isPrincipal(profile?.role) && <CashOutlookCard />}
            <p style={s.ovSectionTitle}>Billing Calendar</p>
          </>
        )}

            {/* ── MY WORK ── */}
            {activeTab === 'my-work' && (() => {
              const mwSection = (label, items, color, renderItem, navTab) => items.length === 0 ? null : (
                <div style={{ marginBottom: '1.75rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.75rem' }}>
                    <p style={{ ...s.ovSectionTitle, margin: 0 }}>{label}</p>
                    <span style={{ fontSize: '12px', fontWeight: '700', background: color + '18', color, border: `1px solid ${color}40`, borderRadius: '10px', padding: '1px 8px' }}>{items.length}</span>
                  </div>
                  <div style={s.sectionCard}>
                    {items.map((item, i) => (
                      <div key={item.id} className="nv-table-row" style={{ ...s.rowBorder, padding: '11px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', cursor: item.jobs ? 'pointer' : 'default', borderBottom: i < items.length - 1 ? '1px solid var(--nv-border-dim)' : 'none' }} onClick={() => item.jobs && router.push(jobHrefById(item.jobs.id, jobs, navTab || null))}>
                        {renderItem(item)}
                      </div>
                    ))}
                  </div>
                </div>
              )

              const fmtDate = (d) => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null
              const daysSince = (d) => Math.floor((Date.now() - new Date(d)) / (24*60*60*1000))
              const isOverdue = (d) => isBeforeTodayCentral(d)
              const jobTag = (item) => item.jobs ? <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>#{item.jobs.job_number} · {item.jobs.project_name}</span> : null

              return (
                <>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '12px', marginBottom: '1.75rem' }}>
                    <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>My Work</h2>
                    {myWorkTotal > 0 && <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{myWorkTotal} open item{myWorkTotal !== 1 ? 's' : ''}</span>}
                  </div>

                  {myWorkLoading && <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px' }}>Loading…</p>}

                  {myWork?.error && !myWorkLoading && (
                    <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-red-border)', borderRadius: '8px', padding: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                      <p style={{ margin: 0, color: 'var(--nv-red)', fontSize: '14px' }}>Could not load your work items. Check your connection and try again.</p>
                      <button onClick={loadMyWork} style={{ padding: '6px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '6px', fontSize: '14px', cursor: 'pointer', flexShrink: 0 }}>Retry</button>
                    </div>
                  )}

                  {myWork && !myWork.error && myWorkTotal === 0 && (
                    <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '3rem', textAlign: 'center' }}>
                      <p style={{ margin: 0, color: 'var(--nv-text-secondary)', fontSize: '14px' }}>All caught up — nothing pending.</p>
                    </div>
                  )}

                  {myWork && !myWork.error && (myWork.salesTasks?.length > 0) && (
                    <div style={{ marginBottom: '1.75rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.75rem' }}>
                        <p style={{ ...s.ovSectionTitle, margin: 0 }}>My sales tasks</p>
                        <span style={{ fontSize: '12px', fontWeight: '700', background: '#e8590c18', color: 'var(--nv-orange-text)', border: '1px solid #e8590c40', borderRadius: '10px', padding: '1px 8px' }}>{myWork.salesTasks.length}</span>
                      </div>
                      <div style={s.sectionCard}>
                        {myWork.salesTasks.map((task, i) => (
                          <div key={task.id} className="nv-table-row" style={{ ...s.rowBorder, padding: '11px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', cursor: 'pointer', borderBottom: i < myWork.salesTasks.length - 1 ? '1px solid var(--nv-border-dim)' : 'none' }}
                            onClick={() => router.push(`/sales/${task.order_id}?tab=tasks`)}>
                            <div>
                              <p style={{ margin: 0, fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>{task.title}</p>
                              {task.order_number && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{task.order_number}</span>}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexShrink: 0 }}>
                              {task.due_date && <span style={{ fontSize: '13px', fontWeight: '600', color: isBeforeTodayCentral(task.due_date) ? 'var(--nv-red)' : 'var(--nv-text-primary)' }}>Due {new Date(task.due_date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>}
                              <span style={{ fontSize: '13px', color: 'var(--nv-orange-text)' }}>Open →</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {myWork && !myWork.error && mwSection('Pending billing review', myWork.billing, '#e8590c', (item) => (
                    <>
                      <div>
                        <p style={{ margin: 0, fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>{item.company_name}</p>
                        <div style={{ marginTop: '2px' }}>{jobTag(item)}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexShrink: 0 }}>
                        {item.amount_billed != null && <span style={{ fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>${parseFloat(item.amount_billed).toLocaleString()}</span>}
                        <span style={{ fontSize: '13px', color: 'var(--nv-text-tertiary)' }}>{daysSince(item.submitted_at)}d ago</span>
                        <span style={{ fontSize: '13px', color: 'var(--nv-orange-text)' }}>Review →</span>
                      </div>
                    </>
                  ), 'billing')}

                  {myWork && !myWork.error && mwSection('Open RFIs', myWork.rfis, '#2563eb', (item) => (
                    <>
                      <div>
                        <p style={{ margin: 0, fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>{item.title || 'Untitled RFI'}</p>
                        {item.description && <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--nv-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '520px' }}>{item.description}</p>}
                        <div style={{ marginTop: '2px' }}>{jobTag(item)}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexShrink: 0 }}>
                        <span style={{ fontSize: '13px', color: 'var(--nv-text-tertiary)' }}>{daysSince(item.created_at)}d ago</span>
                        <span style={{ fontSize: '13px', color: 'var(--nv-blue)' }}>Respond →</span>
                      </div>
                    </>
                  ), 'field')}

                  {myWork && !myWork.error && mwSection('My action items', myWork.actionItems, '#d97706', (item) => (
                    <>
                      <div>
                        <p style={{ margin: 0, fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>{item.description}</p>
                        <div style={{ marginTop: '2px' }}>{jobTag(item)}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexShrink: 0 }}>
                        {item.due_date && <span style={{ fontSize: '13px', fontWeight: '600', color: isOverdue(item.due_date) ? 'var(--nv-red)' : 'var(--nv-text-primary)' }}>Due {formatDuePill(item.due_date)}</span>}
                        <span style={{ fontSize: '13px', color: 'var(--nv-yellow)' }}>View →</span>
                      </div>
                    </>
                  ), 'schedule')}

                  {myWork && !myWork.error && mwSection('Upcoming milestones', myWork.milestones, '#16a34a', (item) => (
                    <>
                      <div>
                        <p style={{ margin: 0, fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>{item.title}</p>
                        <div style={{ marginTop: '2px' }}>{jobTag(item)}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexShrink: 0 }}>
                        {item.due_date && <span style={{ fontSize: '13px', fontWeight: '600', color: isOverdue(item.due_date) ? 'var(--nv-red)' : 'var(--nv-text-primary)' }}>Due {fmtDate(item.due_date)}</span>}
                        <span style={{ fontSize: '13px', color: 'var(--nv-green)' }}>View →</span>
                      </div>
                    </>
                  ), 'schedule')}
                </>
              )
            })()}

            {/* ── LOOKAHEAD ── */}
            {activeTab === 'lookahead' && (() => {
              const thisMonday = mondayOf(localToday())
              const open = (jobId, week) => router.push(jobHrefById(jobId, jobs, 'lookahead', week ? { week } : null))
              const fmtWeek = w => new Date(w + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
              const byJob = Object.fromEntries((lookaheadThisWeek || []).map(l => [l.job_id, l]))
              const q = lookaheadSearch.trim().toLowerCase()
              const list = activeJobs
                .filter(j => !q || j.project_name?.toLowerCase().includes(q) || String(j.job_number || '').includes(q))
                .sort((a, b) => String(a.job_number || '').localeCompare(String(b.job_number || ''), undefined, { numeric: true }))
              const pill = la => {
                const st = lookaheadStage(la)
                const tone = statusTone(st === 'sent' ? 'approved' : st) // presentation only: not started = neutral, draft = gray, submitted = amber, approved / sent = green
                return <span style={{ ...pillStyle(tone), fontWeight: '600', padding: '2px 9px', whiteSpace: 'nowrap' }} className={pillClassName(tone)}>{la ? stageLabel(la) : 'Not started'}</span>
              }
              return (
                <>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '12px', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
                    <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>2-Week Lookahead</h2>
                    <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>Pick a job to open its lookahead</span>
                  </div>

                  {lookaheadsToReview.length > 0 && (
                    <div style={{ marginBottom: '1.75rem' }}>
                      <p style={{ ...s.ovSectionTitle, margin: '0 0 0.75rem' }}>Submitted — awaiting your review</p>
                      <div style={s.sectionCard}>
                        {lookaheadsToReview.map((l, i) => (
                          <div key={l.id} className="nv-table-row" onClick={() => open(l.job_id, l.week_start_date)} style={{ padding: '11px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', cursor: 'pointer', borderBottom: i < lookaheadsToReview.length - 1 ? '1px solid var(--nv-border-dim)' : 'none' }}>
                            <div>
                              <p style={{ margin: 0, fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>#{l.jobs?.job_number} · {l.jobs?.project_name}</p>
                              <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Week of {fmtWeek(l.week_start_date)}{l.submitted_by_name ? ` · by ${l.submitted_by_name}` : ''}{l.submitted_at ? ` · ${new Date(l.submitted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}</span>
                            </div>
                            <span style={{ fontSize: '13px', color: 'var(--nv-green)', flexShrink: 0 }}>Review →</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
                    <p style={{ ...s.ovSectionTitle, margin: 0 }}>Active jobs — week of {fmtWeek(thisMonday)}</p>
                    {activeJobs.length > 8 && <input type="search" placeholder="Search jobs…" value={lookaheadSearch} onChange={e => setLookaheadSearch(e.target.value)} style={{ padding: '7px 12px', border: '1px solid var(--nv-border)', borderRadius: '6px', fontSize: '14px', minWidth: '200px' }} />}
                  </div>
                  <div style={s.sectionCard}>
                    {list.length === 0 && <p style={{ margin: 0, padding: '1.5rem', color: 'var(--nv-text-secondary)', fontSize: '14px', textAlign: 'center' }}>No active jobs.</p>}
                    {list.map((j, i) => (
                      <div key={j.id} className="nv-table-row" onClick={() => open(j.id, thisMonday)} style={{ padding: '11px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', cursor: 'pointer', borderBottom: i < list.length - 1 ? '1px solid var(--nv-border-dim)' : 'none' }}>
                        <p style={{ margin: 0, fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>#{j.job_number} · {j.project_name}</p>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
                          {lookaheadThisWeek === null ? <span style={{ fontSize: '13px', color: 'var(--nv-text-tertiary)' }}>…</span> : pill(byJob[j.id])}
                          <span style={{ fontSize: '13px', color: 'var(--nv-orange-text)' }}>Open →</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )
            })()}

            {/* ── COSTS TO APPROVE ── */}
            {activeTab === 'direct-costs' && canApproveDc && (() => {
              const jobOptions = Object.values(dcPending.reduce((m, c) => {
                m[c.job_id] = m[c.job_id] || { id: c.job_id, label: `#${c.job_number ?? '—'} · ${c.project_name || 'Unknown job'}`, num: String(c.job_number ?? ''), count: 0 }
                m[c.job_id].count++
                return m
              }, {})).sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }))
              const list = dcQueueJob === 'all' ? dcPending : dcPending.filter(c => c.job_id === dcQueueJob)
              const selected = list.filter(c => dcSelected.has(c.id))
              const allSelected = list.length > 0 && selected.length === list.length
              const toggle = id => setDcSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
              const toggleAll = () => setDcSelected(allSelected ? new Set() : new Set(list.map(c => c.id)))
              const btn = (bg, color, border) => ({ padding: '5px 10px', fontSize: '13px', fontWeight: '600', borderRadius: '6px', cursor: dcBusy ? 'default' : 'pointer', background: bg, color, border: `1px solid ${border}`, opacity: dcBusy ? 0.6 : 1, whiteSpace: 'nowrap' })
              const waitColor = d => d == null ? 'var(--nv-text-secondary)' : d >= 14 ? 'var(--nv-red)' : d >= 7 ? 'var(--nv-yellow)' : 'var(--nv-text-primary)'
              const money = c => (c.is_credit ? '−' : '') + fmtMoney(c.amount)
              return (
                <>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '12px', marginBottom: '1rem', flexWrap: 'wrap' }}>
                    <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Direct Costs to Approve</h2>
                    <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>
                      {dcQueue === null ? 'Loading…' : `${list.length} pending · ${fmtMoney(queueTotal(list))} total${dcQueueJob !== 'all' ? ` (of ${dcPending.length} · ${fmtMoney(queueTotal(dcPending))} on all jobs)` : ''}`}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
                    <select value={dcQueueJob} onChange={e => { setDcQueueJob(e.target.value); setDcSelected(new Set()) }} style={{ padding: '7px 10px', border: '1px solid var(--nv-border)', borderRadius: '6px', fontSize: '14px', maxWidth: '100%' }}>
                      <option value="all">All jobs ({dcPending.length})</option>
                      {jobOptions.map(j => <option key={j.id} value={j.id}>{j.label} ({j.count})</option>)}
                    </select>
                    {list.length > 0 && <button style={btn('var(--nv-surface)', 'var(--nv-text-primary)', 'var(--nv-border-strong)')} disabled={dcBusy} onClick={toggleAll}>{allSelected ? 'Clear selection' : `Select all (${list.length})`}</button>}
                    {selected.length > 0 && (
                      <button style={btn('var(--nv-green)', '#fff', 'var(--nv-green)')} disabled={dcBusy} onClick={() => approveDcCosts(selected)}>
                        {dcBusy ? 'Working…' : `Approve selected (${selected.length}) · ${fmtMoney(queueTotal(selected))}`}
                      </button>
                    )}
                  </div>

                  {dcQueueMsg && (
                    <div style={{ marginBottom: '0.75rem', padding: '9px 12px', borderRadius: '6px', fontSize: '14px', background: dcQueueMsg.type === 'error' ? 'var(--nv-red-bg)' : 'var(--nv-green-bg)', color: dcQueueMsg.type === 'error' ? 'var(--nv-red)' : 'var(--nv-green)', border: `1px solid ${dcQueueMsg.type === 'error' ? 'var(--nv-red-border)' : 'var(--nv-green-border)'}` }}>{dcQueueMsg.text}</div>
                  )}

                  <div style={s.sectionCard}>
                    {dcQueue !== null && list.length === 0 && <p style={{ margin: 0, padding: '1.5rem', color: 'var(--nv-text-secondary)', fontSize: '14px', textAlign: 'center' }}>No direct costs waiting for approval.</p>}
                    {list.length > 0 && (
                      <div className="dcq-row dcq-head">
                        <input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={dcBusy} aria-label="Select all" />
                        <span>Job</span><span>Vendor</span><span>Description</span><span>Budget line</span>
                        <span className="dcq-num">Amount</span><span>Date</span><span>Submitted by</span><span className="dcq-num">Waiting</span><span />
                      </div>
                    )}
                    {list.map(c => {
                      const days = daysWaiting(c)
                      const isRejecting = dcRejectingId === c.id
                      const lines = dcBudgetLines[c.job_id] || []
                      const pick = dcPicks[c.id] || ''
                      const lineReady = c.has_budget_line || !!pick
                      const needsLine = dcNeedLine.has(c.id) && !lineReady
                      const suggested = !c.has_budget_line && lines.length ? suggestBudgetLine(c.description, lines) : null
                      const approveBlock = c.can_approve === false ? 'You are not assigned to this job'
                        : !lineReady ? (lines.length ? 'Pick a budget line first' : 'This job has no budget lines yet') : ''
                      const setPick = v => {
                        setDcPicks(prev => { const n = { ...prev }; if (v) n[c.id] = v; else delete n[c.id]; return n })
                        if (v) setDcNeedLine(prev => { if (!prev.has(c.id)) return prev; const n = new Set(prev); n.delete(c.id); return n })
                      }
                      return (
                        <div key={c.id} style={{ background: needsLine ? 'var(--nv-red-bg)' : dcSelected.has(c.id) ? '#fff7ed' : undefined, boxShadow: needsLine ? 'inset 3px 0 0 var(--nv-red)' : undefined }}>
                          <div className="dcq-row" style={{ borderBottom: isRejecting ? 'none' : undefined }}>
                            <input className="dcq-check" type="checkbox" checked={dcSelected.has(c.id)} onChange={() => toggle(c.id)} disabled={dcBusy} aria-label="Select cost" style={{ width: '18px', height: '18px' }} />
                            <div className="dcq-wide">
                              <span className="dcq-lbl">Job</span>
                              <a href={jobHrefById(c.job_id, jobs, 'costs')} style={{ color: 'var(--nv-text-primary)', fontWeight: '600', textDecoration: 'none' }}>#{c.job_number ?? '—'} · {c.project_name || 'Unknown job'}</a>
                            </div>
                            <div className="dcq-wide"><span className="dcq-lbl">Vendor</span>{c.vendor || '—'}</div>
                            <div className="dcq-wide">
                              <span className="dcq-lbl">Description</span>
                              {c.description || '—'}
                              {c.is_credit && <span style={{ marginLeft: '6px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-red)' }}>Credit</span>}
                            </div>
                            <div className="dcq-line">
                              <span className="dcq-lbl">Budget line</span>
                              {c.has_budget_line ? budgetLineLabel({ cost_code: c.cost_code, description: c.budget_line }) || '—'
                                : lines.length === 0 ? (
                                  <span style={{ fontSize: '13px', color: 'var(--nv-yellow)' }}>
                                    No budget lines on this job.{' '}
                                    <a href={jobHrefById(c.job_id, jobs, 'budget')} style={{ color: 'var(--nv-orange-text)', fontWeight: '600' }}>Open budget</a>
                                  </span>
                                ) : (
                                  <>
                                    <select value={pick} disabled={dcBusy || c.can_approve === false} onChange={e => setPick(e.target.value)}
                                      aria-label="Budget line"
                                      style={{ width: '100%', padding: '5px 6px', fontSize: '13px', borderRadius: '6px', border: `1px solid ${needsLine ? 'var(--nv-red)' : pick ? 'var(--nv-green-border)' : 'var(--nv-border)'}`, background: 'var(--nv-surface)', color: pick ? 'var(--nv-text-primary)' : 'var(--nv-text-secondary)' }}>
                                      <option value="">Pick a budget line…</option>
                                      {lines.map(b => <option key={b.id} value={b.id}>{budgetLineLabel(b) || '(unnamed line)'}</option>)}
                                    </select>
                                    {suggested && pick !== suggested.id && c.can_approve !== false && (
                                      <button type="button" disabled={dcBusy} onClick={() => setPick(suggested.id)}
                                        style={{ marginTop: '4px', padding: 0, border: 'none', background: 'none', color: 'var(--nv-blue)', fontSize: '12px', cursor: 'pointer', textAlign: 'left' }}>
                                        Suggested: {budgetLineLabel(suggested)}
                                      </button>
                                    )}
                                    {c.budget_item_id && !pick && <div style={{ marginTop: '4px', fontSize: '12px', color: 'var(--nv-yellow)' }}>Its current line is from another job.</div>}
                                  </>
                                )}
                            </div>
                            <div className="dcq-num"><span className="dcq-lbl">Amount</span><span style={{ fontWeight: '700', color: signedAmount(c) < 0 ? 'var(--nv-red)' : 'var(--nv-text-primary)' }}>{money(c)}</span></div>
                            <div><span className="dcq-lbl">Date</span>{fmtDate(c.cost_date)}</div>
                            <div><span className="dcq-lbl">Submitted by</span>{c.submitted_by_name || '—'}</div>
                            <div className="dcq-num"><span className="dcq-lbl">Waiting</span><span style={{ fontWeight: '600', color: waitColor(days) }}>{days == null ? '—' : `${days}d`}</span></div>
                            <div className="dcq-actions dcq-wide">
                              {c.receipt_url
                                ? <button style={btn('var(--nv-surface)', 'var(--nv-text-primary)', 'var(--nv-border-strong)')} onClick={() => openStorageFile(supabase, 'receipts', c.receipt_url, 60)}>View receipt</button>
                                : <span style={{ fontSize: '12px', color: 'var(--nv-yellow)', fontWeight: '700', alignSelf: 'center' }}>No receipt</span>}
                              <button style={{ ...btn('var(--nv-green-bg)', 'var(--nv-green)', 'var(--nv-green-border)'), ...(approveBlock ? { opacity: 0.45, cursor: 'not-allowed' } : {}) }} disabled={dcBusy || !!approveBlock} title={approveBlock || undefined} onClick={() => approveDcCosts([c])}>{c.receipt_url ? 'Approve' : 'Approve anyway'}</button>
                              <button style={btn('var(--nv-red-bg)', 'var(--nv-red)', 'var(--nv-red-border)')} disabled={dcBusy} onClick={() => { setDcRejectingId(isRejecting ? null : c.id); setDcRejectNote('') }}>{isRejecting ? 'Cancel' : 'Reject'}</button>
                            </div>
                          </div>
                          {isRejecting && (
                            <div style={{ padding: '10px 14px 14px', background: 'var(--nv-red-bg)', borderBottom: '1px solid var(--nv-red-border)' }}>
                              <label style={{ display: 'block', fontSize: '13px', fontWeight: '700', color: 'var(--nv-red)', marginBottom: '6px' }}>Rejection reason * <span style={{ fontWeight: '400', color: 'var(--nv-red)' }}>(sent to the submitter)</span></label>
                              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                <input autoFocus value={dcRejectNote} onChange={e => setDcRejectNote(e.target.value)} placeholder="Describe specifically what needs to be corrected..." style={{ flex: '1 1 220px', padding: '8px 10px', border: '1px solid var(--nv-red-border)', borderRadius: '6px', fontSize: '14px' }} />
                                <button style={{ ...btn('var(--nv-red)', '#fff', 'var(--nv-red)'), opacity: dcBusy || !dcRejectNote.trim() ? 0.5 : 1, minHeight: '36px' }} disabled={dcBusy || !dcRejectNote.trim()} onClick={() => rejectDcCost(c)}>{dcBusy ? '…' : 'Confirm reject'}</button>
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </>
              )
            })()}

            {/* ── NOTIFICATIONS ── */}
            {activeTab === 'notifications' && (
              <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                <div style={{ padding: '1.25rem 1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--nv-border-dim)' }}>
                  <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Notifications</h2>
                  {pmNotifications.some(n => !n.read_at) && (
                    <button onClick={markAllPmNotifRead} style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', background: 'none', border: '1px solid var(--nv-border)', borderRadius: '6px', padding: '5px 12px', cursor: 'pointer' }}>Mark all read</button>
                  )}
                </div>
                <div style={{ padding: '0 1.5rem' }}>
                  {!pmNotifLoaded && <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', padding: '1.5rem 0' }}>Loading…</p>}
                  {pmNotifLoaded && pmNotifications.length === 0 && (
                    <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', textAlign: 'center', padding: '2.5rem 0' }}>No notifications yet.</p>
                  )}
                  {pmNotifications.map(n => {
                    const isUnread = !n.read_at
                    const typeColor = n.type === 'billing_approved' || n.type === 'lookahead_submitted' ? 'var(--nv-green)' : n.type === 'billing_rejected' ? 'var(--nv-red)' : n.type === 'punch_assigned' ? 'var(--nv-orange-text)' : 'var(--nv-blue)'
                    const typeLabel = notificationLabel(n.type)
                    const ago = (() => {
                      const d = Math.floor((Date.now() - new Date(n.created_at)) / 60000)
                      if (d < 60) return `${d}m ago`
                      if (d < 1440) return `${Math.floor(d / 60)}h ago`
                      return `${Math.floor(d / 1440)}d ago`
                    })()
                    return (
                      <div key={n.id} className="nv-table-row" onClick={() => { if (isUnread) markPmNotifRead(n.id); if (n.link?.startsWith('/')) router.push(n.link); else if (n.job_id) router.push(jobHrefById(n.job_id, jobs)) }} style={{ padding: '12px 0', borderBottom: '1px solid var(--nv-border-dim)', cursor: n.job_id ? 'pointer' : 'default', opacity: isUnread ? 1 : 0.55, display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                        {isUnread && <div style={{ width: '7px', height: '7px', borderRadius: '50%', background: typeColor, marginTop: '5px', flexShrink: 0 }} />}
                        {!isUnread && <div style={{ width: '7px', height: '7px', flexShrink: 0 }} />}
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '14px', fontWeight: isUnread ? '700' : '500', color: 'var(--nv-text-primary)' }}>{n.title}</span>
                            <span style={{ fontSize: '12px', color: 'var(--nv-text-tertiary)', whiteSpace: 'nowrap' }}>{ago}</span>
                          </div>
                          <span style={{ fontSize: '12px', fontWeight: '700', color: typeColor, textTransform: 'uppercase', letterSpacing: '0.5px' }}>{typeLabel}</span>
                          {n.body && <p style={{ margin: '3px 0 0', fontSize: '13px', color: 'var(--nv-text-secondary)', lineHeight: '1.4' }}>{n.body}</p>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* ── BILLING ── */}
            {activeTab === 'billing' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '8px' }}>
                  <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Billing Submissions</h2>
                  {filterStatus === 'pending' && pending.length > 0 && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{pending.length} pending · ${pendingTotal.toLocaleString()} waiting</span>}
                </div>
                <div style={s.filterRow}>
                  <select value={filterStatus} onChange={e => { setFilterStatus(e.target.value); setBillingPage(1) }} style={s.filterSelect}>
                    <option value="pending">Pending review</option>
                    <option value="">All submissions</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                    <option value="unsigned_waiver">⚠ Unsigned waivers (oldest first)</option>
                  </select>
                  <select value={filterJob} onChange={e => { setFilterJob(e.target.value); setBillingPage(1) }} style={s.filterSelect}>
                    <option value="">All jobs</option>
                    {nonPreviewJobs.map(j => <option key={j.id} value={j.job_number}>#{j.job_number} — {j.project_name}</option>)}
                  </select>
                </div>
                {filtered.length === 0 ? (
                  <div style={{ ...s.emptyMsg, background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '3rem' }}>
                    {filterStatus === 'pending' ? 'No pending submissions — all caught up.' : 'No submissions found.'}
                  </div>
                ) : pagedFiltered.map(sub => {
                  const daysSince = Math.floor((Date.now() - new Date(sub.submitted_at)) / (24*60*60*1000))
                  const isUnsignedView = filterStatus === 'unsigned_waiver'
                  return (
                  <div key={sub.id} style={s.rowBorder}>
                    <div style={s.row} className="rx-row" onClick={() => setExpanded(expanded === sub.id ? null : sub.id)}>
                      <div>
                        <p style={s.company}>{sub.company_name}</p>
                        <p style={s.meta}>
                          {sub.jobs?.project_name && <><strong style={{ color: 'var(--nv-text-primary)' }}>#{sub.jobs.job_number}</strong> {sub.jobs.project_name} · </>}
                          {new Date(sub.submitted_at).toLocaleDateString()} · {sub.contact_name}
                          {isUnsignedView && <> · <span style={{ color: 'var(--nv-text-secondary)' }}>{daysSince}d</span></>}
                        </p>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', color: 'var(--nv-text-secondary)', fontSize: '14px' }}>
                        {!sub.jobs?.project_name && <span>#{sub.jobs?.job_number}</span>}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', fontWeight: '700', fontSize: '15px', color: 'var(--nv-text-primary)' }}>${sub.amount_billed?.toLocaleString()}</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={s.badge(sub.status)} className={pillClassName(statusTone(sub.status))}>{sub.status}</span>
                        {billingDups[sub.id]?.length > 0 && (
                          <span title={duplicateTooltip(billingDups[sub.id], submissions)} style={{ padding: '3px 10px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-tint-amber)', color: 'var(--nv-yellow)', border: '1px solid var(--nv-st-pending-bd)', cursor: 'help' }}>
                            Possible duplicate
                          </span>
                        )}
                        {isUnsignedView && <span style={{ fontSize: '12px', fontWeight: '700', padding: '2px 7px', borderRadius: '4px', background: daysSince > 60 ? 'var(--nv-red-bg)' : daysSince > 30 ? '#fff7ed' : 'var(--nv-yellow-bg)', color: daysSince > 60 ? 'var(--nv-red)' : daysSince > 30 ? 'var(--nv-orange-text)' : 'var(--nv-yellow)' }}>{daysSince}d</span>}
                      </div>
                    </div>
                    {expanded === sub.id && (
                      <div style={s.detail}>
                        {editingBilling === sub.id ? (
                          <>
                            <p style={{ ...s.detailLabel, marginBottom: '1rem', fontSize: '13px' }}>Edit billing submission</p>
                            <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                              <div><label style={s.label}>Company name</label><input style={s.input} value={editBillingForm.company_name} onChange={e => setEditBillingForm(f => ({ ...f, company_name: e.target.value }))} /></div>
                              <div><label style={s.label}>Contact name</label><input style={s.input} value={editBillingForm.contact_name} onChange={e => setEditBillingForm(f => ({ ...f, contact_name: e.target.value }))} /></div>
                            </div>
                            <div style={{ ...s.grid3, marginBottom: '12px' }} className="rx-grid-3">
                              <div><label style={s.label}>Contact info</label><input style={s.input} value={editBillingForm.contact_info} onChange={e => setEditBillingForm(f => ({ ...f, contact_info: e.target.value }))} /></div>
                              <div><label style={s.label}>Amount ($)</label><input type="number" step="0.01" style={{ ...s.input, color: 'var(--nv-text-secondary)', cursor: 'default' }} value={editBillingForm.amount_billed} readOnly tabIndex={-1} /></div>
                              <div><label style={s.label}>% complete</label><input type="number" min="0" max="100" style={s.input} value={editBillingForm.pct_complete} onChange={e => setEditBillingForm(f => ({ ...f, pct_complete: e.target.value }))} /></div>
                            </div>
                            <div style={{ marginBottom: '12px' }}>
                              <label style={s.label}>Work description</label>
                              <textarea style={{ ...s.input, minHeight: '80px', resize: 'vertical' }} value={editBillingForm.work_description} onChange={e => setEditBillingForm(f => ({ ...f, work_description: e.target.value }))} />
                            </div>
                            <div style={{ marginBottom: '12px' }}>
                              <label style={s.label}>Attachment (PDF, image, etc.)</label>
                              <input type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx" style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }} onChange={e => setEditBillingFile(e.target.files[0] || null)} />
                              {editBillingFile && <p style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginTop: '4px' }}>{editBillingFile.name}</p>}
                            </div>
                            <div style={{ marginBottom: '1rem' }}>
                              <label style={s.label}>Status</label>
                              <select style={s.input} value={editBillingForm.status} onChange={e => setEditBillingForm(f => ({ ...f, status: e.target.value }))}>
                                <option value="pending">Pending</option>
                                <option value="approved">Approved</option>
                                <option value="rejected">Rejected</option>
                              </select>
                            </div>
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button onClick={saveBillingEdit} style={s.btnSm('orange')}>Save changes</button>
                              <button onClick={() => { setEditingBilling(null); setEditBillingFile(null) }} style={s.btnSm('gray')}>Cancel</button>
                            </div>
                          </>
                        ) : (
                          <>
                            <div style={s.detailGrid} className="rx-grid-2">
                              <div><div style={s.detailLabel}>Contact</div><div style={s.detailValue}>{sub.contact_name} · {sub.contact_info}</div></div>
                              <div><div style={s.detailLabel}>% complete</div><div style={s.detailValue}>{sub.pct_complete ?? '—'}%</div></div>
                            </div>
                            <div style={{ marginBottom: '1rem' }}>
                              <div style={s.detailLabel}>Work description</div>
                              <div style={{ ...s.detailValue, lineHeight: '1.7' }}>{sub.work_description}</div>
                            </div>
                            {sub.doc_url && (
                              <div style={{ marginBottom: '1rem' }}>
                                <button onClick={() => openBillingDoc(sub.doc_url)} style={s.btnSm('gray')}>📎 View attachment</button>
                              </div>
                            )}
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                              {sub.status === 'pending' && (
                                <>
                                  <button onClick={() => updateStatus(sub, 'approved')} style={s.btnSm('green')}>Approve</button>
                                  {rejectingSubId === sub.id ? (
                                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', width: '100%', marginTop: '8px' }}>
                                      <input
                                        style={{ ...s.input, flex: 1, minWidth: '180px' }}
                                        placeholder="Rejection reason (optional)"
                                        value={rejectionReasonDraft}
                                        onChange={e => setRejectionReasonDraft(e.target.value)}
                                        autoFocus
                                        onKeyDown={e => { if (e.key === 'Enter') updateStatus(sub, 'rejected', rejectionReasonDraft); if (e.key === 'Escape') { setRejectingSubId(null); setRejectionReasonDraft('') } }}
                                      />
                                      <button onClick={() => updateStatus(sub, 'rejected', rejectionReasonDraft)} style={s.btnSm('red')}>Confirm reject</button>
                                      <button onClick={() => { setRejectingSubId(null); setRejectionReasonDraft('') }} style={s.btnSm('gray')}>Cancel</button>
                                    </div>
                                  ) : (
                                    <button onClick={() => { setRejectingSubId(sub.id); setRejectionReasonDraft('') }} style={s.btnSm('red')}>Reject</button>
                                  )}
                                </>
                              )}
                              <button onClick={() => {
                                setEditingBilling(sub.id)
                                setEditBillingForm({
                                  company_name: sub.company_name || '',
                                  contact_name: sub.contact_name || '',
                                  contact_info: sub.contact_info || '',
                                  amount_billed: sub.amount_billed || '',
                                  pct_complete: sub.pct_complete ?? '',
                                  work_description: sub.work_description || '',
                                  status: sub.status,
                                })
                              }} style={s.btnSm('orange')}>Edit</button>
                            </div>
                            {sub.status !== 'pending' && <div style={{ ...s.meta, marginTop: '8px' }}>Reviewed {sub.reviewed_at ? new Date(sub.reviewed_at).toLocaleDateString() : '—'}</div>}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )})}
                {filtered.length > billingPage * PAGE_SIZE && (
                  <div style={{ textAlign: 'center', paddingTop: '1.25rem' }}>
                    <button style={s.btnGray} onClick={() => setBillingPage(p => p + 1)}>
                      Show more ({filtered.length - billingPage * PAGE_SIZE} remaining)
                    </button>
                  </div>
                )}
              </>
            )}

            {/* ── DIRECTORY ── */}
            {activeTab === 'directory' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={s.applyLink}>
                    <span style={s.applyLinkText}>Share with subs to apply:</span>
                    <span style={{ ...s.applyLinkUrl, marginLeft: '12px' }} onClick={() => navigator.clipboard.writeText(getSiteUrl() + '/apply')} title="Click to copy">
                      {getSiteUrl()}/apply ⧉
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button style={{ ...s.btnSm('orange'), whiteSpace: 'nowrap' }} onClick={() => setShowAddSubManual(v => !v)}>
                      {showAddSubManual ? 'Cancel' : '+ Add subcontractor'}
                    </button>
                    <button style={{ ...s.btnSm('gray'), whiteSpace: 'nowrap' }} onClick={() => setShowInviteForm(v => !v)}>
                      {showInviteForm ? 'Cancel invite' : 'Invite by email'}
                    </button>
                  </div>
                </div>

                {showAddSubManual && (
                  <div style={s.formBox}>
                    <p style={s.formTitle}>Add company to directory</p>
                    <form onSubmit={addSubManually}>
                      {addSubManualError && <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '10px 14px', borderRadius: '8px', fontSize: '14px', marginBottom: '12px' }}>{addSubManualError}</div>}
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Company name *</label><input style={s.input} value={newSubManual.company_name} onChange={e => setNewSubManual(f => ({ ...f, company_name: e.target.value }))} required placeholder="ABC Framing LLC" /></div>
                        <div><label style={s.label}>Contact name</label><input style={s.input} value={newSubManual.contact_name} onChange={e => setNewSubManual(f => ({ ...f, contact_name: e.target.value }))} placeholder="John Smith" /></div>
                      </div>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Email *</label><input type="email" style={s.input} value={newSubManual.email} onChange={e => setNewSubManual(f => ({ ...f, email: e.target.value }))} required placeholder="john@company.com" /></div>
                        <div><label style={s.label}>Phone</label><input style={s.input} value={newSubManual.phone} onChange={e => setNewSubManual(f => ({ ...f, phone: e.target.value }))} placeholder="555-0100" /></div>
                      </div>
                      <div style={{ marginBottom: '12px' }}>
                        <label style={s.label}>Address</label>
                        <input style={s.input} value={newSubManual.address} onChange={e => setNewSubManual(f => ({ ...f, address: e.target.value }))} placeholder="123 Main St, City, TX" />
                      </div>
                      <div style={{ ...s.grid3, marginBottom: '1.25rem' }} className="rx-grid-3">
                        <div>
                          <label style={s.label}>Trade</label>
                          <select style={s.input} value={newSubManual.trade} onChange={e => setNewSubManual(f => ({ ...f, trade: e.target.value }))}>
                            <option value="">— Select trade —</option>
                            {TRADES.map(t => <option key={t} value={t}>{t}</option>)}
                          </select>
                        </div>
                        <div><label style={s.label}>License number</label><input style={s.input} value={newSubManual.license_number} onChange={e => setNewSubManual(f => ({ ...f, license_number: e.target.value }))} placeholder="TX-12345" /></div>
                        <div><label style={s.label}>COI expiration</label><input type="date" style={s.input} value={newSubManual.coi_expiration} onChange={e => setNewSubManual(f => ({ ...f, coi_expiration: e.target.value }))} /></div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <button type="submit" style={{ ...s.btn, opacity: addingSubManual ? 0.6 : 1 }} disabled={addingSubManual}>
                          {addingSubManual ? 'Saving...' : 'Add to directory'}
                        </button>
                        <button type="button" style={s.btnGray} onClick={() => { setShowAddSubManual(false); setAddSubManualError('') }}>Cancel</button>
                      </div>
                    </form>
                  </div>
                )}

                {showInviteForm && (
                  <div style={s.formBox}>
                    <p style={s.formTitle}>Invite subcontractor to a job</p>
                    <form onSubmit={inviteSub}>
                      <div style={{ ...s.grid2, marginBottom: '1.25rem' }} className="rx-grid-2">
                        <div><label style={s.label}>Sub's email address</label><input type="email" style={s.input} value={inviteEmail} onChange={e => setInviteEmail(e.target.value)} required placeholder="sub@company.com" /></div>
                        <div>
                          <label style={s.label}>Job</label>
                          <select style={s.input} value={inviteJobId} onChange={e => setInviteJobId(e.target.value)} required>
                            <option value="">Select a job...</option>
                            {activeJobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                          </select>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <button type="submit" style={s.btn}>Send invite</button>
                        <button type="button" onClick={syncAssignments} style={s.btnGray}>Sync all</button>
                        {inviteMsg && <span style={s.successInline}>{inviteMsg}</span>}
                      </div>
                    </form>
                  </div>
                )}

                {(expiredCOIs.length > 0 || expiringSoonCOIs.length > 0 || missingCOIs.length > 0) && (
                  <div style={{ marginBottom: '1rem', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <span style={{ fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)', marginRight: '2px' }}>Insurance:</span>
                    {expiredCOIs.length > 0 && (
                      <button onClick={() => setCoiFilter(coiFilter === 'expired' ? '' : 'expired')} style={{ padding: '4px 12px', borderRadius: '99px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', border: '1px solid var(--nv-red-border)', background: coiFilter === 'expired' ? 'var(--nv-red)' : 'var(--nv-red-bg)', color: coiFilter === 'expired' ? '#fff' : 'var(--nv-red)' }}>
                        {expiredCOIs.length} Expired
                      </button>
                    )}
                    {expiringSoonCOIs.length > 0 && (
                      <button onClick={() => setCoiFilter(coiFilter === 'expiring' ? '' : 'expiring')} style={{ padding: '4px 12px', borderRadius: '99px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', border: '1px solid #fed7aa', background: coiFilter === 'expiring' ? 'var(--nv-orange-text)' : '#fff7ed', color: coiFilter === 'expiring' ? '#fff' : 'var(--nv-orange-text)' }}>
                        {expiringSoonCOIs.length} Expiring soon
                      </button>
                    )}
                    {missingCOIs.length > 0 && (
                      <button onClick={() => setCoiFilter(coiFilter === 'missing' ? '' : 'missing')} style={{ padding: '4px 12px', borderRadius: '99px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', border: '1px solid var(--nv-st-pending-bd)', background: coiFilter === 'missing' ? 'var(--nv-yellow)' : 'var(--nv-yellow-bg)', color: coiFilter === 'missing' ? '#fff' : 'var(--nv-yellow)' }}>
                        {missingCOIs.length} Missing COI
                      </button>
                    )}
                    {coiFilter && <button onClick={() => setCoiFilter('')} style={{ padding: '4px 10px', borderRadius: '99px', fontSize: '13px', cursor: 'pointer', border: '1px solid var(--nv-border)', background: 'transparent', color: 'var(--nv-text-secondary)' }}>Clear</button>}
                  </div>
                )}

                <div style={s.filterRow}>
                  <input style={s.filterInput} value={searchDir} onChange={e => setSearchDir(e.target.value)} placeholder="Search by company or contact..." />
                  <select value={filterDirStatus} onChange={e => setFilterDirStatus(e.target.value)} style={s.filterSelect}>
                    <option value="">All statuses</option>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <select value={filterTrade} onChange={e => setFilterTrade(e.target.value)} style={s.filterSelect}>
                    <option value="">All trades</option>
                    {TRADES.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>

                {duplicateGroups.length > 0 && (
                  <>
                    <div style={{ background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '8px', padding: '12px 14px', marginBottom: '1rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                        <div>
                          <p style={{ margin: '0 0 2px', fontSize: '14px', fontWeight: '700', color: 'var(--nv-orange-text)' }}>⚠ {duplicateGroups.length} duplicate company name{duplicateGroups.length > 1 ? 's' : ''} detected</p>
                          <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-yellow)' }}>Review each duplicate side-by-side and choose which record to keep.</p>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                          <button style={{ padding: '7px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '7px', color: 'var(--nv-yellow)', fontSize: '13px', fontWeight: '700', cursor: mergingDuplicates ? 'not-allowed' : 'pointer', opacity: mergingDuplicates ? 0.6 : 1 }} disabled={mergingDuplicates} onClick={mergeAllDuplicates}>{mergingDuplicates ? 'Merging…' : 'Auto-merge all'}</button>
                          <button style={{ padding: '7px 14px', background: '#e8590c', border: 'none', borderRadius: '7px', color: '#fff', fontSize: '13px', fontWeight: '700', cursor: 'pointer' }} onClick={() => { setShowDuplicateReview(v => !v); setReviewGroupIdx(0); setReviewKeepId(null) }}>{showDuplicateReview ? 'Close review' : 'Review & Merge'}</button>
                        </div>
                      </div>
                    </div>

                    {showDuplicateReview && (() => {
                      const safeIdx = Math.min(reviewGroupIdx, duplicateGroups.length - 1)
                      const group = duplicateGroups[safeIdx]
                      if (!group) return null
                      const effectiveKeepId = reviewKeepId || group[0].id
                      const fmtCoi = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null
                      const coiExpired = d => isBeforeTodayCentral(d)
                      const coiExpiring = d => d && !coiExpired(d) && new Date(d) < new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
                      return (
                        <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '10px', padding: '20px', marginBottom: '1.5rem' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
                            <div>
                              <p style={{ margin: '0 0 2px', fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Reviewing: <span style={{ color: 'var(--nv-orange-text)' }}>{group[0].company_name}</span></p>
                              <p style={{ margin: 0, fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{group.length} records found — click a card to choose which to keep</p>
                            </div>
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                              <span style={{ fontSize: '13px', color: 'var(--nv-text-tertiary)' }}>{safeIdx + 1} / {duplicateGroups.length}</span>
                              <button disabled={safeIdx === 0} onClick={() => { setReviewGroupIdx(i => i - 1); setReviewKeepId(null) }} style={{ padding: '5px 10px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border)', borderRadius: '6px', fontSize: '13px', cursor: safeIdx > 0 ? 'pointer' : 'not-allowed', color: safeIdx > 0 ? 'var(--nv-text-primary)' : 'var(--nv-text-tertiary)' }}>← Prev</button>
                              <button disabled={safeIdx >= duplicateGroups.length - 1} onClick={() => { setReviewGroupIdx(i => i + 1); setReviewKeepId(null) }} style={{ padding: '5px 10px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border)', borderRadius: '6px', fontSize: '13px', cursor: safeIdx < duplicateGroups.length - 1 ? 'pointer' : 'not-allowed', color: safeIdx < duplicateGroups.length - 1 ? 'var(--nv-text-primary)' : 'var(--nv-text-tertiary)' }}>Next →</button>
                            </div>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${group.length}, 1fr)`, gap: '12px', marginBottom: '16px' }}>
                            {group.map((entry, i) => {
                              const isKeep = entry.id === effectiveKeepId
                              const coiStatus = coiExpired(entry.coi_expiration) ? 'expired' : coiExpiring(entry.coi_expiration) ? 'expiring' : entry.coi_expiration ? 'ok' : null
                              return (
                                <div key={entry.id} onClick={() => setReviewKeepId(entry.id)} style={{ border: `2px solid ${isKeep ? 'var(--nv-orange)' : 'var(--nv-border)'}`, borderRadius: '8px', padding: '14px', cursor: 'pointer', background: isKeep ? '#fff7ed' : 'var(--nv-surface-alt)' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '10px' }}>
                                    <div>
                                      {isKeep && <span style={{ fontSize: '12px', fontWeight: '800', color: 'var(--nv-orange-text)', display: 'block', marginBottom: '3px' }}>Keep this</span>}
                                      {i === 0 && !isKeep && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', display: 'block', marginBottom: '3px' }}>Highest score</span>}
                                      <span style={{ fontSize: '13px', fontWeight: '700', color: entry.status === 'approved' ? 'var(--nv-green)' : 'var(--nv-text-secondary)' }}>{entry.status === 'approved' ? '✓ Approved' : '○ Pending'}</span>
                                    </div>
                                    <input type="radio" checked={isKeep} onChange={() => setReviewKeepId(entry.id)} style={{ accentColor: '#e8590c', width: '16px', height: '16px', cursor: 'pointer' }} onClick={e => e.stopPropagation()} />
                                  </div>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                    {[
                                      { label: 'Contact', val: entry.contact_name },
                                      { label: 'Email', val: entry.email },
                                      { label: 'Phone', val: entry.phone },
                                      { label: 'Trade', val: entry.trade },
                                      { label: 'License', val: entry.license_number },
                                      { label: 'Address', val: entry.address },
                                    ].map(row => (
                                      <div key={row.label} style={{ display: 'flex', gap: '6px' }}>
                                        <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-tertiary)', letterSpacing: '0.5px', textTransform: 'uppercase', width: '48px', flexShrink: 0, paddingTop: '1px' }}>{row.label}</span>
                                        <span style={{ fontSize: '13px', color: row.val ? 'var(--nv-text-primary)' : 'var(--nv-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.val || '—'}</span>
                                      </div>
                                    ))}
                                    <div style={{ display: 'flex', gap: '6px' }}>
                                      <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-tertiary)', width: '48px', flexShrink: 0, paddingTop: '1px' }}>COI</span>
                                      {coiStatus === 'ok' && <span style={{ fontSize: '13px', color: 'var(--nv-green)' }}>{fmtCoi(entry.coi_expiration)}</span>}
                                      {coiStatus === 'expiring' && <span style={{ fontSize: '13px', color: 'var(--nv-yellow)', fontWeight: '700' }}>Exp {fmtCoi(entry.coi_expiration)}</span>}
                                      {coiStatus === 'expired' && <span style={{ fontSize: '13px', color: 'var(--nv-red)', fontWeight: '700' }}>Expired {fmtCoi(entry.coi_expiration)}</span>}
                                      {!coiStatus && <span style={{ fontSize: '13px', color: 'var(--nv-text-tertiary)' }}>—</span>}
                                    </div>
                                    <div style={{ display: 'flex', gap: '6px' }}>
                                      <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-tertiary)', width: '48px', flexShrink: 0, paddingTop: '1px' }}>W-9</span>
                                      <span style={{ fontSize: '13px', color: entry.w9_url ? 'var(--nv-green)' : 'var(--nv-text-tertiary)' }}>{entry.w9_url ? 'On file' : '—'}</span>
                                    </div>
                                    {entry.scope_description && (
                                      <div style={{ display: 'flex', gap: '6px' }}>
                                        <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-tertiary)', width: '48px', flexShrink: 0, paddingTop: '1px' }}>Scope</span>
                                        <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.scope_description}</span>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )
                            })}
                          </div>

                          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                            <button
                              disabled={mergingGroup}
                              onClick={async () => {
                                await mergeGroup(group, effectiveKeepId)
                                if (safeIdx < duplicateGroups.length - 1) setReviewGroupIdx(i => i + 1)
                                else setShowDuplicateReview(false)
                              }}
                              style={{ padding: '9px 20px', background: '#e8590c', border: 'none', borderRadius: '7px', color: '#fff', fontSize: '14px', fontWeight: '700', cursor: mergingGroup ? 'not-allowed' : 'pointer', opacity: mergingGroup ? 0.6 : 1 }}>
                              {mergingGroup ? 'Merging…' : `Merge — keep ${group.find(e => e.id === effectiveKeepId)?.company_name || ''}`}
                            </button>
                            <button disabled={mergingGroup} onClick={() => { if (safeIdx < duplicateGroups.length - 1) { setReviewGroupIdx(i => i + 1); setReviewKeepId(null) } else setShowDuplicateReview(false) }} style={{ padding: '9px 16px', background: 'transparent', border: '1px solid var(--nv-border)', borderRadius: '7px', color: 'var(--nv-text-secondary)', fontSize: '14px', fontWeight: '600', cursor: 'pointer' }}>
                              {safeIdx < duplicateGroups.length - 1 ? 'Skip →' : 'Done'}
                            </button>
                          </div>
                        </div>
                      )
                    })()}
                  </>
                )}

                {filteredDir.length === 0 ? <div style={s.emptyMsg}>No companies found.</div> : filteredDir.map(sub => (
                  <div key={sub.id} style={s.rowBorder}>
                    {(() => {
                      const isDuplicate = duplicateNames.has(sub.company_name?.toLowerCase().trim())
                      const ratings = (dirRatings[companyKey(sub.company_name)] || (sub.email ? dirRatings['email:' + sub.email.toLowerCase().trim()] : null) || []).filter(r => !ratingScoresError(r))
                      const avgRating = averageStars(ratings)
                      return (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 8px', cursor: 'pointer' }} onClick={() => setExpandedDir(expandedDir === sub.id ? null : sub.id)}>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '2px' }}>
                              <p style={{ ...s.company, margin: 0 }}>{sub.company_name}</p>
                              {isDuplicate && <span style={{ fontSize: '12px', padding: '2px 7px', borderRadius: '4px', background: '#fff7ed', color: 'var(--nv-orange-text)', border: '1px solid #fed7aa', fontWeight: '700' }}>DUPLICATE</span>}
                              {avgRating > 0 && <span style={{ fontSize: '13px', color: 'var(--nv-orange-text)' }}>{'★'.repeat(avgRating)}{'☆'.repeat(5 - avgRating)}</span>}
                              {ratings.length > 0 && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{ratings.length} rating{ratings.length > 1 ? 's' : ''}</span>}
                            </div>
                            <p style={{ ...s.meta, margin: 0 }}>{sub.trade}{sub.trade ? ' · ' : ''}Added {new Date(sub.applied_at).toLocaleDateString()}</p>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            {sub.coi_expiration && new Date(sub.coi_expiration) < thirtyDaysFromNow && (
                              <span style={{ fontSize: '12px', color: isBeforeTodayCentral(sub.coi_expiration) ? 'var(--nv-red)' : 'var(--nv-orange-text)', fontWeight: '700', background: isBeforeTodayCentral(sub.coi_expiration) ? 'var(--nv-red-bg)' : '#fff7ed', border: `1px solid ${isBeforeTodayCentral(sub.coi_expiration) ? 'var(--nv-red-border)' : '#fed7aa'}`, borderRadius: '4px', padding: '2px 8px' }}>
                                {isBeforeTodayCentral(sub.coi_expiration) ? 'COI EXPIRED' : 'COI EXPIRING'} {new Date(sub.coi_expiration + 'T00:00:00').toLocaleDateString()}
                              </span>
                            )}
                            {isBlankAddress(sub.address) && <span style={{ fontSize: '12px', color: 'var(--nv-orange-text)', fontWeight: '700', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '4px', padding: '2px 8px' }}>No address</span>}
                            <span style={s.badge(sub.status)}>{sub.status}</span>
                          </div>
                        </div>
                      )
                    })()}
                    {expandedDir === sub.id && (
                      <div style={s.detail}>

                        {/* ── Portal Users ── */}
                        {(() => {
                          const company = companyFor(sub)
                          const subNameKey = sub.company_name?.toLowerCase().trim()
                          const members = subProfiles.filter(p =>
                            (company && p.company_id === company.id) ||
                            (subNameKey && p.company_name?.toLowerCase().trim() === subNameKey)
                          ).filter((p, i, arr) => arr.findIndex(x => x.id === p.id) === i)
                          const activeCount = members.filter(m => !!m.last_sign_in_at).length
                          const pendingCount = members.filter(m => !m.last_sign_in_at).length
                          const isAddOpen = addMemberOpenFor === sub.id
                          const invForm = subTeamInviteForm[sub.id] || { name: '', email: '' }
                          const isInviting = subTeamInviteLoading === sub.id
                          const invResult = subTeamInviteResult[sub.id]

                          const hasUnlinkedMembers = !company || members.some(m => !m.company_id)
                          return (
                            <div style={{ background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border)', borderRadius: '10px', marginBottom: '1.25rem', overflow: 'hidden' }}>

                              {/* Header */}
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderBottom: (members.length > 0 || isAddOpen) ? '1px solid var(--nv-border-dim)' : 'none' }}>
                                <div>
                                  <p style={{ margin: 0, fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Portal Access</p>
                                  <p style={{ margin: '3px 0 0', fontSize: '13px', color: 'var(--nv-text-tertiary)' }}>
                                    {members.length === 0
                                      ? 'No users yet — add someone to get started'
                                      : [activeCount > 0 && `${activeCount} active`, pendingCount > 0 && `${pendingCount} pending`].filter(Boolean).join(' · ')}
                                  </p>
                                </div>
                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                  {hasUnlinkedMembers && atLeastPM(profile?.role) && (
                                    <button
                                      style={{ padding: '7px 14px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '7px', color: 'var(--nv-orange-text)', fontSize: '13px', fontWeight: '600', cursor: repairingCompanyFor === sub.id ? 'not-allowed' : 'pointer', opacity: repairingCompanyFor === sub.id ? 0.6 : 1 }}
                                      onClick={() => (linkReview[sub.id] ? setLinkReview(prev => { const n = { ...prev }; delete n[sub.id]; return n }) : openLinkReview(sub.id))}
                                      disabled={repairingCompanyFor === sub.id}>
                                      {repairingCompanyFor === sub.id ? 'Loading…' : linkReview[sub.id] ? '✕ Close review' : '⚠ Fix Company Links'}
                                    </button>
                                  )}
                                  <button
                                    style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 14px', background: isAddOpen ? 'var(--nv-surface-inset)' : '#fff7ed', border: `1px solid ${isAddOpen ? 'var(--nv-border-dim)' : '#fed7aa'}`, borderRadius: '7px', color: isAddOpen ? 'var(--nv-text-secondary)' : 'var(--nv-orange-text)', fontSize: '13px', fontWeight: '600', cursor: 'pointer', transition: 'all 0.15s' }}
                                    onClick={() => {
                                      setAddMemberOpenFor(isAddOpen ? null : sub.id)
                                      setSubTeamInviteForm(prev => ({ ...prev, [sub.id]: { name: '', email: '' } }))
                                      setSubTeamInviteResult(prev => ({ ...prev, [sub.id]: null }))
                                    }}>
                                    {isAddOpen ? '✕ Cancel' : '+ Add Member'}
                                  </button>
                                </div>
                              </div>
                              {repairMsg[sub.id] && (
                                <div style={{ padding: '10px 16px', fontSize: '13px', background: repairMsg[sub.id].type === 'err' ? 'var(--nv-red-bg)' : 'var(--nv-green-bg)', color: repairMsg[sub.id].type === 'err' ? 'var(--nv-red)' : 'var(--nv-green)', borderBottom: '1px solid var(--nv-border-dim)' }}>
                                  {repairMsg[sub.id].text}
                                </div>
                              )}
                              {linkReview[sub.id] && (() => {
                                const rv = linkReview[sub.id]
                                return (
                                  <div style={{ padding: '12px 16px', fontSize: '13px', background: 'var(--nv-surface)', borderBottom: '1px solid var(--nv-border)' }}>
                                    <p style={{ margin: '0 0 8px', fontWeight: 600, color: 'var(--nv-text-primary)' }}>Review people to link to {rv.company ? `"${rv.company.name}"` : `"${rv.company_name}"`}</p>
                                    {!rv.company && (
                                      <div style={{ color: 'var(--nv-yellow)' }}>
                                        {rv.company_reason === 'ambiguous'
                                          ? 'More than one company record has this exact name. Merge them first; nothing can be linked until then.'
                                          : <>No company record is named exactly this. <button style={{ ...s.btnSm('orange'), marginLeft: 6 }} disabled={repairingCompanyFor === sub.id} onClick={() => createCompanyForLinks(sub.id)}>Create company record</button></>}
                                      </div>
                                    )}
                                    {rv.company && rv.candidates.length === 0 && <p style={{ margin: '0 0 6px', color: 'var(--nv-text-secondary)' }}>Nobody qualifies to link (see below).</p>}
                                    {rv.company && rv.candidates.map(c => (
                                      <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', color: 'var(--nv-text-primary)' }}>
                                        <input type="checkbox" checked={rv.selected.includes(c.id)} onChange={() => toggleLinkPick(sub.id, c.id)} />
                                        <span>{c.full_name || '(no name)'} · {c.email || 'no email'} · {roleLabel(c.role)}</span>
                                      </label>
                                    ))}
                                    {rv.excluded.length > 0 && (
                                      <div style={{ marginTop: 8, color: 'var(--nv-text-secondary)' }}>
                                        <p style={{ margin: '0 0 4px', fontWeight: 600 }}>Not linkable:</p>
                                        {rv.excluded.map(x => <div key={x.id}>{x.full_name || '(no name)'} · {x.email || 'no email'} — {x.reason}</div>)}
                                      </div>
                                    )}
                                    {rv.company && rv.candidates.length > 0 && (
                                      <button style={{ ...s.btnSm('green'), marginTop: 10, opacity: rv.selected.length ? 1 : 0.5 }} disabled={!rv.selected.length || repairingCompanyFor === sub.id} onClick={() => linkSelectedPeople(sub.id)}>
                                        {repairingCompanyFor === sub.id ? 'Linking…' : `Link ${rv.selected.length} selected`}
                                      </button>
                                    )}
                                    <p style={{ margin: '8px 0 0', color: 'var(--nv-text-tertiary)' }}>Only unlinked sub accounts with an approved Directory application (matched by login email) can be linked. Subcontracts are not changed here.</p>
                                  </div>
                                )
                              })()}

                              {/* Sync missing user by email */}
                              {(() => {
                                const isSyncing = syncLoading === sub.id
                                const sMsg = syncMsg[sub.id]
                                return (
                                  <div style={{ padding: '10px 16px', borderBottom: members.length > 0 ? '1px solid var(--nv-border-dim)' : 'none', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '12px', color: 'var(--nv-text-primary)', flexShrink: 0 }}>Not seeing someone?</span>
                                    <input
                                      type="email"
                                      placeholder="Enter their email to sync"
                                      value={syncEmail[sub.id] || ''}
                                      onChange={e => setSyncEmail(prev => ({ ...prev, [sub.id]: e.target.value }))}
                                      style={{ flex: '1', minWidth: '180px', padding: '5px 9px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border)', borderRadius: '6px', color: 'var(--nv-text-secondary)', fontSize: '13px', outline: 'none' }} />
                                    <button
                                      disabled={isSyncing || !(syncEmail[sub.id] || '').trim()}
                                      onClick={() => syncSubProfile(sub.id, sub.company_name)}
                                      style={{ padding: '5px 12px', background: 'var(--nv-blue-bg)', border: '1px solid var(--nv-blue-border)', borderRadius: '6px', color: 'var(--nv-blue)', fontSize: '13px', fontWeight: '600', cursor: isSyncing ? 'not-allowed' : 'pointer', opacity: isSyncing || !(syncEmail[sub.id] || '').trim() ? 0.5 : 1, whiteSpace: 'nowrap' }}>
                                      {isSyncing ? 'Syncing…' : 'Sync Profile'}
                                    </button>
                                    {sMsg && <span style={{ fontSize: '13px', color: sMsg.type === 'err' ? 'var(--nv-red)' : 'var(--nv-green)' }}>{sMsg.text}</span>}
                                  </div>
                                )
                              })()}

                              {/* User rows */}
                              {members.map((m, idx) => {
                                const isRegistered = !!m.last_sign_in_at
                                const isEditing = editingSubUser?.id === m.id
                                const isActioning = subUserActionLoading === m.id
                                const initials = m.full_name
                                  ? m.full_name.split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase()
                                  : (m.invite_email?.[0] || '?').toUpperCase()
                                const lastSeen = m.last_sign_in_at
                                  ? new Date(m.last_sign_in_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                                  : null
                                const invitedOn = m.invited_at
                                  ? new Date(m.invited_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                                  : null
                                const isLast = idx === members.length - 1

                                if (isEditing) {
                                  return (
                                    <div key={m.id} style={{ padding: '16px', background: 'var(--nv-surface-inset)', borderBottom: isLast && !isAddOpen ? 'none' : '1px solid var(--nv-border-dim)' }}>
                                      <p style={{ margin: '0 0 12px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Edit User</p>
                                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                                        <div>
                                          <p style={{ margin: '0 0 5px', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)' }}>Full Name</p>
                                          <input style={{ ...s.input, width: '100%', padding: '8px 10px', fontSize: '14px', boxSizing: 'border-box' }}
                                            value={editingSubUser.full_name || ''}
                                            onChange={e => setEditingSubUser(prev => ({ ...prev, full_name: e.target.value }))} />
                                        </div>
                                        <div>
                                          <p style={{ margin: '0 0 5px', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)' }}>Phone</p>
                                          <input style={{ ...s.input, width: '100%', padding: '8px 10px', fontSize: '14px', boxSizing: 'border-box' }}
                                            value={editingSubUser.phone || ''}
                                            onChange={e => setEditingSubUser(prev => ({ ...prev, phone: e.target.value }))} />
                                        </div>
                                      </div>
                                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                                        <div>
                                          <p style={{ margin: '0 0 5px', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)' }}>Email (read-only)</p>
                                          <input style={{ ...s.input, width: '100%', padding: '8px 10px', fontSize: '14px', boxSizing: 'border-box', opacity: 0.5, cursor: 'not-allowed' }}
                                            value={editingSubUser.invite_email || ''} readOnly />
                                        </div>
                                        <div>
                                          <p style={{ margin: '0 0 5px', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)' }}>Role</p>
                                          <select style={{ ...s.input, width: '100%', padding: '8px 10px', fontSize: '14px', boxSizing: 'border-box' }}
                                            value={editingSubUser.role || 'sub_estimator'}
                                            onChange={e => setEditingSubUser(prev => ({ ...prev, role: e.target.value }))}>
                                            <option value="sub_estimator">Estimator</option>
                                            <option value="sub_pm">Project Manager</option>
                                            <option value="sub_admin">Admin</option>
                                            <option value="subcontractor">Subcontractor</option>
                                          </select>
                                        </div>
                                      </div>
                                      <div style={{ marginBottom: '14px' }}>
                                        <p style={{ margin: '0 0 5px', fontSize: '12px', fontWeight: '600', color: editingSubUser.company_id ? 'var(--nv-text-secondary)' : 'var(--nv-orange-text)', letterSpacing: '1px', textTransform: 'uppercase' }}>
                                          Company{!editingSubUser.company_id && ' ⚠ not linked — select to fix'}
                                        </p>
                                        <select style={{ ...s.input, width: '100%', padding: '8px 10px', fontSize: '14px', boxSizing: 'border-box', borderColor: editingSubUser.company_id ? '' : '#fed7aa' }}
                                          value={editingSubUser.company_id || ''}
                                          onChange={e => {
                                            const co = companiesData.find(c => c.id === e.target.value)
                                            setEditingSubUser(prev => ({ ...prev, company_id: e.target.value || null, company_name: co?.name || prev.company_name }))
                                          }}>
                                          <option value="">— No company assigned —</option>
                                          {companiesData.map(co => <option key={co.id} value={co.id}>{co.name}</option>)}
                                        </select>
                                      </div>
                                      <div style={{ display: 'flex', gap: '8px' }}>
                                        <button style={{ ...s.btnSm('orange'), opacity: isActioning ? 0.6 : 1 }} disabled={isActioning} onClick={saveSubUserEdit}>
                                          {isActioning ? 'Saving…' : 'Save Changes'}
                                        </button>
                                        <button style={s.btnSm('gray')} onClick={() => setEditingSubUser(null)}>Cancel</button>
                                      </div>
                                    </div>
                                  )
                                }

                                return (
                                  <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: '14px', padding: '13px 16px', borderBottom: isLast && !isAddOpen ? 'none' : '1px solid var(--nv-border-dim)', opacity: isActioning ? 0.5 : 1 }}>
                                    {/* Avatar */}
                                    <div style={{ width: '44px', height: '44px', borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: '700', background: isRegistered ? 'var(--nv-green-bg)' : 'var(--nv-surface-inset)', border: `2px solid ${isRegistered ? 'var(--nv-green-border)' : 'var(--nv-border-dim)'}`, color: isRegistered ? 'var(--nv-green)' : 'var(--nv-text-secondary)' }}>
                                      {initials}
                                    </div>

                                    {/* Info */}
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div style={{ fontSize: '14px', fontWeight: '600', color: isRegistered ? 'var(--nv-text-primary)' : 'var(--nv-text-secondary)', marginBottom: '3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {m.full_name || m.invite_email}
                                      </div>
                                      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                                        {m.full_name && m.invite_email && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{m.invite_email}</span>}
                                        {m.phone && <span style={{ fontSize: '13px', color: 'var(--nv-text-tertiary)' }}>{m.phone}</span>}
                                        {lastSeen
                                          ? <span style={{ fontSize: '12px', color: 'var(--nv-text-primary)' }}>Last seen {lastSeen}</span>
                                          : invitedOn
                                          ? <span style={{ fontSize: '12px', color: 'var(--nv-text-primary)' }}>Invited {invitedOn}</span>
                                          : <span style={{ fontSize: '12px', color: 'var(--nv-text-primary)' }}>Awaiting first login</span>}
                                      </div>
                                    </div>

                                    {/* Status + actions */}
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                                      {m.role && m.role !== 'subcontractor' && (
                                        <span style={{ fontSize: '12px', padding: '2px 8px', borderRadius: '4px', fontWeight: '700', letterSpacing: '0.5px', background: 'var(--nv-blue-bg)', color: 'var(--nv-blue)', border: '1px solid var(--nv-blue-border)' }}>
                                          {{ sub_estimator: 'ESTIMATOR', sub_pm: 'PM', sub_admin: 'ADMIN' }[m.role] || m.role.toUpperCase()}
                                        </span>
                                      )}
                                      <span style={{ fontSize: '12px', padding: '3px 10px', borderRadius: '99px', fontWeight: '700', background: isRegistered ? 'var(--nv-green-bg)' : 'var(--nv-tint-amber)', color: isRegistered ? 'var(--nv-green)' : 'var(--nv-yellow)', border: `1px solid ${isRegistered ? 'var(--nv-green-border)' : 'var(--nv-st-pending-bd)'}` }}>
                                        {isRegistered ? '● Active' : '○ Pending'}
                                      </span>
                                      <button title={isRegistered ? 'Send password reset email' : 'Resend invite email'} disabled={isActioning}
                                        style={{ padding: '5px 9px', background: 'transparent', border: '1px solid var(--nv-border)', borderRadius: '6px', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '12px', fontWeight: '500' }}
                                        onClick={() => resendSubInvite(m.id, m.invite_email, m.company_id || company?.id, sub.company_name)}>
                                        {isRegistered ? '↩ Reset PW' : '↩ Resend'}
                                      </button>
                                      <button title="Edit user" disabled={isActioning}
                                        style={{ padding: '5px 9px', background: 'transparent', border: '1px solid var(--nv-border)', borderRadius: '6px', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '12px', fontWeight: '500' }}
                                        onClick={() => setEditingSubUser({ id: m.id, full_name: m.full_name || '', phone: m.phone || '', invite_email: m.invite_email || '', role: m.role || 'subcontractor', company_name: m.company_name || sub.company_name || '', company_id: m.company_id || company?.id || null })}>
                                        Edit
                                      </button>
                                      <button title="Revoke portal access" disabled={isActioning}
                                        style={{ padding: '5px 9px', background: 'transparent', border: '1px solid var(--nv-red-border)', borderRadius: '6px', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '12px', fontWeight: '500' }}
                                        onClick={() => revokeSubUser(m.id, m.invite_email, sub.company_name)}>
                                        {isActioning ? '…' : 'Revoke'}
                                      </button>
                                    </div>
                                  </div>
                                )
                              })}

                              {/* Add member form */}
                              {isAddOpen && (
                                <div style={{ padding: '16px', background: 'var(--nv-surface-inset)', borderTop: members.length > 0 ? '1px solid var(--nv-border-dim)' : 'none' }}>
                                  <p style={{ margin: '0 0 14px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>New Member</p>
                                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', marginBottom: '14px' }}>
                                    <div>
                                      <p style={{ margin: '0 0 6px', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)' }}>Full Name</p>
                                      <input type="text" style={{ ...s.input, width: '100%', padding: '9px 11px', fontSize: '14px', boxSizing: 'border-box' }}
                                        placeholder="e.g. John Smith"
                                        value={invForm.name || ''}
                                        onChange={e => setSubTeamInviteForm(prev => ({ ...prev, [sub.id]: { ...(prev[sub.id] || {}), name: e.target.value } }))} />
                                    </div>
                                    <div>
                                      <p style={{ margin: '0 0 6px', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)' }}>Email Address</p>
                                      <input type="email" style={{ ...s.input, width: '100%', padding: '9px 11px', fontSize: '14px', boxSizing: 'border-box' }}
                                        placeholder="email@company.com"
                                        value={invForm.email || ''}
                                        onChange={e => setSubTeamInviteForm(prev => ({ ...prev, [sub.id]: { ...(prev[sub.id] || {}), email: e.target.value } }))} />
                                    </div>
                                    <div>
                                      <p style={{ margin: '0 0 6px', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)' }}>Role</p>
                                      <select style={{ ...s.input, width: '100%', padding: '9px 11px', fontSize: '14px', boxSizing: 'border-box' }}
                                        value={invForm.role || 'sub_estimator'}
                                        onChange={e => setSubTeamInviteForm(prev => ({ ...prev, [sub.id]: { ...(prev[sub.id] || {}), role: e.target.value } }))}>
                                        <option value="sub_estimator">Estimator</option>
                                        <option value="sub_pm">Project Manager</option>
                                        <option value="sub_admin">Admin</option>
                                      </select>
                                    </div>
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                    <button style={{ padding: '9px 20px', background: '#e8590c', border: 'none', borderRadius: '7px', color: '#fff', fontSize: '14px', fontWeight: '700', cursor: 'pointer', opacity: isInviting || !invForm.email ? 0.5 : 1 }}
                                      disabled={isInviting || !invForm.email}
                                      onClick={() => inviteSubTeamMember(sub.id, sub.company_name)}>
                                      {isInviting ? 'Sending…' : 'Send Invite'}
                                    </button>
                                    {invResult === 'sent' && <span style={{ fontSize: '13px', color: 'var(--nv-green)', fontWeight: '600' }}>✓ Invite sent</span>}
                                    {invResult && invResult !== 'sent' && <span style={{ fontSize: '13px', color: 'var(--nv-red)' }}>{invResult}</span>}
                                  </div>
                                </div>
                              )}

                            </div>
                          )
                        })()}

                        {/* ── Document status ── */}
                        <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '1rem', marginBottom: '1.25rem' }}>
                          <p style={{ margin: '0 0 10px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Documents</p>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 12px', background: sub.w9_url ? 'var(--nv-green-bg)' : 'var(--nv-red-bg)', border: `1px solid ${sub.w9_url ? 'var(--nv-green-border)' : 'var(--nv-red-border)'}`, borderRadius: '6px', minWidth: '80px' }}>
                              <span style={{ fontSize: '13px', fontWeight: '700', color: sub.w9_url ? 'var(--nv-green)' : 'var(--nv-red)' }}>{sub.w9_url ? '✓' : '✗'} W-9</span>
                            </div>
                            {sub.w9_url && <button style={s.btnSm('gray')} onClick={() => getDocUrl(sub.w9_url)}>View</button>}
                            {sub.w9_url && <button style={s.btnSm('gray')} onClick={() => downloadDoc(sub.w9_url, `W9-${sub.company_name}.pdf`)}>Download</button>}
                            <label style={{ ...s.btnSm('blue'), cursor: 'pointer', opacity: uploadingW9For === sub.id ? 0.6 : 1 }}>
                              {uploadingW9For === sub.id ? 'Uploading...' : sub.w9_url ? 'Replace W-9' : 'Upload W-9'}
                              <input type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} disabled={uploadingW9For === sub.id}
                                onChange={e => { if (e.target.files?.[0]) uploadSubDoc(sub.id, 'w9', e.target.files[0]); e.target.value = '' }} />
                            </label>
                            {!sub.w9_url && sub.email && (
                              <button style={{ ...s.btnSm('orange'), opacity: requestingDoc === `${sub.id}-w9` ? 0.6 : 1 }} disabled={!!requestingDoc} onClick={() => sendDocRequest(sub.id, 'w9')}>
                                {docRequestSent[`${sub.id}-w9`] ? '✓ Sent' : requestingDoc === `${sub.id}-w9` ? '...' : 'Email Reminder'}
                              </button>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            {(() => {
                              const cs = coiState(sub)
                              const look = cs === 'ok' ? { bg: 'var(--nv-green-bg)', bd: 'var(--nv-green-border)', fg: 'var(--nv-green)', mark: '✓' }
                                : cs === 'expiring' || cs === 'no_date' ? { bg: 'var(--nv-tint-amber)', bd: 'var(--nv-st-pending-bd)', fg: 'var(--nv-yellow)', mark: '⚠' }
                                : { bg: 'var(--nv-red-bg)', bd: 'var(--nv-red-border)', fg: 'var(--nv-red)', mark: '✗' }
                              const detail = cs === 'no_date' ? ' · no expiration date' : cs === 'expired' ? ` · expired ${fmtCoiDate(sub.coi_expiration)}` : sub.coi_expiration ? ` · ${fmtCoiDate(sub.coi_expiration)}` : ''
                              return (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 12px', background: look.bg, border: `1px solid ${look.bd}`, borderRadius: '6px', minWidth: '80px' }}>
                                  <span style={{ fontSize: '13px', fontWeight: '700', color: look.fg }}>{look.mark} COI{detail}</span>
                                </div>
                              )
                            })()}
                            {sub.coi_url && <button style={s.btnSm('gray')} onClick={() => getDocUrl(sub.coi_url)}>View</button>}
                            {sub.coi_url && <button style={s.btnSm('gray')} onClick={() => downloadDoc(sub.coi_url, `COI-${sub.company_name}.pdf`)}>Download</button>}
                            <label style={{ ...s.btnSm('blue'), cursor: 'pointer', opacity: uploadingCoiFor === sub.id ? 0.6 : 1 }}>
                              {uploadingCoiFor === sub.id ? 'Uploading...' : sub.coi_url ? 'Replace COI' : 'Upload COI'}
                              <input type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} disabled={uploadingCoiFor === sub.id}
                                onChange={e => { if (e.target.files?.[0]) setPendingCoi({ dirId: sub.id, file: e.target.files[0], exp: '' }); e.target.value = '' }} />
                            </label>
                            {coiNeedsReminder(sub) && sub.email && (
                              <button style={{ ...s.btnSm('orange'), opacity: requestingDoc === `${sub.id}-coi` ? 0.6 : 1 }} disabled={!!requestingDoc} onClick={() => sendDocRequest(sub.id, 'coi')}>
                                {docRequestSent[`${sub.id}-coi`] ? '✓ Sent' : requestingDoc === `${sub.id}-coi` ? '...' : 'Email Reminder'}
                              </button>
                            )}
                          </div>
                          {pendingCoi?.dirId === sub.id && (
                            <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px', flexWrap: 'wrap', padding: '10px 12px', background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '8px' }}>
                              <div style={{ fontSize: '13px', color: 'var(--nv-yellow)', flexBasis: '100%' }}>New COI: <strong>{pendingCoi.file.name}</strong>. Enter the expiration date on this certificate.</div>
                              <div>
                                <label style={s.label}>COI expiration *</label>
                                <input type="date" required style={s.input} value={pendingCoi.exp} onChange={e => setPendingCoi(p => ({ ...p, exp: e.target.value }))} />
                              </div>
                              <button style={{ ...s.btnSm('blue'), opacity: !pendingCoi.exp || uploadingCoiFor === sub.id ? 0.6 : 1 }} disabled={!pendingCoi.exp || uploadingCoiFor === sub.id}
                                onClick={async () => { if (await uploadSubDoc(sub.id, 'coi', pendingCoi.file, pendingCoi.exp)) setPendingCoi(null) }}>
                                {uploadingCoiFor === sub.id ? 'Uploading...' : 'Save COI'}
                              </button>
                              <button style={s.btnSm('gray')} disabled={uploadingCoiFor === sub.id} onClick={() => setPendingCoi(null)}>Cancel</button>
                            </div>
                          )}
                        </div>

                        {/* ── View / Edit toggle ── */}
                        {editingSubId !== sub.id ? (
                          <>
                            <div style={{ ...s.detailGrid, marginBottom: '1rem' }}>
                              <div><div style={s.detailLabel}>Phone</div><div style={s.detailValue}>{sub.phone || '—'}</div></div>
                              <div><div style={s.detailLabel}>Address</div><div style={s.detailValue}>{sub.address || '—'}</div></div>
                              <div><div style={s.detailLabel}>Trade</div><div style={s.detailValue}>{sub.trade || '—'}</div></div>
                              <div><div style={s.detailLabel}>COI expiration</div><div style={s.detailValue}>{sub.coi_expiration ? new Date(sub.coi_expiration).toLocaleDateString() : '—'}</div></div>
                              <div><div style={s.detailLabel}>License</div><div style={s.detailValue}>{sub.license_number || '—'}</div></div>
                            </div>
                            {sub.scope_description && (
                              <div style={{ marginBottom: '1rem' }}>
                                <div style={s.detailLabel}>Scope description</div>
                                <div style={{ ...s.detailValue, lineHeight: '1.7' }}>{sub.scope_description}</div>
                              </div>
                            )}
                            <button style={{ ...s.btnSm('orange'), marginBottom: '1rem' }} onClick={() => {
                              setEditingSubId(sub.id)
                              setEditSubForm({
                                company_name: sub.company_name || '',
                                contact_name: sub.contact_name || '',
                                email: sub.email || '',
                                phone: sub.phone || '',
                                address: sub.address || '',
                                trade: sub.trade || '',
                                license_number: sub.license_number || '',
                                coi_expiration: sub.coi_expiration ? sub.coi_expiration.split('T')[0] : '',
                                scope_description: sub.scope_description || '',
                              })
                              setSubEditMsg(null)
                            }}>Edit info</button>
                          </>
                        ) : (
                          <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '10px', padding: '1.25rem', marginBottom: '1rem' }}>
                            <p style={{ margin: '0 0 1rem', fontSize: '14px', fontWeight: '700', color: 'var(--nv-orange-text)', letterSpacing: '0.5px' }}>Editing {sub.company_name}</p>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                              <div><label style={s.label}>Company name</label><input style={s.input} value={editSubForm.company_name} onChange={e => setEditSubForm(f => ({ ...f, company_name: e.target.value }))} /></div>
                              <div><label style={s.label}>Contact name</label><input style={s.input} value={editSubForm.contact_name} onChange={e => setEditSubForm(f => ({ ...f, contact_name: e.target.value }))} /></div>
                              <div><label style={s.label}>Phone</label><input style={s.input} value={editSubForm.phone} onChange={e => setEditSubForm(f => ({ ...f, phone: e.target.value }))} /></div>
                              <div><label style={s.label}>Address</label><input style={s.input} value={editSubForm.address} onChange={e => setEditSubForm(f => ({ ...f, address: e.target.value }))} /></div>
                              <div>
                                <label style={s.label}>Trade</label>
                                <select style={s.input} value={editSubForm.trade} onChange={e => setEditSubForm(f => ({ ...f, trade: e.target.value }))}>
                                  <option value="">— Select trade —</option>
                                  {TRADES.map(t => <option key={t} value={t}>{t}</option>)}
                                </select>
                              </div>
                              <div><label style={s.label}>License number</label><input style={s.input} value={editSubForm.license_number} onChange={e => setEditSubForm(f => ({ ...f, license_number: e.target.value }))} /></div>
                              <div><label style={s.label}>COI expiration</label><input type="date" style={s.input} value={editSubForm.coi_expiration} onChange={e => setEditSubForm(f => ({ ...f, coi_expiration: e.target.value }))} /></div>
                            </div>
                            <div style={{ marginBottom: '10px' }}>
                              <label style={s.label}>Scope description</label>
                              <textarea style={{ ...s.input, minHeight: '70px', resize: 'vertical' }} value={editSubForm.scope_description} onChange={e => setEditSubForm(f => ({ ...f, scope_description: e.target.value }))} />
                            </div>
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                              <button style={{ ...s.btnSm('green'), opacity: savingSubEdit ? 0.6 : 1 }} disabled={savingSubEdit} onClick={() => saveSubEdit(sub.id)}>
                                {savingSubEdit ? 'Saving...' : 'Save changes'}
                              </button>
                              <button style={s.btnSm('gray')} onClick={() => { setEditingSubId(null); setSubEditMsg(null) }}>Cancel</button>
                              {subEditMsg && <span style={{ fontSize: '13px', color: subEditMsg.ok ? 'var(--nv-green)' : 'var(--nv-red)' }}>{subEditMsg.text}</span>}
                            </div>
                          </div>
                        )}

                        {/* Assign to job */}
                        {sub.status === 'approved' && (
                          <div style={s.assignBox}>
                            <p style={s.assignTitle}>Assign to job</p>
                            <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                              <select
                                style={{ ...s.input, maxWidth: '280px' }}
                                value={assignTarget[sub.id] || ''}
                                onChange={e => setAssignTarget(prev => ({ ...prev, [sub.id]: e.target.value }))}
                              >
                                <option value="">Select a job...</option>
                                {activeJobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                              </select>
                              <button
                                style={{ ...s.btnSm('orange'), opacity: assigningId === sub.id ? 0.6 : 1 }}
                                disabled={assigningId === sub.id || !assignTarget[sub.id]}
                                onClick={() => assignToJob(sub)}
                              >
                                {assigningId === sub.id ? 'Assigning...' : 'Assign to job'}
                              </button>
                              {assignMsg[sub.id] && (
                                <span style={assignMsg[sub.id].ok ? s.successInline : s.errorInline}>
                                  {assignMsg[sub.id].text}
                                </span>
                              )}
                            </div>
                            {companyJobs(sub).length > 0 && (
                              <div style={{ marginTop: '10px' }}>
                                <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '6px' }}>Currently assigned to</div>
                                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                  {companyJobs(sub).map(a => {
                                    const chipKey = `${sub.id}:${a.job_id}`
                                    const rows = companyJobRows(sub, a.job_id)
                                    const onCount = rows.filter(r => r.billing_enabled !== false).length
                                    const billingOn = onCount === rows.length
                                    const isSaving = savingChipBilling === chipKey
                                    return (
                                      <span key={a.id} style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', fontSize: '13px', color: 'var(--nv-text-secondary)', background: 'var(--nv-surface-inset)', border: `1px solid ${chipBillingPanel === chipKey ? '#fdba74' : 'var(--nv-border-strong)'}`, borderRadius: '6px', padding: '4px 6px 4px 10px' }}>
                                        #{a.jobs?.job_number} — {a.jobs?.project_name}
                                        <span style={{ fontSize: '12px', padding: '1px 8px', borderRadius: '99px', fontWeight: '700', whiteSpace: 'nowrap', background: billingOn ? 'var(--nv-blue-bg)' : 'var(--nv-surface)', color: billingOn ? 'var(--nv-blue)' : 'var(--nv-text-secondary)', border: `1px solid ${billingOn ? 'var(--nv-blue-border)' : 'var(--nv-border)'}` }}>
                                          {billingOn ? 'Billing on' : onCount > 0 ? 'Billing partly on' : 'Billing off'}
                                        </span>
                                        <button
                                          disabled={isSaving}
                                          style={{ ...s.btnSm(billingOn ? 'gray' : 'orange'), padding: '3px 9px', fontSize: '12px', opacity: isSaving ? 0.6 : 1 }}
                                          onClick={() => {
                                            if (companyFor(sub)) { setChipBillingPanel(chipBillingPanel === chipKey ? null : chipKey); return }
                                            if (billingOn) {
                                              if (window.confirm(`Turn billing off for ${sub.company_name} on #${a.jobs?.job_number} — ${a.jobs?.project_name}?\n\nThey keep portal access but can't submit billing on this job.\n\nNo email is sent.`)) setChipBilling(sub, a.job_id, false, false)
                                            } else {
                                              setChipBillingPanel(chipBillingPanel === chipKey ? null : chipKey); setChipBillingEmail(false)
                                            }
                                          }}>
                                          {isSaving ? 'Saving...' : companyFor(sub) ? (chipBillingPanel === chipKey ? 'Close' : 'Manage') : billingOn ? 'Turn billing off' : 'Turn billing on'}
                                        </button>
                                        <button
                                          title="Remove company from job"
                                          aria-label={`Remove from #${a.jobs?.job_number}`}
                                          onClick={() => removeCompanyFromJob(sub, a)}
                                          style={{ background: 'none', border: 'none', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '15px', lineHeight: 1, padding: '2px 4px', display: 'flex', alignItems: 'center' }}>
                                          ×
                                        </button>
                                      </span>
                                    )
                                  })}
                                </div>
                                {(() => {
                                  const panelJobId = chipBillingPanel?.startsWith(`${sub.id}:`) ? chipBillingPanel.slice(`${sub.id}:`.length) : null
                                  if (!panelJobId) return null
                                  const co = companyFor(sub)
                                  if (co) {
                                    const pj = jobs.find(j => j.id === panelJobId)
                                    return (
                                      <div style={{ marginTop: '10px', border: '1px solid #fed7aa', background: 'var(--nv-surface)', borderRadius: '8px', padding: '12px 14px' }}>
                                        <p style={{ margin: '0 0 8px', fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>{sub.company_name} on #{pj?.job_number} — {pj?.project_name}</p>
                                        <CompanyPeoplePanel companyId={co.id} companyName={co.name} jobId={panelJobId} jobLabel={pj?.project_name} onChanged={loadAll} />
                                      </div>
                                    )
                                  }
                                  const rows = companyJobRows(sub, panelJobId)
                                  const job = rows[0]?.jobs
                                  const recipients = [...new Set(rows.map(r => r.sub_email?.toLowerCase().trim()).filter(Boolean))]
                                  const isSaving = savingChipBilling === chipBillingPanel
                                  return (
                                    <div style={{ marginTop: '10px', border: '1px solid #fed7aa', background: '#fff7ed', borderRadius: '8px', padding: '12px 14px' }}>
                                      <p style={{ margin: '0 0 8px', fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>
                                        Turn billing on for {sub.company_name} on #{job?.job_number} — {job?.project_name}
                                      </p>
                                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '14px', color: 'var(--nv-text-primary)', cursor: recipients.length ? 'pointer' : 'default' }}>
                                        <input type="checkbox" disabled={recipients.length === 0} checked={chipBillingEmail && recipients.length > 0} onChange={e => setChipBillingEmail(e.target.checked)} style={{ marginTop: '2px' }} />
                                        <span>Email these contacts that billing is open (asks them to set up their Schedule of Values): {recipients.join(', ') || 'none on file'}</span>
                                      </label>
                                      <p style={{ fontSize: '13px', margin: '8px 0 10px', color: chipBillingEmail && recipients.length ? 'var(--nv-orange-text)' : 'var(--nv-green)', fontWeight: '600' }}>
                                        {chipBillingEmail && recipients.length
                                          ? `An email WILL be sent to: ${recipients.join(', ')}`
                                          : recipients.length ? 'No email will be sent.' : 'No email will be sent (no email address on file).'}
                                      </p>
                                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                        <button style={{ ...s.btnSm('orange'), opacity: isSaving ? 0.6 : 1 }} disabled={isSaving} onClick={() => setChipBilling(sub, panelJobId, true, chipBillingEmail)}>
                                          {isSaving ? 'Saving...' : 'Confirm — turn billing on'}
                                        </button>
                                        <button style={s.btnSm('gray')} onClick={() => { setChipBillingPanel(null); setChipBillingEmail(false) }}>Cancel</button>
                                      </div>
                                    </div>
                                  )
                                })()}
                              </div>
                            )}
                          </div>
                        )}

                        <div style={{ marginBottom: '1rem' }}>
                          <p style={s.assignTitle}>People, job access & email</p>
                          <p style={{ margin: '0 0 8px', fontSize: '13px', color: 'var(--nv-text-secondary)', lineHeight: '1.5' }}>
                            Everyone at {sub.company_name}: portal users, contacts without a login, and the directory contact. Set who sees all company jobs vs. only jobs they're assigned to, and who may submit billing. Nothing here sends email except the Email button, which lets you tick exactly who receives it.
                          </p>
                          <CompanyPeoplePanel companyId={companyFor(sub)?.id || null} companyName={sub.company_name} contactEmail={sub.email} onChanged={refreshSubProfiles} />
                        </div>

                        <div style={{ marginTop: '1rem' }}>
                          {sub.status === 'pending' && (
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button onClick={() => updateDirStatus(sub.id, 'approved')} style={s.btnSm('green')}>Approve</button>
                              <button onClick={() => deleteDirEntry(sub.id)} style={s.btnSm('red')}>Delete application</button>
                            </div>
                          )}
                          {sub.status === 'approved' && (
                            <button onClick={() => deleteDirEntry(sub.id)} style={s.btnSm('red')}>Delete from directory</button>
                          )}
                          {sub.status === 'rejected' && (
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button onClick={() => updateDirStatus(sub.id, 'approved')} style={s.btnSm('green')}>Re-approve</button>
                              <button className="nv-del" onClick={() => deleteDirEntry(sub.id)} style={s.btnSm('gray')}>Delete</button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}

            {/* ── UNMATCHED PORTAL USERS ── */}
            {activeTab === 'directory' && (() => {
              const matchedIds = new Set()
              directory.forEach(sub => {
                const co = companyFor(sub)
                const nameKey = sub.company_name?.toLowerCase().trim()
                subProfiles.forEach(p => {
                  if ((co && p.company_id === co.id) || (nameKey && p.company_name?.toLowerCase().trim() === nameKey)) matchedIds.add(p.id)
                })
              })
              const unmatched = subProfiles.filter(p => !matchedIds.has(p.id))
              if (unmatched.length === 0) return null
              return (
                <div style={{ margin: '2rem 0', background: 'var(--nv-yellow-bg)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '10px', overflow: 'hidden' }}>
                  <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--nv-st-pending-bd)', display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span style={{ fontSize: '16px' }}>⚠</span>
                    <div>
                      <p style={{ margin: 0, fontSize: '14px', fontWeight: '800', color: 'var(--nv-yellow)' }}>
                        {unmatched.length} portal user{unmatched.length > 1 ? 's' : ''} not linked to any company
                      </p>
                      <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--nv-yellow)' }}>
                        These accounts exist but won't appear under any company until reassigned. Edit each one and pick the correct company.
                      </p>
                    </div>
                  </div>
                  {unmatched.map((m, idx) => {
                    const isEditing = editingSubUser?.id === m.id
                    const isActioning = subUserActionLoading === m.id
                    const isRegistered = !!m.last_sign_in_at
                    const isLast = idx === unmatched.length - 1
                    if (isEditing) {
                      return (
                        <div key={m.id} style={{ padding: '16px 18px', borderBottom: isLast ? 'none' : '1px solid var(--nv-st-pending-bd)', background: 'var(--nv-tint-amber)' }}>
                          <p style={{ margin: '0 0 12px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-yellow)' }}>Edit User — assign to a company to restore visibility</p>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                            <div>
                              <p style={{ margin: '0 0 5px', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)' }}>Full Name</p>
                              <input style={{ ...s.input, width: '100%', padding: '8px 10px', fontSize: '14px', boxSizing: 'border-box' }}
                                value={editingSubUser.full_name || ''}
                                onChange={e => setEditingSubUser(prev => ({ ...prev, full_name: e.target.value }))} />
                            </div>
                            <div>
                              <p style={{ margin: '0 0 5px', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)' }}>Role</p>
                              <select style={{ ...s.input, width: '100%', padding: '8px 10px', fontSize: '14px', boxSizing: 'border-box' }}
                                value={editingSubUser.role || 'subcontractor'}
                                onChange={e => setEditingSubUser(prev => ({ ...prev, role: e.target.value }))}>
                                <option value="sub_estimator">Estimator</option>
                                <option value="sub_pm">Project Manager</option>
                                <option value="sub_admin">Admin</option>
                                <option value="subcontractor">Subcontractor</option>
                              </select>
                            </div>
                          </div>
                          <div style={{ marginBottom: '14px' }}>
                            <p style={{ margin: '0 0 5px', fontSize: '12px', fontWeight: '800', color: 'var(--nv-orange-text)' }}>Company ⚠ not linked — select to fix</p>
                            <select style={{ ...s.input, width: '100%', padding: '8px 10px', fontSize: '14px', boxSizing: 'border-box', borderColor: 'var(--nv-st-pending-bd)' }}
                              value={editingSubUser.company_id || ''}
                              onChange={e => {
                                const co = companiesData.find(c => c.id === e.target.value)
                                setEditingSubUser(prev => ({ ...prev, company_id: e.target.value || null, company_name: co?.name || prev.company_name }))
                              }}>
                              <option value="">— No company assigned —</option>
                              {companiesData.map(co => <option key={co.id} value={co.id}>{co.name}</option>)}
                            </select>
                          </div>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button style={{ ...s.btnSm('orange'), opacity: isActioning ? 0.6 : 1 }} disabled={isActioning} onClick={saveSubUserEdit}>
                              {isActioning ? 'Saving…' : 'Save & Restore'}
                            </button>
                            <button style={s.btnSm('gray')} onClick={() => setEditingSubUser(null)}>Cancel</button>
                          </div>
                        </div>
                      )
                    }
                    return (
                      <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: '14px', padding: '13px 18px', borderBottom: isLast ? 'none' : '1px solid var(--nv-st-pending-bd)', opacity: isActioning ? 0.5 : 1 }}>
                        <div style={{ width: '44px', height: '44px', borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: '700', background: 'var(--nv-tint-amber)', border: '2px solid var(--nv-st-pending-bd)', color: 'var(--nv-yellow)' }}>
                          {(m.full_name || m.invite_email || '?').split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?'}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)', marginBottom: '2px' }}>{m.full_name || m.invite_email}</div>
                          <div style={{ fontSize: '13px', color: 'var(--nv-yellow)' }}>
                            {m.invite_email}{m.company_name ? ` · ${m.company_name} (unlinked)` : ' · no company assigned'}
                          </div>
                          <div style={{ fontSize: '12px', color: 'var(--nv-yellow)', marginTop: '2px' }}>
                            {isRegistered ? `Last seen ${new Date(m.last_sign_in_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Never logged in'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                          <button title={isRegistered ? 'Send password reset' : 'Resend invite'}
                            style={{ padding: '5px 9px', background: 'transparent', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '6px', color: 'var(--nv-yellow)', cursor: 'pointer', fontSize: '12px', fontWeight: '500' }}
                            disabled={isActioning}
                            onClick={() => resendSubInvite(m.id, m.invite_email, m.company_id, m.company_name)}>
                            {isRegistered ? '↩ Reset PW' : '↩ Resend'}
                          </button>
                          <button title="Edit and reassign company" disabled={isActioning}
                            style={{ padding: '5px 9px', background: '#e8590c', border: 'none', borderRadius: '6px', color: '#fff', cursor: 'pointer', fontSize: '12px', fontWeight: '700' }}
                            onClick={() => setEditingSubUser({ id: m.id, full_name: m.full_name || '', phone: m.phone || '', invite_email: m.invite_email || '', role: m.role || 'subcontractor', company_name: m.company_name || '', company_id: m.company_id || null })}>
                            Fix →
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })()}

            {/* ── MERGE ACCOUNTS ── */}
            {activeTab === 'directory' && (() => {
              const doMerge = async () => {
                if (!mergePersonA || !mergePersonB) return
                if (mergePersonA.company_id === mergePersonB.company_id) { setMergeResult({ error: 'These accounts are already on the same company.' }); return }
                if (!confirm(`Merge "${mergePersonB.company_name}" into "${mergePersonA.company_name}"? This cannot be undone.`)) return
                setMergingCompanies(true)
                setMergeResult(null)
                const keepId = mergeKeep === 'a' ? mergePersonA.company_id : mergePersonB.company_id
                const removeId = mergeKeep === 'a' ? mergePersonB.company_id : mergePersonA.company_id
                const res = await authFetch('/api/merge-companies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keep_company_id: keepId, remove_company_id: removeId }) })
                const data = await res.json().catch(() => ({}))
                setMergingCompanies(false)
                if (!res.ok || data.error) { setMergeResult({ error: data.error || `Merge failed (${res.status})` }); return }
                const plural = (n, w) => `${n} ${w}${n !== 1 ? 's' : ''}`
                setMergeResult({ ok: true, msg: `Done — moved to "${data.kept}": ${plural(data.profiles_moved, 'account')}, ${plural(data.contacts_moved, 'contact')}${data.contacts_skipped_dup_email ? ` (${data.contacts_skipped_dup_email} duplicate email${data.contacts_skipped_dup_email !== 1 ? 's' : ''} dropped)` : ''}, ${plural(data.assignments_moved, 'job assignment')}${data.assignments_folded ? ` (${data.assignments_folded} merged into existing)` : ''}, ${plural(data.contracts_moved, 'contract')}` })
                setMergePersonA(null); setMergePersonB(null); setMergeSearchA(''); setMergeSearchB(''); setMergeKeep('a')
                refreshSubProfiles()
              }
              const filteredA = subProfiles.filter(p => !mergePersonA && mergeSearchA.length > 1 && (p.full_name?.toLowerCase().includes(mergeSearchA.toLowerCase()) || p.invite_email?.toLowerCase().includes(mergeSearchA.toLowerCase()) || p.company_name?.toLowerCase().includes(mergeSearchA.toLowerCase())))
              const filteredB = subProfiles.filter(p => !mergePersonB && mergeSearchB.length > 1 && (p.full_name?.toLowerCase().includes(mergeSearchB.toLowerCase()) || p.invite_email?.toLowerCase().includes(mergeSearchB.toLowerCase()) || p.company_name?.toLowerCase().includes(mergeSearchB.toLowerCase())))
              return (
                <div style={{ marginTop: '3rem', borderTop: '1px solid var(--nv-border)', paddingTop: '2rem' }}>
                  <h3 style={{ margin: '0 0 4px', fontSize: '14px', fontWeight: '800', color: 'var(--nv-text-primary)' }}>Merge Sub Accounts</h3>
                  <p style={{ margin: '0 0 1.5rem', fontSize: '14px', color: 'var(--nv-text-secondary)' }}>Use this when two people from the same company were invited separately and need to share contracts and billing.</p>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                    {[
                      { label: 'Person A', search: mergeSearchA, setSearch: setMergeSearchA, person: mergePersonA, setPerson: setMergePersonA, filtered: filteredA, key: 'a' },
                      { label: 'Person B', search: mergeSearchB, setSearch: setMergeSearchB, person: mergePersonB, setPerson: setMergePersonB, filtered: filteredB, key: 'b' },
                    ].map(({ label, search, setSearch, person, setPerson, filtered, key }) => (
                      <div key={key}>
                        <p style={{ margin: '0 0 6px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase' }}>{label}</p>
                        {person ? (
                          <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                              <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{person.full_name || person.invite_email}</div>
                              <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '2px' }}>{person.company_name} · {person.invite_email}</div>
                            </div>
                            <button onClick={() => { setPerson(null); setSearch('') }} style={{ background: 'none', border: 'none', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '18px' }}>×</button>
                          </div>
                        ) : (
                          <div style={{ position: 'relative' }}>
                            <input
                              value={search}
                              onChange={e => setSearch(e.target.value)}
                              placeholder="Search by name, email, or company…"
                              style={s.input}
                            />
                            {filtered.length > 0 && (
                              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '0 0 8px 8px', zIndex: 10, maxHeight: '200px', overflowY: 'auto' }}>
                                {filtered.slice(0, 8).map(p => (
                                  <div key={p.id} onClick={() => { setPerson(p); setSearch(p.full_name || p.invite_email) }} style={{ padding: '10px 14px', cursor: 'pointer', borderBottom: '1px solid var(--nv-border)' }}
                                    onMouseEnter={e => e.currentTarget.style.background = 'var(--nv-border)'}
                                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                                  >
                                    <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>{p.full_name || '(no name)'}</div>
                                    <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{p.company_name} · {p.invite_email}</div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {mergePersonA && mergePersonB && mergePersonA.company_id !== mergePersonB.company_id && (
                    <div style={{ marginTop: '1.5rem', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '10px', padding: '1.25rem' }}>
                      <p style={{ margin: '0 0 10px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Which company name to keep?</p>
                      {[
                        { val: 'a', name: mergePersonA.company_name, sub: `Keep this — move ${mergePersonB.company_name} into it` },
                        { val: 'b', name: mergePersonB.company_name, sub: `Keep this — move ${mergePersonA.company_name} into it` },
                      ].map(opt => (
                        <label key={opt.val} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', borderRadius: '7px', background: mergeKeep === opt.val ? 'var(--nv-surface-inset)' : 'transparent', cursor: 'pointer', marginBottom: '4px' }}>
                          <input type="radio" name="mergeKeep" value={opt.val} checked={mergeKeep === opt.val} onChange={() => setMergeKeep(opt.val)} style={{ accentColor: '#e8590c' }} />
                          <div>
                            <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{opt.name}</div>
                            <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{opt.sub}</div>
                          </div>
                        </label>
                      ))}
                      <button onClick={doMerge} disabled={mergingCompanies} style={{ ...s.btn, marginTop: '1rem' }}>
                        {mergingCompanies ? 'Merging…' : 'Merge Accounts'}
                      </button>
                    </div>
                  )}

                  {mergePersonA && mergePersonB && mergePersonA.company_id === mergePersonB.company_id && (
                    <p style={{ marginTop: '1rem', fontSize: '14px', color: 'var(--nv-green)' }}>These accounts are already on the same company.</p>
                  )}

                  {mergeResult && (
                    <p style={{ marginTop: '1rem', fontSize: '14px', color: mergeResult.error ? 'var(--nv-red)' : 'var(--nv-green)', fontWeight: '600' }}>
                      {mergeResult.error || mergeResult.msg}
                    </p>
                  )}
                </div>
              )
            })()}

            {/* ── CALENDAR ── */}
            {(activeTab === 'calendar' || activeTab === 'overview') && (() => {
              const { year, month } = calMonth
              const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December']
              const firstDay = new Date(year, month, 1).getDay()
              const daysInMonth = new Date(year, month + 1, 0).getDate()
              const cells = []
              for (let i = 0; i < firstDay; i++) cells.push(null)
              for (let d = 1; d <= daysInMonth; d++) cells.push(d)
              while (cells.length % 7 !== 0) cells.push(null)

              // Build per-day maps for sub and owner billing events
              const subByDay = {}
              const ownerByDay = {}
              const addDay = (map, day, job) => { if (!map[day]) map[day] = []; map[day].push(job) }

              const computeEvents = (jobs, getFreq, getDue, getAnchor, getStart, map) => {
                for (const j of jobs) {
                  const freq = getFreq(j) || 'monthly'
                  const due = getDue(j)
                  const start = getStart(j) ? new Date(getStart(j)) : null
                  if (due === null || due === undefined || due === '') continue
                  if (freq === 'monthly') {
                    const d = parseInt(due)
                    if (d >= 1 && d <= daysInMonth) {
                      const cellDate = new Date(year, month, d)
                      if (!start || start <= cellDate) addDay(map, d, j)
                    }
                  } else if (freq === 'weekly') {
                    const dow = parseInt(due)
                    if (!isNaN(dow)) for (let d = 1; d <= daysInMonth; d++) {
                      const cellDate = new Date(year, month, d)
                      if (cellDate.getDay() === dow && (!start || start <= cellDate)) addDay(map, d, j)
                    }
                  } else if (freq === 'biweekly') {
                    const dow = parseInt(due)
                    const anchor = getAnchor(j) ? new Date(getAnchor(j)) : null
                    if (!isNaN(dow) && anchor) for (let d = 1; d <= daysInMonth; d++) {
                      const cellDate = new Date(year, month, d)
                      const diff = Math.round((cellDate - anchor) / 86400000)
                      if (cellDate.getDay() === dow && diff % 14 === 0 && (!start || start <= cellDate)) addDay(map, d, j)
                    }
                  }
                }
              }

              const activeJobs = nonPreviewJobs.filter(isActiveStatusJob)
              computeEvents(activeJobs, j => j.sub_billing_frequency, j => j.sub_billing_due, j => j.sub_billing_anchor, j => j.sub_billing_start, subByDay)
              computeEvents(activeJobs, j => j.owner_billing_frequency, j => j.owner_billing_due, j => j.owner_billing_anchor, j => j.owner_billing_start, ownerByDay)

              // Bid due dates
              const bidByDay = {}
              for (const pkg of bidPackages.filter(p => p.due_date && p.status === 'open')) {
                const d = new Date(pkg.due_date + 'T00:00:00')
                if (d.getFullYear() === year && d.getMonth() === month) {
                  const day = d.getDate()
                  if (!bidByDay[day]) bidByDay[day] = []
                  bidByDay[day].push(pkg)
                }
              }

              const hasAny = activeJobs.some(j => j.sub_billing_due || j.owner_billing_due) || Object.keys(bidByDay).length > 0

              return (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
                    <button style={s.btnSm('gray')} onClick={() => setCalMonth(m => { const d = new Date(m.year, m.month - 1, 1); return { year: d.getFullYear(), month: d.getMonth() } })}>‹ Prev</button>
                    <span style={{ fontWeight: '700', fontSize: '15px', color: 'var(--nv-text-primary)' }}>{monthNames[month]} {year}</span>
                    <button style={s.btnSm('gray')} onClick={() => setCalMonth(m => { const d = new Date(m.year, m.month + 1, 1); return { year: d.getFullYear(), month: d.getMonth() } })}>Next ›</button>
                  </div>
                  <div style={{ display: 'flex', gap: '16px', marginBottom: '1rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><div style={{ width: '12px', height: '12px', borderRadius: '3px', background: 'var(--nv-blue-bg)', border: '1px solid var(--nv-blue-border)' }} /><span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Sub billing due</span></div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><div style={{ width: '12px', height: '12px', borderRadius: '3px', background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)' }} /><span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Owner billing due</span></div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><div style={{ width: '12px', height: '12px', borderRadius: '3px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)' }} /><span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Bid deadline</span></div>
                  </div>
                  <div className="nv-dash-cal-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0, background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', overflow: 'hidden' }}>
                    {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => (
                      <div key={d} className="nv-dash-cal-head" style={{ textAlign: 'center', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)', padding: '8px 0', borderBottom: '1px solid var(--nv-border)' }}>{d}</div>
                    ))}
                    {cells.map((day, i) => {
                      const subJobs = day ? (subByDay[day] || []) : []
                      const ownerJobs = day ? (ownerByDay[day] || []) : []
                      const bidsDue = day ? (bidByDay[day] || []) : []
                      const isToday = day && new Date().getFullYear() === year && new Date().getMonth() === month && new Date().getDate() === day
                      // Hairlines on the right / bottom only; the outer container closes the last column and row.
                      const todayLine = '1px solid var(--nv-orange)'
                      const hairline = '1px solid var(--nv-border)'
                      return (
                        <div key={i} className="nv-dash-cal-cell" style={{ background: day ? 'var(--nv-surface)' : 'transparent', borderTop: isToday ? todayLine : 'none', borderLeft: isToday ? todayLine : 'none', borderRight: isToday ? todayLine : i % 7 === 6 ? 'none' : hairline, borderBottom: isToday ? todayLine : i >= cells.length - 7 ? 'none' : hairline }}>
                          {day && <div style={{ fontSize: '13px', fontWeight: isToday ? '700' : '400', color: isToday ? 'var(--nv-orange-text)' : 'var(--nv-text-primary)', marginBottom: '4px' }}>{day}</div>}
                          {subJobs.map(j => (
                            <div key={j.id} className="nv-dash-cal-chip" title={'#' + j.job_number + ' Sub'} onClick={() => router.push(jobHref(j))} style={{ background: 'var(--nv-blue-bg)', border: '1px solid var(--nv-blue-border)', borderRadius: '4px', marginBottom: '3px', fontSize: '12px', color: 'var(--nv-blue)', cursor: 'pointer', lineHeight: '1.3', fontWeight: '600' }}>
                              #{j.job_number} Sub
                            </div>
                          ))}
                          {ownerJobs.map(j => (
                            <div key={j.id} className="nv-dash-cal-chip" title={'#' + j.job_number + ' Owner'} onClick={() => router.push(jobHref(j))} style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '4px', marginBottom: '3px', fontSize: '12px', color: 'var(--nv-green)', cursor: 'pointer', lineHeight: '1.3', fontWeight: '600' }}>
                              #{j.job_number} Owner
                            </div>
                          ))}
                          {bidsDue.map(p => (
                            <div key={p.id} className="nv-dash-cal-chip" title={p.title} onClick={() => { setActiveTab('estimator'); setEstimatorInnerTab('bids') }} style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '4px', marginBottom: '3px', fontSize: '12px', color: 'var(--nv-text-primary)', cursor: 'pointer', lineHeight: '1.3', fontWeight: '600' }}>
                              {p.title}
                            </div>
                          ))}
                        </div>
                      )
                    })}
                  </div>
                  {!hasAny && <div style={s.emptyMsg}>No active jobs with billing dates set. Add billing due dates when creating or editing a job.</div>}
                </div>
              )
            })()}

            {/* ── JOBS ── */}
            {activeTab === 'jobs' && (
              <>
                <div style={s.filterRow} className="rx-actions">
                  <input className="rx-full-sm nv-dash-jobs-search" style={{ ...s.filterInput, flex: 1 }} value={jobSearch} onChange={e => setJobSearch(e.target.value)} placeholder="Search by name, number, or location…" />
                  <select style={{ ...s.filterSelect, flexShrink: 0 }} value={jobSort} onChange={e => setJobSort(e.target.value)}>
                    <option value="name">Sort: Name</option>
                    <option value="contract">Sort: Contract ↓</option>
                    <option value="start">Sort: Start Date ↓</option>
                  </select>
                  <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                    {[['grid', 'Grid'], ['list', 'List']].map(([m, label]) => (
                      <button key={m} onClick={() => { setViewMode(m); try { localStorage.setItem('nvc_proj_view', m) } catch {} }} style={filterChipStyle(viewMode === m)}>{label}</button>
                    ))}
                  </div>
                </div>
                <div className="rx-actions" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button onClick={() => { setShowCompletedJobs(false); setShowStarredJobs(false) }} style={filterChipStyle(!showCompletedJobs && !showStarredJobs)}>Active</button>
                    <button onClick={() => { setShowCompletedJobs(false); setShowStarredJobs(true) }} style={filterChipStyle(showStarredJobs)}>★ Starred ({[...starredJobIds].filter(sid => nonPreviewJobs.some(j => j.id === sid && !isResidentialJob(j))).length})</button>
                    <button onClick={() => { setShowCompletedJobs(true); setShowStarredJobs(false) }} style={filterChipStyle(showCompletedJobs)}>Completed / archived ({nonPreviewJobs.filter(j => !isResidentialJob(j) && inCompletedJobList(j)).length})</button>
                  </div>
                  {!showCompletedJobs && <button style={s.btnSm('orange')} onClick={() => { const opening = !showNewJobForm; setShowNewJobForm(opening); setNewJob({ job_number: '', project_name: '', start_date: '', nv_role: 'gc', sub_billing_start: '', sub_billing_frequency: 'monthly', sub_billing_due: '', sub_billing_anchor: '', owner_billing_start: '', owner_billing_frequency: 'monthly', owner_billing_due: '', owner_billing_anchor: '' }); setJobMsg(''); if (opening) jobNums.seed('newJob', 'commercial', setNewJob) }}>
                    {showNewJobForm ? 'Cancel' : '+ New job'}
                  </button>}
                </div>

                {showNewJobForm && (
                  <div style={{ ...s.formBox, marginBottom: '1.25rem' }}>
                    <p style={s.formTitle}>New job</p>
                    <form onSubmit={addJob}>
                      <div style={{ marginBottom: '14px' }}>
                        <label style={s.label}>NV role on this job</label>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          {[{ v: 'gc', label: 'General Contractor' }, { v: 'sub', label: 'Subcontractor' }].map(({ v, label }) => (
                            <button key={v} type="button" onClick={() => setNewJob(j => ({ ...j, nv_role: v }))} style={{ padding: '8px 18px', borderRadius: '6px', border: `1px solid ${(newJob.nv_role || 'gc') === v ? 'var(--nv-orange)' : 'var(--nv-border-strong)'}`, background: (newJob.nv_role || 'gc') === v ? '#fff7ed' : 'var(--nv-surface)', color: (newJob.nv_role || 'gc') === v ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)', fontSize: '14px', fontWeight: '600', cursor: 'pointer' }}>
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Job number</label><input style={s.input} value={newJob.job_number} onChange={e => setNewJob(j => ({ ...j, job_number: e.target.value }))} required placeholder="7469" autoFocus /><JobNumberHint jn={jobNums} value={newJob.job_number} /></div>
                        <div><label style={s.label}>Project name</label><input style={s.input} value={newJob.project_name} onChange={e => setNewJob(j => ({ ...j, project_name: e.target.value }))} required placeholder="Braum's Lubbock" /></div>
                      </div>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Job start date</label><input style={s.input} type="date" value={newJob.start_date} onChange={e => setNewJob(j => ({ ...j, start_date: e.target.value }))} /></div>
                      </div>
                      <div style={{ marginBottom: '12px' }}>
                        <label style={s.label}>PM contact (for sub emails)</label>
                        <select style={s.input} value={newJob.pm_email} onChange={e => setNewJob(j => ({ ...j, pm_email: e.target.value }))}>
                          <option value="">— Select PM —</option>
                          {teamMembers.filter(m => m.role === 'principal' || m.role === 'pm' || m.role === 'apm').map(m => (
                            <option key={m.id} value={m.email}>{m.full_name || m.email} ({roleLabel(m.role).toUpperCase()})</option>
                          ))}
                        </select>
                      </div>
                      {(newJob.nv_role || 'gc') === 'gc' && (
                        <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '12px', marginBottom: '12px' }}>
                          <p style={{ margin: '0 0 10px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Subcontractor billing</p>
                          <div style={{ ...s.grid2, marginBottom: '10px' }} className="rx-grid-2">
                            <div><label style={s.label}>Billing start date</label><input style={s.input} type="date" value={newJob.sub_billing_start} onChange={e => setNewJob(j => ({ ...j, sub_billing_start: e.target.value }))} /></div>
                            <div><label style={s.label}>Frequency</label>
                              <select style={s.input} value={newJob.sub_billing_frequency} onChange={e => setNewJob(j => ({ ...j, sub_billing_frequency: e.target.value, sub_billing_due: '', sub_billing_anchor: '' }))}>
                                <option value="monthly">Monthly</option>
                                <option value="weekly">Weekly</option>
                                <option value="biweekly">Bi-weekly</option>
                              </select>
                            </div>
                          </div>
                          <div style={s.grid2} className="rx-grid-2">
                            {newJob.sub_billing_frequency === 'monthly'
                              ? <div><label style={s.label}>Due day of month</label><input style={s.input} type="number" min="1" max="28" value={newJob.sub_billing_due} onChange={e => setNewJob(j => ({ ...j, sub_billing_due: e.target.value }))} placeholder="e.g. 25" /></div>
                              : <div><label style={s.label}>Due day of week</label>
                                  <select style={s.input} value={newJob.sub_billing_due} onChange={e => setNewJob(j => ({ ...j, sub_billing_due: e.target.value }))}>
                                    <option value="">Select...</option>
                                    {['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((d, i) => <option key={i} value={i}>{d}</option>)}
                                  </select>
                                </div>
                            }
                            {newJob.sub_billing_frequency === 'biweekly' && <div><label style={s.label}>Anchor date</label><input style={s.input} type="date" value={newJob.sub_billing_anchor} onChange={e => setNewJob(j => ({ ...j, sub_billing_anchor: e.target.value }))} /></div>}
                          </div>
                        </div>
                      )}
                      <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '12px', marginBottom: '12px' }}>
                        <p style={{ margin: '0 0 10px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase' }}>{(newJob.nv_role || 'gc') === 'sub' ? 'Our billing to GC' : 'Prime contract (owner) billing'}</p>
                        <div style={{ ...s.grid2, marginBottom: '10px' }} className="rx-grid-2">
                          <div><label style={s.label}>Billing start date</label><input style={s.input} type="date" value={newJob.owner_billing_start} onChange={e => setNewJob(j => ({ ...j, owner_billing_start: e.target.value }))} /></div>
                          <div><label style={s.label}>Frequency</label>
                            <select style={s.input} value={newJob.owner_billing_frequency} onChange={e => setNewJob(j => ({ ...j, owner_billing_frequency: e.target.value, owner_billing_due: '', owner_billing_anchor: '' }))}>
                              <option value="monthly">Monthly</option>
                              <option value="weekly">Weekly</option>
                              <option value="biweekly">Bi-weekly</option>
                            </select>
                          </div>
                        </div>
                        <div style={s.grid2} className="rx-grid-2">
                          {newJob.owner_billing_frequency === 'monthly'
                            ? <div><label style={s.label}>Due day of month</label><input style={s.input} type="number" min="1" max="28" value={newJob.owner_billing_due} onChange={e => setNewJob(j => ({ ...j, owner_billing_due: e.target.value }))} placeholder="e.g. 1" /></div>
                            : <div><label style={s.label}>Due day of week</label>
                                <select style={s.input} value={newJob.owner_billing_due} onChange={e => setNewJob(j => ({ ...j, owner_billing_due: e.target.value }))}>
                                  <option value="">Select...</option>
                                  {['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((d, i) => <option key={i} value={i}>{d}</option>)}
                                </select>
                              </div>
                          }
                          {newJob.owner_billing_frequency === 'biweekly' && <div><label style={s.label}>Anchor date</label><input style={s.input} type="date" value={newJob.owner_billing_anchor} onChange={e => setNewJob(j => ({ ...j, owner_billing_anchor: e.target.value }))} /></div>}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <button type="submit" style={s.btn}>Create & open job</button>
                        {jobMsg && <span style={s.successInline}>{jobMsg}</span>}
                      </div>
                    </form>
                  </div>
                )}

                {!showCompletedJobs && !showStarredJobs && (() => {
                  const activeCommercial = nonPreviewJobs.filter(j => !isResidentialJob(j) && inActiveJobList(j))
                  const gcTotal = activeCommercial.filter(j => j.nv_role !== 'sub').reduce((a, j) => a + (parseFloat(j.adjusted_contract_value || j.contract_value) || 0), 0)
                  const subTotal = activeCommercial.filter(j => j.nv_role === 'sub').reduce((a, j) => a + (parseFloat(j.adjusted_contract_value || j.contract_value) || 0), 0)
                  const activeContractTotal = gcTotal + subTotal
                  const billedTotal = activeCommercial.reduce((a, j) => a + (billedByJob[j.id] || 0), 0)
                  if (activeContractTotal === 0) return null
                  return (
                    <div style={s.jobsStrip}>
                      <div>
                        <div style={s.jobsStripLabel}>Active contract sum</div>
                        <div style={s.jobsStripValue(null, true)}>{fmtMoney(activeContractTotal)}</div>
                      </div>
                      {gcTotal > 0 && <div>
                        <div style={s.jobsStripLabel}>GC contracts</div>
                        <div style={s.jobsStripValue()}>{fmtMoney(gcTotal)}</div>
                      </div>}
                      {subTotal > 0 && <div>
                        <div style={s.jobsStripLabel}>Sub contracts</div>
                        <div style={s.jobsStripValue()}>{fmtMoney(subTotal)}</div>
                      </div>}
                      {billedTotal > 0 && <div>
                        <div style={s.jobsStripLabel}>Sub-billed (approved)</div>
                        <div style={s.jobsStripValue()}>{fmtMoney(billedTotal)}</div>
                      </div>}
                      <div style={{ marginLeft: 'auto' }}>
                        <div style={s.jobsStripLabel}>In progress</div>
                        <div style={s.jobsStripValue()}>{activeCommercial.length}</div>
                      </div>
                    </div>
                  )
                })()}

                {(() => {
                  const visibleJobs = nonPreviewJobs.filter(j => {
                    if (isResidentialJob(j)) return false
                    if (showStarredJobs) return starredJobIds.has(j.id)
                    if (!(showCompletedJobs ? inCompletedJobList(j) : inActiveJobList(j))) return false
                    if (jobSearch) {
                      const q = jobSearch.toLowerCase().trim()
                      return (j.project_name || '').toLowerCase().includes(q) || String(j.job_number || '').toLowerCase().includes(q) || (j.location || '').toLowerCase().includes(q)
                    }
                    return true
                  }).sort((a, b) => {
                    if (jobSort === 'contract') return (parseFloat(b.adjusted_contract_value || b.contract_value) || 0) - (parseFloat(a.adjusted_contract_value || a.contract_value) || 0)
                    if (jobSort === 'start') return (b.start_date || '').localeCompare(a.start_date || '')
                    return (a.project_name || '').localeCompare(b.project_name || '')
                  })
                  if (jobsLoadError) return <div style={{ ...s.emptyMsg, color: 'var(--nv-red)' }}>Could not load jobs: {jobsLoadError}. Refresh to try again.</div>
                  if (visibleJobs.length === 0) return <div style={s.emptyMsg}>{jobSearch ? `No jobs match "${jobSearch}".` : showStarredJobs ? 'No starred commercial jobs. Click ☆ on any job to star it.' : showCompletedJobs ? 'No completed jobs.' : 'No active commercial jobs.'}</div>
                  const teamByEmail = teamMembers.reduce((m, t) => { m[t.email] = t; return m }, {})
                  if (viewMode === 'grid') return (
                    <div className="nv-project-grid nv-dash-jobs-grid">
                      {visibleJobs.map(j => {
                        const billed = billedByJob[j.id] || 0
                        const contract = parseFloat(j.adjusted_contract_value || j.contract_value || 0)
                        const pct = contract > 0 ? Math.min(110, (billed / contract) * 100) : 0
                        const over = pct > 100
                        const isStarred = starredJobIds.has(j.id)
                        const pmFirst = teamByEmail[j.pm_email]?.full_name?.split(' ')[0] || null
                        const pendingCount = pendingByJob[j.id] || 0
                        const completion = jobCompletionFlag(j)
                        return (
                          <div key={j.id} className="nv-project-card" style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', boxShadow: 'none', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                            <div style={{ position: 'relative', paddingBottom: '58%', background: 'var(--nv-surface-inset)', overflow: 'hidden', flexShrink: 0 }}>
                              {coverUrls[j.id]
                                ? <img src={coverUrls[j.id]} alt="" loading="lazy" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                                : <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                    <span style={{ fontSize: '15px', fontWeight: '600', color: 'var(--nv-text-disabled)', fontVariantNumeric: 'tabular-nums' }}>#{j.job_number}</span>
                                    <button onClick={e => { e.stopPropagation(); openCoverPicker(j) }} style={{ fontSize: '12px', color: 'var(--nv-text-tertiary)', background: 'none', border: '1px solid var(--nv-border)', borderRadius: CHIP_RADIUS, padding: '3px 10px', cursor: 'pointer' }}>+ Add cover</button>
                                  </div>
                              }
                              <button onClick={e => { e.stopPropagation(); toggleStar(j.id) }} style={{ position: 'absolute', top: '6px', right: '8px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '16px', lineHeight: 1, padding: '2px', color: coverUrls[j.id] ? (isStarred ? '#fff' : 'rgba(255,255,255,0.75)') : (isStarred ? 'var(--nv-text-primary)' : 'var(--nv-text-tertiary)'), textShadow: coverUrls[j.id] ? '0 1px 2px rgba(0,0,0,0.4)' : 'none' }} title={isStarred ? 'Unstar' : 'Star'}>{isStarred ? '★' : '☆'}</button>
                              {coverUrls[j.id] && <button onClick={e => { e.stopPropagation(); openCoverPicker(j) }} style={{ position: 'absolute', bottom: '7px', right: '8px', background: 'rgba(0,0,0,0.38)', border: 'none', borderRadius: '4px', padding: '2px 8px', fontSize: '12px', color: 'rgba(255,255,255,0.88)', cursor: 'pointer', letterSpacing: '0.2px' }}>Change cover</button>}
                            </div>
                            <div onClick={() => router.push(jobHref(j))} style={{ padding: '12px 14px', flex: 1, cursor: 'pointer' }}>
                              <div style={{ fontSize: '13px', color: 'var(--nv-text-tertiary)', marginBottom: '2px', fontVariantNumeric: 'tabular-nums' }}>#{j.job_number}</div>
                              <p style={{ margin: '0 0 3px', fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)', lineHeight: '1.3', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{j.project_name}</p>
                              {j.location && <p style={{ margin: '0 0 8px', fontSize: '13px', color: 'var(--nv-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{j.location}</p>}
                              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                                <span style={s.jobBadge(j.archived ? 'archived' : j.status)}>{j.archived ? 'Archived' : sentenceLabel(j.status)}</span>
                                {j.nv_role === 'sub' && <span style={chipStyle('neutral')}>Sub</span>}
                                {pendingCount > 0 && <span style={chipStyle('warning')}>{pendingCount} pending</span>}
                                {completion && <span title="Current contract completion (original + approved CO days)" style={completionBadgeStyle(completion)}>{completion.label}</span>}
                              </div>
                              {pmFirst && <div style={{ marginTop: '6px', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>PM: {pmFirst}</div>}
                              {contract > 0 && (
                                <div style={{ marginTop: '10px' }}>
                                  <div style={{ display: 'flex', gap: '1.25rem', alignItems: 'flex-end' }} className="nv-dash-job-figs">
                                    <div>
                                      <div style={s.jobsFigLabel}>{j.nv_role === 'sub' ? 'Our contract' : 'Contract'}</div>
                                      <div style={s.jobsFigValue()}>{fmtMoney(contract)}</div>
                                    </div>
                                    {j.nv_role !== 'sub' && <div>
                                      <div style={s.jobsFigLabel}>Billed</div>
                                      <div style={s.jobsFigValue(over ? '#dc2626' : null)}>{fmtMoney(billed)}</div>
                                    </div>}
                                    {j.nv_role !== 'sub' && <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
                                      <div style={s.jobsFigLabel}>Sub-billed (approved)</div>
                                      <div style={s.jobsFigValue(over ? '#dc2626' : null)}>{pct.toFixed(0)}%{over ? ' · over' : ''}</div>
                                    </div>}
                                  </div>
                                  {j.nv_role !== 'sub' && <div style={s.jobsTrack}><div style={s.jobsTrackFill(pct, over)} /></div>}
                                </div>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )
                  return (
                    <div className="rx-scroll-x">
                      <table style={s.jobsTable}>
                        <thead>
                          <tr>
                            <th style={s.jobsTh()}>Job</th>
                            <th style={s.jobsTh()}>Location</th>
                            <th style={s.jobsTh()}>PM</th>
                            <th style={s.jobsTh()}>Status</th>
                            <th style={s.jobsTh('right')}>Contract</th>
                            <th style={s.jobsTh('right')}>Billed</th>
                            <th style={s.jobsTh('right')}>%</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleJobs.map(j => {
                            const billed = billedByJob[j.id] || 0
                            const contract = parseFloat(j.adjusted_contract_value || j.contract_value || 0)
                            const pct = contract > 0 ? Math.min(110, (billed / contract) * 100) : 0
                            const over = pct > 100
                            const isStarred = starredJobIds.has(j.id)
                            const pmFirst = teamByEmail[j.pm_email]?.full_name?.split(' ')[0] || null
                            const pendingCount = pendingByJob[j.id] || 0
                            const completion = jobCompletionFlag(j)
                            const isSub = j.nv_role === 'sub'
                            return (
                              <tr key={j.id} onClick={() => router.push(jobHref(j))} style={{ cursor: 'pointer' }} className="nv-row">
                                <td style={s.jobsTd}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                    <div style={{ width: '40px', height: '30px', borderRadius: CHIP_RADIUS, overflow: 'hidden', background: 'var(--nv-surface-inset)', flexShrink: 0 }}>
                                      {coverUrls[j.id] ? <img src={coverUrls[j.id]} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ fontSize: '12px', color: 'var(--nv-text-disabled)', fontWeight: '600' }}>#{j.job_number}</span></div>}
                                    </div>
                                    <button onClick={e => { e.stopPropagation(); toggleStar(j.id) }} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '15px', color: isStarred ? 'var(--nv-text-primary)' : 'var(--nv-text-disabled)', padding: '0 2px', flexShrink: 0, lineHeight: 1 }} title={isStarred ? 'Unstar' : 'Star'}>{isStarred ? '★' : '☆'}</button>
                                    <div style={{ minWidth: 0 }}>
                                      <p style={{ ...s.company, fontWeight: '600' }}>#{j.job_number} — {j.project_name}</p>
                                      {j.start_date && <p style={s.meta}>Start {fmtDate(j.start_date)}</p>}
                                    </div>
                                  </div>
                                </td>
                                <td style={{ ...s.jobsTd, color: 'var(--nv-text-secondary)' }}>{j.location || '—'}</td>
                                <td style={{ ...s.jobsTd, color: 'var(--nv-text-secondary)', whiteSpace: 'nowrap' }}>{pmFirst || '—'}</td>
                                <td style={s.jobsTd}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                                    <span style={s.jobBadge(j.archived ? 'archived' : j.status)}>{j.archived ? 'Archived' : sentenceLabel(j.status)}</span>
                                    {isSub && <span style={chipStyle('neutral')}>Sub</span>}
                                    {pendingCount > 0 && <span style={chipStyle('warning')}>{pendingCount} pending</span>}
                                    {completion && <span title="Current contract completion (original + approved CO days)" style={completionBadgeStyle(completion)}>{completion.label}</span>}
                                  </div>
                                </td>
                                <td style={s.jobsTdMoney()}>
                                  {contract > 0 ? fmtMoney(contract) : '—'}
                                  {isSub && contract > 0 && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>our contract</div>}
                                </td>
                                <td style={s.jobsTdMoney(!isSub && over ? '#dc2626' : null)}>{!isSub && contract > 0 ? fmtMoney(billed) : '—'}</td>
                                <td style={s.jobsTdMoney(!isSub && over ? '#dc2626' : null)}>{!isSub && contract > 0 ? pct.toFixed(0) + '%' : '—'}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )
                })()}
              </>
            )}

            {/* ── RESIDENTIAL JOBS ── */}
            {activeTab === 'residential' && (
              <>
                <div style={s.filterRow} className="rx-actions">
                  <input className="rx-full-sm" style={{ ...s.filterInput, flex: 1 }} value={resJobSearch} onChange={e => setResJobSearch(e.target.value)} placeholder="Search by name, number, owner, or address…" />
                  <select style={{ ...s.filterSelect, flexShrink: 0 }} value={resJobSort} onChange={e => setResJobSort(e.target.value)}>
                    <option value="name">Sort: Name</option>
                    <option value="contract">Sort: Contract ↓</option>
                    <option value="start">Sort: Start Date ↓</option>
                  </select>
                  <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                    {[['grid', 'Grid'], ['list', 'List']].map(([m, label]) => (
                      <button key={m} onClick={() => { setViewMode(m); try { localStorage.setItem('nvc_proj_view', m) } catch {} }} style={filterChipStyle(viewMode === m)}>{label}</button>
                    ))}
                  </div>
                </div>
                <div className="rx-actions" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button onClick={() => { setShowCompletedResJobs(false); setShowStarredResJobs(false) }} style={filterChipStyle(!showCompletedResJobs && !showStarredResJobs)}>Active ({nonPreviewJobs.filter(j => isResidentialJob(j) && inActiveJobList(j)).length})</button>
                    <button onClick={() => { setShowCompletedResJobs(false); setShowStarredResJobs(true) }} style={filterChipStyle(showStarredResJobs)}>★ Starred ({[...starredJobIds].filter(sid => nonPreviewJobs.some(j => j.id === sid && isResidentialJob(j))).length})</button>
                    <button onClick={() => { setShowCompletedResJobs(true); setShowStarredResJobs(false) }} style={filterChipStyle(showCompletedResJobs)}>Completed / archived ({nonPreviewJobs.filter(j => isResidentialJob(j) && inCompletedJobList(j)).length})</button>
                  </div>
                  {!showCompletedResJobs && <button style={s.btnSm('orange')} onClick={() => { const opening = !showNewResJobForm; setShowNewResJobForm(opening); setNewResJob({ job_number: '', project_name: '', location: '', start_date: '', owner_name: '', owner_phone: '', owner_email: '', contract_value: '', pm_email: '', sub_billing_start: '', sub_billing_frequency: 'monthly', sub_billing_due: '', sub_billing_anchor: '' }); setResJobMsg(''); if (opening) jobNums.seed('newResJob', 'residential', setNewResJob) }}>
                    {showNewResJobForm ? 'Cancel' : '+ New residential job'}
                  </button>}
                </div>

                {showNewResJobForm && (
                  <div style={{ ...s.formBox, marginBottom: '1.25rem' }}>
                    <p style={s.formTitle}>New residential project</p>
                    <form onSubmit={addResidentialJob}>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Job number *</label><input style={s.input} value={newResJob.job_number} onChange={e => setNewResJob(j => ({ ...j, job_number: e.target.value }))} required placeholder="R-101" autoFocus /><JobNumberHint jn={jobNums} value={newResJob.job_number} /></div>
                        <div><label style={s.label}>Project name *</label><input style={s.input} value={newResJob.project_name} onChange={e => setNewResJob(j => ({ ...j, project_name: e.target.value }))} required placeholder="Smith Kitchen Remodel" /></div>
                      </div>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Owner name</label><input style={s.input} value={newResJob.owner_name} onChange={e => setNewResJob(j => ({ ...j, owner_name: e.target.value }))} placeholder="John Smith" /></div>
                        <div><label style={s.label}>Owner email</label><input style={s.input} type="email" value={newResJob.owner_email} onChange={e => setNewResJob(j => ({ ...j, owner_email: e.target.value }))} placeholder="john@email.com" /></div>
                      </div>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Owner phone</label><input style={s.input} value={newResJob.owner_phone} onChange={e => setNewResJob(j => ({ ...j, owner_phone: e.target.value }))} placeholder="(555) 555-5555" /></div>
                        <div><label style={s.label}>Property address</label><input style={s.input} value={newResJob.location} onChange={e => setNewResJob(j => ({ ...j, location: e.target.value }))} placeholder="123 Main St, City, TX" /></div>
                      </div>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Contract value</label><input style={s.input} type="number" value={newResJob.contract_value} onChange={e => setNewResJob(j => ({ ...j, contract_value: e.target.value }))} placeholder="85000" /></div>
                        <div><label style={s.label}>Start date</label><input style={s.input} type="date" value={newResJob.start_date} onChange={e => setNewResJob(j => ({ ...j, start_date: e.target.value }))} /></div>
                      </div>
                      <div style={{ marginBottom: '12px' }}>
                        <label style={s.label}>PM contact (for sub emails)</label>
                        <select style={s.input} value={newResJob.pm_email} onChange={e => setNewResJob(j => ({ ...j, pm_email: e.target.value }))}>
                          <option value="">— Select PM —</option>
                          {teamMembers.filter(m => m.role === 'principal' || m.role === 'pm' || m.role === 'apm').map(m => (
                            <option key={m.id} value={m.email}>{m.full_name || m.email} ({roleLabel(m.role).toUpperCase()})</option>
                          ))}
                        </select>
                      </div>
                      <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '12px', marginBottom: '12px' }}>
                        <p style={{ margin: '0 0 10px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Subcontractor billing schedule</p>
                        <div style={{ ...s.grid2, marginBottom: '10px' }} className="rx-grid-2">
                          <div><label style={s.label}>Billing start date</label><input style={s.input} type="date" value={newResJob.sub_billing_start} onChange={e => setNewResJob(j => ({ ...j, sub_billing_start: e.target.value }))} /></div>
                          <div><label style={s.label}>Frequency</label>
                            <select style={s.input} value={newResJob.sub_billing_frequency} onChange={e => setNewResJob(j => ({ ...j, sub_billing_frequency: e.target.value, sub_billing_due: '', sub_billing_anchor: '' }))}>
                              <option value="monthly">Monthly</option>
                              <option value="weekly">Weekly</option>
                              <option value="biweekly">Bi-weekly</option>
                            </select>
                          </div>
                        </div>
                        <div style={s.grid2} className="rx-grid-2">
                          {newResJob.sub_billing_frequency === 'monthly'
                            ? <div><label style={s.label}>Due day of month</label><input style={s.input} type="number" min="1" max="28" value={newResJob.sub_billing_due} onChange={e => setNewResJob(j => ({ ...j, sub_billing_due: e.target.value }))} placeholder="e.g. 25" /></div>
                            : <div><label style={s.label}>Due day of week</label>
                                <select style={s.input} value={newResJob.sub_billing_due} onChange={e => setNewResJob(j => ({ ...j, sub_billing_due: e.target.value }))}>
                                  <option value="">Select...</option>
                                  {['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((d, i) => <option key={i} value={i}>{d}</option>)}
                                </select>
                              </div>
                          }
                          {newResJob.sub_billing_frequency === 'biweekly' && <div><label style={s.label}>Anchor date</label><input style={s.input} type="date" value={newResJob.sub_billing_anchor} onChange={e => setNewResJob(j => ({ ...j, sub_billing_anchor: e.target.value }))} /></div>}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <button type="submit" style={s.btn}>Create & open project</button>
                        {resJobMsg && <span style={{ fontSize: '14px', color: 'var(--nv-red)' }}>{resJobMsg}</span>}
                      </div>
                    </form>
                  </div>
                )}

                {(() => {
                  // Residential money per job: revised = base + approved homeowner COs; funded
                  // = cash recorded on funded owner/lender draws (unknown when not recorded).
                  const resStats = j => {
                    const revised = Number(j.contract_value || 0) + Number(resPrimeCOs[j.id] || 0)
                    const draws = resDraws.byJob[j.id] || []
                    const f = ownerDrawFunding(resDraws.unknownFields ? draws.map(d => ({ ...d, amount_funded: undefined })) : draws)
                    return { revised, funding: f, pct: pctFunded(f, revised), hasDraws: draws.length > 0 }
                  }
                  const teamByEmail = teamMembers.reduce((m, t) => { if (t.email) m[String(t.email).toLowerCase()] = t; return m }, {})
                  const pmFirstOf = j => teamByEmail[String(j.pm_email || '').toLowerCase()]?.full_name?.split(' ')[0] || null
                  const activeRes = nonPreviewJobs.filter(j => isResidentialJob(j) && inActiveJobList(j))
                  const banner = !showCompletedResJobs && !showStarredResJobs && activeRes.length > 0 ? (() => {
                    const totals = activeRes.reduce((acc, j) => {
                      const st = resStats(j)
                      acc.revised += st.revised
                      acc.requested += st.funding.requested
                      acc.funded += st.funding.fundedKnown
                      acc.unknown += st.funding.unknownFunded
                      return acc
                    }, { revised: 0, requested: 0, funded: 0, unknown: 0 })
                    const pct = totals.unknown === 0 && !resDraws.unknownFields && totals.revised > 0 ? (totals.funded / totals.revised) * 100 : null
                    return (
                      <div style={s.jobsStrip}>
                        <div>
                          <div style={s.jobsStripLabel}>Active revised contracts</div>
                          <div style={s.jobsStripValue(null, true)}>{fmtMoney(totals.revised)}</div>
                        </div>
                        <div>
                          <div style={s.jobsStripLabel}>Draws requested</div>
                          <div style={s.jobsStripValue()}>{fmtMoney(totals.requested)}</div>
                        </div>
                        <div>
                          <div style={s.jobsStripLabel}>Funded (recorded)</div>
                          <div style={s.jobsStripValue()}>{resDraws.unknownFields ? 'Unknown' : fmtMoney(totals.funded)}{!resDraws.unknownFields && totals.unknown > 0 ? ` + ${totals.unknown} unknown` : ''}</div>
                        </div>
                        <div>
                          <div style={s.jobsStripLabel}>% funded</div>
                          <div style={s.jobsStripValue()}>{pct === null ? '—' : pct.toFixed(0) + '%'}</div>
                        </div>
                        <div style={{ marginLeft: 'auto' }}>
                          <div style={s.jobsStripLabel}>In progress</div>
                          <div style={s.jobsStripValue()}>{activeRes.length}</div>
                        </div>
                      </div>
                    )
                  })() : null
                  const resJobs = nonPreviewJobs.filter(j => {
                    if (!isResidentialJob(j)) return false
                    if (showStarredResJobs) return starredJobIds.has(j.id)
                    if (!(showCompletedResJobs ? inCompletedJobList(j) : inActiveJobList(j))) return false
                    if (resJobSearch) {
                      const q = resJobSearch.toLowerCase().trim()
                      return (j.project_name || '').toLowerCase().includes(q) || (j.owner_name || '').toLowerCase().includes(q) || String(j.job_number || '').toLowerCase().includes(q) || (j.location || '').toLowerCase().includes(q)
                    }
                    return true
                  }).sort((a, b) => {
                    if (resJobSort === 'contract') return resStats(b).revised - resStats(a).revised
                    if (resJobSort === 'start') return (b.start_date || '').localeCompare(a.start_date || '')
                    return (a.project_name || '').localeCompare(b.project_name || '')
                  })
                  if (jobsLoadError) return <div style={{ ...s.emptyMsg, color: 'var(--nv-red)' }}>Could not load jobs: {jobsLoadError}. Refresh to try again.</div>
                  const fundedLine = st => !st.hasDraws ? 'No draws yet'
                    : resDraws.unknownFields ? 'Funded: unknown (not recorded)'
                    : st.pct === null ? (st.funding.unknownFunded ? `${fmtMoney(st.funding.fundedKnown)} funded + ${st.funding.unknownFunded} unknown` : 'Funded: —')
                    : `${st.pct.toFixed(0)}% funded`
                  if (resJobs.length === 0) return <>{banner}<div style={s.emptyMsg}>{resJobSearch ? `No projects match "${resJobSearch}".` : showStarredResJobs ? 'No starred residential projects. Click ☆ on any project to star it.' : showCompletedResJobs ? 'No completed residential projects.' : 'No active residential projects.'}</div></>
                  if (viewMode === 'grid') return (
                    <>
                    {banner}
                    <div className="nv-project-grid">
                      {resJobs.map(j => {
                        const st = resStats(j)
                        const isStarred = starredJobIds.has(j.id)
                        const pendingCount = pendingByJob[j.id] || 0
                        const pmFirst = pmFirstOf(j)
                        return (
                          <div key={j.id} className="nv-project-card" style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', boxShadow: 'none', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                            <div style={{ position: 'relative', paddingBottom: '58%', background: 'var(--nv-surface-inset)', overflow: 'hidden', flexShrink: 0 }}>
                              {coverUrls[j.id]
                                ? <img src={coverUrls[j.id]} alt="" loading="lazy" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                                : <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                    <span style={{ fontSize: '15px', fontWeight: '600', color: 'var(--nv-text-disabled)', fontVariantNumeric: 'tabular-nums' }}>#{j.job_number}</span>
                                    <button onClick={e => { e.stopPropagation(); openCoverPicker(j) }} style={{ fontSize: '12px', color: 'var(--nv-text-tertiary)', background: 'none', border: '1px solid var(--nv-border)', borderRadius: CHIP_RADIUS, padding: '3px 10px', cursor: 'pointer' }}>+ Add cover</button>
                                  </div>
                              }
                              <button onClick={e => { e.stopPropagation(); toggleStar(j.id) }} style={{ position: 'absolute', top: '6px', right: '8px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '16px', lineHeight: 1, padding: '2px', color: coverUrls[j.id] ? (isStarred ? '#fff' : 'rgba(255,255,255,0.75)') : (isStarred ? 'var(--nv-text-primary)' : 'var(--nv-text-tertiary)'), textShadow: coverUrls[j.id] ? '0 1px 2px rgba(0,0,0,0.4)' : 'none' }} title={isStarred ? 'Unstar' : 'Star'}>{isStarred ? '★' : '☆'}</button>
                              {coverUrls[j.id] && <button onClick={e => { e.stopPropagation(); openCoverPicker(j) }} style={{ position: 'absolute', bottom: '7px', right: '8px', background: 'rgba(0,0,0,0.38)', border: 'none', borderRadius: '4px', padding: '2px 8px', fontSize: '12px', color: 'rgba(255,255,255,0.88)', cursor: 'pointer', letterSpacing: '0.2px' }}>Change cover</button>}
                            </div>
                            <div onClick={() => router.push(jobHref(j))} style={{ padding: '12px 14px', flex: 1, cursor: 'pointer' }}>
                              <div style={{ fontSize: '13px', color: 'var(--nv-text-tertiary)', marginBottom: '2px', fontVariantNumeric: 'tabular-nums' }}>#{j.job_number}</div>
                              <p style={{ margin: '0 0 3px', fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)', lineHeight: '1.3', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{j.project_name}</p>
                              {j.owner_name && <p style={{ margin: '0 0 2px', fontSize: '13px', color: 'var(--nv-text-primary)', fontWeight: '500' }}>{j.owner_name}</p>}
                              {j.location && <p style={{ margin: '0 0 8px', fontSize: '13px', color: 'var(--nv-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{j.location}</p>}
                              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                                <span style={s.jobBadge(j.archived ? 'archived' : j.status)}>{j.archived ? 'Archived' : sentenceLabel(j.status)}</span>
                                <span style={chipStyle('neutral')}>Residential</span>
                                {pendingCount > 0 && <span style={chipStyle('warning')}>{pendingCount} pending</span>}
                              </div>
                              {pmFirst && <div style={{ marginTop: '6px', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>PM: {pmFirst}</div>}
                              {st.revised > 0 && (
                                <div style={{ marginTop: '10px' }}>
                                  <div style={{ display: 'flex', gap: '1.25rem', alignItems: 'flex-end' }}>
                                    <div>
                                      <div style={s.jobsFigLabel}>Contract</div>
                                      <div style={s.jobsFigValue()}>{fmtMoney(st.revised)}</div>
                                    </div>
                                    {st.hasDraws && st.pct !== null && !resDraws.unknownFields && <div>
                                      <div style={s.jobsFigLabel}>Funded</div>
                                      <div style={s.jobsFigValue(st.pct > 100 ? '#dc2626' : null)}>{fmtMoney(st.funding.fundedKnown)}</div>
                                    </div>}
                                  </div>
                                  <div style={{ marginTop: '6px', fontSize: '13px', color: st.pct === null && st.hasDraws ? 'var(--nv-yellow)' : st.pct > 100 ? 'var(--nv-red)' : 'var(--nv-text-secondary)' }}>{fundedLine(st)}</div>
                                  {st.pct !== null && <div style={s.jobsTrack}><div style={s.jobsTrackFill(st.pct, st.pct > 100)} /></div>}
                                </div>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    </>
                  )
                  return (<>{banner}
                    <div className="rx-scroll-x">
                      <table style={s.jobsTable}>
                        <thead>
                          <tr>
                            <th style={s.jobsTh()}>Job</th>
                            <th style={s.jobsTh()}>Location</th>
                            <th style={s.jobsTh()}>PM</th>
                            <th style={s.jobsTh()}>Status</th>
                            <th style={s.jobsTh('right')}>Contract</th>
                            <th style={s.jobsTh('right')}>Funded</th>
                            <th style={s.jobsTh('right')}>%</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resJobs.map(j => {
                            const st = resStats(j)
                            const isStarred = starredJobIds.has(j.id)
                            const pendingCount = pendingByJob[j.id] || 0
                            const pmFirst = pmFirstOf(j)
                            const showFunding = st.revised > 0 && st.hasDraws
                            const fundedOver = st.pct !== null && st.pct > 100
                            return (
                              <tr key={j.id} onClick={() => router.push(jobHref(j))} style={{ cursor: 'pointer' }} className="nv-row">
                                <td style={s.jobsTd}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                    <div style={{ width: '40px', height: '30px', borderRadius: CHIP_RADIUS, overflow: 'hidden', background: 'var(--nv-surface-inset)', flexShrink: 0 }}>
                                      {coverUrls[j.id] ? <img src={coverUrls[j.id]} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ fontSize: '12px', color: 'var(--nv-text-disabled)', fontWeight: '600' }}>#{j.job_number}</span></div>}
                                    </div>
                                    <button onClick={e => { e.stopPropagation(); toggleStar(j.id) }} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '15px', color: isStarred ? 'var(--nv-text-primary)' : 'var(--nv-text-disabled)', padding: '0 2px', flexShrink: 0, lineHeight: 1 }} title={isStarred ? 'Unstar' : 'Star'}>{isStarred ? '★' : '☆'}</button>
                                    <div style={{ minWidth: 0 }}>
                                      <p style={{ ...s.company, fontWeight: '600' }}>#{j.job_number} — {j.project_name}</p>
                                      {(j.owner_name || j.start_date) && <p style={s.meta}>{j.owner_name || ''}{j.owner_name && j.start_date ? ' · ' : ''}{j.start_date ? 'Start ' + fmtDate(j.start_date) : ''}</p>}
                                    </div>
                                  </div>
                                </td>
                                <td style={{ ...s.jobsTd, color: 'var(--nv-text-secondary)' }}>{j.location || '—'}</td>
                                <td style={{ ...s.jobsTd, color: 'var(--nv-text-secondary)', whiteSpace: 'nowrap' }}>{pmFirst || '—'}</td>
                                <td style={s.jobsTd}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                                    <span style={s.jobBadge(j.archived ? 'archived' : j.status)}>{j.archived ? 'Archived' : sentenceLabel(j.status)}</span>
                                    <span style={chipStyle('neutral')}>Residential</span>
                                    {pendingCount > 0 && <span style={chipStyle('warning')}>{pendingCount} pending</span>}
                                  </div>
                                </td>
                                <td style={s.jobsTdMoney()}>{st.revised > 0 ? fmtMoney(st.revised) : '—'}</td>
                                <td style={s.jobsTdMoney(fundedOver ? '#dc2626' : null)}>
                                  {!showFunding ? '—'
                                    : st.pct === null || resDraws.unknownFields ? <span style={{ fontSize: '13px', color: 'var(--nv-yellow)', whiteSpace: 'normal' }}>{fundedLine(st)}</span>
                                    : fmtMoney(st.funding.fundedKnown)}
                                </td>
                                <td style={s.jobsTdMoney(fundedOver ? '#dc2626' : null)}>{showFunding && st.pct !== null ? st.pct.toFixed(0) + '%' : '—'}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>)
                })()}
              </>
            )}

            {activeTab === 'estimator' && <EstimatingHeader active={estimatorInnerTab} onChange={tab => { if (tab === estimatorInnerTab || leaveScope()) setEstimatorInnerTab(tab) }} estimates={estimates} packages={bidPackages} />}

            {/* ── BID INVITES (inside Estimator) ── */}
            {activeTab === 'estimator' && estimatorInnerTab === 'bids' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                  <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{bidPackages.length} package{bidPackages.length !== 1 ? 's' : ''} · {bidPackages.filter(b => b.status === 'open').length} open{bidPackages.filter(b => b.status === 'won').length > 0 ? ` · ${bidPackages.filter(b => b.status === 'won').length} won` : ''}{bidPackages.filter(b => b.status === 'lost').length > 0 ? ` · ${bidPackages.filter(b => b.status === 'lost').length} lost` : ''}</p>
                  {atLeastPM(profile?.role) && <button style={s.btnSm('orange')} onClick={() => setShowCreateBid(v => !v)}>{showCreateBid ? 'Cancel' : '+ New bid package'}</button>}
                </div>

                {showCreateBid && (
                  <div style={s.formBox}>
                    <p style={s.formTitle}>Create bid package</p>
                    <form onSubmit={createBidPackage}>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Package title *</label><input style={s.input} value={bidForm.title} onChange={e => setBidForm(f => ({ ...f, title: e.target.value }))} required placeholder="Unit 4 Kitchen Remodel" /></div>
                        <div><label style={s.label}>Bid due date</label><input type="date" style={s.input} value={bidForm.due_date} onChange={e => setBidForm(f => ({ ...f, due_date: e.target.value }))} /></div>
                      </div>
                      <div style={{ marginBottom: '12px' }}>
                        <label style={s.label}>Link to job (optional)</label>
                        <select style={s.input} value={bidForm.job_id} onChange={e => setBidForm(f => ({ ...f, job_id: e.target.value }))}>
                          <option value="">— No job linked —</option>
                          {nonPreviewJobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                        </select>
                      </div>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Owner / Client name</label><input style={s.input} value={bidForm.owner_name} onChange={e => setBidForm(f => ({ ...f, owner_name: e.target.value }))} placeholder="City of Dallas" /></div>
                        <div><label style={s.label}>Project address</label><input style={s.input} value={bidForm.project_address} onChange={e => setBidForm(f => ({ ...f, project_address: e.target.value }))} placeholder="123 Main St, Dallas, TX" /></div>
                      </div>
                      <div style={{ marginBottom: '12px' }}>
                        <label style={s.label}>Project description</label>
                        <input style={s.input} value={bidForm.description} onChange={e => setBidForm(f => ({ ...f, description: e.target.value }))} placeholder="Brief summary of the bid package" />
                      </div>
                      <div style={{ marginBottom: '12px' }}>
                        <label style={s.label}>Scope of work narrative</label>
                        <textarea style={{ ...s.input, minHeight: '90px', resize: 'vertical' }} value={bidForm.scope_of_work} onChange={e => setBidForm(f => ({ ...f, scope_of_work: e.target.value }))} placeholder="Full scope of work for bidders to review..." />
                      </div>
                      <div style={{ marginBottom: '12px' }}>
                        <label style={s.label}>Insurance & bonding requirements</label>
                        <textarea style={{ ...s.input, minHeight: '80px', resize: 'vertical' }} value={bidForm.insurance_req} onChange={e => setBidForm(f => ({ ...f, insurance_req: e.target.value }))} placeholder="e.g. GL $1M/$2M, Workers Comp, Auto $1M, NV Construction named as additional insured. Performance bond required over $500K." />
                      </div>
                      <div style={{ marginBottom: '1.25rem' }}>
                        <label style={s.label}>Special bid instructions (optional)</label>
                        <textarea style={{ ...s.input, minHeight: '60px', resize: 'vertical' }} value={bidForm.bid_instructions} onChange={e => setBidForm(f => ({ ...f, bid_instructions: e.target.value }))} placeholder="Any special instructions, substitution procedures, pre-bid meeting info, etc." />
                      </div>
                      {createBidError && (
                        <div style={{ marginBottom: '12px', padding: '10px 14px', background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '6px', fontSize: '13px', color: 'var(--nv-red)' }}>
                          Error: {createBidError}
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button type="submit" style={{ ...s.btn, opacity: creatingBid ? 0.6 : 1 }} disabled={creatingBid}>{creatingBid ? 'Creating...' : 'Create package'}</button>
                        <button type="button" style={s.btnGray} onClick={() => { setShowCreateBid(false); setCreateBidError('') }}>Cancel</button>
                      </div>
                    </form>
                  </div>
                )}

                {bidPackages.length === 0 && !showCreateBid && <div style={s.emptyMsg}>No bid packages yet. Create one to start inviting subs.</div>}

                {bidPackages.filter(pkg => !expandedBid || pkg.id === expandedBid).map(pkg => {
                  const isExp = expandedBid === pkg.id
                  const det = bidDetails[pkg.id] || {}
                  const plans = det.plans || []
                  const invitations = det.invitations || []
                  const submissions = det.submissions || []
                  const bidStatusColor = (pkg.status === 'awarded' || pkg.status === 'won') ? 'approved' : (pkg.status === 'lost' || pkg.status === 'closed') ? 'rejected' : 'pending'
                  const approvedDir = directory.filter(d => d.status === 'approved')
                  const uninvited = approvedDir.filter(d => !invitations.some(i => i.sub_email === d.email))

                  return (
                    <div key={pkg.id} style={{ border: '1px solid var(--nv-border)', borderRadius: '8px', marginBottom: '8px', overflow: 'hidden' }}>
                      <button type="button" className="est-package-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '20px', background: 'var(--nv-surface)', cursor: 'pointer', width: '100%', border: 'none', textAlign: 'left' }}
                        onClick={() => router.push('/bid/' + pkg.id)}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '3px' }}>
                            <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{pkg.title}</span>
                            <span style={s.badge(bidStatusColor)}>{pkg.status}</span>
                            {pkg.job_id && <span style={{ fontSize: '12px', color: 'var(--nv-blue)', background: 'var(--nv-blue-bg)', border: '1px solid var(--nv-blue-border)', borderRadius: '4px', padding: '2px 8px' }}>linked to job</span>}
                          </div>
                          <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                            {pkg.due_date ? `Due ${new Date(pkg.due_date + 'T00:00:00').toLocaleDateString()}` : 'No due date'}
                            {invitations.length > 0 && ` · ${invitations.length} invited`}
                            {submissions.length > 0 && ` · ${submissions.length} bid${submissions.length !== 1 ? 's' : ''} received`}
                          </div>
                        </div>
                        <span style={{ color: 'var(--nv-orange-text)', fontSize: '14px', fontWeight: '600' }}>Open workspace →</span>
                      </button>

                      {isExp && (
                        <div className="est-package-workspace">
                          <BidWorkspaceNav step={bidWorkspaceStep} pkg={pkg} plans={plans} items={scopeItems[pkg.id] || []} submissions={submissions} loading={bidWorkspaceLoading[pkg.id]} error={bidWorkspaceErrors[pkg.id]} onRetry={() => { loadBidDetail(pkg.id); loadScopeItems(pkg.id) }} onBack={() => { if (!leaveScope()) return; setExpandedBid(null); setShowCreateBid(false) }} onChange={step => { if (step !== bidWorkspaceStep && !leaveScope()) return; setBidWorkspaceStep(step); if (step === 'compare') { loadLevelingEntries(pkg.id) } }} />
                          <div className="est-step-panel" hidden={bidWorkspaceStep !== 'proposal'}>
                          {pkg.description && <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', margin: '0 0 1rem' }}>{pkg.description}</p>}
                          {pkg.scope_of_work && (
                            <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-dim)', borderRadius: '6px', padding: '1rem', marginBottom: '1.25rem' }}>
                              <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', marginBottom: '6px' }}>Scope of work</div>
                              <div style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: '1.7', whiteSpace: 'pre-wrap' }}>{pkg.scope_of_work}</div>
                            </div>
                          )}

                          <div style={{ display: 'flex', gap: '8px', marginBottom: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
                            <button style={s.btnSm('orange')} onClick={() => { loadScopeItems(pkg.id); setTimeout(() => generateITBDocument(pkg), 300) }}>📄 ITB Document</button>
                            {pkg.job_id
                              ? <button style={s.btnSm('green')} onClick={() => router.push(jobHrefById(pkg.job_id, jobs))}>🏗 View Job →</button>
                              : pkg.status === 'awarded' && (
                                <button style={s.btnSm('green')} onClick={() => {
                                  const det = bidDetails[pkg.id] || {}
                                  const awardedSub = (det.submissions || []).find(s => s.status === 'awarded')
                                  setShowCreateJobFor(showCreateJobFor === pkg.id ? null : pkg.id)
                                  setCreateJobFromBidForm({ job_number: '', start_date: '', contract_value: awardedSub ? String(awardedSub.amount) : '' })
                                  if (showCreateJobFor !== pkg.id) jobNums.seed('createJobFromBid', 'commercial', setCreateJobFromBidForm)
                                  if (showCreateJobFor !== pkg.id) { loadScopeItems(pkg.id); loadLevelingEntries(pkg.id) }
                                }}>🏗 Create Job</button>
                              )
                            }
                            {pkg.status === 'awarded' && (scopeItems[pkg.id] || []).length > 0 && (
                              <button style={s.btnSm(showScopeMatrix === pkg.id ? 'orange' : 'gray')} onClick={() => {
                                setShowScopeMatrix(showScopeMatrix === pkg.id ? null : pkg.id)
                                if (showScopeMatrix !== pkg.id) { loadScopeItems(pkg.id); loadLevelingEntries(pkg.id) }
                              }}>📋 Coverage Matrix</button>
                            )}
                            {atLeastPM(profile?.role) && <>
                              {pkg.status === 'open' && <>
                                <button style={s.btnSm('green')} onClick={() => setBidStatus(pkg.id, 'won')}>✓ Won</button>
                                <button style={s.btnSm('red')} onClick={() => setBidStatus(pkg.id, 'lost')}>✗ Lost</button>
                              </>}
                              {(pkg.status === 'won' || pkg.status === 'lost' || pkg.status === 'closed') && <button style={s.btnSm('orange')} onClick={() => setBidStatus(pkg.id, 'open')}>Re-open</button>}
                              {editingBidId === pkg.id
                                ? <>
                                    <input type="date" style={{ ...s.input, width: 'auto', padding: '6px 10px', fontSize: '14px' }} value={editBidDueDate} onChange={e => setEditBidDueDate(e.target.value)} />
                                    <button style={s.btnSm('green')} onClick={() => saveBidDueDate(pkg.id)}>Save</button>
                                    <button style={s.btnSm('gray')} onClick={() => setEditingBidId(null)}>Cancel</button>
                                  </>
                                : <button style={s.btnSm('gray')} onClick={() => { setEditingBidId(pkg.id); setEditBidDueDate(pkg.due_date || '') }}>Edit due date</button>
                              }
                              <button style={s.btnSm('red')} onClick={() => deleteBidPackage(pkg.id)}>Delete package</button>
                            </>}
                          </div>
                          {/* Create Job from Bid form */}
                          {showCreateJobFor === pkg.id && (
                            <div style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '8px', padding: '1.25rem', marginBottom: '1rem' }}>
                              <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-green)', letterSpacing: '2px', textTransform: 'uppercase', margin: '0 0 1rem' }}>🏗 Create job from bid — {pkg.title}</p>
                              {(() => {
                                const det = bidDetails[pkg.id] || {}
                                const awardedSub = (det.submissions || []).find(s => s.status === 'awarded')
                                return (
                                  <>
                                    {awardedSub && <p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '0 0 1rem' }}>Awarded to: <strong style={{ color: 'var(--nv-green)' }}>{awardedSub.company_name}</strong> — a subcontract will be auto-created for their scope.</p>}
                                    <div style={{ ...s.grid3, marginBottom: '12px' }} className="rx-grid-3">
                                      <div>
                                        <label style={s.label}>Job number *</label>
                                        <input style={s.input} placeholder="e.g. 1043" value={createJobFromBidForm.job_number} onChange={e => setCreateJobFromBidForm(f => ({ ...f, job_number: e.target.value }))} />
                                        <JobNumberHint jn={jobNums} value={createJobFromBidForm.job_number} />
                                      </div>
                                      <div>
                                        <label style={s.label}>Start date</label>
                                        <input type="date" style={s.input} value={createJobFromBidForm.start_date} onChange={e => setCreateJobFromBidForm(f => ({ ...f, start_date: e.target.value }))} />
                                      </div>
                                      <div>
                                        <label style={s.label}>Contract value</label>
                                        <input type="number" step="0.01" style={s.input} value={createJobFromBidForm.contract_value} onChange={e => setCreateJobFromBidForm(f => ({ ...f, contract_value: e.target.value }))} placeholder={awardedSub ? String(awardedSub.amount) : '0'} />
                                      </div>
                                    </div>
                                    {createJobFromBidError && (
                                      <div style={{ marginBottom: '10px', padding: '10px 14px', background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '6px', fontSize: '13px', color: 'var(--nv-red)' }}>
                                        {createJobFromBidError}
                                      </div>
                                    )}
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                      <button style={{ ...s.btn, opacity: creatingJobFromBid || !createJobFromBidForm.job_number ? 0.6 : 1 }} disabled={creatingJobFromBid || !createJobFromBidForm.job_number} onClick={() => createJobFromBid(pkg)}>
                                        {creatingJobFromBid ? 'Creating...' : 'Create job & open'}
                                      </button>
                                      <button style={s.btnGray} onClick={() => { setShowCreateJobFor(null); setCreateJobFromBidError('') }}>Cancel</button>
                                    </div>
                                  </>
                                )
                              })()}
                            </div>
                          )}

                          {/* Scope Coverage Matrix */}
                          {showScopeMatrix === pkg.id && (() => {
                            const det = bidDetails[pkg.id] || {}
                            const subs = (det.submissions || []).filter(s => s.status !== 'rejected')
                            const awardedSub = subs.find(s => s.status === 'awarded')
                            const items = scopeItems[pkg.id] || []
                            const entries = levelingEntries[pkg.id] || []
                            const trades = [...new Set(items.map(i => i.trade || 'General'))]
                            if (items.length === 0) return <div style={{ padding: '1rem', fontSize: '14px', color: 'var(--nv-text-secondary)', marginBottom: '1rem' }}>Add scope items to see the coverage matrix.</div>
                            return (
                              <div style={{ marginBottom: '1.5rem', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', overflow: 'hidden' }}>
                                <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--nv-border-dim)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Superintendent Scope Matrix</span>
                                  <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{subs.length} sub{subs.length !== 1 ? 's' : ''} · {items.length} scope items</span>
                                </div>
                                <div style={{ overflowX: 'auto' }}>
                                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', minWidth: '500px' }}>
                                    <thead>
                                      <tr style={{ background: 'var(--nv-surface-alt)', borderBottom: '1px solid var(--nv-border)' }}>
                                        <th style={{ padding: '8px 12px', textAlign: 'left', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', minWidth: '200px', background: 'var(--nv-surface-alt)' }}>Scope item</th>
                                        {subs.map(sub => (
                                          <th key={sub.id} style={{ padding: '8px 12px', textAlign: 'center', color: sub.status === 'awarded' ? 'var(--nv-green)' : 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '700', whiteSpace: 'nowrap' }}>
                                            {sub.company_name}
                                            {sub.status === 'awarded' && <span style={{ display: 'block', fontSize: '12px', color: 'var(--nv-green)' }}>AWARDED</span>}
                                          </th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {trades.map(trade => {
                                        const tradeItems = items.filter(i => (i.trade || 'General') === trade)
                                        return (
                                          <>
                                            <tr key={`trade-${trade}`}>
                                              <td colSpan={subs.length + 1} style={{ padding: '6px 12px', background: 'var(--nv-surface)', fontSize: '12px', fontWeight: '700', color: 'var(--nv-orange-text)', letterSpacing: '2px', textTransform: 'uppercase' }}>{trade}</td>
                                            </tr>
                                            {tradeItems.map(item => {
                                              const awardedEntry = awardedSub ? entries.find(e => e.bid_scope_item_id === item.id && e.bid_submission_id === awardedSub.id) : null
                                              const isGap = awardedSub && awardedEntry?.included === false
                                              return (
                                                <tr key={item.id} style={{ borderBottom: '1px solid var(--nv-border-dim)', background: isGap ? 'rgba(255,107,107,0.06)' : 'transparent' }}>
                                                  <td style={{ padding: '9px 12px', color: isGap ? 'var(--nv-red)' : 'var(--nv-text-tertiary)' }}>
                                                    {isGap && <span style={{ color: 'var(--nv-red)', fontWeight: '700', marginRight: '4px' }}>⚠</span>}
                                                    {item.description}
                                                  </td>
                                                  {subs.map(sub => {
                                                    const entry = entries.find(e => e.bid_scope_item_id === item.id && e.bid_submission_id === sub.id)
                                                    const included = !entry ? null : entry.included !== false
                                                    return (
                                                      <td key={sub.id} style={{ padding: '9px 12px', textAlign: 'center' }}>
                                                        {included === null
                                                          ? <span style={{ color: 'var(--nv-text-primary)', fontSize: '12px' }}>—</span>
                                                          : included
                                                            ? <span style={{ color: 'var(--nv-green)', fontWeight: '700', fontSize: '14px' }}>✓</span>
                                                            : <span style={{ color: 'var(--nv-red)', fontWeight: '700', fontSize: '14px' }}>✗</span>
                                                        }
                                                        {entry?.amount > 0 && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginTop: '2px' }}>${Number(entry.amount).toLocaleString()}</div>}
                                                      </td>
                                                    )
                                                  })}
                                                </tr>
                                              )
                                            })}
                                          </>
                                        )
                                      })}
                                    </tbody>
                                    <tfoot>
                                      <tr style={{ borderTop: '1px solid var(--nv-border)', background: 'var(--nv-surface-alt)' }}>
                                        <td style={{ padding: '10px 12px', fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Total bid</td>
                                        {subs.map(sub => (
                                          <td key={sub.id} style={{ padding: '10px 12px', textAlign: 'center', fontWeight: '800', fontSize: '14px', color: sub.status === 'awarded' ? 'var(--nv-green)' : 'var(--nv-text-primary)' }}>
                                            ${Number(sub.amount).toLocaleString()}
                                          </td>
                                        ))}
                                      </tr>
                                    </tfoot>
                                  </table>
                                </div>
                                {items.some(item => { const aEntry = awardedSub && entries.find(e => e.bid_scope_item_id === item.id && e.bid_submission_id === awardedSub.id); return aEntry?.included === false }) && (
                                  <div style={{ padding: '10px 14px', background: 'var(--nv-red-bg)', borderTop: '1px solid var(--nv-red-border)', fontSize: '13px', color: 'var(--nv-red)' }}>
                                    ⚠ Gap detected — awarded sub excluded one or more scope items. Confirm coverage with another subcontractor.
                                  </div>
                                )}
                              </div>
                            )
                          })()}

                          {atLeastPM(profile?.role) && (() => {
                            const apms = teamMembers.filter(m => m.role === 'apm')
                            if (!apms.length) return null
                            return (
                              <div style={{ marginBottom: '1.5rem', padding: '12px 14px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-dim)', borderRadius: '8px' }}>
                                <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', margin: '0 0 10px' }}>APM Access</p>
                                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                  {apms.map(apm => {
                                    const hasAccess = (pkg.allowed_users || []).includes(apm.id)
                                    return (
                                      <button key={apm.id} style={{ padding: '4px 12px', borderRadius: '20px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', border: `1px solid ${hasAccess ? 'var(--nv-green)' : 'var(--nv-border-dim)'}`, background: hasAccess ? 'var(--nv-green-bg)' : 'var(--nv-surface-inset)', color: hasAccess ? 'var(--nv-green)' : 'var(--nv-text-secondary)', transition: 'all 0.15s' }} onClick={() => toggleBidAccess(pkg.id, apm.id)}>
                                        {hasAccess ? '✓ ' : ''}{apm.full_name || apm.email}
                                      </button>
                                    )
                                  })}
                                </div>
                              </div>
                            )
                          })()}

                          </div>
                          {/* Plans */}
                          <div className="est-step-panel" hidden={bidWorkspaceStep !== 'plans'}>
                            <h3 style={{ margin: '0 0 12px', color: 'var(--nv-text-primary)' }}>Project documents</h3>
                            <p style={{ color: 'var(--nv-text-tertiary)', fontSize: '14px', marginBottom: '20px' }}>Upload the current drawings, specifications, and addenda. Use clear revision names so the team can identify the current set.</p>
                          <div style={{ marginBottom: '1.5rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Plans & documents ({plans.length})</span>
                              <label style={{ ...s.btnSm('orange'), cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}>
                                {uploadingPlanFor === pkg.id ? 'Uploading...' : '+ Upload'}
                                <input type="file" accept=".pdf,.dwg,.dxf,.png,.jpg,.jpeg,.xlsx,.docx" style={{ display: 'none' }}
                                  disabled={uploadingPlanFor === pkg.id}
                                  onChange={e => e.target.files[0] && uploadPlan(pkg.id, e.target.files[0])} />
                              </label>
                            </div>
                            {plans.length === 0 ? <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>No plans uploaded yet.</p> : plans.map(plan => (
                              <div key={plan.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: 'var(--nv-surface-alt)', borderRadius: '6px', marginBottom: '4px' }}>
                                <span style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>📄 {plan.file_name}</span>
                                <div style={{ display: 'flex', gap: '6px' }}>
                                  <button style={s.btnSm('gray')} onClick={() => openPlan(plan.storage_path)}>Open</button>
                                  <button className="nv-del" style={s.btnSm('gray')} onClick={() => deletePlan(plan, pkg.id)}>Delete</button>
                                </div>
                              </div>
                            ))}
                          </div>
                          </div>

                          {/* Invitations */}
                          <div className="est-step-panel" hidden={bidWorkspaceStep !== 'quotes'}>
                          <div style={{ marginBottom: '1.5rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Invited subs ({invitations.length})</span>
                              {showInviteFor !== pkg.id && pkg.status === 'open' && (
                                <button style={s.btnSm('orange')} onClick={() => { setShowInviteFor(pkg.id); setSelectedEmails([]) }}>+ Invite subs</button>
                              )}
                            </div>

                            {showInviteFor === pkg.id && (
                              <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', padding: '1rem', marginBottom: '0.75rem' }}>
                                <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', margin: '0 0 0.75rem' }}>
                                  Select from approved directory
                                </p>
                                {uninvited.length === 0 ? <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', margin: '0 0 0.75rem' }}>All directory subs have already been invited.</p> : (
                                  <div style={{ maxHeight: '220px', overflowY: 'auto', marginBottom: '0.75rem' }}>
                                    {uninvited.map(sub => (
                                      <label key={sub.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 0', cursor: 'pointer', borderBottom: '1px solid var(--nv-border-dim)' }}>
                                        <input type="checkbox" checked={selectedEmails.includes(sub.email)}
                                          onChange={e => setSelectedEmails(prev => e.target.checked ? [...prev, sub.email] : prev.filter(em => em !== sub.email))}
                                          style={{ accentColor: '#e8590c', width: '16px', height: '16px' }} />
                                        <span style={{ fontSize: '14px', color: 'var(--nv-text-primary)', fontWeight: '600' }}>{sub.company_name}</span>
                                        {sub.trade && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{sub.trade}</span>}
                                        {sub.email && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{sub.email}</span>}
                                      </label>
                                    ))}
                                  </div>
                                )}
                                <div style={{ display: 'flex', gap: '8px' }}>
                                  <button style={{ ...s.btnSm('orange'), opacity: sendingInvites || selectedEmails.length === 0 ? 0.6 : 1 }}
                                    disabled={sendingInvites || selectedEmails.length === 0}
                                    onClick={() => inviteSubs(pkg.id, pkg)}>
                                    {sendingInvites ? 'Sending...' : `Send ${selectedEmails.length > 0 ? selectedEmails.length + ' ' : ''}invite${selectedEmails.length !== 1 ? 's' : ''}`}
                                  </button>
                                  <button style={s.btnSm('gray')} onClick={() => setShowInviteFor(null)}>Cancel</button>
                                </div>
                              </div>
                            )}

                            {pkg.status === 'open' && (
                              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
                                <input
                                  type="email"
                                  placeholder="Invite by email — they'll be sent a link to register"
                                  style={{ ...s.input, flex: 1, minWidth: '220px', fontSize: '14px', padding: '8px 12px' }}
                                  value={quickInviteEmail[pkg.id] || ''}
                                  onChange={e => setQuickInviteEmail(prev => ({ ...prev, [pkg.id]: e.target.value }))}
                                  onKeyDown={e => e.key === 'Enter' && sendQuickInvite(pkg.id, pkg)}
                                />
                                <button
                                  style={{ ...s.btnSm('orange'), opacity: quickInviteSending === pkg.id || !(quickInviteEmail[pkg.id] || '').includes('@') ? 0.6 : 1 }}
                                  disabled={quickInviteSending === pkg.id || !(quickInviteEmail[pkg.id] || '').includes('@')}
                                  onClick={() => sendQuickInvite(pkg.id, pkg)}>
                                  {quickInviteSending === pkg.id ? 'Sending...' : 'Send invite'}
                                </button>
                                {quickInviteMsg[pkg.id] && <span style={{ fontSize: '13px', color: 'var(--nv-green)' }}>{quickInviteMsg[pkg.id]}</span>}
                              </div>
                            )}

                            {invitations.map(inv => {
                              const subEntry = directory.find(d => d.email === inv.sub_email)
                              const invBadge = inv.status === 'submitted' ? 'approved' : inv.status === 'declined' ? 'rejected' : 'pending'
                              return (
                                <div key={inv.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: 'var(--nv-surface-alt)', borderRadius: '6px', marginBottom: '4px' }}>
                                  <span style={{ fontSize: '14px', color: 'var(--nv-text-primary)', fontWeight: '600' }}>{subEntry?.company_name || inv.sub_email}</span>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <span style={s.badge(invBadge)}>{inv.status}</span>
                                    <button className="nv-del" onClick={() => uninviteSub(inv.id, pkg.id)} style={{ background: 'none', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', color: 'var(--nv-red)', fontSize: '12px', fontWeight: '700', cursor: 'pointer', padding: '3px 10px' }}>Remove</button>
                                  </div>
                                </div>
                              )
                            })}
                          </div>

                          {/* Submitted bids */}
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Submitted bids ({submissions.length})</span>
                                {submissions.length >= 2 && (
                                  <button style={s.btnSm(showBidCompare === pkg.id ? 'orange' : 'gray')} onClick={() => setShowBidCompare(showBidCompare === pkg.id ? null : pkg.id)}>
                                    {showBidCompare === pkg.id ? 'List view' : 'Compare'}
                                  </button>
                                )}
                              </div>
                              <button style={s.btnSm('orange')} onClick={() => { setShowManualBidFor(showManualBidFor === pkg.id ? null : pkg.id); setManualBidForm({ company_name: '', amount: '', notes: '' }); setManualBidFile(null) }}>
                                {showManualBidFor === pkg.id ? 'Cancel' : '+ Add bid manually'}
                              </button>
                            </div>

                            {showManualBidFor === pkg.id && (
                              <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', padding: '1rem', marginBottom: '12px' }}>
                                <p style={{ margin: '0 0 12px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Enter bid received by email/phone</p>
                                <div style={{ ...s.grid2, marginBottom: '10px' }} className="rx-grid-2">
                                  <div>
                                    <label style={s.label}>Company name *</label>
                                    <input style={s.input} placeholder="ABC Concrete Co." value={manualBidForm.company_name} onChange={e => setManualBidForm(f => ({ ...f, company_name: e.target.value }))} />
                                  </div>
                                  <div>
                                    <label style={s.label}>Bid amount *</label>
                                    <input style={s.input} type="number" placeholder="0.00" value={manualBidForm.amount} onChange={e => setManualBidForm(f => ({ ...f, amount: e.target.value }))} />
                                  </div>
                                </div>
                                <div style={{ marginBottom: '10px' }}>
                                  <label style={s.label}>Notes</label>
                                  <input style={s.input} placeholder="Inclusions, exclusions, qualifications..." value={manualBidForm.notes} onChange={e => setManualBidForm(f => ({ ...f, notes: e.target.value }))} />
                                </div>
                                <div style={{ marginBottom: '12px' }}>
                                  <label style={s.label}>Attach estimate (PDF/image)</label>
                                  <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={e => setManualBidFile(e.target.files[0] || null)} style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }} />
                                </div>
                                <button style={{ ...s.btn, opacity: submittingManualBid || !manualBidForm.company_name || !manualBidForm.amount ? 0.6 : 1 }} disabled={submittingManualBid || !manualBidForm.company_name || !manualBidForm.amount} onClick={() => submitManualBid(pkg.id)}>
                                  {submittingManualBid ? 'Saving...' : 'Save bid'}
                                </button>
                              </div>
                            )}

                            {submissions.length === 0 ? <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>No bids submitted yet.</p> : showBidCompare === pkg.id ? (() => {
                              const sorted = [...submissions].filter(s => s.status !== 'rejected').sort((a, b) => Number(a.amount) - Number(b.amount))
                              const low = sorted.length > 0 ? Number(sorted[0].amount) : 0
                              return (
                                <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', overflowX: 'auto' }}>
                                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
                                    <thead>
                                      <tr style={{ borderBottom: '1px solid var(--nv-border)' }}>
                                        <th style={{ padding: '10px 12px', textAlign: 'left', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Rank</th>
                                        <th style={{ padding: '10px 12px', textAlign: 'left', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Company</th>
                                        <th style={{ padding: '10px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Bid amount</th>
                                        <th style={{ padding: '10px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>vs Low</th>
                                        <th style={{ padding: '10px 12px', textAlign: 'left', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Notes</th>
                                        <th style={{ padding: '10px 12px' }}></th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {sorted.map((sub, rank) => {
                                        const diff = Number(sub.amount) - low
                                        const isLow = rank === 0
                                        const isAwarded = sub.status === 'awarded'
                                        return (
                                          <tr key={sub.id} style={{ borderBottom: '1px solid var(--nv-border-dim)', background: isLow ? 'rgba(74,222,128,0.04)' : isAwarded ? 'rgba(74,222,128,0.07)' : 'transparent' }}>
                                            <td style={{ padding: '10px 12px', color: isLow ? 'var(--nv-green)' : 'var(--nv-text-secondary)', fontWeight: '700', fontSize: '13px' }}>#{rank + 1}{isLow && ' ★'}</td>
                                            <td style={{ padding: '10px 12px' }}>
                                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <span style={{ color: 'var(--nv-text-primary)', fontWeight: '600' }}>{sub.company_name}</span>
                                                {isAwarded && <span style={s.badge('approved')}>awarded</span>}
                                                {!sub.sub_id && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '4px', padding: '2px 6px' }}>manual</span>}
                                              </div>
                                            </td>
                                            <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: '800', fontSize: '15px', color: isLow ? 'var(--nv-green)' : 'var(--nv-text-primary)' }}>${Number(sub.amount).toLocaleString()}</td>
                                            <td style={{ padding: '10px 12px', textAlign: 'right', color: isLow ? 'var(--nv-text-secondary)' : 'var(--nv-orange-text)', fontSize: '14px', fontWeight: '600' }}>
                                              {isLow ? '—' : `+$${diff.toLocaleString()}`}
                                            </td>
                                            <td style={{ padding: '10px 12px', color: 'var(--nv-text-secondary)', fontSize: '13px', maxWidth: '180px' }}>{sub.notes || '—'}</td>
                                            <td style={{ padding: '10px 12px' }}>
                                              <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                                                {sub.doc_url && <button style={s.btnSm('gray')} onClick={() => openBidDoc(sub.doc_url)}>📎</button>}
                                                {sub.status === 'awarded' && <button style={s.btnSm('gray')} onClick={() => openSubcontractModal(pkg, sub)}>📄</button>}
                                                {sub.status === 'pending' && pkg.status !== 'awarded' && (
                                                  <>
                                                    <button style={s.btnSm('green')} onClick={() => awardBid(sub, pkg.id)}>Award</button>
                                                    <button style={s.btnSm('red')} onClick={async () => { await supabase.from('bid_submissions').update({ status: 'rejected' }).eq('id', sub.id); loadBidDetail(pkg.id) }}>Pass</button>
                                                  </>
                                                )}
                                              </div>
                                            </td>
                                          </tr>
                                        )
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              )
                            })() : submissions.map(sub => (
                              <div key={sub.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px', background: 'var(--nv-surface-alt)', borderRadius: '8px', marginBottom: '6px', flexWrap: 'wrap', gap: '12px', border: sub.status === 'awarded' ? '1px solid var(--nv-green-border)' : '1px solid transparent' }}>
                                <div style={{ flex: 1, minWidth: '180px' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '3px' }}>
                                    <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{sub.company_name}</span>
                                    <span style={s.badge(sub.status === 'awarded' ? 'approved' : sub.status === 'rejected' ? 'rejected' : 'pending')}>{sub.status}</span>
                                    {!sub.sub_id && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '4px', padding: '2px 6px' }}>manual entry</span>}
                                  </div>
                                  {sub.notes && <p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '0', lineHeight: '1.5' }}>{sub.notes}</p>}
                                  <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{new Date(sub.submitted_at).toLocaleDateString()}</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                  <span style={{ fontSize: '20px', fontWeight: '800', color: sub.status === 'awarded' ? 'var(--nv-green)' : 'var(--nv-text-primary)' }}>${Number(sub.amount).toLocaleString()}</span>
                                  {sub.doc_url && (
                                    <button style={s.btnSm('gray')} onClick={() => openBidDoc(sub.doc_url)}>📎 Estimate</button>
                                  )}
                                  {sub.status === 'awarded' && (
                                    <button style={s.btnSm('gray')} onClick={() => openSubcontractModal(pkg, sub)}>📄 Subcontract</button>
                                  )}
                                  {sub.status === 'pending' && pkg.status !== 'awarded' && (
                                    <div style={{ display: 'flex', gap: '6px' }}>
                                      <button style={s.btnSm('green')} onClick={() => awardBid(sub, pkg.id)}>Award</button>
                                      <button style={s.btnSm('red')} onClick={async () => { await supabase.from('bid_submissions').update({ status: 'rejected' }).eq('id', sub.id); loadBidDetail(pkg.id) }}>Pass</button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>

                          </div>

                          {/* ── SCOPE BUILDER / BID LEVELING ── */}
                          <div className={'est-step-panel'} hidden={bidWorkspaceStep !== 'scope' && bidWorkspaceStep !== 'compare'}>
                          <div>
                            <div hidden={bidWorkspaceStep !== 'scope'}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                              <div>
                                <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Scope Builder</span>
                                {(scopeItems[pkg.id] || []).length > 0 && <span style={{ marginLeft: '8px', fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{(scopeItems[pkg.id] || []).length} items</span>}
                              </div>
                              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                <button style={s.btnSm('gray')} onClick={() => { setShowScopeTemplate(showScopeTemplate === pkg.id ? null : pkg.id); if (showScopeTemplate !== pkg.id) loadScopeItems(pkg.id) }}>
                                  {showScopeTemplate === pkg.id ? 'Close templates' : '📋 Templates'}
                                </button>
                                {submissions.length >= 1 && (scopeItems[pkg.id] || []).length >= 1 && (
                                  <button style={s.btnSm('gray')} onClick={() => { setBidWorkspaceStep('compare'); loadLevelingEntries(pkg.id) }}>Compare &amp; price →</button>
                                )}
                                <button style={s.btnSm(addingScopeItem === pkg.id ? 'gray' : 'green')} onClick={() => { setAddingScopeItem(addingScopeItem === pkg.id ? null : pkg.id); if (addingScopeItem !== pkg.id) loadScopeItems(pkg.id) }}>
                                  {addingScopeItem === pkg.id ? 'Done' : '+ Scope item'}
                                </button>
                              </div>
                            </div>

                            {/* Template picker */}
                            {showScopeTemplate === pkg.id && (() => {
                              const TEMPLATES = {
                                'Restaurant / QSR': [
                                  { trade: 'Site Work', description: 'Site preparation & grading' },
                                  { trade: 'Site Work', description: 'Paving & parking lot' },
                                  { trade: 'Site Work', description: 'Landscaping & irrigation' },
                                  { trade: 'Concrete', description: 'Foundation & slab' },
                                  { trade: 'Concrete', description: 'Flatwork & exterior concrete' },
                                  { trade: 'Structural Steel', description: 'Structural steel & erection' },
                                  { trade: 'Rough Carpentry', description: 'Framing & blocking' },
                                  { trade: 'Roofing', description: 'Roofing system' },
                                  { trade: 'Exterior Envelope', description: 'Exterior cladding & EIFS' },
                                  { trade: 'Doors & Hardware', description: 'Doors, frames & hardware' },
                                  { trade: 'Glass & Glazing', description: 'Storefront & glazing' },
                                  { trade: 'Drywall & Insulation', description: 'Drywall, insulation & ACT ceiling' },
                                  { trade: 'Tile', description: 'Tile — kitchen & restrooms' },
                                  { trade: 'Flooring', description: 'Flooring — dining & entry' },
                                  { trade: 'Painting', description: 'Interior & exterior painting' },
                                  { trade: 'Specialties', description: 'Restroom accessories' },
                                  { trade: 'Mechanical/HVAC', description: 'HVAC system' },
                                  { trade: 'Mechanical/HVAC', description: 'Kitchen hood & exhaust' },
                                  { trade: 'Plumbing', description: 'Plumbing rough-in & fixtures' },
                                  { trade: 'Plumbing', description: 'Grease trap' },
                                  { trade: 'Electrical', description: 'Electrical rough-in & panels' },
                                  { trade: 'Electrical', description: 'Lighting & devices' },
                                  { trade: 'Fire Protection', description: 'Fire suppression system' },
                                  { trade: 'General Conditions', description: 'Dumpster & temporary facilities' },
                                ],
                                'Office TI': [
                                  { trade: 'Concrete', description: 'Slab patching & leveling' },
                                  { trade: 'Rough Carpentry', description: 'Framing & blocking' },
                                  { trade: 'Drywall & Insulation', description: 'Drywall, insulation & ceiling' },
                                  { trade: 'Doors & Hardware', description: 'Doors, frames & hardware' },
                                  { trade: 'Glass & Glazing', description: 'Interior glass & glazing' },
                                  { trade: 'Flooring', description: 'Carpet & luxury vinyl tile' },
                                  { trade: 'Tile', description: 'Restroom tile' },
                                  { trade: 'Painting', description: 'Painting' },
                                  { trade: 'Specialties', description: 'Restroom accessories' },
                                  { trade: 'Specialties', description: 'Casework & millwork' },
                                  { trade: 'Mechanical/HVAC', description: 'HVAC / VAV boxes' },
                                  { trade: 'Plumbing', description: 'Plumbing rough-in & fixtures' },
                                  { trade: 'Electrical', description: 'Electrical & lighting' },
                                  { trade: 'Electrical', description: 'Data / low voltage' },
                                  { trade: 'Fire Protection', description: 'Fire suppression modifications' },
                                  { trade: 'General Conditions', description: 'Dumpster & temporary facilities' },
                                ],
                                'Retail Shell': [
                                  { trade: 'Site Work', description: 'Site grading & utilities' },
                                  { trade: 'Site Work', description: 'Paving & parking' },
                                  { trade: 'Concrete', description: 'Foundation & slab' },
                                  { trade: 'Structural Steel', description: 'Structural steel & erection' },
                                  { trade: 'Rough Carpentry', description: 'Framing' },
                                  { trade: 'Roofing', description: 'Roofing system' },
                                  { trade: 'Exterior Envelope', description: 'Exterior walls & façade' },
                                  { trade: 'Doors & Hardware', description: 'Storefront doors' },
                                  { trade: 'Glass & Glazing', description: 'Storefront glazing' },
                                  { trade: 'Mechanical/HVAC', description: 'HVAC rough-in to shell' },
                                  { trade: 'Plumbing', description: 'Plumbing rough-in to shell' },
                                  { trade: 'Electrical', description: 'Electrical service & distribution' },
                                  { trade: 'Fire Protection', description: 'Fire suppression system' },
                                ],
                                'Medical / Clinic': [
                                  { trade: 'Concrete', description: 'Slab patching' },
                                  { trade: 'Rough Carpentry', description: 'Framing & blocking' },
                                  { trade: 'Drywall & Insulation', description: 'Drywall, lead-lined walls & ceiling' },
                                  { trade: 'Doors & Hardware', description: 'Doors, frames & hardware' },
                                  { trade: 'Glass & Glazing', description: 'Interior glass' },
                                  { trade: 'Tile', description: 'Tile — exam rooms & restrooms' },
                                  { trade: 'Flooring', description: 'Sheet vinyl & carpet' },
                                  { trade: 'Painting', description: 'Painting' },
                                  { trade: 'Specialties', description: 'Casework & millwork' },
                                  { trade: 'Specialties', description: 'Restroom accessories' },
                                  { trade: 'Mechanical/HVAC', description: 'HVAC' },
                                  { trade: 'Plumbing', description: 'Plumbing' },
                                  { trade: 'Electrical', description: 'Electrical & lighting' },
                                  { trade: 'Electrical', description: 'Data / nurse call / AV' },
                                  { trade: 'Fire Protection', description: 'Fire suppression' },
                                ],
                              }
                              return (
                                <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', padding: '14px', marginBottom: '12px' }}>
                                  <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', margin: '0 0 10px' }}>Load scope template</p>
                                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
                                    {Object.keys(TEMPLATES).map(tpl => (
                                      <button key={tpl} style={{ ...s.btnSm('gray') }} onClick={() => bulkAddScopeItems(pkg.id, TEMPLATES[tpl])}>
                                        {tpl}
                                      </button>
                                    ))}
                                  </div>
                                  <p style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', margin: 0 }}>Loads standard scope items for that project type. Delete any that don't apply.</p>
                                </div>
                              )
                            })()}

                            {/* Add scope item form */}
                            {addingScopeItem === pkg.id && (
                              <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', padding: '14px', marginBottom: '12px' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr 120px auto', gap: '8px', alignItems: 'flex-end', marginBottom: '10px' }} className="rx-grid-2">
                                  <div>
                                    <label style={s.label}>Trade / Division</label>
                                    <select style={s.input} value={newScopeItemForm.trade} onChange={e => setNewScopeItemForm(f => ({ ...f, trade: e.target.value }))}>
                                      <option value="">— Trade —</option>
                                      {['Site Work','Concrete','Masonry','Structural Steel','Rough Carpentry','Exterior Envelope','Roofing','Doors & Hardware','Glass & Glazing','Drywall & Insulation','Flooring','Tile','Painting','Specialties','Equipment','Mechanical/HVAC','Plumbing','Electrical','Fire Protection','General Conditions'].map(t => (
                                        <option key={t} value={t}>{t}</option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label style={s.label}>Description</label>
                                    <input style={s.input} value={newScopeItemForm.description} onChange={e => setNewScopeItemForm(f => ({ ...f, description: e.target.value }))} placeholder="e.g. Framing & blocking..." onKeyDown={e => e.key === 'Enter' && addScopeItem(pkg.id)} autoFocus />
                                  </div>
                                  <div>
                                    <label style={s.label}>Budget ($)</label>
                                    <input type="number" step="0.01" style={s.input} value={newScopeItemForm.budget_amount} onChange={e => setNewScopeItemForm(f => ({ ...f, budget_amount: e.target.value }))} placeholder="0.00" />
                                  </div>
                                  <button style={{ ...s.btnSm('green'), alignSelf: 'flex-end' }} onClick={() => addScopeItem(pkg.id)}>Add</button>
                                </div>

                              </div>
                            )}

                            <ScopeReview key={pkg.id} onDirtyChange={setScopeDirty} items={scopeItems[pkg.id] || []} plans={plans} openPlan={openPlan} onSave={async (itemId, changes) => {
                              const { data, error } = await supabase.from('bid_scope_items').update(changes).eq('id', itemId).eq('bid_package_id', pkg.id).select('id').single()
                              if (error || !data) throw new Error(error?.message?.includes('scope_review') ? 'Scope review storage is not available yet. Apply the estimating migration before saving review details.' : error?.message || 'Scope could not be saved. Check your access and try again.')
                              await loadScopeItems(pkg.id)
                            }} onDelete={async itemId => {
                              const { data, error } = await supabase.from('bid_scope_items').delete().eq('id', itemId).eq('bid_package_id', pkg.id).select('id').single()
                              if (error || !data) throw new Error(error?.message || 'Scope could not be removed.')
                              await loadScopeItems(pkg.id)
                            }} />
                            </div>
                            {/* Leveling matrix */}
                            {bidWorkspaceStep === 'compare' && (
                              <LevelingMatrix
                                bidPackageId={pkg.id}
                                scopeItems={scopeItems[pkg.id] || []}
                                submissions={submissions}
                                entries={levelingEntries[pkg.id] || []}
                                onEntry={entry => mergeLevelingEntry(pkg.id, entry)}
                                canEdit={canEditBidPackage(profile?.role, profile?.id, pkg)}
                              />
                            )}
                          </div>
                          </div>

                        </div>
                      )}
                    </div>
                  )
                })}
              </>
            )}

            {/* ── NV DIRECTORY ── */}
            {activeTab === 'nv-directory' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                  <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>
                    Internal team — {teamMembers.length} member{teamMembers.length !== 1 ? 's' : ''}
                  </p>
                  <button style={s.btnSm('orange')} onClick={() => { setShowTeamInviteForm(v => !v); setTeamInviteMsg(null) }}>
                    {showTeamInviteForm ? 'Cancel' : '+ Add Team Member'}
                  </button>
                </div>

                {showTeamInviteForm && (
                  <div style={s.formBox}>
                    <p style={s.formTitle}>Invite team member</p>
                    {teamInviteMsg && (
                      <p style={{ fontSize: '14px', color: teamInviteMsg.ok ? 'var(--nv-green)' : 'var(--nv-red)', marginBottom: '1rem', marginTop: 0 }}>{teamInviteMsg.text}</p>
                    )}
                    <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                      <div><label style={s.label}>Email *</label><input style={s.input} type="email" value={teamInviteForm.email} onChange={e => setTeamInviteForm(f => ({ ...f, email: e.target.value }))} placeholder="jane@email.com" /></div>
                      <div><label style={s.label}>Full name</label><input style={s.input} value={teamInviteForm.full_name} onChange={e => setTeamInviteForm(f => ({ ...f, full_name: e.target.value }))} placeholder="Jane Smith" /></div>
                    </div>
                    <div style={{ ...s.grid2, marginBottom: '1.25rem' }} className="rx-grid-2">
                      <div>
                        <label style={s.label}>Role *</label>
                        <select style={s.input} value={teamInviteForm.role} onChange={e => setTeamInviteForm(f => ({ ...f, role: e.target.value }))}>
                          <option value="pm">PM</option>
                          <option value="apm">Assistant PM</option>
                          <option value="super">Superintendent</option>
                          <option value="admin">Office Admin</option>
                          <option value="metal_rep">Metal Buildings Rep</option>
                          <option value="roofing_rep">Commercial Roofing Rep</option>
                        </select>
                      </div>
                      <div><label style={s.label}>Phone</label><input style={s.input} value={teamInviteForm.phone} onChange={e => setTeamInviteForm(f => ({ ...f, phone: e.target.value }))} placeholder="555-0100" /></div>
                    </div>
                    <button style={{ ...s.btnSm('orange'), opacity: teamInviting || !teamInviteForm.email ? 0.6 : 1 }} disabled={teamInviting || !teamInviteForm.email} onClick={inviteTeamMember}>
                      {teamInviting ? 'Sending invite...' : 'Send invite'}
                    </button>
                    <p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '10px', marginBottom: 0 }}>They'll receive an email to set their password and access the system.</p>
                  </div>
                )}
                <div style={{ marginBottom: '1.25rem', padding: '12px 14px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '8px' }}>
                  <p style={{ margin: '0 0 10px', fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Fix existing user access</p>
                  <p style={{ margin: '0 0 10px', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>If a team member can log in but doesn't appear in the list above, use this to repair their profile.</p>
                  {fixProfileMsg && <p style={{ fontSize: '14px', color: fixProfileMsg.ok ? 'var(--nv-green)' : 'var(--nv-red)', margin: '0 0 10px' }}>{fixProfileMsg.text}</p>}
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <div style={{ flex: '1', minWidth: '180px' }}>
                      <label style={s.label}>Email</label>
                      <input style={s.input} type="email" placeholder="zane@email.com" value={fixProfileForm.email} onChange={e => setFixProfileForm(f => ({ ...f, email: e.target.value }))} />
                    </div>
                    <div>
                      <label style={s.label}>Role</label>
                      <select style={s.input} value={fixProfileForm.role} onChange={e => setFixProfileForm(f => ({ ...f, role: e.target.value }))}>
                        <option value="pm">PM</option>
                        <option value="apm">Assistant PM</option>
                        <option value="super">Superintendent</option>
                        <option value="admin">Office Admin</option>
                      </select>
                    </div>
                    <button style={{ ...s.btnSm('orange'), opacity: fixingProfile || !fixProfileForm.email ? 0.6 : 1 }} disabled={fixingProfile || !fixProfileForm.email} onClick={fixProfile}>
                      {fixingProfile ? 'Fixing...' : 'Fix access'}
                    </button>
                  </div>
                </div>

                {teamLoadError ? (
                  <div style={{ ...s.emptyMsg, color: 'var(--nv-red)' }}>Could not load the team list: {teamLoadError}. Refresh to try again.</div>
                ) : teamMembers.length === 0 ? (
                  <div style={s.emptyMsg}>No team members yet. Create accounts in Supabase and assign a role.</div>
                ) : teamMembers.map(member => {
                  const isExp = teamExpandedId === member.id
                  const memberAssigns = pmJobAssigns.filter(a => a.user_id === member.id)
                  return (
                    <div key={member.id} style={s.rowBorder}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 8px', cursor: 'pointer' }}
                        onClick={() => setTeamExpandedId(isExp ? null : member.id)}>
                        <div>
                          <p style={s.company}>{member.full_name || member.email}</p>
                          <p style={s.meta}>{member.email}{member.phone ? ' · ' + member.phone : ''}</p>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <span style={s.roleBadge(member.role)}>{roleLabel(member.role)}</span>
                          <span style={{ color: 'var(--nv-text-secondary)', fontSize: '16px' }}>{isExp ? '▲' : '▼'}</span>
                        </div>
                      </div>

                      {isExp && (
                        <div style={s.detail}>
                          {editingTeamId === member.id ? (
                            <>
                              <p style={{ ...s.detailLabel, marginBottom: '1rem', fontSize: '13px' }}>Edit team member</p>
                              <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                                <div><label style={s.label}>Full name</label><input style={s.input} value={editTeamForm.full_name} onChange={e => setEditTeamForm(f => ({ ...f, full_name: e.target.value }))} placeholder="Jane Smith" /></div>
                                <div><label style={s.label}>Phone</label><input style={s.input} value={editTeamForm.phone} onChange={e => setEditTeamForm(f => ({ ...f, phone: e.target.value }))} placeholder="555-0100" /></div>
                              </div>
                              <div style={{ marginBottom: '12px' }}>
                                <label style={s.label}>Email</label>
                                <input style={s.input} type="email" value={editTeamForm.email || ''} onChange={e => setEditTeamForm(f => ({ ...f, email: e.target.value }))} placeholder="jane@email.com" />
                                {editTeamForm.email && editTeamForm.email !== teamMembers.find(m => m.id === editingTeamId)?.email && (
                                  <p style={{ fontSize: '12px', color: 'var(--nv-orange-text)', marginTop: '4px', marginBottom: 0 }}>A new invite will be sent to this address.</p>
                                )}
                              </div>
                              <div style={{ marginBottom: '1.25rem' }}>
                                <label style={s.label}>Company / title</label>
                                <input style={s.input} value={editTeamForm.company_name} onChange={e => setEditTeamForm(f => ({ ...f, company_name: e.target.value }))} placeholder="Project Manager" />
                              </div>
                              {teamEditMsg && <p style={{ fontSize: '13px', color: teamEditMsg.ok ? 'var(--nv-green)' : 'var(--nv-red)', margin: '0 0 10px', wordBreak: 'break-all' }}>{teamEditMsg.text}</p>}
                              <div style={{ display: 'flex', gap: '8px' }}>
                                <button onClick={saveTeamEdit} disabled={savingTeamEdit} style={{ ...s.btnSm('orange'), opacity: savingTeamEdit ? 0.6 : 1 }}>{savingTeamEdit ? 'Saving...' : 'Save'}</button>
                                <button onClick={() => { setEditingTeamId(null); setTeamEditMsg(null) }} style={s.btnSm('gray')}>Cancel</button>
                              </div>
                            </>
                          ) : (
                            <>
                              {/* Details row */}
                              <div style={{ ...s.detailGrid, marginBottom: '1rem' }}>
                                <div><div style={s.detailLabel}>Email</div><div style={s.detailValue}>{member.email || '—'}</div></div>
                                <div><div style={s.detailLabel}>Phone</div><div style={s.detailValue}>{member.phone || '—'}</div></div>
                                <div><div style={s.detailLabel}>Title</div><div style={s.detailValue}>{member.company_name || '—'}</div></div>
                              </div>

                              {/* Edit / Delete buttons */}
                              <div style={{ display: 'flex', gap: '8px', marginBottom: '1.25rem' }}>
                                <button onClick={() => {
                                  setEditingTeamId(member.id)
                                  setEditTeamForm({ full_name: member.full_name || '', phone: member.phone || '', company_name: member.company_name || '' })
                                  setEditTeamForm(f => ({ ...f, email: member.email || '' }))
                                }} style={s.btnSm('orange')}>Edit details</button>
                                <button className="nv-del" onClick={() => deleteTeamMember(member)} style={s.btnSm('gray')}>Remove</button>
                              </div>

                              {/* Role changer */}
                              <div style={{ marginBottom: '1.25rem' }}>
                                <div style={s.detailLabel}>Role</div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '6px' }}>
                                  <select
                                    style={{ ...s.input, maxWidth: '200px' }}
                                    value={member.role || ''}
                                    onChange={e => updateTeamRole(member.id, e.target.value)}
                                    disabled={updatingRoleId === member.id}
                                  >
                                    {member.role === 'principal' && <option value="principal">Owner</option>}
                                    <option value="pm">PM</option>
                                    <option value="apm">Assistant PM</option>
                                    <option value="super">Superintendent</option>
                                    <option value="admin">Office Admin</option>
                                  </select>
                                  {updatingRoleId === member.id && <span style={s.successInline}>Saving...</span>}
                                  {roleMsg[member.id] && <span style={roleMsg[member.id].ok ? s.successInline : s.errorInline}>{roleMsg[member.id].text}</span>}
                                </div>
                              </div>

                              {/* Job assignments (APM / Super) */}
                              {(member.role === 'apm' || member.role === 'super') && (
                                <div>
                                  <div style={s.detailLabel}>Assigned jobs</div>
                                  {memberAssigns.length === 0 ? (
                                    <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', margin: '6px 0 1rem' }}>Not assigned to any jobs yet.</p>
                                  ) : (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '6px 0 1rem' }}>
                                      {memberAssigns.map(a => (
                                        <span key={a.id} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: 'var(--nv-text-secondary)', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', padding: '4px 10px' }}>
                                          #{a.jobs?.job_number} — {a.jobs?.project_name}
                                          <button className="nv-del" onClick={() => removeApmFromJob(a.id)} style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '14px', padding: '0', lineHeight: 1 }}>×</button>
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  <div style={s.assignBox}>
                                    <p style={s.assignTitle}>Assign to job</p>
                                    <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                                      <select
                                        style={{ ...s.input, maxWidth: '280px' }}
                                        value={teamAssignTarget[member.id] || ''}
                                        onChange={e => setTeamAssignTarget(prev => ({ ...prev, [member.id]: e.target.value }))}
                                      >
                                        <option value="">Select a job...</option>
                                        {nonPreviewJobs.filter(j => !memberAssigns.some(a => a.job_id === j.id)).map(j => (
                                          <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>
                                        ))}
                                      </select>
                                      <button
                                        style={{ ...s.btnSm('orange'), opacity: teamAssigningId === member.id || !teamAssignTarget[member.id] ? 0.6 : 1 }}
                                        disabled={teamAssigningId === member.id || !teamAssignTarget[member.id]}
                                        onClick={() => assignApmToJob(member)}
                                      >
                                        {teamAssigningId === member.id ? 'Assigning...' : 'Assign'}
                                      </button>
                                      {teamAssignMsg[member.id] && (
                                        <span style={teamAssignMsg[member.id].ok ? s.successInline : s.errorInline}>
                                          {teamAssignMsg[member.id].text}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </>
            )}

            {/* ── ESTIMATOR PIPELINE OVERVIEW ── */}
            {activeTab === 'estimator' && estimatorInnerTab === 'overview' && (() => {
              const calcTotal = estimateCalcTotal // shared estimate math (lib/calc-total.js)
              const getStage = (est) => {
                const s = (est.status || 'lead').toLowerCase()
                if (s === 'won' || s === 'accepted') return 'won'
                if (s === 'lost' || s === 'declined') return 'lost'
                if (s === 'sent' || s === 'bid_out') return 'bid_out'
                if (s === 'negotiating') return 'negotiating'
                if (s === 'lead') return 'lead'
                return 'estimating'
              }
              const STAGES = [
                { key: 'lead',        label: 'LEAD',        color: 'var(--nv-text-tertiary)' },
                { key: 'estimating',  label: 'ESTIMATING',  color: 'var(--nv-blue)' },
                { key: 'bid_out',     label: 'BID OUT',     color: 'var(--nv-orange-text)' },
                { key: 'negotiating', label: 'NEGOTIATING', color: 'var(--nv-yellow)' },
                { key: 'won',         label: 'WON',         color: 'var(--nv-green)' },
              ]
              // Shared light-theme column styles; the 3px top stripe is the only stage color.
              const colStyle = (color) => ({ minWidth: '230px', flex: '0 0 230px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderTop: `3px solid ${color}`, borderRadius: '10px', display: 'flex', flexDirection: 'column' })
              const colHdrStyle = { background: 'var(--nv-surface-alt)', padding: '10px 14px', borderBottom: '1px solid var(--nv-border)', borderRadius: '8px 8px 0 0' }
              const colLabelStyle = { fontSize: '12px', fontWeight: '800', color: 'var(--nv-text-primary)', letterSpacing: '2px' }
              const colCountStyle = { fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '99px', padding: '1px 7px' }
              const colTotalStyle = { fontSize: '14px', fontWeight: '800', color: 'var(--nv-text-primary)', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }
              const cardStyle = { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '10px 11px', cursor: 'pointer' }
              const cardAmtStyle = { fontSize: '15px', fontWeight: '800', color: 'var(--nv-text-primary)', fontVariantNumeric: 'tabular-nums' }
              const jobBadgeStyle = { fontSize: '12px', color: 'var(--nv-text-secondary)', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '3px', padding: '2px 6px', display: 'inline-block', marginTop: '5px', fontWeight: '700', letterSpacing: '0.5px', textTransform: 'uppercase' }
              const NEXT = { lead: 'estimating', estimating: 'bid_out', bid_out: 'negotiating', negotiating: 'won' }
              const PREV = { estimating: 'lead', bid_out: 'estimating', negotiating: 'bid_out', won: 'negotiating' }
              const active = estimates.filter(e => !['lost','declined'].includes(e.status))
              const won = estimates.filter(e => ['won','accepted'].includes(e.status))
              const lost = estimates.filter(e => ['lost','declined'].includes(e.status))
              const pipeline = active.filter(e => !['won','accepted'].includes(e.status))
              const completedJobs = (jobs || []).filter(j => j.status === 'complete' && !isHiddenJob(j))
              const activeJobs = (jobs || []).filter(j => isActiveStatusJob(j) && !isHiddenJob(j))
              const pipelineVal = pipeline.reduce((a, e) => a + calcTotal(e), 0)
              const wonVal = won.reduce((a, e) => a + calcTotal(e), 0)
              const completedVal = completedJobs.reduce((a, j) => a + Number(j.adjusted_contract_value || j.contract_value || 0), 0)
              const activeVal = activeJobs.reduce((a, j) => a + Number(j.adjusted_contract_value || j.contract_value || 0), 0)
              const closed = won.length + lost.length
              const winRate = closed > 0 ? Math.round(won.length / closed * 100) : 0
              const withSqft = estimates.filter(e => e.square_footage > 0)
              const avgPsf = withSqft.length > 0 ? Math.round(withSqft.reduce((a, e) => a + calcTotal(e) / e.square_footage, 0) / withSqft.length) : null
              const fmtK = n => n >= 1000000 ? '$' + (n / 1000000).toFixed(1) + 'M' : n >= 1000 ? '$' + Math.round(n / 1000) + 'K' : '$' + Math.round(n)
              return (
                <>
                  {/* Export button + stage picker */}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '1rem', position: 'relative' }}>
                    <button style={{ ...s.btnSm('gray'), fontSize: '13px', padding: '7px 14px', display: 'flex', alignItems: 'center', gap: '6px' }}
                      onClick={() => setPipelineExportOpen(v => !v)}>
                      ↓ Export Report
                    </button>
                    {pipelineExportOpen && (
                      <div style={{ position: 'absolute', top: '36px', right: 0, background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', padding: '14px 16px', zIndex: 50, minWidth: '240px', boxShadow: '0 8px 24px rgba(0,0,0,0.5)' }}>
                        <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', marginBottom: '10px' }}>Include stages</div>
                        {[...STAGES, { key: 'under_construction', label: 'UNDER CONSTRUCTION', color: 'var(--nv-st-ready-fg)' }].map(st => (
                          <label key={st.key} style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', cursor: 'pointer' }}>
                            <input type="checkbox"
                              checked={!!pipelineExportStages[st.key]}
                              onChange={e => setPipelineExportStages(prev => ({ ...prev, [st.key]: e.target.checked }))}
                              style={{ width: '14px', height: '14px', cursor: 'pointer', accentColor: st.color }} />
                            <span style={{ fontSize: '13px', color: pipelineExportStages[st.key] ? st.color : 'var(--nv-text-secondary)', fontWeight: pipelineExportStages[st.key] ? '700' : '400' }}>{st.label}</span>
                          </label>
                        ))}
                        <button style={{ ...s.btn, width: '100%', marginTop: '10px', fontSize: '13px', padding: '8px' }}
                          onClick={() => { setPipelineExportOpen(false); generatePipelineReport(pipelineExportStages) }}>
                          Generate PDF
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Metrics bar */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px', marginBottom: '1.75rem' }} className="rx-grid-4 rx-stats">
                    {[
                      { label: 'Pipeline Value', value: fmtK(pipelineVal), sub: `${pipeline.length} active estimate${pipeline.length !== 1 ? 's' : ''}`, color: 'var(--nv-text-primary)', bg: 'var(--nv-surface-alt)', border: 'var(--nv-border)' },
                      { label: 'Under Construction', value: fmtK(activeVal), sub: `${activeJobs.length} active job${activeJobs.length !== 1 ? 's' : ''}`, color: 'var(--nv-st-ready-fg)', bg: 'var(--nv-surface-alt)', border: 'var(--nv-border)' },
                      { label: 'Won YTD', value: fmtK(wonVal), sub: `${won.length} est. won · ${completedJobs.length} jobs complete`, color: 'var(--nv-green)', bg: 'var(--nv-surface-alt)', border: 'var(--nv-border)' },
                      { label: 'Win Rate', value: `${winRate}%`, sub: `${closed} closed · ${lost.length} lost`, color: winRate >= 50 ? 'var(--nv-green)' : winRate >= 25 ? 'var(--nv-yellow)' : 'var(--nv-red)', bg: 'var(--nv-surface-alt)', border: 'var(--nv-border)' },
                      { label: 'Avg $/SqFt', value: avgPsf ? `$${avgPsf}` : '—', sub: `${withSqft.length} estimate${withSqft.length !== 1 ? 's' : ''} with sqft`, color: 'var(--nv-orange-text)', bg: 'var(--nv-surface-alt)', border: 'var(--nv-border)' },
                    ].map(m => (
                      <div key={m.label} className="nv-metric-card nv-dash-kpi" style={{ background: m.bg, border: `1px solid ${m.border}`, borderRadius: 'var(--nv-radius-panel)', padding: '1rem 1.25rem' }}>
                        <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)', marginBottom: '6px' }}>{m.label}</div>
                        <div style={{ fontSize: '24px', fontWeight: '700', color: m.color, fontVariantNumeric: 'tabular-nums', lineHeight: 1 }}>{m.value}</div>
                        <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginTop: '5px' }}>{m.sub}</div>
                      </div>
                    ))}
                  </div>

                  {/* Kanban columns */}
                  <style>{`.kanban-scroll::-webkit-scrollbar{height:5px}.kanban-scroll::-webkit-scrollbar-track{background:#e5e7eb;border-radius:3px}.kanban-scroll::-webkit-scrollbar-thumb{background:#d1d5db;border-radius:3px}.kanban-scroll::-webkit-scrollbar-thumb:hover{background:#e8590c}`}</style>
                  <div className="kanban-scroll" style={{ transform: 'rotateX(180deg)', overflowX: 'auto', paddingTop: '8px' }}>
                  <div style={{ transform: 'rotateX(180deg)', display: 'flex', gap: '12px' }}>
                    {STAGES.map(stage => {
                      // Converted won estimates show only as their job (Under Construction / Completed).
                      const cards = estimates.filter(e => getStage(e) === stage.key && !(stage.key === 'won' && isConverted(e, jobs)))
                      const colTotal = cards.reduce((a, e) => a + calcTotal(e), 0)
                      return (
                        <div key={stage.key} style={colStyle(stage.color)}>
                          <div style={colHdrStyle}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={colLabelStyle}>{stage.label}</span>
                              <span style={colCountStyle}>{cards.length}</span>
                            </div>
                            {colTotal > 0 && <div style={colTotalStyle}>{fmtK(colTotal)}</div>}
                          </div>
                          <div style={{ padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, minHeight: '100px' }}>
                            {cards.length === 0 && <div style={{ textAlign: 'center', color: 'var(--nv-text-tertiary)', fontSize: '13px', paddingTop: '1.5rem' }}>Empty</div>}
                            {cards.map(est => {
                              const tot = calcTotal(est)
                              const psf = est.square_footage > 0 ? tot / est.square_footage : null
                              return (
                                <div key={est.id} className="nv-kanban-card" style={cardStyle}
                                  onClick={() => { if (!leaveScope()) return; router.push(estimateHrefFromPipeline(est.id)) }}>
                                  <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)', lineHeight: '1.3', marginBottom: '2px' }}>{est.project_name}</div>
                                  {(est.owner_company || est.owner_name) && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '5px' }}>{est.owner_company || est.owner_name}</div>}
                                  <div style={cardAmtStyle}>{fmtK(tot)}</div>
                                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '2px', flexWrap: 'wrap' }}>
                                    {psf && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>${Math.round(psf)}/sqft</span>}
                                    {est.project_type && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '3px', padding: '1px 5px' }}>{est.project_type}</span>}
                                  </div>
                                  <div style={{ display: 'flex', gap: '4px', marginTop: '8px', flexWrap: 'wrap' }} onClick={e => e.stopPropagation()}>
                                    {isPrincipal(profile?.role) && PREV[stage.key] && <button style={{ fontSize: '12px', padding: '2px 6px', background: 'transparent', border: '1px solid var(--nv-border)', borderRadius: '4px', color: 'var(--nv-text-secondary)', cursor: 'pointer' }} onClick={() => moveEstimateStage(est.id, PREV[stage.key])}>← Back</button>}
                                    {isPrincipal(profile?.role) && NEXT[stage.key] && <button style={{ fontSize: '12px', padding: '2px 6px', background: 'transparent', border: '1px solid var(--nv-border-strong)', borderRadius: '4px', color: 'var(--nv-text-primary)', cursor: 'pointer' }} onClick={() => moveEstimateStage(est.id, NEXT[stage.key])}>{STAGES.find(s => s.key === NEXT[stage.key])?.label.charAt(0) + STAGES.find(s => s.key === NEXT[stage.key])?.label.slice(1).toLowerCase().split(' ')[0]} →</button>}
                                    {isPrincipal(profile?.role) && stage.key !== 'won' && <button style={{ fontSize: '12px', padding: '2px 6px', background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '4px', color: 'var(--nv-green)', cursor: 'pointer' }} onClick={() => moveEstimateStage(est.id, 'won')}>Won ✓</button>}
                                    {isPrincipal(profile?.role) && <button style={{ fontSize: '12px', padding: '2px 6px', background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '4px', color: 'var(--nv-red)', cursor: 'pointer' }} onClick={() => moveEstimateStage(est.id, 'lost')}>Lost ✗</button>}
                                  </div>
                                </div>
                              )
                            })}
                            {stage.key === 'lead' && isPrincipal(profile?.role) && (
                              <button style={{ background: 'transparent', border: '1px dashed var(--nv-border-strong)', borderRadius: '8px', color: 'var(--nv-text-primary)', cursor: 'pointer', padding: '10px', fontSize: '13px', textAlign: 'center' }}
                                onClick={() => { setEstimatorInnerTab('estimates'); setShowNewEstimate(true) }}>
                                + New estimate
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}

                    {/* Active jobs column */}
                    {(() => {
                      return (
                        <div style={colStyle('var(--nv-st-ready-fg)')}>
                          <div style={colHdrStyle}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={colLabelStyle}>UNDER CONSTRUCTION</span>
                              <span style={colCountStyle}>{activeJobs.length}</span>
                            </div>
                            {activeVal > 0 && <div style={colTotalStyle}>{fmtK(activeVal)}</div>}
                          </div>
                          <div style={{ padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, minHeight: '100px' }}>
                            {activeJobs.length === 0 && <div style={{ textAlign: 'center', color: 'var(--nv-text-tertiary)', fontSize: '13px', paddingTop: '1.5rem' }}>No active jobs</div>}
                            {activeJobs.map(job => (
                              <div key={job.id} style={cardStyle}
                                onClick={() => router.push(jobHref(job))}>
                                <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)', lineHeight: '1.3', marginBottom: '2px' }}>{job.project_name}</div>
                                {job.job_number && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '5px' }}>#{job.job_number}</div>}
                                {job.contract_value > 0 && <div style={cardAmtStyle}>{fmtK(Number(job.contract_value))}</div>}
                                <div style={jobBadgeStyle}>Active</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )
                    })()}

                    {/* Completed jobs column */}
                    {(() => {
                      return (
                        <div style={colStyle('#7c3aed')}>
                          <div style={colHdrStyle}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={colLabelStyle}>COMPLETED</span>
                              <span style={colCountStyle}>{completedJobs.length}</span>
                            </div>
                            {completedVal > 0 && <div style={colTotalStyle}>{fmtK(completedVal)}</div>}
                          </div>
                          <div style={{ padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, minHeight: '100px' }}>
                            {completedJobs.length === 0 && <div style={{ textAlign: 'center', color: 'var(--nv-text-tertiary)', fontSize: '13px', paddingTop: '1.5rem' }}>No completed jobs</div>}
                            {completedJobs.map(job => (
                              <div key={job.id} style={cardStyle}
                                onClick={() => router.push(jobHref(job))}>
                                <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)', lineHeight: '1.3', marginBottom: '2px' }}>{job.project_name}</div>
                                {job.job_number && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '5px' }}>#{job.job_number}</div>}
                                {job.contract_value > 0 && <div style={cardAmtStyle}>{fmtK(Number(job.contract_value))}</div>}
                                <div style={jobBadgeStyle}>Complete</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )
                    })()}
                  </div>
                  </div>
                </>
              )
            })()}

            {/* ── ESTIMATES (inside Estimator) ── */}
            {activeTab === 'estimator' && estimatorInnerTab === 'estimates' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px 12px', marginBottom: '1.25rem' }}>
                  <p style={{ flex: '1 1 240px', minWidth: 0, margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{estimates.filter(e => !['won','lost','accepted','declined'].includes(e.status)).length} active estimate{estimates.filter(e => !['won','lost','accepted','declined'].includes(e.status)).length !== 1 ? 's' : ''} — won/lost are in Archive</p>
                  {isPrincipal(profile?.role) && <button style={{ ...s.btn, flexShrink: 0, whiteSpace: 'nowrap' }} onClick={() => { setShowNewEstimate(v => !v); setExpandedEstimate(null); setEstimateForm({ project_name: '', address: '', owner_name: '', owner_company: '', owner_email: '', owner_phone: '', notes: '', markup_pct: '', markup_flat: '', taxable: false, tax_rate: String(DEFAULT_TAX_RATE), square_footage: '', project_type: '' }); setEstimateLines([{ description: '', amount: '', scope: '' }]) }}>{showNewEstimate ? 'Cancel' : '+ New estimate'}</button>}
                </div>

                {showNewEstimate && (
                  <div style={s.formBox}>
                    <p style={s.formTitle}>New estimate</p>
                    <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                      <div><label style={s.label}>Project name *</label><input style={s.input} value={estimateForm.project_name} onChange={e => setEstimateForm(f => ({ ...f, project_name: e.target.value }))} placeholder="Project name" /></div>
                      <div><label style={s.label}>Address</label><input style={s.input} value={estimateForm.address} onChange={e => setEstimateForm(f => ({ ...f, address: e.target.value }))} placeholder="123 Main St, City, ST" /></div>
                    </div>
                    <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                      <div><label style={s.label}>Owner / Contact name</label><input style={s.input} value={estimateForm.owner_name} onChange={e => setEstimateForm(f => ({ ...f, owner_name: e.target.value }))} placeholder="John Smith" /></div>
                      <div><label style={s.label}>Company</label><input style={s.input} value={estimateForm.owner_company} onChange={e => setEstimateForm(f => ({ ...f, owner_company: e.target.value }))} placeholder="ABC Properties" /></div>
                    </div>
                    <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                      <div><label style={s.label}>Email</label><input type="email" style={s.input} value={estimateForm.owner_email} onChange={e => setEstimateForm(f => ({ ...f, owner_email: e.target.value }))} placeholder="owner@example.com" /></div>
                      <div><label style={s.label}>Phone</label><input style={s.input} value={estimateForm.owner_phone} onChange={e => setEstimateForm(f => ({ ...f, owner_phone: e.target.value }))} placeholder="555-0100" /></div>
                    </div>
                    <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                      <div>
                        <label style={s.label}>Project type</label>
                        <select style={s.input} value={estimateForm.project_type} onChange={e => setEstimateForm(f => ({ ...f, project_type: e.target.value }))}>
                          <option value="">— Select —</option>
                          {['Office TI', 'Retail TI', 'Restaurant', 'Medical', 'Industrial', 'Warehouse', 'Multifamily', 'Ground-up', 'Renovation', 'Other'].map(t => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </div>
                      <div><label style={s.label}>Square footage</label><input type="number" min="0" style={s.input} value={estimateForm.square_footage} onChange={e => setEstimateForm(f => ({ ...f, square_footage: e.target.value }))} placeholder="e.g. 5000" /></div>
                    </div>
                    <div style={{ marginBottom: '1.25rem' }}>
                      <label style={s.label}>Scope of work / notes</label>
                      <textarea style={{ ...s.input, minHeight: '80px', resize: 'vertical' }} value={estimateForm.notes} onChange={e => setEstimateForm(f => ({ ...f, notes: e.target.value }))} placeholder="Describe the scope of work..." />
                    </div>
                    <div style={{ marginBottom: '1.25rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <label style={s.label}>Schedule of values <span style={{ color: 'var(--nv-text-secondary)', fontWeight: '400' }}>(enter your costs)</span></label>
                        <button type="button" style={s.btnSm('green')} onClick={() => setEstimateLines(l => [...l, { description: '', amount: '', scope: '', markup_pct: '', markup_flat: '' }])}>+ Add line</button>
                      </div>
                      <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', overflow: 'hidden' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 62px 72px 40px', padding: '8px 12px', borderBottom: '1px solid var(--nv-border)', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>
                          <div>Description</div><div style={{ textAlign: 'right' }}>Cost</div><div style={{ textAlign: 'center' }}>Markup %</div><div style={{ textAlign: 'center' }}>Markup $</div><div></div>
                        </div>
                        {estimateLines.map((line, idx) => (
                          <div key={idx} style={{ borderBottom: idx < estimateLines.length - 1 ? '1px solid var(--nv-border-dim)' : 'none' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 62px 72px 40px', alignItems: 'center' }}>
                              <input style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', borderRight: '1px solid var(--nv-border-dim)' }} value={line.description} onChange={e => setEstimateLines(l => l.map((x, i) => i === idx ? { ...x, description: e.target.value } : x))} placeholder={`Line item ${idx + 1}`} />
                              <input type="number" step="0.01" style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', textAlign: 'right', borderRight: '1px solid var(--nv-border-dim)' }} value={line.amount} onChange={e => setEstimateLines(l => l.map((x, i) => i === idx ? { ...x, amount: e.target.value } : x))} placeholder="0.00" />
                              <input type="number" step="0.1" min="0" style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', textAlign: 'center', borderRight: '1px solid var(--nv-border-dim)', fontSize: '13px', padding: '0 4px' }} value={line.markup_pct} onChange={e => setEstimateLines(l => l.map((x, i) => i === idx ? { ...x, markup_pct: e.target.value } : x))} placeholder="%" />
                              <input type="number" step="1" min="0" style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', textAlign: 'center', borderRight: '1px solid var(--nv-border-dim)', fontSize: '13px', padding: '0 4px' }} value={line.markup_flat} onChange={e => setEstimateLines(l => l.map((x, i) => i === idx ? { ...x, markup_flat: e.target.value } : x))} placeholder="$" />
                              <button className="nv-del" style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '18px', padding: 0, width: '40px', textAlign: 'center' }} onClick={() => setEstimateLines(l => l.filter((_, i) => i !== idx))}>×</button>
                            </div>
                            <textarea
                              rows={1}
                              value={line.scope || ''}
                              onChange={e => setEstimateLines(l => l.map((x, i) => i === idx ? { ...x, scope: e.target.value } : x))}
                              onInput={e => { e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px' }}
                              placeholder="Scope of work (optional)"
                              style={{ display: 'block', width: '100%', padding: '5px 12px', background: 'var(--nv-surface-alt)', border: 'none', borderTop: '1px solid var(--nv-border-dim)', color: 'var(--nv-text-secondary)', fontSize: '13px', resize: 'none', outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit', lineHeight: '1.5', minHeight: '28px', overflow: 'hidden' }}
                            />
                          </div>
                        ))}
                        {(() => {
                          // Shared estimate math (lib/calc-total.js); an invalid
                          // in-progress tax entry previews at the default rate.
                          const newBd = estimateBreakdown(validateTaxRate(normalizeTaxRateInput(estimateForm.tax_rate)).error ? { ...estimateForm, tax_rate: null } : estimateForm, estimateLines)
                          const rawTotal = newBd.raw
                          const taxAmt = newBd.tax
                          const markupAmt = newBd.markup
                          const grandTotal = newBd.total
                          const fmt2 = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                          const hasExtra = estimateForm.taxable || markupAmt > 0
                          return (
                            <div style={{ padding: '10px 12px', background: 'var(--nv-surface-alt)', borderTop: '1px solid var(--nv-border)' }}>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px 40px', marginBottom: hasExtra ? '4px' : 0 }}>
                                <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)', textAlign: 'right' }}>Cost subtotal:</div>
                                <div style={{ textAlign: 'right', fontWeight: '700', color: 'var(--nv-text-secondary)', fontSize: '14px', fontFamily: 'monospace' }}>{fmt2(rawTotal)}</div>
                                <div></div>
                              </div>
                              {taxAmt > 0 && (
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px 40px', marginBottom: '4px' }}>
                                  <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', textAlign: 'right' }}>{taxLabel(newBd)}:</div>
                                  <div style={{ textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '14px', fontFamily: 'monospace' }}>+{fmt2(taxAmt)}</div>
                                  <div></div>
                                </div>
                              )}
                              {markupAmt > 0 && (
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px 40px', marginBottom: '4px' }}>
                                  <div style={{ fontSize: '13px', color: 'var(--nv-orange-text)', textAlign: 'right' }}>Markup (all lines):</div>
                                  <div style={{ textAlign: 'right', color: 'var(--nv-orange-text)', fontSize: '14px', fontFamily: 'monospace' }}>+{fmt2(markupAmt)}</div>
                                  <div></div>
                                </div>
                              )}
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px 40px', borderTop: hasExtra ? '1px solid var(--nv-border)' : 'none', paddingTop: hasExtra ? '6px' : 0, marginTop: hasExtra ? '2px' : 0 }}>
                                <div style={{ fontSize: '13px', fontWeight: '700', color: hasExtra ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)', textAlign: 'right' }}>{hasExtra ? 'Owner total:' : 'Total:'}</div>
                                <div style={{ textAlign: 'right', fontWeight: '800', color: 'var(--nv-orange-text)', fontSize: hasExtra ? '15px' : '14px', fontFamily: 'monospace' }}>{fmt2(grandTotal)}</div>
                                <div></div>
                              </div>
                            </div>
                          )
                        })()}
                      </div>
                    </div>
                    <div style={{ marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '16px', padding: '12px 14px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Markup</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <input type="number" min="0" max="200" step="0.5" style={{ ...s.input, width: '80px', padding: '6px 10px', textAlign: 'center' }}
                          value={estimateForm.markup_pct}
                          onChange={e => setEstimateForm(f => ({ ...f, markup_pct: e.target.value }))}
                          placeholder="0" />
                        <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>%</span>
                      </div>
                      <span style={{ fontSize: '13px', color: 'var(--nv-text-primary)' }}>or</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>$</span>
                        <input type="number" min="0" step="0.01" style={{ ...s.input, width: '110px', padding: '6px 10px', textAlign: 'center' }}
                          value={estimateForm.markup_flat}
                          onChange={e => setEstimateForm(f => ({ ...f, markup_flat: e.target.value }))}
                          placeholder="0.00" />
                        <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>flat</span>
                      </div>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', color: estimateForm.taxable ? 'var(--nv-text-primary)' : 'var(--nv-text-secondary)' }}>
                        <input type="checkbox" checked={!!estimateForm.taxable} onChange={e => setEstimateForm(f => ({ ...f, taxable: e.target.checked }))} style={{ width: '14px', height: '14px', cursor: 'pointer' }} />
                        Taxable — sales tax on raw cost (not marked up)
                      </label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '13px', color: 'var(--nv-text-primary)' }}>Tax rate</span>
                        <input type="number" min="0" max={MAX_TAX_RATE} step="0.001" inputMode="decimal" style={{ ...s.input, width: '90px', padding: '6px 10px', textAlign: 'center', ...(validateTaxRate(normalizeTaxRateInput(estimateForm.tax_rate)).error ? { borderColor: 'var(--nv-red)' } : {}) }}
                          value={estimateForm.tax_rate ?? DEFAULT_TAX_RATE}
                          onChange={e => setEstimateForm(f => ({ ...f, tax_rate: e.target.value }))}
                          placeholder={String(DEFAULT_TAX_RATE)} />
                        <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>%</span>
                        {validateTaxRate(normalizeTaxRateInput(estimateForm.tax_rate)).error && <span style={{ fontSize: '12px', color: 'var(--nv-red)' }}>{validateTaxRate(normalizeTaxRateInput(estimateForm.tax_rate)).error}</span>}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button style={{ ...s.btn, opacity: savingEstimate || !estimateForm.project_name ? 0.6 : 1 }} disabled={savingEstimate || !estimateForm.project_name} onClick={saveEstimate}>{savingEstimate ? 'Saving...' : 'Save estimate'}</button>
                      <button style={s.btnGray} onClick={() => { setShowNewEstimate(false); setEstimateForm({ project_name: '', address: '', owner_name: '', owner_company: '', owner_email: '', owner_phone: '', notes: '', markup_pct: '', markup_flat: '', taxable: false, tax_rate: String(DEFAULT_TAX_RATE), square_footage: '', project_type: '' }); setEstimateLines([{ description: '', amount: '', scope: '' }]) }}>Cancel</button>
                    </div>
                  </div>
                )}

                <EstimatorHome
                  estimates={estimates.filter(e => !['won','lost','accepted','declined'].includes(e.status))}
                  onOpen={(est) => router.push('/estimate/' + est.id)}
                />

                {false && estimates.filter(e => !['won','lost','accepted','declined'].includes(e.status)).map(est => {
                  const isExp = expandedEstimate === est.id
                  const lines = est.estimate_line_items || []
                  const globalPct = Number(est.markup_pct || 0)
                  const estBd = estimateBreakdown(est, lines) // shared estimate math
                  const rawTotal = estBd.raw
                  const estTaxAmt = estBd.tax
                  const total = Math.round(estBd.total * 100) / 100
                  const psf = est.square_footage > 0 ? Math.round(total / est.square_footage) : null
                  const stageLabels = { lead: { label: 'Lead', color: 'var(--nv-text-tertiary)', bg: 'var(--nv-surface-inset)', border: 'var(--nv-border-strong)' }, estimating: { label: 'Estimating', color: 'var(--nv-blue)', bg: 'var(--nv-blue-bg)', border: 'var(--nv-blue-border)' }, bid_out: { label: 'Bid Out', color: 'var(--nv-orange-text)', bg: '#fff7ed', border: '#fed7aa' }, negotiating: { label: 'Negotiating', color: 'var(--nv-yellow)', bg: 'var(--nv-tint-amber)', border: 'var(--nv-st-pending-bd)' }, sent: { label: 'Bid Out', color: 'var(--nv-orange-text)', bg: '#fff7ed', border: '#fed7aa' }, draft: { label: 'Estimating', color: 'var(--nv-blue)', bg: 'var(--nv-blue-bg)', border: 'var(--nv-blue-border)' } }
                  const stageCfg = stageLabels[est.status] || { label: est.status, color: 'var(--nv-text-secondary)', bg: 'var(--nv-surface-inset)', border: 'var(--nv-border-strong)' }
                  const isEditingEst = editingEstimate === est.id
                  return (
                    <div key={est.id} style={s.rowBorder}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 8px', cursor: 'pointer' }}
                        onClick={() => { const newId = isExp ? null : est.id; setExpandedEstimate(newId); if (newId) loadEstDocs(newId) }}>
                        <div>
                          <p style={s.company}>{est.project_name}{est.project_type ? <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', fontWeight: '400', marginLeft: '8px' }}>{est.project_type}</span> : null}</p>
                          <p style={s.meta}>{est.estimate_number} · {fmtDate(est.created_at)}{est.owner_name ? ' · ' + est.owner_name : ''}{psf ? ` · $${psf}/sqft` : ''}</p>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <span style={{ fontSize: '16px', fontWeight: '800', color: 'var(--nv-text-primary)' }}>${total.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                          <span style={{ padding: '3px 10px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', letterSpacing: '1px', textTransform: 'uppercase', background: stageCfg.bg, color: stageCfg.color, border: `1px solid ${stageCfg.border}` }}>{stageCfg.label}</span>
                          <span style={{ color: 'var(--nv-text-secondary)', fontSize: '16px' }}>{isExp ? '▲' : '▼'}</span>
                        </div>
                      </div>

                      {isExp && (
                        <div style={s.detail}>
                          {isEditingEst ? (
                            <>
                              <p style={{ ...s.detailLabel, marginBottom: '1rem', fontSize: '13px' }}>Edit estimate</p>
                              <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                                <div><label style={s.label}>Project name</label><input style={s.input} value={editEstimateForm.project_name} onChange={e => setEditEstimateForm(f => ({ ...f, project_name: e.target.value }))} /></div>
                                <div><label style={s.label}>Address</label><input style={s.input} value={editEstimateForm.address} onChange={e => setEditEstimateForm(f => ({ ...f, address: e.target.value }))} /></div>
                              </div>
                              <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                                <div><label style={s.label}>Owner name</label><input style={s.input} value={editEstimateForm.owner_name} onChange={e => setEditEstimateForm(f => ({ ...f, owner_name: e.target.value }))} /></div>
                                <div><label style={s.label}>Company</label><input style={s.input} value={editEstimateForm.owner_company} onChange={e => setEditEstimateForm(f => ({ ...f, owner_company: e.target.value }))} /></div>
                              </div>
                              <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                                <div><label style={s.label}>Email</label><input style={s.input} value={editEstimateForm.owner_email} onChange={e => setEditEstimateForm(f => ({ ...f, owner_email: e.target.value }))} /></div>
                                <div><label style={s.label}>Phone</label><input style={s.input} value={editEstimateForm.owner_phone} onChange={e => setEditEstimateForm(f => ({ ...f, owner_phone: e.target.value }))} /></div>
                              </div>
                              <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                                <div>
                                  <label style={s.label}>Stage</label>
                                  <select style={s.input} value={editEstimateForm.status} onChange={e => setEditEstimateForm(f => ({ ...f, status: e.target.value }))}>
                                    <option value="lead">Lead</option>
                                    <option value="estimating">Estimating</option>
                                    <option value="bid_out">Bid Out</option>
                                    <option value="negotiating">Negotiating</option>
                                    <option value="won">Won</option>
                                    <option value="lost">Lost</option>
                                  </select>
                                </div>
                              </div>
                              <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                                <div>
                                  <label style={s.label}>Project type</label>
                                  <select style={s.input} value={editEstimateForm.project_type || ''} onChange={e => setEditEstimateForm(f => ({ ...f, project_type: e.target.value }))}>
                                    <option value="">— Select —</option>
                                    {['Office TI', 'Retail TI', 'Restaurant', 'Medical', 'Industrial', 'Warehouse', 'Multifamily', 'Ground-up', 'Renovation', 'Other'].map(t => <option key={t} value={t}>{t}</option>)}
                                  </select>
                                </div>
                                <div><label style={s.label}>Square footage</label><input type="number" min="0" style={s.input} value={editEstimateForm.square_footage || ''} onChange={e => setEditEstimateForm(f => ({ ...f, square_footage: e.target.value }))} placeholder="e.g. 5000" /></div>
                              </div>
                              <div style={{ marginBottom: '1.25rem' }}>
                                <label style={s.label}>Scope / notes</label>
                                <textarea style={{ ...s.input, minHeight: '80px', resize: 'vertical' }} value={editEstimateForm.notes} onChange={e => setEditEstimateForm(f => ({ ...f, notes: e.target.value }))} />
                              </div>
                              <div style={{ marginBottom: '1.25rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                  <label style={s.label}>Schedule of values <span style={{ color: 'var(--nv-text-secondary)', fontWeight: '400' }}>(enter your costs)</span></label>
                                  <button type="button" style={s.btnSm('green')} onClick={() => setEditEstimateLines(l => [...l, { description: '', amount: '', scope: '', markup_pct: '', markup_flat: '' }])}>+ Add line</button>
                                </div>
                                <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', overflow: 'hidden' }}>
                                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 62px 72px 40px', padding: '8px 12px', borderBottom: '1px solid var(--nv-border)', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>
                                    <div>Description</div><div style={{ textAlign: 'right' }}>Cost</div><div style={{ textAlign: 'center' }}>Markup %</div><div style={{ textAlign: 'center' }}>Markup $</div><div></div>
                                  </div>
                                  {editEstimateLines.map((line, idx) => (
                                    <div key={idx} style={{ borderBottom: idx < editEstimateLines.length - 1 ? '1px solid var(--nv-border-dim)' : 'none' }}>
                                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 62px 72px 40px', alignItems: 'center' }}>
                                        <input style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', borderRight: '1px solid var(--nv-border-dim)' }} value={line.description} onChange={e => setEditEstimateLines(l => l.map((x, i) => i === idx ? { ...x, description: e.target.value } : x))} />
                                        <input type="number" step="0.01" style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', textAlign: 'right', borderRight: '1px solid var(--nv-border-dim)' }} value={line.amount} onChange={e => setEditEstimateLines(l => l.map((x, i) => i === idx ? { ...x, amount: e.target.value } : x))} />
                                        <input type="number" step="0.1" min="0" style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', textAlign: 'center', borderRight: '1px solid var(--nv-border-dim)', fontSize: '13px', padding: '0 4px' }} value={line.markup_pct} onChange={e => setEditEstimateLines(l => l.map((x, i) => i === idx ? { ...x, markup_pct: e.target.value } : x))} placeholder="%" />
                                        <input type="number" step="1" min="0" style={{ ...s.input, border: 'none', borderRadius: 0, background: 'transparent', textAlign: 'center', borderRight: '1px solid var(--nv-border-dim)', fontSize: '13px', padding: '0 4px' }} value={line.markup_flat} onChange={e => setEditEstimateLines(l => l.map((x, i) => i === idx ? { ...x, markup_flat: e.target.value } : x))} placeholder="$" />
                                        <button className="nv-del" style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '18px', padding: 0, width: '40px', textAlign: 'center' }} onClick={() => setEditEstimateLines(l => l.filter((_, i) => i !== idx))}>×</button>
                                      </div>
                                      <textarea
                                        rows={1}
                                        value={line.scope || ''}
                                        onChange={e => setEditEstimateLines(l => l.map((x, i) => i === idx ? { ...x, scope: e.target.value } : x))}
                                        onInput={e => { e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px' }}
                                        placeholder="Scope of work (optional)"
                                        style={{ display: 'block', width: '100%', padding: '5px 12px', background: 'var(--nv-surface-alt)', border: 'none', borderTop: '1px solid var(--nv-border-dim)', color: 'var(--nv-text-secondary)', fontSize: '13px', resize: 'none', outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit', lineHeight: '1.5', minHeight: '28px', overflow: 'hidden' }}
                                      />
                                    </div>
                                  ))}
                                  {(() => {
                                    const editBd = estimateBreakdown(validateTaxRate(normalizeTaxRateInput(editEstimateForm.tax_rate)).error ? { ...editEstimateForm, tax_rate: null } : editEstimateForm, editEstimateLines)
                                    const editRaw = editBd.raw
                                    const editTaxAmt = editBd.tax
                                    const editMarkupAmt = editBd.markup
                                    const editGrand = editBd.total
                                    const fmt2 = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                                    const editHasExtra = editEstimateForm.taxable || editMarkupAmt > 0
                                    return (
                                      <div style={{ padding: '10px 12px', background: 'var(--nv-surface-alt)', borderTop: '1px solid var(--nv-border)' }}>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px 40px', marginBottom: editHasExtra ? '4px' : 0 }}>
                                          <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)', textAlign: 'right' }}>Cost subtotal:</div>
                                          <div style={{ textAlign: 'right', fontWeight: '700', color: 'var(--nv-text-secondary)', fontSize: '14px', fontFamily: 'monospace' }}>{fmt2(editRaw)}</div>
                                          <div></div>
                                        </div>
                                        {editTaxAmt > 0 && (
                                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px 40px', marginBottom: '4px' }}>
                                            <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', textAlign: 'right' }}>{taxLabel(editBd)}:</div>
                                            <div style={{ textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '14px', fontFamily: 'monospace' }}>+{fmt2(editTaxAmt)}</div>
                                            <div></div>
                                          </div>
                                        )}
                                        {editMarkupAmt > 0 && (
                                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px 40px', marginBottom: '4px' }}>
                                            <div style={{ fontSize: '13px', color: 'var(--nv-orange-text)', textAlign: 'right' }}>Markup (all lines):</div>
                                            <div style={{ textAlign: 'right', color: 'var(--nv-orange-text)', fontSize: '14px', fontFamily: 'monospace' }}>+{fmt2(editMarkupAmt)}</div>
                                            <div></div>
                                          </div>
                                        )}
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px 40px', borderTop: editHasExtra ? '1px solid var(--nv-border-dim)' : 'none', paddingTop: editHasExtra ? '6px' : 0, marginTop: editHasExtra ? '2px' : 0 }}>
                                          <div style={{ fontSize: '13px', fontWeight: '700', color: editHasExtra ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)', textAlign: 'right' }}>{editHasExtra ? 'Owner total:' : 'Total:'}</div>
                                          <div style={{ textAlign: 'right', fontWeight: '800', color: 'var(--nv-orange-text)', fontSize: editHasExtra ? '15px' : '14px', fontFamily: 'monospace' }}>{fmt2(editGrand)}</div>
                                          <div></div>
                                        </div>
                                      </div>
                                    )
                                  })()}
                                </div>
                              </div>
                              <div style={{ marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '16px', padding: '12px 14px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Markup</span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <input type="number" min="0" max="200" step="0.5" style={{ ...s.input, width: '80px', padding: '6px 10px', textAlign: 'center' }}
                                    value={editEstimateForm.markup_pct}
                                    onChange={e => setEditEstimateForm(f => ({ ...f, markup_pct: e.target.value }))}
                                    placeholder="0" />
                                  <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>%</span>
                                </div>
                                <span style={{ fontSize: '13px', color: 'var(--nv-text-primary)' }}>or</span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>$</span>
                                  <input type="number" min="0" step="0.01" style={{ ...s.input, width: '110px', padding: '6px 10px', textAlign: 'center' }}
                                    value={editEstimateForm.markup_flat}
                                    onChange={e => setEditEstimateForm(f => ({ ...f, markup_flat: e.target.value }))}
                                    placeholder="0.00" />
                                  <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>flat</span>
                                </div>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', color: editEstimateForm.taxable ? 'var(--nv-text-primary)' : 'var(--nv-text-secondary)' }}>
                                  <input type="checkbox" checked={!!editEstimateForm.taxable} onChange={e => setEditEstimateForm(f => ({ ...f, taxable: e.target.checked }))} style={{ width: '14px', height: '14px', cursor: 'pointer' }} />
                                  Taxable — sales tax on raw cost (not marked up)
                                </label>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <span style={{ fontSize: '13px', color: 'var(--nv-text-primary)' }}>Tax rate</span>
                                  <input type="number" min="0" max={MAX_TAX_RATE} step="0.001" inputMode="decimal" style={{ ...s.input, width: '90px', padding: '6px 10px', textAlign: 'center' }}
                                    value={editEstimateForm.tax_rate ?? DEFAULT_TAX_RATE}
                                    onChange={e => setEditEstimateForm(f => ({ ...f, tax_rate: e.target.value }))}
                                    placeholder={String(DEFAULT_TAX_RATE)} />
                                  <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>%</span>
                                  {validateTaxRate(normalizeTaxRateInput(editEstimateForm.tax_rate)).error && <span style={{ fontSize: '12px', color: 'var(--nv-red)' }}>{validateTaxRate(normalizeTaxRateInput(editEstimateForm.tax_rate)).error}</span>}
                                </div>
                              </div>
                              <div style={{ display: 'flex', gap: '8px' }}>
                                <button style={{ ...s.btnSm('orange'), opacity: savingEstimateEdit ? 0.6 : 1 }} disabled={savingEstimateEdit} onClick={saveEstimateEdit}>{savingEstimateEdit ? 'Saving...' : 'Save changes'}</button>
                                <button style={s.btnSm('gray')} onClick={() => setEditingEstimate(null)}>Cancel</button>
                              </div>
                            </>
                          ) : (
                            <>
                              <div style={{ ...s.detailGrid, marginBottom: '1rem' }}>
                                <div><div style={s.detailLabel}>Owner / Contact</div><div style={s.detailValue}>{[est.owner_name, est.owner_company].filter(Boolean).join(' · ') || '—'}</div></div>
                                <div><div style={s.detailLabel}>Address</div><div style={s.detailValue}>{est.address || '—'}</div></div>
                                <div><div style={s.detailLabel}>Email</div><div style={s.detailValue}>{est.owner_email || '—'}</div></div>
                                <div><div style={s.detailLabel}>Phone</div><div style={s.detailValue}>{est.owner_phone || '—'}</div></div>
                              </div>
                              {est.notes && (
                                <div style={{ marginBottom: '1rem' }}>
                                  <div style={s.detailLabel}>Scope / notes</div>
                                  <div style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', whiteSpace: 'pre-wrap', marginTop: '4px', lineHeight: 1.6 }}>{est.notes}</div>
                                </div>
                              )}
                              {lines.length > 0 && (
                                <div style={{ marginBottom: '1.25rem' }}>
                                  <div style={s.detailLabel}>Schedule of values</div>
                                  <div style={{ marginTop: '8px', border: '1px solid var(--nv-border)', borderRadius: '6px', overflow: 'hidden' }}>
                                    {lines.map((l, i) => (
                                      <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 12px', borderBottom: i < lines.length - 1 ? '1px solid var(--nv-border-dim)' : 'none', fontSize: '14px' }}>
                                        <span style={{ color: 'var(--nv-text-primary)' }}>{l.description}</span>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                          <span style={{ color: 'var(--nv-text-secondary)', fontFamily: 'monospace', fontSize: '13px' }}>${Number(l.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                                          {globalPct > 0 && <span style={{ color: 'var(--nv-text-primary)', fontWeight: '600', fontFamily: 'monospace' }}>${Math.round(Number(l.amount) * (1 + globalPct / 100) * 100 / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>}
                                          {globalPct === 0 && <span style={{ color: 'var(--nv-text-primary)', fontWeight: '600', fontFamily: 'monospace' }}>${Number(l.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>}
                                        </div>
                                      </div>
                                    ))}
                                    {(est.taxable || globalPct > 0) && (
                                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--nv-surface-alt)', borderTop: '1px solid var(--nv-border)', fontSize: '13px' }}>
                                        <span style={{ color: 'var(--nv-text-secondary)' }}>Cost subtotal</span>
                                        <span style={{ color: 'var(--nv-text-secondary)', fontFamily: 'monospace' }}>${rawTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                                      </div>
                                    )}
                                    {est.taxable && (
                                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--nv-surface-alt)', borderTop: '1px solid var(--nv-border)', fontSize: '13px' }}>
                                        <span style={{ color: 'var(--nv-text-secondary)' }}>{taxLabel(estBd)}</span>
                                        <span style={{ color: 'var(--nv-text-secondary)', fontFamily: 'monospace' }}>+${estTaxAmt.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                                      </div>
                                    )}
                                    {globalPct > 0 && (
                                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', background: 'var(--nv-surface-alt)', borderTop: '1px solid var(--nv-border)', fontSize: '13px' }}>
                                        <span style={{ color: 'var(--nv-orange-text)' }}>Markup ({globalPct}%)</span>
                                        <span style={{ color: 'var(--nv-orange-text)', fontFamily: 'monospace' }}>+${Math.round(rawTotal * globalPct / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                                      </div>
                                    )}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 12px', background: 'var(--nv-surface-alt)', borderTop: '2px solid var(--nv-border-dim)', fontWeight: '800' }}>
                                      <span style={{ color: 'var(--nv-text-secondary)', fontSize: '13px' }}>{(est.taxable || globalPct > 0) ? 'Owner total' : 'Total'}</span>
                                      <span style={{ color: 'var(--nv-orange-text)', fontFamily: 'monospace', fontSize: '15px' }}>${total.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                                    </div>
                                  </div>
                                </div>
                              )}
                              <div style={{ marginBottom: '1rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                                  <div style={s.detailLabel}>Estimate documents</div>
                                  <label style={{ ...s.btnSm('orange'), cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    {uploadingEstDoc === est.id ? 'Uploading...' : '+ Upload doc'}
                                    <input type="file" accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg" style={{ display: 'none' }}
                                      disabled={uploadingEstDoc === est.id}
                                      onChange={e => e.target.files[0] && uploadEstDoc(est.id, e.target.files[0])} />
                                  </label>
                                </div>
                                {!(estDocs[est.id] || []).length ? (
                                  <p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: 0 }}>No documents uploaded.</p>
                                ) : (estDocs[est.id] || []).map(doc => (
                                  <div key={doc.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 10px', background: 'var(--nv-surface-alt)', borderRadius: '6px', marginBottom: '4px' }}>
                                    <span style={{ fontSize: '13px', color: 'var(--nv-text-primary)' }}>📄 {doc.file_name}</span>
                                    <button style={s.btnSm('gray')} onClick={() => openEstDoc(doc.storage_path)}>Open</button>
                                  </div>
                                ))}
                              </div>
                              {isPrincipal(profile?.role) && (() => {
                                const apms = teamMembers.filter(m => m.role === 'apm')
                                if (!apms.length) return null
                                return (
                                  <div style={{ marginBottom: '1rem', padding: '12px 14px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-dim)', borderRadius: '8px' }}>
                                    <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', margin: '0 0 10px' }}>APM Access</p>
                                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                      {apms.map(apm => {
                                        const hasAccess = (est.allowed_users || []).includes(apm.id)
                                        return (
                                          <button key={apm.id} style={{ padding: '4px 12px', borderRadius: '20px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', border: `1px solid ${hasAccess ? 'var(--nv-green)' : 'var(--nv-border-dim)'}`, background: hasAccess ? 'var(--nv-green-bg)' : 'var(--nv-surface-inset)', color: hasAccess ? 'var(--nv-green)' : 'var(--nv-text-secondary)', transition: 'all 0.15s' }} onClick={() => toggleEstimateAccess(est.id, apm.id)}>
                                            {hasAccess ? '✓ ' : ''}{apm.full_name || apm.email}
                                          </button>
                                        )
                                      })}
                                    </div>
                                  </div>
                                )
                              })()}
                              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: convertingEst === est.id ? '1rem' : 0 }}>
                                <button style={s.btnSm('orange')} onClick={() => exportEstimateProposal(est.id)}>Export PDF</button>
                                {isPrincipal(profile?.role) && <>
                                  <button style={s.btnSm('gray')} onClick={() => {
                                    setEditingEstimate(est.id)
                                    setEditEstimateBase(est.updated_at ?? null)
                                    setEditEstimateForm({ project_name: est.project_name || '', address: est.address || '', owner_name: est.owner_name || '', owner_company: est.owner_company || '', owner_email: est.owner_email || '', owner_phone: est.owner_phone || '', notes: est.notes || '', status: est.status || 'lead', markup_pct: String(est.markup_pct || ''), markup_flat: String(est.markup_flat || ''), taxable: !!est.taxable, tax_rate: est.tax_rate == null ? String(DEFAULT_TAX_RATE) : String(est.tax_rate), square_footage: String(est.square_footage || ''), project_type: est.project_type || '' })
                                    setEditEstimateLines(lines.map(l => ({ description: l.description, amount: String(l.amount), scope: l.scope || '', markup_pct: l.markup_pct !== null && l.markup_pct !== undefined ? String(l.markup_pct) : '', markup_flat: l.markup_flat !== null && l.markup_flat !== undefined ? String(l.markup_flat) : '' })))
                                  }}>Edit</button>
                                  {est.status !== 'won' && (
                                    <button style={s.btnSm('green')} onClick={() => { setConvertingEst(est.id); setConvertJobForm({ job_number: '', start_date: '' }); jobNums.seed('convertJob', 'commercial', setConvertJobForm) }}>Convert to Job</button>
                                  )}
                                  <button className="nv-del" style={s.btnSm('gray')} onClick={() => deleteEstimate(est.id)}>Delete</button>
                                </>}
                              </div>
                              {convertingEst === est.id && (
                                <div style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '8px', padding: '1rem' }}>
                                  <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-green)', margin: '0 0 0.75rem' }}>Convert to Active Job</p>
                                  <div style={{ ...s.grid2, marginBottom: '0.75rem' }} className="rx-grid-2">
                                    <div>
                                      <label style={s.label}>Job number *</label>
                                      <input style={s.input} value={convertJobForm.job_number} onChange={e => setConvertJobForm(f => ({ ...f, job_number: e.target.value }))} placeholder="7469" />
                                      <JobNumberHint jn={jobNums} value={convertJobForm.job_number} />
                                    </div>
                                    <div>
                                      <label style={s.label}>Start date</label>
                                      <input type="date" style={s.input} value={convertJobForm.start_date} onChange={e => setConvertJobForm(f => ({ ...f, start_date: e.target.value }))} />
                                    </div>
                                  </div>
                                  <p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '0 0 0.75rem', lineHeight: '1.5' }}>
                                    Creates job "{est.project_name}" with {lines.length} budget line{lines.length !== 1 ? 's' : ''} totaling ${total.toLocaleString('en-US', { minimumFractionDigits: 2 })}. Estimate will be marked won.
                                  </p>
                                  <div style={{ display: 'flex', gap: '8px' }}>
                                    <button style={{ ...s.btnSm('green'), opacity: convertingJob || !convertJobForm.job_number ? 0.6 : 1 }} disabled={convertingJob || !convertJobForm.job_number} onClick={() => convertToJob(est)}>
                                      {convertingJob ? 'Creating job...' : 'Create job & open'}
                                    </button>
                                    <button style={s.btnSm('gray')} onClick={() => setConvertingEst(null)}>Cancel</button>
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </>
            )}

            {/* ── ESTIMATOR ARCHIVE ── */}
            {activeTab === 'estimator' && estimatorInnerTab === 'archive' && (() => {
              const calcTotal = estimateCalcTotal // shared estimate math (lib/calc-total.js)
              const archived = estimates.filter(e => ['won','lost','accepted','declined'].includes(e.status))
              const won = archived.filter(e => ['won','accepted'].includes(e.status))
              const lost = archived.filter(e => ['lost','declined'].includes(e.status))
              const wonVal = won.reduce((a, e) => a + calcTotal(e), 0)
              const withSqft = archived.filter(e => e.square_footage > 0)
              const psfs = withSqft.map(e => ({ type: e.project_type || 'Other', psf: calcTotal(e) / e.square_footage }))
              const fmtC = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              return (
                <>
                  {archived.length === 0 ? <div style={s.emptyMsg}>No archived estimates yet. Won/lost estimates will appear here.</div> : (
                    <>
                      {/* Summary */}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '12px', marginBottom: '1.5rem' }} className="rx-grid-4">
                        <div style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '10px', padding: '1rem 1.25rem' }}>
                          <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-green)', marginBottom: '6px' }}>Won</div>
                          <div style={{ fontSize: '22px', fontWeight: '800', color: 'var(--nv-green)' }}>${Math.round(wonVal / 1000)}K</div>
                          <div style={{ fontSize: '12px', color: 'var(--nv-green)', marginTop: '4px' }}>{won.length} project{won.length !== 1 ? 's' : ''}</div>
                        </div>
                        <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '10px', padding: '1rem 1.25rem' }}>
                          <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-red)', marginBottom: '6px' }}>Lost</div>
                          <div style={{ fontSize: '22px', fontWeight: '800', color: 'var(--nv-red)' }}>{lost.length}</div>
                          <div style={{ fontSize: '12px', color: 'var(--nv-red)', marginTop: '4px' }}>{lost.reduce((a, e) => a + calcTotal(e), 0) > 0 ? `$${Math.round(lost.reduce((a,e)=>a+calcTotal(e),0)/1000)}K walked away` : 'estimated value'}</div>
                        </div>
                        <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '10px', padding: '1rem 1.25rem' }}>
                          <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', marginBottom: '6px' }}>$/SqFt Range</div>
                          {psfs.length > 0 ? (
                            <>
                              <div style={{ fontSize: '22px', fontWeight: '800', color: 'var(--nv-orange-text)' }}>${Math.round(Math.min(...psfs.map(p=>p.psf)))}–${Math.round(Math.max(...psfs.map(p=>p.psf)))}</div>
                              <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginTop: '4px' }}>across {withSqft.length} estimate{withSqft.length !== 1?'s':''}</div>
                            </>
                          ) : <div style={{ fontSize: '22px', fontWeight: '800', color: 'var(--nv-text-primary)' }}>—</div>}
                        </div>
                      </div>

                      {/* $/sqft by type */}
                      {psfs.length > 0 && (() => {
                        const byType = {}
                        withSqft.forEach(e => {
                          const t = e.project_type || 'Other'
                          if (!byType[t]) byType[t] = []
                          byType[t].push(calcTotal(e) / e.square_footage)
                        })
                        return (
                          <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '1rem', marginBottom: '1.5rem' }}>
                            <p style={{ margin: '0 0 10px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>$/SqFt Baselines by Project Type</p>
                            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                              {Object.entries(byType).map(([type, psfList]) => (
                                <div key={type} style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-dim)', borderRadius: '6px', padding: '8px 14px' }}>
                                  <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', fontWeight: '700', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '3px' }}>{type}</div>
                                  <div style={{ fontSize: '16px', fontWeight: '800', color: 'var(--nv-orange-text)' }}>${Math.round(psfList.reduce((a,b)=>a+b,0)/psfList.length)}<span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', fontWeight: '400' }}>/sqft</span></div>
                                  <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{psfList.length} project{psfList.length !== 1 ? 's' : ''}</div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )
                      })()}

                      {/* Archived estimates list */}
                      {archived.map(est => {
                        const tot = calcTotal(est)
                        const psf = est.square_footage > 0 ? Math.round(tot / est.square_footage) : null
                        const isWon = ['won','accepted'].includes(est.status)
                        return (
                          <div key={est.id} style={{ ...s.rowBorder, opacity: 0.85 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 8px' }}>
                              <div>
                                <p style={{ ...s.company, color: isWon ? 'var(--nv-green)' : 'var(--nv-text-tertiary)' }}>{est.project_name}{est.project_type ? <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', fontWeight: '400', marginLeft: '8px' }}>{est.project_type}</span> : null}</p>
                                <p style={s.meta}>{est.estimate_number} · {fmtDate(est.created_at)}{est.owner_name ? ' · ' + est.owner_name : ''}{psf ? ` · $${psf}/sqft` : ''}{est.square_footage ? ` · ${Number(est.square_footage).toLocaleString()} sqft` : ''}</p>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <span style={{ fontSize: '16px', fontWeight: '800', color: isWon ? 'var(--nv-green)' : 'var(--nv-text-secondary)' }}>{fmtC(tot)}</span>
                                <span style={{ padding: '3px 10px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', letterSpacing: '1px', textTransform: 'uppercase', background: isWon ? 'var(--nv-green-bg)' : 'var(--nv-red-bg)', color: isWon ? 'var(--nv-green)' : 'var(--nv-red)', border: `1px solid ${isWon ? 'var(--nv-green-border)' : 'var(--nv-red-border)'}` }}>{isWon ? 'Won' : 'Lost'}</span>
                                {isPrincipal(profile?.role) && <button style={{ ...s.btnSm('orange'), fontSize: '12px' }} onClick={() => moveEstimateStage(est.id, 'lead')}>Restore →</button>}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </>
                  )}
                </>
              )
            })()}

            {/* ── BUSINESS DEVELOPMENT ── */}
            {activeTab === 'bd' && (() => {
              const fmt = (n) => n != null && n !== '' ? '$' + Number(n).toLocaleString() : '—'
              const stageCfg = {
                prospect: { label: 'Prospect', color: '#7c3aed', bg: '#faf5ff', border: '#e9d5ff' },
                bidding:  { label: 'Bidding',  color: 'var(--nv-yellow)', bg: 'var(--nv-tint-amber)', border: 'var(--nv-st-pending-bd)' },
                active:   { label: 'Active',   color: 'var(--nv-blue)', bg: 'var(--nv-blue-bg)', border: 'var(--nv-blue-border)' },
                complete: { label: 'Complete', color: 'var(--nv-green)', bg: 'var(--nv-green-bg)', border: 'var(--nv-green-border)' },
                won:      { label: 'Won (BD)',  color: 'var(--nv-green)', bg: 'var(--nv-green-bg)', border: 'var(--nv-green-border)' },
                lost:     { label: 'Lost',     color: 'var(--nv-red)', bg: 'var(--nv-red-bg)', border: 'var(--nv-red-border)' },
              }
              const stageBadge = (stage) => {
                const c = stageCfg[stage] || stageCfg.prospect
                return { padding: '3px 10px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', letterSpacing: '1px', textTransform: 'uppercase', background: c.bg, color: c.color, border: `1px solid ${c.border}` }
              }
              const years = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i)
              const getYear = (d) => new Date(d).getFullYear()

              // bd_opportunities for selected year
              const yearOpps = bdOpportunities.filter(o => getYear(o.bid_date || o.created_at) === bdYear)
              // bid packages for selected year (shown as Bidding)
              const yearBids = bdBidPackages.filter(b => getYear(b.due_date || b.created_at) === bdYear)
              // jobs: active = all (ongoing), complete = filtered by year
              const activeJobs = nonPreviewJobs.filter(isActiveStatusJob)
              const completeJobs = nonPreviewJobs.filter(j => j.status === 'complete' && getYear(j.created_at) === bdYear)

              // Unified items
              const oppItems   = yearOpps.map(o => ({ ...o, _type: 'opp',  _stage: o.stage }))
              const bidItems   = yearBids.map(b => ({ ...b, _type: 'bid',  _stage: b.status === 'won' ? 'won' : b.status === 'lost' ? 'lost' : 'bidding',  project_name: b.jobs?.project_name || b.title, _sub: b.jobs ? `Job #${b.jobs.job_number}` : 'No job linked', _val: null }))
              const activeItems= activeJobs.map(j => ({ ...j, _type: 'job', _stage: 'active',   project_name: j.project_name, _sub: `Job #${j.job_number}`, _val: j.adjusted_contract_value || j.contract_value }))
              const completeItems=completeJobs.map(j => ({ ...j, _type: 'job', _stage: 'complete', project_name: j.project_name, _sub: `Job #${j.job_number}`, _val: j.adjusted_contract_value || j.contract_value }))
              const allItems = [...oppItems, ...bidItems, ...activeItems, ...completeItems]

              const filtered = bdFilterStage === 'all' ? allItems
                : bdFilterStage === 'bidding' ? [...oppItems.filter(o => o.stage === 'bidding'), ...bidItems]
                : bdFilterStage === 'active'  ? activeItems
                : bdFilterStage === 'complete'? completeItems
                : oppItems.filter(o => o._stage === bdFilterStage)

              // Stats
              const wonBids  = yearBids.filter(b => b.status === 'won')
              const lostBids = yearBids.filter(b => b.status === 'lost')
              const biddingTotal = yearOpps.filter(o => o.stage === 'bidding').length + yearBids.filter(b => b.status === 'open').length
              const wonOpps  = yearOpps.filter(o => o.stage === 'won')
              const lostOpps = yearOpps.filter(o => o.stage === 'lost')
              const totalWon  = wonOpps.length  + wonBids.length
              const totalLost = lostOpps.length + lostBids.length
              const winRate  = (totalWon + totalLost) > 0 ? Math.round((totalWon / (totalWon + totalLost)) * 100) : 0
              const activeRev  = activeJobs.reduce((s, j) => s + (parseFloat(j.adjusted_contract_value || j.contract_value) || 0), 0)
              const completeRev= completeJobs.reduce((s, j) => s + (parseFloat(j.adjusted_contract_value || j.contract_value) || 0), 0)
              const totalRev   = activeRev + completeRev
              const wonBdVal   = wonOpps.reduce((s, o) => s + (parseFloat(o.contract_value) || parseFloat(o.bid_amount) || 0), 0)

              // Profit from forecast data
              const jobsWithBudget = [...activeJobs, ...completeJobs].filter(j => bdProfits[j.id]?.has_budget)
              const totalProjProfit = jobsWithBudget.reduce((s, j) => s + (bdProfits[j.id]?.projected_profit || 0), 0)
              const totalContractForMargin = jobsWithBudget.reduce((s, j) => s + (bdProfits[j.id]?.contract_value || 0), 0)
              const avgMargin = totalContractForMargin > 0 ? Math.round((totalProjProfit / totalContractForMargin) * 100) : null

              const currentGoal = bdGoals.find(g => g.year === bdYear)
              const goalAmt = currentGoal ? parseFloat(currentGoal.revenue_goal) : 0
              const goalVal = totalRev + wonBdVal
              const goalPct = goalAmt > 0 ? Math.min(100, Math.round((goalVal / goalAmt) * 100)) : 0

              const stageCounts = {
                all:      allItems.length,
                bidding:  biddingTotal,
                active:   activeJobs.length,
                complete: completeJobs.length,
                prospect: yearOpps.filter(o => o.stage === 'prospect').length,
                won:      totalWon,
                lost:     totalLost,
              }

              return (
                <>
                  {/* Year selector + goal */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <select value={bdYear} onChange={e => { setBdYear(parseInt(e.target.value)); const g = bdGoals.find(g => g.year === parseInt(e.target.value)); setBdGoalInput(g ? String(g.revenue_goal) : '') }} style={s.filterSelect}>
                        {years.map(y => <option key={y} value={y}>{y}</option>)}
                      </select>
                      <button style={s.btn} onClick={() => { setShowAddBd(v => !v); setEditingBdId(null) }}>{showAddBd ? 'Cancel' : '+ Add Opportunity'}</button>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Revenue Goal</span>
                      <input style={{ ...s.input, width: '140px' }} placeholder="$0" value={bdGoalInput} onChange={e => setBdGoalInput(e.target.value)} onFocus={e => e.target.select()} />
                      <button style={s.btnGray} onClick={saveBdGoal} disabled={savingBdGoal}>{savingBdGoal ? 'Saving…' : 'Set Goal'}</button>
                    </div>
                  </div>

                  {bdMsg && <p style={{ fontSize: '14px', color: bdMsg.ok ? 'var(--nv-green)' : 'var(--nv-red)', marginBottom: '1rem' }}>{bdMsg.text}</p>}

                  {/* Stats */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px', marginBottom: '1.25rem' }}>
                    {[
                      { label: 'Bidding',       value: biddingTotal,          accent: 'var(--nv-yellow)' },
                      { label: 'Active Jobs',   value: activeJobs.length,     accent: 'var(--nv-blue)' },
                      { label: 'Complete',      value: completeJobs.length,   accent: 'var(--nv-green)' },
                      { label: 'Revenue',       value: fmt(totalRev || null), accent: 'var(--nv-text-primary)' },
                      { label: 'Proj. Profit',  value: jobsWithBudget.length > 0 ? fmt(totalProjProfit) : '—', accent: totalProjProfit >= 0 ? 'var(--nv-green)' : 'var(--nv-red)' },
                      { label: 'Avg Margin',    value: avgMargin != null ? avgMargin + '%' : '—', accent: avgMargin != null && avgMargin >= 15 ? 'var(--nv-green)' : avgMargin != null ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)' },
                    ].map(({ label, value, accent }) => (
                      <div key={label} style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '10px', padding: '14px 16px' }}>
                        <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '6px' }}>{label}</div>
                        <div style={{ fontSize: '22px', fontWeight: '800', color: accent }}>{value}</div>
                      </div>
                    ))}
                  </div>

                  {/* Revenue goal progress */}
                  {goalAmt > 0 && (
                    <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '10px', padding: '14px 16px', marginBottom: '1.25rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase' }}>{bdYear} Revenue Goal</span>
                        <span style={{ fontSize: '14px', fontWeight: '700', color: goalPct >= 100 ? 'var(--nv-green)' : 'var(--nv-text-primary)' }}>{fmt(goalVal)} / {fmt(goalAmt)} &mdash; {goalPct}%</span>
                      </div>
                      <div style={{ background: 'var(--nv-surface-inset)', borderRadius: '99px', height: '8px', overflow: 'hidden' }}>
                        <div style={{ width: goalPct + '%', height: '100%', background: goalPct >= 100 ? 'var(--nv-green)' : '#e8590c', borderRadius: '99px', transition: 'width 0.4s' }} />
                      </div>
                    </div>
                  )}

                  {/* Add opportunity form */}
                  {showAddBd && (
                    <div style={{ ...s.formBox, marginBottom: '1.25rem' }}>
                      <p style={s.formTitle}>New Opportunity</p>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Project Name *</label><input style={s.input} value={addBdForm.project_name} onChange={e => setAddBdForm(f => ({ ...f, project_name: e.target.value }))} /></div>
                        <div><label style={s.label}>Client / GC</label><input style={s.input} value={addBdForm.client_name} onChange={e => setAddBdForm(f => ({ ...f, client_name: e.target.value }))} /></div>
                      </div>
                      <div style={{ ...s.grid3, marginBottom: '12px' }} className="rx-grid-3">
                        <div>
                          <label style={s.label}>Stage</label>
                          <select style={s.input} value={addBdForm.stage} onChange={e => setAddBdForm(f => ({ ...f, stage: e.target.value }))}>
                            <option value="prospect">Prospect</option>
                            <option value="bidding">Bidding</option>
                            <option value="won">Won</option>
                            <option value="lost">Lost</option>
                          </select>
                        </div>
                        <div><label style={s.label}>Bid Amount</label><input style={s.input} type="number" placeholder="0" value={addBdForm.bid_amount} onChange={e => setAddBdForm(f => ({ ...f, bid_amount: e.target.value }))} onFocus={e => e.target.select()} /></div>
                        <div><label style={s.label}>Bid Date</label><input style={s.input} type="date" value={addBdForm.bid_date} onChange={e => setAddBdForm(f => ({ ...f, bid_date: e.target.value }))} /></div>
                      </div>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div><label style={s.label}>Contract Value (if won)</label><input style={s.input} type="number" placeholder="0" value={addBdForm.contract_value} onChange={e => setAddBdForm(f => ({ ...f, contract_value: e.target.value }))} onFocus={e => e.target.select()} /></div>
                        <div><label style={s.label}>Trade Type</label><input style={s.input} placeholder="e.g. Commercial, Industrial" value={addBdForm.trade_type} onChange={e => setAddBdForm(f => ({ ...f, trade_type: e.target.value }))} /></div>
                      </div>
                      <div style={{ marginBottom: '12px' }}><label style={s.label}>Notes</label><textarea style={{ ...s.input, minHeight: '70px', resize: 'vertical' }} value={addBdForm.notes} onChange={e => setAddBdForm(f => ({ ...f, notes: e.target.value }))} /></div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button style={s.btn} onClick={saveBdOpportunity} disabled={savingBd}>{savingBd ? 'Saving…' : 'Save Opportunity'}</button>
                        <button style={s.btnGray} onClick={() => setShowAddBd(false)}>Cancel</button>
                      </div>
                    </div>
                  )}

                  {/* Stage filter */}
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '1rem', flexWrap: 'wrap' }}>
                    {['all', 'bidding', 'active', 'complete', 'prospect', 'won', 'lost'].map(st => {
                      const isActive = bdFilterStage === st
                      const c = stageCfg[st] || { color: 'var(--nv-text-secondary)', bg: 'var(--nv-surface-inset)', border: 'var(--nv-border-strong)' }
                      const label = st === 'all' ? `All (${stageCounts.all})` : `${stageCfg[st]?.label || st} (${stageCounts[st] ?? 0})`
                      return (
                        <button key={st} onClick={() => setBdFilterStage(st)} style={{ padding: '6px 14px', borderRadius: '20px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', border: `1px solid ${isActive ? c.border : 'var(--nv-border-strong)'}`, background: isActive ? c.bg : 'var(--nv-surface-inset)', color: isActive ? c.color : 'var(--nv-text-secondary)', letterSpacing: '0.5px' }}>
                          {label}
                        </button>
                      )
                    })}
                  </div>

                  {/* Unified list */}
                  {filtered.length === 0 ? (
                    <p style={s.emptyMsg}>Nothing to show for {bdYear}{bdFilterStage !== 'all' ? ` — ${stageCfg[bdFilterStage]?.label || bdFilterStage}` : ''}.</p>
                  ) : filtered.map(item => {
                    const isExp = expandedBd === item.id
                    const isEditing = editingBdId === item.id
                    const dateStr = item.bid_date ? new Date(item.bid_date + 'T12:00:00').toLocaleDateString()
                      : item.due_date ? new Date(item.due_date + 'T12:00:00').toLocaleDateString()
                      : item.created_at ? new Date(item.created_at).toLocaleDateString()
                      : '—'
                    const valStr = item._type === 'job' ? fmt(item._val) : item.bid_amount ? fmt(item.bid_amount) : '—'
                    return (
                      <div key={`${item._type}-${item.id}`} style={{ borderBottom: '1px solid var(--nv-border-dim)' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1.5fr 1fr 1fr 30px', gap: '1rem', padding: '14px 8px', cursor: 'pointer', borderRadius: '8px' }} onClick={() => { setExpandedBd(isExp ? null : item.id); setEditingBdId(null) }}>
                          <div>
                            <p style={s.company}>{item.project_name}</p>
                            <p style={s.meta}>{item._type === 'job' ? item._sub : item._type === 'bid' ? item._sub : item.client_name || ''}</p>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={stageBadge(item._stage)}>{stageCfg[item._stage]?.label || item._stage}</span>
                            {item._type === 'bid' && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>Bid Pkg</span>}
                            {item._type === 'job' && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>Job</span>}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center' }}><span style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>{valStr}</span></div>
                          <div style={{ display: 'flex', alignItems: 'center' }}><span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{dateStr}</span></div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}><span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{isExp ? '▲' : '▼'}</span></div>
                        </div>

                        {isExp && (
                          <div style={{ ...s.detail, marginBottom: '8px' }}>
                            {/* Job row — read only, link to detail */}
                            {item._type === 'job' && (() => {
                              const p = bdProfits[item.id]
                              const profitColor = p && p.projected_profit >= 0 ? 'var(--nv-green)' : 'var(--nv-red)'
                              return (
                                <>
                                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                                    <div><p style={s.detailLabel}>Job Number</p><p style={s.detailValue}>{item.job_number}</p></div>
                                    <div><p style={s.detailLabel}>Status</p><p style={s.detailValue}><span style={stageBadge(item._stage)}>{stageCfg[item._stage]?.label}</span></p></div>
                                    <div><p style={s.detailLabel}>Contract Value</p><p style={s.detailValue}>{fmt(item.contract_value)}</p></div>
                                    {p?.has_budget ? (
                                      <>
                                        <div><p style={s.detailLabel}>Est. Cost at Completion</p><p style={s.detailValue}>{fmt(p.eac)}</p></div>
                                        <div><p style={s.detailLabel}>Proj. Profit</p><p style={{ ...s.detailValue, color: profitColor, fontWeight: '700' }}>{fmt(p.projected_profit)}</p></div>
                                        <div><p style={s.detailLabel}>Margin</p><p style={{ ...s.detailValue, color: profitColor, fontWeight: '700' }}>{p.margin_pct}%</p></div>
                                      </>
                                    ) : (
                                      <div style={{ gridColumn: '1/-1' }}><p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>No budget set — open job to add budget items for profit tracking.</p></div>
                                    )}
                                  </div>
                                  <button style={s.btnSm('orange')} onClick={() => router.push(jobHrefById(item.id, jobs))}>Open Job</button>
                                </>
                              )
                            })()}

                            {/* Bid package row — read only */}
                            {item._type === 'bid' && (
                              <>
                                <div style={s.detailGrid} className="rx-grid-2">
                                  <div><p style={s.detailLabel}>Linked Job</p><p style={s.detailValue}>{item.jobs?.project_name || '—'}</p></div>
                                  <div><p style={s.detailLabel}>Status</p><p style={s.detailValue}>{item.status}</p></div>
                                  <div><p style={s.detailLabel}>Due Date</p><p style={s.detailValue}>{item.due_date ? new Date(item.due_date + 'T12:00:00').toLocaleDateString() : '—'}</p></div>
                                  <div><p style={s.detailLabel}>Created</p><p style={s.detailValue}>{new Date(item.created_at).toLocaleDateString()}</p></div>
                                </div>
                                {item.description && <div style={{ marginBottom: '1rem' }}><p style={s.detailLabel}>Description</p><p style={s.detailValue}>{item.description}</p></div>}
                                <p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '8px' }}>Manage this bid package in the Estimator tab.</p>
                              </>
                            )}

                            {/* BD opportunity — editable */}
                            {item._type === 'opp' && (
                              isEditing ? (
                                <>
                                  <p style={{ ...s.detailLabel, fontSize: '13px', marginBottom: '1rem' }}>Edit Opportunity</p>
                                  <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                                    <div><label style={s.label}>Project Name</label><input style={s.input} value={editBdForm.project_name} onChange={e => setEditBdForm(f => ({ ...f, project_name: e.target.value }))} /></div>
                                    <div><label style={s.label}>Client / GC</label><input style={s.input} value={editBdForm.client_name || ''} onChange={e => setEditBdForm(f => ({ ...f, client_name: e.target.value }))} /></div>
                                  </div>
                                  <div style={{ ...s.grid3, marginBottom: '12px' }} className="rx-grid-3">
                                    <div>
                                      <label style={s.label}>Stage</label>
                                      <select style={s.input} value={editBdForm.stage} onChange={e => setEditBdForm(f => ({ ...f, stage: e.target.value }))}>
                                        <option value="prospect">Prospect</option>
                                        <option value="bidding">Bidding</option>
                                        <option value="won">Won</option>
                                        <option value="lost">Lost</option>
                                      </select>
                                    </div>
                                    <div><label style={s.label}>Bid Amount</label><input style={s.input} type="number" value={editBdForm.bid_amount || ''} onChange={e => setEditBdForm(f => ({ ...f, bid_amount: e.target.value }))} onFocus={e => e.target.select()} /></div>
                                    <div><label style={s.label}>Bid Date</label><input style={s.input} type="date" value={editBdForm.bid_date || ''} onChange={e => setEditBdForm(f => ({ ...f, bid_date: e.target.value }))} /></div>
                                  </div>
                                  <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                                    <div><label style={s.label}>Contract Value</label><input style={s.input} type="number" value={editBdForm.contract_value || ''} onChange={e => setEditBdForm(f => ({ ...f, contract_value: e.target.value }))} onFocus={e => e.target.select()} /></div>
                                    <div><label style={s.label}>Trade Type</label><input style={s.input} value={editBdForm.trade_type || ''} onChange={e => setEditBdForm(f => ({ ...f, trade_type: e.target.value }))} /></div>
                                  </div>
                                  <div style={{ marginBottom: '12px' }}><label style={s.label}>Notes</label><textarea style={{ ...s.input, minHeight: '60px', resize: 'vertical' }} value={editBdForm.notes || ''} onChange={e => setEditBdForm(f => ({ ...f, notes: e.target.value }))} /></div>
                                  <div style={{ display: 'flex', gap: '8px' }}>
                                    <button style={s.btnSm('orange')} onClick={updateBdOpportunity} disabled={savingBdEdit}>{savingBdEdit ? 'Saving…' : 'Save'}</button>
                                    <button style={s.btnSm('gray')} onClick={() => setEditingBdId(null)}>Cancel</button>
                                  </div>
                                </>
                              ) : (
                                <>
                                  <div style={s.detailGrid} className="rx-grid-2">
                                    <div><p style={s.detailLabel}>Client / GC</p><p style={s.detailValue}>{item.client_name || '—'}</p></div>
                                    <div><p style={s.detailLabel}>Stage</p><p style={s.detailValue}><span style={stageBadge(item.stage)}>{stageCfg[item.stage]?.label || item.stage}</span></p></div>
                                    <div><p style={s.detailLabel}>Bid Amount</p><p style={s.detailValue}>{fmt(item.bid_amount)}</p></div>
                                    <div><p style={s.detailLabel}>Contract Value</p><p style={s.detailValue}>{fmt(item.contract_value)}</p></div>
                                    <div><p style={s.detailLabel}>Bid Date</p><p style={s.detailValue}>{item.bid_date ? new Date(item.bid_date + 'T12:00:00').toLocaleDateString() : '—'}</p></div>
                                    <div><p style={s.detailLabel}>Trade Type</p><p style={s.detailValue}>{item.trade_type || '—'}</p></div>
                                  </div>
                                  {item.notes && <div style={{ marginBottom: '1rem' }}><p style={s.detailLabel}>Notes</p><p style={{ ...s.detailValue, whiteSpace: 'pre-wrap' }}>{item.notes}</p></div>}
                                  <div style={{ display: 'flex', gap: '8px' }}>
                                    <button style={s.btnSm('orange')} onClick={() => { setEditingBdId(item.id); setEditBdForm({ project_name: item.project_name, client_name: item.client_name || '', stage: item.stage, bid_amount: item.bid_amount || '', contract_value: item.contract_value || '', bid_date: item.bid_date || '', trade_type: item.trade_type || '', notes: item.notes || '' }) }}>Edit</button>
                                    <button className="nv-del" style={s.btnSm('gray')} onClick={() => deleteBdOpportunity(item.id)}>Delete</button>
                                  </div>
                                </>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </>
              )
            })()}

            {/* ── EMPLOYEES ── */}
            {activeTab === 'employees' && isPrincipal(profile?.role) && (() => {
              const fmtW = (n) => n != null ? '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'
              const weeklyTotal = (e) =>
                Number(e.weekly_salary || 0) + Number(e.weekly_truck || 0) + Number(e.weekly_healthcare || 0) + Number(e.weekly_taxes || 0)
              const activeEmps = employees.filter(e => e.active)
              const inactiveEmps = employees.filter(e => !e.active)
              return (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '1.5rem' }}>
                    <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                      <h2 style={s.sectionTitle}>Employees</h2>
                      <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', margin: 0 }}>Track true labor cost per person. Costs roll into job P&L when allocated to a job.</p>
                    </div>
                    <button style={{ ...s.btnSm('orange'), flexShrink: 0, whiteSpace: 'nowrap' }} onClick={() => setShowAddEmp(v => !v)}>{showAddEmp ? 'Cancel' : '+ Add Employee'}</button>
                  </div>

                  {empMsg && <div style={{ padding: '10px 14px', borderRadius: '8px', marginBottom: '1rem', fontSize: '14px', background: empMsg.ok ? 'var(--nv-green-bg)' : 'var(--nv-red-bg)', color: empMsg.ok ? 'var(--nv-green)' : 'var(--nv-red)', border: `1px solid ${empMsg.ok ? 'var(--nv-green-border)' : 'var(--nv-red-border)'}` }}>{empMsg.text}</div>}

                  {showAddEmp && (
                    <div style={{ ...s.card, marginBottom: '1.5rem', border: '1px solid var(--nv-st-pending-bd)' }}>
                      <p style={s.cardTitle}>New Employee</p>
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: '12px', marginBottom: '12px' }}>
                        <div><label style={s.label}>Full name *</label><input style={s.input} value={empForm.name} onChange={e => setEmpForm(f => ({ ...f, name: e.target.value }))} placeholder="John Smith" /></div>
                        <div><label style={s.label}>Title</label><input style={s.input} value={empForm.title} onChange={e => setEmpForm(f => ({ ...f, title: e.target.value }))} placeholder="Superintendent" /></div>
                        <div>
                          <label style={s.label}>Type</label>
                          <select style={s.input} value={empForm.type} onChange={e => setEmpForm(f => ({ ...f, type: e.target.value }))}>
                            <option value="w2">W-2</option>
                            <option value="1099">1099</option>
                          </select>
                        </div>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', marginBottom: '16px' }}>
                        <div><label style={s.label}>Weekly salary *</label><input type="number" step="0.01" style={s.input} value={empForm.weekly_salary} onChange={e => setEmpForm(f => ({ ...f, weekly_salary: e.target.value }))} placeholder="2000.00" /></div>
                        <div><label style={s.label}>Weekly truck</label><input type="number" step="0.01" style={s.input} value={empForm.weekly_truck} onChange={e => setEmpForm(f => ({ ...f, weekly_truck: e.target.value }))} placeholder="optional" /></div>
                        <div><label style={s.label}>Weekly healthcare</label><input type="number" step="0.01" style={s.input} value={empForm.weekly_healthcare} onChange={e => setEmpForm(f => ({ ...f, weekly_healthcare: e.target.value }))} placeholder="optional" /></div>
                        <div><label style={s.label}>Weekly taxes</label><input type="number" step="0.01" style={s.input} value={empForm.weekly_taxes} onChange={e => setEmpForm(f => ({ ...f, weekly_taxes: e.target.value }))} placeholder="optional" /></div>
                      </div>
                      {empForm.weekly_salary && (
                        <div style={{ marginBottom: '12px', padding: '10px 14px', background: 'var(--nv-surface-alt)', borderRadius: '6px', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                          Weekly total: <strong style={{ color: 'var(--nv-text-primary)' }}>{fmtW(
                            Number(empForm.weekly_salary || 0) + Number(empForm.weekly_truck || 0) + Number(empForm.weekly_healthcare || 0) + Number(empForm.weekly_taxes || 0)
                          )}</strong>
                          &nbsp;·&nbsp; Annual: <strong style={{ color: 'var(--nv-text-primary)' }}>{fmtW(
                            (Number(empForm.weekly_salary || 0) + Number(empForm.weekly_truck || 0) + Number(empForm.weekly_healthcare || 0) + Number(empForm.weekly_taxes || 0)) * 52
                          )}</strong>
                          &nbsp;·&nbsp; Daily rate: <strong style={{ color: 'var(--nv-orange-text)' }}>{fmtW(
                            (Number(empForm.weekly_salary || 0) + Number(empForm.weekly_truck || 0) + Number(empForm.weekly_healthcare || 0) + Number(empForm.weekly_taxes || 0)) / 5
                          )}</strong>
                        </div>
                      )}
                      <button style={{ ...s.btnSm('orange'), opacity: savingEmp ? 0.6 : 1 }} onClick={saveEmployee} disabled={savingEmp}>{savingEmp ? 'Saving…' : 'Add Employee'}</button>
                    </div>
                  )}

                  {activeEmps.length === 0 && !showAddEmp && (
                    <div style={{ ...s.card, textAlign: 'center', padding: '3rem' }}>
                      <p style={{ color: 'var(--nv-text-secondary)', margin: 0 }}>No employees yet. Add your team to start tracking true labor cost.</p>
                    </div>
                  )}

                  {activeEmps.length > 0 && (
                    <div style={s.card} className="nv-dash-emp-card">
                      <p style={s.cardTitle}>Active employees ({activeEmps.length})</p>
                      <div style={{ overflowX: 'auto' }} className="nv-dash-table-scroll">
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }} className="nv-dash-emp-table">
                          <thead>
                            <tr style={{ borderBottom: '1px solid var(--nv-border)' }}>
                              <th style={{ padding: '8px 12px', textAlign: 'left', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }} className="nv-dash-emp-name">Name</th>
                              <th style={{ padding: '8px 12px', textAlign: 'left', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Title</th>
                              <th style={{ padding: '8px 12px', textAlign: 'left', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Type</th>
                              <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Salary/wk</th>
                              <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Truck/wk</th>
                              <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Health/wk</th>
                              <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Taxes/wk</th>
                              <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Total/wk</th>
                              <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Daily rate</th>
                              <th style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '600', background: 'var(--nv-surface-alt)' }}>Annual</th>
                              <th style={{ padding: '8px 12px' }}></th>
                            </tr>
                          </thead>
                          <tbody>
                            {activeEmps.map(e => {
                              const wk = weeklyTotal(e)
                              const daily = wk / 5
                              return editingEmpId === e.id ? (
                                <tr key={e.id} style={{ borderBottom: '1px solid var(--nv-border-dim)', background: 'var(--nv-surface-alt)' }}>
                                  <td colSpan={11} style={{ padding: '16px 12px' }}>
                                    <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr 1fr 1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                                      <div><label style={s.label}>Name</label><input style={s.input} value={editEmpForm.name || ''} onChange={ev => setEditEmpForm(f => ({ ...f, name: ev.target.value }))} /></div>
                                      <div><label style={s.label}>Title</label><input style={s.input} value={editEmpForm.title || ''} onChange={ev => setEditEmpForm(f => ({ ...f, title: ev.target.value }))} /></div>
                                      <div><label style={s.label}>Type</label><select style={s.input} value={editEmpForm.type || 'w2'} onChange={ev => setEditEmpForm(f => ({ ...f, type: ev.target.value }))}><option value="w2">W-2</option><option value="1099">1099</option></select></div>
                                      <div><label style={s.label}>Salary/wk</label><input type="number" step="0.01" style={s.input} value={editEmpForm.weekly_salary || ''} onChange={ev => setEditEmpForm(f => ({ ...f, weekly_salary: ev.target.value }))} /></div>
                                      <div><label style={s.label}>Truck/wk</label><input type="number" step="0.01" style={s.input} value={editEmpForm.weekly_truck || ''} onChange={ev => setEditEmpForm(f => ({ ...f, weekly_truck: ev.target.value }))} /></div>
                                      <div><label style={s.label}>Healthcare/wk</label><input type="number" step="0.01" style={s.input} value={editEmpForm.weekly_healthcare || ''} onChange={ev => setEditEmpForm(f => ({ ...f, weekly_healthcare: ev.target.value }))} /></div>
                                      <div><label style={s.label}>Taxes/wk</label><input type="number" step="0.01" style={s.input} value={editEmpForm.weekly_taxes || ''} onChange={ev => setEditEmpForm(f => ({ ...f, weekly_taxes: ev.target.value }))} /></div>
                                    </div>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                      <button style={s.btnSm('orange')} onClick={updateEmployee} disabled={savingEmpEdit}>{savingEmpEdit ? 'Saving…' : 'Save'}</button>
                                      <button style={s.btnSm('gray')} onClick={() => setEditingEmpId(null)}>Cancel</button>
                                    </div>
                                  </td>
                                </tr>
                              ) : (
                                <>
                                <tr key={e.id} style={{ borderBottom: '1px solid var(--nv-border-dim)' }} className="nv-dash-emp-row">
                                  <td style={{ padding: '10px 12px', color: 'var(--nv-text-primary)', fontWeight: '600' }} className="nv-dash-emp-name">
                                    {e.name}
                                  </td>
                                  <td style={{ padding: '10px 12px', color: 'var(--nv-text-secondary)' }}>{e.title || '—'}</td>
                                  <td style={{ padding: '10px 12px' }}>
                                    <span className="nv-dash-emp-type" style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: e.type === 'w2' ? 'var(--nv-blue-bg)' : 'var(--nv-yellow-bg)', color: e.type === 'w2' ? 'var(--nv-blue)' : 'var(--nv-yellow)', border: `1px solid ${e.type === 'w2' ? 'var(--nv-blue-border)' : 'var(--nv-st-pending-bd)'}` }}>{e.type === 'w2' ? 'W-2' : '1099'}</span>
                                  </td>
                                  <td style={{ padding: '10px 12px', textAlign: 'right', color: 'var(--nv-text-primary)' }}>{fmtW(e.weekly_salary)}</td>
                                  <td style={{ padding: '10px 12px', textAlign: 'right', color: e.weekly_truck ? 'var(--nv-text-primary)' : 'var(--nv-text-tertiary)' }}>{e.weekly_truck ? fmtW(e.weekly_truck) : '—'}</td>
                                  <td style={{ padding: '10px 12px', textAlign: 'right', color: e.weekly_healthcare ? 'var(--nv-text-primary)' : 'var(--nv-text-tertiary)' }}>{e.weekly_healthcare ? fmtW(e.weekly_healthcare) : '—'}</td>
                                  <td style={{ padding: '10px 12px', textAlign: 'right', color: e.weekly_taxes ? 'var(--nv-text-primary)' : 'var(--nv-text-tertiary)' }}>{e.weekly_taxes ? fmtW(e.weekly_taxes) : '—'}</td>
                                  <td style={{ padding: '10px 12px', textAlign: 'right', color: 'var(--nv-text-primary)', fontWeight: '700' }}>{fmtW(wk)}</td>
                                  <td style={{ padding: '10px 12px', textAlign: 'right', color: 'var(--nv-orange-text)', fontWeight: '700' }}>{fmtW(daily)}</td>
                                  <td style={{ padding: '10px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)' }}>{fmtW(wk * 52)}</td>
                                  <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                                    <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                                      <button style={s.btnSm('gray')} onClick={() => { setEditingEmpId(e.id); setEditEmpForm({ name: e.name, title: e.title || '', type: e.type, weekly_salary: e.weekly_salary, weekly_truck: e.weekly_truck || '', weekly_healthcare: e.weekly_healthcare || '', weekly_taxes: e.weekly_taxes || '' }) }}>Edit</button>
                                      <button style={s.btnSm('gray')} onClick={() => archiveEmployee(e.id, e.active)}>Archive</button>
                                      <button
                                        style={{ ...s.btnSm('gray'), color: expandedEmpId === e.id ? 'var(--nv-orange-text)' : undefined }}
                                        onClick={() => {
                                          if (expandedEmpId === e.id) { setExpandedEmpId(null) }
                                          else { setExpandedEmpId(e.id); loadEmpAllocations(e.id) }
                                        }}
                                      >
                                        {expandedEmpId === e.id ? '▲ Jobs' : '▼ Jobs'}
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                                {expandedEmpId === e.id && (
                                  <tr>
                                    <td colSpan={99} style={{ padding: 0 }}>
                                      <div style={{ background: 'var(--nv-surface-inset)', borderTop: '1px solid var(--nv-border)', padding: '16px 20px' }}>
                                        {(() => {
                                          const allocs = empAllocations[e.id] || []
                                          const weeklyRate = (Number(e.weekly_salary||0) + Number(e.weekly_truck||0) + Number(e.weekly_healthcare||0) + Number(e.weekly_taxes||0))
                                          const profitAllocs = allocs.filter(a => a.allocation_type !== 'pm_allocation')
                                          const pmAllocs = allocs.filter(a => a.allocation_type === 'pm_allocation')
                                          return (
                                            <>
                                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                                                <p style={{ margin: 0, fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase' }}>
                                                  Job Allocations — {e.name}
                                                </p>
                                                <button style={s.btnSm('gray')} onClick={() => setShowAllocFormFor(showAllocFormFor === e.id ? null : e.id)}>
                                                  {showAllocFormFor === e.id ? 'Cancel' : '+ Add Allocation'}
                                                </button>
                                              </div>

                                              {showAllocFormFor === e.id && (
                                                <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '14px 16px', marginBottom: '14px' }}>
                                                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 0.7fr 1fr', gap: '10px', alignItems: 'end' }}>
                                                    <div>
                                                      <label style={s.label}>Job</label>
                                                      <select value={allocForm.job_id} onChange={async ev => {
                                                        const jobId = ev.target.value
                                                        setAllocForm(f => ({ ...f, job_id: jobId, budget_line: '', budget_item_id: '' }))
                                                        if (jobId) {
                                                          const { data } = await supabase.from('budget_items').select('id, cost_code, description, budget_amount').eq('job_id', jobId).order('cost_code')
                                                          setAllocBudgetItems(data || [])
                                                        } else {
                                                          setAllocBudgetItems([])
                                                        }
                                                      }} style={{ ...s.input, color: 'var(--nv-text-primary)' }}>
                                                        <option value="">Select job…</option>
                                                        {nonPreviewJobs.filter(j => j.status === 'active').map(j => (
                                                          <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>
                                                        ))}
                                                      </select>
                                                    </div>
                                                    <div>
                                                      <label style={s.label}>Type</label>
                                                      <select value={allocForm.allocation_type} onChange={ev => setAllocForm(f => ({ ...f, allocation_type: ev.target.value }))} style={{ ...s.input, color: 'var(--nv-text-primary)' }}>
                                                        <option value="profit">Against Profit</option>
                                                        <option value="pm_allocation">PM / Super Allocation</option>
                                                      </select>
                                                    </div>
                                                    <div>
                                                      <label style={s.label}>Split %</label>
                                                      <input type="number" min="1" max="100" value={allocForm.percentage} onChange={ev => setAllocForm(f => ({ ...f, percentage: Math.min(100, Math.max(1, Number(ev.target.value))) }))} style={s.input} placeholder="100" />
                                                    </div>
                                                    <div>
                                                      <label style={s.label}>Start</label>
                                                      <input type="date" value={allocForm.start_date} onChange={ev => setAllocForm(f => ({ ...f, start_date: ev.target.value }))} style={s.input} />
                                                    </div>
                                                  </div>
                                                  {allocForm.allocation_type === 'pm_allocation' && (
                                                    <div style={{ marginTop: '10px' }}>
                                                      <label style={s.label}>Budget Line Item</label>
                                                      {allocBudgetItems.length > 0 ? (
                                                        <select
                                                          value={allocForm.budget_item_id}
                                                          onChange={ev => {
                                                            const item = allocBudgetItems.find(b => b.id === ev.target.value)
                                                            setAllocForm(f => ({ ...f, budget_item_id: ev.target.value, budget_line: item ? `${item.cost_code ? item.cost_code + ' — ' : ''}${item.description}` : '' }))
                                                          }}
                                                          style={{ ...s.input, color: 'var(--nv-text-primary)' }}
                                                        >
                                                          <option value="">Select budget line…</option>
                                                          {allocBudgetItems.map(b => (
                                                            <option key={b.id} value={b.id}>
                                                              {b.cost_code ? `${b.cost_code} — ` : ''}{b.description}{b.budget_amount != null && b.budget_amount !== '' ? ` ($${Number(b.budget_amount).toLocaleString()})` : ''}
                                                            </option>
                                                          ))}
                                                        </select>
                                                      ) : (
                                                        <input value={allocForm.budget_line} onChange={ev => setAllocForm(f => ({ ...f, budget_line: ev.target.value }))} style={s.input} placeholder={allocForm.job_id ? 'No budget items on this job yet' : 'Select a job first'} />
                                                      )}
                                                    </div>
                                                  )}
                                                  <div style={{ marginTop: '10px' }}>
                                                    <button
                                                      disabled={savingAlloc || !allocForm.job_id || !allocForm.start_date}
                                                      style={{ ...s.btn, opacity: savingAlloc ? 0.6 : 1 }}
                                                      onClick={async () => {
                                                        if (!allocForm.job_id || !allocForm.start_date) return
                                                        setSavingAlloc(true)
                                                        const payload = Object.fromEntries(Object.entries({ employee_id: e.id, ...allocForm }).filter(([, v]) => v !== '' && v !== null && v !== undefined))
                                                        const res = await fetch('/api/employee-allocations', {
                                                          method: 'POST',
                                                          headers: { 'Content-Type': 'application/json' },
                                                          body: JSON.stringify(payload)
                                                        })
                                                        const json = await res.json()
                                                        if (!res.ok || json.error) {
                                                          alert('Save failed: ' + (json.error || res.status))
                                                          setSavingAlloc(false)
                                                          return
                                                        }
                                                        const data = json.data
                                                        if (data) {
                                                          setEmpAllocations(prev => ({ ...prev, [e.id]: [data, ...(prev[e.id] || [])] }))
                                                          setAllocForm({ job_id: '', allocation_type: 'profit', start_date: '', end_date: '', budget_line: '', budget_item_id: '', notes: '', percentage: 100 })
                                                          setShowAllocFormFor(null)
                                                        } else {
                                                          alert('Save failed: no data returned. Response: ' + JSON.stringify(json))
                                                        }
                                                        setSavingAlloc(false)
                                                      }}
                                                    >{savingAlloc ? 'Saving…' : 'Save'}</button>
                                                  </div>
                                                </div>
                                              )}

                                              {allocs.length === 0 ? (
                                                <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', margin: 0 }}>No job allocations yet.</p>
                                              ) : (
                                                <div className="rx-scroll-x">
                                                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
                                                    <thead>
                                                      <tr style={{ borderBottom: '1px solid var(--nv-border)' }}>
                                                        {['Job', 'Type', '%', 'Start', 'Days', '$/Wk', 'Accrued', ''].map(h => (
                                                          <th key={h} style={{ textAlign: 'left', padding: '4px 8px 8px 0', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)', background: 'var(--nv-surface-alt)' }}>{h}</th>
                                                        ))}
                                                      </tr>
                                                    </thead>
                                                    <tbody>
                                                      {allocs.map(a => {
                                                        const pct = a.percentage != null ? Number(a.percentage) : 100
                                                        const start = a.start_date ? new Date(a.start_date) : null
                                                        const end = a.end_date ? new Date(a.end_date) : new Date()
                                                        const days = start ? Math.max(0, Math.round((end - start) / (24 * 60 * 60 * 1000))) : null
                                                        const effectiveWeekly = Math.round(weeklyRate * pct / 100)
                                                        const total = days != null ? Math.round(effectiveWeekly * days / 7) : null
                                                        const isPM = a.allocation_type === 'pm_allocation'
                                                        const isOngoing = !a.end_date
                                                        return (
                                                          <tr key={a.id} style={{ borderBottom: '1px solid var(--nv-border-dim)' }}>
                                                            <td style={{ padding: '8px 8px 8px 0', color: 'var(--nv-text-primary)' }}>
                                                              {a.jobs ? `#${a.jobs.job_number} ${a.jobs.project_name}` : '—'}
                                                              {isPM && (
                                                                editingAllocBudget?.allocId === a.id ? (
                                                                  <select
                                                                    autoFocus
                                                                    style={{ marginTop: '4px', display: 'block', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', color: 'var(--nv-text-primary)', fontSize: '12px', padding: '4px 8px', width: '100%' }}
                                                                    defaultValue=""
                                                                    onChange={async ev => {
                                                                      const item = editingAllocBudget.items.find(b => b.id === ev.target.value)
                                                                      if (!item) return
                                                                      await fetch('/api/employee-allocations', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: a.id, budget_item_id: item.id, budget_line: `${item.cost_code ? item.cost_code + ' — ' : ''}${item.description}` }) })
                                                                      setEmpAllocations(prev => ({ ...prev, [e.id]: (prev[e.id] || []).map(x => x.id === a.id ? { ...x, budget_item_id: item.id, budget_line: `${item.cost_code ? item.cost_code + ' — ' : ''}${item.description}` } : x) }))
                                                                      setEditingAllocBudget(null)
                                                                    }}
                                                                    onBlur={() => setEditingAllocBudget(null)}
                                                                  >
                                                                    <option value="">Select budget line…</option>
                                                                    {editingAllocBudget.items.map(b => <option key={b.id} value={b.id}>{b.cost_code ? `${b.cost_code} — ` : ''}{b.description}</option>)}
                                                                  </select>
                                                                ) : (
                                                                  <div
                                                                    onClick={async () => {
                                                                      const jobId = a.job_id
                                                                      const { data } = await supabase.from('budget_items').select('id, cost_code, description').eq('job_id', jobId).order('cost_code')
                                                                      setEditingAllocBudget({ allocId: a.id, jobId, items: data || [] })
                                                                    }}
                                                                    style={{ marginTop: '3px', fontSize: '12px', color: a.budget_line ? 'var(--nv-text-secondary)' : 'var(--nv-orange-text)', cursor: 'pointer', textDecoration: 'underline' }}
                                                                  >
                                                                    {a.budget_line || 'Set budget line ▾'}
                                                                  </div>
                                                                )
                                                              )}
                                                            </td>
                                                            <td style={{ padding: '8px 8px 8px 0' }}>
                                                              <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', letterSpacing: '1px', textTransform: 'uppercase', background: isPM ? 'var(--nv-blue-bg)' : '#fff7ed', color: isPM ? 'var(--nv-blue)' : 'var(--nv-orange-text)', border: `1px solid ${isPM ? 'var(--nv-blue-border)' : '#fed7aa'}` }}>
                                                                {isPM ? 'PM / Super' : 'Profit'}
                                                              </span>
                                                            </td>
                                                            <td style={{ padding: '8px 8px 8px 0', color: pct < 100 ? 'var(--nv-yellow)' : 'var(--nv-text-tertiary)', fontWeight: pct < 100 ? '700' : '400' }}>{pct}%</td>
                                                            <td style={{ padding: '8px 8px 8px 0', color: 'var(--nv-text-secondary)' }}>{a.start_date || '—'}</td>
                                                            <td style={{ padding: '8px 8px 8px 0', color: isOngoing ? 'var(--nv-green)' : 'var(--nv-text-tertiary)' }}>
                                                              {days != null ? days : '—'}
                                                              {isOngoing && <span style={{ fontSize: '12px', marginLeft: '4px', color: 'var(--nv-green)' }}>▲</span>}
                                                            </td>
                                                            <td style={{ padding: '8px 8px 8px 0', color: 'var(--nv-text-primary)', fontWeight: '600' }}>${effectiveWeekly.toLocaleString()}</td>
                                                            <td style={{ padding: '8px 8px 8px 0', color: 'var(--nv-green)', fontWeight: '700' }}>{total != null ? `$${total.toLocaleString()}` : '—'}</td>
                                                            <td style={{ padding: '8px 0' }}>
                                                              <button className="nv-del"
                                                                onClick={async () => {
                                                                  if (!confirm('Remove this allocation?')) return
                                                                  await fetch('/api/employee-allocations', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: a.id }) })
                                                                  setEmpAllocations(prev => ({ ...prev, [e.id]: (prev[e.id] || []).filter(x => x.id !== a.id) }))
                                                                }}
                                                                style={{ background: 'none', border: 'none', color: 'var(--nv-text-primary)', cursor: 'pointer', fontSize: '16px' }}
                                                              >×</button>
                                                            </td>
                                                          </tr>
                                                        )
                                                      })}
                                                    </tbody>
                                                    <tfoot>
                                                      {(() => {
                                                        const totalEffectiveWeekly = allocs.reduce((sum, a) => sum + Math.round(weeklyRate * (a.percentage != null ? Number(a.percentage) : 100) / 100), 0)
                                                        const totalPct = allocs.reduce((sum, a) => sum + (a.percentage != null ? Number(a.percentage) : 100), 0)
                                                        const totalAccrued = allocs.reduce((sum, a) => {
                                                          const pct = a.percentage != null ? Number(a.percentage) : 100
                                                          const s = a.start_date ? new Date(a.start_date) : null
                                                          const en = a.end_date ? new Date(a.end_date) : new Date()
                                                          const d = s ? Math.max(0, Math.round((en - s) / (24 * 60 * 60 * 1000))) : 0
                                                          return sum + Math.round(weeklyRate * pct / 100 * d / 7)
                                                        }, 0)
                                                        return (
                                                          <tr style={{ borderTop: '1px solid var(--nv-border-dim)' }}>
                                                            <td colSpan={4} style={{ padding: '8px 0', fontSize: '12px', color: 'var(--nv-text-secondary)' }}>
                                                              {profitAllocs.length} against profit · {pmAllocs.length} PM/Super · {totalPct}% allocated
                                                            </td>
                                                            <td style={{ padding: '8px 0' }}></td>
                                                            <td style={{ padding: '8px 0', fontSize: '13px', fontWeight: '700', color: totalPct > 100 ? 'var(--nv-red)' : 'var(--nv-text-primary)' }}>${totalEffectiveWeekly.toLocaleString()}/wk</td>
                                                            <td colSpan={2} style={{ padding: '8px 0', fontSize: '13px', fontWeight: '700', color: 'var(--nv-green)' }}>
                                                              ${totalAccrued.toLocaleString()} total
                                                            </td>
                                                          </tr>
                                                        )
                                                      })()}
                                                    </tfoot>
                                                  </table>
                                                </div>
                                              )}
                                            </>
                                          )
                                        })()}
                                      </div>
                                    </td>
                                  </tr>
                                )}
                                </>
                              )
                            })}
                          </tbody>
                          <tfoot>
                            <tr style={{ borderTop: '2px solid var(--nv-border-dim)' }}>
                              <td colSpan={7} style={{ padding: '10px 12px', color: 'var(--nv-text-secondary)', fontSize: '13px' }}><span className="nv-dash-emp-total">Total ({activeEmps.length} employees)</span></td>
                              <td style={{ padding: '10px 12px', textAlign: 'right', color: 'var(--nv-text-primary)', fontWeight: '700' }}>{fmtW(activeEmps.reduce((a, e) => a + weeklyTotal(e), 0))}</td>
                              <td style={{ padding: '10px 12px' }}></td>
                              <td style={{ padding: '10px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)', fontWeight: '700' }}>{fmtW(activeEmps.reduce((a, e) => a + weeklyTotal(e) * 52, 0))}</td>
                              <td></td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  )}

                  {inactiveEmps.length > 0 && (
                    <div style={{ ...s.card, marginTop: '1rem', opacity: 0.6 }}>
                      <p style={{ ...s.cardTitle, color: 'var(--nv-text-secondary)' }}>Archived ({inactiveEmps.length})</p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        {inactiveEmps.map(e => (
                          <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 12px', background: 'var(--nv-surface-alt)', borderRadius: '6px', border: '1px solid var(--nv-border)', fontSize: '14px', color: 'var(--nv-text-secondary)' }}>
                            {e.name}
                            <button style={{ ...s.btnSm('gray'), padding: '2px 8px', fontSize: '12px' }} onClick={() => archiveEmployee(e.id, e.active)}>Restore</button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )
            })()}

            {activeTab === 'vehicles' && ['principal', 'pm', 'apm'].includes(profile?.role) && (() => {
              if (profile?.role === 'apm') {
                const myVehicle = vehicles.find(v => v.assigned_to === profile?.id)
                const LOG_TYPES_APM = ['Weekly Miles', 'Mileage Update', 'Oil Change', 'Fuel Fill-up', 'Tire Rotation', 'Inspection', 'Other']
                const logTypeBadgeColor = t => t === 'Oil Change' ? 'var(--nv-yellow)' : t === 'Damage Report' ? 'var(--nv-red)' : t === 'Monthly Photo' ? 'var(--nv-blue)' : t === 'Fuel Fill-up' ? 'var(--nv-green)' : t === 'Inspection' ? '#7c3aed' : 'var(--nv-text-secondary)'
                return (
                  <>
                    <div style={{ marginBottom: '1.5rem' }}>
                      <h2 style={{ margin: '0 0 4px', fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>My Vehicle</h2>
                      <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>Log odometer readings and maintenance for your assigned vehicle.</p>
                    </div>
                    {!myVehicle ? (
                      <div style={s.emptyMsg}>No vehicle assigned to you yet. Contact your PM to get one assigned.</div>
                    ) : (
                      <>
                        <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', padding: '1.25rem', marginBottom: '1.5rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '16px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{myVehicle.name}</span>
                            {myVehicle.year && <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{myVehicle.year}</span>}
                            {(myVehicle.make || myVehicle.model) && <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{[myVehicle.make, myVehicle.model].filter(Boolean).join(' ')}</span>}
                            {myVehicle.color && <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{myVehicle.color}</span>}
                            {myVehicle.license_plate && <span style={{ padding: '2px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-surface-inset)', color: 'var(--nv-text-secondary)', border: '1px solid var(--nv-border-strong)', fontFamily: 'monospace' }}>{myVehicle.license_plate}</span>}
                          </div>
                          {myVehicle.vin && <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>VIN: {myVehicle.vin}</p>}
                          {myVehicle.notes && <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{myVehicle.notes}</p>}
                        </div>

                        <div style={s.formBox}>
                          <p style={s.formTitle}>Log Entry</p>
                          {apmVehicleLogMsg && <div style={{ padding: '10px 14px', borderRadius: '8px', marginBottom: '12px', fontSize: '14px', background: apmVehicleLogMsg.type === 'err' ? 'var(--nv-red-bg)' : 'var(--nv-green-bg)', color: apmVehicleLogMsg.type === 'err' ? 'var(--nv-red)' : 'var(--nv-green)', border: `1px solid ${apmVehicleLogMsg.type === 'err' ? 'var(--nv-red-border)' : 'var(--nv-green-border)'}` }}>{apmVehicleLogMsg.text}</div>}
                          <form onSubmit={e => submitApmVehicleLog(e, myVehicle.id)}>
                            <div style={{ ...s.grid3, marginBottom: '12px' }}>
                              <div>
                                <label style={s.label}>Log Type</label>
                                <select style={s.input} value={apmVehicleLogForm.log_type} onChange={e => setApmVehicleLogForm(f => ({ ...f, log_type: e.target.value }))}>
                                  {LOG_TYPES_APM.map(t => <option key={t} value={t}>{vehicleLogLabel(t)}</option>)}
                                </select>
                              </div>
                              <div>
                                <label style={s.label}>Odometer Reading (miles){apmVehicleLogForm.log_type === 'Weekly Miles' ? ' *' : ''}</label>
                                <input type="number" style={s.input} required={apmVehicleLogForm.log_type === 'Weekly Miles'} value={apmVehicleLogForm.mileage} onChange={e => setApmVehicleLogForm(f => ({ ...f, mileage: e.target.value }))} placeholder="e.g. 48250" />
                              </div>
                              <div>
                                <label style={s.label}>Date</label>
                                <input type="date" style={s.input} value={apmVehicleLogForm.log_date} onChange={e => setApmVehicleLogForm(f => ({ ...f, log_date: e.target.value }))} />
                              </div>
                            </div>
                            <div style={{ marginBottom: '12px' }}>
                              <label style={s.label}>Notes</label>
                              <input style={s.input} value={apmVehicleLogForm.notes} onChange={e => setApmVehicleLogForm(f => ({ ...f, notes: e.target.value }))} placeholder="Optional notes..." />
                            </div>
                            <button type="submit" style={{ ...s.btn, opacity: loggingApmVehicle ? 0.6 : 1 }} disabled={loggingApmVehicle}>{loggingApmVehicle ? 'Saving...' : 'Save Log Entry'}</button>
                          </form>
                        </div>

                        <div style={{ marginTop: '1.5rem' }}>
                          <p style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-secondary)' }}>Recent Logs</p>
                          {!vehicleLogs[myVehicle.id] ? (
                            <button style={{ ...s.btnSm('gray'), fontSize: '13px' }} onClick={() => loadVehicleLogs(myVehicle.id)}>Load logs</button>
                          ) : vehicleLogs[myVehicle.id].length === 0 ? (
                            <div style={s.emptyMsg}>No logs yet.</div>
                          ) : (
                            vehicleLogs[myVehicle.id].map(l => (
                              <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '10px 0', borderBottom: '1px solid var(--nv-border-dim)' }}>
                                <div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '3px', flexWrap: 'wrap' }}>
                                    <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-surface-inset)', color: logTypeBadgeColor(l.log_type), border: '1px solid var(--nv-border-strong)' }}>{vehicleLogLabel(l.log_type)}</span>
                                    {l.mileage && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{Number(l.mileage).toLocaleString()} mi</span>}
                                  </div>
                                  <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                                    {new Date(l.log_date + 'T12:00:00').toLocaleDateString()}
                                    {l.notes && ` · ${l.notes}`}
                                  </div>
                                </div>
                                {l.photo_url && <button style={s.btnSm('gray')} onClick={() => openVehiclePhoto(l.photo_url)}>View Photo</button>}
                              </div>
                            ))
                          )}
                        </div>
                      </>
                    )}
                  </>
                )
              }

              const supers = teamMembers
              const LOG_TYPES = ['Weekly Miles', 'Mileage Update', 'Monthly Photo', 'Oil Change', 'Fuel Fill-up', 'Tire Rotation', 'Inspection', 'Damage Report', 'Other']
              const logTypeBadgeColor = t => t === 'Oil Change' ? 'var(--nv-yellow)' : t === 'Damage Report' ? 'var(--nv-red)' : t === 'Monthly Photo' ? 'var(--nv-blue)' : t === 'Fuel Fill-up' ? 'var(--nv-green)' : t === 'Inspection' ? '#7c3aed' : 'var(--nv-text-secondary)'
              return (
                <>
                  {vehicleMsg && <div style={{ padding: '12px 16px', borderRadius: '8px', marginBottom: '1rem', fontSize: '14px', background: vehicleMsg.type === 'err' ? 'var(--nv-red-bg)' : 'var(--nv-green-bg)', color: vehicleMsg.type === 'err' ? 'var(--nv-red)' : 'var(--nv-green)', border: `1px solid ${vehicleMsg.type === 'err' ? 'var(--nv-red-border)' : 'var(--nv-green-border)'}` }}>{vehicleMsg.text}</div>}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem' }}>
                    <div>
                      <h2 style={{ margin: '0 0 4px', fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Fleet</h2>
                      <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{vehicles.length} vehicle{vehicles.length !== 1 ? 's' : ''}</p>
                    </div>
                    <button style={s.btn} onClick={() => setShowAddVehicle(v => !v)}>{showAddVehicle ? 'Cancel' : '+ Add Vehicle'}</button>
                  </div>

                  {showAddVehicle && (
                    <div style={s.formBox}>
                      <p style={s.formTitle}>New Vehicle</p>
                      <form onSubmit={addVehicle}>
                        <div style={{ ...s.grid3, marginBottom: '12px' }}>
                          <div><label style={s.label}>Name / Identifier *</label><input style={s.input} required value={vehicleForm.name} onChange={e => setVehicleForm(f => ({ ...f, name: e.target.value }))} placeholder="F-250 #1, Truck Red..." /></div>
                          <div><label style={s.label}>Make</label><input style={s.input} value={vehicleForm.make} onChange={e => setVehicleForm(f => ({ ...f, make: e.target.value }))} placeholder="Ford" /></div>
                          <div><label style={s.label}>Model</label><input style={s.input} value={vehicleForm.model} onChange={e => setVehicleForm(f => ({ ...f, model: e.target.value }))} placeholder="F-250" /></div>
                        </div>
                        <div style={{ ...s.grid3, marginBottom: '12px' }}>
                          <div><label style={s.label}>Year</label><input type="number" style={s.input} value={vehicleForm.year} onChange={e => setVehicleForm(f => ({ ...f, year: e.target.value }))} placeholder="2023" /></div>
                          <div><label style={s.label}>License Plate</label><input style={s.input} value={vehicleForm.license_plate} onChange={e => setVehicleForm(f => ({ ...f, license_plate: e.target.value }))} placeholder="ABC-1234" /></div>
                          <div><label style={s.label}>Color</label><input style={s.input} value={vehicleForm.color} onChange={e => setVehicleForm(f => ({ ...f, color: e.target.value }))} placeholder="White" /></div>
                        </div>
                        <div style={{ ...s.grid2, marginBottom: '12px' }}>
                          <div><label style={s.label}>VIN</label><input style={s.input} value={vehicleForm.vin} onChange={e => setVehicleForm(f => ({ ...f, vin: e.target.value }))} placeholder="1FTFW1ET..." /></div>
                          <div>
                            <label style={s.label}>Assign to Superintendent</label>
                            <select style={s.input} value={vehicleForm.assigned_to} onChange={e => setVehicleForm(f => ({ ...f, assigned_to: e.target.value }))}>
                              <option value="">— Unassigned —</option>
                              {supers.map(m => <option key={m.id} value={m.id}>{m.full_name || m.email}</option>)}
                            </select>
                          </div>
                        </div>
                        <div style={{ marginBottom: '12px' }}><label style={s.label}>Notes</label><input style={s.input} value={vehicleForm.notes} onChange={e => setVehicleForm(f => ({ ...f, notes: e.target.value }))} placeholder="Optional notes..." /></div>
                        <button type="submit" style={{ ...s.btn, opacity: savingVehicle ? 0.6 : 1 }} disabled={savingVehicle}>{savingVehicle ? 'Saving...' : 'Add Vehicle'}</button>
                      </form>
                    </div>
                  )}

                  {vehicles.length === 0 && !showAddVehicle && <div style={s.emptyMsg}>No vehicles added yet. Click + Add Vehicle to get started.</div>}

                  {vehicles.map(v => {
                    const isExpanded = expandedVehicleId === v.id
                    const isEditing = editingVehicleId === v.id
                    const logs = vehicleLogs[v.id] || []
                    const lastLog = logs[0]
                    const lastMileage = logs.find(l => l.mileage)?.mileage
                    const lastOilChange = logs.find(l => l.log_type === 'Oil Change')
                    return (
                      <div key={v.id} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', marginBottom: '12px', overflow: 'hidden' }}>
                        {isEditing ? (
                          <div style={{ padding: '1.25rem' }}>
                            <p style={s.formTitle}>Edit Vehicle</p>
                            <div style={{ ...s.grid3, marginBottom: '12px' }}>
                              <div><label style={s.label}>Name *</label><input style={s.input} required value={editVehicleForm.name || ''} onChange={e => setEditVehicleForm(f => ({ ...f, name: e.target.value }))} /></div>
                              <div><label style={s.label}>Make</label><input style={s.input} value={editVehicleForm.make || ''} onChange={e => setEditVehicleForm(f => ({ ...f, make: e.target.value }))} /></div>
                              <div><label style={s.label}>Model</label><input style={s.input} value={editVehicleForm.model || ''} onChange={e => setEditVehicleForm(f => ({ ...f, model: e.target.value }))} /></div>
                            </div>
                            <div style={{ ...s.grid3, marginBottom: '12px' }}>
                              <div><label style={s.label}>Year</label><input type="number" style={s.input} value={editVehicleForm.year || ''} onChange={e => setEditVehicleForm(f => ({ ...f, year: e.target.value }))} /></div>
                              <div><label style={s.label}>License Plate</label><input style={s.input} value={editVehicleForm.license_plate || ''} onChange={e => setEditVehicleForm(f => ({ ...f, license_plate: e.target.value }))} /></div>
                              <div><label style={s.label}>Color</label><input style={s.input} value={editVehicleForm.color || ''} onChange={e => setEditVehicleForm(f => ({ ...f, color: e.target.value }))} /></div>
                            </div>
                            <div style={{ ...s.grid2, marginBottom: '12px' }}>
                              <div><label style={s.label}>VIN</label><input style={s.input} value={editVehicleForm.vin || ''} onChange={e => setEditVehicleForm(f => ({ ...f, vin: e.target.value }))} /></div>
                              <div>
                                <label style={s.label}>Assign to Superintendent</label>
                                <select style={s.input} value={editVehicleForm.assigned_to || ''} onChange={e => setEditVehicleForm(f => ({ ...f, assigned_to: e.target.value }))}>
                                  <option value="">— Unassigned —</option>
                                  {supers.map(m => <option key={m.id} value={m.id}>{m.full_name || m.email}</option>)}
                                </select>
                              </div>
                            </div>
                            <div style={{ marginBottom: '12px' }}><label style={s.label}>Notes</label><input style={s.input} value={editVehicleForm.notes || ''} onChange={e => setEditVehicleForm(f => ({ ...f, notes: e.target.value }))} /></div>
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button style={s.btnSm('orange')} onClick={saveVehicleEdit} disabled={savingVehicleEdit}>{savingVehicleEdit ? 'Saving...' : 'Save'}</button>
                              <button style={s.btnSm('gray')} onClick={() => setEditingVehicleId(null)}>Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div style={{ padding: '1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }} onClick={() => { setExpandedVehicleId(x => x === v.id ? null : v.id); if (!vehicleLogs[v.id]) loadVehicleLogs(v.id) }}>
                              <div style={{ flex: 1 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px', flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{v.name}</span>
                                  {v.year && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{v.year}</span>}
                                  {(v.make || v.model) && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{[v.make, v.model].filter(Boolean).join(' ')}</span>}
                                  {v.color && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{v.color}</span>}
                                  {v.license_plate && <span style={{ padding: '2px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-surface-inset)', color: 'var(--nv-text-secondary)', border: '1px solid var(--nv-border-strong)', fontFamily: 'monospace' }}>{v.license_plate}</span>}
                                </div>
                                <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                                  {v.assigned_profile ? <span style={{ color: 'var(--nv-orange-text)' }}>{v.assigned_profile.full_name}</span> : <span>Unassigned</span>}
                                  {lastMileage && <span> · {Number(lastMileage).toLocaleString()} mi</span>}
                                  {lastOilChange && <span> · Last oil change {new Date(lastOilChange.log_date + 'T12:00:00').toLocaleDateString()}</span>}
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <button style={s.btnSm('gray')} onClick={e => { e.stopPropagation(); setEditingVehicleId(v.id); setEditVehicleForm({ name: v.name, make: v.make || '', model: v.model || '', year: v.year || '', vin: v.vin || '', license_plate: v.license_plate || '', color: v.color || '', assigned_to: v.assigned_to || '', notes: v.notes || '' }) }}>Edit</button>
                                <button className="nv-del" style={s.btnSm('gray')} onClick={e => { e.stopPropagation(); deleteVehicle(v.id) }}>Delete</button>
                                <span style={{ color: 'var(--nv-text-secondary)', fontSize: '13px' }}>{isExpanded ? '▲' : '▼'}</span>
                              </div>
                            </div>

                            {isExpanded && (
                              <div style={{ borderTop: '1px solid var(--nv-border)', padding: '1rem 1.25rem' }}>
                                {logs.length === 0 ? (
                                  <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', margin: 0 }}>No logs yet. The assigned superintendent logs from the field portal.</p>
                                ) : (
                                  logs.map(l => (
                                    <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '10px 0', borderBottom: '1px solid var(--nv-border-dim)' }}>
                                      <div style={{ flex: 1 }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '3px', flexWrap: 'wrap' }}>
                                          <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-surface-inset)', color: logTypeBadgeColor(l.log_type), border: '1px solid var(--nv-border-strong)' }}>{vehicleLogLabel(l.log_type)}</span>
                                          {l.mileage && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{Number(l.mileage).toLocaleString()} mi</span>}
                                          {l.fuel_gallons && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{l.fuel_gallons} gal{l.fuel_cost ? ` · $${Number(l.fuel_cost).toFixed(2)}` : ''}</span>}
                                        </div>
                                        <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                                          {new Date(l.log_date + 'T12:00:00').toLocaleDateString()}
                                          {l.logged_by_profile?.full_name && ` · ${l.logged_by_profile.full_name}`}
                                          {l.notes && ` · ${l.notes}`}
                                        </div>
                                      </div>
                                      {l.photo_url && (
                                        <button style={s.btnSm('gray')} onClick={() => openVehiclePhoto(l.photo_url)}>View Photo</button>
                                      )}
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )
                  })}
                </>
              )
            })()}

            {activeTab === 'tools' && ['principal', 'pm', 'apm'].includes(profile?.role) && (() => {
              const CATEGORIES = ['Power Tools', 'Hand Tools', 'Measuring', 'Safety', 'Equipment', 'Other']
              const STATUS_COLORS = { available: 'var(--nv-green)', checked_out: 'var(--nv-yellow)', repair: 'var(--nv-blue)', lost: 'var(--nv-red)' }
              const COND_COLORS = { good: 'var(--nv-green)', fair: 'var(--nv-yellow)', poor: 'var(--nv-red)' }
              const supers = teamMembers
              const LOG_TYPE_LABELS = { checkout: 'Checked Out', checkin: 'Checked In', repair: 'Sent for Repair', damage: 'Damage Reported', lost: 'Reported Lost', found: 'Found / Recovered', maintenance: 'Maintenance' }

              const filtered = tools.filter(t => {
                if (toolStatusFilter !== 'all' && t.status !== toolStatusFilter) return false
                if (toolCategoryFilter !== 'all' && t.category !== toolCategoryFilter) return false
                return true
              })
              const totalValue = tools.reduce((a, t) => a + Number(t.purchase_cost || 0), 0)
              const checkedOut = tools.filter(t => t.status === 'checked_out').length
              const inRepair = tools.filter(t => t.status === 'repair').length
              const lost = tools.filter(t => t.status === 'lost').length

              return (
                <>
                  {toolMsg && <div style={{ padding: '12px 16px', borderRadius: '8px', marginBottom: '1rem', fontSize: '14px', background: toolMsg.type === 'err' ? 'var(--nv-red-bg)' : 'var(--nv-green-bg)', color: toolMsg.type === 'err' ? 'var(--nv-red)' : 'var(--nv-green)', border: `1px solid ${toolMsg.type === 'err' ? 'var(--nv-red-border)' : 'var(--nv-green-border)'}` }}>{toolMsg.text}</div>}

                  {/* Stats row */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px', marginBottom: '1.5rem' }} className="rx-stats">
                    {[
                      { label: 'Total Tools', value: tools.length, color: 'var(--nv-text-primary)' },
                      { label: 'Checked Out', value: checkedOut, color: 'var(--nv-yellow)' },
                      { label: 'In Repair', value: inRepair, color: 'var(--nv-blue)' },
                      { label: 'Fleet Value', value: '$' + totalValue.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 }), color: 'var(--nv-green)' },
                    ].map(stat => (
                      <div key={stat.label} className="nv-stat-card nv-dash-kpi" style={s.ovCard}>
                        <p style={s.ovLabel}>{stat.label}</p>
                        <p style={{ ...s.ovValue(stat.color), fontSize: '24px' }}>{stat.value}</p>
                      </div>
                    ))}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '10px' }}>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <select style={s.filterSelect} value={toolStatusFilter} onChange={e => setToolStatusFilter(e.target.value)}>
                        <option value="all">All statuses</option>
                        <option value="available">Available</option>
                        <option value="checked_out">Checked Out</option>
                        <option value="repair">In Repair</option>
                        <option value="lost">Lost</option>
                      </select>
                      <select style={s.filterSelect} value={toolCategoryFilter} onChange={e => setToolCategoryFilter(e.target.value)}>
                        <option value="all">All categories</option>
                        {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </div>
                    <button style={s.btn} onClick={() => setShowAddTool(v => !v)}>{showAddTool ? 'Cancel' : '+ Add Tool'}</button>
                  </div>

                  {showAddTool && (
                    <div style={s.formBox}>
                      <p style={s.formTitle}>New Tool</p>
                      <form onSubmit={addTool}>
                        <div style={{ ...s.grid3, marginBottom: '12px' }}>
                          <div><label style={s.label}>Tool Name *</label><input style={s.input} required value={toolForm.name} onChange={e => setToolForm(f => ({ ...f, name: e.target.value }))} placeholder="Dewalt Drill, Circular Saw..." /></div>
                          <div><label style={s.label}>Brand</label><input style={s.input} value={toolForm.brand} onChange={e => setToolForm(f => ({ ...f, brand: e.target.value }))} placeholder="Dewalt, Milwaukee..." /></div>
                          <div><label style={s.label}>Model</label><input style={s.input} value={toolForm.model} onChange={e => setToolForm(f => ({ ...f, model: e.target.value }))} placeholder="DCD996B..." /></div>
                        </div>
                        <div style={{ ...s.grid3, marginBottom: '12px' }}>
                          <div>
                            <label style={s.label}>Category</label>
                            <select style={s.input} value={toolForm.category} onChange={e => setToolForm(f => ({ ...f, category: e.target.value }))}>
                              {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </div>
                          <div><label style={s.label}>Serial Number</label><input style={s.input} value={toolForm.serial_number} onChange={e => setToolForm(f => ({ ...f, serial_number: e.target.value }))} placeholder="SN-12345..." /></div>
                          <div>
                            <label style={s.label}>Condition</label>
                            <select style={s.input} value={toolForm.condition} onChange={e => setToolForm(f => ({ ...f, condition: e.target.value }))}>
                              <option value="good">Good</option>
                              <option value="fair">Fair</option>
                              <option value="poor">Poor</option>
                            </select>
                          </div>
                        </div>
                        <div style={{ ...s.grid3, marginBottom: '12px' }}>
                          <div><label style={s.label}>Purchase Date</label><input type="date" style={s.input} value={toolForm.purchase_date} onChange={e => setToolForm(f => ({ ...f, purchase_date: e.target.value }))} /></div>
                          <div><label style={s.label}>Purchase Cost ($)</label><input type="number" step="0.01" style={s.input} value={toolForm.purchase_cost} onChange={e => setToolForm(f => ({ ...f, purchase_cost: e.target.value }))} placeholder="0.00" /></div>
                          <div>
                            <label style={s.label}>Assign to Superintendent</label>
                            <select style={s.input} value={toolForm.assigned_to} onChange={e => setToolForm(f => ({ ...f, assigned_to: e.target.value }))}>
                              <option value="">— Available / Unassigned —</option>
                              {supers.map(m => <option key={m.id} value={m.id}>{m.full_name || m.email}</option>)}
                            </select>
                          </div>
                        </div>
                        <div style={{ marginBottom: '12px' }}><label style={s.label}>Job Site</label><input style={s.input} value={toolForm.job_site} onChange={e => setToolForm(f => ({ ...f, job_site: e.target.value }))} placeholder="Site location..." /></div>
                        <div style={{ marginBottom: '12px' }}><label style={s.label}>Notes</label><input style={s.input} value={toolForm.notes} onChange={e => setToolForm(f => ({ ...f, notes: e.target.value }))} placeholder="Optional notes..." /></div>
                        <button type="submit" style={{ ...s.btn, opacity: savingTool ? 0.6 : 1 }} disabled={savingTool}>{savingTool ? 'Saving...' : 'Add Tool'}</button>
                      </form>
                    </div>
                  )}

                  {filtered.length === 0 && !showAddTool && <div style={s.emptyMsg}>No tools found. Add your first tool above.</div>}

                  {filtered.map(t => {
                    const isExpanded = expandedToolId === t.id
                    const isEditing = editingToolId === t.id
                    const logs = toolLogs[t.id] || []
                    return (
                      <div key={t.id} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', marginBottom: '10px', overflow: 'hidden' }}>
                        {isEditing ? (
                          <div style={{ padding: '1.25rem' }}>
                            <p style={s.formTitle}>Edit Tool</p>
                            <div style={{ ...s.grid3, marginBottom: '12px' }}>
                              <div><label style={s.label}>Name *</label><input style={s.input} required value={editToolForm.name || ''} onChange={e => setEditToolForm(f => ({ ...f, name: e.target.value }))} /></div>
                              <div><label style={s.label}>Brand</label><input style={s.input} value={editToolForm.brand || ''} onChange={e => setEditToolForm(f => ({ ...f, brand: e.target.value }))} /></div>
                              <div><label style={s.label}>Model</label><input style={s.input} value={editToolForm.model || ''} onChange={e => setEditToolForm(f => ({ ...f, model: e.target.value }))} /></div>
                            </div>
                            <div style={{ ...s.grid3, marginBottom: '12px' }}>
                              <div><label style={s.label}>Category</label><select style={s.input} value={editToolForm.category || 'Other'} onChange={e => setEditToolForm(f => ({ ...f, category: e.target.value }))}>{CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
                              <div><label style={s.label}>Serial Number</label><input style={s.input} value={editToolForm.serial_number || ''} onChange={e => setEditToolForm(f => ({ ...f, serial_number: e.target.value }))} /></div>
                              <div><label style={s.label}>Condition</label><select style={s.input} value={editToolForm.condition || 'good'} onChange={e => setEditToolForm(f => ({ ...f, condition: e.target.value }))}><option value="good">Good</option><option value="fair">Fair</option><option value="poor">Poor</option></select></div>
                            </div>
                            <div style={{ ...s.grid3, marginBottom: '12px' }}>
                              <div><label style={s.label}>Status</label><select style={s.input} value={editToolForm.status || 'available'} onChange={e => setEditToolForm(f => ({ ...f, status: e.target.value }))}><option value="available">Available</option><option value="checked_out">Checked Out</option><option value="repair">In Repair</option><option value="lost">Lost</option></select></div>
                              <div><label style={s.label}>Assign to Super</label><select style={s.input} value={editToolForm.assigned_to || ''} onChange={e => setEditToolForm(f => ({ ...f, assigned_to: e.target.value, status: e.target.value ? 'checked_out' : 'available' }))}><option value="">— Available —</option>{supers.map(m => <option key={m.id} value={m.id}>{m.full_name || m.email}</option>)}</select></div>
                              <div><label style={s.label}>Job Site</label><input style={s.input} value={editToolForm.job_site || ''} onChange={e => setEditToolForm(f => ({ ...f, job_site: e.target.value }))} /></div>
                            </div>
                            <div style={{ marginBottom: '12px' }}><label style={s.label}>Notes</label><input style={s.input} value={editToolForm.notes || ''} onChange={e => setEditToolForm(f => ({ ...f, notes: e.target.value }))} /></div>
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button style={s.btnSm('orange')} onClick={saveToolEdit} disabled={savingToolEdit}>{savingToolEdit ? 'Saving...' : 'Save'}</button>
                              <button style={s.btnSm('gray')} onClick={() => setEditingToolId(null)}>Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div style={{ padding: '12px 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }} onClick={() => { setExpandedToolId(x => x === t.id ? null : t.id); if (!toolLogs[t.id]) loadToolLogs(t.id) }}>
                              <div style={{ flex: 1 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '3px', flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{t.name}</span>
                                  <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-surface-inset)', color: STATUS_COLORS[t.status] || 'var(--nv-text-tertiary)', border: '1px solid var(--nv-border-strong)' }}>{t.status?.replace('_', ' ').toUpperCase()}</span>
                                  <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-surface-inset)', color: 'var(--nv-text-secondary)', border: '1px solid var(--nv-border-strong)' }}>{t.category}</span>
                                  <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-surface-inset)', color: COND_COLORS[t.condition] || 'var(--nv-text-tertiary)', border: '1px solid var(--nv-border-strong)' }}>{t.condition}</span>
                                </div>
                                <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                                  {[t.brand, t.model].filter(Boolean).join(' ')}
                                  {t.serial_number && ` · SN: ${t.serial_number}`}
                                  {t.assigned_profile && <span style={{ color: 'var(--nv-orange-text)' }}> · {t.assigned_profile.full_name}</span>}
                                  {t.job_site && ` · ${t.job_site}`}
                                  {t.purchase_cost && <span style={{ color: 'var(--nv-green)' }}> · ${Number(t.purchase_cost).toLocaleString()}</span>}
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <button style={s.btnSm('gray')} onClick={e => { e.stopPropagation(); setEditingToolId(t.id); setEditToolForm({ name: t.name, brand: t.brand || '', model: t.model || '', serial_number: t.serial_number || '', category: t.category || 'Other', purchase_date: t.purchase_date || '', purchase_cost: t.purchase_cost || '', condition: t.condition || 'good', status: t.status || 'available', assigned_to: t.assigned_to || '', job_site: t.job_site || '', notes: t.notes || '' }) }}>Edit</button>
                                <button style={s.btnSm('red')} onClick={e => { e.stopPropagation(); deleteTool(t.id) }}>Retire</button>
                                <span style={{ color: 'var(--nv-text-secondary)', fontSize: '13px' }}>{isExpanded ? '▲' : '▼'}</span>
                              </div>
                            </div>
                            {isExpanded && (
                              <div style={{ borderTop: '1px solid var(--nv-border)', padding: '1rem 1.25rem' }}>
                                {logs.length === 0 ? <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', margin: 0 }}>No history yet.</p> : logs.map(l => (
                                  <div key={l.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--nv-border-dim)' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                      <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-surface-inset)', color: l.log_type === 'checkout' ? 'var(--nv-yellow)' : l.log_type === 'checkin' ? 'var(--nv-green)' : l.log_type === 'lost' ? 'var(--nv-red)' : 'var(--nv-text-tertiary)', border: '1px solid var(--nv-border-strong)' }}>{LOG_TYPE_LABELS[l.log_type] || l.log_type}</span>
                                      <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{new Date(l.log_date + 'T12:00:00').toLocaleDateString()}</span>
                                      {l.assigned_profile?.full_name && <span style={{ fontSize: '13px', color: 'var(--nv-orange-text)' }}>{l.assigned_profile.full_name}</span>}
                                      {l.notes && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>· {l.notes}</span>}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )
                  })}
                </>
              )
            })()}

            {/* ── ORDERS ── */}
            {activeTab === 'orders' && (() => {
              const STATUS_COLORS = {
                ordered:   { color: 'var(--nv-yellow)', bg: 'var(--nv-tint-amber)', border: 'var(--nv-st-pending-bd)' },
                shipped:   { color: 'var(--nv-blue)', bg: 'var(--nv-blue-bg)', border: 'var(--nv-blue-border)' },
                delivered: { color: 'var(--nv-green)', bg: 'var(--nv-green-bg)', border: 'var(--nv-green-border)' },
                installed: { color: '#7c3aed', bg: '#faf5ff', border: '#e9d5ff' },
                canceled:  { color: 'var(--nv-red)', bg: 'var(--nv-red-bg)', border: 'var(--nv-red-border)' },
              }
              const STATUSES = ['ordered', 'shipped', 'delivered', 'installed', 'canceled']
              const CARRIERS = ['UPS', 'FedEx', 'USPS', 'Amazon', 'Other']
              const trackingUrl = (carrier, num) => {
                if (!num) return null
                if (carrier === 'UPS') return `https://www.ups.com/track?tracknum=${num}`
                if (carrier === 'FedEx') return `https://www.fedex.com/fedextrack/?trknbr=${num}`
                if (carrier === 'USPS') return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${num}`
                if (carrier === 'Amazon') return `https://www.amazon.com/progress-tracker/package/?orderId=${num}`
                return null
              }
              const statusBadge = (status) => {
                const c = STATUS_COLORS[status] || STATUS_COLORS.ordered
                return { padding: '3px 10px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', letterSpacing: '1px', textTransform: 'uppercase', background: c.bg, color: c.color, border: `1px solid ${c.border}` }
              }
              const filtered = orders.filter(o =>
                (!ordersJobFilter || o.job_id === ordersJobFilter) &&
                (!ordersStatusFilter || o.status === ordersStatusFilter)
              )
              const openCount = orders.filter(o => o.status === 'ordered' || o.status === 'shipped').length
              const deliveredThisWeek = orders.filter(o => {
                if (o.status !== 'delivered') return false
                const d = new Date(o.created_at)
                const now = new Date()
                return (now - d) < 7 * 24 * 60 * 60 * 1000
              }).length
              return (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '12px' }}>
                    <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Orders</h2>
                    <button style={s.btn} onClick={() => setShowNewOrder(v => !v)}>{showNewOrder ? 'Cancel' : '+ New Order'}</button>
                  </div>

                  {/* Stats */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }} className="rx-stats">
                    {[
                      { label: 'Open Orders', value: openCount, color: 'var(--nv-yellow)' },
                      { label: 'Delivered This Week', value: deliveredThisWeek, color: 'var(--nv-green)' },
                      { label: 'Total Orders', value: orders.length, color: 'var(--nv-text-primary)' },
                    ].map(({ label, value, color }) => (
                      <div key={label} className="nv-dash-kpi" style={s.ovCard}>
                        <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)', marginBottom: '8px' }}>{label}</div>
                        <div style={{ fontSize: '28px', fontWeight: '700', color, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
                      </div>
                    ))}
                  </div>

                  {/* New Order Form */}
                  {showNewOrder && (
                    <form onSubmit={saveOrder} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', padding: '1.5rem', marginBottom: '1.5rem' }}>
                      <p style={{ margin: '0 0 1rem', fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>New Order</p>
                      <div style={s.grid2}>
                        <div>
                          <label style={s.label}>Job *</label>
                          <select value={newOrderForm.job_id} onChange={e => setNewOrderForm(f => ({ ...f, job_id: e.target.value }))} required style={{ ...s.input, color: 'var(--nv-text-primary)' }}>
                            <option value="">Select job…</option>
                            {nonPreviewJobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                          </select>
                        </div>
                        <div>
                          <label style={s.label}>Vendor</label>
                          <input value={newOrderForm.vendor} onChange={e => setNewOrderForm(f => ({ ...f, vendor: e.target.value }))} style={s.input} placeholder="Home Depot, Amazon…" />
                        </div>
                      </div>
                      <div style={{ marginTop: '12px' }}>
                        <label style={s.label}>Description *</label>
                        <input value={newOrderForm.description} onChange={e => setNewOrderForm(f => ({ ...f, description: e.target.value }))} required style={s.input} placeholder="What was ordered…" />
                      </div>
                      <div style={{ ...s.grid3, marginTop: '12px' }}>
                        <div>
                          <label style={s.label}>Amount ($)</label>
                          <input type="number" value={newOrderForm.amount} onChange={e => setNewOrderForm(f => ({ ...f, amount: e.target.value }))} style={s.input} placeholder="0.00" />
                        </div>
                        <div>
                          <label style={s.label}>PO Number</label>
                          <input value={newOrderForm.po_number} onChange={e => setNewOrderForm(f => ({ ...f, po_number: e.target.value }))} style={s.input} />
                        </div>
                        <div>
                          <label style={s.label}>Order Date</label>
                          <input type="date" value={newOrderForm.ordered_at} onChange={e => setNewOrderForm(f => ({ ...f, ordered_at: e.target.value }))} style={s.input} />
                        </div>
                      </div>
                      <div style={{ ...s.grid3, marginTop: '12px' }}>
                        <div>
                          <label style={s.label}>Carrier</label>
                          <select value={newOrderForm.carrier} onChange={e => setNewOrderForm(f => ({ ...f, carrier: e.target.value }))} style={{ ...s.input, color: 'var(--nv-text-primary)' }}>
                            {CARRIERS.map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </div>
                        <div>
                          <label style={s.label}>Tracking #</label>
                          <input value={newOrderForm.tracking_number} onChange={e => setNewOrderForm(f => ({ ...f, tracking_number: e.target.value }))} style={s.input} />
                        </div>
                        <div>
                          <label style={s.label}>Status</label>
                          <select value={newOrderForm.status} onChange={e => setNewOrderForm(f => ({ ...f, status: e.target.value }))} style={{ ...s.input, color: 'var(--nv-text-primary)' }}>
                            {STATUSES.map(st => <option key={st} value={st}>{st}</option>)}
                          </select>
                        </div>
                      </div>
                      <div style={{ marginTop: '12px' }}>
                        <label style={s.label}>Notes</label>
                        <input value={newOrderForm.notes} onChange={e => setNewOrderForm(f => ({ ...f, notes: e.target.value }))} style={s.input} />
                      </div>
                      <div style={{ marginTop: '1rem', display: 'flex', gap: '12px' }}>
                        <button type="submit" disabled={savingOrder} style={s.btn}>{savingOrder ? 'Saving…' : 'Save Order'}</button>
                      </div>
                    </form>
                  )}

                  {/* Filters */}
                  <div style={s.filterRow}>
                    <select value={ordersJobFilter} onChange={e => setOrdersJobFilter(e.target.value)} style={s.filterSelect} className="nv-dash-orders-job">
                      <option value="">All jobs</option>
                      {nonPreviewJobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                    </select>
                    <select value={ordersStatusFilter} onChange={e => setOrdersStatusFilter(e.target.value)} style={s.filterSelect}>
                      <option value="">All statuses</option>
                      {STATUSES.map(st => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </div>

                  {/* Orders List */}
                  <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', overflow: 'hidden', marginBottom: '2rem' }}>
                    {filtered.length === 0 ? (
                      <div style={s.emptyMsg}>No orders yet. Click "+ New Order" to add one.</div>
                    ) : filtered.map((o, idx) => {
                      const tUrl = trackingUrl(o.carrier, o.tracking_number)
                      return (
                        <div key={o.id} style={{ padding: '14px 20px', borderBottom: idx < filtered.length - 1 ? '1px solid var(--nv-border-dim)' : 'none', display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                            <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)', marginBottom: '2px' }}>{o.description}</div>
                            <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                              {o.jobs?.job_number ? `#${o.jobs.job_number} — ${o.jobs.project_name}` : ''}{o.vendor ? ` · ${o.vendor}` : ''}{o.po_number ? ` · PO ${o.po_number}` : ''}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', flexShrink: 0 }}>
                            {o.amount != null && <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>${Number(o.amount).toLocaleString()}</span>}
                            {tUrl ? (
                              <a href={tUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: '13px', color: 'var(--nv-blue)', textDecoration: 'none' }}>
                                {o.carrier} {o.tracking_number?.slice(-6)} ↗
                              </a>
                            ) : o.tracking_number ? (
                              <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{o.tracking_number}</span>
                            ) : null}
                            <select
                              value={o.status}
                              disabled={updatingOrderId === o.id}
                              onChange={e => updateOrderStatus(o.id, e.target.value)}
                              style={{ ...statusBadge(o.status), border: `1px solid ${(STATUS_COLORS[o.status] || STATUS_COLORS.ordered).border}`, cursor: 'pointer', outline: 'none' }}
                            >
                              {STATUSES.map(st => <option key={st} value={st}>{st}</option>)}
                            </select>
                            <button className="nv-del" onClick={() => deleteOrder(o.id)} style={{ background: 'none', border: 'none', color: 'var(--nv-text-primary)', cursor: 'pointer', fontSize: '16px', padding: '0 4px' }} title="Delete">×</button>
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* Templates Section */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <h3 style={{ margin: 0, fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Order Templates</h3>
                    <button style={s.btnSm('orange')} onClick={() => setShowNewTemplate(v => !v)}>{showNewTemplate ? 'Cancel' : '+ New Template'}</button>
                  </div>

                  {showNewTemplate && (
                    <form onSubmit={saveTemplate} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', padding: '1.5rem', marginBottom: '1.5rem' }}>
                      <div style={s.grid2}>
                        <div>
                          <label style={s.label}>Template Name *</label>
                          <input value={newTplForm.name} onChange={e => setNewTplForm(f => ({ ...f, name: e.target.value }))} required style={s.input} placeholder="Braum's Standard, Hotel Reno…" />
                        </div>
                        <div>
                          <label style={s.label}>Description</label>
                          <input value={newTplForm.description} onChange={e => setNewTplForm(f => ({ ...f, description: e.target.value }))} style={s.input} />
                        </div>
                      </div>
                      <div style={{ marginTop: '1rem' }}>
                        <p style={{ margin: '0 0 8px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Items</p>
                        {newTplItems.map((item, idx) => (
                          <div key={idx} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 80px 80px auto', gap: '8px', marginBottom: '8px', alignItems: 'center' }}>
                            <input value={item.item_name} onChange={e => setNewTplItems(prev => prev.map((x, i) => i === idx ? { ...x, item_name: e.target.value } : x))} style={s.input} placeholder="Item name" />
                            <input value={item.category} onChange={e => setNewTplItems(prev => prev.map((x, i) => i === idx ? { ...x, category: e.target.value } : x))} style={s.input} placeholder="Category" />
                            <input type="number" value={item.default_qty} onChange={e => setNewTplItems(prev => prev.map((x, i) => i === idx ? { ...x, default_qty: e.target.value } : x))} style={s.input} placeholder="Qty" />
                            <input value={item.unit} onChange={e => setNewTplItems(prev => prev.map((x, i) => i === idx ? { ...x, unit: e.target.value } : x))} style={s.input} placeholder="Unit" />
                            <button className="nv-del" type="button" onClick={() => setNewTplItems(prev => prev.filter((_, i) => i !== idx))} style={{ background: 'none', border: 'none', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '18px' }}>×</button>
                          </div>
                        ))}
                        <button type="button" onClick={() => setNewTplItems(prev => [...prev, { item_name: '', category: '', default_qty: '1', unit: 'each' }])} style={s.btnSm(null)}>+ Add Item</button>
                      </div>
                      <div style={{ marginTop: '1rem' }}>
                        <button type="submit" disabled={savingTemplate} style={s.btn}>{savingTemplate ? 'Saving…' : 'Save Template'}</button>
                      </div>
                    </form>
                  )}

                  {orderTemplates.length === 0 ? (
                    <div style={s.emptyMsg}>No templates yet.</div>
                  ) : orderTemplates.map(tpl => (
                    <div key={tpl.id} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', marginBottom: '8px', overflow: 'hidden' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', cursor: 'pointer' }} onClick={() => setExpandedTpl(v => v === tpl.id ? null : tpl.id)}>
                        <div>
                          <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{tpl.name}</span>
                          {tpl.description && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginLeft: '10px' }}>{tpl.description}</span>}
                          <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginLeft: '10px' }}>{tpl.order_template_items?.length || 0} items</span>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                          <button className="nv-del" onClick={e => { e.stopPropagation(); deleteTemplate(tpl.id) }} style={s.btnSm('gray')}>Delete</button>
                          <span style={{ color: 'var(--nv-text-secondary)' }}>{expandedTpl === tpl.id ? '▲' : '▼'}</span>
                        </div>
                      </div>
                      {expandedTpl === tpl.id && (
                        <div style={{ borderTop: '1px solid var(--nv-border)', padding: '1rem 20px' }}>
                          {(!tpl.order_template_items || tpl.order_template_items.length === 0) ? (
                            <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', margin: 0 }}>No items in this template.</p>
                          ) : (
                            <div className="rx-scroll-x">
                              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px', color: 'var(--nv-text-secondary)' }}>
                                <thead>
                                  <tr style={{ borderBottom: '1px solid var(--nv-border)' }}>
                                    <th style={{ textAlign: 'left', padding: '4px 0', color: 'var(--nv-text-secondary)', fontWeight: '600', fontSize: '12px' }}>ITEM</th>
                                    <th style={{ textAlign: 'left', padding: '4px 8px', color: 'var(--nv-text-secondary)', fontWeight: '600', fontSize: '12px' }}>CATEGORY</th>
                                    <th style={{ textAlign: 'right', padding: '4px 0', color: 'var(--nv-text-secondary)', fontWeight: '600', fontSize: '12px' }}>QTY</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {[...(tpl.order_template_items || [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)).map(item => (
                                    <tr key={item.id} style={{ borderBottom: '1px solid var(--nv-border-dim)' }}>
                                      <td style={{ padding: '8px 0', color: 'var(--nv-text-primary)' }}>{item.item_name}</td>
                                      <td style={{ padding: '8px 8px', color: 'var(--nv-text-secondary)' }}>{item.category || '—'}</td>
                                      <td style={{ padding: '8px 0', textAlign: 'right' }}>{item.default_qty} {item.unit}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </>
              )
            })()}

            {activeTab === 'permissions' && isPrincipal(profile?.role) && (
              <div>
                <div style={{ marginBottom: '1.5rem' }}>
                  <h2 style={s.sectionTitle}>Role Permissions</h2>
                  <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', margin: '4px 0 0' }}>
                    Controls interface visibility only — shows or hides tabs and actions in the portal. Server-side authorization enforces the actual access rules independently; hiding a UI element does not remove the underlying permission, and showing one does not grant it.
                  </p>
                </div>
                {permsLoading ? (
                  <div style={{ color: 'var(--nv-text-secondary)', padding: '2rem', textAlign: 'center', fontSize: '14px' }}>Loading permissions…</div>
                ) : !rolePerms ? (
                  <div style={{ color: 'var(--nv-text-secondary)', padding: '2rem', textAlign: 'center', fontSize: '14px' }}>Click the tab to load permissions.</div>
                ) : (
                  <div style={{ overflowX: 'auto' }} className="nv-dash-table-scroll">
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', minWidth: '820px' }} className="nv-dash-perm-table">
                      <thead>
                        <tr style={{ borderBottom: '2px solid var(--nv-border)' }}>
                          <th style={{ textAlign: 'left', padding: '10px 12px', color: 'var(--nv-text-primary)', fontWeight: '600', width: '220px', position: 'sticky', left: 0, zIndex: 2, background: 'var(--nv-surface-alt)' }} className="nv-dash-perm-feature">Feature</th>
                          {PERM_ROLES.map(r => (
                            <th key={r.key} style={{ textAlign: 'center', padding: '10px 6px', color: 'var(--nv-text-primary)', fontWeight: '600', width: '78px', fontSize: '12px' }}>{r.label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {PERM_GROUPS.map(group => (
                          <>
                            <tr key={group.label}>
                              <td colSpan={9} style={{ padding: '10px 12px 4px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.6px', background: 'var(--nv-surface-alt)', borderTop: '1px solid var(--nv-border)' }}>
                                {group.label}
                              </td>
                            </tr>
                            {group.features.map((f, fi) => (
                              <tr key={f.key} style={{ borderBottom: '1px solid var(--nv-border-dim)', background: fi % 2 === 0 ? 'var(--nv-surface)' : 'var(--nv-surface-alt)' }}>
                                <td style={{ padding: '8px 12px', position: 'sticky', left: 0, zIndex: 2, background: fi % 2 === 0 ? 'var(--nv-surface)' : 'var(--nv-surface-alt)' }} className="nv-dash-perm-feature">
                                  <div style={{ fontWeight: '500', color: 'var(--nv-text-primary)', fontSize: '13px' }}>{f.label}</div>
                                  <div style={{ fontSize: '12px', color: 'var(--nv-text-tertiary)', marginTop: '1px' }}>{f.desc}</div>
                                </td>
                                {PERM_ROLES.map(r => {
                                  const enabled = !!(rolePerms[r.key]?.[f.key])
                                  return (
                                    <td key={r.key} style={{ textAlign: 'center', padding: '8px 6px' }}>
                                      <button
                                        className="nv-dash-perm-toggle"
                                        onClick={() => togglePermission(r.key, f.key, enabled)}
                                        title={`${enabled ? 'Disable' : 'Enable'} ${f.label} for ${r.label}`}
                                        style={{
                                          width: '34px', height: '19px',
                                          background: enabled ? 'var(--nv-green)' : 'var(--nv-border-strong)',
                                          borderRadius: '10px', border: 'none', cursor: 'pointer',
                                          position: 'relative', transition: 'background 0.15s',
                                          display: 'inline-block',
                                        }}
                                      >
                                        <span style={{
                                          position: 'absolute', top: '2px',
                                          left: enabled ? '17px' : '2px',
                                          width: '15px', height: '15px',
                                          background: 'var(--nv-surface)', borderRadius: '50%',
                                          transition: 'left 0.15s', display: 'block',
                                          boxShadow: '0 1px 2px rgba(0,0,0,0.15)',
                                        }} />
                                      </button>
                                    </td>
                                  )
                                })}
                              </tr>
                            ))}
                          </>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'maintenance' && isLandon && (
              <div style={{ maxWidth: '720px' }}>
                <h2 style={{ margin: '0 0 1.25rem', fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Maintenance Report <span style={{ fontSize: '12px', color: 'var(--nv-orange-text)', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '99px', padding: '2px 8px', fontWeight: '700', verticalAlign: 'middle', marginLeft: '6px' }}>JaxEm Fabrication LLC</span></h2>

                <form onSubmit={submitMxReport} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', padding: '20px', marginBottom: '24px' }}>
                  <div style={{ fontSize: '14px', fontWeight: '800', color: 'var(--nv-text-primary)', marginBottom: '16px', letterSpacing: '-0.2px' }}>New Report</div>
                  <div style={s.grid2}>
                    <div>
                      <label style={s.label}>Date *</label>
                      <input type="date" style={s.input} value={mxForm.report_date} onChange={e => setMxForm(f => ({ ...f, report_date: e.target.value }))} required />
                    </div>
                    <div>
                      <label style={s.label}>Current Hours</label>
                      <input type="number" style={s.input} value={mxForm.current_hours} onChange={e => setMxForm(f => ({ ...f, current_hours: e.target.value }))} placeholder="e.g. 1842" min="0" step="0.1" />
                    </div>
                  </div>
                  <div style={{ marginBottom: '14px', marginTop: '14px' }}>
                    <label style={s.label}>Equipment *</label>
                    <select style={s.input} value={mxForm.equipment_name} onChange={e => setMxForm(f => ({ ...f, equipment_name: e.target.value }))} required>
                      <option value="">Select equipment…</option>
                      <option>Cat Mini Excavator 2025 Model 304-07 Serial AN405295</option>
                      <option>Cat Telehandler 2020 TL943D Serial MLJ01178</option>
                      <option>Cat Telehandler 2018 TL943D Serial MLJ00675</option>
                      <option>Cat Compact Track Loader 2021 259D3 Serial CW909438</option>
                    </select>
                  </div>
                  <div style={{ marginBottom: '14px' }}>
                    <label style={s.label}>Work Performed *</label>
                    <textarea style={{ ...s.input, minHeight: '110px', resize: 'vertical' }} value={mxForm.description} onChange={e => setMxForm(f => ({ ...f, description: e.target.value }))} placeholder="Oil change, filter replacement, greased fittings, inspected tracks…" required />
                  </div>
                  <div style={{ marginBottom: '16px' }}>
                    <label style={s.label}>Photos</label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '8px 14px', background: uploadingMxPhoto ? 'var(--nv-surface-inset)' : 'var(--nv-surface)', color: uploadingMxPhoto ? 'var(--nv-text-tertiary)' : 'var(--nv-text-primary)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '13px', fontWeight: '700', cursor: uploadingMxPhoto ? 'not-allowed' : 'pointer', letterSpacing: '1px', textTransform: 'uppercase' }}>
                      {uploadingMxPhoto ? 'Uploading...' : '+ Add Photos'}
                      <input type="file" accept="image/*" multiple style={{ display: 'none' }} disabled={uploadingMxPhoto} onChange={e => { Array.from(e.target.files || []).forEach(f => uploadMxPhoto(f)); e.target.value = '' }} />
                    </label>
                    {mxPhotos.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }}>
                        {mxPhotos.map((p, i) => (
                          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '6px', padding: '6px 10px', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                            {mxPhotoUrls[p.path] && <img src={mxPhotoUrls[p.path]} alt="" style={{ width: '36px', height: '36px', objectFit: 'cover', borderRadius: '4px' }} />}
                            <span>{p.name}</span>
                            <button className="nv-del" type="button" onClick={() => setMxPhotos(l => l.filter((_, j) => j !== i))} style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '14px', padding: 0, lineHeight: 1 }}>×</button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <button type="submit" disabled={submittingMx} style={{ padding: '10px 22px', background: submittingMx ? 'var(--nv-border)' : '#e8590c', color: submittingMx ? 'var(--nv-text-tertiary)' : '#fff', border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: '700', cursor: submittingMx ? 'default' : 'pointer' }}>
                    {submittingMx ? 'Saving...' : 'Save Report'}
                  </button>
                </form>

                <div style={{ fontSize: '12px', fontWeight: '800', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '12px' }}>
                  Past Reports ({mxReports.length})
                </div>
                {mxReports.length === 0 && (
                  <div style={{ color: 'var(--nv-text-tertiary)', fontSize: '14px', textAlign: 'center', padding: '32px 0' }}>No reports yet.</div>
                )}
                {mxReports.map(r => (
                  <div key={r.id} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', padding: '16px 18px', marginBottom: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '10px' }}>
                      <div>
                        <div style={{ fontWeight: '800', fontSize: '15px', color: 'var(--nv-text-primary)' }}>{r.equipment_name}</div>
                        <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '2px' }}>
                          {new Date(r.report_date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                          {r.current_hours != null && <span style={{ marginLeft: '10px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border)', borderRadius: '99px', padding: '1px 8px', fontSize: '12px', fontWeight: '700' }}>{Number(r.current_hours).toLocaleString()} hrs</span>}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button onClick={() => printMxReport(r)} style={s.btnSm('orange')}>Export PDF</button>
                        <button onClick={() => sendMxReport(r)} disabled={!!sendingMxReport} style={{ ...s.btnSm('gray'), opacity: sendingMxReport ? 0.6 : 1 }}>{sendingMxReport === r.id ? 'Sending…' : 'Send Report'}</button>
                        <button className="nv-del" onClick={() => deleteMxReport(r.id)} style={{ background: 'none', border: '1px solid var(--nv-border-strong)', color: 'var(--nv-red)', borderRadius: '6px', padding: '5px 10px', fontSize: '13px', cursor: 'pointer', fontWeight: '700' }}>Delete</button>
                      </div>
                    </div>
                    <div style={{ fontSize: '14px', color: 'var(--nv-text-primary)', lineHeight: 1.6, whiteSpace: 'pre-wrap', background: 'var(--nv-surface-alt)', borderRadius: '6px', padding: '10px 12px', marginBottom: (r.photos || []).length ? '10px' : 0 }}>{r.description}</div>
                    {(r.photos || []).length > 0 && (
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
                        {(r.photos || []).map((p, i) => {
                          const path = p.path || p
                          const url = mxPhotoUrls[path]
                          return url ? <img key={i} src={url} alt="" style={{ width: '72px', height: '72px', objectFit: 'cover', borderRadius: '6px', border: '1px solid var(--nv-border)', cursor: 'pointer' }} onClick={() => window.open(url, '_blank')} /> : null
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

      </main>
    </div>
  )
}




