'use client'
import React, { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import { authFetch } from '../../lib/client-fetch'
import { fetchJson, jsonInit } from '../../lib/fetch-json'
import { putToSignedUrl } from '../../lib/file-upload-client'
import { openFile, openStorageFile } from '../../lib/open-file'
import { isPartner } from '../../lib/partners'
import { jobHrefById } from '../../lib/job-links'
import BotAccessPanel from './BotAccessPanel'
import MobileTopBar from '../components/MobileTopBar'
import NotificationBell from '../components/NotificationBell'
import { adminTarget } from '../../lib/notification-labels'
import { isBotAccount } from '../../lib/bot-rules'
import { prepareDirectorySave } from '../../lib/company-identity'
import { todayCentral, isBeforeTodayCentral } from '../../lib/central-date'
import { isCoiDate, fmtCoiDate } from '../../lib/coi-status'
import { findDirectoryEntry, coiBadgeModel, confirmCoiOrProceed } from '../../lib/coi-warning'
import { billingPaymentSummary, billingPaidAmount, buildPaymentRequest, paymentMismatchWarning } from '../../lib/billing-payment'
import { signedWaiverTerms, waiverTermChanges } from '../../lib/lien-waiver-terms'
import { normalizeDcAmount, isNegativeDcInput, dcReturnHint, dcAmountInputState, dcCreditInputState, signedDcAmount } from '../../lib/dc-amount'
import { STATUS_LABELS as PO_PAY_LABELS, MIGRATION_082_SHORT, invoiceRemaining } from '../../lib/po-invoices'
import { statusTone, pillStyle, pillClassName } from '../components/statusTones'
import { isBlankAddress } from '../../lib/sub-address'
import { ownerPaysBilling } from '../../lib/payment-route'

// Tab keys a ?tab= / bell link may open (same keys as navItems below; 'bots' only for
// partners) and the Purchase Orders chip keys a ?view= may pick (prompt 104).
const ADMIN_TAB_KEYS = ['calendar', 'costs', 'billing', 'payments', 'orders', 'coi', 'liens', 'permissions']
const PO_VIEW_KEYS = ['ready_to_pay', 'needs_approval', 'paid', 'owner', 'all_pos']

const CATEGORIES = ['Materials', 'Equipment', 'Labor', 'Subcontractor', 'Permits & Fees', 'Other']
const PAYMENT_METHODS = ['Check', 'ACH', 'Wire', 'Owner Direct', 'Credit Card', 'Other']
const DOW_LABELS = { 0: 'Sunday', 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday' }
const TRADES = ['Concrete', 'Masonry', 'Structural Steel', 'Carpentry / Framing', 'Roofing', 'Drywall', 'Painting', 'Flooring', 'Doors & Windows', 'Mechanical / HVAC', 'Electrical', 'Plumbing', 'Fire Protection', 'Site Work / Grading', 'Landscaping', 'Insulation', 'Waterproofing', 'Signage', 'Cleaning', 'Other']

const s = {
  // ── Layout ──
  page: { minHeight: '100vh', background: 'var(--nv-page)', display: 'flex' },

  // ── Sidebar — dark charcoal ──
  sidebar: { width: '220px', flexShrink: 0, background: '#1a2332', borderRight: '1px solid rgba(0,0,0,0.2)', position: 'sticky', top: 0, height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  sidebarTop: { padding: '1.25rem 1rem 1rem', borderBottom: '1px solid rgba(255,255,255,0.06)' },
  sidebarLogo: { width: '28px', height: '28px', objectFit: 'contain', display: 'block', marginBottom: '8px', filter: 'brightness(0) invert(1)' },
  sidebarBrand: { fontSize: '14px', fontWeight: '700', color: '#fff', letterSpacing: '0.5px', margin: '0 0 1px' },
  sidebarRole: { fontSize: '13px', color: 'rgba(255,255,255,0.65)', letterSpacing: 0, margin: 0 },
  sidebarUser: { fontSize: '13px', color: '#94a3b8', margin: '8px 0 0' },
  sidebarNav: { flex: 1, padding: '0.5rem 0', overflowY: 'auto' },
  navItem: (active) => ({
    display: 'flex', alignItems: 'center', gap: '9px',
    padding: active ? '9px 1rem 9px calc(1rem - 3px)' : '9px 1rem',
    cursor: 'pointer',
    background: active ? 'rgba(232,89,12,0.14)' : 'transparent',
    color: active ? '#e8590c' : 'rgba(255,255,255,0.58)',
    fontSize: '14px', fontWeight: active ? '600' : '400',
    border: 'none',
    borderLeft: active ? '3px solid #e8590c' : '3px solid transparent',
    width: '100%', textAlign: 'left', outline: 'none',
  }),
  navBadge: { background: '#e8590c', color: '#fff', fontSize: '12px', fontWeight: '700', borderRadius: '99px', padding: '1px 6px', marginLeft: 'auto', flexShrink: 0 },
  sidebarBottom: { padding: '0.875rem 1rem', borderTop: '1px solid rgba(255,255,255,0.06)' },
  sidebarSignOut: { width: '100%', padding: '8px 12px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '6px', color: 'rgba(255,255,255,0.65)', cursor: 'pointer', fontSize: '13px', textAlign: 'left' },

  // ── Content ──
  content: { flex: 1, minHeight: '100vh', padding: '2rem', overflowX: 'hidden' },

  // ── Forms ──
  label: { display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--nv-text-primary)', marginBottom: '5px' },
  input: { width: '100%', padding: '9px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none' },
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' },
  grid3: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' },

  // ── Buttons ──
  btn: { padding: '9px 20px', background: '#e8590c', color: 'white', border: 'none', borderRadius: '6px', fontSize: '14px', fontWeight: '600', cursor: 'pointer' },
  btnGray: { padding: '9px 20px', background: 'var(--nv-surface)', color: 'var(--nv-text-primary)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', fontWeight: '500', cursor: 'pointer' },
  btnSm: (c) => ({
    padding: '5px 12px',
    background: c === 'red' ? 'var(--nv-red-bg)' : c === 'green' ? 'var(--nv-green-bg)' : c === 'orange' ? '#fff7ed' : c === 'blue' ? 'var(--nv-blue-bg)' : 'var(--nv-surface-alt)',
    color: c === 'red' ? 'var(--nv-red)' : c === 'green' ? 'var(--nv-green)' : c === 'orange' ? 'var(--nv-orange-text)' : c === 'blue' ? 'var(--nv-blue)' : 'var(--nv-text-primary)',
    border: `1px solid ${c === 'red' ? 'var(--nv-red-border)' : c === 'green' ? 'var(--nv-green-border)' : c === 'orange' ? '#fdba74' : c === 'blue' ? 'var(--nv-blue-border)' : 'var(--nv-border)'}`,
    borderRadius: '5px', fontSize: '13px', fontWeight: '600', cursor: 'pointer'
  }),

  // ── Filters ──
  filterRow: { display: 'flex', gap: '10px', marginBottom: '1.25rem', flexWrap: 'wrap', alignItems: 'center' },
  filterSelect: { padding: '8px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', outline: 'none' },

  // ── Tables ──
  th: { textAlign: 'left', padding: '10px 12px', fontSize: '13px', fontWeight: '600', color: 'var(--nv-text-secondary)', letterSpacing: 0, borderBottom: '1px solid var(--nv-border)', background: 'var(--nv-surface-alt)' },
  td: { padding: '14px 12px', fontVariantNumeric: 'tabular-nums', fontSize: '14px', color: 'var(--nv-text-primary)', borderBottom: '1px solid var(--nv-border-dim)', verticalAlign: 'middle' },

  // ── Status badges ──
  // Prompt 127: same tones as the job pages (statusTones.js). COI 'expired' reads as rejected, 'warning' as pending.
  badge: (st) => ({ ...pillStyle(st === 'expired' ? 'rejected' : st === 'warning' ? 'pending' : statusTone(st)), padding: '2px 9px', fontWeight: '600', letterSpacing: '0.25px', textTransform: 'uppercase' }),

  // ── Form containers ──
  formBox: { background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '1.25rem', marginBottom: '1.25rem' },
  emptyMsg: { textAlign: 'center', color: 'var(--nv-text-tertiary)', fontSize: '14px', padding: '3rem 0' },
}

const IconCal      = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
const IconCost     = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
const IconBilling  = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
const IconPayment  = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>
const IconUsers    = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
const IconLien     = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><polyline points="9 15 12 18 15 15"/><line x1="12" y1="12" x2="12" y2="18"/></svg>
const IconPO       = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
const IconKey      =() => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="7.5" cy="15.5" r="5.5"/><path d="M21 2l-9.6 9.6"/><path d="M15.5 7.5l3 3L22 7l-3-3"/></svg>

const PERM_ROLES = [
  { key: 'pm', label: 'PM' },
  { key: 'apm', label: 'APM' },
  { key: 'super', label: 'Super' },
  { key: 'admin', label: 'Admin' },
  { key: 'subcontractor', label: 'Sub' },
  { key: 'sub_pm', label: 'Sub PM' },
  { key: 'sub_admin', label: 'Sub Admin' },
  { key: 'sub_estimator', label: 'Sub Est' },
]

const PERM_GROUPS = [
  { label: 'Dashboard Tabs', features: [
    { key: 'tab.overview', label: 'Overview', desc: 'Overview / home tab' },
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
    { key: 'admin.permissions', label: 'Edit Permissions', desc: 'View and edit this permissions matrix' },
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

export default function AdminPortal() {
  const router = useRouter()
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [mobileNavOpen, setMobileNavOpen] = useState(false) // phone drawer (layout only)
  const [activeTab, setActiveTab] = useState('calendar')
  const [rolePerms, setRolePerms] = useState(null)
  const [permsLoading, setPermsLoading] = useState(false)
  const [permsError, setPermsError] = useState(null)
  const [calMonth, setCalMonth] = useState({ year: new Date().getFullYear(), month: new Date().getMonth() })

  // Data
  const [jobs, setJobs] = useState([])
  const [costs, setCosts] = useState([])
  const [budgetItemsMap, setBudgetItemsMap] = useState({})
  const [billing, setBilling] = useState([])
  const [directory, setDirectory] = useState([])
  const [teamMap, setTeamMap] = useState({}) // userId → full_name

  // Direct costs state
  const [showAddCost, setShowAddCost] = useState(false)
  const [costForm, setCostForm] = useState({ job_id: '', budget_item_id: '', cost_date: todayCentral(), description: '', category: 'Materials', amount: '', notes: '', is_credit: false })
  const [savingCost, setSavingCost] = useState(false)
  const [costAmountErr, setCostAmountErr] = useState('')
  const [filterCostJob, setFilterCostJob] = useState('')
  const [filterCostLogged, setFilterCostLogged] = useState('')
  const [filterCostCat, setFilterCostCat] = useState('')
  const [filterCostStatus, setFilterCostStatus] = useState('')

  // Billing payment state
  const [expandedBill, setExpandedBill] = useState(null)
  const [payingId, setPayingId] = useState(null)
  const [payForm, setPayForm] = useState({ paid_at: todayCentral(), payment_amount: '', payment_method: 'Check', check_number: '', payment_notes: '' })
  const [savingPay, setSavingPay] = useState(false)
  const [payMsg, setPayMsg] = useState('')
  const [editingBillId, setEditingBillId] = useState(null)
  const [editBillForm, setEditBillForm] = useState({ invoice_number: '', amount_billed: '', retainage_held: '', work_description: '' })
  const [savingBillEdit, setSavingBillEdit] = useState(false)
  const [filterBillJob, setFilterBillJob] = useState('')
  const [filterBillStatus, setFilterBillStatus] = useState('')
  const [filterBillPaid, setFilterBillPaid] = useState('')
  const [filterBillNvCheck, setFilterBillNvCheck] = useState(false)
  const [filterBillReadyToPay, setFilterBillReadyToPay] = useState(false)
  const [togglingNvCheck, setTogglingNvCheck] = useState(null)
  const [editingCheckFor, setEditingCheckFor] = useState(null)
  const [collapsedBillJobs, setCollapsedBillJobs] = useState(new Set())
  const [showPendingBills, setShowPendingBills] = useState(false)
  const [editCheckNum, setEditCheckNum] = useState('')
  const [togglingQb, setTogglingQb] = useState(null)

  // Sub directory state
  const [filterCOI, setFilterCOI] = useState('all')
  const [editingCOI, setEditingCOI] = useState(null)
  const [coiDate, setCoiDate] = useState('')
  const [savingCOI, setSavingCOI] = useState(false)
  const [requestingDoc, setRequestingDoc] = useState(null)
  const [docRequestSent, setDocRequestSent] = useState({})
  const [showAddDir, setShowAddDir] = useState(false)
  const [addDirForm, setAddDirForm] = useState({ company_name: '', contact_name: '', email: '', phone: '', address: '', trade: '', license_number: '', coi_expiration: '', scope_description: '' })
  const [savingDir, setSavingDir] = useState(false)
  const [expandedDirId, setExpandedDirId] = useState(null)
  const [editingDirId, setEditingDirId] = useState(null)
  const [editDirForm, setEditDirForm] = useState({})
  const [savingDirEdit, setSavingDirEdit] = useState(false)
  const [dirMsg, setDirMsg] = useState('')
  const [dirSearch, setDirSearch] = useState('')
  const [filterDirTrade, setFilterDirTrade] = useState('')
  const [filterDirDocs, setFilterDirDocs] = useState('all')
  const [uploadingW9For, setUploadingW9For] = useState(null)
  const [pendingCoi, setPendingCoi] = useState(null) // { dirId, file, exp } while asking for the new COI expiration
  const [uploadingCoiFor, setUploadingCoiFor] = useState(null)
  const [invitingSubFor, setInvitingSubFor] = useState(null)
  const [inviteSentFor, setInviteSentFor] = useState({})
  const [companiesData, setCompaniesData] = useState([])
  const [subProfiles, setSubProfiles] = useState([])
  const [teamInviteForm, setTeamInviteForm] = useState({})
  const [teamInviteLoading, setTeamInviteLoading] = useState(null)
  const [teamInviteResult, setTeamInviteResult] = useState({})

  // Purchase order state (All POs view is read-only)
  const [purchaseOrders, setPurchaseOrders] = useState([])
  const [poLoading, setPoLoading] = useState(false)
  const [poError, setPoError] = useState('')
  const [filterPoJob, setFilterPoJob] = useState('')
  const [filterPoStatus, setFilterPoStatus] = useState('')
  // PO invoices — Ready to pay (prompt 99, migration 082). Default view: Ready to pay.
  const [poView, setPoView] = useState('ready_to_pay')
  const [poInvoices, setPoInvoices] = useState([])
  const [poInvCan, setPoInvCan] = useState({ approve: false, mark_paid: false })
  const [poInvMissing, setPoInvMissing] = useState(false)
  const [poInvError, setPoInvError] = useState('')
  const [poInvMsg, setPoInvMsg] = useState('')
  const [payingInvId, setPayingInvId] = useState(null)
  const [payInvForm, setPayInvForm] = useState({ check_number: '', paid_on: todayCentral(), amount: '', payment_notes: '' })
  const [savingInvPay, setSavingInvPay] = useState(false)

  // Lien waiver state
  const [filterLienJob, setFilterLienJob] = useState('')
  const [sendingWaiver, setSendingWaiver] = useState(null)
  const [markingReceived, setMarkingReceived] = useState(null)
  const [lienMsg, setLienMsg] = useState('')

  useEffect(() => {
    async function load() {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { router.push('/login'); return }
      const { data: prof } = await supabase.from('profiles').select('*').eq('id', session.user.id).single()
      const devRole = localStorage.getItem('nvc_dev_role')
      const devIsAdminOverride = devRole === 'admin' && prof?.role === 'principal'
      // Partners may open /admin for the Bot Access tab whatever their role
      if (!devIsAdminOverride && (!prof || (prof.role !== 'admin' && !isPartner(prof.id)))) { router.push('/login'); return }
      setProfile(devIsAdminOverride ? { ...prof, role: 'admin' } : prof)
      const [{ data: jobList }, { data: dir }, { data: team }, { data: cos }, membersRes] = await Promise.all([
        supabase.from('jobs').select('id, job_number, project_name, payment_type, job_type').order('created_at', { ascending: false }),
        supabase.from('sub_directory').select('*').order('company_name'),
        // '*' works before and after migration 036 adds is_bot; bots are filtered out below.
        supabase.from('profiles').select('*').in('role', ['principal', 'pm', 'apm', 'admin', 'super']),
        supabase.from('companies').select('*'),
        authFetch('/api/company-members').then(r => r.json()),
      ])
      setJobs(jobList || [])
      setDirectory(dir || [])
      setCompaniesData(cos || [])
      setSubProfiles(membersRes.members || [])
      const map = {}
      // Staff only: Portal Bot logins live in the Bot Access tab, not here.
      for (const t of team || []) if (!isBotAccount(t)) map[t.id] = t.full_name || 'Unknown'
      setTeamMap(map)
      setLoading(false)
    }
    load()
  }, [router])

  // Open the tab / PO view named in a link: the page's own ?tab=&view= on load, or a bell
  // notice's '/admin?tab=orders&view=ready_to_pay'. Unknown values are ignored.
  function openAdminTarget(linkOrSearch) {
    const t = adminTarget(linkOrSearch, [...ADMIN_TAB_KEYS, ...(isPartner(profile?.id) ? ['bots'] : [])], PO_VIEW_KEYS)
    if (t.view) setPoView(t.view)
    if (t.tab === 'orders' && activeTab === 'orders') { loadPurchaseOrders(); loadPOInvoices() }
    if (t.tab) setActiveTab(t.tab)
  }
  useEffect(() => {
    if (profile?.id && typeof window !== 'undefined') openAdminTarget(window.location.search)
  }, [profile?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (activeTab === 'costs') loadCosts()
    if (activeTab === 'calendar' || activeTab === 'billing' || activeTab === 'payments') loadBilling()
    if (activeTab === 'orders') { loadPurchaseOrders(); loadPOInvoices() }
    if (activeTab === 'permissions') loadPermissions()
  }, [activeTab])

  async function loadPurchaseOrders() {
    setPoLoading(true)
    setPoError('')
    try {
      const r = await fetchJson(authFetch, '/api/purchase-orders')
      if (!r.ok) setPoError(r.error)
      else setPurchaseOrders(r.data?.purchase_orders || [])
    } catch (e) {
      setPoError(e.message)
    }
    setPoLoading(false)
  }

  async function loadPOInvoices() {
    setPoInvError('')
    const r = await fetchJson(authFetch, '/api/po-invoices')
    if (!r.ok) { setPoInvError(r.error); return }
    setPoInvoices(r.data?.invoices || [])
    setPoInvCan(r.data?.can || { approve: false, mark_paid: false })
    setPoInvMissing(!!r.data?.migration_required)
  }

  // Records ONE check on a Ready to pay PO invoice. A partial amount leaves the rest ready to pay.
  async function payPOInvoice(inv) {
    if (savingInvPay) return
    setPoInvMsg('')
    if (!payInvForm.check_number.trim()) { setPoInvMsg('Enter the check #.'); return }
    setSavingInvPay(true)
    try {
      const r = await fetchJson(authFetch, '/api/po-invoices', jsonInit('PATCH', { id: inv.id, action: 'mark_paid', check_number: payInvForm.check_number, paid_on: payInvForm.paid_on, amount: payInvForm.amount, payment_notes: payInvForm.payment_notes }))
      if (!r.ok) { setPoInvMsg('Payment not saved: ' + r.error); return }
      setPayingInvId(null)
      await loadPOInvoices()
    } finally { setSavingInvPay(false) }
  }

  async function sendBackPOInvoice(inv) {
    const reason = window.prompt(`Send invoice ${inv.invoice_number} (${inv.po?.vendor_name || 'vendor'}) back to the PM? Enter the reason (required):`)
    if (reason === null) return
    if (!reason.trim()) { setPoInvMsg('A reason is required to send an invoice back.'); return }
    const r = await fetchJson(authFetch, '/api/po-invoices', jsonInit('PATCH', { id: inv.id, action: 'send_back', reason: reason.trim() }))
    if (!r.ok) { setPoInvMsg('Not sent back: ' + r.error); return }
    await loadPOInvoices()
  }

  async function approvePOInvoice(inv) {
    let r = await fetchJson(authFetch, '/api/po-invoices', jsonInit('PATCH', { id: inv.id, action: 'approve' }))
    if (!r.ok && r.data?.needs_owner_override) {
      const note = window.prompt(r.error + '\n\nOwner override — enter a note explaining why:')
      if (!note || !note.trim()) { setPoInvMsg('Not approved — an override note is required.'); return }
      r = await fetchJson(authFetch, '/api/po-invoices', jsonInit('PATCH', { id: inv.id, action: 'approve', override_note: note.trim() }))
    }
    if (!r.ok) { setPoInvMsg('Not approved: ' + r.error); return }
    await loadPOInvoices()
  }

  async function loadPermissions() {
    setPermsLoading(true)
    setPermsError(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/role-permissions', {
        headers: { Authorization: `Bearer ${session?.access_token}` },
      })
      const data = await res.json()
      if (data.error) { setPermsError(data.error); return }
      setRolePerms(data.matrix)
    } catch (e) {
      setPermsError(e.message)
    } finally {
      setPermsLoading(false)
    }
  }

  async function togglePermission(role, featureKey, currentEnabled) {
    const newVal = !currentEnabled
    setRolePerms(prev => ({ ...prev, [role]: { ...(prev[role] || {}), [featureKey]: newVal } }))
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/role-permissions', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${session?.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role, feature_key: featureKey, enabled: newVal }),
    })
    if (!res.ok) {
      setRolePerms(prev => ({ ...prev, [role]: { ...(prev[role] || {}), [featureKey]: currentEnabled } }))
      const json = await res.json().catch(() => ({}))
      setPermsError(json.error || 'Failed to save')
    }
  }

  async function loadCosts() {
    const { data } = await supabase
      .from('direct_costs')
      .select('*, jobs(job_number, project_name), budget_items(description, cost_code)')
      .order('cost_date', { ascending: false })
    setCosts(data || [])
  }

  async function loadBilling() {
    const { data } = await supabase
      .from('billing_submissions')
      .select('*, jobs(job_number, project_name, payment_type)')
      .eq('status', 'approved')
      .order('submitted_at', { ascending: false })
    setBilling(data || [])
  }

  async function loadBudgetItemsForJob(jobId) {
    if (!jobId || budgetItemsMap[jobId]) return
    const { data } = await supabase.from('budget_items').select('id, description, cost_code').eq('job_id', jobId).order('cost_code')
    setBudgetItemsMap(prev => ({ ...prev, [jobId]: data || [] }))
  }

  async function addCost(e) {
    e.preventDefault()
    // A return can be typed as a negative amount; storage stays amount >= 0 + is_credit
    // (lib/dc-amount.js). Never insert a raw negative / blank / NaN amount.
    const amt = normalizeDcAmount({ amount: costForm.amount, is_credit: costForm.is_credit })
    if (amt.error) { setCostAmountErr(amt.error); return }
    setCostAmountErr('')
    setSavingCost(true)
    const { data: { session } } = await supabase.auth.getSession()
    const { error: insErr } = await supabase.from('direct_costs').insert({
      job_id: costForm.job_id,
      budget_item_id: costForm.budget_item_id || null,
      cost_date: costForm.cost_date,
      description: costForm.description,
      category: costForm.category,
      amount: amt.amount,
      is_credit: amt.is_credit,
      notes: costForm.notes || null,
      submitted_by: session.user.id,
      status: 'approved',
    })
    if (insErr) { setCostAmountErr(insErr.message || 'Could not save the cost.'); setSavingCost(false); return }
    setCostForm({ job_id: '', budget_item_id: '', cost_date: todayCentral(), description: '', category: 'Materials', amount: '', notes: '', is_credit: false })
    setShowAddCost(false)
    setSavingCost(false)
    await loadCosts()
  }

  // Commercial COI warning (client-side only): confirm when the sub's COI is missing / expired.
  const confirmBillingCoi = (row, action) => {
    const company = String(row?.company_name || '').trim()
    return !company || confirmCoiOrProceed(findDirectoryEntry(directory, company), { action, company })
  }

  // Records ONE check against the billing. The amount is added to paid-to-date on the
  // server; paid_at (settled) is only sent — and only stamped — when it covers the rest.
  async function markPaid(subId) {
    setPayMsg('')
    const row = billing.find(b => b.id === subId)
    if (!row) { setPayMsg('Error saving payment: billing not found — refresh and try again.'); return }
    const req = buildPaymentRequest(row, payForm)
    if (req.error) { setPayMsg('Error saving payment: ' + req.error); return }
    if (!confirmBillingCoi(row, 'pay')) return
    if (req.warning && !window.confirm(req.warning + '\n\nRecord this payment?')) return
    setSavingPay(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/billing-entry', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
        body: JSON.stringify(req.body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) { setPayMsg('Error saving payment: ' + (data?.error || `HTTP ${res.status}`)); return }
      setPayingId(null)
      await loadBilling()
    } catch (e) {
      setPayMsg('Error saving payment: ' + (e?.message || 'network error'))
    } finally {
      setSavingPay(false)
    }
  }

  async function saveBillEdit(subId) {
    setSavingBillEdit(true)
    const body = { id: subId }
    if (editBillForm.invoice_number !== '') body.invoice_number = editBillForm.invoice_number.trim()
    if (editBillForm.amount_billed !== '') body.amount_billed = parseFloat(editBillForm.amount_billed)
    if (editBillForm.retainage_held !== '') body.retainage_held = parseFloat(editBillForm.retainage_held)
    if (editBillForm.work_description !== '') body.work_description = editBillForm.work_description
    // A signed waiver covers the amount / retainage / period it was signed for (same warning
    // as the job page). The server ignores an amount edit on an approved billing sent without
    // a status, so only count the fields that will really be saved.
    const savedRow = billing.find(x => x.id === subId)
    if (savedRow?.lien_waiver_signed_at) {
      const termFields = { ...body }
      if (savedRow.status === 'approved') delete termFields.amount_billed
      if (waiverTermChanges(savedRow, termFields).length) {
        const signedAmt = Number(signedWaiverTerms(savedRow).amount || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
        if (!window.confirm(`This billing has a signed lien waiver for ${signedAmt}. Changing it voids that signature; a new waiver is sent to the sub now if the billing stays approved, or when it is approved again. Continue?`)) { setSavingBillEdit(false); return }
      }
    }
    const { data: { session } } = await supabase.auth.getSession()
    // Shared reader: friendly message on a non-JSON / 413 reply; an empty or invalid 2xx body is
    // not treated as saved (the PATCH route always answers with JSON). 409 needs_confirm survives in data.
    const send = payload => fetchJson(fetch, '/api/billing-entry', jsonInit('PATCH', payload, { headers: { 'Authorization': `Bearer ${session?.access_token}` } }))
    let res = await send(body)
    let data = res.data || {}
    // Possible duplicate invoice #: confirm, then save anyway.
    if (res.status === 409 && data?.needs_confirm) {
      const d = data.duplicate || {}
      const when = d.submitted_at ? new Date(d.submitted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }) : 'an earlier date'
      const amt = Number(d.amount_billed || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      if (!window.confirm(`This looks like a duplicate of Invoice #${d.invoice_number} from ${when} (${d.status || 'pending'}, $${amt}). Save anyway?`)) {
        setSavingBillEdit(false)
        setPayMsg('Not saved — possible duplicate invoice.')
        return
      }
      res = await send({ ...body, confirm_duplicate: true })
      data = res.data || {}
    }
    setSavingBillEdit(false)
    if (!res.ok) {
      // e.g. a net (billed − retainage) below what's already been paid is refused.
      setPayMsg('Error saving billing: ' + res.error)
      return
    }
    if (data?.waiverVoided) {
      alert('Lien waiver voided — the signed waiver no longer matches this billing. ' + (data.waiverError
        ? 'Saved, but the new lien waiver was not sent: ' + data.waiverError
        : data.waiverSent ? 'A new waiver was sent to the sub now.' : 'A new waiver is sent to the sub when the billing is approved again.'))
    }
    setEditingBillId(null)
    await loadBilling()
  }

  async function toggleReadyToPay(subId, current) {
    if (!current && !confirmBillingCoi(billing.find(b => b.id === subId), 'ready')) return
    const { data: { session } } = await supabase.auth.getSession()
    await fetch('/api/billing-entry', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
      body: JSON.stringify({ id: subId, ready_to_pay: !current }),
    })
    await loadBilling()
  }

  async function toggleQb(costId, current) {
    setTogglingQb(costId)
    await supabase.from('direct_costs').update({ logged_to_quickbooks: !current }).eq('id', costId)
    setTogglingQb(null)
    await loadCosts()
  }

  async function toggleNvCutsCheck(subId, current) {
    setTogglingNvCheck(subId)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/billing-entry', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
        body: JSON.stringify({ id: subId, nv_cuts_check: !current }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        alert('Could not change who pays: ' + (body?.error || `HTTP ${res.status}`))
      }
    } catch (e) {
      alert('Could not change who pays: ' + (e?.message || e))
    } finally {
      setTogglingNvCheck(null)
      await loadBilling()
    }
  }

  async function saveCheckNumber(subId) {
    const { data: { session } } = await supabase.auth.getSession()
    await fetch('/api/billing-entry', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
      body: JSON.stringify({ id: subId, check_number: editCheckNum || null }),
    })
    setEditingCheckFor(null)
    await loadBilling()
  }

  async function sendLienWaiver(sub) {
    setSendingWaiver(sub.id)
    setLienMsg('')
    // An explicit click always emails (resend), even when approving already sent one.
    const res = await fetch('/api/lien-waiver', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ submission_id: sub.id, resend: true }) })
    const data = await res.json()
    setSendingWaiver(null)
    if (data?.ok) {
      setLienMsg(`✓ Waiver emailed to ${sub.company_name}`)
      setTimeout(() => setLienMsg(''), 4000)
    } else {
      setLienMsg(`Error: ${data?.error || 'Unknown error — check Resend logs'}`)
    }
    await loadBilling()
  }

  async function markLienReceived(subId) {
    setMarkingReceived(subId)
    await supabase.from('billing_submissions').update({ lien_waiver_received: true, lien_waiver_received_at: new Date().toISOString() }).eq('id', subId)
    setMarkingReceived(null)
    await loadBilling()
  }

  async function saveCOIDate(dirId) {
    setSavingCOI(true)
    await supabase.from('sub_directory').update({ coi_expiration: coiDate || null }).eq('id', dirId)
    setEditingCOI(null)
    setSavingCOI(false)
    const { data } = await supabase.from('sub_directory').select('*').order('company_name')
    setDirectory(data || [])
  }

  async function sendDocRequest(dirId, type) {
    const key = `${dirId}-${type}`
    setRequestingDoc(key)
    try {
      const res = await authFetch('/api/doc-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ directory_id: dirId, type }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.ok) {
        setDocRequestSent(prev => ({ ...prev, [key]: true }))
      } else {
        alert('Failed to send: ' + (data?.error || `HTTP ${res.status}`))
      }
    } catch (e) {
      alert('Failed to send: ' + (e?.message || 'Unknown error'))
    }
    setRequestingDoc(null)
  }

  async function reloadDirectory() {
    const { data } = await supabase.from('sub_directory').select('*').order('company_name')
    setDirectory(data || [])
  }

  async function addDirEntry(e) {
    e.preventDefault()
    setSavingDir(true)
    setDirMsg('')
    const res = await fetch('/api/sub-docs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'insert', ...addDirForm }),
    })
    const data = await res.json()
    setSavingDir(false)
    if (data?.ok) {
      const savedEmail = addDirForm.email
      const savedCompanyId = data.company_id || null
      setShowAddDir(false)
      setAddDirForm({ company_name: '', contact_name: '', email: '', phone: '', address: '', trade: '', license_number: '', coi_expiration: '', scope_description: '' })
      await reloadDirectory()
      // Send invite — company_id is passed so the profile gets linked correctly
      authFetch('/api/invite-sub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ directory_id: data.id, company_id: savedCompanyId }),
      })
      setDirMsg('✓ Company added and invite emailed to ' + savedEmail)
      setTimeout(() => setDirMsg(''), 6000)
    } else {
      setDirMsg('Error: ' + (data?.error || 'Unknown'))
    }
  }

  async function saveDirEdit(id) {
    setSavingDirEdit(true)
    try {
      // Same reviewed-rename confirm as the dashboard Directory.
      const original = directory.find(d => d.id === id)
      const prep = await prepareDirectorySave({ fetchFn: authFetch, confirmFn: msg => window.confirm(msg), directoryId: id, originalName: original?.company_name, newName: editDirForm.company_name })
      if (prep.error) { setDirMsg('Error saving: ' + prep.error); return }
      if (!prep.proceed) return
      const res = await authFetch('/api/sub-docs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ directory_id: id, ...editDirForm, ...prep.extra }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.ok) {
        setEditingDirId(null)
        if (data.renamed) setDirMsg(`✓ Renamed to "${data.renamed.to}"${data.renamed.company_renamed ? ' (company record too)' : ''}. Existing contracts keep their recorded name.`)
        await reloadDirectory()
      } else {
        setDirMsg('Error saving: ' + (data?.error || 'Unknown'))
      }
    } finally {
      setSavingDirEdit(false)
    }
  }

  async function deleteDirEntry(id) {
    if (!window.confirm('Delete this subcontractor from the directory? This cannot be undone.')) return
    await fetch('/api/sub-docs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', directory_id: id }) })
    setExpandedDirId(null)
    setEditingDirId(null)
    await reloadDirectory()
  }

  // Office upload / replace of a W-9 or COI. A COI needs its new expiration date,
  // saved with the file so coiStatus, the filters and reminders use the new date.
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
      const putRes = await putToSignedUrl(fetch, urlRes.data.signedUrl, file)
      if (!putRes.ok) { alert(putRes.error + ' The file was not stored.'); done(); return false }
      const fields = type === 'w9' ? { w9_url: path } : { coi_url: path, coi_expiration: coiExpiration }
      const saveRes = await fetchJson(authFetch, '/api/sub-docs', jsonInit('POST', { directory_id: dirId, ...fields }))
      if (!saveRes.ok) { alert('Upload error — file stored but record not saved: ' + saveRes.error); done(); return false }
    } catch (e) {
      alert('Upload error: ' + (e?.message || 'unknown')); done(); return false
    }
    done()
    await reloadDirectory()
    return true
  }

  async function getDocUrl(filePath) {
    const res = await fetch('/api/sub-docs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'signed-url', file_path: filePath }) })
    const data = await res.json()
    if (data?.url) window.open(data.url, '_blank')
  }

  async function downloadDoc(filePath, fileName) {
    const res = await fetch('/api/sub-docs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'signed-url', file_path: filePath, download: true }) })
    const data = await res.json()
    if (data?.url) {
      const a = document.createElement('a')
      a.href = data.url
      a.download = fileName || 'document'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    }
  }

  async function inviteSub(dirId) {
    setInvitingSubFor(dirId)
    const res = await authFetch('/api/invite-sub', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ directory_id: dirId }) })
    const data = await res.json()
    setInvitingSubFor(null)
    if (data?.ok) {
      setInviteSentFor(prev => ({ ...prev, [dirId]: data.action }))
    } else {
      setDirMsg('Invite failed: ' + (data?.error || 'Unknown error'))
    }
  }

  async function inviteTeamMember(dirId, companyName) {
    const email = (teamInviteForm[dirId] || '').trim().toLowerCase()
    if (!email) return
    setTeamInviteLoading(dirId)
    let company = companiesData.find(c => c.name === companyName)
    if (!company) {
      const { data: newCo } = await supabase.from('companies').insert({ name: companyName }).select().single()
      if (newCo) { company = newCo; setCompaniesData(prev => [...prev, newCo]) }
    }
    const res = await authFetch('/api/invite-sub', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, company_id: company?.id }),
    })
    const json = await res.json()
    setTeamInviteResult(prev => ({ ...prev, [dirId]: res.ok ? 'sent' : (json.error || 'error') }))
    setTeamInviteForm(prev => ({ ...prev, [dirId]: '' }))
    setTeamInviteLoading(null)
    const { members } = await authFetch('/api/company-members').then(r => r.json())
    setSubProfiles(members || [])
  }

  function printLienWaiver(sub) {
    const job = jobs.find(j => j.id === sub.job_id) || sub.jobs || {}
    // Amount paid to date (legacy settled rows with no amount = net); before any payment, the net due.
    const pay = billingPaymentSummary(sub)
    const amt = (pay.paid > 0 ? pay.paid : pay.net).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    const period = sub.billing_period ? new Date(sub.billing_period).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    const w = window.open('', '_blank')
    w.document.write(`<!DOCTYPE html><html><head><title>Lien Waiver — ${sub.company_name}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Times New Roman', serif; color: #111; padding: 60px; font-size: 13px; line-height: 1.6; max-width: 760px; margin: 0 auto; }
  .print-btn { padding: 8px 20px; background: #111; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 13px; margin-bottom: 28px; }
  h1 { font-size: 16px; font-weight: bold; text-align: center; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 1px; }
  .subtitle { text-align: center; font-size: 12px; color: #555; margin-bottom: 28px; }
  .notice { font-size: 11px; color: #444; text-align: center; margin-bottom: 24px; border: 1px solid #ccc; padding: 10px 16px; border-radius: 4px; }
  .section { margin-bottom: 20px; }
  .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
  .field { margin-bottom: 12px; }
  .field-label { font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #555; margin-bottom: 4px; }
  .field-value { border-bottom: 1px solid #333; padding-bottom: 4px; min-height: 22px; font-size: 14px; }
  .body-text { font-size: 13px; line-height: 1.8; margin-bottom: 20px; }
  .sig-section { margin-top: 40px; display: grid; grid-template-columns: 1fr 1fr; gap: 40px; }
  .sig-line { border-bottom: 1px solid #333; margin-bottom: 6px; height: 40px; }
  .sig-label { font-size: 11px; color: #666; text-transform: uppercase; letter-spacing: 1px; }
  @media print { .print-btn { display: none; } }
</style></head><body>
<button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
<h1>Conditional Waiver and Release on Progress Payment</h1>
<div class="subtitle">This document waives and releases lien, stop payment notice, and payment bond rights conditioned on receipt of payment.</div>
<div class="notice">NOTICE: THIS DOCUMENT WAIVES THE CLAIMANT'S LIEN AND OTHER PAYMENT RIGHTS EFFECTIVE ON RECEIPT OF PAYMENT. A PERSON SHOULD CONSIDER CONSULTING AN ATTORNEY BEFORE SIGNING THIS DOCUMENT.</div>

<div class="section">
  <div class="field-row">
    <div class="field"><div class="field-label">Claimant (Subcontractor)</div><div class="field-value">${sub.company_name || ''}</div></div>
    <div class="field"><div class="field-label">Customer / Hiring Party</div><div class="field-value">NV Construction</div></div>
  </div>
  <div class="field-row">
    <div class="field"><div class="field-label">Job / Project</div><div class="field-value">#${sub.jobs?.job_number || ''} — ${sub.jobs?.project_name || ''}</div></div>
    <div class="field"><div class="field-label">Billing Period Through</div><div class="field-value">${period}</div></div>
  </div>
  <div class="field-row">
    <div class="field"><div class="field-label">Conditional Payment Amount</div><div class="field-value">${amt}</div></div>
    <div class="field"><div class="field-label">Check / Payment No.</div><div class="field-value">${sub.check_number || '____________________'}</div></div>
  </div>
</div>

<p class="body-text">
  This document, when endorsed by the Claimant, conditionally waives and releases any mechanic's lien, stop payment notice, or payment bond right the Claimant has for labor, services, equipment, or materials furnished to the Job through the Billing Period Through date, conditioned on receipt of the Conditional Payment Amount in good funds.
</p>
<p class="body-text">
  Rights based upon labor, services, equipment, or materials furnished before the Through Date that are not within the scope of this release are not affected. This release does not cover the following items: <span style="text-decoration:underline;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span> (if none, write "None").
</p>

<div class="sig-section">
  <div>
    <div class="field-label" style="margin-bottom:8px">Claimant Signature</div>
    <div class="sig-line"></div>
    <div class="sig-label">Authorized Signature</div>
  </div>
  <div>
    <div class="field-label" style="margin-bottom:8px">Date Signed</div>
    <div class="sig-line"></div>
    <div class="sig-label">Date</div>
  </div>
  <div>
    <div class="field-label" style="margin-bottom:8px">Printed Name</div>
    <div class="sig-line"></div>
    <div class="sig-label">Name &amp; Title</div>
  </div>
  <div>
    <div class="field-label" style="margin-bottom:8px">Company Name</div>
    <div class="sig-line"></div>
    <div class="sig-label">Company</div>
  </div>
</div>
</body></html>`)
    w.document.close()
  }

  const today = new Date()
  const in30 = new Date(today); in30.setDate(today.getDate() + 30)

  function coiStatus(exp) {
    if (!exp) return 'none'
    // Still valid on the expiration date itself; expired from the next day (Central).
    if (isBeforeTodayCentral(exp)) return 'expired'
    if (new Date(exp) <= in30) return 'warning'
    return 'active'
  }

  const filteredCosts = costs.filter(c =>
    (!filterCostJob || c.job_id === filterCostJob) &&
    (!filterCostCat || c.category === filterCostCat) &&
    (!filterCostStatus || c.status === filterCostStatus) &&
    (!filterCostLogged || c.submitted_by === filterCostLogged)
  )

  // Prompt 123: the Billing tab is NV's check queue — unpaid approved billings NV pays.
  // Owner-pays billings (lib/payment-route.js ownerPaysBilling: owner_pays_direct job and
  // not "NV cuts check") are listed read-only in their own Owner Pays section instead.
  // The old raw nv_cuts_check filter button is gone: on NV-pays jobs nv_cuts_check is
  // always false, so it hid the whole queue.
  const unpaidNvBilling = billing.filter(b => !b.paid_at && !ownerPaysBilling(b.jobs, b))
  const filteredBilling = unpaidNvBilling.filter(b =>
    (!filterBillJob || b.job_id === filterBillJob) &&
    (!filterBillReadyToPay || b.ready_to_pay)
  )
  const ownerPaysUnpaidBilling = billing.filter(b =>
    !b.paid_at && ownerPaysBilling(b.jobs, b) &&
    (!filterBillJob || b.job_id === filterBillJob)
  )

  const coiList = directory.filter(d => {
    if (filterCOI === 'all') return true
    const st = coiStatus(d.coi_expiration)
    if (filterCOI === 'issues') return st === 'expired' || st === 'warning' || st === 'none' || !d.w9_url
    return st === filterCOI
  }).sort((a, b) => {
    const stA = coiStatus(a.coi_expiration), stB = coiStatus(b.coi_expiration)
    const order = { expired: 0, warning: 1, none: 2, active: 3 }
    const w9A = a.w9_url ? 1 : 0, w9B = b.w9_url ? 1 : 0
    if (w9A !== w9B) return w9A - w9B
    return (order[stA] ?? 4) - (order[stB] ?? 4)
  })

  const lienList = billing.filter(b => b.status === 'approved' && (!filterLienJob || b.job_id === filterLienJob))

  if (loading) return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--nv-surface)', color: 'var(--nv-text-primary)' }}>Loading...</div>

  const pendingBillingCount = unpaidNvBilling.length // NV-pays unpaid only (prompt 123)
  const navItems = [
    { tab: 'calendar',     label: 'Calendar',      icon: <IconCal /> },
    { tab: 'costs',        label: 'Direct Costs',  icon: <IconCost /> },
    { tab: 'billing',      label: 'Billing',       icon: <IconBilling />, badge: pendingBillingCount || null },
    { tab: 'payments',     label: 'Payments',      icon: <IconPayment /> },
    { tab: 'orders',       label: 'Purchase Orders', icon: <IconPO /> },
    { tab: 'coi',         label: 'Companies',     icon: <IconUsers /> },
    { tab: 'liens',        label: 'Lien Waivers',  icon: <IconLien /> },
    { tab: 'permissions',  label: 'Permissions',   icon: <IconKey /> },
    ...(isPartner(profile?.id) ? [{ tab: 'bots', label: 'Bot Access', icon: <IconKey /> }] : []),
  ]

  return (
    <div style={s.page} className="rx-app-shell">
      <MobileTopBar title="Office Admin" open={mobileNavOpen} onToggle={() => setMobileNavOpen(o => !o)} onClose={() => setMobileNavOpen(false)} />
      {/* ── Sidebar ── (off-canvas drawer under 640px; closes when a nav button is tapped) */}
      <nav style={s.sidebar} className={'rx-app-sidebar' + (mobileNavOpen ? ' rx-open' : '')}
        onClick={e => { if (e.target.closest('button') && !e.target.closest('[data-drawer-keep]')) setMobileNavOpen(false) }}>
        <div style={s.sidebarTop}>
          {/* Desktop: the sidebar clips overflow, so pin the bell's panel just right of it.
              Phones (drawer): globals.css already pins .rx-notif-panel to the viewport. */}
          <style>{`@media (min-width: 641px) { .rx-admin-bell .rx-notif-panel { position: fixed !important; top: 16px !important; left: 232px !important; right: auto !important; bottom: auto !important; } }`}</style>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
            <img src="/logo.png" alt="NV" style={s.sidebarLogo} />
            <div className="rx-admin-bell" data-drawer-keep>
              <NotificationBell dark onOpen={n => {
                setMobileNavOpen(false)
                const link = n?.link || ''
                if (link.startsWith('/admin')) openAdminTarget(link)
                else if (link.startsWith('/') && !link.startsWith('//')) router.push(link)
              }} />
            </div>
          </div>
          <p style={s.sidebarBrand}>NV Construction</p>
          <p style={s.sidebarRole}>Office Admin</p>
          <p style={s.sidebarUser}>{profile?.full_name}</p>
        </div>
        <div style={s.sidebarNav}>
          {navItems.map(({ tab, label, icon, badge }) => (
            <button key={tab} style={s.navItem(activeTab === tab)} onClick={() => setActiveTab(tab)}>
              {icon}
              <span style={{ flex: 1 }}>{label}</span>
              {badge ? <span style={s.navBadge}>{badge}</span> : null}
            </button>
          ))}
        </div>
        <div style={s.sidebarBottom}>
          <button style={s.sidebarSignOut} onClick={async () => { await supabase.auth.signOut(); router.push('/login') }}>Sign out</button>
        </div>
      </nav>

      {/* ── Content ── */}
      <div style={s.content} className="rx-page-pad">

        {/* ── CALENDAR ── */}
        {activeTab === 'calendar' && (() => {
          const { year, month } = calMonth
          const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December']
          const firstDay = new Date(year, month, 1).getDay()
          const daysInMonth = new Date(year, month + 1, 0).getDate()
          const cells = []
          for (let i = 0; i < firstDay; i++) cells.push(null)
          for (let d = 1; d <= daysInMonth; d++) cells.push(d)
          while (cells.length % 7 !== 0) cells.push(null)

          // Group billing submissions by submitted_at day
          const billByDay = {}
          for (const b of billing) {
            if (!b.submitted_at) continue
            const d = new Date(b.submitted_at)
            if (d.getFullYear() === year && d.getMonth() === month) {
              const day = d.getDate()
              if (!billByDay[day]) billByDay[day] = []
              billByDay[day].push(b)
            }
          }

          // Group payments by paid_at day
          const paidByDay = {}
          for (const b of billing) {
            if (!b.paid_at) continue
            const d = new Date(b.paid_at)
            if (d.getFullYear() === year && d.getMonth() === month) {
              const day = d.getDate()
              if (!paidByDay[day]) paidByDay[day] = []
              paidByDay[day].push(b)
            }
          }

          // COI expirations this month
          const coiByDay = {}
          for (const sub of directory) {
            if (!sub.coi_expiration) continue
            const d = new Date(sub.coi_expiration)
            if (d.getFullYear() === year && d.getMonth() === month) {
              const day = d.getDate()
              if (!coiByDay[day]) coiByDay[day] = []
              coiByDay[day].push(sub)
            }
          }

          const today = new Date()
          const isCurrentMonth = today.getFullYear() === year && today.getMonth() === month

          // Summary stats
          const monthBilling = billing.filter(b => {
            if (!b.submitted_at) return false
            const d = new Date(b.submitted_at)
            return d.getFullYear() === year && d.getMonth() === month
          })
          const monthPaid = billing.filter(b => {
            if (!b.paid_at) return false
            const d = new Date(b.paid_at)
            return d.getFullYear() === year && d.getMonth() === month
          })

          return (
            <div>
              <div style={{ marginBottom: '1.5rem' }}>
                <p style={{ margin: '0 0 2px', fontSize: '20px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{monthNames[month]} {year}</p>
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{jobs.length} jobs tracked</p>
              </div>

              {/* Stats row */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px', marginBottom: '1.5rem' }}>
                {[
                  { label: 'Submitted this month', value: `$${monthBilling.reduce((a, b) => a + Number(b.amount_billed || 0), 0).toLocaleString()}`, count: monthBilling.length, accent: 'var(--nv-blue)' },
                  // Settled (paid in full) this month, by actual paid amount; legacy null amount = net.
                  { label: 'Paid in full this month', value: `$${monthPaid.reduce((a, b) => a + billingPaidAmount(b), 0).toLocaleString()}`, count: monthPaid.length, accent: 'var(--nv-green)' },
                  // NV-pays unpaid only — same count as the Billing badge (prompt 123).
                  { label: 'Unpaid approved', value: `${unpaidNvBilling.length}`, count: null, accent: unpaidNvBilling.length > 0 ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)' },
                ].map(stat => (
                  <div key={stat.label} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '10px', padding: '1rem 1.25rem' }}>
                    <p style={{ margin: '0 0 6px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase' }}>{stat.label}</p>
                    <p style={{ margin: 0, fontSize: '22px', fontWeight: '800', color: stat.accent }}>{stat.value}</p>
                    {stat.count !== null && <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{stat.count} submission{stat.count !== 1 ? 's' : ''}</p>}
                  </div>
                ))}
              </div>

              {/* Nav + legend */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><div style={{ width: '10px', height: '10px', borderRadius: '2px', background: '#bfdbfe' }} /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>Billing submitted</span></div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><div style={{ width: '10px', height: '10px', borderRadius: '2px', background: 'var(--nv-green-bg)' }} /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>Payment made</span></div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><div style={{ width: '10px', height: '10px', borderRadius: '2px', background: '#fed7aa' }} /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>COI expiration</span></div>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button style={{ padding: '6px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-dim)', borderRadius: '6px', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '14px' }} onClick={() => setCalMonth(m => { const d = new Date(m.year, m.month - 1, 1); return { year: d.getFullYear(), month: d.getMonth() } })}>‹</button>
                  <button style={{ padding: '6px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-dim)', borderRadius: '6px', color: 'var(--nv-orange-text)', cursor: 'pointer', fontSize: '13px', fontWeight: '700' }} onClick={() => setCalMonth({ year: today.getFullYear(), month: today.getMonth() })}>Today</button>
                  <button style={{ padding: '6px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-dim)', borderRadius: '6px', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '14px' }} onClick={() => setCalMonth(m => { const d = new Date(m.year, m.month + 1, 1); return { year: d.getFullYear(), month: d.getMonth() } })}>›</button>
                </div>
              </div>

              <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', overflow: 'hidden' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', borderBottom: '1px solid var(--nv-border)' }}>
                  {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => (
                    <div key={d} style={{ textAlign: 'center', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', padding: '10px 0', textTransform: 'uppercase' }}>{d}</div>
                  ))}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
                  {cells.map((day, i) => {
                    const bills = day ? (billByDay[day] || []) : []
                    const paids = day ? (paidByDay[day] || []) : []
                    const cois  = day ? (coiByDay[day] || []) : []
                    const isToday = isCurrentMonth && day === today.getDate()
                    const col = i % 7
                    const row = Math.floor(i / 7)
                    const totalRows = cells.length / 7
                    return (
                      <div key={i} style={{ minHeight: '88px', padding: '6px', borderRight: col < 6 ? '1px solid var(--nv-border-dim)' : 'none', borderBottom: row < totalRows - 1 ? '1px solid var(--nv-border-dim)' : 'none', background: isToday ? 'rgba(232,89,12,0.04)' : 'transparent' }}>
                        {day && (
                          <>
                            <div style={{ fontSize: '13px', fontWeight: isToday ? '800' : '500', color: isToday ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)', marginBottom: '4px' }}>{day}</div>
                            {bills.map((b, idx) => (
                              <div key={`bill-${idx}`} onClick={() => setActiveTab('billing')} style={{ background: 'var(--nv-blue-bg)', border: '1px solid var(--nv-blue-border)', borderRadius: '4px', padding: '2px 6px', marginBottom: '3px', fontSize: '12px', color: 'var(--nv-blue)', lineHeight: '1.3', fontWeight: '600', cursor: 'pointer' }}>
                                #{b.jobs?.job_number}
                              </div>
                            ))}
                            {paids.map((b, idx) => (
                              <div key={`paid-${idx}`} onClick={() => setActiveTab('payments')} style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '4px', padding: '2px 6px', marginBottom: '3px', fontSize: '12px', color: 'var(--nv-green)', lineHeight: '1.3', fontWeight: '600', cursor: 'pointer' }}>
                                paid #{b.jobs?.job_number}
                              </div>
                            ))}
                            {cois.map((c, idx) => (
                              <div key={`coi-${idx}`} onClick={() => setActiveTab('coi')} style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '4px', padding: '2px 6px', marginBottom: '3px', fontSize: '12px', color: 'var(--nv-orange-text)', lineHeight: '1.3', fontWeight: '600', cursor: 'pointer' }}>
                                COI {c.company_name?.split(' ')[0]}
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )
        })()}

        {/* existing tab content sections — kept exactly as-is */}
        {/* ── DIRECT COSTS ── */}
            {activeTab === 'costs' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '10px' }}>
                  <div style={s.filterRow}>
                    <select style={s.filterSelect} value={filterCostJob} onChange={e => setFilterCostJob(e.target.value)}>
                      <option value="">All jobs</option>
                      {jobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                    </select>
                    <select style={s.filterSelect} value={filterCostCat} onChange={e => setFilterCostCat(e.target.value)}>
                      <option value="">All categories</option>
                      {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <select style={s.filterSelect} value={filterCostStatus} onChange={e => setFilterCostStatus(e.target.value)}>
                      <option value="">All statuses</option>
                      <option value="pending">Pending</option>
                      <option value="approved">Approved</option>
                      <option value="rejected">Rejected</option>
                    </select>
                    <select style={s.filterSelect} value={filterCostLogged} onChange={e => setFilterCostLogged(e.target.value)}>
                      <option value="">All staff</option>
                      {Object.entries(teamMap).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </div>
                  <button style={s.btnSm('orange')} onClick={() => setShowAddCost(v => !v)}>{showAddCost ? 'Cancel' : '+ Add direct cost'}</button>
                </div>

                {showAddCost && (
                  <div style={s.formBox}>
                    <p style={{ margin: '0 0 1rem', fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>New direct cost</p>
                    <form onSubmit={addCost}>
                      <div style={{ ...s.grid3, marginBottom: '12px' }} className="rx-grid-3">
                        <div>
                          <label style={s.label}>Job *</label>
                          <select style={s.input} value={costForm.job_id} onChange={e => { setCostForm(f => ({ ...f, job_id: e.target.value, budget_item_id: '' })); loadBudgetItemsForJob(e.target.value) }} required>
                            <option value="">Select job...</option>
                            {jobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                          </select>
                        </div>
                        <div>
                          <label style={s.label}>Category</label>
                          <select style={s.input} value={costForm.category} onChange={e => setCostForm(f => ({ ...f, category: e.target.value }))}>
                            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </div>
                        <div>
                          <label style={s.label}>Date *</label>
                          <input type="date" style={s.input} value={costForm.cost_date} onChange={e => setCostForm(f => ({ ...f, cost_date: e.target.value }))} required />
                        </div>
                      </div>
                      <div style={{ ...s.grid3, marginBottom: '12px' }} className="rx-grid-3">
                        <div style={{ gridColumn: 'span 2' }}>
                          <label style={s.label}>Description *</label>
                          <input style={s.input} value={costForm.description} onChange={e => setCostForm(f => ({ ...f, description: e.target.value }))} required placeholder="e.g. Concrete delivery — footing pour" />
                        </div>
                        <div>
                          <label style={s.label}>Amount *</label>
                          <input type="number" step="0.01" inputMode="decimal" style={s.input} value={costForm.amount} onChange={e => { const v = e.target.value; setCostAmountErr(''); setCostForm(f => dcAmountInputState(f, v)) }} required placeholder="Use − for a return" />
                          {dcReturnHint(costForm.amount) && <div style={{ fontSize: '13px', color: 'var(--nv-red)', fontWeight: '600', marginTop: '4px' }}>{dcReturnHint(costForm.amount)}</div>}
                          {costAmountErr && <div style={{ fontSize: '13px', color: 'var(--nv-red)', marginTop: '4px' }}>{costAmountErr}</div>}
                        </div>
                      </div>
                      <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                        <div>
                          <label style={s.label}>Budget line item</label>
                          <select style={s.input} value={costForm.budget_item_id} onChange={e => setCostForm(f => ({ ...f, budget_item_id: e.target.value }))} disabled={!costForm.job_id}>
                            <option value="">— None —</option>
                            {(budgetItemsMap[costForm.job_id] || []).map(b => <option key={b.id} value={b.id}>{b.cost_code ? `${b.cost_code} · ` : ''}{b.description}</option>)}
                          </select>
                        </div>
                        <div>
                          <label style={s.label}>Notes</label>
                          <input style={s.input} value={costForm.notes} onChange={e => setCostForm(f => ({ ...f, notes: e.target.value }))} placeholder="Optional" />
                        </div>
                      </div>
                      <div style={{ marginBottom: '12px' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                          <input type="checkbox" checked={!!costForm.is_credit || isNegativeDcInput(costForm.amount)} disabled={isNegativeDcInput(costForm.amount)} onChange={e => { const checked = e.target.checked; setCostAmountErr(''); setCostForm(f => dcCreditInputState(f, checked)) }} />
                          <span style={{ fontSize: '14px', color: 'var(--nv-red)', fontWeight: '600' }}>This is a return / credit (reduces job cost total)</span>
                        </label>
                      </div>
                      <button type="submit" style={{ ...s.btn, opacity: savingCost ? 0.6 : 1 }} disabled={savingCost}>{savingCost ? 'Saving...' : 'Add cost'}</button>
                    </form>
                  </div>
                )}

                {filteredCosts.length === 0 ? <div style={s.emptyMsg}>No direct costs found.</div> : (
                  <div className="rx-table-scroll" style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr>
                          <th style={{ ...s.th, textAlign: 'center', width: '48px' }}>QB</th>
                          <th style={s.th}>Date</th>
                          <th style={s.th}>Job</th>
                          <th style={s.th}>Description</th>
                          <th style={s.th}>Category</th>
                          <th style={s.th}>Budget line</th>
                          <th style={{ ...s.th, textAlign: 'right' }}>Amount</th>
                          <th style={s.th}>Status</th>
                          <th style={s.th}>Logged by</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredCosts.map(c => (
                          <tr key={c.id}>
                            <td style={{ ...s.td, textAlign: 'center' }}>
                              <button
                                title={c.logged_to_quickbooks ? 'Logged to QuickBooks' : 'Mark as logged to QuickBooks'}
                                disabled={togglingQb === c.id}
                                onClick={() => toggleQb(c.id, c.logged_to_quickbooks)}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '18px', opacity: togglingQb === c.id ? 0.4 : 1, padding: '2px' }}
                              >
                                {c.logged_to_quickbooks ? '✅' : '⬜'}
                              </button>
                            </td>
                            <td style={s.td}>{c.cost_date ? new Date(c.cost_date).toLocaleDateString() : '—'}</td>
                            <td style={s.td}><span style={{ color: 'var(--nv-text-primary)', fontWeight: '600' }}>#{c.jobs?.job_number}</span><br /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{c.jobs?.project_name}</span></td>
                            <td style={s.td}>{c.description}{c.notes ? <><br /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{c.notes}</span></> : ''}</td>
                            <td style={s.td}><span style={{ fontSize: '13px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '4px', padding: '2px 8px' }}>{c.category}</span></td>
                            <td style={s.td}>{c.budget_items ? <>{c.budget_items.cost_code ? <span style={{ color: 'var(--nv-text-secondary)', fontSize: '12px' }}>{c.budget_items.cost_code} · </span> : ''}{c.budget_items.description}</> : <span style={{ ...pillStyle('neutral'), padding: '1px 7px', whiteSpace: 'nowrap' }}>No budget line</span>}</td>
                            <td style={{ ...s.td, textAlign: 'right', fontWeight: '700', color: signedDcAmount(c) < 0 ? 'var(--nv-red)' : 'var(--nv-text-primary)' }}>{signedDcAmount(c) < 0 ? '−' : ''}${Math.abs(signedDcAmount(c)).toLocaleString()}</td>
                            <td style={s.td}><span style={s.badge(c.status)}>{c.status}</span></td>
                            <td style={s.td}>{teamMap[c.submitted_by] || '—'}<br /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{c.created_at ? new Date(c.created_at).toLocaleDateString() : ''}</span></td>
                          </tr>
                        ))}
                        <tr>
                          <td style={s.td} />
                          <td colSpan={5} style={{ ...s.td, fontWeight: '700', color: 'var(--nv-text-secondary)', fontSize: '13px' }}>Total</td>
                          <td style={{ ...s.td, textAlign: 'right', fontWeight: '800', color: 'var(--nv-orange-text)', fontSize: '16px' }}>{(() => { const t = filteredCosts.reduce((a, c) => a + signedDcAmount(c), 0); return `${t < 0 ? '−' : ''}$${Math.abs(t).toLocaleString()}` })()}</td>
                          <td style={s.td} />
                          <td style={s.td} />
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {/* ── BILLING ── */}
            {activeTab === 'billing' && (() => {
              const fmtAmt = n => '$' + parseFloat(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

              // Ready to pay first, then pending — both always visible
              const readyBills = filteredBilling.filter(b => b.ready_to_pay)
              const pendingBills = filteredBilling.filter(b => !b.ready_to_pay)
              const sorted = [...readyBills, ...pendingBills]

              const renderCard = sub => {
                const isExpanded = expandedBill === sub.id
                const grossAmt = parseFloat(sub.amount_billed || 0)
                const retainageAmt = parseFloat(sub.retainage_held || 0)
                const netAmt = grossAmt - retainageAmt
                const pay = billingPaymentSummary(sub) // net / paid-to-date / remaining, in cents-safe dollars
                const isOwnerPays = ownerPaysBilling(sub.jobs, sub) // never true in the NV queue; kept for the badges
                return (
                  <div key={sub.id} style={{ border: `1px solid ${sub.ready_to_pay ? 'var(--nv-st-ready-bd)' : sub.nv_cuts_check ? '#fed7aa' : 'var(--nv-border)'}`, borderRadius: '8px', marginBottom: '8px', overflow: 'hidden' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', background: sub.ready_to_pay ? 'var(--nv-st-ready-bg)' : sub.nv_cuts_check ? '#fff7ed' : 'var(--nv-surface-alt)', cursor: 'pointer', flexWrap: 'wrap', gap: '10px' }} onClick={() => { setExpandedBill(isExpanded ? null : sub.id); setPayingId(null) }}>
                      <div style={{ flex: 1, minWidth: '200px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{sub.company_name}</span>
                          {String(sub.company_name || '').trim() && (() => { const m = coiBadgeModel(findDirectoryEntry(directory, sub.company_name)); return <span style={{ fontSize: '12px', fontWeight: '700', padding: '2px 7px', borderRadius: '10px', background: m.bg, color: m.color, border: `1px solid ${m.border}`, whiteSpace: 'nowrap' }}>{m.label}</span> })()}
                          {sub.ready_to_pay && <span style={{ ...pillStyle('ready'), fontWeight: '700' }} className={pillClassName('ready')}>✓ Ready to Pay</span>}
                          {isOwnerPays && <span style={{ fontSize: '12px', color: 'var(--nv-blue)', background: 'var(--nv-blue-bg)', border: '1px solid var(--nv-blue-border)', borderRadius: '4px', padding: '2px 7px', fontWeight: '700' }}>Owner Pays</span>}
                          {!isOwnerPays && <span style={{ fontSize: '12px', color: 'var(--nv-orange-text)', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '4px', padding: '2px 7px', fontWeight: '700' }}>NV Invoice</span>}
                        </div>
                        <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '3px' }}>#{sub.jobs?.job_number} — {sub.jobs?.project_name}{sub.submitted_at ? ' · ' + new Date(sub.submitted_at).toLocaleDateString() : ''}{sub.invoice_number ? <span style={{ color: 'var(--nv-text-secondary)', marginLeft: '6px' }}>· INV# {sub.invoice_number}</span> : null}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '18px', fontWeight: '800', color: sub.ready_to_pay ? 'var(--nv-st-ready-fg)' : 'var(--nv-text-primary)', fontFamily: 'monospace' }}>{fmtAmt(netAmt)}</div>
                          {retainageAmt > 0 && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>gross {fmtAmt(grossAmt)} · −{fmtAmt(retainageAmt)} ret.</div>}
                          {pay.partial && <div style={{ fontSize: '12px', color: 'var(--nv-yellow)', fontWeight: '700' }}>Partially paid {fmtAmt(pay.paid)} · {fmtAmt(pay.remaining)} remaining</div>}
                        </div>
                        <span style={{ color: 'var(--nv-text-secondary)', fontSize: '18px' }}>{isExpanded ? '∧' : '∨'}</span>
                      </div>
                    </div>
                    {isExpanded && (
                      <div style={{ padding: '1rem 1.25rem', borderTop: '1px solid var(--nv-border-dim)' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '10px', marginBottom: '1rem' }}>
                          <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px', textTransform: 'uppercase' }}>Period</div><div style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>{sub.billing_period ? new Date(sub.billing_period).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '—'}</div></div>
                          <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px', textTransform: 'uppercase' }}>% Complete</div><div style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>{sub.pct_complete ?? '—'}%</div></div>
                          <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px', textTransform: 'uppercase' }}>Gross Invoice</div><div style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>{fmtAmt(grossAmt)}</div></div>
                          <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px', textTransform: 'uppercase' }}>Retainage Held</div><div style={{ fontSize: '14px', color: 'var(--nv-orange-text)' }}>−{fmtAmt(retainageAmt)}</div></div>
                          <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px', textTransform: 'uppercase' }}>Net to Pay</div><div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)', fontFamily: 'monospace' }}>{fmtAmt(netAmt)}</div></div>
                          {pay.partial && <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px', textTransform: 'uppercase' }}>Paid to date</div><div style={{ fontSize: '14px', color: 'var(--nv-green)', fontFamily: 'monospace' }}>{fmtAmt(pay.paid)}</div></div>}
                          {pay.partial && <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px', textTransform: 'uppercase' }}>Remaining</div><div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--nv-yellow)', fontFamily: 'monospace' }}>{fmtAmt(pay.remaining)}</div></div>}
                        </div>
                        {sub.work_description && <div style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', marginBottom: '1rem', lineHeight: '1.6' }}>{sub.work_description}</div>}
                        {editingBillId === sub.id ? (
                          <div style={{ ...s.formBox, marginTop: 0 }}>
                            <p style={{ margin: '0 0 12px', fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Edit billing</p>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                              <div><label style={s.label}>Invoice #</label><input style={s.input} value={editBillForm.invoice_number} onChange={e => setEditBillForm(f => ({ ...f, invoice_number: e.target.value }))} placeholder={sub.invoice_number || 'Invoice number'} /></div>
                              <div><label style={s.label}>Amount billed ($)</label><input type="number" step="0.01" min="0" style={s.input} value={editBillForm.amount_billed} onChange={e => setEditBillForm(f => ({ ...f, amount_billed: e.target.value }))} placeholder={grossAmt.toFixed(2)} /></div>
                              <div><label style={s.label}>Retainage held ($)</label><input type="number" step="0.01" min="0" style={s.input} value={editBillForm.retainage_held} onChange={e => setEditBillForm(f => ({ ...f, retainage_held: e.target.value }))} placeholder={retainageAmt.toFixed(2)} /></div>
                              <div><label style={s.label}>Work description</label><input style={s.input} value={editBillForm.work_description} onChange={e => setEditBillForm(f => ({ ...f, work_description: e.target.value }))} placeholder={sub.work_description || 'Description'} /></div>
                            </div>
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                              <button style={{ ...s.btn, opacity: savingBillEdit ? 0.6 : 1 }} disabled={savingBillEdit} onClick={() => saveBillEdit(sub.id)}>{savingBillEdit ? 'Saving...' : 'Save changes'}</button>
                              <button style={s.btnGray} onClick={() => setEditingBillId(null)}>Cancel</button>
                            </div>
                          </div>
                        ) : payingId === sub.id ? (
                          <div style={{ ...s.formBox, marginTop: 0 }}>
                            <p style={{ margin: '0 0 6px', fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Record payment</p>
                            <p style={{ margin: '0 0 12px', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Net due {fmtAmt(pay.net)} · paid to date {fmtAmt(pay.paid)} · <strong>remaining {fmtAmt(pay.remaining)}</strong>. Enter the amount of <em>this</em> check; it is added to paid to date. The billing is marked paid only when the remaining balance is covered.</p>
                            <div style={{ ...s.grid3, marginBottom: '10px' }} className="rx-grid-3">
                              <div><label style={s.label}>Payment date</label><input type="date" style={{ ...s.input, colorScheme: 'dark' }} value={payForm.paid_at} onChange={e => setPayForm(f => ({ ...f, paid_at: e.target.value }))} /></div>
                              <div><label style={s.label}>Amount of this payment ($)</label><input type="number" step="0.01" min="0.01" style={s.input} placeholder={pay.remaining.toFixed(2)} value={payForm.payment_amount} onChange={e => setPayForm(f => ({ ...f, payment_amount: e.target.value }))} /></div>
                              <div><label style={s.label}>Payment method</label><select style={s.input} value={payForm.payment_method} onChange={e => setPayForm(f => ({ ...f, payment_method: e.target.value }))}>{PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}</select></div>
                            </div>
                            <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                              <div><label style={s.label}>Check / reference #</label><input style={s.input} placeholder="Optional" value={payForm.check_number} onChange={e => setPayForm(f => ({ ...f, check_number: e.target.value }))} /></div>
                              <div><label style={s.label}>Notes</label><input style={s.input} placeholder="Optional" value={payForm.payment_notes} onChange={e => setPayForm(f => ({ ...f, payment_notes: e.target.value }))} /></div>
                            </div>
                            {(() => {
                              const w = paymentMismatchWarning(sub, payForm.payment_amount)
                              return w ? <div style={{ background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', color: 'var(--nv-yellow)', padding: '8px 12px', borderRadius: '6px', fontSize: '13px', marginBottom: '10px' }}>⚠ {w}</div> : null
                            })()}
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                              <button style={{ ...s.btn, opacity: savingPay ? 0.6 : 1 }} disabled={savingPay} onClick={() => markPaid(sub.id)}>{savingPay ? 'Saving...' : 'Save payment'}</button>
                              <button style={s.btnGray} onClick={() => { setPayingId(null); setPayMsg('') }}>Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button style={s.btnSm('green')} onClick={() => { setPayingId(sub.id); setPayMsg(''); setPayForm({ paid_at: todayCentral(), payment_amount: pay.remaining > 0 ? pay.remaining.toFixed(2) : '', payment_method: 'Check', check_number: '', payment_notes: '' }) }}>{pay.partial ? 'Record another payment' : 'Record payment'}</button>
                            {!sub.paid_at && <button style={s.btnSm('gray')} onClick={() => { setEditingBillId(sub.id); setEditBillForm({ invoice_number: sub.invoice_number || '', amount_billed: '', retainage_held: '', work_description: '' }) }}>Edit</button>}
                            {sub.doc_url && <button style={s.btnSm('blue')} onClick={() => openStorageFile(supabase, 'billing-docs', sub.doc_url, 3600)}>View Invoice</button>}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              }

              return (
                <>
                  {payMsg && <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '12px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>{payMsg}</div>}

                  <div style={s.filterRow}>
                    <select style={s.filterSelect} value={filterBillJob} onChange={e => setFilterBillJob(e.target.value)}>
                      <option value="">All jobs</option>
                      {jobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                    </select>
                    {ownerPaysUnpaidBilling.length > 0 && <button style={s.btnSm('blue')} onClick={() => { const d = document.getElementById('owner-pays-billings'); if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }) } }}>Owner Pays — {ownerPaysUnpaidBilling.length} (not in check queue) ↓</button>}
                  </div>

                  {sorted.length === 0 && <div style={s.emptyMsg}>No billing submissions found.</div>}

                  {readyBills.length > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                      <span style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-st-ready-fg)' }}>✓ Ready to Pay — {readyBills.length}</span>
                      <div style={{ flex: 1, height: '1px', background: 'var(--nv-st-ready-bd)' }} />
                      <span style={{ fontSize: '12px', color: 'var(--nv-st-ready-fg)', fontFamily: 'monospace' }}>{fmtAmt(readyBills.reduce((s, b) => s + billingPaymentSummary(b).remaining, 0))} remaining</span>
                    </div>
                  )}

                  {readyBills.map(renderCard)}

                  {readyBills.length > 0 && pendingBills.length > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: '16px 0 10px' }}>
                      <span style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-st-pending-fg)' }}>Pending — {pendingBills.length}</span>
                      <div style={{ flex: 1, height: '1px', background: 'var(--nv-st-pending-bd)' }} />
                    </div>
                  )}

                  {pendingBills.length > 0 && !readyBills.length && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                      <span style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-st-pending-fg)' }}>Pending — {pendingBills.length}</span>
                      <div style={{ flex: 1, height: '1px', background: 'var(--nv-st-pending-bd)' }} />
                    </div>
                  )}

                  {pendingBills.map(renderCard)}

                  {/* Owner Pays (prompt 123): unpaid owner-pays billings, read-only. Not NV's check
                      queue — not in Ready to Pay, its remaining total, the badge or the calendar
                      count, even when the PM marked them ready to pay. Payment is recorded on the job. */}
                  {ownerPaysUnpaidBilling.length > 0 && (
                    <details id="owner-pays-billings" style={{ marginTop: '24px' }}>
                      <summary style={{ cursor: 'pointer', fontSize: '12px', fontWeight: '800', color: 'var(--nv-blue)', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '10px' }}>
                        Owner Pays — {ownerPaysUnpaidBilling.length}
                        <span style={{ fontSize: '12px', fontWeight: '400', color: 'var(--nv-text-secondary)', letterSpacing: 0, textTransform: 'none', marginLeft: '8px' }}>The owner writes these checks — not in NV&apos;s check queue</span>
                      </summary>
                      {ownerPaysUnpaidBilling.map(sub => {
                        const grossAmt = parseFloat(sub.amount_billed || 0)
                        const retainageAmt = parseFloat(sub.retainage_held || 0)
                        return (
                          <div key={sub.id} data-owner-pays-card style={{ border: '1px solid var(--nv-blue-border)', borderRadius: '8px', marginBottom: '8px', padding: '10px 16px', background: 'var(--nv-tint-blue)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                            <div style={{ flex: 1, minWidth: '200px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{sub.company_name}</span>
                                <span style={{ fontSize: '12px', color: 'var(--nv-blue)', background: 'var(--nv-blue-bg)', border: '1px solid var(--nv-blue-border)', borderRadius: '4px', padding: '2px 7px', fontWeight: '700' }}>Owner Pays</span>
                              </div>
                              <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '3px' }}>#{sub.jobs?.job_number} — {sub.jobs?.project_name}{sub.submitted_at ? ' · ' + new Date(sub.submitted_at).toLocaleDateString() : ''}{sub.invoice_number ? ' · INV# ' + sub.invoice_number : ''}</div>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                              <div style={{ textAlign: 'right' }}>
                                <div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)', fontFamily: 'monospace' }}>{fmtAmt(grossAmt - retainageAmt)}</div>
                                {retainageAmt > 0 && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>gross {fmtAmt(grossAmt)} · −{fmtAmt(retainageAmt)} ret.</div>}
                              </div>
                              {sub.doc_url && <button style={s.btnSm('blue')} onClick={() => openStorageFile(supabase, 'billing-docs', sub.doc_url, 3600)}>View Invoice</button>}
                              <button style={s.btnSm('gray')} onClick={() => router.push(jobHrefById(sub.job_id, jobs, 'billing'))}>Open job</button>
                            </div>
                          </div>
                        )
                      })}
                    </details>
                  )}
                </>
              )
            })()}

            {/* ── PAYMENTS (paid history) ── */}
            {activeTab === 'payments' && (() => {
              // Reporting: settled billings (paid_at = paid in full) are listed by settlement date with
              // their actual paid amount (legacy settled rows with no amount count as net). Partial
              // payments on still-unpaid billings are listed separately so recorded money isn't lost
              // from totals; they have no settlement date because paid_at stays empty until settled.
              const inJob = b => !filterBillJob || b.job_id === filterBillJob
              const paidList = billing.filter(b => !!b.paid_at && inJob(b))
              const partialList = billing.filter(b => !b.paid_at && inJob(b) && billingPaymentSummary(b).partial)
              const totalPaid = paidList.reduce((sum, b) => sum + billingPaidAmount(b), 0)
              const totalPartial = partialList.reduce((sum, b) => sum + billingPaidAmount(b), 0)
              return (
                <>
                  <div style={s.filterRow}>
                    <select style={s.filterSelect} value={filterBillJob} onChange={e => setFilterBillJob(e.target.value)}>
                      <option value="">All jobs</option>
                      {jobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                    </select>
                    <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', alignSelf: 'center' }}>{paidList.length} payment{paidList.length !== 1 ? 's' : ''}</span>
                  </div>

                  {paidList.length === 0 ? <div style={s.emptyMsg}>{partialList.length ? 'No billings paid in full yet.' : 'No payments recorded yet.'}</div> : (
                    <div className="rx-table-scroll" style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <thead>
                          <tr>
                            <th style={s.th}>Sub</th>
                            <th style={s.th}>Job</th>
                            <th style={s.th}>Period</th>
                            <th style={{ ...s.th, textAlign: 'right' }}>Gross</th>
                            <th style={{ ...s.th, textAlign: 'right' }}>Retainage</th>
                            <th style={{ ...s.th, textAlign: 'right' }}>Paid</th>
                            <th style={s.th}>Date</th>
                            <th style={s.th}>Method / Check #</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paidList.map(sub => {
                            const grossAmt = parseFloat(sub.amount_billed || 0)
                            const retainageAmt = parseFloat(sub.retainage_held || 0)
                            const paySum = billingPaymentSummary(sub)
                            const paidAmt = paySum.paid
                            return (
                              <tr key={sub.id}>
                                <td style={s.td}><span style={{ fontWeight: '600', color: 'var(--nv-text-primary)' }}>{sub.company_name}</span></td>
                                <td style={s.td}><span style={{ color: 'var(--nv-text-primary)' }}>#{sub.jobs?.job_number}</span><br /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{sub.jobs?.project_name}</span></td>
                                <td style={s.td}>{sub.billing_period ? new Date(sub.billing_period).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '—'}</td>
                                <td style={{ ...s.td, textAlign: 'right', color: 'var(--nv-text-secondary)' }}>${grossAmt.toLocaleString()}</td>
                                <td style={{ ...s.td, textAlign: 'right', color: 'var(--nv-orange-text)' }}>{retainageAmt > 0 ? `-$${retainageAmt.toLocaleString()}` : '—'}</td>
                                <td style={{ ...s.td, textAlign: 'right', fontWeight: '700', color: 'var(--nv-green)' }}>${paidAmt.toLocaleString()}{paySum.mismatch && <div title="Marked paid with an amount different from net (billed − retainage). Recorded before partial payments were tracked — review." style={{ fontSize: '12px', color: 'var(--nv-yellow)', fontWeight: '600' }}>≠ net ${paySum.net.toLocaleString()} — review</div>}</td>
                                <td style={s.td}>{new Date(sub.paid_at).toLocaleDateString()}</td>
                                <td style={s.td}>
                                  {sub.payment_method || '—'}
                                  {editingCheckFor === sub.id ? (
                                    <div style={{ display: 'flex', gap: '4px', marginTop: '4px', alignItems: 'center' }}>
                                      <input
                                        style={{ ...s.input, padding: '4px 8px', fontSize: '13px', width: '100px' }}
                                        value={editCheckNum}
                                        onChange={e => setEditCheckNum(e.target.value)}
                                        placeholder="Check #"
                                        autoFocus
                                      />
                                      <button style={s.btnSm('green')} onClick={() => saveCheckNumber(sub.id)}>Save</button>
                                      <button style={s.btnSm('gray')} onClick={() => setEditingCheckFor(null)}>✕</button>
                                    </div>
                                  ) : (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: sub.check_number ? '4px' : '0' }}>
                                      {sub.check_number && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>Check #{sub.check_number}</span>}
                                      <button style={{ ...s.btnSm('gray'), padding: '2px 8px', fontSize: '12px' }} onClick={() => { setEditingCheckFor(sub.id); setEditCheckNum(sub.check_number || '') }}>
                                        {sub.check_number ? 'Edit #' : '+ Check #'}
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )
                          })}
                          <tr>
                            <td colSpan={5} style={{ ...s.td, fontWeight: '700', color: 'var(--nv-text-secondary)', fontSize: '13px' }}>Total paid in full</td>
                            <td style={{ ...s.td, textAlign: 'right', fontWeight: '800', color: 'var(--nv-green)', fontSize: '16px' }}>${totalPaid.toLocaleString()}</td>
                            <td colSpan={2} style={s.td} />
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}

                  {partialList.length > 0 && (
                    <div style={{ marginTop: '1.5rem' }}>
                      <p style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: '800', color: 'var(--nv-yellow)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Partial payments — billing still unpaid ({partialList.length})</p>
                      <div className="rx-table-scroll" style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                          <thead>
                            <tr>
                              <th style={s.th}>Sub</th>
                              <th style={s.th}>Job</th>
                              <th style={{ ...s.th, textAlign: 'right' }}>Net due</th>
                              <th style={{ ...s.th, textAlign: 'right' }}>Paid to date</th>
                              <th style={{ ...s.th, textAlign: 'right' }}>Remaining</th>
                              <th style={s.th}>Payment notes</th>
                            </tr>
                          </thead>
                          <tbody>
                            {partialList.map(sub => {
                              const ps = billingPaymentSummary(sub)
                              return (
                                <tr key={sub.id}>
                                  <td style={s.td}><span style={{ fontWeight: '600', color: 'var(--nv-text-primary)' }}>{sub.company_name}</span></td>
                                  <td style={s.td}>#{sub.jobs?.job_number}</td>
                                  <td style={{ ...s.td, textAlign: 'right' }}>${ps.net.toLocaleString()}</td>
                                  <td style={{ ...s.td, textAlign: 'right', fontWeight: '700', color: 'var(--nv-green)' }}>${ps.paid.toLocaleString()}</td>
                                  <td style={{ ...s.td, textAlign: 'right', fontWeight: '700', color: 'var(--nv-yellow)' }}>${ps.remaining.toLocaleString()}</td>
                                  <td style={{ ...s.td, fontSize: '12px', color: 'var(--nv-text-secondary)', whiteSpace: 'pre-wrap' }}>{sub.payment_notes || '—'}</td>
                                </tr>
                              )
                            })}
                            <tr>
                              <td colSpan={3} style={{ ...s.td, fontWeight: '700', color: 'var(--nv-text-secondary)', fontSize: '13px' }}>Total partial payments</td>
                              <td style={{ ...s.td, textAlign: 'right', fontWeight: '800', color: 'var(--nv-green)' }}>${totalPartial.toLocaleString()}</td>
                              <td colSpan={2} style={s.td} />
                            </tr>
                          </tbody>
                        </table>
                      </div>
                      <p style={{ margin: '8px 0 0', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>All money recorded: ${(totalPaid + totalPartial).toLocaleString()} (paid in full ${totalPaid.toLocaleString()} + partial ${totalPartial.toLocaleString()}).</p>
                    </div>
                  )}
                </>
              )
            })()}

            {/* ── PURCHASE ORDERS: Ready to pay (PO invoices) + All POs (read-only) ── */}
            {activeTab === 'orders' && (() => {
              const fmtAmt = n => '$' + parseFloat(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              const fmtD = d => (d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—')
              const CHIPS = [
                { key: 'ready_to_pay', label: 'Ready to pay' },
                { key: 'needs_approval', label: 'Needs approval' },
                { key: 'paid', label: 'Paid' },
                { key: 'owner', label: 'Owner pays (tracking)' },
                { key: 'all_pos', label: 'All POs' },
              ]
              const inView = (inv, view) => view === 'owner' ? (inv.status === 'owner_to_pay' || inv.status === 'paid_by_owner') : inv.status === view
              const jobRows = poInvoices.filter(i => !filterPoJob || i.po?.job_id === filterPoJob)
              const chipStats = key => {
                const rows = jobRows.filter(i => inView(i, key))
                const total = rows.reduce((a, i) => a + (key === 'paid' || i.status === 'paid_by_owner' ? Number(i.amount || 0) : invoiceRemaining(i)), 0)
                return { count: rows.length, total, overdue: rows.filter(i => i.overdue).length }
              }
              const rows = jobRows.filter(i => inView(i, poView))
              const openInvoice = inv => openFile(async () => {
                const r = await fetchJson(authFetch, `/api/po-invoices?sign=${encodeURIComponent(inv.id)}`)
                if (!r.ok || !r.data?.signedUrl) { alert('Could not open the invoice: ' + (r.ok ? 'no link returned' : r.error)); return null }
                return r.data.signedUrl
              })
              const pill = st => { const tone = statusTone(st); return <span style={{ ...pillStyle(tone), padding: '2px 9px', fontWeight: '600', letterSpacing: '0.25px', textTransform: 'uppercase', whiteSpace: 'nowrap' }} className={pillClassName(tone)}>{PO_PAY_LABELS[st] || st}</span> }
              return (
                <>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
                    {CHIPS.map(c => {
                      const st = c.key === 'all_pos' ? null : chipStats(c.key)
                      const active = poView === c.key
                      return (
                        <button key={c.key} onClick={() => { setPoView(c.key); setPayingInvId(null); setPoInvMsg('') }}
                          style={{ padding: '8px 14px', borderRadius: '8px', cursor: 'pointer', textAlign: 'left', border: active ? '2px solid var(--nv-orange)' : '1px solid var(--nv-border)', background: active ? '#fff7ed' : 'var(--nv-surface)' }}>
                          <div style={{ fontSize: '13px', fontWeight: '700', color: active ? 'var(--nv-orange-text)' : 'var(--nv-text-primary)' }}>{c.label}{st ? ` · ${st.count}` : ''}</div>
                          {st && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', fontFamily: 'monospace' }}>{fmtAmt(st.total)}{st.overdue ? <span style={{ color: 'var(--nv-red)', fontWeight: '700' }}> · {st.overdue} overdue</span> : null}</div>}
                        </button>
                      )
                    })}
                  </div>

                  {poView !== 'all_pos' && (
                    <>
                      <div style={s.filterRow}>
                        <select style={s.filterSelect} value={filterPoJob} onChange={e => setFilterPoJob(e.target.value)}>
                          <option value="">All jobs</option>
                          {jobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                        </select>
                        <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', alignSelf: 'center' }}>
                          {poView === 'ready_to_pay' && 'Approved by the job PM/APM or an Owner. Earliest due first.'}
                          {poView === 'needs_approval' && 'Waiting on the job PM/APM (or an Owner) to approve. The office cannot approve.'}
                          {poView === 'paid' && 'Paid in full by NV.'}
                          {poView === 'owner' && 'The owner pays these vendors directly — not on the NV check list.'}
                        </span>
                      </div>
                      {poInvMissing && <div style={{ background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', color: 'var(--nv-yellow)', padding: '12px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>{MIGRATION_082_SHORT} Ask Peyton to apply supabase/migrations/082_po_invoices_ready_to_pay.sql.</div>}
                      {poInvError && <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '12px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>{poInvError}</div>}
                      {poInvMsg && <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '12px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>{poInvMsg}</div>}
                      {!poInvMissing && (rows.length === 0 ? <div style={s.emptyMsg}>{poView === 'ready_to_pay' ? 'Nothing is ready to pay.' : 'No invoices here.'}</div> : (
                        <div className="rx-table-scroll" style={{ overflowX: 'auto' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                            <thead>
                              <tr>
                                <th style={s.th}>{poView === 'paid' || poView === 'owner' ? 'Paid / due' : 'Due'}</th>
                                <th style={s.th}>Vendor</th>
                                <th style={s.th}>Job</th>
                                <th style={s.th}>PO #</th>
                                <th style={s.th}>Invoice #</th>
                                <th style={{ ...s.th, textAlign: 'right' }}>{poView === 'ready_to_pay' ? 'To pay' : 'Amount'}</th>
                                <th style={{ ...s.th, textAlign: 'right' }}>Days waiting</th>
                                <th style={s.th}>File</th>
                                <th style={s.th}>Status</th>
                                <th style={s.th} />
                              </tr>
                            </thead>
                            <tbody>
                              {rows.map(inv => {
                                const remaining = invoiceRemaining(inv)
                                const paying = payingInvId === inv.id
                                return (
                                  <React.Fragment key={inv.id}>
                                    <tr style={{ background: inv.overdue ? 'var(--nv-tint-amber)' : undefined }}>
                                      <td style={{ ...s.td, whiteSpace: 'nowrap' }}>
                                        {inv.status === 'paid' || inv.status === 'paid_by_owner' ? fmtD(inv.last_payment_date || inv.paid_at) : fmtD(inv.due_date)}
                                        {inv.overdue && <div style={{ fontSize: '12px', fontWeight: '800', color: 'var(--nv-red)' }}>OVERDUE</div>}
                                      </td>
                                      <td style={s.td}><span style={{ fontWeight: '600' }}>{inv.po?.vendor_name || '—'}</span></td>
                                      <td style={s.td}><span style={{ cursor: 'pointer', color: 'var(--nv-text-primary)' }} onClick={() => router.push(jobHrefById(inv.po?.job_id, jobs, 'po'))}>#{inv.job?.job_number}</span><br /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{inv.job?.project_name}</span></td>
                                      <td style={s.td}>{inv.po?.po_number}{inv.payer_source === 'override' && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>payer set on PO</div>}</td>
                                      <td style={s.td}>{inv.invoice_number}<div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{fmtD(inv.invoice_date)}</div></td>
                                      <td style={{ ...s.td, textAlign: 'right', fontWeight: '700', fontFamily: 'monospace' }}>
                                        {fmtAmt(poView === 'ready_to_pay' ? remaining : inv.amount)}
                                        {Number(inv.paid_amount) > 0 && inv.status === 'ready_to_pay' && <div style={{ fontSize: '12px', color: 'var(--nv-yellow)', fontWeight: '600' }}>of {fmtAmt(inv.amount)} · {fmtAmt(inv.paid_amount)} paid</div>}
                                        {inv.check_number && inv.status !== 'ready_to_pay' && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', fontWeight: '400' }}>Check # {inv.check_number}</div>}
                                      </td>
                                      <td style={{ ...s.td, textAlign: 'right' }}>{inv.status === 'paid' || inv.status === 'paid_by_owner' ? '—' : (inv.days_waiting ?? '—')}</td>
                                      <td style={s.td}>{inv.has_attachment ? <button style={s.btnSm('blue')} onClick={() => openInvoice(inv)}>📎 View</button> : <span style={{ color: 'var(--nv-red)', fontSize: '12px', fontWeight: '600' }}>No file</span>}</td>
                                      <td style={s.td}>{pill(inv.status)}{inv.sent_back_reason && inv.status === 'needs_approval' && <div style={{ fontSize: '12px', color: 'var(--nv-red)', marginTop: '3px', maxWidth: '220px' }}>Sent back: {inv.sent_back_reason}</div>}</td>
                                      <td style={{ ...s.td, whiteSpace: 'nowrap' }}>
                                        {inv.status === 'ready_to_pay' && poInvCan.mark_paid && !paying && <button style={s.btnSm('green')} onClick={() => { setPayingInvId(inv.id); setPoInvMsg(''); setPayInvForm({ check_number: '', paid_on: todayCentral(), amount: remaining.toFixed(2), payment_notes: '' }) }}>Mark paid</button>}{' '}
                                        {inv.status === 'needs_approval' && poInvCan.approve && <button style={s.btnSm('green')} onClick={() => approvePOInvoice(inv)}>Approve</button>}{' '}
                                        {(inv.status === 'ready_to_pay' || inv.status === 'needs_approval') && !(Number(inv.paid_amount) > 0) && (poInvCan.mark_paid || poInvCan.approve) && <button style={s.btnSm('red')} onClick={() => sendBackPOInvoice(inv)}>Send back</button>}
                                      </td>
                                    </tr>
                                    {paying && (
                                      <tr>
                                        <td colSpan={10} style={{ ...s.td, background: 'var(--nv-surface-alt)' }}>
                                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', alignItems: 'end' }}>
                                            <div><label style={s.label}>Check #</label><input style={s.input} value={payInvForm.check_number} onChange={e => setPayInvForm(f => ({ ...f, check_number: e.target.value }))} autoFocus /></div>
                                            <div><label style={s.label}>Check date</label><input type="date" style={s.input} value={payInvForm.paid_on} onChange={e => setPayInvForm(f => ({ ...f, paid_on: e.target.value }))} /></div>
                                            <div><label style={s.label}>Amount (remaining {fmtAmt(remaining)})</label><input type="number" step="0.01" min="0.01" style={s.input} value={payInvForm.amount} onChange={e => setPayInvForm(f => ({ ...f, amount: e.target.value }))} /></div>
                                            <div><label style={s.label}>Notes</label><input style={s.input} placeholder="Optional" value={payInvForm.payment_notes} onChange={e => setPayInvForm(f => ({ ...f, payment_notes: e.target.value }))} /></div>
                                            <div style={{ display: 'flex', gap: '8px' }}>
                                              <button style={{ ...s.btn, opacity: savingInvPay ? 0.6 : 1 }} disabled={savingInvPay} onClick={() => payPOInvoice(inv)}>{savingInvPay ? 'Saving…' : 'Save payment'}</button>
                                              <button style={s.btnGray} onClick={() => setPayingInvId(null)}>Cancel</button>
                                            </div>
                                          </div>
                                          {Number(payInvForm.amount) > 0 && Number(payInvForm.amount) < remaining - 0.005 && <div style={{ fontSize: '13px', color: 'var(--nv-yellow)', marginTop: '6px' }}>Partial payment: {fmtAmt(remaining - Number(payInvForm.amount))} stays on Ready to pay.</div>}
                                        </td>
                                      </tr>
                                    )}
                                  </React.Fragment>
                                )
                              })}
                            </tbody>
                          </table>
                        </div>
                      ))}
                    </>
                  )}

                  {poView === 'all_pos' && (() => {
              const PO_STATUSES = ['draft', 'issued', 'received', 'closed']
              const PO_BADGE = {
                draft:    { color: 'var(--nv-text-secondary)', bg: 'var(--nv-surface-inset)', border: 'var(--nv-border-strong)' },
                issued:   { color: 'var(--nv-orange-text)', bg: '#fff7ed', border: '#fed7aa' },
                received: { color: 'var(--nv-green)', bg: 'var(--nv-green-bg)', border: 'var(--nv-green-border)' },
                closed:   { color: 'var(--nv-blue)', bg: 'var(--nv-blue-bg)', border: 'var(--nv-blue-border)' },
              }
              const fmtAmt = n => '$' + parseFloat(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              const poList = purchaseOrders.filter(po =>
                (!filterPoJob || po.job_id === filterPoJob) &&
                (!filterPoStatus || po.status === filterPoStatus)
              )
              const totalAmt = poList.reduce((sum, po) => sum + parseFloat(po.amount || 0), 0)
              const openAttachment = path => openFile(async () => {
                const r = await fetchJson(authFetch, `/api/purchase-orders?sign=${encodeURIComponent(path)}`)
                if (!r.ok || !r.data?.signedUrl) { alert('Could not open attachment: ' + (r.ok ? 'no link returned' : r.error)); return null }
                return r.data.signedUrl
              })
              return (
                <>
                  <div style={s.filterRow}>
                    <select style={s.filterSelect} value={filterPoJob} onChange={e => setFilterPoJob(e.target.value)}>
                      <option value="">All jobs</option>
                      {jobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                    </select>
                    <select style={s.filterSelect} value={filterPoStatus} onChange={e => setFilterPoStatus(e.target.value)}>
                      <option value="">All statuses</option>
                      {PO_STATUSES.map(st => <option key={st} value={st}>{st === 'closed' ? 'Closed (legacy)' : st.charAt(0).toUpperCase() + st.slice(1)}</option>)}
                    </select>
                    <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', alignSelf: 'center' }}>{poList.length} purchase order{poList.length !== 1 ? 's' : ''}</span>
                  </div>

                  {poError && <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '12px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>{poError}</div>}

                  {poLoading && purchaseOrders.length === 0 ? <div style={s.emptyMsg}>Loading...</div> : poList.length === 0 ? <div style={s.emptyMsg}>No purchase orders found.</div> : (
                    <div className="rx-table-scroll" style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <thead>
                          <tr>
                            <th style={s.th}>Job</th>
                            <th style={s.th}>PO</th>
                            <th style={s.th}>Vendor</th>
                            <th style={{ ...s.th, textAlign: 'right' }}>Amount</th>
                            <th style={s.th}>Status</th>
                            <th style={s.th}>Date</th>
                            <th style={s.th}>Attachment</th>
                          </tr>
                        </thead>
                        <tbody>
                          {poList.map(po => {
                            const badge = PO_BADGE[po.status] || PO_BADGE.draft
                            const date = po.issued_date || po.created_at
                            return (
                              <tr key={po.id} style={{ cursor: 'pointer' }} onClick={() => router.push(jobHrefById(po.job_id, jobs, 'po'))}>
                                <td style={s.td}><span style={{ color: 'var(--nv-text-primary)' }}>#{po.jobs?.job_number}</span><br /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{po.jobs?.project_name}</span></td>
                                <td style={s.td}><span style={{ fontWeight: '600', color: 'var(--nv-text-primary)' }}>{po.po_number}</span>{po.description && <><br /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{po.description}</span></>}</td>
                                <td style={s.td}>{po.vendor_name}</td>
                                <td style={{ ...s.td, textAlign: 'right', fontWeight: '600' }}>{fmtAmt(po.amount)}</td>
                                <td style={s.td}><span style={{ padding: '2px 9px', borderRadius: '4px', fontSize: '12px', fontWeight: '600', letterSpacing: '0.25px', textTransform: 'uppercase', color: badge.color, background: badge.bg, border: `1px solid ${badge.border}` }}>{po.status}</span></td>
                                <td style={s.td}>{date ? new Date(po.issued_date ? date + 'T00:00:00' : date).toLocaleDateString() : '—'}</td>
                                <td style={s.td}>
                                  {po.attachment_url
                                    ? <button style={s.btnSm('blue')} onClick={e => { e.stopPropagation(); openAttachment(po.attachment_url) }}>View</button>
                                    : <span style={{ color: 'var(--nv-text-tertiary)' }}>—</span>}
                                </td>
                              </tr>
                            )
                          })}
                          <tr>
                            <td colSpan={3} style={{ ...s.td, fontWeight: '700', color: 'var(--nv-text-secondary)', fontSize: '13px' }}>Total</td>
                            <td style={{ ...s.td, textAlign: 'right', fontWeight: '800', color: 'var(--nv-text-primary)' }}>{fmtAmt(totalAmt)}</td>
                            <td colSpan={3} style={s.td} />
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )
                  })()}
                </>
              )
            })()}

            {/* ── SUB DIRECTORY ── */}
            {activeTab === 'coi' && (() => {
              const dirFiltered = directory.filter(d => {
                const q = dirSearch.toLowerCase()
                if (q && !d.company_name?.toLowerCase().includes(q) && !d.contact_name?.toLowerCase().includes(q) && !d.email?.toLowerCase().includes(q)) return false
                if (filterDirTrade && d.trade !== filterDirTrade) return false
                if (filterDirDocs === 'missing-w9') return !d.w9_url
                if (filterDirDocs === 'missing-coi') { const st = coiStatus(d.coi_expiration); return !d.coi_url || st === 'expired' || st === 'warning' || st === 'none' }
                if (filterDirDocs === 'missing-address') return isBlankAddress(d.address)
                if (filterDirDocs === 'issues') { const st = coiStatus(d.coi_expiration); return !d.w9_url || !d.coi_url || st === 'expired' || st === 'warning' || st === 'none' || isBlankAddress(d.address) }
                return true
              })
              return (
                <>
                  {dirMsg && <div style={{ background: dirMsg.startsWith('✓') ? 'var(--nv-green-bg)' : 'var(--nv-red-bg)', border: `1px solid ${dirMsg.startsWith('✓') ? 'var(--nv-green-border)' : 'var(--nv-red-border)'}`, color: dirMsg.startsWith('✓') ? 'var(--nv-green)' : 'var(--nv-red)', padding: '12px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>{dirMsg}</div>}

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={s.filterRow} style={{ margin: 0, flexWrap: 'wrap', gap: '8px', display: 'flex', alignItems: 'center' }}>
                      <input style={{ ...s.filterSelect, minWidth: '220px', color: 'var(--nv-text-primary)' }} placeholder="Search company, contact, email..." value={dirSearch} onChange={e => setDirSearch(e.target.value)} />
                      <select style={s.filterSelect} value={filterDirTrade} onChange={e => setFilterDirTrade(e.target.value)}>
                        <option value="">All trades</option>
                        {TRADES.map(t => <option key={t} value={t}>{t}</option>)}
                      </select>
                      <select style={s.filterSelect} value={filterDirDocs} onChange={e => setFilterDirDocs(e.target.value)}>
                        <option value="all">All subs</option>
                        <option value="issues">Issues only</option>
                        <option value="missing-w9">Missing W-9</option>
                        <option value="missing-coi">COI missing/expired</option>
                        <option value="missing-address">Missing address</option>
                      </select>
                      <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{dirFiltered.length} sub{dirFiltered.length !== 1 ? 's' : ''}</span>
                    </div>
                    <button style={s.btnSm('orange')} onClick={() => { setShowAddDir(v => !v); setDirMsg('') }}>
                      {showAddDir ? 'Cancel' : '+ Add subcontractor'}
                    </button>
                  </div>

                  {showAddDir && (
                    <div style={s.formBox}>
                      <p style={{ margin: '0 0 1rem', fontSize: '13px', fontWeight: '700', color: 'var(--nv-orange-text)' }}>Add subcontractor</p>
                      <form onSubmit={addDirEntry}>
                        <div style={{ ...s.grid2, marginBottom: '10px' }} className="rx-grid-2">
                          <div><label style={s.label}>Company name *</label><input style={s.input} required value={addDirForm.company_name} onChange={e => setAddDirForm(f => ({ ...f, company_name: e.target.value }))} placeholder="ABC Framing LLC" /></div>
                          <div><label style={s.label}>Contact name</label><input style={s.input} value={addDirForm.contact_name} onChange={e => setAddDirForm(f => ({ ...f, contact_name: e.target.value }))} placeholder="John Smith" /></div>
                        </div>
                        <div style={{ ...s.grid3, marginBottom: '10px' }} className="rx-grid-3">
                          <div><label style={s.label}>Email *</label><input type="email" style={s.input} required value={addDirForm.email} onChange={e => setAddDirForm(f => ({ ...f, email: e.target.value }))} placeholder="john@abcframing.com" /></div>
                          <div><label style={s.label}>Phone</label><input style={s.input} value={addDirForm.phone} onChange={e => setAddDirForm(f => ({ ...f, phone: e.target.value }))} placeholder="555-0100" /></div>
                          <div><label style={s.label}>Address</label><input style={s.input} value={addDirForm.address} onChange={e => setAddDirForm(f => ({ ...f, address: e.target.value }))} placeholder="123 Main St" /></div>
                        </div>
                        <div style={{ ...s.grid3, marginBottom: '10px' }} className="rx-grid-3">
                          <div><label style={s.label}>Trade</label><select style={s.input} value={addDirForm.trade} onChange={e => setAddDirForm(f => ({ ...f, trade: e.target.value }))}><option value="">— Select —</option>{TRADES.map(t => <option key={t} value={t}>{t}</option>)}</select></div>
                          <div><label style={s.label}>License #</label><input style={s.input} value={addDirForm.license_number} onChange={e => setAddDirForm(f => ({ ...f, license_number: e.target.value }))} placeholder="TX-12345" /></div>
                          <div><label style={s.label}>COI expiration</label><input type="date" style={s.input} value={addDirForm.coi_expiration} onChange={e => setAddDirForm(f => ({ ...f, coi_expiration: e.target.value }))} /></div>
                        </div>
                        <div style={{ marginBottom: '1rem' }}>
                          <label style={s.label}>Scope description</label>
                          <textarea style={{ ...s.input, minHeight: '60px', resize: 'vertical' }} value={addDirForm.scope_description} onChange={e => setAddDirForm(f => ({ ...f, scope_description: e.target.value }))} placeholder="General scope of work..." />
                        </div>
                        <button type="submit" style={{ ...s.btn, opacity: savingDir ? 0.6 : 1 }} disabled={savingDir}>{savingDir ? 'Saving...' : 'Add to directory'}</button>
                      </form>
                    </div>
                  )}

                  {dirFiltered.length === 0
                    ? <div style={s.emptyMsg}>No subcontractors found.</div>
                    : dirFiltered.map(d => {
                        const st = coiStatus(d.coi_expiration)
                        const hasW9 = !!d.w9_url
                        const hasCOI = !!d.coi_url
                        const needsW9 = !hasW9
                        // A file with no expiration date is not "on file" either.
                        const needsCOI = !hasCOI || st === 'expired' || st === 'warning' || st === 'none'
                        const w9Key = `${d.id}-w9`
                        const coiKey = `${d.id}-coi`
                        const bothKey = `${d.id}-both`
                        const isExpanded = expandedDirId === d.id
                        return (
                          <div key={d.id} style={{ border: '1px solid var(--nv-border)', borderRadius: '10px', marginBottom: '8px', overflow: 'hidden' }}>
                            {/* Row header */}
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', cursor: 'pointer', background: 'var(--nv-surface-alt)' }}
                              onClick={() => { setExpandedDirId(isExpanded ? null : d.id); setEditingDirId(null) }}>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <span style={{ fontWeight: '700', color: 'var(--nv-text-primary)', fontSize: '14px' }}>{d.company_name}</span>
                                {d.trade && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginLeft: '10px' }}>{d.trade}</span>}
                                {d.contact_name && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginLeft: '10px' }}>{d.contact_name}</span>}
                                {d.email && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginLeft: '10px' }}>{d.email}</span>}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                                {isBlankAddress(d.address) && <span style={{ ...s.badge('warning'), fontSize: '12px' }}>No address</span>}
                                <span style={{ ...s.badge(hasW9 ? 'approved' : 'rejected'), fontSize: '12px' }}>{hasW9 ? 'W-9 ✓' : 'W-9 ✗'}</span>
                                <span style={{ ...s.badge(st === 'active' ? 'approved' : st === 'expired' ? 'rejected' : st === 'warning' ? 'warning' : 'none'), fontSize: '12px' }}>
                                  COI {st === 'active' ? '✓' : st === 'expired' ? 'Exp' : st === 'warning' ? '~30d' : '✗'}
                                </span>
                                <span style={{ color: 'var(--nv-text-secondary)', fontSize: '16px' }}>{isExpanded ? '▲' : '▼'}</span>
                              </div>
                            </div>

                            {/* Expanded detail */}
                            {isExpanded && (
                              <div style={{ padding: '1.25rem', borderTop: '1px solid var(--nv-border)', background: 'var(--nv-surface-alt)' }}>

                                {/* Info / Edit */}
                                {editingDirId !== d.id ? (
                                  <div style={{ marginBottom: '1.25rem' }}>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', marginBottom: '10px' }} className="rx-grid-3">
                                      <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px' }}>Email</div><div style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>{d.email || '—'}</div></div>
                                      <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px' }}>Phone</div><div style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>{d.phone || '—'}</div></div>
                                      <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px' }}>License</div><div style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>{d.license_number || '—'}</div></div>
                                      <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px' }}>Address</div><div style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>{d.address || '—'}</div></div>
                                      <div><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px' }}>COI Expiration</div><div style={{ fontSize: '14px', color: st === 'expired' ? 'var(--nv-red)' : st === 'warning' ? 'var(--nv-orange-text)' : 'var(--nv-text-primary)' }}>{d.coi_expiration ? new Date(d.coi_expiration).toLocaleDateString() : '—'}</div></div>
                                      {d.scope_description && <div style={{ gridColumn: 'span 3' }}><div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '3px' }}>Scope</div><div style={{ fontSize: '14px', color: 'var(--nv-text-primary)', lineHeight: '1.6' }}>{d.scope_description}</div></div>}
                                    </div>
                                    <button style={s.btnSm('orange')} onClick={() => {
                                      setEditingDirId(d.id)
                                      setEditDirForm({
                                        company_name: d.company_name || '', contact_name: d.contact_name || '',
                                        email: d.email || '', phone: d.phone || '', address: d.address || '',
                                        trade: d.trade || '', license_number: d.license_number || '',
                                        coi_expiration: d.coi_expiration ? d.coi_expiration.split('T')[0] : '',
                                        scope_description: d.scope_description || '',
                                      })
                                    }}>Edit info</button>
                                  </div>
                                ) : (
                                  <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', padding: '1rem', marginBottom: '1.25rem' }}>
                                    <p style={{ margin: '0 0 1rem', fontSize: '13px', fontWeight: '700', color: 'var(--nv-orange-text)', letterSpacing: '1px', textTransform: 'uppercase' }}>Editing {d.company_name}</p>
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }} className="rx-grid-2">
                                      <div><label style={s.label}>Company name</label><input style={s.input} value={editDirForm.company_name} onChange={e => setEditDirForm(f => ({ ...f, company_name: e.target.value }))} /></div>
                                      <div><label style={s.label}>Contact name</label><input style={s.input} value={editDirForm.contact_name} onChange={e => setEditDirForm(f => ({ ...f, contact_name: e.target.value }))} /></div>
                                      <div><label style={s.label}>Email</label><input type="email" style={s.input} value={editDirForm.email} onChange={e => setEditDirForm(f => ({ ...f, email: e.target.value }))} /></div>
                                      <div><label style={s.label}>Phone</label><input style={s.input} value={editDirForm.phone} onChange={e => setEditDirForm(f => ({ ...f, phone: e.target.value }))} /></div>
                                      <div><label style={s.label}>Address</label><input style={s.input} value={editDirForm.address} onChange={e => setEditDirForm(f => ({ ...f, address: e.target.value }))} /></div>
                                      <div><label style={s.label}>Trade</label><select style={s.input} value={editDirForm.trade} onChange={e => setEditDirForm(f => ({ ...f, trade: e.target.value }))}><option value="">— Select —</option>{TRADES.map(t => <option key={t} value={t}>{t}</option>)}</select></div>
                                      <div><label style={s.label}>License #</label><input style={s.input} value={editDirForm.license_number} onChange={e => setEditDirForm(f => ({ ...f, license_number: e.target.value }))} /></div>
                                      <div><label style={s.label}>COI expiration</label><input type="date" style={s.input} value={editDirForm.coi_expiration} onChange={e => setEditDirForm(f => ({ ...f, coi_expiration: e.target.value }))} /></div>
                                    </div>
                                    <div style={{ marginBottom: '10px' }}><label style={s.label}>Scope</label><textarea style={{ ...s.input, minHeight: '60px', resize: 'vertical' }} value={editDirForm.scope_description} onChange={e => setEditDirForm(f => ({ ...f, scope_description: e.target.value }))} /></div>
                                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                      <button style={{ ...s.btnSm('green'), opacity: savingDirEdit ? 0.6 : 1 }} disabled={savingDirEdit} onClick={() => saveDirEdit(d.id)}>{savingDirEdit ? 'Saving...' : 'Save changes'}</button>
                                      <button style={s.btnSm('gray')} onClick={() => setEditingDirId(null)}>Cancel</button>
                                    </div>
                                  </div>
                                )}

                                {/* Documents */}
                                <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '1rem', marginBottom: '1rem' }}>
                                  <p style={{ margin: '0 0 12px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)' }}>Documents</p>

                                  {/* W-9 */}
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px', flexWrap: 'wrap' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 14px', background: hasW9 ? 'var(--nv-green-bg)' : 'var(--nv-red-bg)', border: `1px solid ${hasW9 ? 'var(--nv-green-border)' : 'var(--nv-red-border)'}`, borderRadius: '8px', minWidth: '100px' }}>
                                      <span style={{ fontSize: '13px', fontWeight: '700', color: hasW9 ? 'var(--nv-green)' : 'var(--nv-red)' }}>{hasW9 ? '✓' : '✗'} W-9</span>
                                    </div>
                                    {hasW9 && (
                                      <>
                                        <button style={s.btnSm('gray')} onClick={() => getDocUrl(d.w9_url)}>View</button>
                                        <button style={s.btnSm('gray')} onClick={() => downloadDoc(d.w9_url, `W9-${d.company_name}.pdf`)}>Download</button>
                                      </>
                                    )}
                                    <label style={{ ...s.btnSm('blue'), cursor: 'pointer', opacity: uploadingW9For === d.id ? 0.6 : 1 }}>
                                      {uploadingW9For === d.id ? 'Uploading...' : hasW9 ? 'Replace W-9' : 'Upload W-9'}
                                      <input type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} disabled={uploadingW9For === d.id}
                                        onChange={e => { if (e.target.files?.[0]) uploadSubDoc(d.id, 'w9', e.target.files[0]); e.target.value = '' }} />
                                    </label>
                                  </div>

                                  {/* COI */}
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 14px', background: hasCOI && st === 'active' ? 'var(--nv-green-bg)' : 'var(--nv-red-bg)', border: `1px solid ${hasCOI && st === 'active' ? 'var(--nv-green-border)' : 'var(--nv-red-border)'}`, borderRadius: '8px', minWidth: '100px' }}>
                                      <span style={{ fontSize: '13px', fontWeight: '700', color: hasCOI && st === 'active' ? 'var(--nv-green)' : st === 'warning' ? 'var(--nv-orange-text)' : 'var(--nv-red)' }}>
                                        {hasCOI && st === 'active' ? '✓' : hasCOI ? '⚠' : '✗'} COI{d.coi_expiration ? ` · ${st === 'expired' ? 'expired ' : ''}${fmtCoiDate(d.coi_expiration)}` : hasCOI ? ' · no expiration date' : ''}
                                      </span>
                                    </div>
                                    {hasCOI && (
                                      <>
                                        <button style={s.btnSm('gray')} onClick={() => getDocUrl(d.coi_url)}>View</button>
                                        <button style={s.btnSm('gray')} onClick={() => downloadDoc(d.coi_url, `COI-${d.company_name}.pdf`)}>Download</button>
                                      </>
                                    )}
                                    <label style={{ ...s.btnSm('blue'), cursor: 'pointer', opacity: uploadingCoiFor === d.id ? 0.6 : 1 }}>
                                      {uploadingCoiFor === d.id ? 'Uploading...' : hasCOI ? 'Replace COI' : 'Upload COI'}
                                      <input type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} disabled={uploadingCoiFor === d.id}
                                        onChange={e => { if (e.target.files?.[0]) setPendingCoi({ dirId: d.id, file: e.target.files[0], exp: '' }); e.target.value = '' }} />
                                    </label>
                                    {pendingCoi?.dirId === d.id && (
                                      <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px', flexWrap: 'wrap', flexBasis: '100%', padding: '10px 12px', background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '8px' }}>
                                        <div style={{ fontSize: '13px', color: 'var(--nv-yellow)', flexBasis: '100%' }}>New COI: <strong>{pendingCoi.file.name}</strong>. Enter the expiration date on this certificate.</div>
                                        <div>
                                          <label style={s.label}>COI expiration *</label>
                                          <input type="date" required style={s.input} value={pendingCoi.exp} onChange={e => setPendingCoi(p => ({ ...p, exp: e.target.value }))} />
                                        </div>
                                        <button style={{ ...s.btnSm('blue'), opacity: !pendingCoi.exp || uploadingCoiFor === d.id ? 0.6 : 1 }} disabled={!pendingCoi.exp || uploadingCoiFor === d.id}
                                          onClick={async () => { if (await uploadSubDoc(d.id, 'coi', pendingCoi.file, pendingCoi.exp)) setPendingCoi(null) }}>
                                          {uploadingCoiFor === d.id ? 'Uploading...' : 'Save COI'}
                                        </button>
                                        <button style={s.btnSm('gray')} disabled={uploadingCoiFor === d.id} onClick={() => setPendingCoi(null)}>Cancel</button>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                {/* Request buttons */}
                                {d.email && (needsW9 || needsCOI) && (
                                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '1rem' }}>
                                    <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', alignSelf: 'center' }}>Request via email:</span>
                                    {needsW9 && !docRequestSent[w9Key] && (
                                      <button style={{ ...s.btnSm('blue'), opacity: requestingDoc === w9Key ? 0.6 : 1 }} disabled={requestingDoc === w9Key} onClick={() => sendDocRequest(d.id, 'w9')}>
                                        {requestingDoc === w9Key ? '...' : 'Request W-9'}
                                      </button>
                                    )}
                                    {needsCOI && !docRequestSent[coiKey] && !docRequestSent[bothKey] && (
                                      <button style={{ ...s.btnSm('blue'), opacity: requestingDoc === coiKey ? 0.6 : 1 }} disabled={requestingDoc === coiKey} onClick={() => sendDocRequest(d.id, 'coi')}>
                                        {requestingDoc === coiKey ? '...' : 'Request COI'}
                                      </button>
                                    )}
                                    {needsW9 && needsCOI && !docRequestSent[bothKey] && (
                                      <button style={{ ...s.btnSm('orange'), opacity: requestingDoc === bothKey ? 0.6 : 1 }} disabled={requestingDoc === bothKey} onClick={() => sendDocRequest(d.id, 'both')}>
                                        {requestingDoc === bothKey ? '...' : 'Request Both'}
                                      </button>
                                    )}
                                    {(docRequestSent[w9Key] || docRequestSent[coiKey] || docRequestSent[bothKey]) && (
                                      <span style={{ fontSize: '13px', color: 'var(--nv-green)', alignSelf: 'center' }}>✓ Request sent</span>
                                    )}
                                  </div>
                                )}

                                {/* Portal access */}
                                {d.email && (
                                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>Portal access:</span>
                                    {inviteSentFor[d.id] ? (
                                      <span style={{ fontSize: '13px', color: 'var(--nv-green)' }}>
                                        ✓ {inviteSentFor[d.id] === 'reset' ? 'Password reset sent' : 'Invite sent'} to {d.email}
                                      </span>
                                    ) : (
                                      <button
                                        style={{ ...s.btnSm('blue'), opacity: invitingSubFor === d.id ? 0.6 : 1 }}
                                        disabled={invitingSubFor === d.id}
                                        onClick={() => inviteSub(d.id)}
                                      >{invitingSubFor === d.id ? 'Sending...' : 'Invite to portal'}</button>
                                    )}
                                  </div>
                                )}
                                {/* Team members */}
                                {(() => {
                                  const company = companiesData.find(c => c.name === d.company_name)
                                  const members = company ? subProfiles.filter(p => p.company_id === company.id) : []
                                  const isInviting = teamInviteLoading === d.id
                                  const invResult = teamInviteResult[d.id]
                                  return (
                                    <div style={{ border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '1rem', marginBottom: '1rem' }}>
                                      <p style={{ margin: '0 0 10px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Team members ({members.length})</p>
                                      {members.length === 0 && <p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '0 0 10px' }}>No users yet — invite someone below.</p>}
                                      {members.map(m => {
                                        const isRegistered = !!m.full_name
                                        return (
                                          <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 0', borderBottom: '1px solid var(--nv-border-dim)' }}>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                              <div style={{ fontSize: '14px', color: isRegistered ? 'var(--nv-text-primary)' : 'var(--nv-text-tertiary)' }}>{m.full_name || m.invite_email || 'Unknown'}</div>
                                              {isRegistered && m.phone && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{m.phone}</div>}
                                              {!isRegistered && m.invite_email && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{m.invite_email}</div>}
                                            </div>
                                            {isRegistered
                                              ? <span style={{ fontSize: '12px', padding: '2px 8px', borderRadius: '99px', background: 'var(--nv-green-bg)', color: 'var(--nv-green)', border: '1px solid var(--nv-green-border)', flexShrink: 0 }}>Registered</span>
                                              : <span style={{ fontSize: '12px', padding: '2px 8px', borderRadius: '99px', background: '#fff7ed', color: 'var(--nv-orange-text)', border: '1px solid #fed7aa', flexShrink: 0 }}>Invite sent</span>
                                            }
                                          </div>
                                        )
                                      })}
                                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '10px' }}>
                                        <input type="email" style={{ ...s.input, flex: 1, padding: '7px 10px', fontSize: '13px' }}
                                          placeholder="Invite additional team member by email…"
                                          value={teamInviteForm[d.id] || ''}
                                          onChange={e => setTeamInviteForm(prev => ({ ...prev, [d.id]: e.target.value }))} />
                                        <button style={{ ...s.btnSm('orange'), opacity: isInviting ? 0.6 : 1 }}
                                          disabled={isInviting || !teamInviteForm[d.id]}
                                          onClick={() => inviteTeamMember(d.id, d.company_name)}>
                                          {isInviting ? '…' : 'Invite'}
                                        </button>
                                        {invResult === 'sent' && <span style={{ fontSize: '13px', color: 'var(--nv-green)' }}>✓ Sent</span>}
                                        {invResult && invResult !== 'sent' && <span style={{ fontSize: '13px', color: 'var(--nv-red)' }}>{invResult}</span>}
                                      </div>
                                    </div>
                                  )
                                })()}
                                <button style={s.btnSm('red')} onClick={() => deleteDirEntry(d.id)}>Delete from directory</button>
                              </div>
                            )}
                          </div>
                        )
                      })
                  }
                </>
              )
            })()}

            {/* ── LIEN WAIVERS ── */}
            {activeTab === 'liens' && (
              <>
                {lienMsg && (
                  <div style={{ background: lienMsg.startsWith('✓') ? 'var(--nv-green-bg)' : 'var(--nv-red-bg)', border: `1px solid ${lienMsg.startsWith('✓') ? 'var(--nv-green-border)' : 'var(--nv-red-border)'}`, color: lienMsg.startsWith('✓') ? 'var(--nv-green)' : 'var(--nv-red)', padding: '12px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>
                    {lienMsg}
                  </div>
                )}
                <div style={s.filterRow}>
                  <select style={s.filterSelect} value={filterLienJob} onChange={e => setFilterLienJob(e.target.value)}>
                    <option value="">All jobs</option>
                    {jobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                  </select>
                  <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Showing approved billing submissions</span>
                </div>

                {lienList.length === 0 ? <div style={s.emptyMsg}>No approved billing submissions found.</div> : (
                  <div className="rx-table-scroll" style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr>
                          <th style={s.th}>Sub</th>
                          <th style={s.th}>Job</th>
                          <th style={s.th}>Amount</th>
                          <th style={s.th}>Period</th>
                          <th style={s.th}>Waiver sent</th>
                          <th style={s.th}>Waiver received</th>
                          <th style={s.th}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lienList.map(sub => (
                          <tr key={sub.id}>
                            <td style={s.td}><span style={{ fontWeight: '600', color: 'var(--nv-text-primary)' }}>{sub.company_name}</span><br /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{sub.sub_email}</span></td>
                            <td style={s.td}>#{sub.jobs?.job_number}<br /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{sub.jobs?.project_name}</span></td>
                            <td style={{ ...s.td, fontWeight: '700', color: 'var(--nv-text-primary)' }}>${parseFloat(sub.amount_billed || 0).toLocaleString()}</td>
                            <td style={s.td}>{sub.billing_period ? new Date(sub.billing_period).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '—'}</td>
                            <td style={s.td}>
                              {sub.lien_waiver_sent_at
                                ? <span style={{ color: 'var(--nv-green)', fontSize: '13px' }}>✓ {new Date(sub.lien_waiver_sent_at).toLocaleDateString()}</span>
                                : <span style={{ color: 'var(--nv-text-secondary)', fontSize: '13px' }}>Not sent</span>}
                            </td>
                            <td style={s.td}>
                              {sub.lien_waiver_received
                                ? <span style={{ color: 'var(--nv-green)', fontSize: '13px' }}>✓ Received{sub.lien_waiver_received_at ? ` ${new Date(sub.lien_waiver_received_at).toLocaleDateString()}` : ''}</span>
                                : <span style={{ color: 'var(--nv-text-secondary)', fontSize: '13px' }}>Pending</span>}
                            </td>
                            <td style={s.td}>
                              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                <button style={s.btnSm('orange')} onClick={() => printLienWaiver(sub)}>Print</button>
                                <button style={{ ...s.btnSm('blue'), opacity: sendingWaiver === sub.id ? 0.6 : 1 }} disabled={sendingWaiver === sub.id} onClick={() => sendLienWaiver(sub)}>{sendingWaiver === sub.id ? '...' : 'Email to sub'}</button>
                                {!sub.lien_waiver_received && <button style={{ ...s.btnSm('green'), opacity: markingReceived === sub.id ? 0.6 : 1 }} disabled={markingReceived === sub.id} onClick={() => markLienReceived(sub.id)}>Mark received</button>}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {/* ── PERMISSIONS ── */}
            {activeTab === 'permissions' && (
              <div>
                <div style={{ marginBottom: '1.5rem' }}>
                  <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Role Permissions</h2>
                  <p style={{ margin: '4px 0 0', fontSize: '14px', color: 'var(--nv-text-secondary)' }}>
                    Current permission settings — read only. Project Managers can edit these from their dashboard.
                  </p>
                </div>
                {permsError && (
                  <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '12px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>
                    {permsError}
                  </div>
                )}
                {permsLoading ? (
                  <div style={{ color: 'var(--nv-text-secondary)', padding: '2rem', textAlign: 'center', fontSize: '14px' }}>Loading permissions…</div>
                ) : !rolePerms ? (
                  <div style={{ color: 'var(--nv-text-secondary)', padding: '2rem', textAlign: 'center', fontSize: '14px' }}>Could not load permissions.</div>
                ) : (
                  <div className="rx-table-scroll" style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', minWidth: '820px' }}>
                      <thead>
                        <tr style={{ borderBottom: '2px solid var(--nv-border)' }}>
                          <th style={{ textAlign: 'left', padding: '10px 12px', color: 'var(--nv-text-primary)', fontWeight: '600', width: '220px', position: 'sticky', left: 0, background: 'var(--nv-surface-alt)' }}>Feature</th>
                          {PERM_ROLES.map(r => (
                            <th key={r.key} style={{ textAlign: 'center', padding: '10px 6px', color: 'var(--nv-text-primary)', fontWeight: '600', width: '78px' }}>
                              <div style={{ fontSize: '12px' }}>{r.label}</div>
                            </th>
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
                                <td style={{ padding: '8px 12px', position: 'sticky', left: 0, background: fi % 2 === 0 ? 'var(--nv-surface)' : 'var(--nv-surface-alt)' }}>
                                  <div style={{ fontWeight: '500', color: 'var(--nv-text-primary)', fontSize: '13px' }}>{f.label}</div>
                                  <div style={{ fontSize: '12px', color: 'var(--nv-text-tertiary)', marginTop: '1px' }}>{f.desc}</div>
                                </td>
                                {PERM_ROLES.map(r => {
                                  const enabled = !!(rolePerms[r.key]?.[f.key])
                                  return (
                                    <td key={r.key} style={{ textAlign: 'center', padding: '8px 6px' }}>
                                      <div style={{
                                        width: '34px', height: '19px', margin: '0 auto',
                                        background: enabled ? '#bbf7d0' : 'var(--nv-surface-inset)',
                                        borderRadius: '10px', border: `1px solid ${enabled ? '#86efac' : 'var(--nv-border)'}`,
                                        position: 'relative', display: 'inline-block',
                                        cursor: 'default',
                                      }}>
                                        <span style={{
                                          position: 'absolute', top: '2px',
                                          left: enabled ? '15px' : '2px',
                                          width: '13px', height: '13px',
                                          background: enabled ? 'var(--nv-green)' : 'var(--nv-border-strong)',
                                          borderRadius: '50%', display: 'block',
                                        }} />
                                      </div>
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

            {/* ── BOT ACCESS (partners only) ── */}
            {activeTab === 'bots' && isPartner(profile?.id) && <BotAccessPanel />}

      </div>
    </div>
  )
}
