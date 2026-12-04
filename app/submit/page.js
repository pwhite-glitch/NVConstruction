'use client'
import { useState, useEffect, useRef, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import { notifyBidSubmitted } from '../../lib/email'
import { authFetch } from '../../lib/client-fetch'
import { fetchJson, readJsonResponse, jsonInit } from '../../lib/fetch-json'
import { putToSignedUrl } from '../../lib/file-upload-client'
import { addDays, activityOnDay, rangeLabel } from '../../lib/lookahead-dates'
import { openStorageFile } from '../../lib/open-file'
import { openSignedContract, openBidPlan, startSigning, printSubcontract } from '../../lib/portal-openers'
import { isCoLine, contractsWithBaseSov } from '../../lib/sov-lines'
import { addressPartsError, parseAddress, isBlankAddress, ADDRESS_LIMITS } from '../../lib/sub-address'
import { todayCentral, addDaysCentral } from '../../lib/central-date'
import { billingPaymentSummary, billingPaidAmount } from '../../lib/billing-payment'
import { billingDraftKey, LEGACY_BILLING_DRAFT_KEY, restoreBillingDraft, applyDraftPcts, draftToPersist, loadOpenDraws, drawAfterLoad } from '../../lib/billing-draft'
import { signedWaiverTerms, throughLabel, safeSignatureSrc, LEGACY_WAIVER_NOTE } from '../../lib/lien-waiver-terms'
import { escapeHtml } from '../../lib/email'
import MobileTopBar from '../components/MobileTopBar'
import { statusTone, pillStyle, pillClassName } from '../components/statusTones'


const s = {
  // ── Layout ──
  page: { minHeight: '100vh', background: 'var(--nv-page)', display: 'flex' },
  header: { background: 'var(--nv-surface)', borderBottom: '1px solid var(--nv-border)', padding: '0 1.5rem' },
  headerInner: { maxWidth: '760px', margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center', height: '60px' },
  logoRow: { display: 'flex', alignItems: 'center', gap: '10px' },
  logoImg: { width: '32px', height: '32px', objectFit: 'contain' },
  logoName: { fontWeight: '700', fontSize: '14px', color: 'var(--nv-text-primary)', letterSpacing: '0.5px' },
  logoSub: { fontSize: '12px', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase' },
  signOut: { padding: '6px 14px', background: 'transparent', border: '1px solid var(--nv-border)', borderRadius: '6px', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '14px' },
  main: { maxWidth: '760px', margin: '0 auto', padding: '2rem 1.5rem' },

  // ── Cards ──
  card: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '20px 22px', marginBottom: '24px', boxShadow: 'var(--nv-shadow-panel)' },
  cardTitle: { fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)', marginTop: 0, marginBottom: '1.25rem' },

  // ── Forms ──
  label: { display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--nv-text-primary)', marginBottom: '5px' },
  input: { width: '100%', padding: '9px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none' },
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' },

  // ── Buttons ──
  btn: { padding: '10px 24px', background: '#e8590c', color: 'white', border: 'none', borderRadius: '6px', fontSize: '14px', fontWeight: '600', cursor: 'pointer' },

  // ── Alerts ──
  success: { background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', color: 'var(--nv-green)', padding: '12px 16px', borderRadius: '6px', fontSize: '14px', marginBottom: '1.25rem' },
  empty: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '3rem', textAlign: 'center', color: 'var(--nv-text-secondary)', fontSize: '14px' },

  // ── Status badges ──
  // Prompt 127: shared pill map (approved green, pending / submitted amber, rejected red, paid solid green, draft gray).
  badge: (status) => ({
    ...pillStyle(statusTone(status)),
    padding: '2px 10px', fontWeight: '600', letterSpacing: '0.25px', textTransform: 'uppercase',
  }),

  // ── Tabs ──
  tabRow: { display: 'flex', marginBottom: '1.5rem', borderBottom: '1px solid var(--nv-border)', overflowX: 'auto' },
  tab: (active) => ({
    padding: '10px 20px', fontSize: '14px', fontWeight: active ? '600' : '400', cursor: 'pointer', background: 'none', border: 'none',
    color: active ? 'var(--nv-text-primary)' : 'var(--nv-text-secondary)', borderBottom: active ? '2px solid #e8590c' : '2px solid transparent',
    marginBottom: '-1px', whiteSpace: 'nowrap', flexShrink: 0,
  }),

  // ── Contract rows ──
  contractRow: { border: '1px solid var(--nv-border)', borderRadius: '8px', marginBottom: '8px', overflow: 'hidden', background: 'var(--nv-surface)' },
  contractRowHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '13px 16px', cursor: 'pointer', background: 'var(--nv-surface)' },
  contractRowExpanded: { borderTop: '1px solid var(--nv-border-dim)', padding: '1rem 1.25rem', background: 'var(--nv-surface-alt)' },
  coRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: '1px solid var(--nv-border-dim)' },
  coBadge: (status) => ({
    padding: '2px 10px', borderRadius: '4px', fontSize: '12px', fontWeight: '600', letterSpacing: '0.25px', textTransform: 'uppercase',
    background: status === 'approved' ? 'var(--nv-green-bg)' : status === 'rejected' ? 'var(--nv-red-bg)' : '#fff7ed',
    color: status === 'approved' ? 'var(--nv-green)' : status === 'rejected' ? 'var(--nv-red)' : 'var(--nv-orange-text)',
    border: `1px solid ${status === 'approved' ? 'var(--nv-green-border)' : status === 'rejected' ? 'var(--nv-red-border)' : '#fed7aa'}`
  }),

  // ── Stat cards ──
  statRow: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1rem', marginBottom: '1.5rem' },
  statCard: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '1rem', boxShadow: 'var(--nv-shadow-panel)' },
  statLabel: { fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)', letterSpacing: '0.5px', textTransform: 'uppercase', marginBottom: '6px' },
  statValue: (accent) => ({ fontSize: '22px', fontWeight: '700', color: accent || 'var(--nv-text-primary)', margin: 0 }),

  // ── Sidebar — dark charcoal (matches PM nav) ──
  sidebar: { width: '220px', flexShrink: 0, background: '#1a2332', borderRight: '1px solid rgba(0,0,0,0.2)', position: 'sticky', top: 0, height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  sidebarTop: { padding: '1.25rem 1rem 1rem', borderBottom: '1px solid rgba(255,255,255,0.06)' },
  sidebarLogo: { width: '28px', height: '28px', objectFit: 'contain', display: 'block', marginBottom: '8px', filter: 'brightness(0) invert(1)' },
  sidebarBrand: { fontSize: '14px', fontWeight: '700', color: '#fff', letterSpacing: '0.5px', margin: '0 0 1px' },
  sidebarRole: { fontSize: '12px', color: 'rgba(255,255,255,0.65)', letterSpacing: '1.5px', textTransform: 'uppercase', margin: 0 },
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
  content: { flex: 1, minHeight: '100vh', padding: '2rem', overflowX: 'hidden' },
}

const IconCal      = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
const IconDollar   = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
const IconBriefcase= () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
const IconHistory  = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-4.87"/></svg>
const IconBid      = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
const IconDoc      = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>
const IconRfi      = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
const IconMsg      = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
const IconPunch    = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
const IconTeam     = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
const IconGrid     = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
const IconBell     = () => <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>

export default function Submit() {
  const router = useRouter()
  const [user, setUser] = useState(null)
  const [mobileNavOpen, setMobileNavOpen] = useState(false) // phone drawer (layout only)
  const [profile, setProfile] = useState(null)
  const [jobs, setJobs] = useState([])
  const [submissions, setSubmissions] = useState([])
  const [myContracts, setMyContracts] = useState([])
  const [myCOs, setMyCOs] = useState({})
  const [expandedContract, setExpandedContract] = useState(null)
  const [uploadingSignedContract, setUploadingSignedContract] = useState(null)
  const [contractUploadMsg, setContractUploadMsg] = useState({})
  const [form, setForm] = useState({ job_id: '', amount_billed: '', pct_complete: '', work_description: '', billing_period: todayCentral().slice(0, 7), draw_request_id: '', invoice_number: '', invoice_date: '' })
  const [jobDrawRequests, setJobDrawRequests] = useState([])
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [activeTab, setActiveTab] = useState('calendar')
  const [selectedJob, setSelectedJob] = useState(null)
  const [coverUrls, setCoverUrls] = useState({})
  const [jobSearch, setJobSearch] = useState('')
  const [calMonth, setCalMonth] = useState({ year: new Date().getFullYear(), month: new Date().getMonth() })
  const update = (f, v) => setForm(x => ({ ...x, [f]: v }))


  // Bid invitations state
  const [bidInvitations, setBidInvitations] = useState([])
  const [expandedBidInv, setExpandedBidInv] = useState(null)
  const [bidPackageDetails, setBidPackageDetails] = useState({})
  const [bidSubmitForm, setBidSubmitForm] = useState({ amount: '', notes: '' })
  const [submittingBidFor, setSubmittingBidFor] = useState(null)
  const [billingFile, setBillingFile] = useState(null)
  const [bidFile, setBidFile] = useState(null)
  const [dirEntry, setDirEntry] = useState(null)
  const [docsW9File, setDocsW9File] = useState(null)
  const [docsCoiFile, setDocsCoiFile] = useState(null)
  const [docsCoiExpiry, setDocsCoiExpiry] = useState('')
  const [savingDocs, setSavingDocs] = useState(false)
  const [docsSaved, setDocsSaved] = useState(false)
  // Company address on the sub's Directory row (prompt 102): edited as parts.
  const [addrEdit, setAddrEdit] = useState(null)
  const [addrSaving, setAddrSaving] = useState(false)
  const [addrMsg, setAddrMsg] = useState('')
  const [jobSovContracts, setJobSovContracts] = useState([])
  const [sovForm, setSovForm] = useState([])
  const [pendingDraft, setPendingDraft] = useState(null) // { form, sovPct } waiting to be restored
  const [draftRestored, setDraftRestored] = useState(false)
  const [draftChecked, setDraftChecked] = useState(false)
  // True while a restored draft is still loading its job's draws / SOV: nothing is
  // persisted until then, so the saved % per line is never overwritten with {}.
  const [draftHydrating, setDraftHydrating] = useState(false)
  const [draftRestoreError, setDraftRestoreError] = useState('')
  // { jobId, sovPct } restored from storage but not yet applied (SOV/draw load failed).
  const heldDraftPctRef = useRef(null)
  const signingOutRef = useRef(false)
  const [sovRetainageMap, setSovRetainageMap] = useState({})
  const [sovError, setSovError] = useState('')
  const [noContract, setNoContract] = useState(false)
  const [billingLockByJob, setBillingLockByJob] = useState({}) // job_id → 'billing_off' | 'person_cannot_bill'
  const [billingLocked, setBillingLocked] = useState(null)     // lock reason for the selected job, or null
  const [sovDraftLines, setSovDraftLines] = useState([{ description: '', amount: '' }])
  const [savingSov, setSavingSov] = useState(false)
  const [sovSaved, setSovSaved] = useState(false)
  const [rfiSuccess, setRfiSuccess] = useState(false)
  const [rfiError, setRfiError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [docError, setDocError] = useState('')
  const [hasSigned, setHasSigned] = useState(false)
  const [prefillSub, setPrefillSub] = useState(null)
  const [notifications, setNotifications] = useState([])
  const [notifUnread, setNotifUnread] = useState(0)
  const [notifLoaded, setNotifLoaded] = useState(false)
  const memberIdsRef = useRef([])

  // RFI state
  const [rfis, setRfis] = useState([])
  const [rfiForm, setRfiForm] = useState({ job_id: '', description: '', title: '' })
  const [submittingRfi, setSubmittingRfi] = useState(false)
  const [expandedRfiId, setExpandedRfiId] = useState(null)

  // Messages state
  const [jobMessages, setJobMessages] = useState({}) // keyed by job_id
  const [messageDraft, setMessageDraft] = useState({})
  const [sendingMessageFor, setSendingMessageFor] = useState(null)
  const [selectedMessageJob, setSelectedMessageJob] = useState('')

  // Punch list (sub view)
  const [myPunchItems, setMyPunchItems] = useState([])

  // Team state
  const [teamMembers, setTeamMembers] = useState([])
  const [teamCompanyId, setTeamCompanyId] = useState(null)
  const [teamInviteForm, setTeamInviteForm] = useState({ name: '', email: '' })
  const [teamInviting, setTeamInviting] = useState(false)
  const [teamInviteMsg, setTeamInviteMsg] = useState('')

  // Change order approval state
  const [respondingCO, setRespondingCO] = useState(null)
  const [coDisputeReason, setCoDisputeReason] = useState('')
  const [savingCOResponse, setSavingCOResponse] = useState(false)
  const [coResponseMsg, setCoResponseMsg] = useState({})

  // Sub-initiated CO request state
  const [showCORequestFor, setShowCORequestFor] = useState(null)
  const [coRequestForm, setCoRequestForm] = useState({ description: '', amount: '', notes: '' })
  const [submittingCORequest, setSubmittingCORequest] = useState(false)
  const [coRequestMsg, setCoRequestMsg] = useState({})

  // Lien waiver state
  const [lienWaiverSub, setLienWaiverSub] = useState(null)
  const [signerName, setSignerName] = useState('')
  const [savingWaiver, setSavingWaiver] = useState(false)
  const [waiverMsg, setWaiverMsg] = useState('')
  const canvasRef = useRef(null)
  const isDrawing = useRef(false)
  const lastPos = useRef({ x: 0, y: 0 })

  // Signing requests for contracts
  const [mySigningRequests, setMySigningRequests] = useState([])
  const [initiatingSignFor, setInitiatingSignFor] = useState(null)
  const [printingContractFor, setPrintingContractFor] = useState(null)

  // Lookahead state
  const [myLookaheadActivities, setMyLookaheadActivities] = useState([])
  const [myLookaheadLoaded, setMyLookaheadLoaded] = useState(false)

  useEffect(() => {
    async function load() {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { router.push('/login'); return }
      setUser(session.user)
      const { data: prof } = await supabase.from('profiles').select('*').eq('id', session.user.id).single()
      const devRole = localStorage.getItem('nvc_dev_role')
      const subRoles = ['subcontractor', 'sub_pm', 'sub_admin', 'sub_estimator']
      const devIsSubOverride = devRole && subRoles.includes(devRole) && prof?.role === 'principal'
      if (!devIsSubOverride) {
        if (prof?.role === 'principal' || prof?.role === 'pm' || prof?.role === 'apm' || prof?.role === 'admin') { router.push('/dashboard'); return }
        if (prof?.role === 'super') { router.push('/field'); return }
      }
      setProfile(devIsSubOverride ? { ...prof, role: devRole } : prof)
      let mergedJobs
      if (devIsSubOverride) {
        const { data: allJobs } = await supabase.from('jobs').select('id, job_number, project_name, status, pm_email, sub_billing_due, sub_billing_frequency, sub_billing_anchor, sub_billing_start, owner_name, owner_company, location, cover_image_path').eq('status', 'active').order('project_name')
        mergedJobs = allJobs || []
        memberIdsRef.current = [session.user.id]
        setSubmissions([])
      } else {
        // Jobs, per-job billing state and company billing history all come from the
        // server, which applies the company / per-person access rules (lib/sub-access.js).
        const accessRes = await authFetch('/api/sub-portal')
        const access = accessRes.ok ? await accessRes.json() : { jobs: [], submissions: [], member_ids: [session.user.id] }
        mergedJobs = access.jobs || []
        memberIdsRef.current = access.member_ids || [session.user.id]
        setBillingLockByJob(Object.fromEntries(mergedJobs.filter(j => !j.can_bill).map(j => [j.id, j.billing_lock_reason])))
        setSubmissions((access.submissions || []).map(s => ({ ...s, jobs: s.jobs || mergedJobs.find(j => j.id === s.job_id) || null })))
      }
      setJobs(mergedJobs)
      loadCoverUrls(mergedJobs)
      await loadMyPunchItems(session.user.id, mergedJobs)
      await loadMyContracts(session.user.id, prof?.company_id, prof?.company_name)
      const srRes = await fetch(`/api/signing-requests?sub_id=${session.user.id}`)
      if (srRes.ok) { const { data: srData } = await srRes.json(); setMySigningRequests(srData || []) }
      await loadBidInvitations(session.user.email)
      await loadMyRfis()
      const { data: dir } = await supabase.from('sub_directory').select('*').ilike('email', session.user.email).maybeSingle()
      if (dir) { setDirEntry(dir); setDocsCoiExpiry(dir.coi_expiration?.split('T')[0] || '') }
      const teamRes = await authFetch('/api/sub-team')
      if (teamRes.ok) {
        const teamData = await teamRes.json()
        setTeamMembers(teamData.members || [])
        setTeamCompanyId(teamData.company_id || null)
      }
      // Load unread notification count for badge
      try {
        const nRes = await fetch('/api/notifications', { headers: { Authorization: `Bearer ${session.access_token}` } })
        if (nRes.ok) { const nd = await nRes.json(); setNotifUnread(nd.unread || 0) }
      } catch {}
      // Billing draft (this login's own key) is restored by the effect below once
      // jobs, billing locks and the user are in state. The old shared key is dropped.
      try {
        localStorage.removeItem(LEGACY_BILLING_DRAFT_KEY)
        const saved = localStorage.getItem(billingDraftKey(session.user.id))
        const draft = saved ? restoreBillingDraft(saved, mergedJobs) : null
        if (draft) setPendingDraft(draft)
        else if (saved) localStorage.removeItem(billingDraftKey(session.user.id))
      } catch {}
      setDraftChecked(true)
    }
    load()
  }, [router])

  // Restore: form first, then load that job's SOV and re-apply the saved % per line.
  // "Draft restored" shows only once the restore actually finished; a failed draw/SOV
  // load keeps the stored % (heldDraftPctRef) and says so instead.
  useEffect(() => {
    if (!pendingDraft || !user) return
    const { form: f, sovPct } = pendingDraft
    setDraftHydrating(true)
    setPendingDraft(null)
    setForm(prev => ({ ...prev, ...f }))
    const hasPct = sovPct && Object.keys(sovPct).length > 0
    if (f.job_id && hasPct) heldDraftPctRef.current = { jobId: f.job_id, sovPct }
    // Not cancelled on re-run: clearing pendingDraft re-runs this effect, and the
    // hydration must still finish (and end draftHydrating).
    ;(async () => {
      let ok = true
      if (f.job_id) {
        try { ok = await loadJobSov(f.job_id, { sovPct, drawId: f.draw_request_id || '' }) } catch { ok = false }
      }
      if (ok !== false) {
        setDraftRestored(true)
        setDraftRestoreError('')
      } else {
        setDraftRestored(false)
        setDraftRestoreError("Couldn't finish restoring your draft (the job's billing schedule didn't load). Your saved percentages are kept — reselect the job to try again.")
      }
      setDraftHydrating(false)
    })()
  }, [pendingDraft, user])

  // Persist the billing draft (form + per-line %) under this login's key — never while
  // a restore is still hydrating, and never dropping % that could not be applied yet.
  useEffect(() => {
    if (!user?.id || !draftChecked || pendingDraft || signingOutRef.current) return
    const key = billingDraftKey(user.id)
    try {
      const draft = draftToPersist({ form, sovForm, hydrating: draftHydrating, held: heldDraftPctRef.current })
      if (draft) localStorage.setItem(key, JSON.stringify(draft))
    } catch {}
  }, [form, sovForm, user, draftChecked, pendingDraft, draftHydrating])

  function clearBillingDraft() {
    try { if (user?.id) localStorage.removeItem(billingDraftKey(user.id)) } catch {}
    heldDraftPctRef.current = null
    setDraftRestored(false)
    setDraftRestoreError('')
  }

  async function signOutAndClear() {
    signingOutRef.current = true
    clearBillingDraft()
    await supabase.auth.signOut()
    router.push('/login')
  }

  async function loadSubmissions() {
    const res = await authFetch('/api/sub-portal')
    if (!res.ok) return
    const access = await res.json()
    const list = (access.submissions || []).map(s => ({ ...s, jobs: s.jobs || jobs.find(j => j.id === s.job_id) || null }))
    setSubmissions(list)
    return list
  }

  // Prompt 137: through /api/submit-quote (bid_packages is staff-only under RLS, so a
  // browser select returned the invites without their package). The email argument is
  // kept for existing callers; the server matches the signed-in sub.
  async function loadBidInvitations(email) {
    const r = await fetchJson(authFetch, '/api/submit-quote')
    setBidInvitations(r.ok ? (r.data?.invitations || []) : [])
  }

  async function loadMyRfis() {
    const res = await authFetch('/api/rfis')
    if (!res.ok) return
    const { data } = await res.json()
    setRfis(data || [])
  }

  async function submitRfi() {
    if (!rfiForm.job_id || !rfiForm.description || !rfiForm.title) return
    setSubmittingRfi(true)
    setRfiError('')
    let errorMsg = null
    try {
      const res = await authFetch('/api/rfis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_id: rfiForm.job_id, title: rfiForm.title, description: rfiForm.description }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        errorMsg = body.error || `Submission failed (HTTP ${res.status}).`
      }
    } catch (e) {
      errorMsg = `Submission failed: ${e.message}`
    }
    setSubmittingRfi(false)
    if (errorMsg) { setRfiError(errorMsg); return }
    setRfiForm({ job_id: rfiForm.job_id, description: '', title: '' })
    setRfiSuccess(true)
    setTimeout(() => setRfiSuccess(false), 5000)
    await loadMyRfis()
  }

  async function loadMessages(jobId) {
    const res = await fetch(`/api/messages?job_id=${jobId}&sub_id=${user.id}`)
    if (!res.ok) return
    const { messages } = await res.json()
    setJobMessages(prev => ({ ...prev, [jobId]: messages || [] }))
  }

  async function sendMessage(jobId) {
    const msg = messageDraft[jobId]?.trim()
    if (!msg) return
    setSendingMessageFor(jobId)
    const res = await fetch('/api/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_id: jobId, sub_id: user.id, sender_id: user.id, sender_name: profile?.company_name || profile?.full_name || 'Sub', sender_role: 'sub', message: msg }),
    })
    setSendingMessageFor(null)
    if (!res.ok) { alert('Failed to send message. Please try again.'); return }
    setMessageDraft(prev => ({ ...prev, [jobId]: '' }))
    await loadMessages(jobId)
  }

  async function loadCoverUrls(jobList) {
    const withCovers = (jobList || []).filter(j => j.cover_image_path)
    if (withCovers.length === 0) return
    const paths = withCovers.map(j => j.cover_image_path)
    const { data } = await supabase.storage.from('daily-report-photos').createSignedUrls(paths, 7200)
    if (!data) return
    const urls = {}
    withCovers.forEach((j, i) => { if (data[i]?.signedUrl) urls[j.id] = data[i].signedUrl })
    setCoverUrls(urls)
  }

  function selectJob(j) {
    setSelectedJob(j)
    setForm(f => ({ ...f, job_id: j.id }))
    setRfiForm(f => ({ ...f, job_id: j.id }))
    setSelectedMessageJob(j.id)
    setActiveTab('calendar')
    setJobSearch('')
  }

  async function loadMyPunchItems(userId, jobsList) {
    const jobIds = (jobsList || jobs).map(j => j.id)
    if (jobIds.length === 0) { setMyPunchItems([]); return }
    const results = []
    for (const jid of jobIds) {
      const res = await fetch(`/api/punch-list?job_id=${jid}&sub_id=${userId}`)
      if (!res.ok) continue
      const { items } = await res.json()
      results.push(...(items || []))
    }
    setMyPunchItems(results)
  }

  async function uploadDocFile(file, folder) {
    const ext = file.name.split('.').pop()
    const path = `${dirEntry.id}/${folder}-${Date.now()}.${ext}`
    const r = await fetchJson(authFetch, '/api/sub-docs', jsonInit('POST', { action: 'upload-url', path }))
    if (!r.ok || !r.data?.signedUrl) throw new Error(r.ok ? 'Could not get upload URL' : r.error)
    const up = await putToSignedUrl(fetch, r.data.signedUrl, file)
    if (!up.ok) throw new Error(up.error)
    return path
  }

  async function uploadSignedContract(contractId, file) {
    setUploadingSignedContract(contractId)
    setContractUploadMsg(prev => ({ ...prev, [contractId]: null }))
    try {
      const ext = file.name.split('.').pop()
      const path = `contracts/${contractId}/${Date.now()}.${ext}`
      const urlRes = await fetchJson(authFetch, '/api/sub-docs', jsonInit('POST', { action: 'upload-url', path }))
      if (!urlRes.ok || !urlRes.data?.signedUrl) throw new Error(urlRes.ok ? 'Could not get upload URL' : urlRes.error)
      const up = await putToSignedUrl(fetch, urlRes.data.signedUrl, file)
      if (!up.ok) throw new Error(up.error)
      const patchRes = await fetchJson(fetch, '/api/subcontracts', jsonInit('PUT', { id: contractId, signed_contract_url: path }))
      if (!patchRes.ok) throw new Error('The file uploaded, but the document link was not saved: ' + patchRes.error)
      setMyContracts(prev => prev.map(c => c.id === contractId ? { ...c, signed_contract_url: path } : c))
      setContractUploadMsg(prev => ({ ...prev, [contractId]: { type: 'ok', text: 'Signed contract uploaded.' } }))
    } catch (err) {
      setContractUploadMsg(prev => ({ ...prev, [contractId]: { type: 'err', text: err.message } }))
    } finally {
      setUploadingSignedContract(null)
    }
  }

  // Tap-safe: the window is reserved in this click turn, the signed URL is fetched after.
  function viewSignedContract(filePath) {
    return openSignedContract(authFetch, filePath).then(r => { if (!r.ok) alert(r.error) })
  }

  async function saveDocs() {
    if (!dirEntry) return
    setSavingDocs(true)
    let w9_url = dirEntry.w9_url || null
    let coi_url = dirEntry.coi_url || null
    try {
      if (docsW9File) w9_url = await uploadDocFile(docsW9File, 'w9')
      if (docsCoiFile) coi_url = await uploadDocFile(docsCoiFile, 'coi')
    } catch (err) {
      alert('Upload failed: ' + err.message)
      setSavingDocs(false)
      return
    }
    const saveRes = await authFetch('/api/sub-docs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ directory_id: dirEntry.id, w9_url, coi_url, coi_expiration: docsCoiExpiry || null }) })
    setSavingDocs(false)
    if (!saveRes.ok) { setDocError('Save failed. Please try again.'); return }
    setDocError('')
    setDirEntry(prev => ({ ...prev, w9_url, coi_url, coi_expiration: docsCoiExpiry }))
    setDocsW9File(null)
    setDocsCoiFile(null)
    setDocsSaved(true)
    setTimeout(() => setDocsSaved(false), 3000)
  }

  // Separate from saveDocs: sends only the address, so it never touches the documents.
  async function saveCompanyAddress() {
    if (!dirEntry || !addrEdit) return
    const err = addressPartsError(addrEdit)
    if (err) { setAddrMsg(err); return }
    setAddrSaving(true)
    setAddrMsg('')
    try {
      const res = await authFetch('/api/sub-docs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ directory_id: dirEntry.id, address_parts: addrEdit }) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setAddrMsg(j.error || 'Save failed. Please try again.'); return }
      setDirEntry(prev => ({ ...prev, address: j.address }))
      setAddrEdit(null)
    } catch (e) {
      setAddrMsg('Save failed: ' + (e?.message || 'network error'))
    } finally {
      setAddrSaving(false)
    }
  }

  // Prompt 137: plans, the caller's own bid, and the 'invited' → 'viewed' mark all come
  // from /api/submit-quote (live RLS: bid_plans staff-only, no UPDATE on bid_invitations).
  async function loadBidPackageDetail(bidPackageId) {
    const r = await fetchJson(authFetch, `/api/submit-quote?id=${encodeURIComponent(bidPackageId)}`)
    if (!r.ok) return
    setBidPackageDetails(prev => ({ ...prev, [bidPackageId]: { plans: r.data?.plans || [], myBid: r.data?.myBid || null } }))
  }

  // Tap-safe: window reserved in the click turn, signed URL fetched inside the getter.
  function openPlan(storagePath) {
    return openBidPlan(fetch, storagePath).then(r => { if (!r.ok) alert(r.error) })
  }

  async function openBidDoc(storagePath) {
    const { data } = await supabase.storage.from('bid-docs').createSignedUrl(storagePath, 3600)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  function openBillingDoc(storagePath) {
    return openStorageFile(supabase, 'billing-docs', storagePath, 3600)
  }

  async function submitBid(bidPackageId) {
    if (!bidSubmitForm.amount) return
    setSubmittingBidFor(bidPackageId)
    try {
      // Prompt 137: the quote (and the optional estimate upload, to a server-chosen
      // bid-docs path) goes through /api/submit-quote. Live RLS has no INSERT on
      // bid_submissions and no UPDATE on bid_invitations for a sub.
      let doc_url = null
      if (bidFile) {
        const urlRes = await fetchJson(authFetch, '/api/submit-quote', jsonInit('POST', { action: 'upload-url', bid_package_id: bidPackageId, file_name: bidFile.name }))
        if (!urlRes.ok || !urlRes.data?.signedUrl || !urlRes.data?.path) throw new Error(urlRes.ok ? 'Could not get an upload URL for the estimate.' : urlRes.error)
        const up = await putToSignedUrl(fetch, urlRes.data.signedUrl, bidFile)
        if (!up.ok) throw new Error(up.error)
        doc_url = urlRes.data.path
      }
      const r = await fetchJson(authFetch, '/api/submit-quote', jsonInit('POST', {
        action: 'submit',
        bid_package_id: bidPackageId,
        amount: parseFloat(bidSubmitForm.amount),
        notes: bidSubmitForm.notes || null,
        doc_url,
      }))
      if (!r.ok) throw new Error(r.error || 'Could not submit your bid.')
      await notifyBidSubmitted(bidPackageId)
      await loadBidPackageDetail(bidPackageId)
      await loadBidInvitations(user.email)
      setBidSubmitForm({ amount: '', notes: '' })
      setBidFile(null)
      if (r.data?.warning) alert(r.data.warning)
    } catch (err) {
      alert(err?.message || 'Could not submit your bid.')
    } finally {
      setSubmittingBidFor(null)
    }
  }

  async function loadMyContracts(userId, companyId, companyName) {
    const params = new URLSearchParams({ user_id: userId, all: '1' })
    if (companyId) params.set('company_id', companyId)
    if (companyName) params.set('company_name', companyName)
    const res = await fetch(`/api/sub-contracts?${params}`)
    if (!res.ok) { setMyContracts([]); return }
    const { all_contracts } = await res.json()
    setMyContracts(all_contracts || [])
  }

  async function loadMyCOs(subcontractId) {
    const res = await fetch(`/api/sub-co-request?subcontract_id=${subcontractId}&user_id=${user?.id}`)
    if (!res.ok) return
    const { data } = await res.json()
    setMyCOs(prev => ({ ...prev, [subcontractId]: data || [] }))
  }

  function toggleContract(id) {
    if (expandedContract === id) { setExpandedContract(null); return }
    setExpandedContract(id)
    loadMyCOs(id)
  }

  async function refreshSigningRequests() {
    const srRes = await fetch(`/api/signing-requests?sub_id=${user.id}`)
    if (srRes.ok) { const { data: srData } = await srRes.json(); setMySigningRequests(srData || []) }
  }

  // Tap-safe: printSubcontract → openHtml reserves the window synchronously in this
  // click turn (before any await); the signing request and contract HTML are fetched
  // inside the getter and the HTML carries its own print trigger.
  function printContract(subcontractId) {
    setPrintingContractFor(subcontractId)
    return printSubcontract(authFetch, fetch, subcontractId, user.id, refreshSigningRequests)
      .then(r => { if (!r.ok) alert(r.error) })
      .finally(() => setPrintingContractFor(null))
  }

  // Tap-safe: startSigning → openFile reserves the window synchronously; the token is
  // fetched inside the getter and the window only ever goes to /sign?token=<real token>.
  function initiateSign(subcontractId) {
    setInitiatingSignFor(subcontractId)
    return startSigning(authFetch, subcontractId, user.id)
      .then(async r => {
        if (!r.ok) alert(r.error)
        if (r.token) { try { await refreshSigningRequests() } catch {} }
      })
      .finally(() => setInitiatingSignFor(null))
  }

  async function respondCO(co, response) {
    setSavingCOResponse(true)
    const res = await fetch('/api/co-response', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        co_id: co.id,
        response,
        dispute_reason: response === 'disputed' ? coDisputeReason : undefined,
        sub_user_id: user.id,
      }),
    })
    const data = await res.json()
    setSavingCOResponse(false)
    if (data.ok) {
      if (data.warning) alert(data.warning)
      setCoResponseMsg(prev => ({ ...prev, [co.id]: response }))
      setRespondingCO(null)
      setCoDisputeReason('')
      await loadMyCOs(co.subcontract_id)
    } else {
      alert(data.error || 'Failed to submit response')
    }
  }

  async function submitCORequest(e, contractId) {
    e.preventDefault()
    if (!coRequestForm.description.trim() || !coRequestForm.amount) return
    setSubmittingCORequest(true)
    const res = await fetch('/api/sub-co-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subcontract_id: contractId,
        sub_user_id: user.id,
        description: coRequestForm.description,
        amount: coRequestForm.amount,
        notes: coRequestForm.notes,
      }),
    })
    const data = await res.json()
    setSubmittingCORequest(false)
    if (data.ok) {
      setShowCORequestFor(null)
      setCoRequestForm({ description: '', amount: '', notes: '' })
      setCoRequestMsg(prev => ({ ...prev, [contractId]: 'CO request submitted — pending PM approval.' }))
      setTimeout(() => setCoRequestMsg(prev => ({ ...prev, [contractId]: '' })), 5000)
      await loadMyCOs(contractId)
    } else {
      alert(data.error || 'Failed to submit CO request')
    }
  }

  // restore = { sovPct, drawId } when re-opening a saved draft.
  // Returns false when the job's draws or SOV could not be loaded (a restore keeps
  // the stored draft in that case); true otherwise.
  async function loadJobSov(jobId, restore = null) {
    if (!jobId || !user) { setJobSovContracts([]); setSovForm([]); setNoContract(false); setBillingLocked(null); setJobDrawRequests([]); return true }
    // Percentages restored earlier but not yet applied (their SOV load failed) are
    // applied when this job's SOV does load.
    const held = heldDraftPctRef.current
    if (!restore && held && held.jobId === jobId) restore = { sovPct: held.sovPct }
    // Billing not on for the company, or this login isn't allowed to bill — block the form with a clear reason
    if (billingLockByJob[jobId]) { setJobSovContracts([]); setSovForm([]); setSovRetainageMap({}); setNoContract(true); setBillingLocked(billingLockByJob[jobId]); setJobDrawRequests([]); return true }
    setBillingLocked(null)
    // A failed fetch, non-OK status, unparseable body or missing draws list is a
    // failed load: keep the saved draw and the stored draft; never "no open draws".
    const drawLoad = await loadOpenDraws(url => fetch(url), jobId)
    if (!drawLoad.ok) { setJobDrawRequests([]); setSovForm([]); return false }
    const { openDraws } = drawLoad
    setJobDrawRequests(openDraws)
    if (restore && restore.drawId && !drawAfterLoad(restore.drawId, drawLoad)) setForm(f => ({ ...f, draw_request_id: '' }))
    // Contracts + SOV come from the server so every teammate sees the company's contracts,
    // not just the person the contract happens to be linked to.
    const sovRes = await authFetch(`/api/sub-portal/sov?job_id=${jobId}`).catch(() => null)
    const sov = sovRes && sovRes.ok ? await sovRes.json().catch(() => null) : null
    if (!sov) {
      setJobSovContracts([]); setSovForm([]); setSovRetainageMap({}); setNoContract(false)
      setSovError("Couldn't load the schedule of values for this job. Please try again.")
      return false
    }
    if (sov.locked) { setJobSovContracts([]); setSovForm([]); setSovRetainageMap({}); setNoContract(true); setBillingLocked(sov.locked); return }
    const contracts = sov.contracts || []
    if (contracts.length === 0) { setJobSovContracts([]); setSovForm([]); setSovRetainageMap({}); setNoContract(true); setSovDraftLines([{ description: '', amount: '' }]); return }
    setNoContract(false)
    setSovDraftLines([{ description: '', amount: '' }])
    const contractIds = contracts.map(c => c.id)
    const retMap = Object.fromEntries(contracts.map(c => [c.id, parseFloat(c.retainage_pct) || 0]))
    setSovRetainageMap(retMap)
    let lines = sov.lines || []
    // Backfill SOV lines for approved COs missing a row — runs server-side to bypass RLS
    try {
      const backfillRes = await fetch('/api/sov-co-backfill', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subcontract_ids: contractIds }) })
      const { lines: newLines } = await backfillRes.json()
      if (newLines?.length) lines = [...lines, ...newLines.map(l => ({ ...l, pct_prev: 0 }))]
    } catch {}
    // has_sov = base schedule set up. CO lines alone don't count, and a contract's CO lines
    // aren't billable until its base schedule exists.
    const withBase = contractsWithBaseSov(lines)
    setJobSovContracts(contracts.map(c => ({ ...c, has_sov: withBase.has(c.id), co_lines: lines.filter(l => l.subcontract_id === c.id && isCoLine(l)) })))
    setSovError('')
    const freshLines = lines.filter(l => withBase.has(l.subcontract_id)).map(l => ({
      sov_line_id: l.id,
      subcontract_id: l.subcontract_id,
      description: l.description,
      scheduled_value: Number(l.scheduled_value || 0),
      retainage_pct: parseFloat(l.subcontracts?.retainage_pct) || 0,
      contract_description: l.subcontracts?.description || '',
      pct_prev: l.pct_prev || 0,
      pct_this: '',
      amount_this: 0,
    }))
    const restored = restore?.sovPct ? applyDraftPcts(freshLines, restore.sovPct) : freshLines
    setSovForm(restored)
    if (held && held.jobId === jobId) heldDraftPctRef.current = null
    if (restore?.sovPct && restored.some(l => l.amount_this > 0)) {
      update('amount_billed', restored.reduce((a, l) => a + (Number(l.amount_this) || 0), 0).toFixed(2))
    }
    return true
  }

  // Creates the SOV for one contract — the first one on this job that doesn't have one yet.
  async function saveSovLines() {
    const target = jobSovContracts.find(c => !c.has_sov)
    const valid = sovDraftLines.filter(l => l.description.trim() && l.amount)
    if (!target || valid.length === 0) return
    setSavingSov(true)
    setSovError('')
    const res = await authFetch('/api/sub-portal/sov', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_id: form.job_id, subcontract_id: target.id, lines: valid }),
    })
    const json = await res.json().catch(() => ({}))
    setSavingSov(false)
    if (!res.ok) { setSovError(json.error || 'Save failed. Please try again.'); if (res.status === 409) await loadJobSov(form.job_id); return }
    await loadJobSov(form.job_id)
    setSovSaved(true)
    setTimeout(() => setSovSaved(false), 5000)
  }


  function printLienWaiver(sub) {
    // Signed: print the amount / through date that was signed (signedWaiverTerms). Unsigned
    // preview: live values. Every text field is escaped; the signature must be an image data URL.
    const esc = escapeHtml
    const signed = !!sub.lien_waiver_signed_at
    const terms = signed ? signedWaiverTerms(sub) : null
    const amt = parseFloat((signed ? terms.amount : sub.amount_billed) || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    const period = signed
      ? throughLabel(terms.through)
      : sub.billing_period
        ? new Date(sub.billing_period + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
        : new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    const legacyNote = signed && terms.legacy ? `<div style="font-size:10px;color:#666;margin-top:4px;">${esc(LEGACY_WAIVER_NOTE)}</div>` : ''
    const sigSrc = safeSignatureSrc(sub.lien_waiver_signature)
    const owner = sub.jobs?.owner_company || sub.jobs?.owner_name || 'Project Owner'
    const signedAt = sub.lien_waiver_signed_at ? new Date(sub.lien_waiver_signed_at).toLocaleDateString() : null
    const w = window.open('', '_blank')
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Lien Waiver</title>
<style>
  body { font-family: Georgia, serif; max-width: 700px; margin: 40px auto; padding: 0 24px; color: #000; }
  h1 { font-size: 16px; text-transform: uppercase; letter-spacing: 2px; margin: 0 0 4px; }
  .sub { font-size: 11px; color: #555; font-style: italic; margin: 0 0 24px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0; border: 1px solid #ccc; margin-bottom: 16px; }
  .cell { padding: 10px 12px; border-bottom: 1px solid #ddd; }
  .cell:nth-child(odd) { border-right: 1px solid #ddd; }
  .cell label { display: block; font-size: 9px; text-transform: uppercase; letter-spacing: 1.5px; color: #888; margin-bottom: 3px; }
  .cell span { font-size: 13px; font-weight: 600; }
  .body { font-size: 12px; line-height: 1.8; color: #333; margin-bottom: 24px; border: 1px solid #ccc; padding: 16px; }
  .sig-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 24px; }
  .sig-line { border-bottom: 1px solid #000; margin-top: 40px; }
  .sig-label { font-size: 9px; text-transform: uppercase; letter-spacing: 1px; color: #888; margin-top: 4px; }
  .sig-img { max-width: 200px; max-height: 60px; margin-top: 4px; }
  @media print { .no-print { display: none; } }
</style></head><body>
<button class="no-print" onclick="window.print()" style="margin-bottom:24px;padding:10px 20px;background:#000;color:#fff;border:none;cursor:pointer;font-size:13px;">Print / Save as PDF</button>
<p style="text-align:center;font-size:10px;letter-spacing:3px;text-transform:uppercase;color:#888;margin-bottom:8px;">Conditional Waiver and Release on Progress Payment</p>
<h1 style="text-align:center;">Lien Waiver</h1>
<p class="sub" style="text-align:center;">Effective upon receipt of payment in good funds</p>
<div class="grid">
  <div class="cell"><label>Claimant (Subcontractor)</label><span>${esc(sub.company_name || '')}</span></div>
  <div class="cell"><label>Hiring Party</label><span>NV Construction</span></div>
  <div class="cell"><label>Project</label><span>#${esc(sub.jobs?.job_number)} — ${esc(sub.jobs?.project_name)}</span></div>
  <div class="cell"><label>Owner</label><span>${esc(owner)}</span></div>
  <div class="cell"><label>Conditional Payment Amount</label><span style="font-size:16px;font-weight:800;">${esc(amt)}</span>${legacyNote}</div>
  <div class="cell"><label>Through Date</label><span>${esc(period)}</span></div>
</div>
<div class="body">
  <strong>Conditional Waiver and Release.</strong> This document, when signed, conditionally waives and releases any mechanic's lien, stop payment notice, or payment bond right the Claimant has for labor, services, equipment, or material furnished through the Through Date on the Project. The rights are waived and released only to the extent of the Conditional Payment Amount actually received in good funds, and this waiver is conditioned on receipt of such payment. Claimant retains all rights for amounts not covered by this payment.
</div>
<div class="sig-grid">
  <div>
    <p style="font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#888;margin:0 0 6px;">Authorized Signature</p>
    ${sigSrc ? `<img src="${esc(sigSrc)}" class="sig-img" />` : '<div class="sig-line"></div>'}
    <div class="sig-label">Signature</div>
  </div>
  <div>
    <p style="font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#888;margin:0 0 6px;">Printed Name &amp; Title</p>
    ${sub.lien_waiver_signer_name ? `<p style="margin:4px 0;font-size:14px;font-weight:600;">${esc(sub.lien_waiver_signer_name)}</p>` : '<div class="sig-line"></div>'}
    <div class="sig-label">Name / Title</div>
  </div>
  <div>
    <p style="font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#888;margin:0 0 6px;">Date Signed</p>
    <p style="margin:4px 0;font-size:13px;">${esc(signedAt || '_________________')}</p>
    <div class="sig-label">Date</div>
  </div>
  <div>
    <p style="font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#888;margin:0 0 6px;">Company</p>
    <p style="margin:4px 0;font-size:13px;">${esc(sub.company_name || '_________________')}</p>
    <div class="sig-label">Company Name</div>
  </div>
</div>
</body></html>`)
    w.document.close()
  }

  async function submitLienWaiver() {
    if (!signerName.trim()) return
    if (!hasSigned) { setWaiverMsg('Please draw your signature above before submitting.'); return }
    const canvas = canvasRef.current
    let signature = null
    if (canvas) {
      const offscreen = document.createElement('canvas')
      offscreen.width = canvas.width
      offscreen.height = canvas.height
      const ctx = offscreen.getContext('2d')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, offscreen.width, offscreen.height)
      ctx.drawImage(canvas, 0, 0)
      signature = offscreen.toDataURL('image/png')
    }
    setSavingWaiver(true)
    let res, parsed
    try {
      res = await fetch('/api/lien-waiver-sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // What the sub was shown: the server refuses (409) if the billing changed since.
        body: JSON.stringify({ submission_id: lienWaiverSub.id, signer_name: signerName.trim(), signature, expected_amount: lienWaiverSub.amount_billed, expected_period: lienWaiverSub.billing_period || null }),
      })
      parsed = await readJsonResponse(res)
    } catch {
      setWaiverMsg('Error: could not reach the server. Check your connection and try again.')
      setSavingWaiver(false)
      return
    }
    const result = parsed.ok ? (parsed.data || {}) : { ...(parsed.data && typeof parsed.data === 'object' ? parsed.data : {}), error: parsed.error }
    if (res.status === 409) {
      // Reload, and show the billing as it is now (or close if there is nothing left to sign).
      const list = await loadSubmissions()
      const fresh = (list || []).find(x => x.id === lienWaiverSub.id)
      if (fresh && fresh.status === 'approved' && !fresh.lien_waiver_signed_at) setLienWaiverSub(fresh)
      else setLienWaiverSub(null)
      setWaiverMsg((result.error || 'This billing was changed. Reload and review it before signing.') + ' The billing has been reloaded — review the amount shown and sign again.')
    }
    else if (!parsed.ok) { setWaiverMsg('Error: ' + result.error) }
    else {
      setLienWaiverSub(null)
      setSignerName('')
      setWaiverMsg('')
      await loadSubmissions()
    }
    setSavingWaiver(false)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (noContract) return
    if (sovForm.length > 0) {
      const overBilled = sovForm.filter(l => (l.pct_prev || 0) + (parseFloat(l.pct_this) || 0) > 100)
      if (overBilled.length > 0) {
        setSovError(`Over-billing on: ${overBilled.map(l => l.description).join(', ')}. Cumulative % would exceed 100%.`)
        return
      }
      if (sovForm.some(l => (parseFloat(l.pct_this) || 0) < 0 || (Number(l.amount_this) || 0) < 0)) {
        setSovError('Line % and amount can’t be negative.')
        return
      }
      if (!sovForm.some(l => (Number(l.amount_this) || 0) > 0)) {
        setSovError('Fill in at least one schedule-of-values line. The amount billed comes from your lines.')
        return
      }
    }
    setSovError('')
    if (!form.invoice_number?.trim()) {
      setSubmitError('Please enter your invoice number before submitting.')
      return
    }
    if (!billingFile) {
      setSubmitError('Please attach your invoice PDF. An invoice is required to process payment.')
      return
    }
    if (billingFile.type !== 'application/pdf') {
      setSubmitError('Only PDF files are accepted. Please attach a PDF invoice.')
      return
    }
    setLoading(true)
    const path = `${user.id}/${Date.now()}-${billingFile.name}`
    let upErr = null
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, 1200 * attempt))
      const { error: e } = await supabase.storage.from('billing-docs').upload(path, billingFile)
      upErr = e
      if (!upErr) break
    }
    if (upErr) {
      setSubmitError('Failed to upload your invoice after 3 attempts. Check your connection and try again.')
      setLoading(false)
      return
    }
    const doc_url = path
    // Server checks access, billing on, and over-billing, and computes retainage from the SOV lines
    const parsed = await fetchJson(authFetch, '/api/sub-portal/billing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        job_id: form.job_id,
        // With a schedule the amount is the sum of the lines (the server rejects anything else)
        amount_billed: sovForm.length > 0 ? sovForm.reduce((a, l) => a + (Number(l.amount_this) || 0), 0).toFixed(2) : form.amount_billed,
        pct_complete: form.pct_complete,
        work_description: form.work_description,
        invoice_number: form.invoice_number.trim(),
        invoice_date: form.invoice_date || null,
        billing_period: form.billing_period || null,
        draw_request_id: form.draw_request_id || null,
        doc_url,
        sov_lines: sovForm.filter(l => l.amount_this > 0).map(l => ({ sov_line_id: l.sov_line_id, amount: l.amount_this, pct_this_period: parseFloat(l.pct_this) || 0 })),
      }),
    })
    // Status + Content-Type first: a non-JSON / failed reply is an error, never a success.
    const result = parsed.ok ? (parsed.data || {}) : { ...(parsed.data && typeof parsed.data === 'object' ? parsed.data : {}), error: parsed.error }
    if (!parsed.ok) {
      setSubmitError(result.error || 'Submission failed. Please try again.')
      setLoading(false)
      return
    }
    // The PM's "billing submitted" email is sent by /api/sub-portal/billing
    setSubmitError(result.warning || '')
    clearBillingDraft()
    setSuccess(true)
    setPrefillSub(null)
    setForm({ job_id: '', amount_billed: '', pct_complete: '', work_description: '', billing_period: todayCentral().slice(0, 7), draw_request_id: '', invoice_number: '', invoice_date: '' })
    setSovForm([])
    setJobSovContracts([])
    setSovRetainageMap({})
    setJobDrawRequests([])
    setBillingFile(null)
    await loadSubmissions()
    setLoading(false)
  }

  function startResubmit(sub) {
    setPrefillSub(sub)
    setSuccess(false)
    setSubmitError('')
    setSovError('')
    setForm({
      job_id:           sub.job_id || '',
      amount_billed:    sub.amount_billed?.toString() || '',
      pct_complete:     sub.pct_complete?.toString() || '',
      work_description: sub.work_description || '',
      billing_period:   sub.billing_period
        ? sub.billing_period.slice(0, 7)
        : todayCentral().slice(0, 7),
      draw_request_id:  sub.draw_request_id || '',
      invoice_number:   sub.invoice_number || '',
      invoice_date:     sub.invoice_date || '',
    })
    if (sub.job_id) loadJobSov(sub.job_id)
    setActiveTab('billing')
  }

  async function sendTeamInvite(e) {
    e.preventDefault()
    if (!teamInviteForm.email.trim() || !teamCompanyId) return
    setTeamInviting(true)
    setTeamInviteMsg('')
    const res = await authFetch('/api/invite-team-member', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inviter_id: user?.id, company_id: teamCompanyId, email: teamInviteForm.email.trim(), full_name: teamInviteForm.name.trim() || undefined }),
    })
    const data = await res.json()
    if (data.ok) {
      setTeamInviteMsg('Invite sent to ' + teamInviteForm.email.trim())
      setTeamInviteForm({ name: '', email: '' })
      const teamRes = await authFetch('/api/sub-team')
      if (teamRes.ok) { const d = await teamRes.json(); setTeamMembers(d.members || []) }
    } else {
      setTeamInviteMsg('Error: ' + (data.error || 'Failed to send'))
    }
    setTeamInviting(false)
  }

  const totalContractValue = myContracts.reduce((a, c) => a + Number(c.contract_value || 0), 0)
  const totalRevised = myContracts.reduce((a, c) => a + Number(c.adjusted_contract_value || 0), 0)
  const totalApprovedBilling = submissions.filter(sub => sub.status === 'approved').reduce((a, sub) => a + (sub.amount_billed || 0), 0)

  const pendingBids = bidInvitations.filter(inv =>
    inv.bid_packages?.status === 'open' &&
    !inv.bid_submissions?.some(s => s.sub_id === user?.id || s.company_id === profile?.company_id)
  ).length
  const openRfis = rfis.filter(r => r.status === 'open').length
  const openPunch = myPunchItems.filter(p => p.status === 'open').length

  async function loadMyLookahead() {
    if (!user) return
    const today = todayCentral()
    const twoWeeks = addDaysCentral(14)
    const res = await fetch(`/api/lookahead-activities?sub_user_id=${user.id}&from=${today}&to=${twoWeeks}`)
    if (!res.ok) return
    const { data } = await res.json()
    setMyLookaheadActivities(data || [])
    setMyLookaheadLoaded(true)
  }

  useEffect(() => {
    if (activeTab === 'upcoming' && user && !myLookaheadLoaded) loadMyLookahead()
    if (activeTab === 'notifications' && user && !notifLoaded) loadNotifications()
  }, [activeTab, user])

  async function loadNotifications() {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch('/api/notifications', { headers: { Authorization: `Bearer ${session.access_token}` } })
      const data = await res.json()
      setNotifications(data.notifications || [])
      setNotifUnread(data.unread || 0)
      setNotifLoaded(true)
    } catch {}
  }

  async function markNotifRead(id) {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return
    await fetch('/api/notifications', { method: 'PATCH', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read_at: new Date().toISOString() } : n))
    setNotifUnread(prev => Math.max(0, prev - 1))
  }

  async function markAllNotifRead() {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return
    await fetch('/api/notifications', { method: 'PATCH', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ mark_all_read: true }) })
    setNotifications(prev => prev.map(n => ({ ...n, read_at: n.read_at || new Date().toISOString() })))
    setNotifUnread(0)
  }

  if (!profile) return null

  if (!selectedJob) return (
    <div style={{ minHeight: '100vh', background: 'var(--nv-page)' }}>
      <header className="rx-safe-top" style={{ background: 'var(--nv-surface)', borderBottom: '1px solid var(--nv-border)', padding: '0 1.5rem' }}>
        <div style={{ maxWidth: '960px', margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: '60px', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <img src="/logo.png" alt="NV Construction" style={{ width: '32px', height: '32px', objectFit: 'contain' }} />
            <div>
              <div style={{ fontWeight: '700', fontSize: '14px', color: 'var(--nv-text-primary)', letterSpacing: '0.5px' }}>NV Construction</div>
              <div style={{ fontSize: '12px', color: 'var(--nv-text-tertiary)', letterSpacing: '1px', textTransform: 'uppercase' }}>{profile?.company_name || 'Sub Portal'}</div>
            </div>
          </div>
          <button style={{ padding: '6px 14px', background: 'transparent', border: '1px solid var(--nv-border)', borderRadius: '6px', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '14px' }} onClick={signOutAndClear}>Sign out</button>
        </div>
      </header>
      <main style={{ maxWidth: '960px', margin: '0 auto', padding: '2rem 1.5rem' }}>
        <div style={{ marginBottom: '1.25rem' }}>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: '800', color: 'var(--nv-text-primary)' }}>Your Projects</h2>
        </div>
        {jobs.length > 1 && (
          <input type="search" placeholder="Search projects..." value={jobSearch} onChange={e => setJobSearch(e.target.value)} style={{ width: '100%', padding: '9px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none', marginBottom: '1rem' }} />
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '16px' }}>
          {jobs
            .filter(j => !jobSearch || j.project_name?.toLowerCase().includes(jobSearch.toLowerCase()) || String(j.job_number || '').includes(jobSearch))
            .map(j => (
              <div key={j.id} onClick={() => selectJob(j)} style={{ cursor: 'pointer', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '10px', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                <div style={{ position: 'relative', paddingBottom: '52%', background: 'var(--nv-surface-inset)', overflow: 'hidden' }}>
                  {coverUrls[j.id]
                    ? <img src={coverUrls[j.id]} alt="" loading="lazy" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
                    : <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <span style={{ fontSize: '22px', fontWeight: '800', color: 'var(--nv-text-tertiary)' }}>#{j.job_number}</span>
                      </div>
                  }
                </div>
                <div style={{ padding: '12px 14px' }}>
                  <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '0.5px', marginBottom: '2px' }}>#{j.job_number}</div>
                  <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)', lineHeight: '1.3', marginBottom: '4px' }}>{j.project_name}</div>
                  {j.location && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginBottom: '6px' }}>{j.location}</div>}
                  <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: '600', textTransform: 'capitalize', background: j.status === 'active' ? 'var(--nv-green-bg)' : 'var(--nv-surface-inset)', color: j.status === 'active' ? 'var(--nv-green)' : 'var(--nv-text-secondary)', border: `1px solid ${j.status === 'active' ? 'var(--nv-green-border)' : 'var(--nv-border)'}` }}>{j.status || 'active'}</span>
                </div>
              </div>
            ))
          }
          {jobs.length === 0 && (
            <div style={{ gridColumn: '1/-1', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '3rem', textAlign: 'center', color: 'var(--nv-text-tertiary)', fontSize: '14px' }}>You have not been assigned to any projects yet.<br />Contact NV Construction to get started.</div>
          )}
        </div>
      </main>
    </div>
  )

  const role = profile?.role || 'subcontractor'
  // sub_admin: billing-focused only
  // sub_pm: all except bids (they don't handle estimating)
  // sub_estimator / subcontractor: full access
  const allSubRoles = ['subcontractor', 'sub_pm', 'sub_admin', 'sub_estimator']
  const allNavItems = [
    { tab: 'calendar',   label: 'Calendar',        icon: <IconCal />,       roles: allSubRoles },
    { tab: 'billing',    label: 'Submit Billing',   icon: <IconDollar />,    roles: allSubRoles },
    { tab: 'contracts',  label: 'My Contracts',     icon: <IconBriefcase />, roles: allSubRoles, badge: myContracts.length || null },
    { tab: 'history',    label: 'Billing History',  icon: <IconHistory />,   roles: allSubRoles, badge: submissions.length || null },
    { tab: 'bids',       label: 'Bid Invites',      icon: <IconBid />,       roles: allSubRoles, badge: pendingBids || null },
    { tab: 'docs',       label: 'My Documents',     icon: <IconDoc />,       roles: allSubRoles },
    { tab: 'rfis',       label: 'RFIs',             icon: <IconRfi />,       roles: allSubRoles, badge: openRfis || null },
    { tab: 'messages',   label: 'Messages',         icon: <IconMsg />,       roles: allSubRoles },
    { tab: 'punch',      label: 'Punch List',       icon: <IconPunch />,     roles: allSubRoles, badge: openPunch || null },
    { tab: 'team',       label: 'My Team',          icon: <IconTeam />,      roles: allSubRoles },
    { tab: 'upcoming',      label: 'Upcoming Work',  icon: <IconGrid />,      roles: allSubRoles },
    { tab: 'notifications', label: 'Notifications',  icon: <IconBell />,      roles: allSubRoles, badge: notifUnread || null },
  ]
  const navItems = allNavItems.filter(item => item.roles.includes(role))

  return (
    <div style={s.page} className="rx-app-shell">
      <MobileTopBar title="Sub Portal" open={mobileNavOpen} onToggle={() => setMobileNavOpen(o => !o)} onClose={() => setMobileNavOpen(false)} />
      {/* ── Sidebar ── (off-canvas drawer under 640px; closes when a nav button is tapped) */}
      <nav style={s.sidebar} className={'rx-app-sidebar' + (mobileNavOpen ? ' rx-open' : '')}
        onClick={e => { if (e.target.closest('button')) setMobileNavOpen(false) }}>
        <div style={s.sidebarTop}>
          <img src="/logo.png" alt="NV" style={s.sidebarLogo} />
          <p style={s.sidebarBrand}>NV Construction</p>
          <p style={s.sidebarRole}>{{ sub_estimator: 'Estimator', sub_pm: 'Sub PM', sub_admin: 'Admin' }[role] || 'Sub Portal'}</p>
          <p style={s.sidebarUser}>{profile?.company_name || profile?.full_name}</p>
          {jobs.length > 1 && (
            <button onClick={() => setSelectedJob(null)} style={{ marginTop: '10px', width: '100%', padding: '6px 10px', background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '6px', color: 'rgba(255,255,255,0.65)', cursor: 'pointer', fontSize: '13px', textAlign: 'left' }}>← All projects</button>
          )}
          {selectedJob && (
            <div style={{ marginTop: '8px', padding: '8px 10px', background: 'rgba(232,89,12,0.1)', border: '1px solid rgba(232,89,12,0.2)', borderRadius: '6px' }}>
              <div style={{ fontSize: '12px', color: 'var(--nv-orange-text)', fontWeight: '700', letterSpacing: '0.5px', textTransform: 'uppercase', marginBottom: '2px' }}>Active project</div>
              <div style={{ fontSize: '13px', color: '#fff', fontWeight: '600', lineHeight: '1.3' }}>#{selectedJob.job_number} {selectedJob.project_name}</div>
            </div>
          )}
        </div>
        <div style={s.sidebarNav}>
          {navItems.map(({ tab, label, icon, badge }) => (
            <button key={tab} style={s.navItem(activeTab === tab)} onClick={() => {
              setActiveTab(tab)
              if (tab === 'messages' && jobs.length > 0) {
                if (!selectedMessageJob) { const j = jobs[0]; setSelectedMessageJob(j.id); loadMessages(j.id) }
                else loadMessages(selectedMessageJob)
              }
              if (tab === 'punch' && user) loadMyPunchItems(user.id)
            }}>
              {icon}
              <span style={{ flex: 1 }}>{label}</span>
              {badge ? <span style={s.navBadge}>{badge}</span> : null}
            </button>
          ))}
        </div>
        <div style={s.sidebarBottom}>
          <button style={s.sidebarSignOut} onClick={signOutAndClear}>Sign out</button>
        </div>
      </nav>

      {/* ── Content ── */}
      <div style={s.content} className="rx-page-pad">
        {success && <div style={s.success}>Billing submitted successfully. Your project manager will be notified.</div>}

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

          // Billing submission dots (by submitted_at date)
          const subByDay = {}
          for (const sub of submissions) {
            if (!sub.submitted_at) continue
            const d = new Date(sub.submitted_at)
            if (d.getFullYear() === year && d.getMonth() === month) {
              const day = d.getDate()
              if (!subByDay[day]) subByDay[day] = []
              subByDay[day].push(sub)
            }
          }

          // Recurring billing due dates from jobs
          const dueByDay = {}
          for (const j of jobs) {
            const freq = j.sub_billing_frequency || 'monthly'
            const due = j.sub_billing_due
            if (due === null || due === undefined || due === '') continue
            if (freq === 'monthly') {
              const d = parseInt(due)
              if (d >= 1 && d <= daysInMonth) {
                const start = j.sub_billing_start ? new Date(j.sub_billing_start) : null
                if (!start || start <= new Date(year, month, d)) {
                  if (!dueByDay[d]) dueByDay[d] = []
                  dueByDay[d].push(j)
                }
              }
            } else if (freq === 'weekly') {
              const dow = parseInt(due)
              for (let d = 1; d <= daysInMonth; d++) {
                const cellDate = new Date(year, month, d)
                const start = j.sub_billing_start ? new Date(j.sub_billing_start) : null
                if (cellDate.getDay() === dow && (!start || start <= cellDate)) {
                  if (!dueByDay[d]) dueByDay[d] = []
                  dueByDay[d].push(j)
                }
              }
            }
          }

          // Bid deadlines
          const bidsByDay = {}
          for (const inv of bidInvitations) {
            const due = inv.bid_packages?.due_date
            if (!due) continue
            const d = new Date(due + 'T00:00:00')
            if (d.getFullYear() === year && d.getMonth() === month) {
              const day = d.getDate()
              if (!bidsByDay[day]) bidsByDay[day] = []
              bidsByDay[day].push(inv)
            }
          }

          const today = new Date()
          const isCurrentMonth = today.getFullYear() === year && today.getMonth() === month

          return (
            <div>
              <div style={{ marginBottom: '1.5rem' }}>
                <p style={{ margin: '0 0 2px', fontSize: '20px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>
                  {monthNames[month]} {year}
                </p>
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                  {jobs.length} active job{jobs.length !== 1 ? 's' : ''}
                </p>
              </div>

              {/* Nav + legend */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><div style={{ width: '10px', height: '10px', borderRadius: '2px', background: 'var(--nv-green-border)' }} /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>Billing due</span></div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><div style={{ width: '10px', height: '10px', borderRadius: '2px', background: 'var(--nv-blue-bg)' }} /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>Submitted</span></div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><div style={{ width: '10px', height: '10px', borderRadius: '2px', background: '#e9d5ff' }} /><span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>Bid deadline</span></div>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button style={{ padding: '6px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '6px', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '14px' }} onClick={() => setCalMonth(m => { const d = new Date(m.year, m.month - 1, 1); return { year: d.getFullYear(), month: d.getMonth() } })}>‹</button>
                  <button style={{ padding: '6px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '6px', color: 'var(--nv-orange-text)', cursor: 'pointer', fontSize: '13px', fontWeight: '700' }} onClick={() => setCalMonth({ year: today.getFullYear(), month: today.getMonth() })}>Today</button>
                  <button style={{ padding: '6px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '6px', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '14px' }} onClick={() => setCalMonth(m => { const d = new Date(m.year, m.month + 1, 1); return { year: d.getFullYear(), month: d.getMonth() } })}>›</button>
                </div>
              </div>

              <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', overflow: 'hidden' }}>
                {/* Day headers */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', borderBottom: '1px solid var(--nv-border)' }}>
                  {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => (
                    <div key={d} style={{ textAlign: 'center', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', padding: '10px 0', textTransform: 'uppercase' }}>{d}</div>
                  ))}
                </div>
                {/* Cells */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
                  {cells.map((day, i) => {
                    const subs = day ? (subByDay[day] || []) : []
                    const dues = day ? (dueByDay[day] || []) : []
                    const bids = day ? (bidsByDay[day] || []) : []
                    const isToday = isCurrentMonth && day === today.getDate()
                    const col = i % 7
                    const borderRight = col < 6 ? '1px solid var(--nv-border)' : 'none'
                    const row = Math.floor(i / 7)
                    const totalRows = cells.length / 7
                    const borderBottom = row < totalRows - 1 ? '1px solid var(--nv-border)' : 'none'
                    return (
                      <div key={i} style={{ minHeight: '88px', padding: '6px', borderRight, borderBottom, background: isToday ? 'rgba(232,89,12,0.04)' : 'transparent' }}>
                        {day && (
                          <>
                            <div style={{ fontSize: '13px', fontWeight: isToday ? '800' : '500', color: isToday ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)', marginBottom: '4px' }}>{day}</div>
                            {dues.map((j, idx) => (
                              <div key={`due-${idx}`} style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '4px', padding: '2px 6px', marginBottom: '3px', fontSize: '12px', color: 'var(--nv-green)', lineHeight: '1.3', fontWeight: '600' }}>
                                #{j.job_number} due
                              </div>
                            ))}
                            {subs.map((sub, idx) => (
                              <div key={`sub-${idx}`} style={{ background: 'var(--nv-blue-bg)', border: '1px solid var(--nv-blue-border)', borderRadius: '4px', padding: '2px 6px', marginBottom: '3px', fontSize: '12px', color: 'var(--nv-blue)', lineHeight: '1.3', fontWeight: '600' }}>
                                #{sub.jobs?.job_number} submitted
                              </div>
                            ))}
                            {bids.map((inv, idx) => (
                              <div key={`bid-${idx}`} onClick={() => setActiveTab('bids')} style={{ background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: '4px', padding: '2px 6px', marginBottom: '3px', fontSize: '12px', color: '#7e22ce', lineHeight: '1.3', fontWeight: '600', cursor: 'pointer' }}>
                                Bid due
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Needs attention — rejected submissions */}
              {submissions.filter(s => s.status === 'rejected').length > 0 && (
                <div style={{ marginTop: '1.5rem', background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '10px', padding: '1rem 1.25rem' }}>
                  <p style={{ margin: '0 0 10px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-red)', letterSpacing: '2px', textTransform: 'uppercase' }}>⚠ Needs attention</p>
                  {submissions.filter(s => s.status === 'rejected').map(sub => (
                    <div key={sub.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '9px 0', borderBottom: '1px solid var(--nv-red-border)', gap: '12px', flexWrap: 'wrap' }}>
                      <div>
                        <p style={{ margin: '0 0 2px', fontSize: '14px', color: 'var(--nv-text-primary)', fontWeight: '600' }}>#{sub.jobs?.job_number} — {sub.jobs?.project_name}</p>
                        {sub.rejection_reason && <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-red)', lineHeight: '1.4' }}>{sub.rejection_reason}</p>}
                      </div>
                      <button onClick={() => startResubmit(sub)} style={{ padding: '6px 14px', background: '#e8590c', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}>Fix &amp; Resubmit</button>
                    </div>
                  ))}
                </div>
              )}

              {/* Recent submissions */}
              {submissions.length > 0 && (
                <div style={{ marginTop: '1.5rem', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '10px', padding: '1rem 1.25rem' }}>
                  <p style={{ margin: '0 0 10px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase' }}>Recent submissions</p>
                  {submissions.slice(0, 3).map(sub => (
                    <div key={sub.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--nv-border-dim)', gap: '10px', flexWrap: 'wrap' }}>
                      <div>
                        <p style={{ margin: '0 0 2px', fontSize: '14px', color: 'var(--nv-text-primary)', fontWeight: '600' }}>#{sub.jobs?.job_number} — {sub.jobs?.project_name}</p>
                        <p style={{ margin: 0, fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{new Date(sub.submitted_at).toLocaleDateString()}</p>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-orange-text)' }}>${Number(sub.amount_billed).toLocaleString()}</span>
                        <span style={{ ...pillStyle(statusTone(sub.status)), fontWeight: '700' }} className={pillClassName(statusTone(sub.status))}>{sub.status}</span>
                        {sub.status === 'rejected' && <button onClick={() => startResubmit(sub)} style={{ padding: '3px 10px', background: '#e8590c', color: '#fff', border: 'none', borderRadius: '5px', fontSize: '12px', fontWeight: '700', cursor: 'pointer' }}>Resubmit</button>}
                      </div>
                    </div>
                  ))}
                  <button onClick={() => setActiveTab('history')} style={{ marginTop: '10px', fontSize: '13px', color: 'var(--nv-text-secondary)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>View all history →</button>
                </div>
              )}
            </div>
          )
        })()}

        {/* ── SUBMIT BILLING TAB ── */}
        {activeTab === 'billing' && (
          jobs.length === 0 ? (
            <div style={s.empty}>You have not been assigned to any active jobs yet.<br />Contact NV Construction to get started.</div>
          ) : (
            <div style={s.card}>
              <h2 style={s.cardTitle}>Submit billing</h2>
              {!prefillSub && draftRestoreError && (
                <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '8px', padding: '10px 14px', marginBottom: '1rem', fontSize: '14px', color: 'var(--nv-red)' }}>{draftRestoreError}</div>
              )}
              {!prefillSub && draftRestored && (
                <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '8px', padding: '10px 14px', marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                  <span style={{ fontSize: '14px', color: 'var(--nv-orange-text)', fontWeight: '600' }}>Draft restored — your previous entries have been loaded.</span>
                  <button type="button" onClick={() => { clearBillingDraft(); setForm({ job_id: '', amount_billed: '', pct_complete: '', work_description: '', billing_period: todayCentral().slice(0, 7), draw_request_id: '', invoice_number: '', invoice_date: '' }); loadJobSov('') }} style={{ background: 'none', border: '1px solid #fed7aa', color: 'var(--nv-orange-text)', borderRadius: '6px', padding: '3px 10px', fontSize: '13px', cursor: 'pointer', flexShrink: 0 }}>Clear</button>
                </div>
              )}
              {prefillSub && (
                <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '8px', padding: '12px 16px', marginBottom: '1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                  <div>
                    <p style={{ margin: '0 0 4px', fontSize: '13px', fontWeight: '700', color: 'var(--nv-red)', textTransform: 'uppercase', letterSpacing: '0.8px' }}>Correcting rejected submission</p>
                    <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>
                      #{prefillSub.jobs?.job_number} · Pre-filled from your previous submission. Correct the issues below and resubmit with a new invoice.
                    </p>
                    {prefillSub.rejection_reason && <p style={{ margin: '6px 0 0', fontSize: '14px', color: 'var(--nv-red)', lineHeight: '1.4' }}>Reason: {prefillSub.rejection_reason}</p>}
                  </div>
                  <button type="button" onClick={() => setPrefillSub(null)} style={{ background: 'none', border: '1px solid var(--nv-red-border)', color: 'var(--nv-text-secondary)', borderRadius: '6px', padding: '4px 10px', fontSize: '13px', cursor: 'pointer', flexShrink: 0 }}>Clear</button>
                </div>
              )}
              <form onSubmit={handleSubmit}>
                <div style={{ marginBottom: '1rem' }}>
                  <label style={s.label}>Project</label>
                  <select value={form.job_id} onChange={e => { update('job_id', e.target.value); loadJobSov(e.target.value) }} required style={s.input}>
                    <option value="">Select a project...</option>
                    {jobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}{billingLockByJob[j.id] === 'person_cannot_bill' ? ' (view only)' : billingLockByJob[j.id] ? ' (billing not open yet)' : ''}</option>)}
                  </select>
                </div>
                {sovForm.length > 0 && (
                  <div style={{ marginBottom: '1rem' }}>
                    <label style={s.label}>Schedule of values</label>
                    <div className="rx-table-scroll" style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--nv-border)' }}>
                            <th style={{ textAlign: 'left', padding: '8px 12px', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '700' }}>Line item</th>
                            <th style={{ textAlign: 'right', padding: '8px 12px', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '700' }}>Scheduled</th>
                            <th style={{ textAlign: 'right', padding: '8px 12px', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '700' }}>Ret %</th>
                            <th style={{ textAlign: 'right', padding: '8px 12px', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '700' }}>Prev %</th>
                            <th style={{ textAlign: 'right', padding: '8px 12px', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '700', width: '120px' }}>% This period</th>
                            <th style={{ textAlign: 'right', padding: '8px 12px', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '700' }}>Amount ($)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sovForm.map((line, idx) => {
                            const lineRetHeld = Math.round(line.amount_this * (line.retainage_pct || 0) / 100 * 100) / 100
                            const lineNet = line.amount_this - lineRetHeld
                            const remaining = Math.max(0, 100 - (line.pct_prev || 0))
                            const isOver = (line.pct_prev || 0) + (parseFloat(line.pct_this) || 0) > 100
                            return (
                              <tr key={line.sov_line_id} style={{ borderBottom: '1px solid var(--nv-border-dim)', background: isOver ? 'rgba(255,50,50,0.05)' : 'transparent' }}>
                                <td style={{ padding: '8px 12px', color: 'var(--nv-text-primary)' }}>
                                  {line.description}
                                  {line.contract_description && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginTop: '2px' }}>{line.contract_description}</div>}
                                </td>
                                <td style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--nv-text-secondary)' }}>${line.scheduled_value.toLocaleString()}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'right', color: line.retainage_pct > 0 ? 'var(--nv-yellow)' : 'var(--nv-text-secondary)' }}>
                                  {line.retainage_pct > 0 ? `${line.retainage_pct}%` : '—'}
                                </td>
                                <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                                  {(line.pct_prev || 0) > 0 ? (
                                    <div>
                                      <span style={{ color: 'var(--nv-text-secondary)', fontSize: '14px' }}>{line.pct_prev}%</span>
                                      <div style={{ fontSize: '12px', color: remaining > 0 ? 'var(--nv-text-secondary)' : 'var(--nv-red)', marginTop: '2px' }}>{remaining}% left</div>
                                    </div>
                                  ) : <span style={{ color: 'var(--nv-text-primary)' }}>—</span>}
                                </td>
                                <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                                  <input
                                    type="number" min="0" max={remaining} step="0.01"
                                    value={line.pct_this}
                                    placeholder="0"
                                    onChange={e => {
                                      const pct = parseFloat(e.target.value) || 0
                                      const amt = Math.round(line.scheduled_value * pct / 100 * 100) / 100
                                      const next = sovForm.map((l, i) => i === idx ? { ...l, pct_this: e.target.value, amount_this: amt } : l)
                                      setSovForm(next)
                                      setSovError('')
                                      const total = next.reduce((a, l) => a + l.amount_this, 0)
                                      update('amount_billed', total.toFixed(2))
                                    }}
                                    style={{ ...s.input, width: '80px', padding: '6px 10px', textAlign: 'right', borderColor: isOver ? 'var(--nv-red)' : 'var(--nv-border-strong)' }}
                                  />
                                </td>
                                <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                                  <input
                                    type="number" min="0" max={line.scheduled_value} step="0.01"
                                    value={line.amount_this || ''}
                                    placeholder="0.00"
                                    onChange={e => {
                                      const amt = parseFloat(e.target.value) || 0
                                      // Full precision so scheduled value x % matches the amount to the cent (checked on the server)
                                      const pct = line.scheduled_value > 0 ? Math.round(amt / line.scheduled_value * 100 * 1e8) / 1e8 : 0
                                      const next = sovForm.map((l, i) => i === idx ? { ...l, pct_this: pct.toString(), amount_this: amt } : l)
                                      setSovForm(next)
                                      setSovError('')
                                      const total = next.reduce((a, l) => a + l.amount_this, 0)
                                      update('amount_billed', total.toFixed(2))
                                    }}
                                    style={{ ...s.input, width: '100px', padding: '6px 10px', textAlign: 'right' }}
                                  />
                                  {line.retainage_pct > 0 && line.amount_this > 0 && (
                                    <div style={{ fontSize: '12px', marginTop: '2px' }}>
                                      <span style={{ color: 'var(--nv-yellow)' }}>−${lineRetHeld.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                                      <span style={{ color: 'var(--nv-green)', marginLeft: '6px' }}>=${lineNet.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )
                          })}
                          {(() => {
                            const totalGross = sovForm.reduce((a, l) => a + l.amount_this, 0)
                            const totalRetHeld = Math.round(sovForm.reduce((a, l) => a + l.amount_this * (l.retainage_pct || 0) / 100, 0) * 100) / 100
                            const totalNet = totalGross - totalRetHeld
                            return (
                              <>
                                <tr style={{ background: 'var(--nv-surface-alt)' }}>
                                  <td colSpan={5} style={{ padding: '8px 12px', color: 'var(--nv-text-secondary)', fontSize: '13px', textAlign: 'right', fontWeight: '700' }}>Gross this period:</td>
                                  <td style={{ padding: '8px 12px', textAlign: 'right', color: 'var(--nv-orange-text)', fontWeight: '800', fontSize: '14px' }}>
                                    ${totalGross.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </td>
                                </tr>
                                {totalRetHeld > 0 && (
                                  <>
                                    <tr style={{ background: 'var(--nv-surface-alt)' }}>
                                      <td colSpan={5} style={{ padding: '6px 12px', color: 'var(--nv-yellow)', fontSize: '13px', textAlign: 'right', fontWeight: '700' }}>Retainage held:</td>
                                      <td style={{ padding: '6px 12px', textAlign: 'right', color: 'var(--nv-yellow)', fontWeight: '700' }}>
                                        −${totalRetHeld.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </td>
                                    </tr>
                                    <tr style={{ background: 'var(--nv-surface-alt)' }}>
                                      <td colSpan={5} style={{ padding: '6px 12px', color: 'var(--nv-green)', fontSize: '13px', textAlign: 'right', fontWeight: '700' }}>Net payment due:</td>
                                      <td style={{ padding: '6px 12px', textAlign: 'right', color: 'var(--nv-green)', fontWeight: '800', fontSize: '14px' }}>
                                        ${totalNet.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </td>
                                    </tr>
                                  </>
                                )}
                              </>
                            )
                          })()}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
                {form.job_id && noContract && (
                  <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '14px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>
                    {billingLocked === 'person_cannot_bill'
                      ? 'Your login is set to view-only for billing. A teammate who can bill can submit for your company, or ask NV Construction to allow billing for your login.'
                      : billingLocked
                        ? 'Billing is not open for your company on this project yet. NV Construction will turn it on when your subcontract is ready.'
                        : 'No subcontract on file for your company on this project. Contact NV Construction to have your subcontract issued before submitting billing.'}
                  </div>
                )}

                {/* ── SOV builder: contracts exist but no lines yet ── */}
                {form.job_id && !noContract && jobSovContracts.some(c => !c.has_sov) && (() => {
                  // One contract at a time, so lines are never copied onto every contract on the job
                  const target = jobSovContracts.find(c => !c.has_sov)
                  const contractMax = Number(target.contract_value || 0)
                  const totalDraft = sovDraftLines.reduce((a, l) => a + (parseFloat(l.amount) || 0), 0)
                  const remaining = contractMax - totalDraft
                  const isBalanced = Math.round(totalDraft * 100) === Math.round(contractMax * 100)
                  return (
                    <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '10px', padding: '1.25rem', marginBottom: '1rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem' }}>
                        <div>
                          <p style={{ margin: '0 0 4px', fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>Create your Schedule of Values</p>
                          <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-text-secondary)', lineHeight: '1.6' }}>Break your contract into billing line items. Total must match your {target.co_lines.length ? 'base ' : ''}contract value.</p>
                          {target.co_lines.length > 0 && <p style={{ margin: '6px 0 0', fontSize: '13px', color: 'var(--nv-text-secondary)', lineHeight: '1.6' }}>Approved change orders are already on your schedule as their own lines — don't include them here. You can bill them once this is saved: {target.co_lines.map(l => `${l.description} ($${Number(l.scheduled_value || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })})`).join(', ')}</p>}
                          {jobSovContracts.length > 1 && <p style={{ margin: '6px 0 0', fontSize: '13px', color: 'var(--nv-text-primary)', fontWeight: '600' }}>For contract: {target.description || 'Subcontract'} ({jobSovContracts.filter(c => !c.has_sov).length} of {jobSovContracts.length} contracts still need a schedule)</p>}
                        </div>
                        <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: '16px' }}>
                          <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '2px', letterSpacing: '1px', textTransform: 'uppercase' }}>{target.co_lines.length ? 'Base contract value' : 'Contract value'}</div>
                          <div style={{ fontSize: '22px', fontWeight: '800', color: 'var(--nv-orange-text)' }}>${contractMax.toLocaleString()}</div>
                        </div>
                      </div>

                      {sovDraftLines.map((line, idx) => (
                        <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 130px 32px', gap: '8px', marginBottom: '8px', alignItems: 'center' }}>
                          <input
                            style={s.input}
                            value={line.description}
                            onChange={e => setSovDraftLines(lines => lines.map((l, i) => i === idx ? { ...l, description: e.target.value } : l))}
                            placeholder={`Line item ${idx + 1} (e.g. Mobilization, Rough-in, Finishes...)`}
                          />
                          <input
                            type="number" step="0.01" min="0"
                            style={{ ...s.input, textAlign: 'right' }}
                            value={line.amount}
                            onChange={e => setSovDraftLines(lines => lines.map((l, i) => i === idx ? { ...l, amount: e.target.value } : l))}
                            placeholder="0.00"
                          />
                          {sovDraftLines.length > 1 && (
                            <button
                              type="button"
                              className="nv-del"
                              style={{ padding: '10px', background: 'var(--nv-surface)', color: 'var(--nv-text-secondary)', border: '1px solid var(--nv-border)', borderRadius: '8px', cursor: 'pointer', fontWeight: '700', fontSize: '14px' }}
                              onClick={() => setSovDraftLines(lines => lines.filter((_, i) => i !== idx))}
                            >✕</button>
                          )}
                        </div>
                      ))}

                      <button
                        type="button"
                        style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', background: 'none', border: '1px dashed var(--nv-border-strong)', borderRadius: '8px', padding: '8px 16px', cursor: 'pointer', marginBottom: '1rem', width: '100%' }}
                        onClick={() => setSovDraftLines(lines => [...lines, { description: '', amount: '' }])}
                      >+ Add line item</button>

                      {contractMax > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', padding: '10px 14px', background: 'var(--nv-surface-inset)', border: `1px solid ${isBalanced ? 'var(--nv-green-border)' : remaining < 0 ? 'var(--nv-red-border)' : 'var(--nv-border-strong)'}`, borderRadius: '8px', marginBottom: '1rem' }}>
                          <span style={{ color: 'var(--nv-text-secondary)' }}>Total: <strong style={{ color: 'var(--nv-text-primary)' }}>${totalDraft.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></span>
                          <span style={{ fontWeight: '700', color: isBalanced ? 'var(--nv-green)' : remaining < 0 ? 'var(--nv-red)' : 'var(--nv-orange-text)' }}>
                            {isBalanced ? '✓ Matches contract' : remaining > 0 ? `$${remaining.toLocaleString('en-US', { minimumFractionDigits: 2 })} remaining` : `$${Math.abs(remaining).toLocaleString('en-US', { minimumFractionDigits: 2 })} over contract`}
                          </span>
                        </div>
                      )}

                      <button
                        type="button"
                        style={{ ...s.btn, opacity: (savingSov || !isBalanced || sovDraftLines.every(l => !l.description.trim() || !l.amount)) ? 0.5 : 1 }}
                        disabled={savingSov || !isBalanced || sovDraftLines.every(l => !l.description.trim() || !l.amount)}
                        onClick={saveSovLines}
                      >{savingSov ? 'Saving...' : 'Submit Schedule of Values'}</button>
                    </div>
                  )
                })()}

                {/* ── Billing form: SOV exists ── */}
                {!noContract && sovForm.length > 0 && (
                  <>
                    {sovSaved && <div style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '8px', padding: '12px 16px', fontSize: '14px', color: 'var(--nv-green)', marginBottom: '1rem' }}>✓ Schedule of values saved — fill in the fields below to submit your billing.</div>}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '1rem' }} className="rx-grid-3">
                      <div>
                        <label style={s.label}>Amount billed ($) — from your lines</label>
                        <input type="number" readOnly tabIndex={-1} title="Total of your schedule-of-values lines" style={{ ...s.input, color: 'var(--nv-orange-text)', fontWeight: '700', background: 'var(--nv-surface-alt)', cursor: 'default' }} value={(sovForm.reduce((a, l) => a + (Number(l.amount_this) || 0), 0)).toFixed(2)} placeholder="0.00" />
                      </div>
                      <div><label style={s.label}>% complete on scope</label><input type="number" style={s.input} value={form.pct_complete} onChange={e => update('pct_complete', e.target.value)} placeholder="0" min="0" max="100" /></div>
                      <div>
                        <label style={s.label}>Billing period</label>
                        {jobDrawRequests.length > 0 ? (
                          <select style={s.input} value={form.draw_request_id} onChange={e => update('draw_request_id', e.target.value)} required>
                            <option value="">— Select a draw —</option>
                            {jobDrawRequests.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
                          </select>
                        ) : (
                          <input type="month" style={s.input} value={form.billing_period} onChange={e => update('billing_period', e.target.value)} />
                        )}
                      </div>
                    </div>
                    <div style={{ marginBottom: '1rem' }}>
                      <label style={s.label}>Work description</label>
                      <textarea value={form.work_description} onChange={e => update('work_description', e.target.value)} required rows={4} placeholder="Describe work completed this billing period..." style={{ ...s.input, resize: 'vertical' }} />
                    </div>
                    <div style={{ marginBottom: '1rem' }}>
                      <label style={s.label}>Invoice # <span style={{ color: 'var(--nv-orange-text)' }}>*</span></label>
                      <input style={s.input} value={form.invoice_number} onChange={e => update('invoice_number', e.target.value)} placeholder="e.g. INV-2024-001" />
                      {!form.invoice_number.trim() && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '4px' }}>Required — enter the invoice number from your invoice</div>}
                    </div>
                    <div style={{ marginBottom: '1rem' }}>
                      <label style={s.label}>Invoice date</label>
                      <input type="date" style={s.input} value={form.invoice_date} onChange={e => update('invoice_date', e.target.value)} />
                    </div>
                    <div style={{ marginBottom: '1.5rem' }}>
                      <label style={s.label}>Invoice PDF <span style={{ color: 'var(--nv-orange-text)' }}>*</span></label>
                      <input type="file" accept=".pdf" required onChange={e => setBillingFile(e.target.files[0] || null)} style={{ ...s.input, padding: '8px 14px', cursor: 'pointer', color: 'var(--nv-text-secondary)' }} />
                      {billingFile && <div style={{ fontSize: '13px', color: 'var(--nv-green)', marginTop: '4px' }}>📎 {billingFile.name}</div>}
                      {!billingFile && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '4px' }}>Required — attach your invoice to receive payment</div>}
                    </div>
                    {sovError && <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '12px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>{sovError}</div>}
                    {submitError && <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', padding: '12px 16px', borderRadius: '8px', fontSize: '14px', marginBottom: '1rem' }}>{submitError}</div>}
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button type="submit" disabled={loading} style={{ ...s.btn, opacity: loading ? 0.6 : 1 }}>{loading ? 'Submitting...' : 'Submit billing'}</button>
                    </div>
                  </>
                )}
              </form>
            </div>
          )
        )}

        {/* ── MY CONTRACTS TAB ── */}
        {activeTab === 'contracts' && (
          <>
            {myContracts.length > 0 && (
              <div style={s.statRow} className="rx-stats">
                <div style={s.statCard}>
                  <div style={s.statLabel}>Contract value</div>
                  <div style={s.statValue()}>${totalContractValue.toLocaleString()}</div>
                </div>
                <div style={s.statCard}>
                  <div style={s.statLabel}>Revised total</div>
                  <div style={s.statValue('#e8590c')}>${totalRevised.toLocaleString()}</div>
                </div>
                <div style={s.statCard}>
                  <div style={s.statLabel}>Approved billing</div>
                  <div style={s.statValue('var(--nv-green)')}>${totalApprovedBilling.toLocaleString()}</div>
                </div>
              </div>
            )}

            {myContracts.length === 0 ? (
              <div style={s.empty}>No subcontracts on file yet.<br />Contact NV Construction for details.</div>
            ) : myContracts.map(c => {
              const cos = myCOs[c.id] || []
              const isExpanded = expandedContract === c.id
              return (
                <div key={c.id} style={s.contractRow}>
                  <div style={s.contractRowHeader} onClick={() => toggleContract(c.id)}>
                    <div>
                      <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>
                        #{c.job?.job_number} — {c.job?.project_name}
                      </div>
                      {c.description && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '3px' }}>{c.description}</div>}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '2px' }}>Contract</div>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>${Number(c.contract_value).toLocaleString()}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '2px' }}>COs</div>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: Number(c.approved_change_orders) !== 0 ? 'var(--nv-green)' : 'var(--nv-text-primary)' }}>
                          {Number(c.approved_change_orders) >= 0 ? '+' : ''}${Number(c.approved_change_orders).toLocaleString()}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '2px' }}>Revised</div>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-orange-text)' }}>${Number(c.adjusted_contract_value).toLocaleString()}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '2px' }}>Remaining</div>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: Number(c.remaining_balance) < 0 ? 'var(--nv-red)' : 'var(--nv-text-tertiary)' }}>
                          ${Number(c.remaining_balance).toLocaleString()}
                        </div>
                      </div>
                      {(() => {
                        const sr = mySigningRequests.find(r => r.subcontract_id === c.id)
                        if (sr?.status === 'signed') return (
                          <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-green)', background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '99px', padding: '3px 10px' }}>✓ Signed</span>
                        )
                        if (sr) return (
                          <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-orange-text)', background: '#fff7ed', border: '1px solid #fdba74', borderRadius: '99px', padding: '3px 10px' }}>⏳ Awaiting Signature</span>
                        )
                        return (
                          <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '99px', padding: '3px 10px' }}>Unsigned</span>
                        )
                      })()}
                      <span style={{ color: 'var(--nv-text-secondary)', fontSize: '16px' }}>{isExpanded ? '▲' : '▼'}</span>
                    </div>
                  </div>

                  {isExpanded && (
                    <div style={s.contractRowExpanded}>
                      {(() => {
                        const sr = mySigningRequests.find(r => r.subcontract_id === c.id)
                        return (
                          <div style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                            {sr?.status === 'signed' ? (
                              <span style={{ fontSize: '14px', color: 'var(--nv-green)', fontWeight: '700' }}>
                                ✓ Contract signed{sr.signed_at ? ` on ${new Date(sr.signed_at).toLocaleDateString()}` : ''}
                              </span>
                            ) : sr ? (
                              <>
                                <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Contract pending your signature</span>
                                <a
                                  href={`/sign?token=${sr.token}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ padding: '7px 18px', background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '7px', color: 'var(--nv-green)', fontSize: '13px', fontWeight: '700', textDecoration: 'none' }}
                                >
                                  Sign Contract
                                </a>
                              </>
                            ) : (
                              <>
                                <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>No signature on file</span>
                                <button
                                  onClick={() => initiateSign(c.id)}
                                  disabled={initiatingSignFor === c.id}
                                  style={{ padding: '7px 18px', background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '7px', color: 'var(--nv-green)', fontSize: '13px', fontWeight: '700', cursor: 'pointer', opacity: initiatingSignFor === c.id ? 0.6 : 1 }}
                                >
                                  {initiatingSignFor === c.id ? 'Preparing…' : 'Sign Contract'}
                                </button>
                              </>
                            )}
                            <button
                              onClick={() => printContract(c.id)}
                              disabled={printingContractFor === c.id}
                              style={{ padding: '7px 18px', background: 'var(--nv-blue-bg)', border: '1px solid var(--nv-blue-border)', borderRadius: '7px', color: 'var(--nv-blue)', fontSize: '13px', fontWeight: '700', cursor: 'pointer', opacity: printingContractFor === c.id ? 0.6 : 1 }}
                            >
                              {printingContractFor === c.id ? 'Loading…' : 'Print Contract'}
                            </button>
                          </div>
                        )
                      })()}
                      {c.onedrive_url && (
                        <div style={{ marginBottom: '1rem' }}>
                          <a href={c.onedrive_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: '14px', color: 'var(--nv-blue)' }}>
                            📄 View contract document ↗
                          </a>
                        </div>
                      )}

                      <div style={{ marginBottom: '1.25rem', padding: '14px 16px', background: 'var(--nv-surface-alt)', borderRadius: '10px', border: '1px solid var(--nv-border)' }}>
                        <p style={{ margin: '0 0 10px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Signed Contract</p>
                        {contractUploadMsg[c.id] && (
                          <div style={{ padding: '8px 12px', borderRadius: '6px', marginBottom: '10px', fontSize: '13px', background: contractUploadMsg[c.id].type === 'err' ? 'var(--nv-red-bg)' : 'var(--nv-green-bg)', color: contractUploadMsg[c.id].type === 'err' ? 'var(--nv-red)' : 'var(--nv-green)', border: `1px solid ${contractUploadMsg[c.id].type === 'err' ? 'var(--nv-red-border)' : 'var(--nv-green-border)'}` }}>
                            {contractUploadMsg[c.id].text}
                          </div>
                        )}
                        {c.signed_contract_url ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '14px', color: 'var(--nv-green)' }}>✓ Signed document on file</span>
                            <button onClick={() => viewSignedContract(c.signed_contract_url)} style={{ padding: '6px 14px', background: 'var(--nv-blue-bg)', border: '1px solid var(--nv-blue-border)', borderRadius: '6px', color: 'var(--nv-blue)', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}>
                              View / Download
                            </button>
                            <label style={{ padding: '6px 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', color: 'var(--nv-text-secondary)', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}>
                              Replace
                              <input type="file" accept=".pdf,.doc,.docx,.png,.jpg" style={{ display: 'none' }} onChange={e => e.target.files[0] && uploadSignedContract(c.id, e.target.files[0])} disabled={uploadingSignedContract === c.id} />
                            </label>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>No signed document uploaded yet</span>
                            <label style={{ padding: '7px 16px', background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '6px', color: 'var(--nv-yellow)', fontSize: '13px', fontWeight: '600', cursor: uploadingSignedContract === c.id ? 'not-allowed' : 'pointer', opacity: uploadingSignedContract === c.id ? 0.6 : 1 }}>
                              {uploadingSignedContract === c.id ? 'Uploading…' : '↑ Upload Signed Contract'}
                              <input type="file" accept=".pdf,.doc,.docx,.png,.jpg" style={{ display: 'none' }} onChange={e => e.target.files[0] && uploadSignedContract(c.id, e.target.files[0])} disabled={uploadingSignedContract === c.id} />
                            </label>
                          </div>
                        )}
                      </div>

                      <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', marginTop: 0, marginBottom: '0.75rem' }}>
                        Change orders ({cos.length})
                      </p>
                      {cos.length === 0 ? (
                        <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>No change orders yet.</p>
                      ) : cos.map(co => (
                        <div key={co.id}>
                          <div style={s.coRow}>
                            <div style={{ flex: 1 }}>
                              <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{co.description}</span>
                              <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginLeft: '10px' }}>
                                {co.direction === 'pm_to_sub' ? 'NV → You' : 'Your request'} · {new Date(co.created_at).toLocaleDateString()}
                              </span>
                              {co.direction === 'sub_to_pm' && co.status === 'pending' && (
                                <span style={{ fontSize: '12px', color: 'var(--nv-orange-text)', marginLeft: '8px', fontWeight: '700' }}>⏳ Awaiting PM approval</span>
                              )}
                              {co.direction === 'sub_to_pm' && co.status === 'approved' && (
                                <span style={{ fontSize: '12px', color: 'var(--nv-green)', marginLeft: '8px', fontWeight: '700' }}>✓ Approved — added to your SOV</span>
                              )}
                              {co.dispute_reason && (
                                <div style={{ fontSize: '13px', color: 'var(--nv-red)', marginTop: '4px' }}>Dispute: {co.dispute_reason}</div>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '14px', fontWeight: '700', color: Number(co.amount) >= 0 ? 'var(--nv-green)' : 'var(--nv-red)' }}>
                                {Number(co.amount) >= 0 ? '+' : ''}${Number(co.amount).toLocaleString()}
                              </span>
                              <span style={s.coBadge(co.status)}>{co.status}</span>
                              {co.direction === 'pm_to_sub' && co.status === 'pending' && respondingCO !== co.id && (
                                <>
                                  <button
                                    onClick={() => respondCO(co, 'approved')}
                                    disabled={savingCOResponse}
                                    style={{ padding: '4px 12px', background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '6px', color: 'var(--nv-green)', fontSize: '12px', fontWeight: '700', cursor: 'pointer' }}
                                  >Approve</button>
                                  <button
                                    onClick={() => { setRespondingCO(co.id); setCoDisputeReason('') }}
                                    style={{ padding: '4px 12px', background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '6px', color: 'var(--nv-red)', fontSize: '12px', fontWeight: '700', cursor: 'pointer' }}
                                  >Dispute</button>
                                </>
                              )}
                            </div>
                          </div>
                          {respondingCO === co.id && (
                            <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '8px', padding: '1rem', margin: '4px 0 8px' }}>
                              <p style={{ margin: '0 0 8px', fontSize: '13px', color: 'var(--nv-red)', fontWeight: '700' }}>Dispute reason</p>
                              <textarea
                                value={coDisputeReason}
                                onChange={e => setCoDisputeReason(e.target.value)}
                                placeholder="Describe why you are disputing this change order..."
                                rows={3}
                                style={{ ...s.input, resize: 'vertical', marginBottom: '10px' }}
                              />
                              <div style={{ display: 'flex', gap: '8px' }}>
                                <button
                                  onClick={() => respondCO(co, 'disputed')}
                                  disabled={savingCOResponse || !coDisputeReason.trim()}
                                  style={{ padding: '7px 16px', background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '6px', color: 'var(--nv-red)', fontSize: '13px', fontWeight: '700', cursor: 'pointer', opacity: (!coDisputeReason.trim() || savingCOResponse) ? 0.5 : 1 }}
                                >{savingCOResponse ? 'Submitting...' : 'Submit dispute'}</button>
                                <button
                                  onClick={() => setRespondingCO(null)}
                                  style={{ padding: '7px 16px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', color: 'var(--nv-text-secondary)', fontSize: '13px', fontWeight: '700', cursor: 'pointer' }}
                                >Cancel</button>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}

                      {/* Sub-initiated CO request section */}
                      {coRequestMsg[c.id] && (
                        <div style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '8px', padding: '10px 14px', fontSize: '14px', color: 'var(--nv-green)', marginTop: '1rem' }}>
                          {coRequestMsg[c.id]}
                        </div>
                      )}

                      <div style={{ marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--nv-border)' }}>
                        {showCORequestFor !== c.id ? (
                          <button
                            style={{ padding: '8px 18px', background: '#fff7ed', border: '1px solid #fdba74', borderRadius: '7px', color: 'var(--nv-orange-text)', fontSize: '13px', fontWeight: '700', cursor: 'pointer' }}
                            onClick={() => { setShowCORequestFor(c.id); setCoRequestForm({ description: '', amount: '', notes: '' }) }}
                          >+ Request Change Order</button>
                        ) : (
                          <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', padding: '1rem' }}>
                            <p style={{ margin: '0 0 1rem', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase' }}>New CO Request — Sub → PM</p>
                            <form onSubmit={e => submitCORequest(e, c.id)}>
                              <div style={{ marginBottom: '12px' }}>
                                <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '6px' }}>Description *</label>
                                <input
                                  required
                                  style={s.input}
                                  value={coRequestForm.description}
                                  onChange={e => setCoRequestForm(f => ({ ...f, description: e.target.value }))}
                                  placeholder="Describe the additional scope or change..."
                                />
                              </div>
                              <div style={{ marginBottom: '12px' }}>
                                <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '6px' }}>Amount ($) *</label>
                                <input
                                  required
                                  type="number"
                                  step="0.01"
                                  style={s.input}
                                  value={coRequestForm.amount}
                                  onChange={e => setCoRequestForm(f => ({ ...f, amount: e.target.value }))}
                                  placeholder="Enter positive or negative amount..."
                                />
                              </div>
                              <div style={{ marginBottom: '14px' }}>
                                <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '6px' }}>Supporting notes</label>
                                <textarea
                                  rows={3}
                                  style={{ ...s.input, resize: 'vertical' }}
                                  value={coRequestForm.notes}
                                  onChange={e => setCoRequestForm(f => ({ ...f, notes: e.target.value }))}
                                  placeholder="Justification, reference to RFI, email thread, etc..."
                                />
                              </div>
                              <div style={{ display: 'flex', gap: '8px' }}>
                                <button
                                  type="submit"
                                  disabled={submittingCORequest}
                                  style={{ padding: '9px 20px', background: '#e8590c', border: 'none', borderRadius: '7px', color: 'white', fontSize: '14px', fontWeight: '700', cursor: 'pointer', opacity: submittingCORequest ? 0.6 : 1 }}
                                >{submittingCORequest ? 'Submitting...' : 'Submit Request'}</button>
                                <button
                                  type="button"
                                  onClick={() => setShowCORequestFor(null)}
                                  style={{ padding: '9px 18px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '7px', color: 'var(--nv-text-secondary)', fontSize: '14px', fontWeight: '700', cursor: 'pointer' }}
                                >Cancel</button>
                              </div>
                            </form>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </>
        )}

        {/* ── BILLING HISTORY TAB ── */}
        {activeTab === 'history' && (
          submissions.length === 0 ? (
            <div style={s.empty}>No billing submissions yet.</div>
          ) : (
            <div style={s.card}>
              <h2 style={s.cardTitle}>Billing history</h2>
              {submissions.map(s2 => (
                <div key={s2.id} style={{ padding: '14px 0', borderBottom: '1px solid var(--nv-border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <div>
                      <p style={{ margin: 0, fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>#{s2.jobs?.job_number} — {s2.jobs?.project_name}</p>
                      <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '3px' }}>
                        {new Date(s2.submitted_at).toLocaleDateString()} · {s2.pct_complete ?? '—'}% complete
                        {s2.draw_request_id
                          ? <span style={{ background: '#fff7ed', color: 'var(--nv-orange-text)', padding: '1px 6px', borderRadius: '4px', fontSize: '12px', marginLeft: '6px', fontWeight: '700' }}>Draw #{s2.draw_request_id.slice(-4)}</span>
                          : s2.billing_period && <span style={{ background: 'var(--nv-green-bg)', color: 'var(--nv-green)', padding: '1px 6px', borderRadius: '4px', fontSize: '12px', marginLeft: '6px' }}>{new Date(s2.billing_period + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</span>
                        }
                      </p>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontWeight: '700', fontSize: '15px', color: 'var(--nv-text-primary)' }}>${s2.amount_billed?.toLocaleString()}</div>
                        {s2.retainage_held > 0 && (
                          <div style={{ fontSize: '12px', marginTop: '2px' }}>
                            <span style={{ color: 'var(--nv-yellow)' }}>Ret: ${Number(s2.retainage_held).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                            <span style={{ color: 'var(--nv-green)', marginLeft: '6px' }}>Net: ${(Number(s2.amount_billed) - Number(s2.retainage_held)).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                          </div>
                        )}
                      </div>
                      <span style={s.badge(s2.status)} className={pillClassName(statusTone(s2.status))}>{s2.status}</span>
                      {s2.status === 'approved' && (
                        <button
                          onClick={() => printLienWaiver(s2)}
                          style={{ padding: '5px 12px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '700', cursor: 'pointer', letterSpacing: '0.5px' }}
                        >🖨 Print Waiver</button>
                      )}
                      {s2.status === 'approved' && !s2.lien_waiver_signed_at && (
                        <button
                          onClick={() => { setLienWaiverSub(s2); setSignerName(profile?.full_name || ''); setHasSigned(false) }}
                          style={{ padding: '5px 12px', background: '#fff7ed', border: '1px solid #fdba74', borderRadius: '6px', color: 'var(--nv-orange-text)', fontSize: '12px', fontWeight: '700', cursor: 'pointer', letterSpacing: '0.5px' }}
                        >✍ Sign Waiver</button>
                      )}
                      {s2.lien_waiver_signed_at && (
                        <span style={{ fontSize: '12px', color: 'var(--nv-green)', fontWeight: '700' }}>✓ Signed {new Date(s2.lien_waiver_signed_at).toLocaleDateString()}</span>
                      )}
                    </div>
                  </div>
                  {s2.status === 'rejected' && (
                    <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '6px', padding: '10px 14px', marginTop: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                      <div style={{ flex: 1 }}>
                        <p style={{ margin: 0, fontSize: '12px', color: 'var(--nv-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.8px', fontWeight: '700', marginBottom: '4px' }}>Rejection reason</p>
                        <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-red)', lineHeight: '1.5' }}>{s2.rejection_reason || 'No reason provided.'}</p>
                      </div>
                      <button onClick={() => startResubmit(s2)} style={{ padding: '7px 16px', background: '#e8590c', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', flexShrink: 0, whiteSpace: 'nowrap' }}>Fix &amp; Resubmit →</button>
                    </div>
                  )}
                  {!s2.paid_at && billingPaymentSummary(s2).partial && (() => {
                    // Short check: paid_at stays empty until the full net is paid — never label it PAID.
                    const ps = billingPaymentSummary(s2)
                    const m = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                    return (
                      <div style={{ background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '6px', padding: '10px 14px', marginTop: '10px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-yellow)', letterSpacing: '0.5px' }}>Partial payment received</span>
                        <span style={{ fontSize: '14px', color: 'var(--nv-yellow)', fontWeight: '700' }}>{m(ps.paid)} of {m(ps.net)} net</span>
                        <span style={{ fontSize: '13px', color: 'var(--nv-yellow)' }}>{m(ps.remaining)} remaining</span>
                      </div>
                    )
                  })()}
                  {s2.paid_at && (
                    <div style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '6px', padding: '10px 14px', marginTop: '10px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-green)', letterSpacing: '0.5px' }}>✓ Payment received</span>
                      <span style={{ fontSize: '14px', color: 'var(--nv-green)', fontWeight: '700' }}>${billingPaidAmount(s2).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                      <span style={{ fontSize: '13px', color: 'var(--nv-green)', opacity: 0.7 }}>{new Date(s2.paid_at).toLocaleDateString()}</span>
                      {s2.payment_method && <span style={{ fontSize: '12px', color: 'var(--nv-green)', background: 'var(--nv-green-bg)', borderRadius: '4px', padding: '2px 8px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{s2.payment_method}{s2.check_number ? ` #${s2.check_number}` : ''}</span>}
                      {s2.payment_notes && <span style={{ fontSize: '13px', color: 'var(--nv-green)', opacity: 0.6 }}>{s2.payment_notes}</span>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        )}
        {/* ── BID INVITATIONS TAB ── */}
        {activeTab === 'bids' && (
          bidInvitations.length === 0 ? (
            <div style={s.empty}>No bid invitations yet.<br />NV Construction will notify you when plans are ready for bidding.</div>
          ) : (
            <>
              {bidInvitations.map(inv => {
                const pkg = inv.bid_packages
                if (!pkg) return null
                const isExp = expandedBidInv === pkg.id
                const det = bidPackageDetails[pkg.id] || {}
                const plans = det.plans || []
                const myBid = det.myBid
                const isClosed = pkg.status === 'closed' || pkg.status === 'awarded'
                const badgeStatus = inv.status === 'submitted' ? 'approved' : inv.status === 'declined' ? 'rejected' : 'pending'

                return (
                  <div key={inv.id} style={s.contractRow}>
                    <div style={s.contractRowHeader} onClick={() => {
                      if (isExp) { setExpandedBidInv(null) }
                      else { setExpandedBidInv(pkg.id); loadBidPackageDetail(pkg.id) }
                    }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '3px' }}>
                          <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{pkg.title}</span>
                          <span style={s.coBadge(badgeStatus)}>{inv.status}</span>
                          {isClosed && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>Bidding closed</span>}
                        </div>
                        <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                          {pkg.due_date ? `Bids due ${new Date(pkg.due_date + 'T00:00:00').toLocaleDateString()}` : 'No due date'}
                          {myBid && ` · Your bid: $${Number(myBid.amount).toLocaleString()}`}
                        </div>
                      </div>
                      <span style={{ color: 'var(--nv-text-secondary)', fontSize: '16px' }}>{isExp ? '▲' : '▼'}</span>
                    </div>

                    {isExp && (
                      <div style={s.contractRowExpanded}>
                        {pkg.description && <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', margin: '0 0 1rem' }}>{pkg.description}</p>}

                        {pkg.scope_of_work && (
                          <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-dim)', borderRadius: '6px', padding: '1rem', marginBottom: '1.25rem' }}>
                            <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '6px' }}>Scope of work</div>
                            <div style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: '1.7', whiteSpace: 'pre-wrap' }}>{pkg.scope_of_work}</div>
                          </div>
                        )}

                        {/* Plans */}
                        <div style={{ marginBottom: '1.25rem' }}>
                          <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '0.75rem' }}>Plans & documents ({plans.length})</div>
                          {plans.length === 0 ? <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>No plans uploaded yet.</p> : plans.map(plan => (
                            <div key={plan.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: 'var(--nv-surface-alt)', borderRadius: '6px', marginBottom: '4px' }}>
                              <span style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>📄 {plan.file_name}</span>
                              <button style={{ padding: '6px 14px', background: 'var(--nv-surface-inset)', color: 'var(--nv-text-secondary)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '13px', cursor: 'pointer' }} onClick={() => openPlan(plan.storage_path)}>Open</button>
                            </div>
                          ))}
                        </div>

                        {/* Bid form or existing bid */}
                        {myBid ? (
                          <div style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '8px', padding: '1rem' }}>
                            <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-green)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '6px' }}>Your submitted bid</div>
                            <div style={{ fontSize: '24px', fontWeight: '800', color: 'var(--nv-green)' }}>${Number(myBid.amount).toLocaleString()}</div>
                            {myBid.notes && <p style={{ fontSize: '14px', color: 'var(--nv-green)', opacity: 0.7, margin: '6px 0 0' }}>{myBid.notes}</p>}
                            <p style={{ fontSize: '12px', color: 'var(--nv-green)', margin: '6px 0 0' }}>Submitted {new Date(myBid.submitted_at).toLocaleDateString()}{myBid.status === 'awarded' ? ' · AWARDED' : ''}</p>
                            {myBid.doc_url && (
                              <button onClick={() => openBidDoc(myBid.doc_url)} style={{ marginTop: '10px', fontSize: '13px', color: 'var(--nv-green)', background: 'none', border: '1px solid var(--nv-green-border)', borderRadius: '6px', padding: '5px 12px', cursor: 'pointer' }}>
                                📎 View attached estimate
                              </button>
                            )}
                          </div>
                        ) : isClosed ? (
                          <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>Bidding is closed for this package.</p>
                        ) : (
                          <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', padding: '1rem' }}>
                            <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '1rem' }}>Submit your bid</div>
                            <div style={{ ...s.grid2, marginBottom: '12px' }} className="rx-grid-2">
                              <div>
                                <label style={s.label}>Bid amount ($) *</label>
                                <input type="number" step="0.01" style={s.input} value={bidSubmitForm.amount} onChange={e => setBidSubmitForm(f => ({ ...f, amount: e.target.value }))} placeholder="0.00" />
                              </div>
                              <div>
                                <label style={s.label}>Notes / qualifications</label>
                                <input style={s.input} value={bidSubmitForm.notes} onChange={e => setBidSubmitForm(f => ({ ...f, notes: e.target.value }))} placeholder="Lead time, exclusions, etc." />
                              </div>
                            </div>
                            <div style={{ marginBottom: '12px' }}>
                              <label style={s.label}>Attach estimate (optional)</label>
                              <input type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx" onChange={e => setBidFile(e.target.files[0] || null)} style={{ ...s.input, padding: '8px 14px', cursor: 'pointer', color: 'var(--nv-text-secondary)' }} />
                              {bidFile && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '4px' }}>📎 {bidFile.name}</div>}
                            </div>
                            <button
                              style={{ ...s.btn, opacity: submittingBidFor === pkg.id || !bidSubmitForm.amount ? 0.6 : 1 }}
                              disabled={submittingBidFor === pkg.id || !bidSubmitForm.amount}
                              onClick={() => submitBid(pkg.id)}>
                              {submittingBidFor === pkg.id ? 'Submitting...' : 'Submit bid'}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </>
          )
        )}

        {/* ── MY DOCUMENTS ── */}
        {activeTab === 'docs' && (
          <div style={s.card}>
            <h2 style={s.cardTitle}>My Documents & Compliance</h2>
            {!dirEntry ? (
              <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px' }}>No directory record found for your account. Contact NV Construction to get set up.</p>
            ) : (
              <>
                <div style={{ marginBottom: '1.5rem', paddingBottom: '1.25rem', borderBottom: '1px solid var(--nv-border-dim)' }}>
                  <p style={{ margin: '0 0 8px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase' }}>Company address</p>
                  {!addrEdit ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                      {isBlankAddress(dirEntry.address)
                        ? <span style={{ fontSize: '14px', color: 'var(--nv-orange-text)' }}>Not on file</span>
                        : <span style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>{dirEntry.address}</span>}
                      <button type="button" style={{ padding: '6px 14px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', cursor: 'pointer' }} onClick={() => { setAddrMsg(''); setAddrEdit(parseAddress(dirEntry.address)) }}>Edit</button>
                    </div>
                  ) : (
                    <div>
                      <div style={{ marginBottom: '10px' }}>
                        <label style={s.label}>Street address *</label>
                        <input style={s.input} value={addrEdit.street} maxLength={ADDRESS_LIMITS.street} autoComplete="street-address" placeholder="123 Main St" onChange={e => setAddrEdit(a => ({ ...a, street: e.target.value }))} />
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '10px' }} className="rx-grid-2">
                        <div>
                          <label style={s.label}>City *</label>
                          <input style={s.input} value={addrEdit.city} maxLength={ADDRESS_LIMITS.city} autoComplete="address-level2" placeholder="Dallas" onChange={e => setAddrEdit(a => ({ ...a, city: e.target.value }))} />
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '70px 1fr', gap: '12px' }}>
                          <div>
                            <label style={s.label}>State *</label>
                            <input style={s.input} value={addrEdit.state} maxLength={2} autoCapitalize="characters" autoComplete="address-level1" placeholder="TX" onChange={e => setAddrEdit(a => ({ ...a, state: e.target.value.toUpperCase() }))} />
                          </div>
                          <div>
                            <label style={s.label}>ZIP *</label>
                            <input style={s.input} value={addrEdit.zip} maxLength={10} inputMode="numeric" autoComplete="postal-code" placeholder="75001" onChange={e => setAddrEdit(a => ({ ...a, zip: e.target.value }))} />
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <button type="button" style={{ ...s.btn, opacity: addrSaving ? 0.6 : 1 }} disabled={addrSaving} onClick={saveCompanyAddress}>{addrSaving ? 'Saving...' : 'Save address'}</button>
                        <button type="button" style={{ padding: '10px 16px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', cursor: 'pointer' }} disabled={addrSaving} onClick={() => { setAddrEdit(null); setAddrMsg('') }}>Cancel</button>
                      </div>
                    </div>
                  )}
                  {addrMsg && <p style={{ margin: '8px 0 0', fontSize: '14px', color: 'var(--nv-red)' }}>{addrMsg}</p>}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', marginBottom: '1.5rem' }} className="rx-grid-2">
                  <div>
                    <p style={{ margin: '0 0 8px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase' }}>W-9</p>
                    {dirEntry.w9_url
                      ? <p style={{ margin: '0 0 8px', fontSize: '14px', color: 'var(--nv-green)' }}>✓ On file</p>
                      : <p style={{ margin: '0 0 8px', fontSize: '14px', color: 'var(--nv-orange-text)' }}>Not on file</p>}
                    <label style={{ ...s.label, cursor: 'pointer', display: 'inline-block', padding: '8px 14px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', marginBottom: 0 }}>
                      {docsW9File ? `📎 ${docsW9File.name}` : dirEntry.w9_url ? 'Replace W-9' : 'Upload W-9'}
                      <input type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} onChange={e => setDocsW9File(e.target.files[0] || null)} />
                    </label>
                  </div>
                  <div>
                    <p style={{ margin: '0 0 8px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase' }}>Certificate of Insurance (COI)</p>
                    {dirEntry.coi_url
                      ? <p style={{ margin: '0 0 8px', fontSize: '14px', color: 'var(--nv-green)' }}>✓ On file</p>
                      : <p style={{ margin: '0 0 8px', fontSize: '14px', color: 'var(--nv-orange-text)' }}>Not on file</p>}
                    <label style={{ ...s.label, cursor: 'pointer', display: 'inline-block', padding: '8px 14px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', marginBottom: 0 }}>
                      {docsCoiFile ? `📎 ${docsCoiFile.name}` : dirEntry.coi_url ? 'Replace COI' : 'Upload COI'}
                      <input type="file" accept=".pdf,.jpg,.jpeg,.png" style={{ display: 'none' }} onChange={e => setDocsCoiFile(e.target.files[0] || null)} />
                    </label>
                  </div>
                </div>
                <div style={{ marginBottom: '1.5rem', maxWidth: '280px' }}>
                  <label style={s.label}>COI expiration date</label>
                  <input type="date" style={s.input} value={docsCoiExpiry} onChange={e => setDocsCoiExpiry(e.target.value)} />
                  {dirEntry.coi_expiration && !docsCoiExpiry && (
                    <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Current: {new Date(dirEntry.coi_expiration).toLocaleDateString()}</p>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <button style={{ ...s.btn, opacity: savingDocs ? 0.6 : 1 }} disabled={savingDocs} onClick={saveDocs}>
                    {savingDocs ? 'Saving...' : 'Save documents'}
                  </button>
                  {docsSaved && <span style={{ fontSize: '14px', color: 'var(--nv-green)' }}>✓ Saved — NV Construction can now view your documents.</span>}
                  {docError && <span style={{ fontSize: '14px', color: 'var(--nv-red)' }}>{docError}</span>}
                </div>
              </>
            )}
          </div>
        )}

        {/* ── RFIs TAB ── */}
        {activeTab === 'rfis' && (
          <div style={s.card}>
            <h2 style={s.cardTitle}>RFIs (Requests for Information)</h2>

            {/* Submit new RFI */}
            <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '10px', padding: '1.25rem', marginBottom: '1.5rem' }}>
              <p style={{ margin: '0 0 1rem', fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-secondary)', textTransform: 'uppercase', letterSpacing: '1px' }}>Submit new RFI</p>
              <div style={{ marginBottom: '10px' }}>
                <label style={s.label}>Project</label>
                <select style={s.input} value={rfiForm.job_id} onChange={e => setRfiForm(f => ({ ...f, job_id: e.target.value }))}>
                  <option value="">Select a project...</option>
                  {jobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                </select>
              </div>
              <div style={{ marginBottom: '10px' }}>
                <label style={s.label}>Subject / title</label>
                <input style={s.input} value={rfiForm.title} onChange={e => setRfiForm(f => ({ ...f, title: e.target.value }))} placeholder="e.g. Clarify concrete spec at Grid A3" />
              </div>
              <div style={{ marginBottom: '12px' }}>
                <label style={s.label}>Question</label>
                <textarea style={{ ...s.input, resize: 'vertical' }} rows={3} value={rfiForm.description} onChange={e => setRfiForm(f => ({ ...f, description: e.target.value }))} placeholder="Describe your question in detail..." />
              </div>
              <button
                style={{ ...s.btn, opacity: submittingRfi || !rfiForm.job_id || !rfiForm.title || !rfiForm.description ? 0.5 : 1 }}
                disabled={submittingRfi || !rfiForm.job_id || !rfiForm.title || !rfiForm.description}
                onClick={submitRfi}
              >{submittingRfi ? 'Submitting...' : 'Submit RFI'}</button>
              {rfiSuccess && <p style={{ fontSize: '14px', color: 'var(--nv-green)', marginTop: '10px', marginBottom: 0 }}>✓ RFI submitted — NV Construction will respond within 1–2 business days.</p>}
              {rfiError && <p style={{ fontSize: '14px', color: 'var(--nv-red)', marginTop: '10px', marginBottom: 0 }}>{rfiError}</p>}
            </div>

            {/* RFI list */}
            {rfis.length === 0 ? (
              <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px' }}>No RFIs submitted yet.</p>
            ) : rfis.map(rfi => {
              const isExp = expandedRfiId === rfi.id
              // Prompt 127: shared pill map (answered = approved green, open = pending amber, closed = neutral).
              const rfiTone = statusTone(rfi.status === 'answered' ? 'approved' : rfi.status === 'open' ? 'pending' : rfi.status)
              return (
                <div key={rfi.id} style={s.contractRow}>
                  <div style={s.contractRowHeader} onClick={() => setExpandedRfiId(isExp ? null : rfi.id)}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '3px' }}>
                        {rfi.number && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', fontWeight: '700' }}>RFI #{rfi.number}</span>}
                        <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{rfi.title || rfi.description?.slice(0, 60)}</span>
                        <span style={{ ...pillStyle(rfiTone), padding: '3px 10px', fontWeight: '700', textTransform: 'uppercase' }} className={pillClassName(rfiTone)}>{rfi.status}</span>
                      </div>
                      <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                        {rfi.jobs?.job_number ? `#${rfi.jobs.job_number} — ${rfi.jobs.project_name}` : ''}{rfi.created_at ? ` · ${new Date(rfi.created_at).toLocaleDateString()}` : ''}
                      </div>
                    </div>
                    <span style={{ color: 'var(--nv-text-secondary)', fontSize: '16px' }}>{isExp ? '▲' : '▼'}</span>
                  </div>
                  {isExp && (
                    <div style={s.contractRowExpanded}>
                      <p style={{ margin: '0 0 6px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', textTransform: 'uppercase', letterSpacing: '1px' }}>Your question</p>
                      <p style={{ margin: '0 0 1rem', fontSize: '14px', color: 'var(--nv-text-primary)', lineHeight: '1.6', whiteSpace: 'pre-wrap' }}>{rfi.description}</p>
                      {rfi.response ? (
                        <div style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '8px', padding: '12px 16px' }}>
                          <p style={{ margin: '0 0 6px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-green)', textTransform: 'uppercase', letterSpacing: '1px' }}>Response from NV Construction</p>
                          <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-green)', lineHeight: '1.6', whiteSpace: 'pre-wrap' }}>{rfi.response}</p>
                          {rfi.responded_at && <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--nv-green)' }}>{new Date(rfi.responded_at).toLocaleDateString()}</p>}
                        </div>
                      ) : (
                        <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', fontStyle: 'italic' }}>Awaiting response from NV Construction.</p>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* ── MESSAGES TAB ── */}
        {activeTab === 'messages' && (
          <div style={s.card}>
            <h2 style={s.cardTitle}>Messages</h2>

            {jobs.length === 0 ? (
              <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px' }}>No active jobs to message about.</p>
            ) : (
              <>
                {jobs.length > 1 && (
                  <div style={{ marginBottom: '1.25rem' }}>
                    <label style={s.label}>Project</label>
                    <select style={s.input} value={selectedMessageJob} onChange={e => { setSelectedMessageJob(e.target.value); loadMessages(e.target.value) }}>
                      <option value="">Select a project...</option>
                      {jobs.map(j => <option key={j.id} value={j.id}>#{j.job_number} — {j.project_name}</option>)}
                    </select>
                  </div>
                )}

                {selectedMessageJob && (() => {
                  const thread = jobMessages[selectedMessageJob] || []
                  const draft = messageDraft[selectedMessageJob] || ''
                  return (
                    <>
                      {/* Message thread */}
                      <div style={{ minHeight: '200px', maxHeight: '400px', overflowY: 'auto', marginBottom: '1rem', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {thread.length === 0 ? (
                          <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', textAlign: 'center', marginTop: '3rem' }}>No messages yet. Send a message to NV Construction below.</p>
                        ) : thread.map(msg => {
                          const isMe = msg.sender_role === 'sub'
                          return (
                            <div key={msg.id} style={{ display: 'flex', justifyContent: isMe ? 'flex-end' : 'flex-start' }}>
                              <div style={{ maxWidth: '75%', background: isMe ? '#fff7ed' : 'var(--nv-surface-alt)', border: `1px solid ${isMe ? '#fdba74' : 'var(--nv-border)'}`, borderRadius: isMe ? '16px 16px 4px 16px' : '16px 16px 16px 4px', padding: '10px 14px' }}>
                                {!isMe && <p style={{ margin: '0 0 4px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-orange-text)', letterSpacing: '0.5px' }}>NV Construction</p>}
                                <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-primary)', lineHeight: '1.5' }}>{msg.message}</p>
                                <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{new Date(msg.created_at).toLocaleString()}</p>
                              </div>
                            </div>
                          )
                        })}
                      </div>

                      {/* Input */}
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end' }}>
                        <textarea
                          rows={2}
                          style={{ ...s.input, flex: 1, resize: 'none' }}
                          placeholder="Type a message..."
                          value={draft}
                          onChange={e => setMessageDraft(prev => ({ ...prev, [selectedMessageJob]: e.target.value }))}
                          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(selectedMessageJob) } }}
                        />
                        <button
                          style={{ ...s.btn, padding: '11px 20px', flexShrink: 0, opacity: sendingMessageFor === selectedMessageJob || !draft.trim() ? 0.5 : 1 }}
                          disabled={sendingMessageFor === selectedMessageJob || !draft.trim()}
                          onClick={() => sendMessage(selectedMessageJob)}
                        >{sendingMessageFor === selectedMessageJob ? '...' : 'Send'}</button>
                      </div>
                    </>
                  )
                })()}

                {!selectedMessageJob && (
                  <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px' }}>Select a project above to view messages.</p>
                )}
              </>
            )}
          </div>
        )}

        {/* ── PUNCH LIST TAB ── */}
        {activeTab === 'punch' && (
          <div style={s.card}>
            <h2 style={s.cardTitle}>Punch List</h2>

            {myPunchItems.length === 0 ? (
              <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px' }}>No punch list items assigned to you.</p>
            ) : (
              <>
                {myPunchItems.filter(p => p.status === 'open').length > 0 && (
                  <div style={{ background: '#fff7ed', border: '1px solid #fdba74', borderRadius: '8px', padding: '12px 16px', marginBottom: '1.25rem', fontSize: '14px', color: 'var(--nv-orange-text)', fontWeight: '700' }}>
                    {myPunchItems.filter(p => p.status === 'open').length} open item{myPunchItems.filter(p => p.status === 'open').length !== 1 ? 's' : ''} require your attention
                  </div>
                )}
                {myPunchItems.map(item => {
                  // Prompt 127: shared pill map (approved green, sub_complete pending amber, rejected red, open neutral).
                  const punchTone = statusTone(item.status)
                  const statusLabel = item.status === 'sub_complete' ? 'Marked complete' : item.status
                  return (
                    <div key={item.id} style={{ border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '1rem 1.25rem', marginBottom: '10px', background: 'var(--nv-surface-alt)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: item.description ? '8px' : 0 }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{item.title}</span>
                            <span style={{ ...pillStyle(punchTone), padding: '3px 10px', fontWeight: '700', textTransform: 'uppercase' }} className={pillClassName(punchTone)}>{statusLabel}</span>
                          </div>
                          {item.due_date && (
                            <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Due {new Date(item.due_date + 'T00:00:00').toLocaleDateString()}</p>
                          )}
                        </div>
                        {item.status === 'open' && (
                          <button
                            style={{ padding: '7px 16px', background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '8px', color: 'var(--nv-green)', fontSize: '13px', fontWeight: '700', cursor: 'pointer', flexShrink: 0, letterSpacing: '0.5px' }}
                            onClick={async () => {
                              await fetch('/api/punch-list', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: item.id, status: 'sub_complete' }) })
                              await loadMyPunchItems(user.id)
                            }}
                          >Mark Complete</button>
                        )}
                      </div>
                      {item.description && <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: '1.6' }}>{item.description}</p>}
                      {item.notes && (
                        <div style={{ marginTop: '8px', padding: '8px 12px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-dim)', borderRadius: '6px' }}>
                          <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{item.notes}</p>
                        </div>
                      )}
                    </div>
                  )
                })}
              </>
            )}
          </div>
        )}

        {/* ── My Team ── */}
        {activeTab === 'team' && (
          <div style={s.card}>
            <h2 style={s.cardTitle}>My Team — {profile?.company_name || 'Your Company'}</h2>

            {/* Current members */}
            <div style={{ marginBottom: '2rem' }}>
              <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '12px' }}>
                {teamMembers.length} member{teamMembers.length !== 1 ? 's' : ''}
              </p>
              {teamMembers.length === 0 ? (
                <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>No other team members yet. Invite someone below.</p>
              ) : teamMembers.map(m => {
                const initials = m.full_name
                  ? m.full_name.split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase()
                  : (m.email?.[0] || '?').toUpperCase()
                const hasLoggedIn = !!m.last_sign_in_at
                return (
                  <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: '14px', padding: '12px 16px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '10px', marginBottom: '8px' }}>
                    <div style={{ width: '36px', height: '36px', borderRadius: '50%', background: 'var(--nv-surface-inset)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: '700', color: 'var(--nv-orange-text)', flexShrink: 0 }}>{initials}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)' }}>{m.full_name || m.email || 'Unnamed'}</div>
                      <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '2px' }}>{m.email}</div>
                      <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginTop: '2px' }}>
                        {m.job_access === 'assigned' ? 'Sees only projects NV assigns to them' : 'Sees all company projects'} · {m.can_bill === false ? 'View only (cannot bill)' : 'Can submit billing'}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
                      <div style={{ fontSize: '12px', fontWeight: '700', padding: '3px 10px', borderRadius: '99px', background: hasLoggedIn ? 'var(--nv-green-bg)' : 'var(--nv-tint-amber)', color: hasLoggedIn ? 'var(--nv-green)' : 'var(--nv-text-tertiary)', border: `1px solid ${hasLoggedIn ? 'var(--nv-green-border)' : 'var(--nv-st-pending-bd)'}` }}>
                        {hasLoggedIn ? 'Active' : 'Invite pending'}
                      </div>
                      {!hasLoggedIn && m.email && (
                        <button onClick={async () => {
                          const res = await authFetch('/api/invite-team-member', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inviter_id: profile?.id, company_id: teamCompanyId, email: m.email, full_name: m.full_name }) })
                          const d = await res.json()
                          setTeamInviteMsg(d.ok ? `Invite resent to ${m.email}` : `Error: ${d.error}`)
                        }} style={{ fontSize: '12px', fontWeight: '700', padding: '3px 10px', borderRadius: '99px', background: 'transparent', color: 'var(--nv-orange-text)', border: '1px solid #e8590c', cursor: 'pointer' }}>
                          ↩ Resend
                        </button>
                      )}
                      {m.role && m.role !== 'subcontractor' && (
                        <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', textTransform: 'uppercase', letterSpacing: '1px' }}>{m.role.replace('sub_', '')}</div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Invite form */}
            <div style={{ borderTop: '1px solid var(--nv-border)', paddingTop: '1.5rem' }}>
              <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '12px' }}>Invite a team member</p>
              {!teamCompanyId ? (
                <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>Your account isn't linked to a company yet. Contact your project manager.</p>
              ) : (
                <form onSubmit={sendTeamInvite}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)', marginBottom: '6px', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Their name</label>
                      <input style={{ width: '100%', padding: '10px 12px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none' }}
                        value={teamInviteForm.name} onChange={e => setTeamInviteForm(f => ({ ...f, name: e.target.value }))} placeholder="Jane Smith" />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)', marginBottom: '6px', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Their email *</label>
                      <input type="email" style={{ width: '100%', padding: '10px 12px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none' }}
                        value={teamInviteForm.email} onChange={e => setTeamInviteForm(f => ({ ...f, email: e.target.value }))} required placeholder="jane@yourcompany.com" />
                    </div>
                  </div>
                  {teamInviteMsg && (
                    <div style={{ padding: '10px 14px', borderRadius: '8px', fontSize: '14px', marginBottom: '12px', background: teamInviteMsg.startsWith('Error') ? 'var(--nv-red-bg)' : 'var(--nv-green-bg)', border: `1px solid ${teamInviteMsg.startsWith('Error') ? 'var(--nv-red-border)' : 'var(--nv-green-border)'}`, color: teamInviteMsg.startsWith('Error') ? 'var(--nv-red)' : 'var(--nv-green)' }}>
                      {teamInviteMsg}
                    </div>
                  )}
                  <button type="submit" disabled={teamInviting || !teamInviteForm.email.trim()} style={{ padding: '11px 24px', background: '#e8590c', color: '#fff', border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: '700', cursor: teamInviting ? 'not-allowed' : 'pointer', opacity: teamInviting || !teamInviteForm.email.trim() ? 0.6 : 1, letterSpacing: '1px', textTransform: 'uppercase' }}>
                    {teamInviting ? 'Sending...' : 'Send invite'}
                  </button>
                </form>
              )}
            </div>
          </div>
        )}

        {activeTab === 'upcoming' && (() => {
          // A multi-day activity is listed on each day it shows on the lookahead in the
          // next 14 days: its working days, plus Sat/Sun only for weekend-dated work.
          const today = todayCentral()
          const twoWeeks = addDaysCentral(14)
          const grouped = {}
          for (let d = today, i = 0; d <= twoWeeks && i < 15; d = addDays(d, 1), i++) {
            const dayActs = myLookaheadActivities.filter(a => activityOnDay(a, d))
            if (dayActs.length) grouped[d] = dayActs
          }
          const sortedDates = Object.keys(grouped).sort()
          const mColor = { needed: 'var(--nv-red)', ordered: 'var(--nv-yellow)', on_site: 'var(--nv-green)' }
          const mLabel = { needed: 'Materials needed', ordered: 'Materials ordered', on_site: 'Materials on site' }

          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={s.card}>
                <h2 style={s.cardTitle}>Upcoming Work</h2>
                <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', marginTop: '-8px' }}>Your activities scheduled for the next 14 days.</p>
              </div>
              {!myLookaheadLoaded && <div style={{ ...s.card, color: 'var(--nv-text-secondary)', fontSize: '14px' }}>Loading...</div>}
              {myLookaheadLoaded && sortedDates.length === 0 && (
                <div style={{ ...s.card, textAlign: 'center', padding: '48px 24px' }}>
                  <div style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>No activities scheduled for you in the next 14 days.</div>
                </div>
              )}
              {sortedDates.map(date => {
                const acts = grouped[date]
                const dateLabel = new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
                return (
                  <div key={date} style={s.card}>
                    <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)', textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: '12px', borderBottom: '1px solid var(--nv-border-dim)', paddingBottom: '8px' }}>{dateLabel}</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {acts.map(act => (
                        <div key={act.id} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '14px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--nv-text-primary)', marginBottom: '4px' }}>{act.description}</div>
                              {rangeLabel(act) && <div style={{ fontSize: '13px', color: 'var(--nv-blue)', marginBottom: '4px' }}>{rangeLabel(act)}</div>}
                              {act.location && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginBottom: '6px' }}>{act.location}</div>}
                              <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{act.lookaheads?.jobs?.project_name}{act.lookaheads?.jobs?.job_number ? ` · Job #${act.lookaheads.jobs.job_number}` : ''}</div>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'flex-end', flexShrink: 0 }}>
                              {act.manpower > 0 && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>👷 {act.manpower} people</span>}
                              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                                <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: mColor[act.materials_status] || 'var(--nv-surface-inset)', display: 'inline-block' }} />
                                <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{mLabel[act.materials_status] || 'No materials'}</span>
                              </div>
                              {act.inspection_required && (
                                <span style={{ fontSize: '12px', color: act.inspection_scheduled ? 'var(--nv-green)' : 'var(--nv-yellow)' }}>🔍 Inspection {act.inspection_scheduled ? 'scheduled' : 'required'}</span>
                              )}
                              {act.committed && <span style={{ fontSize: '12px', color: 'var(--nv-green)', fontWeight: 700 }}>✓ Committed</span>}
                            </div>
                          </div>
                          {act.equipment && (
                            <div style={{ marginTop: '8px', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Equipment: {act.equipment}</div>
                          )}
                          {act.constraints && (
                            <div style={{ marginTop: '10px', padding: '10px', background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '6px', fontSize: '13px', color: 'var(--nv-yellow)' }}>
                              ⚠ {act.constraints}
                            </div>
                          )}
                          {act.constraints_notes && (
                            <div style={{ marginTop: '8px', fontSize: '13px', color: 'var(--nv-text-secondary)', fontStyle: 'italic' }}>{act.constraints_notes}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )
        })()}

        {/* ── NOTIFICATIONS TAB ── */}
        {activeTab === 'notifications' && (
          <div style={s.card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h2 style={{ ...s.cardTitle, margin: 0 }}>Notifications</h2>
              {notifications.some(n => !n.read_at) && (
                <button onClick={markAllNotifRead} style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', background: 'none', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', padding: '5px 12px', cursor: 'pointer' }}>Mark all read</button>
              )}
            </div>
            {!notifLoaded && <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px' }}>Loading…</p>}
            {notifLoaded && notifications.length === 0 && (
              <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', textAlign: 'center', padding: '2rem 0' }}>No notifications yet.</p>
            )}
            {notifications.map(n => {
              const isUnread = !n.read_at
              const typeColor = n.type === 'billing_approved' ? 'var(--nv-green)' : n.type === 'billing_rejected' ? 'var(--nv-red)' : n.type === 'punch_assigned' ? 'var(--nv-orange-text)' : 'var(--nv-blue)'
              const typeLabel = n.type === 'billing_approved' ? 'Approved' : n.type === 'billing_rejected' ? 'Returned' : n.type === 'punch_assigned' ? 'Punch list' : n.type === 'rfi_answered' ? 'RFI answered' : n.type === 'lookahead_sent' ? '2-week lookahead' : n.type
              const ago = (() => {
                const d = Math.floor((Date.now() - new Date(n.created_at)) / 60000)
                if (d < 60) return `${d}m ago`
                if (d < 1440) return `${Math.floor(d / 60)}h ago`
                return `${Math.floor(d / 1440)}d ago`
              })()
              return (
                <div key={n.id} onClick={() => { if (isUnread) markNotifRead(n.id); if (n.link) setActiveTab(n.link) }} style={{ padding: '12px 0', borderBottom: '1px solid var(--nv-border)', cursor: 'pointer', opacity: isUnread ? 1 : 0.6, display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                  {isUnread && <div style={{ width: '7px', height: '7px', borderRadius: '50%', background: typeColor, marginTop: '5px', flexShrink: 0 }} />}
                  {!isUnread && <div style={{ width: '7px', height: '7px', flexShrink: 0 }} />}
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '14px', fontWeight: isUnread ? '700' : '500', color: 'var(--nv-text-primary)' }}>{n.title}</span>
                      <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', whiteSpace: 'nowrap' }}>{ago}</span>
                    </div>
                    <span style={{ fontSize: '12px', fontWeight: '700', color: typeColor, textTransform: 'uppercase', letterSpacing: '0.5px' }}>{typeLabel}</span>
                    {n.body && <p style={{ margin: '3px 0 0', fontSize: '13px', color: 'var(--nv-text-secondary)', lineHeight: '1.4' }}>{n.body}</p>}
                  </div>
                </div>
              )
            })}
          </div>
        )}

      </div>

      {/* ── LIEN WAIVER SIGNATURE MODAL ── */}
      {lienWaiverSub && (() => {
        const sub = lienWaiverSub
        const amt = parseFloat(sub.amount_billed || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
        const period = sub.billing_period
          ? new Date(sub.billing_period + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
          : new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
        const owner = sub.jobs?.owner_company || sub.jobs?.owner_name || 'Project Owner'

        function getPos(e, canvas) {
          const r = canvas.getBoundingClientRect()
          const src = e.touches ? e.touches[0] : e
          const scaleX = canvas.width / r.width
          const scaleY = canvas.height / r.height
          return { x: (src.clientX - r.left) * scaleX, y: (src.clientY - r.top) * scaleY }
        }

        function startDraw(e) {
          e.preventDefault()
          const canvas = canvasRef.current
          if (!canvas) return
          isDrawing.current = true
          lastPos.current = getPos(e, canvas)
          setHasSigned(true)
        }

        function draw(e) {
          e.preventDefault()
          if (!isDrawing.current) return
          const canvas = canvasRef.current
          const ctx = canvas.getContext('2d')
          const pos = getPos(e, canvas)
          ctx.strokeStyle = '#1a1a2e'
          ctx.lineWidth = 2.5
          ctx.lineCap = 'round'
          ctx.lineJoin = 'round'
          ctx.beginPath()
          ctx.moveTo(lastPos.current.x, lastPos.current.y)
          ctx.lineTo(pos.x, pos.y)
          ctx.stroke()
          lastPos.current = pos
        }

        function endDraw(e) {
          e.preventDefault()
          isDrawing.current = false
        }

        function clearCanvas() {
          const canvas = canvasRef.current
          if (!canvas) return
          const ctx = canvas.getContext('2d')
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          setHasSigned(false)
        }

        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 1000, overflowY: 'auto', padding: '20px' }}>
            <div style={{ maxWidth: '600px', margin: '0 auto', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '16px', overflow: 'hidden' }}>
              <div style={{ padding: '24px 28px', borderBottom: '1px solid var(--nv-border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <p style={{ margin: '0 0 2px', fontSize: '16px', fontWeight: '800', color: 'var(--nv-text-primary)' }}>Sign Lien Waiver</p>
                    <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Conditional Waiver and Release on Progress Payment</p>
                  </div>
                  <button onClick={() => { setLienWaiverSub(null); setSignerName(''); setWaiverMsg(''); setHasSigned(false) }} style={{ background: 'none', border: 'none', color: 'var(--nv-text-secondary)', fontSize: '22px', cursor: 'pointer', lineHeight: 1 }}>×</button>
                </div>
              </div>

              <div style={{ padding: '20px 28px' }}>
                {/* Waiver details */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0', border: '1px solid var(--nv-border)', borderRadius: '8px', overflow: 'hidden', marginBottom: '20px', fontSize: '14px' }}>
                  {[
                    ['Claimant', sub.company_name],
                    ['Hiring Party', 'NV Construction'],
                    ['Project', `#${sub.jobs?.job_number} — ${sub.jobs?.project_name}`],
                    ['Owner', owner],
                    ['Payment Amount', amt],
                    ['Through Date', period],
                  ].map(([label, val], i) => (
                    <div key={label} style={{ padding: '10px 14px', borderBottom: i < 4 ? '1px solid var(--nv-border)' : 'none', borderRight: i % 2 === 0 ? '1px solid var(--nv-border)' : 'none' }}>
                      <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', textTransform: 'uppercase', letterSpacing: '1.5px', marginBottom: '3px' }}>{label}</div>
                      <div style={{ color: label === 'Payment Amount' ? 'var(--nv-orange-text)' : 'var(--nv-text-primary)', fontWeight: label === 'Payment Amount' ? '800' : '600' }}>{val}</div>
                    </div>
                  ))}
                </div>

                <p style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', lineHeight: '1.7', marginBottom: '20px', padding: '12px 14px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px' }}>
                  By signing below, I conditionally waive and release any mechanic's lien, stop payment notice, or payment bond right for labor, services, equipment, or materials furnished through the above Through Date, conditioned upon receipt of the above payment amount in good funds.
                </p>

                {/* Signer name */}
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)', marginBottom: '6px', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Your full name & title *</label>
                  <input
                    style={{ width: '100%', padding: '11px 14px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none' }}
                    value={signerName}
                    onChange={e => setSignerName(e.target.value)}
                    placeholder="John Smith, Owner"
                  />
                </div>

                {/* Signature pad */}
                <div style={{ marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <label style={{ fontSize: '12px', fontWeight: '600', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Draw your signature *</label>
                    <button type="button" onClick={clearCanvas} style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', background: 'none', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', padding: '4px 10px', cursor: 'pointer' }}>Clear</button>
                  </div>
                  <canvas
                    ref={canvasRef}
                    width={540}
                    height={120}
                    style={{ width: '100%', height: '120px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', touchAction: 'none', cursor: 'crosshair', display: 'block' }}
                    onMouseDown={startDraw}
                    onMouseMove={draw}
                    onMouseUp={endDraw}
                    onMouseLeave={endDraw}
                    onTouchStart={startDraw}
                    onTouchMove={draw}
                    onTouchEnd={endDraw}
                  />
                  <p style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginTop: '5px' }}>Use your mouse or finger to draw your signature above</p>
                </div>

                {waiverMsg && <p style={{ fontSize: '14px', color: 'var(--nv-red)', marginBottom: '12px' }}>{waiverMsg}</p>}

                <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', paddingTop: '4px' }}>
                  <button
                    type="button"
                    onClick={() => printLienWaiver(sub)}
                    style={{ padding: '10px 20px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', color: 'var(--nv-text-secondary)', fontSize: '13px', fontWeight: '700', cursor: 'pointer', letterSpacing: '1px', textTransform: 'uppercase' }}
                  >🖨 Print blank form</button>
                  <button
                    type="button"
                    disabled={savingWaiver || !signerName.trim() || !hasSigned}
                    onClick={submitLienWaiver}
                    style={{ padding: '10px 24px', background: '#e8590c', color: 'white', border: 'none', borderRadius: '8px', fontSize: '13px', fontWeight: '700', cursor: savingWaiver || !signerName.trim() || !hasSigned ? 'not-allowed' : 'pointer', opacity: savingWaiver || !signerName.trim() || !hasSigned ? 0.5 : 1, letterSpacing: '1px', textTransform: 'uppercase' }}
                  >{savingWaiver ? 'Submitting...' : 'Submit signed waiver'}</button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}


