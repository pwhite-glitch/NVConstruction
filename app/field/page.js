'use client'
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import { isHiddenJob, HIDDEN_TEST_JOB_IDS_IN } from '../../lib/job-lifecycle'
import { authFetch } from '../../lib/client-fetch'
import { vehicleLogLabel } from '../../lib/vehicle-log-types'
import { fieldTarget, fieldTabFromParam } from '../../lib/notification-labels'
import NotificationBell from '../components/NotificationBell'
import FieldInspections from './FieldInspections'
import { openFile } from '../../lib/open-file'
import { resolveTakenAt, insertWithGpsFallback, photoDateCentral } from '../../lib/photo-taken-at'
import { insertJobPhotoWithFallbacks } from '../../lib/photo-visibility'
import { uploadJobDocument, signedJobDocUrl } from '../../lib/job-doc-client'
import { fetchJson, jsonInit, readJsonResponse } from '../../lib/fetch-json'
import { uploadThenSend } from '../../lib/file-upload-client'
import { isDraftReport, isFinalReport, publishedReports, visibleReports, canEditDraft, duplicateReportMessage, finalReportDates, isReferencedReportPhoto, revisionLabel, canViewReportVersions, canReopenReport, canReopenFinalReport, canDeleteReport } from '../../lib/daily-report-payload'
import { reportPhotoInternal } from '../../lib/report-photo-links'
import { fetchAllJobPhotos } from '../../lib/job-photo-pages'
import { saveDailyReport, reopenDailyReport, FINALIZE_LABEL, FINALIZE_CONFIRM, REOPEN_CONFIRM, DRAFT_BADGE, REVISED_BADGE, deleteDailyReport, deleteReportConfirm, countReportDeliveries, DELETE_BUTTON } from '../../lib/daily-report-client'
import ReportVersionsModal from '../jobdetail/ReportVersionsModal'
import { isPreviewActive } from '../../lib/prime-co-review'
import JobPhotoPicker from '../jobdetail/JobPhotoPicker'
import { normalizeDcAmount, isNegativeDcInput, dcReturnHint, signedDcAmount, dcAmountInputState, dcCreditInputState } from '../../lib/dc-amount'
import { uniqueSubOptions, subName, responsibleLabel, activityProblem, hasOpenConstraint, PRECEDING_WORK_HELP, COMMITTED_HELP } from '../../lib/lookahead-fields'
import { addDays, localToday, mondayOf, lookaheadDays, activitiesForDay, activitiesInDays, moveActivityTo, dayOfRange, isWeekend } from '../../lib/lookahead-dates'
import { rainFlagged, coldFlagged } from '../../lib/lookahead-weather'
import { openLookaheadPrint } from '../../lib/lookahead-print'
import { openMaintenanceReportPrint } from '../../lib/maintenance-report-print'
import * as lookaheadApi from '../../lib/lookahead-client'
import { statusTone, pillStyle } from '../components/statusTones'
import { StatusChip, DayWeather, RainTag, ColdTag, WorkflowBar, ActivityDateFields, FormHint, MoveToDaySelect, useLookaheadForecastInfo, ForecastUnavailableNote } from '../components/lookahead/LookaheadShared'

// Unique storage file name for the i-th photo of a batch picked at `ts`.
const uniquePhotoName = (ts, i) => `${ts}-${i}-${Math.random().toString(36).slice(2, 8)}.jpg`

const WEATHER = ['Clear', 'Partly Cloudy', 'Overcast', 'Light Rain', 'Heavy Rain', 'Thunderstorm', 'Snow', 'Windy', 'Extreme Heat', 'Fog']

const PHOTO_TAGS = [
  'Framing',
  'Concrete',
  'Foundation',
  'Structural Steel',
  'Roofing',
  'Plumbing',
  'Electrical',
  'Mechanical',
  'HVAC',
  'Cooler Box',
  'Drywall',
  'Site Work',
  'Permitting / Inspections',
  'General Progress',
]

const IC = {
  daily:     <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h6"/></svg>,
  rfi:       <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>,
  deliveries:<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg>,
  schedule:  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>,
  subs:      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
  costs:     <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>,
  docs:      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="15" y2="17"/></svg>,
  punch:     <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>,
  photos:    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>,
  camera:    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>,
  lookahead: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/></svg>,
  arrowL:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>,
  arrowR:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>,
  chevD:    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>,
  chevU:    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="18 15 12 9 6 15"/></svg>,
  dnload:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>,
}

// Same job_type rule as the job pages / APIs.
const isResidentialJob = j => String(j?.job_type ?? '').trim().toLowerCase() === 'residential'
// Receipt image → JPEG conversion, memoized per chosen File (see receiptUploadFile).
const convertedReceipts = new WeakMap()

const s = {
  page: { minHeight: '100vh', background: 'var(--nv-page)' },
  header: { background: 'var(--nv-surface)', borderBottom: '1px solid var(--nv-border)', padding: '0 1.5rem' },
  headerInner: { maxWidth: '760px', margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: '60px', flexWrap: 'wrap', gap: '8px 12px', padding: '8px 0', boxSizing: 'border-box' },
  logoRow: { display: 'flex', alignItems: 'center', gap: '10px' },
  logoImg: { width: '32px', height: '32px', objectFit: 'contain' },
  logoName: { fontWeight: '700', fontSize: '14px', color: 'var(--nv-text-primary)', letterSpacing: '0.5px' },
  logoSub: { fontSize: '12px', color: 'var(--nv-text-tertiary)', letterSpacing: '1px', textTransform: 'uppercase' },
  signOut: { padding: '6px 14px', background: 'transparent', border: '1px solid var(--nv-border)', borderRadius: '6px', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '14px' },
  main: { maxWidth: '760px', margin: '0 auto', padding: '2rem 1.5rem' },
  card: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: 'var(--nv-radius-panel)', padding: '20px 22px', marginBottom: '24px', boxShadow: 'var(--nv-shadow-panel)' },
  cardTitle: { fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)', marginTop: 0, marginBottom: '1.25rem' },
  label: { display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--nv-text-primary)', marginBottom: '5px' },
  input: { width: '100%', padding: '9px 12px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '6px', fontSize: '14px', color: 'var(--nv-text-primary)', boxSizing: 'border-box', outline: 'none' },
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' },
  grid3: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' },
  btn: { padding: '9px 22px', background: '#e8590c', color: 'white', border: 'none', borderRadius: '6px', fontSize: '14px', fontWeight: '600', cursor: 'pointer' },
  btnSm: (c) => ({
    padding: '5px 12px',
    background: c === 'red' ? 'var(--nv-red-bg)' : c === 'green' ? 'var(--nv-green-bg)' : c === 'orange' ? '#fff7ed' : 'var(--nv-surface-alt)',
    color: c === 'red' ? 'var(--nv-red)' : c === 'green' ? 'var(--nv-green)' : c === 'orange' ? 'var(--nv-orange-text)' : 'var(--nv-text-primary)',
    border: `1px solid ${c === 'red' ? 'var(--nv-red-border)' : c === 'green' ? 'var(--nv-green-border)' : c === 'orange' ? '#fdba74' : 'var(--nv-border)'}`,
    borderRadius: '5px', fontSize: '13px', fontWeight: '600', cursor: 'pointer'
  }),
  success: { background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', color: 'var(--nv-green)', padding: '12px 16px', borderRadius: '6px', fontSize: '14px', marginBottom: '1.25rem' },
  empty: { background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '3rem', textAlign: 'center', color: 'var(--nv-text-tertiary)', fontSize: '14px' },
  // Prompt 127: the shared pill map. received / complete / answered = approved green, open / partial = pending amber,
  // delayed = rejected red; everything else goes through statusTone() (unknown = neutral outline).
  badge: (st) => ({
    ...pillStyle(statusTone(st === 'received' || st === 'complete' || st === 'answered' ? 'approved' : st === 'open' || st === 'partial' ? 'pending' : st === 'delayed' ? 'rejected' : st)),
    padding: '2px 10px', fontWeight: '600', letterSpacing: '0.25px', textTransform: 'uppercase',
  }),
  tabRow: { display: 'flex', marginBottom: '1.5rem', borderBottom: '1px solid var(--nv-border)', overflowX: 'auto' },
  tab: (active) => ({ padding: '10px 18px', fontSize: '14px', fontWeight: active ? '600' : '400', cursor: 'pointer', background: 'none', border: 'none', color: active ? 'var(--nv-text-primary)' : 'var(--nv-text-secondary)', borderBottom: active ? '2px solid #e8590c' : '2px solid transparent', marginBottom: '-1px', whiteSpace: 'nowrap', flexShrink: 0 }),
  row: { border: '1px solid var(--nv-border)', borderRadius: '8px', marginBottom: '8px', overflow: 'hidden', background: 'var(--nv-surface)' },
  rowHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '13px 16px', background: 'var(--nv-surface)', cursor: 'pointer' },
  rowBody: { borderTop: '1px solid var(--nv-border-dim)', padding: '1rem 1.25rem', background: 'var(--nv-surface-alt)' },
}

export default function Field() {
  const router = useRouter()
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [assignedJobs, setAssignedJobs] = useState([])
  const [selectedJobId, setSelectedJobId] = useState('')
  const [activeTab, setActiveTab] = useState('')
  const [pendingTab, setPendingTab] = useState('') // tab to open once a project is picked (header Lookahead link)
  const [coverUrls, setCoverUrls] = useState({})
  const [jobSearch, setJobSearch] = useState('')

  const [dailyReports, setDailyReports] = useState([])
  const [dailyForm, setDailyForm] = useState({ report_date: localToday(), weather: '', weather_temp: '', weather_delay: false, crew_count: '', work_performed: '', issues: '', safety_observations: '', toolbox_talk: '' })
  const [crewLog, setCrewLog] = useState([{ name: '', company: '', trade: '', hours: '' }])
  const [equipmentLog, setEquipmentLog] = useState([])
  const [materialsLog, setMaterialsLog] = useState([])
  const [visitorsLog, setVisitorsLog] = useState([])
  const [subActivityLog, setSubActivityLog] = useState([])
  const [reportPhotos, setReportPhotos] = useState([])
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [submittingDaily, setSubmittingDaily] = useState(false)
  // L5 (prompt 85): blocks a second tap before the disabled button re-renders, and remembers the
  // id the first save created so a later save of the same wizard PATCHes it (no second draft).
  const submittingDailyRef = useRef(false)
  const savedReportIdRef = useRef(null)
  const [dailySuccess, setDailySuccess] = useState(false) // false | 'draft' | 'final'
  const [expandedReport, setExpandedReport] = useState(null)
  const [versionsReportId, setVersionsReportId] = useState(null) // prompt 86: earlier versions (PM using the field app)
  // Prompt 85: the draft being edited in the wizard (null = new report), and the photo picker.
  const [editingReportId, setEditingReportId] = useState(null)
  const [showPhotoPicker, setShowPhotoPicker] = useState(false)
  const [reopeningReport, setReopeningReport] = useState(null) // prompt 89: report id being reopened
  const [deletingReport, setDeletingReport] = useState(null) // prompt 91: report id being deleted

  const [rfis, setRfis] = useState([])
  const [rfiForm, setRfiForm] = useState({ title: '', description: '' })
  const [submittingRfi, setSubmittingRfi] = useState(false)
  const [rfiSuccess, setRfiSuccess] = useState(false)
  const [expandedRfi, setExpandedRfi] = useState(null)

  const [deliveries, setDeliveries] = useState([])
  const [deliveryForm, setDeliveryForm] = useState({ material: '', vendor: '', expected_date: '', quantity: '', notes: '' })
  const [submittingDelivery, setSubmittingDelivery] = useState(false)
  const [deliverySuccess, setDeliverySuccess] = useState(false)
  const [showDeliveryForm, setShowDeliveryForm] = useState(false)
  const [updatingDelivery, setUpdatingDelivery] = useState(null)
  const [deliverySubTab, setDeliverySubTab] = useState('mine')

  const [milestones, setMilestones] = useState([])
  const [completingMilestone, setCompletingMilestone] = useState(null)

  const [subContacts, setSubContacts] = useState([])
  const [jobContacts, setJobContacts] = useState([])
  const [contactForm, setContactForm] = useState({ name: '', company: '', role: '', phone: '', email: '', notes: '' })
  const [showContactForm, setShowContactForm] = useState(false)
  const [submittingContact, setSubmittingContact] = useState(false)
  const [contactSuccess, setContactSuccess] = useState(false)

  const [directCosts, setDirectCosts] = useState([])
  const [dcForm, setDcForm] = useState({ cost_date: localToday(), description: '', vendor: '', category: 'Materials', amount: '', reason: '', notes: '', is_credit: false })
  const [dcFile, setDcFile] = useState(null)
  const [dcFileError, setDcFileError] = useState('')
  const [resubmitCostId, setResubmitCostId] = useState(null)
  const [resubmitForm, setResubmitForm] = useState({})
  const [resubmitFile, setResubmitFile] = useState(null)
  const [resubmitting, setResubmitting] = useState(false)
  const [resubmitErr, setResubmitErr] = useState('')
  const [submittingDc, setSubmittingDc] = useState(false)
  const [dcSuccess, setDcSuccess] = useState(false)
  const [dcError, setDcError] = useState('')
  const [showDcForm, setShowDcForm] = useState(false)
  const [costsSearch, setCostsSearch] = useState('')
  const [costsStatusFilter, setCostsStatusFilter] = useState('')
  const [expandedCost, setExpandedCost] = useState(null)
  const [costsPage, setCostsPage] = useState(1)

  // Vehicle log state
  const [assignedVehicles, setAssignedVehicles] = useState([])
  const [vehicleLogs, setVehicleLogs] = useState({})
  const [expandedVehicleId, setExpandedVehicleId] = useState(null)
  const [showVehicleLogForm, setShowVehicleLogForm] = useState(null)
  const [vehicleLogForm, setVehicleLogForm] = useState({ log_type: 'Weekly Miles', log_date: localToday(), mileage: '', notes: '', fuel_gallons: '', fuel_cost: '' })
  const [vehicleLogFile, setVehicleLogFile] = useState(null)
  const [submittingVehicleLog, setSubmittingVehicleLog] = useState(false)
  const [vehicleLogMsg, setVehicleLogMsg] = useState('')
  const [vehicleLogError, setVehicleLogError] = useState('')

  // Tool state
  const [myTools, setMyTools] = useState([])
  const [toolLogsField, setToolLogsField] = useState({})
  const [expandedToolFieldId, setExpandedToolFieldId] = useState(null)
  const [showToolLogForm, setShowToolLogForm] = useState(null)
  const [toolLogForm, setToolLogForm] = useState({ log_type: 'checkin', log_date: localToday(), notes: '' })
  const [submittingToolLog, setSubmittingToolLog] = useState(false)
  const [toolLogMsg, setToolLogMsg] = useState('')
  const [toolLogError, setToolLogError] = useState('')
  const [showPurchaseToolForm, setShowPurchaseToolForm] = useState(false)
  const [purchaseToolForm, setPurchaseToolForm] = useState({ name: '', category: 'Power Tools', brand: '', purchase_cost: '', purchase_date: localToday(), notes: '' })
  const [purchaseToolFile, setPurchaseToolFile] = useState(null)
  const [purchasingTool, setPurchasingTool] = useState(false)
  const [purchaseToolMsg, setPurchaseToolMsg] = useState('')

  const [jobDocs, setJobDocs] = useState([])
  const [uploadingDoc, setUploadingDoc] = useState(false)
  const [docCategory, setDocCategory] = useState('plans')
  const [filterDocCategory, setFilterDocCategory] = useState('all')

  const [punchItems, setPunchItems] = useState([])
  const [pendingInspections, setPendingInspections] = useState(null) // pending inspection count for the tile
  const [punchForm, setPunchForm] = useState({ title: '', description: '', due_date: '' })
  const [showPunchForm, setShowPunchForm] = useState(false)
  const [submittingPunch, setSubmittingPunch] = useState(false)
  const [updatingPunch, setUpdatingPunch] = useState(null)

  // Photo gallery & lightbox
  const [photoUrls, setPhotoUrls] = useState({})
  const [lightbox, setLightbox] = useState(null)
  const [standalonePhotos, setStandalonePhotos] = useState([])
  const [captionDraft, setCaptionDraft] = useState('')
  const [tagDraft, setTagDraft] = useState('')
  // Internal only (prompt 73): hide new uploads from the owner portal. Default OFF.
  const [internalOnlyDraft, setInternalOnlyDraft] = useState(false)
  const [reportPhotosInternal, setReportPhotosInternal] = useState(false)
  const [fabTag, setFabTag] = useState('')
  const [photoTagFilter, setPhotoTagFilter] = useState('all')
  const [uploadingGalleryPhoto, setUploadingGalleryPhoto] = useState(false)
  const [migration, setMigration] = useState(null)
  const [deletingPhoto, setDeletingPhoto] = useState(null)

  // Wizard + status + FAB + crew presets
  const [wizardStep, setWizardStep] = useState(1)
  const [todayReportStatus, setTodayReportStatus] = useState(null) // null | 'submitted' (a FINAL report today) | 'draft' (only a draft) | 'none'
  const [fabOpen, setFabOpen] = useState(false)
  const [fabCaption, setFabCaption] = useState('')
  const [fabCount, setFabCount] = useState(0)
  const fabInputRef = useRef(null)
  const [crewPresets, setCrewPresets] = useState([])
  const [showSavePreset, setShowSavePreset] = useState(false)
  const [presetNameDraft, setPresetNameDraft] = useState('')

  const [lookahead, setLookahead] = useState(null)
  const [lookaheadActivities, setLookaheadActivities] = useState([])
  const [lookaheadContracts, setLookaheadContracts] = useState([])
  const [lookaheadWeekStart, setLookaheadWeekStart] = useState(() => mondayOf(localToday()))
  const [showLAModal, setShowLAModal] = useState(false)
  const [editingLAActivity, setEditingLAActivity] = useState(null)
  const [laForm, setLaForm] = useState({})
  const [savingLA, setSavingLA] = useState(false)
  const [laError, setLaError] = useState('')
  const [submittingLA, setSubmittingLA] = useState(false)
  const [newLACoName, setNewLACoName] = useState('')
  const [newLACoManpower, setNewLACoManpower] = useState('')
  const [copyingLA, setCopyingLA] = useState(false)
  const laForecastInfo = useLookaheadForecastInfo(activeTab === 'lookahead' ? selectedJobId : null)
  const laForecast = laForecastInfo.days

  // Maintenance report (Landon Moore / JaxEm Fabrication LLC)
  const [maintenanceReports, setMaintenanceReports] = useState([])
  const [maintenanceForm, setMaintenanceForm] = useState({ report_date: '', equipment_name: '', current_hours: '', description: '' })
  const [maintenancePhotos, setMaintenancePhotos] = useState([]) // { path, name }
  const [uploadingMxPhoto, setUploadingMxPhoto] = useState(false)
  const [submittingMx, setSubmittingMx] = useState(false)
  const [sendingMxReport, setSendingMxReport] = useState(null)
  const [allVehicles, setAllVehicles] = useState([])
  const [mxPhotoUrls, setMxPhotoUrls] = useState({})

  useEffect(() => {
    async function load() {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { router.push('/login'); return }
      setUser(session.user)
      const { data: prof } = await supabase.from('profiles').select('*').eq('id', session.user.id).single()
      const devRole = localStorage.getItem('nvc_dev_role')
      const devIsSuperOverride = devRole === 'super' && prof?.role === 'principal'
      if (!devIsSuperOverride && (!prof || (prof.role !== 'super' && prof.role !== 'apm'))) { router.push('/login'); return }
      setProfile(devIsSuperOverride ? { ...prof, role: 'super' } : prof)
      let jobs
      if (devIsSuperOverride) {
        const { data: allJobs } = await supabase.from('jobs').select('*').eq('status', 'active').eq('is_preview_data', false).not('id', 'in', HIDDEN_TEST_JOB_IDS_IN).order('project_name')
        jobs = allJobs || []
      } else {
        const { data: assigns } = await supabase.from('pm_job_assignments').select('job_id, jobs(*)').eq('user_id', session.user.id)
        jobs = (assigns || []).map(a => a.jobs).filter(Boolean)
      }
      // prompt115: role-preview seed jobs never appear in the Field job list (both load paths),
      // and are gone before the ?job= / cover-url / auto-select logic below.
      // prompt122: plus the test/QA allowlist (TEST-QA-1013)
      jobs = jobs.filter(j => !isHiddenJob(j))
      setAssignedJobs(jobs)
      loadCoverUrls(jobs)
      // Bookmarkable links: /field?job=<id>&tab=lookahead&week=YYYY-MM-DD
      const params = new URLSearchParams(window.location.search)
      const pJob = params.get('job')
      const pTab = fieldTabFromParam(params.get('tab'))
      const pWeek = params.get('week')
      if (pWeek && /^\d{4}-\d{2}-\d{2}$/.test(pWeek)) setLookaheadWeekStart(mondayOf(pWeek))
      const linkedJob = jobs.find(j => j.id === pJob) || (pTab && jobs.length === 1 ? jobs[0] : null)
      if (linkedJob) { setSelectedJobId(linkedJob.id); if (pTab) setActiveTab(pTab) }
      else if (pTab) setPendingTab(pTab)
      await loadAssignedVehicles(session.user.id)
      await loadMyTools(session.user.id)
      if (prof?.full_name?.toLowerCase() === 'landon moore') { loadMaintenanceReports(); loadAllVehicles() }
    }
    load()
  }, [router])

  useEffect(() => {
    try { const s = localStorage.getItem('nv_crew_presets'); if (s) setCrewPresets(JSON.parse(s)) } catch {}
  }, [])

  useEffect(() => { if (selectedJobId) checkTodayReport() }, [selectedJobId])

  // Keep the project, tab and lookahead week in the URL so the view can be bookmarked
  useEffect(() => {
    if (!profile) return
    const params = new URLSearchParams()
    if (selectedJobId) params.set('job', selectedJobId)
    if (activeTab) params.set('tab', activeTab)
    else if (pendingTab) params.set('tab', pendingTab)
    if ((activeTab || pendingTab) === 'lookahead') params.set('week', lookaheadWeekStart)
    const qs = params.toString()
    const next = window.location.pathname + (qs ? `?${qs}` : '')
    if (next !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, '', next)
  }, [profile, selectedJobId, activeTab, pendingTab, lookaheadWeekStart])

  // Bell click: links like /field?job=…&tab=… (and the old bare 'rfis') open that job/tab.
  function openNotification(n) {
    const t = fieldTarget(n)
    if (t) {
      const job = t.job && assignedJobs.find(j => j.id === t.job)
      if (t.week && /^\d{4}-\d{2}-\d{2}$/.test(t.week)) setLookaheadWeekStart(mondayOf(t.week))
      if (job) {
        setSelectedJobId(job.id)
        if (t.tab) setActiveTab(t.tab)
        if (job.id === selectedJobId && t.tab === activeTab && t.tab === 'rfi') loadRfis()
      } else if (t.tab) {
        setPendingTab(t.tab)
      }
      return
    }
    if (n?.link?.startsWith('/')) router.push(n.link)
  }

  // Header "Lookahead" link: straight to the lookahead, picking a project first if needed
  function openLookaheadNav() {
    if (selectedJobId) { setActiveTab('lookahead'); return }
    if (assignedJobs.length === 1) { setSelectedJobId(assignedJobs[0].id); setActiveTab('lookahead'); return }
    setPendingTab('lookahead')
  }

  useEffect(() => { if (activeTab === 'daily') setWizardStep(1) }, [activeTab])
  useEffect(() => { setPendingInspections(null) }, [selectedJobId])

  useEffect(() => {
    if (!selectedJobId) return
    if (activeTab === 'daily') { loadDailyReports(); loadSubContacts() }
    else if (activeTab === 'rfi') loadRfis()
    else if (activeTab === 'deliveries') loadDeliveries()
    else if (activeTab === 'schedule') loadMilestones()
    else if (activeTab === 'subs') { loadSubContacts(); loadJobContacts() }
    else if (activeTab === 'costs') loadDirectCosts()
    else if (activeTab === 'docs') loadJobDocs()
    else if (activeTab === 'punch') loadPunchItems()
    else if (activeTab === 'photos') loadPhotoGallery()
    else if (activeTab === 'lookahead') { loadLookaheadData(); loadLookaheadContracts() }
    else if (activeTab === 'maintenance') { loadMaintenanceReports(); loadAllVehicles() }
  }, [selectedJobId, activeTab])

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

  // "Filed today" only when a FINAL report exists for today (prompt 85); a draft alone shows
  // "Draft – not finalized". select('*') (no maybeSingle) — two reports on one day are fine,
  // and status is read when migration 075 is applied (missing status = final).
  async function checkTodayReport() {
    const today = localToday()
    const { data } = await supabase.from('daily_reports').select('*').eq('job_id', selectedJobId).eq('report_date', today)
    const rows = visibleReports(data || [], { role: profile?.role, userId: user?.id })
    setTodayReportStatus(rows.some(isFinalReport) ? 'submitted' : rows.some(isDraftReport) ? 'draft' : 'none')
  }

  // Past reports: finals + this user's own drafts (Draft badge + Edit). RLS (075) returns the
  // same; filtered here too so nobody else's draft shows in the field app.
  async function loadDailyReports() {
    const { data } = await supabase.from('daily_reports').select('*').eq('job_id', selectedJobId).order('report_date', { ascending: false })
    setDailyReports(visibleReports(data || [], { role: profile?.role, userId: user?.id }))
  }
  async function loadRfis() {
    const { data } = await supabase.from('rfis').select('*').eq('job_id', selectedJobId).order('created_at', { ascending: false })
    setRfis(data || [])
  }
  async function loadDeliveries() {
    const { data } = await supabase.from('deliveries').select('*').eq('job_id', selectedJobId).order('expected_date', { ascending: true })
    setDeliveries(data || [])
  }
  async function loadMilestones() {
    const { data } = await supabase.from('milestones').select('*').eq('job_id', selectedJobId).order('due_date', { ascending: true })
    setMilestones(data || [])
  }
  async function loadSubContacts() {
    const { data: assigns } = await supabase.from('job_assignments').select('sub_email').eq('job_id', selectedJobId)
    const emails = (assigns || []).map(a => a.sub_email).filter(Boolean)
    if (emails.length === 0) { setSubContacts([]); return }
    const { data } = await supabase.from('sub_directory').select('*').in('email', emails)
    setSubContacts(data || [])
  }

  async function loadJobContacts() {
    const { data } = await supabase.from('job_contacts').select('*').eq('job_id', selectedJobId).order('created_at', { ascending: true })
    setJobContacts(data || [])
  }

  async function submitJobContact(e) {
    e.preventDefault()
    if (!contactForm.name.trim()) { alert('Name is required.'); return }
    setSubmittingContact(true)
    const { error } = await supabase.from('job_contacts').insert({
      job_id: selectedJobId,
      name: contactForm.name.trim(),
      company: contactForm.company || null,
      role: contactForm.role || null,
      phone: contactForm.phone || null,
      email: contactForm.email || null,
      notes: contactForm.notes || null,
    })
    if (!error) {
      setContactSuccess(true)
      setContactForm({ name: '', company: '', role: '', phone: '', email: '', notes: '' })
      setShowContactForm(false)
      await loadJobContacts()
      setTimeout(() => setContactSuccess(false), 3000)
    } else {
      alert('Error adding contact: ' + error.message)
    }
    setSubmittingContact(false)
  }

  async function loadDirectCosts() {
    const { data } = await supabase.from('direct_costs').select('*').eq('job_id', selectedJobId).order('cost_date', { ascending: false })
    setDirectCosts(data || [])
  }

  async function loadJobDocs() {
    const { data } = await supabase.from('job_documents').select('*').eq('job_id', selectedJobId).order('uploaded_at', { ascending: false })
    setJobDocs(data || [])
  }

  async function loadPunchItems() {
    try {
      const res = await fetch(`/api/punch-list?job_id=${selectedJobId}`)
      if (!res.ok) return
      const { items } = await res.json()
      setPunchItems(items || [])
    } catch {}
  }

  async function compressImage(file, maxWidth = 1200, quality = 0.82) {
    return new Promise(resolve => {
      const img = new Image()
      const url = URL.createObjectURL(file)
      img.onload = () => {
        URL.revokeObjectURL(url)
        const scale = Math.min(1, maxWidth / img.width)
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(img.width * scale)
        canvas.height = Math.round(img.height * scale)
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
        canvas.toBlob(
          blob => resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' })),
          'image/jpeg', quality
        )
      }
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file) }
      img.src = url
    })
  }

  function tp(path) { return path?.replace(/\.jpg$/i, '_thumb.jpg') ?? null }

  async function fetchPhotoUrls(paths) {
    const clean = [...new Set(paths.filter(Boolean))]
    if (!clean.length) return
    // Sign full paths + thumb variants in one batch call
    const toSign = [...new Set([...clean, ...clean.map(tp).filter(Boolean)])]
    const { data } = await supabase.storage.from('daily-report-photos').createSignedUrls(toSign, 7200)
    if (data) setPhotoUrls(prev => { const u = { ...prev }; data.forEach(d => { if (d.signedUrl) u[d.path] = d.signedUrl }); return u })
  }

  function openLightbox(photos, index = 0) {
    setLightbox({ photos, index })
    fetchPhotoUrls(photos.map(p => p.path).filter(Boolean))
  }

  async function loadPhotoGallery() {
    // Every row, in DB-side pages of 1,000 (prompt 90: a plain select stopped at 1,000).
    const { data, error: photoErr } = await fetchAllJobPhotos(supabase, selectedJobId)
    if (photoErr) console.error('job_photos query error:', photoErr.message)
    setStandalonePhotos(data || [])
    // Always refetch so Internal badges / photos changed from the job pages are current.
    const { data: rpts } = await supabase.from('daily_reports').select('*').eq('job_id', selectedJobId).order('report_date', { ascending: false })
    setDailyReports(visibleReports(rpts || [], { role: profile?.role, userId: user?.id }))
    // Site Photos lists FINAL reports' photos only (prompt 85); a draft's photos stay in the draft.
    const reports = publishedReports(rpts || [])
    // Batch-sign all URLs in one API call; loading="lazy" on <img> prevents browser from downloading off-screen images
    const allPaths = [
      ...(data || []).map(p => p.storage_path),
      ...reports.flatMap(r => (r.photos || []).map(p => p.path)),
    ]
    if (allPaths.length) fetchPhotoUrls(allPaths)
  }

  // Server route (prompt 85): migration 075 RLS lets browsers update only their own DRAFT
  // reports, and a file shared with a job photo / another report must never be removed.
  // /api/delete-photo drops the report element (or the job_photos row) and removes the
  // storage object only when nothing else uses it.
  async function deletePhoto(photo) {
    if (!window.confirm(photo.fromReport ? 'Remove this photo from the daily report?' : 'Delete this photo? This cannot be undone.')) return
    setDeletingPhoto(photo.path)
    try {
      const res = await authFetch('/api/delete-photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: selectedJobId, path: photo.path, fromReport: !!photo.fromReport, reportId: photo.reportId || null }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) throw new Error(data.error || `server returned ${res.status}; nothing was deleted`)
      await loadPhotoGallery()
    } catch (err) {
      alert('Delete failed: ' + err.message)
    } finally {
      setDeletingPhoto(null)
    }
  }

  async function uploadGalleryPhoto(file, captionOverride, tagOverride, internalOverride) {
    setUploadingGalleryPhoto(true)
    const ts = Date.now()
    const path = `${selectedJobId}/gallery/${ts}.jpg`
    // Capture time (EXIF / lastModified) from the ORIGINAL file — compressImage strips EXIF.
    const taken = await resolveTakenAt(file)
    const [compressed, thumb] = await Promise.all([compressImage(file, 1200, 0.82), compressImage(file, 400, 0.72)])
    let uploadError = null
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, 1200 * attempt))
      const { error } = await supabase.storage.from('daily-report-photos').upload(path, compressed)
      uploadError = error
      if (!uploadError) break
    }
    if (uploadError) { alert('Upload failed after 3 attempts. Check your connection and try again.'); setUploadingGalleryPhoto(false); return }
    await supabase.storage.from('daily-report-photos').upload(tp(path), thumb)
    const usedCaption = captionOverride !== undefined ? captionOverride : captionDraft
    const usedTag = tagOverride !== undefined ? tagOverride : tagDraft
    const usedInternal = internalOverride !== undefined ? !!internalOverride : internalOnlyDraft
    // internal_only true is never dropped: before migration 070 the insert is refused
    // (no owner-visible row) and the uploaded file + thumb are removed below.
    const { error: dbErr, migrationRequired } = await insertJobPhotoWithFallbacks(extra => insertWithGpsFallback(gps => supabase.from('job_photos').insert({ job_id: selectedJobId, super_id: user.id, storage_path: path, file_name: file.name, ...extra, taken_at: taken.takenAt, ...gps }), taken.gps), { caption: usedCaption || null, tag: usedTag || null, internal_only: usedInternal })
    if (migrationRequired) { await supabase.storage.from('daily-report-photos').remove([path, tp(path)]); alert(dbErr.message); setUploadingGalleryPhoto(false); return }
    if (dbErr) { alert('Photo saved to storage but could not save to gallery: ' + dbErr.message); setUploadingGalleryPhoto(false); return }
    if (captionOverride === undefined) setCaptionDraft('')
    if (tagOverride === undefined) setTagDraft('')
    await loadPhotoGallery()
    setUploadingGalleryPhoto(false)
  }

  async function migratePhotos() {
    const allPaths = [
      ...standalonePhotos.map(p => p.storage_path),
      ...dailyReports.flatMap(r => (r.photos || []).map(p => p.path)),
    ].filter(Boolean)
    if (!allPaths.length) return
    setMigration({ processed: 0, total: allPaths.length, done: false })
    for (let i = 0; i < allPaths.length; i++) {
      const path = allPaths[i]
      try {
        const { data: blob, error } = await supabase.storage.from('daily-report-photos').download(path)
        if (!error && blob) {
          const file = new File([blob], path.split('/').pop(), { type: 'image/jpeg' })
          const [compressed, thumb] = await Promise.all([compressImage(file, 1200, 0.82), compressImage(file, 400, 0.72)])
          if (compressed.size < file.size * 0.9) {
            await supabase.storage.from('daily-report-photos').upload(path, compressed, { upsert: true })
          }
          await supabase.storage.from('daily-report-photos').upload(tp(path), thumb, { upsert: true })
        }
      } catch {}
      setMigration(m => ({ ...m, processed: m.processed + 1 }))
    }
    setMigration(m => ({ ...m, done: true }))
    setPhotoUrls({})
    await loadPhotoGallery()
  }

  // Canonical /api/job-docs flow (signed upload + insert-document); the server
  // checks the job and stamps uploaded_by. No direct storage/table writes.
  async function uploadJobDoc(file) {
    setUploadingDoc(true)
    try {
      const out = await uploadJobDocument({ fetchFn: authFetch, putFn: fetch, jobId: selectedJobId, category: docCategory, file })
      if (out.error) alert(out.error)
      if (out.uploaded) await loadJobDocs()
    } finally {
      setUploadingDoc(false)
    }
  }

  // Called straight from the tap: openFile reserves the window before any await.
  async function openJobDoc(storagePath) {
    let errMsg = ''
    const url = await openFile(async () => {
      const r = await signedJobDocUrl({ fetchFn: authFetch, path: storagePath })
      if (r.error) errMsg = r.error
      return r.url || null
    })
    if (!url) alert('Could not open document' + (errMsg ? ': ' + errMsg : '. Please try again.'))
  }

  // Converted once per chosen file, so a retry reuses the same File (and its finished upload).
  function receiptUploadFile(file) {
    if (!convertedReceipts.has(file)) convertedReceipts.set(file, toJpegFile(file))
    return convertedReceipts.get(file)
  }

  function toJpegFile(file) {
    if (file.type === 'application/pdf' || file.name?.toLowerCase().endsWith('.pdf')) return Promise.resolve(file)
    return new Promise(resolve => {
      const img = new Image()
      const url = URL.createObjectURL(file)
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas')
          canvas.width = img.naturalWidth || 1920
          canvas.height = img.naturalHeight || 1080
          canvas.getContext('2d').drawImage(img, 0, 0)
          canvas.toBlob(blob => {
            URL.revokeObjectURL(url)
            const safeName = (file.name || 'receipt').replace(/\.[^.]+$/, '') + '.jpg'
            resolve(blob ? new File([blob], safeName, { type: 'image/jpeg' }) : file)
          }, 'image/jpeg', 0.92)
        } catch { URL.revokeObjectURL(url); resolve(file) }
      }
      img.onerror = () => {
        URL.revokeObjectURL(url)
        // canvas failed — pass the original file through with its own type and name
        resolve(file)
      }
      img.src = url
    })
  }

  async function submitDirectCost(e) {
    e.preventDefault()
    setDcFileError('')
    // A return can be typed as a negative amount; storage stays amount >= 0 + is_credit.
    const amt = normalizeDcAmount({ amount: dcForm.amount, is_credit: dcForm.is_credit })
    if (amt.error) { setDcError(amt.error); return }
    if (!dcFile) {
      setDcFileError('A receipt photo or PDF is required before submitting.')
      return
    }
    setSubmittingDc(true)
    setDcError('')
    try {
      const rowData = {
        job_id: selectedJobId, submitted_by: user.id,
        cost_date: dcForm.cost_date, description: dcForm.description,
        vendor: dcForm.vendor || null,
        category: dcForm.category, amount: amt.amount, is_credit: amt.is_credit,
        reason: dcForm.reason || null,
        notes: dcForm.notes || null,
        assigned_to: profile?.full_name || null,
        status: 'pending',
      }
      // Receipt goes straight to Storage; the API gets only { path, uploadReceipt }.
      const uploadFile = await receiptUploadFile(dcFile)
      const r = await uploadThenSend({
        fetchFn: authFetch, putFn: fetch, file: uploadFile, target: 'direct-cost-receipt', context: { job_id: selectedJobId },
        send: attachment => fetchJson(authFetch, '/api/direct-costs', jsonInit('POST', { ...rowData, attachment })),
      })
      if (!r.ok) {
        setDcError((r.stage === 'upload' ? 'Receipt upload failed: ' : 'Failed to save cost: ') + r.error)
        return
      }
      setDcSuccess(true)
      setDcForm({ cost_date: localToday(), description: '', vendor: '', category: 'Materials', amount: '', reason: '', notes: '', is_credit: false })
      setDcFile(null)
      setDcFileError('')
      setShowDcForm(false)
      await loadDirectCosts()
      setTimeout(() => setDcSuccess(false), 3000)
    } catch {
      setDcError('Network error. Please try again.')
    } finally {
      setSubmittingDc(false)
    }
  }

  async function submitResubmit(costId) {
    // A negative amount resubmits as a return (amount >= 0 + is_credit; lib/dc-amount.js).
    // A blank amount keeps the stored amount (same as the server); only is_credit is sent then.
    const blankAmount = resubmitForm.amount === undefined || resubmitForm.amount === null || String(resubmitForm.amount).trim() === ''
    const amt = blankAmount
      ? { amount: '', is_credit: !!resubmitForm.is_credit }
      : normalizeDcAmount({ amount: resubmitForm.amount, is_credit: resubmitForm.is_credit })
    if (amt.error) { setResubmitErr(amt.error); return }
    setResubmitting(true)
    setResubmitErr('')
    try {
      // A new receipt goes straight to Storage (for THIS cost); none keeps the current one.
      const uploadFile = resubmitFile ? await receiptUploadFile(resubmitFile) : null
      const r = await uploadThenSend({
        fetchFn: authFetch, putFn: fetch, file: uploadFile, target: 'dc-resubmit-receipt', context: { record_id: costId },
        send: attachment => fetchJson(authFetch, '/api/dc-review', jsonInit('POST', { action: 'resubmit', id: costId, ...resubmitForm, amount: amt.amount, is_credit: amt.is_credit, ...(attachment ? { attachment } : {}) })),
      })
      if (!r.ok) { setResubmitErr((r.stage === 'upload' ? 'Receipt upload failed: ' : '') + r.error); return }
      setResubmitCostId(null)
      setResubmitFile(null)
      setResubmitForm({})
      await loadDirectCosts()
    } catch {
      setResubmitErr('Network error. Please try again.')
    } finally {
      setResubmitting(false)
    }
  }

  async function openReceiptUrl(path) {
    const win = window.open('', '_blank')
    const r = await fetchJson(authFetch, `/api/direct-costs?receipt_path=${encodeURIComponent(path)}`)
    if (r.ok && r.data?.url) { win.location.href = r.data.url }
    else { win?.close(); alert('Could not open receipt: ' + (r.ok ? 'no link returned' : r.error)) }
  }

  async function loadAssignedVehicles(userId) {
    const res = await fetch('/api/vehicles')
    const json = await res.json()
    const mine = (json.data || []).filter(v => v.assigned_to === userId)
    setAssignedVehicles(mine)
  }

  async function loadMyTools(userId) {
    const res = await authFetch('/api/tools')
    const json = await res.json()
    // Checked-in / retired tools are unassigned on the server, so they drop off here.
    const mine = (json.data || []).filter(t => t.assigned_to === userId && t.status !== 'retired')
    setMyTools(mine)
  }

  async function loadAllVehicles() {
    const res = await fetch('/api/vehicles')
    const json = await res.json()
    setAllVehicles(json.data || [])
  }

  async function loadMaintenanceReports() {
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/maintenance-reports', { headers: { 'Authorization': `Bearer ${session?.access_token}` } })
    const json = await res.json()
    setMaintenanceReports(json.data || [])
    // Pre-load signed URLs for all report photos
    const allPaths = (json.data || []).flatMap(r => (r.photos || []).map(p => p.path || p))
    if (allPaths.length) {
      const { data: urls } = await supabase.storage.from('daily-report-photos').createSignedUrls(allPaths, 3600)
      if (urls) {
        const map = {}
        allPaths.forEach((path, i) => { if (urls[i]?.signedUrl) map[path] = urls[i].signedUrl })
        setMxPhotoUrls(map)
      }
    }
  }

  // Upload picked photos one at a time; names carry index + random so several
  // files picked in the same millisecond don't overwrite each other.
  async function uploadMaintenancePhotos(files) {
    if (!files.length) return
    setUploadingMxPhoto(true)
    const ts = Date.now()
    const failed = []
    for (const [i, file] of files.entries()) {
      try {
        const path = `maintenance/${user.id}/${uniquePhotoName(ts, i)}`
        const { error } = await supabase.storage.from('daily-report-photos').upload(path, file)
        if (error) { failed.push(error.message); continue }
        const { data: urlData } = await supabase.storage.from('daily-report-photos').createSignedUrl(path, 3600)
        if (urlData?.signedUrl) setMxPhotoUrls(prev => ({ ...prev, [path]: urlData.signedUrl }))
        setMaintenancePhotos(prev => [...prev, { path, name: file.name }])
      } catch (e) { failed.push(e.message) }
    }
    setUploadingMxPhoto(false)
    if (failed.length) alert(`${files.length - failed.length} of ${files.length} photos uploaded. ${failed[0]}`)
  }

  async function submitMaintenanceReport(e) {
    e.preventDefault()
    const { report_date, equipment_name, current_hours, description } = maintenanceForm
    if (!equipment_name.trim() || !description.trim() || !report_date) { alert('Equipment, date, and description are required.'); return }
    if (uploadingMxPhoto) { alert('Wait for photos to finish uploading.'); return }
    setSubmittingMx(true)
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/maintenance-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
      body: JSON.stringify({ report_date, equipment_name, current_hours: current_hours || null, description, photos: maintenancePhotos }),
    })
    const json = await res.json()
    if (json.data) {
      setMaintenanceReports(prev => [json.data, ...prev])
      setMaintenanceForm({ report_date: '', equipment_name: '', current_hours: '', description: '' })
      setMaintenancePhotos([])
    } else alert('Failed to save report: ' + (json.error || 'unknown error'))
    setSubmittingMx(false)
  }

  async function printMaintenanceReport(report) {
    const paths = (report.photos || []).map(p => p.path || p).filter(Boolean)
    let urls = {}
    if (paths.length) {
      const { data } = await supabase.storage.from('daily-report-photos').createSignedUrls(paths, 300)
      if (data) paths.forEach((path, i) => { if (data[i]?.signedUrl) urls[path] = data[i].signedUrl })
    }
    openMaintenanceReportPrint(report, urls)
  }

  async function sendMaintenanceReport(report) {
    if (sendingMxReport) return
    setSendingMxReport(report.id)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/maintenance-reports/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token}` },
        body: JSON.stringify({ report_id: report.id }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || `Send failed (${res.status})`)
      alert('Report sent to vivek@nvim.co and pwhite@nvim.co' + (json.photos_skipped ? `\n${json.photos_skipped} photo(s) could not be included in the PDF.` : ''))
    } catch (e) {
      alert('Error sending report: ' + e.message)
    } finally {
      setSendingMxReport(null)
    }
  }

  async function deleteMxReport(id) {
    if (!confirm('Delete this maintenance report?')) return
    const { data: { session } } = await supabase.auth.getSession()
    await fetch(`/api/maintenance-reports?id=${id}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${session?.access_token}` } })
    setMaintenanceReports(prev => prev.filter(r => r.id !== id))
  }

  async function loadLookaheadData(weekOverride) {
    const wk = weekOverride || lookaheadWeekStart
    const res = await fetch(`/api/lookaheads?job_id=${selectedJobId}&week_start=${wk}`)
    const { data } = await res.json()
    if (data && data.length > 0) {
      setLookahead(data[0])
      setLookaheadActivities(data[0].lookahead_activities || [])
    } else {
      setLookahead(null)
      setLookaheadActivities([])
    }
  }

  async function loadLookaheadContracts() {
    const { data } = await supabase.from('subcontracts').select('id, vendor_name').eq('job_id', selectedJobId).order('vendor_name')
    setLookaheadContracts(data || [])
  }

  async function createLookahead() {
    const res = await fetch('/api/lookaheads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_id: selectedJobId, week_start_date: lookaheadWeekStart, submitted_by: user?.id }),
    })
    const { data, error } = await res.json()
    if (error) { alert(error); return }
    setLookahead(data)
    setLookaheadActivities([])
  }

  function openAddLAActivity(date) {
    setEditingLAActivity(null)
    setLaForm({
      planned_date: date, end_date: '', description: '', location: '',
      responsible_type: 'own_crew', sub_id: '', other_company_name: '',
      manpower: '', equipment: '', additional_companies: [],
      materials_status: 'needed', inspection_required: false,
      inspection_scheduled: false, preceding_work_complete: false,
      committed: false, constraints: '', constraints_notes: '',
    })
    setNewLACoName('')
    setNewLACoManpower('')
    setLaError('')
    setShowLAModal(true)
  }

  function openEditLAActivity(act) {
    setEditingLAActivity(act)
    setLaForm({ ...act, end_date: act.end_date || '', additional_companies: act.additional_companies || [] })
    setNewLACoName('')
    setNewLACoManpower('')
    setLaError('')
    setShowLAModal(true)
  }

  async function saveLAActivity() {
    if (activityProblem(laForm)) return
    setSavingLA(true)
    setLaError('')
    try {
      const res = await fetch('/api/lookahead-activities', {
        method: editingLAActivity ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingLAActivity ? { ...laForm, id: editingLAActivity.id } : { ...laForm, lookahead_id: lookahead.id }),
      })
      const { data, error, warning } = await res.json().catch(() => ({}))
      // Keep the form open with the input intact so nothing is lost
      if (!res.ok || !data) { setLaError(error || `Server error (${res.status})`); return }
      setLookaheadActivities(prev => editingLAActivity ? prev.map(a => a.id === data.id ? data : a) : [...prev, data])
      setShowLAModal(false)
      if (warning) alert(warning)
    } catch (e) {
      setLaError(e.message || 'Network error')
    } finally {
      setSavingLA(false)
    }
  }

  async function deleteLAActivity(actId) {
    if (!confirm('Delete this activity?')) return
    const backup = lookaheadActivities.find(a => a.id === actId)
    setLookaheadActivities(prev => prev.filter(a => a.id !== actId))
    const res = await fetch('/api/lookahead-activities', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: actId }),
    })
    if (!res.ok) {
      setLookaheadActivities(prev => backup ? [...prev, backup] : prev)
      alert('Failed to delete activity.')
    }
  }

  async function submitLookaheadFromField() {
    if (!lookahead) return
    setSubmittingLA(true)
    const { data, error, warning } = await lookaheadApi.setLookaheadStatus(lookahead.id, 'submitted')
    setSubmittingLA(false)
    if (data) setLookahead(prev => ({ ...prev, ...data }))
    if (error) alert(`Failed to submit lookahead: ${error}`)
    else if (warning) alert(warning)
  }

  async function copyLAFromLastWeek() {
    setCopyingLA(true)
    const { data, added, error, warning } = await lookaheadApi.copyFromLastWeek(selectedJobId, lookaheadWeekStart, user?.id)
    setCopyingLA(false)
    if (error) { alert(error); return }
    setLookahead(data)
    setLookaheadActivities(data?.lookahead_activities || [])
    alert(warning || (added ? `Copied ${added} unfinished activit${added === 1 ? 'y' : 'ies'} from last week.` : 'Nothing to copy: last week has no unfinished activities that aren\'t already here.'))
  }

  // Status chip and Move to day: save just those fields, show the change at once
  async function patchLAActivity(act, fields) {
    setLookaheadActivities(prev => prev.map(a => a.id === act.id ? { ...a, ...fields } : a))
    const { data, error, warning } = await lookaheadApi.updateActivity(act.id, fields)
    if (error) {
      setLookaheadActivities(prev => prev.map(a => a.id === act.id ? act : a))
      alert(`Could not save: ${error}`)
      return
    }
    setLookaheadActivities(prev => prev.map(a => a.id === act.id ? data : a))
    if (warning) alert(warning)
  }

  async function duplicateLAActivity(act) {
    const { data, error, warning } = await lookaheadApi.duplicateActivity(act)
    if (error) { alert(`Could not duplicate: ${error}`); return }
    setLookaheadActivities(prev => [...prev, data])
    if (warning) alert(warning)
  }

  function shiftLookaheadWeek(delta) {
    const newStart = addDays(lookaheadWeekStart, delta * 7)
    setLookaheadWeekStart(newStart)
    setLookahead(null)
    setLookaheadActivities([])
    loadLookaheadData(newStart)
  }

  function printLookahead() {
    if (!lookahead) return
    const selectedJob = assignedJobs.find(j => j.id === selectedJobId)
    openLookaheadPrint({ job: selectedJob, lookahead, weekStart: lookaheadWeekStart, activities: lookaheadActivities, contracts: lookaheadContracts, forecast: laForecast })
  }

  async function loadToolLogsForTool(toolId) {
    const res = await fetch(`/api/tool-logs?tool_id=${toolId}`)
    const json = await res.json()
    setToolLogsField(prev => ({ ...prev, [toolId]: json.data || [] }))
  }

  async function submitToolLog(e, tool) {
    e.preventDefault()
    setSubmittingToolLog(true)
    setToolLogError('')
    // The server sets logged_by from the session and updates the tool itself
    // (check in → unassigned + available; lost → Lost; damage/maintenance → In Repair).
    const rowData = {
      tool_id: tool.id,
      log_type: toolLogForm.log_type,
      log_date: toolLogForm.log_date,
      notes: toolLogForm.notes || null,
    }
    let json
    try {
      const res = await authFetch('/api/tool-logs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rowData) })
      json = await res.json().catch(() => ({}))
      if (!res.ok && !json.error) json.error = `Could not save (HTTP ${res.status}).`
    } catch (err) { json = { error: err.message || 'Could not save.' } }
    if (json.error) { setToolLogError(json.error); setSubmittingToolLog(false); return }
    setToolLogsField(prev => ({ ...prev, [tool.id]: [json.data, ...(prev[tool.id] || [])] }))
    if (json.tool && json.tool.assigned_to !== tool.assigned_to) {
      setMyTools(prev => prev.filter(t => t.id !== tool.id))
    } else if (json.tool) {
      setMyTools(prev => prev.map(t => t.id === tool.id ? { ...t, ...json.tool } : t))
    }
    setToolLogForm({ log_type: 'checkin', log_date: localToday(), notes: '' })
    setShowToolLogForm(null)
    setToolLogMsg('Saved.')
    setTimeout(() => setToolLogMsg(''), 3000)
    setSubmittingToolLog(false)
  }

  async function loadVehicleLogsForVehicle(vehicleId) {
    const r = await fetchJson(authFetch, `/api/vehicle-logs?vehicle_id=${vehicleId}`)
    if (!r.ok) { setVehicleLogError('Could not load logs: ' + r.error); return }
    setVehicleLogs(prev => ({ ...prev, [vehicleId]: r.data?.data || [] }))
  }

  async function submitVehicleLog(e, vehicleId) {
    e.preventDefault()
    if (submittingVehicleLog) return
    setSubmittingVehicleLog(true)
    setVehicleLogError('')
    const rowData = {
      vehicle_id: vehicleId,
      logged_by: user?.id,
      log_type: vehicleLogForm.log_type,
      log_date: vehicleLogForm.log_date,
      mileage: vehicleLogForm.mileage ? parseInt(vehicleLogForm.mileage) : null,
      notes: vehicleLogForm.notes || null,
      fuel_gallons: vehicleLogForm.fuel_gallons ? parseFloat(vehicleLogForm.fuel_gallons) : null,
      fuel_cost: vehicleLogForm.fuel_cost ? parseFloat(vehicleLogForm.fuel_cost) : null,
    }
    try {
      // Photo goes straight to Storage; the API gets only { path, uploadReceipt }.
      const r = await uploadThenSend({
        fetchFn: authFetch, putFn: fetch, file: vehicleLogFile, target: 'vehicle-photo', context: { vehicle_id: vehicleId },
        send: attachment => fetchJson(authFetch, '/api/vehicle-logs', jsonInit('POST', attachment ? { ...rowData, attachment } : rowData)),
      })
      if (!r.ok) { setVehicleLogError((r.stage === 'upload' ? 'Photo upload failed: ' : '') + r.error); return }
      setVehicleLogs(prev => ({ ...prev, [vehicleId]: [r.data.data, ...(prev[vehicleId] || [])] }))
      setVehicleLogForm({ log_type: 'Weekly Miles', log_date: localToday(), mileage: '', notes: '', fuel_gallons: '', fuel_cost: '' })
      setVehicleLogFile(null)
      setShowVehicleLogForm(null)
      setVehicleLogMsg('Log saved.')
      setTimeout(() => setVehicleLogMsg(''), 3000)
    } catch (err) {
      setVehicleLogError('Network error. Please try again.')
    } finally {
      setSubmittingVehicleLog(false)
    }
  }

  function openVehiclePhoto(path) {
    if (!path) return
    window.open(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/vehicle-photos/${path}`, '_blank')
  }

  async function uploadReportPhotos(files) {
    if (!files.length) return
    setUploadingPhoto(true)
    const ts = Date.now()
    const failed = []
    for (const [i, file] of files.entries()) {
      try {
        const path = `${selectedJobId}/${uniquePhotoName(ts, i)}`
        const [compressed, thumb] = await Promise.all([compressImage(file, 1200, 0.82), compressImage(file, 400, 0.72)])
        const { error } = await supabase.storage.from('daily-report-photos').upload(path, compressed)
        if (error) { failed.push(error.message); continue }
        await supabase.storage.from('daily-report-photos').upload(tp(path), thumb)
        setReportPhotos(prev => [...prev, { path, caption: '', name: file.name, ...(reportPhotosInternal ? { internal_only: true } : {}) }])
      } catch (e) { failed.push(e.message) }
    }
    setUploadingPhoto(false)
    if (failed.length) alert(`${files.length - failed.length} of ${files.length} photos uploaded. ${failed[0]}`)
  }

  async function openReportPhoto(path) {
    const win = window.open('', '_blank')
    const { data } = await supabase.storage.from('daily-report-photos').createSignedUrl(path, 3600)
    if (data?.signedUrl) { win.location.href = data.signedUrl }
    else { win.close(); alert('Could not open photo. Please try again.') }
  }

  function resetDailyWizard() {
    setDailyForm({ report_date: localToday(), weather: '', weather_temp: '', weather_delay: false, crew_count: '', work_performed: '', issues: '', safety_observations: '', toolbox_talk: '' })
    setCrewLog([{ name: '', company: '', trade: '', hours: '' }])
    setEquipmentLog([])
    setMaterialsLog([])
    setVisitorsLog([])
    setSubActivityLog([])
    setReportPhotos([])
    setReportPhotosInternal(false)
    setEditingReportId(null)
    savedReportIdRef.current = null
    setWizardStep(1)
  }

  // Reload the wizard from a saved draft (Edit) — saving again PATCHes it, never a second insert.
  function startEditDraft(r) {
    const t = v => (v == null ? '' : String(v))
    setDailyForm({ report_date: r.report_date || localToday(), weather: t(r.weather), weather_temp: t(r.weather_temp), weather_delay: r.weather_delay === true, crew_count: t(r.crew_count), work_performed: t(r.work_performed), issues: t(r.issues), safety_observations: t(r.safety_observations), toolbox_talk: t(r.toolbox_talk) })
    setCrewLog(Array.isArray(r.crew_log) && r.crew_log.length ? r.crew_log.map(c => ({ name: '', company: '', trade: '', hours: '', ...c })) : [{ name: '', company: '', trade: '', hours: '' }])
    setEquipmentLog(Array.isArray(r.equipment_log) ? r.equipment_log : [])
    setMaterialsLog(Array.isArray(r.materials_delivered) ? r.materials_delivered : [])
    setVisitorsLog(Array.isArray(r.visitors) ? r.visitors : [])
    setSubActivityLog(Array.isArray(r.subcontractor_activity) ? r.subcontractor_activity : [])
    setReportPhotos(Array.isArray(r.photos) ? r.photos.filter(p => p?.path) : [])
    setReportPhotosInternal(false)
    setEditingReportId(r.id)
    setWizardStep(1)
    setExpandedReport(null)
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // Prompt 91: permanently delete a report (draft or final) through DELETE /api/daily-reports.
  // Shown only where canDeleteReport is true (a super: their own reports). The confirm names the
  // date and, when the report logged deliveries, says they are kept. If the report open in the
  // wizard is the one deleted, the form is cleared. API refusals show the server's text.
  async function deleteReport(r) {
    if (!r?.id || deletingReport) return
    setDeletingReport(r.id)
    try {
      const n = await countReportDeliveries(supabase, r)
      if (!window.confirm(deleteReportConfirm(r, n))) return
      const res = await deleteDailyReport(authFetch, r.id)
      if (editingReportId === r.id || savedReportIdRef.current === r.id) { resetDailyWizard(); setDailySuccess(false) }
      if (expandedReport === r.id) setExpandedReport(null)
      if (versionsReportId === r.id) setVersionsReportId(null)
      await loadDailyReports()
      await checkTodayReport()
      if (res?.warning) alert(res.warning)
    } catch (err) {
      alert(err.message)
    } finally {
      setDeletingReport(null)
    }
  }
  const myReportAuth = () => ({ role: profile?.role, userId: user?.id })

  // Save draft (finalize=false) or "Finalize – 100% complete" (finalize=true). All writes go
  // through /api/daily-reports (lib/daily-report-client) — never a browser insert — so the
  // server sets super_id, checks the job, and creates deliveries once, on finalize only.
  async function submitDailyReport(finalize = false) {
    if (submittingDailyRef.current) return
    if (finalize && !dailyForm.work_performed.trim()) { alert('Work performed is required to finalize.'); return }
    if (!dailyForm.report_date) { alert('Pick the report date.'); return }
    if (uploadingPhoto) { alert('Wait for photos to finish uploading.'); return }
    // Only FINAL reports on that date count as "already exists" (prompt 85).
    const dup = duplicateReportMessage(dailyForm.report_date, finalReportDates(dailyReports, { excludeId: editingReportId }))
    if (dup && !window.confirm(dup)) return
    if (finalize && !window.confirm(FINALIZE_CONFIRM)) return
    submittingDailyRef.current = true
    setSubmittingDaily(true)
    try {
      const payload = {
        job_id: selectedJobId,
        ...dailyForm,
        crew_log: crewLog,
        equipment_log: equipmentLog,
        materials_delivered: materialsLog,
        visitors: visitorsLog,
        subcontractor_activity: subActivityLog,
        photos: reportPhotos,
      }
      const { report, warning } = await saveDailyReport(authFetch, { id: editingReportId || savedReportIdRef.current, payload, finalize })
      if (report?.id) savedReportIdRef.current = report.id
      if (warning) alert(warning)
      setDailySuccess(finalize ? 'final' : 'draft')
      resetDailyWizard()
      await loadDailyReports()
      await checkTodayReport()
      setTimeout(() => setDailySuccess(false), 3000)
    } catch (err) {
      alert(err.message || 'Could not save the daily report.')
    } finally {
      submittingDailyRef.current = false
      setSubmittingDaily(false)
    }
  }

  function attachPickedPhotos(elements) {
    setReportPhotos(prev => {
      const have = new Set(prev.map(p => p.path))
      return [...prev, ...elements.filter(el => !have.has(el.path))]
    })
  }

  async function submitRfi(e) {
    e.preventDefault()
    const title = rfiForm.title.trim()
    const description = rfiForm.description.trim()
    if (!title || !description) { alert('Add a subject and the details of your question.'); return }
    setSubmittingRfi(true)
    // Server assigns the next RFI # for the job, status open, super_id = you, and
    // emails the PM. No browser insert (it could not number the RFI).
    let json = {}
    try {
      const res = await authFetch('/api/rfis/staff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job_id: selectedJobId, title, description }) })
      json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`)
    } catch (err) {
      alert(`Failed to submit RFI: ${err.message || 'please try again.'}`)
      setSubmittingRfi(false)
      return
    }
    setRfiSuccess(true)
    setRfiForm({ title: '', description: '' })
    await loadRfis()
    setTimeout(() => setRfiSuccess(false), 3000)
    setSubmittingRfi(false)
  }

  async function submitDelivery(e) {
    e.preventDefault()
    setSubmittingDelivery(true)
    const { error } = await supabase.from('deliveries').insert({
      job_id: selectedJobId, super_id: user.id,
      material: deliveryForm.material,
      vendor: deliveryForm.vendor || null,
      expected_date: deliveryForm.expected_date || null,
      quantity: deliveryForm.quantity || null,
      notes: deliveryForm.notes || null,
      status: 'pending',
    })
    if (error) {
      alert('Failed to log delivery. Please try again.')
      setSubmittingDelivery(false)
      return
    }
    setDeliverySuccess(true)
    setDeliveryForm({ material: '', vendor: '', expected_date: '', quantity: '', notes: '' })
    setShowDeliveryForm(false)
    await loadDeliveries()
    setTimeout(() => setDeliverySuccess(false), 3000)
    setSubmittingDelivery(false)
  }

  async function markDeliveryReceived(id) {
    setUpdatingDelivery(id)
    await supabase.from('deliveries').update({ status: 'received', received_date: localToday() }).eq('id', id)
    await loadDeliveries()
    setUpdatingDelivery(null)
  }

  async function completeMilestone(id) {
    setCompletingMilestone(id)
    await supabase.from('milestones').update({ status: 'complete', completed_date: localToday() }).eq('id', id)
    await loadMilestones()
    setCompletingMilestone(null)
  }

  useEffect(() => {
    if (!lightbox) return
    const onKey = e => { if (e.key === 'Escape') setLightbox(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox])

  const selectedJob = assignedJobs.find(j => j.id === selectedJobId)
  // prompt115 belt-and-suspenders: the project picker/counts skip preview jobs even if a later setAssignedJobs adds one
  const listedJobs = assignedJobs.filter(j => !isHiddenJob(j))
  const answeredRfis = rfis.filter(r => r.status === 'answered').length
  const totalGalleryPhotos = standalonePhotos.length + publishedReports(dailyReports).reduce((a, r) => a + (r.photos?.length || 0), 0)

  if (!profile) return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--nv-surface-alt)', color: 'var(--nv-text-secondary)' }}>Loading...</div>

  return (
    <div style={s.page}>
      <header style={s.header} className="rx-safe-top">
        <div style={s.headerInner}>
          <div style={s.logoRow}>
            <img src="/logo.png" alt="NV Construction" style={s.logoImg} />
            <div>
              <div style={s.logoName}>NV Construction</div>
              <div style={s.logoSub}>{profile?.full_name || 'Field Portal'}</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginLeft: 'auto' }}>
            {listedJobs.length > 0 && (
              <button onClick={openLookaheadNav} style={{ ...s.signOut, display: 'flex', alignItems: 'center', gap: '6px', color: activeTab === 'lookahead' ? 'var(--nv-orange-text)' : 'var(--nv-text-primary)', borderColor: activeTab === 'lookahead' ? '#fdba74' : 'var(--nv-border)', fontWeight: 600 }}>
                <span style={{ display: 'flex', transform: 'scale(0.8)' }}>{IC.lookahead}</span>Lookahead
              </button>
            )}
            <NotificationBell onOpen={openNotification} />
            <button style={s.signOut} onClick={async () => { await supabase.auth.signOut(); router.push('/login') }}>Sign out</button>
          </div>
        </div>
      </header>

      <main style={s.main} className="rx-main">
        {listedJobs.length === 0 ? (
          <div style={s.empty}>You have not been assigned to any jobs yet.<br />Contact NV Construction to get started.</div>
        ) : (
          <>
            {!selectedJobId && (
              <>
                <div style={{ marginBottom: '1.25rem' }}>
                  <h2 style={{ margin: 0, fontSize: '20px', fontWeight: '800', color: 'var(--nv-text-primary)' }}>Your Projects</h2>
                  {pendingTab === 'lookahead' && (
                    <div style={{ marginTop: '8px', fontSize: '14px', color: 'var(--nv-orange-text)', display: 'flex', gap: '10px', alignItems: 'center' }}>
                      Pick a project to open its 2-week lookahead.
                      <button onClick={() => setPendingTab('')} style={{ background: 'none', border: 'none', color: 'var(--nv-text-secondary)', fontSize: '13px', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}>Cancel</button>
                    </div>
                  )}
                </div>
                {listedJobs.length > 1 && (
                  <input type="search" placeholder="Search projects..." value={jobSearch} onChange={e => setJobSearch(e.target.value)} style={{ ...s.input, marginBottom: '1rem' }} />
                )}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  {listedJobs
                    .filter(j => !jobSearch || j.project_name?.toLowerCase().includes(jobSearch.toLowerCase()) || String(j.job_number || '').includes(jobSearch))
                    .map(j => (
                      <div key={j.id} onClick={() => { setSelectedJobId(j.id); setJobSearch(''); if (pendingTab) { setActiveTab(pendingTab); setPendingTab('') } }} style={{ cursor: 'pointer', background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '10px', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                        <div style={{ position: 'relative', paddingBottom: '58%', background: 'var(--nv-surface-inset)', overflow: 'hidden' }}>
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
                </div>
              </>
            )}

            {selectedJobId && (
              <>
                {!activeTab && selectedJob && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '1rem' }}>
                    {listedJobs.length > 1 && (
                      <button onClick={() => { setSelectedJobId(''); setActiveTab('') }} style={{ padding: '5px 12px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border)', borderRadius: '7px', color: 'var(--nv-text-primary)', fontSize: '14px', fontWeight: '600', cursor: 'pointer', flexShrink: 0 }}>← Projects</button>
                    )}
                    <div>
                      <div style={{ fontSize: '16px', fontWeight: '800', color: 'var(--nv-text-primary)' }}>#{selectedJob.job_number} — {selectedJob.project_name}</div>
                      {selectedJob.location && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{selectedJob.location}</div>}
                    </div>
                  </div>
                )}
                {!activeTab && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '0.5rem' }}>
                    {[
                      { key: 'daily', icon: IC.daily, label: 'Daily Reports', count: dailyReports.length || null, alert: todayReportStatus === 'none' || todayReportStatus === 'draft', alertLabel: todayReportStatus === 'draft' ? 'Draft – not finalized' : 'No report today', successLabel: todayReportStatus === 'submitted' ? '✓ Filed today' : null },
                      { key: 'rfi', icon: IC.rfi, label: 'RFIs', count: rfis.length || null, alert: answeredRfis > 0, alertLabel: `${answeredRfis} answered` },
                      { key: 'deliveries', icon: IC.deliveries, label: 'Deliveries', count: deliveries.length || null },
                      { key: 'schedule', icon: IC.schedule, label: 'Schedule', count: milestones.filter(m => m.status !== 'complete').length || null, alertLabel: milestones.filter(m => m.status === 'delayed').length > 0 ? `${milestones.filter(m => m.status === 'delayed').length} delayed` : null, alert: milestones.filter(m => m.status === 'delayed').length > 0 },
                      { key: 'subs', icon: IC.subs, label: 'Contacts', count: (jobContacts.length + subContacts.length) || null },
                      { key: 'costs', icon: IC.costs, label: 'Direct Costs', count: directCosts.length || null },
                      { key: 'docs', icon: IC.docs, label: 'Documents', count: jobDocs.length || null },
                      // Every job (residential + commercial since prompt67d): inspections (/api/res-inspections).
                      { key: 'inspections', icon: IC.punch, label: 'Inspections', count: pendingInspections || null },
                      { key: 'punch', icon: IC.punch, label: 'Punch List', count: punchItems.filter(p => p.status === 'open').length || null, alert: punchItems.filter(p => p.status === 'open').length > 0, alertLabel: `${punchItems.filter(p => p.status === 'open').length} open` },
                      { key: 'photos', icon: IC.photos, label: 'Site Photos', count: totalGalleryPhotos || null },
                      { key: 'vehicles', icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M1 3h15v13H1z"/><path d="M16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>, label: 'My Vehicle', count: assignedVehicles.length || null },
                      { key: 'tools', icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>, label: 'My Tools', count: myTools.length || null },
                      { key: 'lookahead', icon: IC.lookahead, label: '2-Week Lookahead', count: lookaheadActivities.length || null },
                      ...(profile?.full_name?.toLowerCase() === 'landon moore' ? [{ key: 'maintenance', icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93l-1.41 1.41"/><path d="M3 12h1M20 12h1M12 3v1M12 20v1M5.63 5.63l1.41 1.41M16.95 16.95l1.41 1.41M5.63 18.37l1.41-1.41M16.95 7.05l1.41-1.41"/></svg>, label: 'Maintenance Report', count: maintenanceReports.length || null }] : []),
                    ].map(item => (
                      <button key={item.key} onClick={() => setActiveTab(item.key)} style={{ background: 'var(--nv-surface)', border: `1px solid ${item.alert ? '#fdba74' : 'var(--nv-border)'}`, borderRadius: '12px', padding: '1.25rem', textAlign: 'left', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <span style={{ color: item.alert ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)', display: 'flex', lineHeight: 1 }}>{item.icon}</span>
                        <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)', lineHeight: '1.3' }}>{item.label}</span>
                        {item.successLabel ? (
                          <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-green-bg)', color: 'var(--nv-green)', border: '1px solid var(--nv-green-border)' }}>{item.successLabel}</span>
                        ) : (item.count || item.alert) ? (
                          <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: item.alert ? '#fff7ed' : 'var(--nv-surface-inset)', color: item.alert ? 'var(--nv-orange-text)' : 'var(--nv-text-tertiary)', border: `1px solid ${item.alert ? '#fdba74' : 'var(--nv-border-strong)'}` }}>
                            {item.alert && item.alertLabel ? item.alertLabel : item.count}
                          </span>
                        ) : <span style={{ fontSize: '12px', color: 'var(--nv-text-primary)' }}>Tap to open</span>}
                      </button>
                    ))}
                  </div>
                )}

                {!activeTab && selectedJob && (
                  <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', padding: '0.75rem 1rem', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '10px', marginBottom: '1rem' }}>
                    {selectedJob.location && (
                      <div>
                        <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '2px' }}>Location</div>
                        <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{selectedJob.location}</div>
                      </div>
                    )}
                    {selectedJob.start_date && (
                      <div>
                        <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '2px' }}>Day on Project</div>
                        <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>Day {Math.max(1, Math.floor((Date.now() - new Date(selectedJob.start_date)) / 86400000) + 1)}</div>
                      </div>
                    )}
                    <div>
                      <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase', marginBottom: '2px' }}>Status</div>
                      <div style={{ fontSize: '13px', color: selectedJob.status === 'active' ? 'var(--nv-green)' : 'var(--nv-text-secondary)', textTransform: 'capitalize' }}>{selectedJob.status || 'Active'}</div>
                    </div>
                  </div>
                )}

                {activeTab && (
                  <div style={{ position: 'sticky', top: '64px', zIndex: 9, background: 'var(--nv-surface-alt)', borderBottom: '1px solid var(--nv-border-dim)', margin: '0 -1.5rem', padding: '0 1.5rem', marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '14px', height: '52px' }}>
                    <button style={{ padding: '7px 14px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', color: 'var(--nv-text-secondary)', fontSize: '14px', fontWeight: '700', cursor: 'pointer', flexShrink: 0, display: 'flex', alignItems: 'center', gap: '5px' }} onClick={() => setActiveTab('')}>{IC.arrowL} Back</button>
                    <span style={{ fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {{ daily: 'Daily Reports', rfi: 'RFIs', deliveries: 'Deliveries', schedule: 'Schedule', subs: 'Contacts', costs: 'Direct Costs', docs: 'Documents', punch: 'Punch List', inspections: 'Inspections', photos: 'Site Photos', vehicles: 'My Vehicle', tools: 'My Tools', lookahead: '2-Week Lookahead', maintenance: 'Maintenance Report' }[activeTab]}
                    </span>
                  </div>
                )}

                {/* DAILY REPORTS */}
                {activeTab === 'daily' && (
                  <>
                    {dailySuccess && <div style={s.success}>{dailySuccess === 'final' ? 'Daily report finalized.' : 'Draft saved — finish it any time, then tap Finalize.'}</div>}

                    {/* Wizard card */}
                    <div style={s.card}>
                      {editingReportId && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)', borderRadius: '8px', padding: '8px 12px', marginBottom: '1rem', fontSize: '14px', color: 'var(--nv-yellow)' }}>
                          <span><span style={DRAFT_BADGE}>Draft</span> Editing your draft for {new Date(dailyForm.report_date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button type="button" onClick={resetDailyWizard} disabled={submittingDaily} style={{ minHeight: '44px', padding: '0 14px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '14px', fontWeight: 700, color: 'var(--nv-text-primary)', cursor: 'pointer' }}>Start a new report</button>
                            {(() => {
                              const open = dailyReports.find(x => x.id === editingReportId)
                              return open && canDeleteReport(myReportAuth(), open) && !isPreviewActive() ? (
                                <button type="button" onClick={() => deleteReport(open)} disabled={submittingDaily || deletingReport === open.id} style={{ ...DELETE_BUTTON, opacity: deletingReport === open.id ? 0.6 : 1 }}>{deletingReport === open.id ? 'Deleting…' : 'Delete'}</button>
                              ) : null
                            })()}
                          </div>
                        </div>
                      )}
                      {/* Progress bar */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '1.25rem' }}>
                        {['Date & Weather', 'Work Summary', 'Crew & Activity', 'Photos & Finalize'].map((label, i) => (
                          <div key={i} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', cursor: i < wizardStep ? 'pointer' : 'default' }} onClick={() => { if (i < wizardStep) setWizardStep(i + 1) }}>
                            <div style={{ height: '3px', width: '100%', borderRadius: '2px', background: i < wizardStep ? '#e8590c' : i === wizardStep - 1 ? '#e8590c' : 'var(--nv-surface-inset)', opacity: i < wizardStep ? 1 : i === wizardStep - 1 ? 1 : 0.4 }} />
                            <span style={{ fontSize: '12px', color: i === wizardStep - 1 ? 'var(--nv-orange-text)' : i < wizardStep ? 'var(--nv-text-secondary)' : 'var(--nv-text-primary)', fontWeight: '700', letterSpacing: '0.5px', textAlign: 'center', lineHeight: 1.2 }}>{label}</span>
                          </div>
                        ))}
                      </div>

                      {/* Step 1: Date & Weather */}
                      {wizardStep === 1 && (
                        <div className="wizard-step">
                          <div style={{ ...s.grid2, marginBottom: '1rem' }}>
                            <div><label style={s.label}>Date *</label><input type="date" style={s.input} value={dailyForm.report_date} onChange={e => setDailyForm(f => ({ ...f, report_date: e.target.value }))} /></div>
                            <div>
                              <label style={s.label}>Weather</label>
                              <select style={s.input} value={dailyForm.weather} onChange={e => setDailyForm(f => ({ ...f, weather: e.target.value }))}>
                                <option value="">—</option>
                                {WEATHER.map(w => <option key={w} value={w}>{w}</option>)}
                              </select>
                            </div>
                          </div>
                          <div style={{ ...s.grid2, marginBottom: '1.25rem' }}>
                            <div><label style={s.label}>Temp (°F)</label><input type="text" style={s.input} value={dailyForm.weather_temp} onChange={e => setDailyForm(f => ({ ...f, weather_temp: e.target.value }))} placeholder="75" /></div>
                            <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: '2px' }}>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                                <input type="checkbox" checked={dailyForm.weather_delay} onChange={e => setDailyForm(f => ({ ...f, weather_delay: e.target.checked }))} style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: '#e8590c' }} />
                                <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>Weather delay today</span>
                              </label>
                            </div>
                          </div>
                          <button onClick={() => setWizardStep(2)} style={{ ...s.btn, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>Continue {IC.arrowR}</button>
                        </div>
                      )}

                      {/* Step 2: Work Summary */}
                      {wizardStep === 2 && (
                        <div className="wizard-step">
                          <div style={{ marginBottom: '1.25rem' }}>
                            <label style={s.label}>Work performed today *</label>
                            <textarea rows={5} style={{ ...s.input, resize: 'vertical' }} value={dailyForm.work_performed} onChange={e => setDailyForm(f => ({ ...f, work_performed: e.target.value }))} placeholder="Describe all work completed today..." autoFocus />
                          </div>
                          <div style={{ marginBottom: '1.25rem' }}>
                            <label style={s.label}>Issues / Delays</label>
                            <textarea rows={2} style={{ ...s.input, resize: 'vertical' }} value={dailyForm.issues} onChange={e => setDailyForm(f => ({ ...f, issues: e.target.value }))} placeholder="Anything that held up work today..." />
                          </div>
                          <div style={{ marginBottom: '1.25rem' }}>
                            <label style={s.label}>Toolbox Talk / Safety Topic</label>
                            <input style={s.input} value={dailyForm.toolbox_talk} onChange={e => setDailyForm(f => ({ ...f, toolbox_talk: e.target.value }))} placeholder="Topic discussed at morning meeting..." />
                          </div>
                          <div style={{ marginBottom: '1.5rem' }}>
                            <label style={s.label}>Safety Observations</label>
                            <textarea rows={2} style={{ ...s.input, resize: 'vertical' }} value={dailyForm.safety_observations} onChange={e => setDailyForm(f => ({ ...f, safety_observations: e.target.value }))} placeholder="Near misses, hazards, corrective actions..." />
                          </div>
                          <div style={{ display: 'flex', gap: '10px' }}>
                            <button onClick={() => setWizardStep(1)} style={{ ...s.btnSm(), padding: '11px 20px', display: 'flex', alignItems: 'center', gap: '5px' }}>{IC.arrowL} Back</button>
                            <button onClick={() => { if (!dailyForm.work_performed.trim()) { alert('Please describe the work performed.'); return }; setWizardStep(3) }} style={{ ...s.btn, flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>Continue {IC.arrowR}</button>
                          </div>
                        </div>
                      )}

                      {/* Step 3: Crew & Activity */}
                      {wizardStep === 3 && (
                        <div className="wizard-step">
                          {/* Crew Presets */}
                          {crewPresets.length > 0 && (
                            <div style={{ marginBottom: '1rem', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                              {crewPresets.map((p, i) => (
                                <button key={i} type="button" onClick={() => setCrewLog(p.crew.map(r => ({ ...r })))} style={{ ...s.btnSm('orange'), fontSize: '12px' }}>
                                  Load: {p.name}
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Crew Log */}
                          <div style={{ marginBottom: '1.25rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                              <label style={s.label}>Crew / Manpower</label>
                              <button type="button" onClick={() => setCrewLog(l => [...l, { name: '', company: '', trade: '', hours: '' }])} style={s.btnSm('orange')}>+ Add</button>
                            </div>
                            {crewLog.map((row, i) => (
                              <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr 2fr 2fr 1fr 28px', gap: '6px', marginBottom: '6px', alignItems: 'center' }} className="rx-form-row">
                                <input style={s.input} placeholder="Name" value={row.name} onChange={e => setCrewLog(l => l.map((r, j) => j === i ? { ...r, name: e.target.value } : r))} />
                                <input style={s.input} placeholder="Company" value={row.company} onChange={e => setCrewLog(l => l.map((r, j) => j === i ? { ...r, company: e.target.value } : r))} />
                                <input style={s.input} placeholder="Trade" value={row.trade} onChange={e => setCrewLog(l => l.map((r, j) => j === i ? { ...r, trade: e.target.value } : r))} />
                                <input style={s.input} placeholder="Hrs" type="number" value={row.hours} onChange={e => setCrewLog(l => l.map((r, j) => j === i ? { ...r, hours: e.target.value } : r))} />
                                <button type="button" aria-label="Remove row" onClick={() => setCrewLog(l => l.filter((_, j) => j !== i))} className="rx-row-del nv-del" style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '18px', padding: 0 }}>×</button>
                              </div>
                            ))}
                            {/* Save preset */}
                            {crewLog.filter(r => r.name || r.company).length > 0 && !showSavePreset && (
                              <button type="button" onClick={() => setShowSavePreset(true)} style={{ ...s.btnSm(), marginTop: '6px', fontSize: '12px' }}>Save as preset</button>
                            )}
                            {showSavePreset && (
                              <div style={{ display: 'flex', gap: '8px', marginTop: '8px', alignItems: 'center' }}>
                                <input style={{ ...s.input, flex: 1 }} placeholder="Preset name (e.g. Framing crew)" value={presetNameDraft} onChange={e => setPresetNameDraft(e.target.value)} autoFocus />
                                <button type="button" onClick={() => {
                                  if (!presetNameDraft.trim()) return
                                  const preset = { name: presetNameDraft.trim(), crew: crewLog.filter(r => r.name || r.company).map(r => ({ ...r })) }
                                  const updated = [...crewPresets, preset]
                                  setCrewPresets(updated)
                                  try { localStorage.setItem('nv_crew_presets', JSON.stringify(updated)) } catch {}
                                  setPresetNameDraft(''); setShowSavePreset(false)
                                }} style={s.btnSm('green')}>Save</button>
                                <button type="button" onClick={() => { setShowSavePreset(false); setPresetNameDraft('') }} style={s.btnSm('red')}>✕</button>
                              </div>
                            )}
                          </div>

                          {/* Subcontractor Activity */}
                          <div style={{ marginBottom: '1.25rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                              <label style={s.label}>Subcontractor Activity</label>
                              <button type="button" onClick={() => setSubActivityLog(l => [...l, { subId: '', company: '', trade: '', crew_count: '', work_performed: '' }])} style={s.btnSm('orange')}>+ Add</button>
                            </div>
                            {subActivityLog.map((row, i) => (
                              <div key={i} style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '10px', marginBottom: '8px' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: '2fr 2fr 1fr 28px', gap: '6px', marginBottom: '6px', alignItems: 'center' }} className="rx-form-row">
                                  {subContacts.length > 0 ? (
                                    row.subId === 'other' ? (
                                      <input style={s.input} placeholder="Company name" value={row.company} onChange={e => setSubActivityLog(l => l.map((r, j) => j === i ? { ...r, company: e.target.value } : r))} />
                                    ) : (
                                      <select style={s.input} value={row.subId} onChange={e => {
                                        const chosen = subContacts.find(sc => String(sc.id) === e.target.value)
                                        setSubActivityLog(l => l.map((r, j) => j === i ? { ...r, subId: e.target.value, company: chosen ? chosen.company_name : '', trade: chosen ? (chosen.trade || r.trade) : r.trade } : r))
                                      }}>
                                        <option value="">Select sub...</option>
                                        {subContacts.map(sc => <option key={sc.id} value={sc.id}>{sc.company_name}</option>)}
                                        <option value="other">Other / Manual</option>
                                      </select>
                                    )
                                  ) : (
                                    <input style={s.input} placeholder="Company" value={row.company} onChange={e => setSubActivityLog(l => l.map((r, j) => j === i ? { ...r, company: e.target.value } : r))} />
                                  )}
                                  <input style={s.input} placeholder="Trade" value={row.trade} onChange={e => setSubActivityLog(l => l.map((r, j) => j === i ? { ...r, trade: e.target.value } : r))} />
                                  <input style={s.input} placeholder="# Crew" type="number" value={row.crew_count} onChange={e => setSubActivityLog(l => l.map((r, j) => j === i ? { ...r, crew_count: e.target.value } : r))} />
                                  <button type="button" aria-label="Remove row" onClick={() => setSubActivityLog(l => l.filter((_, j) => j !== i))} className="rx-row-del nv-del" style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '18px', padding: 0 }}>×</button>
                                </div>
                                <textarea rows={2} style={{ ...s.input, resize: 'vertical' }} placeholder="Work performed..." value={row.work_performed} onChange={e => setSubActivityLog(l => l.map((r, j) => j === i ? { ...r, work_performed: e.target.value } : r))} />
                              </div>
                            ))}
                          </div>

                          {/* Equipment */}
                          <div style={{ marginBottom: '1.25rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                              <label style={s.label}>Equipment On Site</label>
                              <button type="button" onClick={() => setEquipmentLog(l => [...l, { name: '', quantity: '', hours: '' }])} style={s.btnSm('orange')}>+ Add</button>
                            </div>
                            {equipmentLog.map((row, i) => (
                              <div key={i} style={{ display: 'grid', gridTemplateColumns: '3fr 1fr 1fr 28px', gap: '6px', marginBottom: '6px', alignItems: 'center' }} className="rx-form-row">
                                <input style={s.input} placeholder="Equipment name" value={row.name} onChange={e => setEquipmentLog(l => l.map((r, j) => j === i ? { ...r, name: e.target.value } : r))} />
                                <input style={s.input} placeholder="Qty" value={row.quantity} onChange={e => setEquipmentLog(l => l.map((r, j) => j === i ? { ...r, quantity: e.target.value } : r))} />
                                <input style={s.input} placeholder="Hrs" type="number" value={row.hours} onChange={e => setEquipmentLog(l => l.map((r, j) => j === i ? { ...r, hours: e.target.value } : r))} />
                                <button type="button" aria-label="Remove row" onClick={() => setEquipmentLog(l => l.filter((_, j) => j !== i))} className="rx-row-del nv-del" style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '18px', padding: 0 }}>×</button>
                              </div>
                            ))}
                          </div>

                          {/* Materials */}
                          <div style={{ marginBottom: '1.25rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                              <label style={s.label}>Materials Delivered</label>
                              <button type="button" onClick={() => setMaterialsLog(l => [...l, { description: '', quantity: '', supplier: '' }])} style={s.btnSm('orange')}>+ Add</button>
                            </div>
                            {materialsLog.map((row, i) => (
                              <div key={i} style={{ display: 'grid', gridTemplateColumns: '3fr 1fr 2fr 28px', gap: '6px', marginBottom: '6px', alignItems: 'center' }} className="rx-form-row">
                                <input style={s.input} placeholder="Material" value={row.description} onChange={e => setMaterialsLog(l => l.map((r, j) => j === i ? { ...r, description: e.target.value } : r))} />
                                <input style={s.input} placeholder="Qty" value={row.quantity} onChange={e => setMaterialsLog(l => l.map((r, j) => j === i ? { ...r, quantity: e.target.value } : r))} />
                                <input style={s.input} placeholder="Supplier" value={row.supplier} onChange={e => setMaterialsLog(l => l.map((r, j) => j === i ? { ...r, supplier: e.target.value } : r))} />
                                <button type="button" aria-label="Remove row" onClick={() => setMaterialsLog(l => l.filter((_, j) => j !== i))} className="rx-row-del nv-del" style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '18px', padding: 0 }}>×</button>
                              </div>
                            ))}
                          </div>

                          {/* Visitors */}
                          <div style={{ marginBottom: '1.5rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                              <label style={s.label}>Visitors / Inspections</label>
                              <button type="button" onClick={() => setVisitorsLog(l => [...l, { name: '', company: '', purpose: '' }])} style={s.btnSm('orange')}>+ Add</button>
                            </div>
                            {visitorsLog.map((row, i) => (
                              <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr 2fr 3fr 28px', gap: '6px', marginBottom: '6px', alignItems: 'center' }} className="rx-form-row">
                                <input style={s.input} placeholder="Name" value={row.name} onChange={e => setVisitorsLog(l => l.map((r, j) => j === i ? { ...r, name: e.target.value } : r))} />
                                <input style={s.input} placeholder="Company" value={row.company} onChange={e => setVisitorsLog(l => l.map((r, j) => j === i ? { ...r, company: e.target.value } : r))} />
                                <input style={s.input} placeholder="Purpose" value={row.purpose} onChange={e => setVisitorsLog(l => l.map((r, j) => j === i ? { ...r, purpose: e.target.value } : r))} />
                                <button type="button" aria-label="Remove row" onClick={() => setVisitorsLog(l => l.filter((_, j) => j !== i))} className="rx-row-del nv-del" style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '18px', padding: 0 }}>×</button>
                              </div>
                            ))}
                          </div>

                          <div style={{ display: 'flex', gap: '10px' }}>
                            <button onClick={() => setWizardStep(2)} style={{ ...s.btnSm(), padding: '11px 20px', display: 'flex', alignItems: 'center', gap: '5px' }}>{IC.arrowL} Back</button>
                            <button onClick={() => setWizardStep(4)} style={{ ...s.btn, flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>Continue {IC.arrowR}</button>
                          </div>
                        </div>
                      )}

                      {/* Step 4: Photos, then Save draft / Finalize – 100% complete */}
                      {wizardStep === 4 && (
                        <div className="wizard-step">
                          {/* Quick summary */}
                          <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', padding: '12px 14px', marginBottom: '1.25rem', fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: '1.8' }}>
                            <span style={{ color: 'var(--nv-text-primary)', fontWeight: '700' }}>{new Date(dailyForm.report_date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}</span>
                            {dailyForm.weather && <span> · {dailyForm.weather}{dailyForm.weather_temp ? ` ${dailyForm.weather_temp}°` : ''}</span>}
                            {dailyForm.weather_delay && <span style={{ color: 'var(--nv-red)' }}> · Weather delay</span>}
                            <br />
                            {crewLog.filter(r => r.name || r.company).length > 0 && <span>{crewLog.filter(r => r.name || r.company).length} crew · </span>}
                            {subActivityLog.filter(r => r.company).length > 0 && <span>{subActivityLog.filter(r => r.company).length} sub co. · </span>}
                            {dailyForm.work_performed && <span style={{ color: 'var(--nv-text-secondary)' }}>{dailyForm.work_performed.substring(0, 80)}{dailyForm.work_performed.length > 80 ? '...' : ''}</span>}
                          </div>

                          <div style={{ marginBottom: '1.5rem' }}>
                            <label style={s.label}>Attach photos</label>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                              {/* accept="image/*" multiple, no capture attribute — iPhone offers the photo library AND the camera. */}
                              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '44px', padding: '0 18px', background: uploadingPhoto ? 'var(--nv-surface-alt)' : 'var(--nv-surface-inset)', color: uploadingPhoto ? 'var(--nv-text-secondary)' : 'var(--nv-text-tertiary)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '13px', fontWeight: '700', cursor: uploadingPhoto ? 'not-allowed' : 'pointer', letterSpacing: '1px', textTransform: 'uppercase' }}>
                                {uploadingPhoto ? 'Uploading...' : 'Add Photos'}
                                <input type="file" accept="image/*" multiple style={{ display: 'none' }} disabled={uploadingPhoto} onChange={e => { const files = Array.from(e.target.files || []); e.target.value = ''; uploadReportPhotos(files) }} />
                              </label>
                              <button type="button" onClick={() => setShowPhotoPicker(true)} disabled={uploadingPhoto || submittingDaily} style={{ minHeight: '44px', padding: '0 16px', background: 'var(--nv-blue-bg)', color: 'var(--nv-blue)', border: '1px solid var(--nv-blue-border)', borderRadius: '8px', fontSize: '13px', fontWeight: '800', letterSpacing: '0.5px', textTransform: 'uppercase', cursor: 'pointer' }}>
                                Choose from CompanyCam / job photos
                              </button>
                            </div>
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minHeight: '44px', marginTop: '4px', fontSize: '14px', color: 'var(--nv-text-secondary)', cursor: 'pointer' }} title="Internal only photos are hidden from the owner portal">
                              <input type="checkbox" checked={reportPhotosInternal} onChange={e => setReportPhotosInternal(e.target.checked)} style={{ width: '20px', height: '20px' }} />
                              Internal only (hide from owner)
                            </label>
                            {reportPhotos.length > 0 && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }}>
                                {reportPhotos.map((p, i) => (
                                  <div key={p.path || i} style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '6px', padding: '0 0 0 12px', fontSize: '13px', color: 'var(--nv-text-secondary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    {p.name || (p.path || '').split('/').pop()}
                                    {isReferencedReportPhoto(p) && <span style={{ fontSize: '12px', fontWeight: '800', color: 'var(--nv-blue)', background: 'var(--nv-blue-bg)', padding: '1px 5px', borderRadius: '3px', textTransform: 'uppercase' }}>Job photo</span>}
                                    {p.internal_only === true && <span style={{ fontSize: '12px', fontWeight: '800', color: 'var(--nv-orange-text)', background: '#ffedd5', padding: '1px 5px', borderRadius: '3px', textTransform: 'uppercase' }}>Internal</span>}
                                    {/* Unlink only: drops the element from this report. Never deletes the file
                                        (a picked job photo stays in the job's Photos). */}
                                    <button className="nv-del" type="button" aria-label={`Remove ${p.name || 'photo'} from this report`} onClick={() => setReportPhotos(l => l.filter((_, j) => j !== i))} style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '20px', minWidth: '44px', minHeight: '44px', padding: 0 }}>×</button>
                                  </div>
                                ))}
                              </div>
                            )}
                            {showPhotoPicker && (
                              <JobPhotoPicker
                                jobId={selectedJobId}
                                reportDate={dailyForm.report_date}
                                authFetch={authFetch}
                                attachedPaths={reportPhotos.map(p => p.path).filter(Boolean)}
                                onAttach={attachPickedPhotos}
                                onClose={() => setShowPhotoPicker(false)}
                              />
                            )}
                          </div>

                          <p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '0 0 10px', lineHeight: 1.5 }}>
                            <strong>Save draft</strong> keeps it as a draft you can come back to (Peyton / PMs see it labeled Draft). <strong>Finalize</strong> makes it the official report — you can&apos;t edit it after.
                          </p>
                          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                            <button onClick={() => setWizardStep(3)} style={{ ...s.btnSm(), minHeight: '48px', padding: '0 18px', display: 'flex', alignItems: 'center', gap: '5px' }}>{IC.arrowL} Back</button>
                            <button type="button" onClick={() => submitDailyReport(false)} disabled={submittingDaily || uploadingPhoto} style={{ ...s.btnSm(), minHeight: '48px', padding: '0 18px', flex: '1 1 120px', fontWeight: 800, opacity: submittingDaily || uploadingPhoto ? 0.6 : 1 }}>
                              {submittingDaily ? 'Saving…' : 'Save draft'}
                            </button>
                            <button type="button" onClick={() => submitDailyReport(true)} disabled={submittingDaily || uploadingPhoto} style={{ ...s.btn, minHeight: '48px', flex: '1 1 100%', opacity: submittingDaily || uploadingPhoto ? 0.6 : 1 }}>
                              {submittingDaily ? 'Saving…' : uploadingPhoto ? 'Uploading photos...' : FINALIZE_LABEL}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {dailyReports.length > 0 && (
                      <>
                        <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', margin: '0 0 0.75rem' }}>Past reports ({dailyReports.length})</p>
                        {versionsReportId && <ReportVersionsModal reportId={versionsReportId} fetchFn={authFetch} onClose={() => setVersionsReportId(null)} />}
                        {dailyReports.map(r => {
                          const accent = r.weather_delay ? 'var(--nv-red)' : r.issues ? '#e8590c' : 'var(--nv-green)'
                          const crewCount = r.crew_count ?? r.crew_log?.filter(c => c.name || c.company).length ?? 0
                          const photoCount = r.photos?.length ?? 0
                          const draft = isDraftReport(r)
                          return (
                          <div key={r.id} style={{ ...s.row, borderLeft: `3px solid ${draft ? 'var(--nv-yellow)' : accent}` }}>
                            <div style={s.rowHead} onClick={() => { const opening = expandedReport !== r.id; setExpandedReport(opening ? r.id : null); if (opening && r.photos?.length) fetchPhotoUrls(r.photos.map(p => p.path)) }}>
                              <div>
                                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '4px' }}>
                                  <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{new Date(r.report_date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                                  {r.weather_delay && <span style={{ fontSize: '12px', color: 'var(--nv-red)', fontWeight: '700', letterSpacing: '0.5px' }}>DELAY</span>}
                                  {draft && <span style={DRAFT_BADGE}>Draft</span>}
                                  {revisionLabel(r) && <span style={REVISED_BADGE}>{revisionLabel(r)}</span>}
                                  {canViewReportVersions(profile?.role) && Number(r.revision_count) > 0 && !isPreviewActive() && (
                                    <button type="button" onClick={e => { e.stopPropagation(); setVersionsReportId(r.id) }} style={{ minHeight: '44px', padding: '0 12px', background: 'var(--nv-surface)', color: 'var(--nv-blue)', border: '1px solid var(--nv-blue-border)', borderRadius: '8px', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}>View earlier version</button>
                                  )}
                                  {draft && canEditDraft({ role: profile?.role, userId: user?.id }, r) && (
                                    <button type="button" onClick={e => { e.stopPropagation(); startEditDraft(r) }} style={{ minHeight: '44px', minWidth: '64px', padding: '0 14px', background: '#e8590c', color: '#fff', border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: 800, cursor: 'pointer' }}>Edit</button>
                                  )}
                                  {/* Prompt 89: Reopen a final — role via canReopenReport; a super only on their own report. */}
                                  {!draft && canReopenReport(profile?.role) && canReopenFinalReport({ role: profile?.role, userId: user?.id }, r) && !isPreviewActive() && (
                                    <button type="button" disabled={reopeningReport === r.id} onClick={async e => {
                                      e.stopPropagation()
                                      if (!window.confirm(REOPEN_CONFIRM)) return
                                      setReopeningReport(r.id)
                                      try { await reopenDailyReport(authFetch, r.id); await loadDailyReports(); await checkTodayReport() } catch (err) { alert(err.message) } finally { setReopeningReport(null) }
                                    }} style={{ minHeight: '44px', minWidth: '64px', padding: '0 14px', background: 'var(--nv-surface)', color: 'var(--nv-orange-text)', border: '1px solid #e8590c', borderRadius: '8px', fontSize: '14px', fontWeight: 800, cursor: 'pointer', opacity: reopeningReport === r.id ? 0.6 : 1 }}>{reopeningReport === r.id ? 'Reopening…' : 'Reopen'}</button>
                                  )}
                                  {/* Prompt 91: Delete (draft or final) — a super only their own report. */}
                                  {canDeleteReport(myReportAuth(), r) && !isPreviewActive() && (
                                    <button type="button" disabled={deletingReport === r.id} onClick={e => { e.stopPropagation(); deleteReport(r) }} style={{ ...DELETE_BUTTON, opacity: deletingReport === r.id ? 0.6 : 1 }}>{deletingReport === r.id ? 'Deleting…' : 'Delete'}</button>
                                  )}
                                </div>
                                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                                  {r.weather && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{r.weather}{r.weather_temp ? ` ${r.weather_temp}°` : ''}</span>}
                                  {crewCount > 0 && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{crewCount} crew</span>}
                                  {photoCount > 0 && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{photoCount} photos</span>}
                                </div>
                              </div>
                              <span style={{ color: 'var(--nv-text-primary)', fontSize: '14px', flexShrink: 0 }}>{expandedReport === r.id ? IC.chevU : IC.chevD}</span>
                            </div>
                            {expandedReport === r.id && (
                              <div style={s.rowBody}>
                                <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>Work performed</p>
                                <p style={{ fontSize: '14px', color: 'var(--nv-text-primary)', lineHeight: '1.7', margin: '0 0 1rem', whiteSpace: 'pre-wrap' }}>{r.work_performed}</p>
                                {r.crew_log?.length > 0 && (<>
                                  <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>Crew</p>
                                  {r.crew_log.map((c, i) => <p key={i} style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '0 0 3px' }}>{c.name}{c.company ? ` — ${c.company}` : ''}{c.trade ? ` (${c.trade})` : ''}{c.hours ? ` · ${c.hours}hrs` : ''}</p>)}
                                  <div style={{ marginBottom: '1rem' }} />
                                </>)}
                                {r.subcontractor_activity?.length > 0 && (<>
                                  <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>Subcontractor Activity</p>
                                  {r.subcontractor_activity.map((c, i) => <div key={i} style={{ marginBottom: '6px' }}><p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '0 0 2px', fontWeight: '600' }}>{c.company}{c.trade ? ` — ${c.trade}` : ''}{c.crew_count ? ` (${c.crew_count} crew)` : ''}</p>{c.work_performed && <p style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: 0 }}>{c.work_performed}</p>}</div>)}
                                  <div style={{ marginBottom: '1rem' }} />
                                </>)}
                                {r.equipment_log?.length > 0 && (<>
                                  <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>Equipment</p>
                                  {r.equipment_log.map((e, i) => <p key={i} style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '0 0 3px' }}>{e.name}{e.quantity ? ` × ${e.quantity}` : ''}{e.hours ? ` · ${e.hours}hrs` : ''}</p>)}
                                  <div style={{ marginBottom: '1rem' }} />
                                </>)}
                                {r.materials_delivered?.length > 0 && (<>
                                  <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>Materials Delivered</p>
                                  {r.materials_delivered.map((m, i) => <p key={i} style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '0 0 3px' }}>{m.description}{m.quantity ? ` · ${m.quantity}` : ''}{m.supplier ? ` — ${m.supplier}` : ''}</p>)}
                                  <div style={{ marginBottom: '1rem' }} />
                                </>)}
                                {r.visitors?.length > 0 && (<>
                                  <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>Visitors</p>
                                  {r.visitors.map((v, i) => <p key={i} style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', margin: '0 0 3px' }}>{v.name}{v.company ? ` — ${v.company}` : ''}{v.purpose ? ` · ${v.purpose}` : ''}</p>)}
                                  <div style={{ marginBottom: '1rem' }} />
                                </>)}
                                {r.toolbox_talk && (<><p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-green)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>Toolbox Talk</p><p style={{ fontSize: '14px', color: 'var(--nv-text-primary)', margin: '0 0 1rem' }}>{r.toolbox_talk}</p></>)}
                                {r.safety_observations && (<><p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-yellow)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>Safety</p><p style={{ fontSize: '14px', color: 'var(--nv-text-primary)', lineHeight: '1.7', margin: '0 0 1rem', whiteSpace: 'pre-wrap' }}>{r.safety_observations}</p></>)}
                                {r.issues && (<><p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-orange-text)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>Issues / Delays</p><p style={{ fontSize: '14px', color: 'var(--nv-text-primary)', lineHeight: '1.7', margin: '0 0 1rem', whiteSpace: 'pre-wrap' }}>{r.issues}</p></>)}
                                {r.photos?.length > 0 && (<>
                                  <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 8px' }}>Photos ({r.photos.length})</p>
                                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', marginBottom: '1rem' }}>
                                    {r.photos.map((p, i) => (
                                      <button key={i} type="button" onClick={() => openLightbox(r.photos, i)} style={{ aspectRatio: '1', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '8px', overflow: 'hidden', cursor: 'pointer', padding: 0 }}>
                                        {(photoUrls[tp(p.path)] || photoUrls[p.path])
                                          ? <img src={photoUrls[tp(p.path)] || photoUrls[p.path]} loading="lazy" decoding="async" onError={e => { const full = photoUrls[p.path]; if (full && e.target.src !== full) e.target.src = full }} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} alt={p.name} />
                                          : <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--nv-text-primary)', fontSize: '12px', padding: '4px', textAlign: 'center' }}>{p.name || `#${i+1}`}</div>
                                        }
                                      </button>
                                    ))}
                                  </div>
                                </>)}
                              </div>
                            )}
                          </div>
                        )})}
                      </>
                    )}
                  </>
                )}

                {/* RFIs */}
                {activeTab === 'rfi' && (
                  <>
                    {rfiSuccess && <div style={s.success}>RFI submitted. The PM will respond shortly.</div>}
                    <div style={s.card}>
                      <h2 style={s.cardTitle}>Submit RFI</h2>
                      <form onSubmit={submitRfi}>
                        <div style={{ marginBottom: '1rem' }}>
                          <label style={s.label}>Subject *</label>
                          <input style={s.input} required value={rfiForm.title} onChange={e => setRfiForm(f => ({ ...f, title: e.target.value }))} placeholder="Question about electrical panel location..." />
                        </div>
                        <div style={{ marginBottom: '1.5rem' }}>
                          <label style={s.label}>Details *</label>
                          <textarea required rows={4} style={{ ...s.input, resize: 'vertical' }} value={rfiForm.description} onChange={e => setRfiForm(f => ({ ...f, description: e.target.value }))} placeholder="Provide details, reference drawings, etc..." />
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button type="submit" disabled={submittingRfi} style={{ ...s.btn, opacity: submittingRfi ? 0.6 : 1 }}>{submittingRfi ? 'Submitting...' : 'Submit RFI'}</button>
                        </div>
                      </form>
                    </div>
                    {rfis.length > 0 && (
                      <>
                        <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', margin: '0 0 0.75rem' }}>My RFIs ({rfis.length})</p>
                        {rfis.map(rfi => (
                          <div key={rfi.id} style={s.row}>
                            <div style={s.rowHead} onClick={() => setExpandedRfi(expandedRfi === rfi.id ? null : rfi.id)}>
                              <div style={{ flex: 1 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '3px' }}>
                                  <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{rfi.number != null && <span style={{ color: 'var(--nv-text-secondary)', marginRight: '6px' }}>RFI #{rfi.number}</span>}{rfi.title}</span>
                                  <span style={s.badge(rfi.status || 'open')}>{rfi.status || 'open'}</span>
                                </div>
                                <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{new Date(rfi.created_at).toLocaleDateString()}</span>
                              </div>
                              <span style={{ color: 'var(--nv-text-secondary)' }}>{expandedRfi === rfi.id ? IC.chevU : IC.chevD}</span>
                            </div>
                            {expandedRfi === rfi.id && (
                              <div style={s.rowBody}>
                                {rfi.description && <>
                                  <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>Details</p>
                                  <p style={{ fontSize: '14px', color: 'var(--nv-text-primary)', lineHeight: '1.7', margin: '0 0 1rem', whiteSpace: 'pre-wrap' }}>{rfi.description}</p>
                                </>}
                                {rfi.response ? (
                                  <div style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '8px', padding: '1rem' }}>
                                    <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-green)', letterSpacing: '1px', textTransform: 'uppercase', margin: '0 0 6px' }}>PM Response</p>
                                    <p style={{ fontSize: '14px', color: 'var(--nv-text-primary)', lineHeight: '1.7', margin: 0, whiteSpace: 'pre-wrap' }}>{rfi.response}</p>
                                    {rfi.responded_at && <p style={{ fontSize: '12px', color: 'var(--nv-green)', margin: '6px 0 0' }}>{new Date(rfi.responded_at).toLocaleDateString()}</p>}
                                  </div>
                                ) : (
                                  <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', fontStyle: 'italic' }}>Awaiting response from PM.</p>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </>
                    )}
                  </>
                )}

                {/* DELIVERIES */}
                {activeTab === 'deliveries' && (
                  <>
                    {deliverySuccess && <div style={s.success}>Delivery logged.</div>}

                    {/* Sub-tabs */}
                    <div style={{ display: 'flex', borderBottom: '1px solid var(--nv-border)', marginBottom: '1rem' }}>
                      {[{ key: 'mine', label: 'My Log' }, { key: 'expected', label: 'Expected (PM)' }].map(t => (
                        <button key={t.key} onClick={() => setDeliverySubTab(t.key)} style={{ padding: '8px 16px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', background: 'none', border: 'none', color: deliverySubTab === t.key ? 'var(--nv-text-primary)' : 'var(--nv-text-secondary)', borderBottom: deliverySubTab === t.key ? '2px solid #e8590c' : '2px solid transparent', letterSpacing: '0.5px', marginBottom: '-1px', whiteSpace: 'nowrap' }}>{t.label}</button>
                      ))}
                    </div>

                    {/* My Log sub-tab */}
                    {deliverySubTab === 'mine' && (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                          <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{deliveries.filter(d => d.source !== 'pm').length} entr{deliveries.filter(d => d.source !== 'pm').length !== 1 ? 'ies' : 'y'}</p>
                          <button style={s.btnSm('orange')} onClick={() => setShowDeliveryForm(v => !v)}>{showDeliveryForm ? 'Cancel' : '+ Log delivery'}</button>
                        </div>
                        {showDeliveryForm && (
                          <div style={s.card}>
                            <h2 style={s.cardTitle}>Log delivery</h2>
                            <form onSubmit={submitDelivery}>
                              <div style={{ ...s.grid2, marginBottom: '1rem' }} className="rx-grid-2">
                                <div><label style={s.label}>Material *</label><input style={s.input} required value={deliveryForm.material} onChange={e => setDeliveryForm(f => ({ ...f, material: e.target.value }))} placeholder="Lumber, rebar, concrete..." /></div>
                                <div><label style={s.label}>Vendor</label><input style={s.input} value={deliveryForm.vendor} onChange={e => setDeliveryForm(f => ({ ...f, vendor: e.target.value }))} placeholder="ABC Supply" /></div>
                              </div>
                              <div style={{ ...s.grid2, marginBottom: '1rem' }} className="rx-grid-2">
                                <div><label style={s.label}>Expected date</label><input type="date" style={s.input} value={deliveryForm.expected_date} onChange={e => setDeliveryForm(f => ({ ...f, expected_date: e.target.value }))} /></div>
                                <div><label style={s.label}>Quantity</label><input style={s.input} value={deliveryForm.quantity} onChange={e => setDeliveryForm(f => ({ ...f, quantity: e.target.value }))} placeholder="100 sheets, 5 tons..." /></div>
                              </div>
                              <div style={{ marginBottom: '1.5rem' }}>
                                <label style={s.label}>Notes</label>
                                <input style={s.input} value={deliveryForm.notes} onChange={e => setDeliveryForm(f => ({ ...f, notes: e.target.value }))} placeholder="Special instructions..." />
                              </div>
                              <button type="submit" disabled={submittingDelivery} style={{ ...s.btn, opacity: submittingDelivery ? 0.6 : 1 }}>{submittingDelivery ? 'Saving...' : 'Log delivery'}</button>
                            </form>
                          </div>
                        )}
                        {deliveries.filter(d => d.source !== 'pm').length === 0 && !showDeliveryForm && <div style={s.empty}>No deliveries logged yet.</div>}
                        {deliveries.filter(d => d.source !== 'pm').map(d => (
                          <div key={d.id} style={{ ...s.row, border: `1px solid ${d.status === 'received' ? 'var(--nv-green-border)' : 'var(--nv-border)'}` }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 16px', background: 'var(--nv-surface-alt)' }}>
                              <div style={{ flex: 1 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '3px', flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{d.material}</span>
                                  <span style={s.badge(d.status)}>{d.status}</span>
                                  {d.source === 'daily_report' && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '4px', padding: '1px 6px', fontWeight: '700' }}>DAILY RPT</span>}
                                </div>
                                <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                                  {d.vendor && `${d.vendor} · `}{d.quantity && `${d.quantity} · `}
                                  {d.expected_date && `Expected ${new Date(d.expected_date + 'T12:00:00').toLocaleDateString()}`}
                                  {d.received_date && ` · Received ${new Date(d.received_date + 'T12:00:00').toLocaleDateString()}`}
                                </div>
                                {d.notes && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '2px' }}>{d.notes}</div>}
                              </div>
                              {d.status === 'pending' && (
                                <button style={{ ...s.btnSm('green'), opacity: updatingDelivery === d.id ? 0.6 : 1 }} disabled={updatingDelivery === d.id} onClick={() => markDeliveryReceived(d.id)}>
                                  {updatingDelivery === d.id ? '...' : 'Mark received'}
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </>
                    )}

                    {/* Expected (PM) sub-tab */}
                    {deliverySubTab === 'expected' && (
                      <>
                        {deliveries.filter(d => d.source === 'pm').length === 0
                          ? <div style={s.empty}>No deliveries have been scheduled by the PM yet.</div>
                          : deliveries.filter(d => d.source === 'pm').map(d => (
                            <div key={d.id} style={{ ...s.row, border: `1px solid ${d.status === 'received' ? 'var(--nv-green-border)' : '#fdba74'}` }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 16px', background: 'var(--nv-surface-alt)' }}>
                                <div style={{ flex: 1 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '3px', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{d.material}</span>
                                    <span style={s.badge(d.status)}>{d.status}</span>
                                  </div>
                                  <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                                    {d.vendor && `${d.vendor} · `}{d.quantity && `${d.quantity} · `}
                                    {d.expected_date && <span style={{ color: 'var(--nv-orange-text)', fontWeight: '600' }}>Expected {new Date(d.expected_date + 'T12:00:00').toLocaleDateString()}</span>}
                                    {d.received_date && <span> · Received {new Date(d.received_date + 'T12:00:00').toLocaleDateString()}</span>}
                                  </div>
                                  {d.notes && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '4px' }}>{d.notes}</div>}
                                </div>
                                {d.status === 'pending' && (
                                  <button style={{ ...s.btnSm('green'), opacity: updatingDelivery === d.id ? 0.6 : 1 }} disabled={updatingDelivery === d.id} onClick={() => markDeliveryReceived(d.id)}>
                                    {updatingDelivery === d.id ? '...' : 'Mark received'}
                                  </button>
                                )}
                              </div>
                            </div>
                          ))
                        }
                      </>
                    )}
                  </>
                )}

                {/* SCHEDULE */}
                {activeTab === 'schedule' && (
                  milestones.length === 0 ? (
                    <div style={s.empty}>No milestones set yet.<br />The PM will add schedule milestones here.</div>
                  ) : milestones.map(m => (
                    <div key={m.id} style={{ ...s.row, border: `1px solid ${m.status === 'complete' ? 'var(--nv-green-border)' : m.status === 'delayed' ? 'var(--nv-red-border)' : 'var(--nv-border)'}` }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 16px', background: 'var(--nv-surface-alt)' }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '3px' }}>
                            <span style={{ fontSize: '14px', fontWeight: '700', color: m.status === 'complete' ? 'var(--nv-green)' : 'var(--nv-text-primary)' }}>{m.title}</span>
                            <span style={s.badge(m.status)}>{m.status}</span>
                          </div>
                          <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                            {m.due_date && `Due ${new Date(m.due_date + 'T12:00:00').toLocaleDateString()}`}
                            {m.completed_date && ` · Completed ${new Date(m.completed_date + 'T12:00:00').toLocaleDateString()}`}
                          </div>
                          {m.notes && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '2px' }}>{m.notes}</div>}
                        </div>
                        {m.status !== 'complete' && (
                          <button style={{ ...s.btnSm('green'), opacity: completingMilestone === m.id ? 0.6 : 1 }} disabled={completingMilestone === m.id} onClick={() => completeMilestone(m.id)}>
                            {completingMilestone === m.id ? '...' : 'Mark complete'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}

                {/* DIRECT COSTS */}
                {activeTab === 'costs' && (
                  <>
                    {dcSuccess && <div style={s.success}>Cost logged successfully.</div>}
                    {dcError && <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '8px', padding: '12px 16px', marginBottom: '1rem', fontSize: '14px', color: 'var(--nv-red)', lineHeight: '1.5' }}>{dcError}</div>}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                      <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{directCosts.filter(c => c.submitted_by === user?.id).length} entr{directCosts.filter(c => c.submitted_by === user?.id).length !== 1 ? 'ies' : 'y'} · Total ${directCosts.filter(c => c.submitted_by === user?.id).reduce((a, c) => a + signedDcAmount(c), 0).toLocaleString()}</p>
                      <button style={s.btnSm('orange')} onClick={() => setShowDcForm(v => !v)}>{showDcForm ? 'Cancel' : '+ Log cost'}</button>
                    </div>
                    {showDcForm && (
                      <div style={s.card}>
                        <h2 style={s.cardTitle}>Log direct cost</h2>
                        <form onSubmit={submitDirectCost}>
                          <div style={{ ...s.grid3, marginBottom: '1rem' }} className="rx-grid-3">
                            <div>
                              <label style={s.label}>Date *</label>
                              <input type="date" style={s.input} required value={dcForm.cost_date} onChange={e => setDcForm(f => ({ ...f, cost_date: e.target.value }))} />
                            </div>
                            <div>
                              <label style={s.label}>Category *</label>
                              <select style={s.input} required value={dcForm.category} onChange={e => setDcForm(f => ({ ...f, category: e.target.value }))}>
                                {['Materials', 'Tools', 'Labor', 'Equipment', 'Fuel', 'Subcontractor', 'Permits', 'Fees', 'Meals/Entertainment', 'Other'].map(c => <option key={c} value={c}>{c}</option>)}
                              </select>
                            </div>
                            <div>
                              <label style={s.label}>Amount ($) *</label>
                              <input type="number" step="0.01" inputMode="decimal" style={s.input} required value={dcForm.amount} onChange={e => { const v = e.target.value; setDcError(''); setDcForm(f => dcAmountInputState(f, v)) }} placeholder="Use − for a return" />
                              {dcReturnHint(dcForm.amount) && <div style={{ fontSize: '13px', color: 'var(--nv-red)', fontWeight: '600', marginTop: '4px' }}>{dcReturnHint(dcForm.amount)}</div>}
                            </div>
                          </div>
                          <div style={{ marginBottom: '1rem' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                              <input type="checkbox" checked={!!dcForm.is_credit || isNegativeDcInput(dcForm.amount)} disabled={isNegativeDcInput(dcForm.amount)} onChange={e => { const checked = e.target.checked; setDcError(''); setDcForm(f => dcCreditInputState(f, checked)) }} />
                              <span style={{ fontSize: '14px', color: 'var(--nv-red)', fontWeight: '600' }}>This is a return / credit (attach the return slip as the receipt)</span>
                            </label>
                          </div>
                          <div style={{ ...s.grid2, marginBottom: '1rem' }} className="rx-grid-2">
                            <div>
                              <label style={s.label}>Description *</label>
                              <input style={s.input} required value={dcForm.description} onChange={e => setDcForm(f => ({ ...f, description: e.target.value }))} placeholder="Lumber for framing, concrete delivery..." />
                            </div>
                            <div>
                              <label style={s.label}>Vendor</label>
                              <input style={s.input} value={dcForm.vendor} onChange={e => setDcForm(f => ({ ...f, vendor: e.target.value }))} placeholder="Home Depot, ABC Supply..." />
                            </div>
                          </div>
                          <div style={{ marginBottom: '1rem' }}>
                            <label style={s.label}>Reason *</label>
                            <input style={s.input} required value={dcForm.reason} onChange={e => setDcForm(f => ({ ...f, reason: e.target.value }))} placeholder="Why was this purchase made?" />
                          </div>
                          <div style={{ ...s.grid2, marginBottom: '1rem' }} className="rx-grid-2">
                            <div>
                              <label style={s.label}>Notes</label>
                              <input style={s.input} value={dcForm.notes} onChange={e => setDcForm(f => ({ ...f, notes: e.target.value }))} placeholder="Optional notes..." />
                            </div>
                            <div>
                              <label style={{ ...s.label, color: dcFile ? 'var(--nv-green)' : 'var(--nv-red)' }}>Receipt (photo / PDF) <span style={{ color: 'var(--nv-red)' }}>*</span></label>
                              <input type="file" accept="image/*,application/pdf" style={{ ...s.input, padding: '8px 14px', borderColor: dcFileError ? 'var(--nv-red)' : undefined }} onChange={e => { setDcFile(e.target.files[0] || null); setDcFileError('') }} />
                              {dcFile && <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--nv-green)' }}>✓ {dcFile.name}</p>}
                              {dcFileError && <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--nv-red)' }}>{dcFileError}</p>}
                            </div>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button type="submit" disabled={submittingDc} style={{ ...s.btn, opacity: submittingDc ? 0.6 : 1 }}>{submittingDc ? 'Saving...' : 'Log cost'}</button>
                          </div>
                        </form>
                      </div>
                    )}
                    {directCosts.filter(c => c.submitted_by === user?.id).length > 4 && (
                      <div style={{ display: 'flex', gap: '8px', marginBottom: '1rem', flexWrap: 'wrap' }}>
                        <input placeholder="Search description or vendor…" value={costsSearch} onChange={e => { setCostsSearch(e.target.value); setCostsPage(1) }} style={{ ...s.input, flex: 1, minWidth: '180px' }} />
                        <select value={costsStatusFilter} onChange={e => { setCostsStatusFilter(e.target.value); setCostsPage(1) }} style={{ ...s.input, width: 'auto' }}>
                          <option value="">All statuses</option>
                          <option value="pending">Pending</option>
                          <option value="approved">Approved</option>
                          <option value="rejected">Rejected</option>
                        </select>
                      </div>
                    )}
                    {directCosts.filter(c => c.submitted_by === user?.id).length === 0 && !showDcForm && <div style={s.empty}>No direct costs logged yet.</div>}
                    {directCosts.filter(c => c.submitted_by === user?.id).filter(c => (!costsSearch || (c.description || '').toLowerCase().includes(costsSearch.toLowerCase()) || (c.vendor || '').toLowerCase().includes(costsSearch.toLowerCase())) && (!costsStatusFilter || c.status === costsStatusFilter)).slice(0, costsPage * 20).map(c => {
                      const isMyRejected = c.status === 'rejected'
                      const isResubmitting = resubmitCostId === c.id
                      const isExpanded = expandedCost === c.id
                      return (
                      <div key={c.id} style={{ ...s.row, border: `1px solid ${c.status === 'approved' ? 'var(--nv-green-border)' : c.status === 'rejected' ? 'var(--nv-red-border)' : 'var(--nv-border)'}`, marginBottom: '8px' }}>
                        <div onClick={() => setExpandedCost(isExpanded ? null : c.id)} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 16px', background: isMyRejected ? 'var(--nv-red-bg)' : 'var(--nv-surface)', cursor: 'pointer', gap: '10px' }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '3px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '14px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{c.description}</span>
                              <span style={s.badge(c.status)}>{c.status}</span>
                              {c.status === 'rejected' && <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-red)' }}>Needs correction</span>}
                            </div>
                            <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                              {new Date(c.cost_date + 'T12:00:00').toLocaleDateString()}
                              {c.category && ` · ${c.category}`}
                              {c.vendor && ` · ${c.vendor}`}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
                            <span style={{ fontSize: '15px', fontWeight: '800', color: c.is_credit ? 'var(--nv-red)' : 'var(--nv-text-primary)' }}>{c.is_credit ? '−' : ''}${Number(c.amount).toLocaleString()}{c.is_credit ? ' return' : ''}</span>
                            <span style={{ color: 'var(--nv-text-secondary)', display: 'flex' }}>{isExpanded ? IC.chevU : IC.chevD}</span>
                          </div>
                        </div>
                        {isExpanded && (
                          <div style={{ padding: '12px 16px', borderTop: '1px solid var(--nv-border-dim)', background: 'var(--nv-surface-alt)' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px 20px', marginBottom: '12px' }}>
                              {c.reason && <div><p style={{ margin: '0 0 2px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.8px' }}>Reason</p><p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-primary)' }}>{c.reason}</p></div>}
                              {c.notes && <div><p style={{ margin: '0 0 2px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.8px' }}>Notes</p><p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-primary)' }}>{c.notes}</p></div>}
                            </div>
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                              {c.receipt_url && (
                                <button style={s.btnSm('orange')} onClick={e => { e.stopPropagation(); openReceiptUrl(c.receipt_url) }}>View receipt</button>
                              )}
                              {isMyRejected && (
                                <button style={s.btnSm('orange')} onClick={e => { e.stopPropagation(); if (isResubmitting) { setResubmitCostId(null); return }; setResubmitCostId(c.id); setResubmitErr(''); setResubmitFile(null); setResubmitForm({ cost_date: c.cost_date, description: c.description, vendor: c.vendor || '', amount: String(c.amount), is_credit: !!c.is_credit, category: c.category, reason: c.reason || '', notes: c.notes || '' }) }}>
                                  {isResubmitting ? 'Cancel' : 'Fix & Resubmit'}
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                        {isMyRejected && c.rejection_reason && (
                          <div style={{ background: 'var(--nv-red-bg)', borderTop: '1px solid var(--nv-red-border)', padding: '10px 16px' }}>
                            <p style={{ margin: '0 0 3px', fontSize: '12px', color: 'var(--nv-red)', textTransform: 'uppercase', letterSpacing: '0.8px', fontWeight: '700' }}>Rejection reason — please correct and resubmit</p>
                            <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-red)', lineHeight: '1.5' }}>{c.rejection_reason}</p>
                          </div>
                        )}
                        {isResubmitting && (
                          <div style={{ padding: '14px 16px', background: 'var(--nv-surface-alt)', borderTop: '1px solid var(--nv-border)' }}>
                            <p style={{ margin: '0 0 12px', fontSize: '12px', fontWeight: '700', color: 'var(--nv-orange-text)', letterSpacing: '1px', textTransform: 'uppercase' }}>Correct & Resubmit</p>
                            <div style={{ ...s.grid2, marginBottom: '10px' }} className="rx-grid-2">
                              <div>
                                <label style={s.label}>Date</label>
                                <input type="date" style={s.input} value={resubmitForm.cost_date || ''} onChange={e => setResubmitForm(f => ({ ...f, cost_date: e.target.value }))} />
                              </div>
                              <div>
                                <label style={s.label}>Amount ($)</label>
                                <input type="number" step="0.01" inputMode="decimal" style={s.input} value={resubmitForm.amount || ''} onChange={e => { const v = e.target.value; setResubmitErr(''); setResubmitForm(f => dcAmountInputState(f, v)) }} placeholder="Use − for a return" />
                                {dcReturnHint(resubmitForm.amount) && <div style={{ fontSize: '13px', color: 'var(--nv-red)', fontWeight: '600', marginTop: '4px' }}>{dcReturnHint(resubmitForm.amount)}</div>}
                              </div>
                            </div>
                            <div style={{ marginBottom: '10px' }}>
                              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                                <input type="checkbox" checked={!!resubmitForm.is_credit || isNegativeDcInput(resubmitForm.amount)} disabled={isNegativeDcInput(resubmitForm.amount)} onChange={e => { const checked = e.target.checked; setResubmitErr(''); setResubmitForm(f => dcCreditInputState(f, checked)) }} />
                                <span style={{ fontSize: '14px', color: 'var(--nv-red)', fontWeight: '600' }}>This is a return / credit</span>
                              </label>
                            </div>
                            <div style={{ ...s.grid2, marginBottom: '10px' }} className="rx-grid-2">
                              <div>
                                <label style={s.label}>Description</label>
                                <input style={s.input} value={resubmitForm.description || ''} onChange={e => setResubmitForm(f => ({ ...f, description: e.target.value }))} />
                              </div>
                              <div>
                                <label style={s.label}>Vendor</label>
                                <input style={s.input} value={resubmitForm.vendor || ''} onChange={e => setResubmitForm(f => ({ ...f, vendor: e.target.value }))} placeholder="Home Depot, ABC Supply..." />
                              </div>
                            </div>
                            <div style={{ ...s.grid2, marginBottom: '10px' }} className="rx-grid-2">
                              <div>
                                <label style={s.label}>Category</label>
                                <select style={s.input} value={resubmitForm.category || 'Materials'} onChange={e => setResubmitForm(f => ({ ...f, category: e.target.value }))}>
                                  {['Materials', 'Tools', 'Labor', 'Equipment', 'Fuel', 'Subcontractor', 'Permits', 'Fees', 'Meals/Entertainment', 'Other'].map(cat => <option key={cat}>{cat}</option>)}
                                </select>
                              </div>
                              <div>
                                <label style={s.label}>Notes</label>
                                <input style={s.input} value={resubmitForm.notes || ''} onChange={e => setResubmitForm(f => ({ ...f, notes: e.target.value }))} />
                              </div>
                            </div>
                            <div style={{ marginBottom: '10px' }}>
                              <label style={s.label}>Replace receipt (optional — keeps existing if not changed)</label>
                              <input type="file" accept="image/*,application/pdf" style={{ ...s.input, padding: '8px 14px' }} onChange={e => setResubmitFile(e.target.files[0] || null)} />
                              {resubmitFile && <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--nv-green)' }}>✓ {resubmitFile.name}</p>}
                              {!c.receipt_url && !resubmitFile && <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--nv-red)' }}>This entry has no receipt — please attach one.</p>}
                            </div>
                            {resubmitErr && <p style={{ color: 'var(--nv-red)', fontSize: '13px', marginBottom: '8px' }}>{resubmitErr}</p>}
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button style={{ ...s.btn, opacity: resubmitting || (!c.receipt_url && !resubmitFile) ? 0.5 : 1 }} disabled={resubmitting || (!c.receipt_url && !resubmitFile)} onClick={() => submitResubmit(c.id)}>
                                {resubmitting ? 'Resubmitting...' : 'Submit for review'}
                              </button>
                              <button style={{ ...s.btnSm(''), borderColor: 'var(--nv-border-strong)' }} onClick={() => setResubmitCostId(null)}>Cancel</button>
                            </div>
                          </div>
                        )}
                      </div>
                    )})}
                    {(() => {
                      const myCosts = directCosts.filter(c => c.submitted_by === user?.id)
                      const filtered = myCosts.filter(c => (!costsSearch || (c.description || '').toLowerCase().includes(costsSearch.toLowerCase()) || (c.vendor || '').toLowerCase().includes(costsSearch.toLowerCase())) && (!costsStatusFilter || c.status === costsStatusFilter))
                      return filtered.length > costsPage * 20 ? (
                        <button onClick={() => setCostsPage(p => p + 1)} style={{ ...s.btnSm(''), borderColor: 'var(--nv-border-strong)', width: '100%', marginTop: '8px' }}>
                          Load more ({filtered.length - costsPage * 20} remaining)
                        </button>
                      ) : null
                    })()}

                  </>
                )}

                {/* CONTACTS */}
                {activeTab === 'subs' && (
                  <>
                    {contactSuccess && <div style={s.success}>Contact added successfully.</div>}

                    {/* Add contact button / form */}
                    <div style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'flex-end' }}>
                      <button onClick={() => setShowContactForm(f => !f)} style={s.btnSm('orange')}>
                        {showContactForm ? '✕ Cancel' : '+ Add Contact'}
                      </button>
                    </div>

                    {showContactForm && (
                      <div style={{ ...s.card, marginBottom: '1.5rem' }}>
                        <p style={s.cardTitle}>Add Contact</p>
                        <form onSubmit={submitJobContact}>
                          <div style={{ ...s.grid2, marginBottom: '1rem' }}>
                            <div><label style={s.label}>Name *</label><input style={s.input} required value={contactForm.name} onChange={e => setContactForm(f => ({ ...f, name: e.target.value }))} placeholder="John Smith" autoFocus /></div>
                            <div><label style={s.label}>Company</label><input style={s.input} value={contactForm.company} onChange={e => setContactForm(f => ({ ...f, company: e.target.value }))} placeholder="ABC Engineering" /></div>
                          </div>
                          <div style={{ ...s.grid2, marginBottom: '1rem' }}>
                            <div><label style={s.label}>Role</label><input style={s.input} value={contactForm.role} onChange={e => setContactForm(f => ({ ...f, role: e.target.value }))} placeholder="Inspector, Engineer..." /></div>
                            <div><label style={s.label}>Phone</label><input type="tel" style={s.input} value={contactForm.phone} onChange={e => setContactForm(f => ({ ...f, phone: e.target.value }))} placeholder="(555) 000-0000" /></div>
                          </div>
                          <div style={{ marginBottom: '1rem' }}>
                            <label style={s.label}>Email</label>
                            <input type="email" style={s.input} value={contactForm.email} onChange={e => setContactForm(f => ({ ...f, email: e.target.value }))} placeholder="email@example.com" />
                          </div>
                          <div style={{ marginBottom: '1.5rem' }}>
                            <label style={s.label}>Notes</label>
                            <textarea rows={2} style={{ ...s.input, resize: 'vertical' }} value={contactForm.notes} onChange={e => setContactForm(f => ({ ...f, notes: e.target.value }))} placeholder="Available Mon-Fri, call before noon..." />
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button type="submit" disabled={submittingContact} style={{ ...s.btn, opacity: submittingContact ? 0.6 : 1 }}>
                              {submittingContact ? 'Saving...' : 'Save Contact'}
                            </button>
                          </div>
                        </form>
                      </div>
                    )}

                    {jobContacts.length > 0 && (
                      <>
                        <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '10px', paddingLeft: '2px' }}>Project Contacts</div>
                        {jobContacts.map(c => (
                          <div key={c.id} style={s.card}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
                              <div>
                                <p style={{ margin: '0 0 2px', fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{c.name}</p>
                                {c.company && <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{c.company}</p>}
                              </div>
                              {c.role && (
                                <span style={{ padding: '3px 10px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', letterSpacing: '1px', textTransform: 'uppercase', background: 'var(--nv-blue-bg)', color: 'var(--nv-blue)', border: '1px solid var(--nv-blue-border)', whiteSpace: 'nowrap' }}>
                                  {c.role}
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'flex', gap: '2rem', flexWrap: 'wrap' }}>
                              {c.phone && (
                                <div>
                                  <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '3px' }}>Phone</div>
                                  <a href={`tel:${c.phone}`} style={{ fontSize: '14px', color: 'var(--nv-blue)', textDecoration: 'none' }}>{c.phone}</a>
                                </div>
                              )}
                              {c.email && (
                                <div>
                                  <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '3px' }}>Email</div>
                                  <a href={`mailto:${c.email}`} style={{ fontSize: '14px', color: 'var(--nv-blue)', textDecoration: 'none' }}>{c.email}</a>
                                </div>
                              )}
                            </div>
                            {c.notes && <p style={{ margin: '8px 0 0', fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: '1.5' }}>{c.notes}</p>}
                          </div>
                        ))}
                      </>
                    )}

                    {subContacts.length > 0 && (
                      <>
                        <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', margin: `${jobContacts.length > 0 ? '20px' : '0'} 0 10px`, paddingLeft: '2px' }}>Subcontractors</div>
                        {subContacts.map(sub => (
                          <div key={sub.id} style={s.card}>
                            <p style={{ margin: '0 0 3px', fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{sub.company_name}</p>
                            {sub.contact_name && <p style={{ margin: '0 0 3px', fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{sub.contact_name}</p>}
                            {sub.trade && <p style={{ margin: '0 0 12px', fontSize: '12px', color: 'var(--nv-text-secondary)', textTransform: 'uppercase', letterSpacing: '1px' }}>{sub.trade}</p>}
                            <div style={{ display: 'flex', gap: '2rem', flexWrap: 'wrap' }}>
                              {sub.phone && (
                                <div>
                                  <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '3px' }}>Phone</div>
                                  <a href={`tel:${sub.phone}`} style={{ fontSize: '14px', color: 'var(--nv-blue)', textDecoration: 'none' }}>{sub.phone}</a>
                                </div>
                              )}
                              {sub.email && (
                                <div>
                                  <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', letterSpacing: '1px', textTransform: 'uppercase', marginBottom: '3px' }}>Email</div>
                                  <a href={`mailto:${sub.email}`} style={{ fontSize: '14px', color: 'var(--nv-blue)', textDecoration: 'none' }}>{sub.email}</a>
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </>
                    )}

                    {jobContacts.length === 0 && subContacts.length === 0 && !showContactForm && (
                      <div style={s.empty}>No contacts yet.<br />Tap "+ Add Contact" to save inspectors, engineers, and other project contacts.</div>
                    )}
                  </>
                )}
              </>
            )}

                {/* DOCUMENTS */}
                {activeTab === 'docs' && (
                  <>
                    <div style={s.card}>
                      <p style={s.cardTitle}>Project Documents</p>
                      <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', marginTop: '-0.75rem', marginBottom: '1.25rem' }}>
                        View and upload plans, geotech reports, permits, and other project documents.
                      </p>
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <select
                          value={docCategory}
                          onChange={e => setDocCategory(e.target.value)}
                          style={{ padding: '9px 14px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '14px', color: 'var(--nv-text-primary)', outline: 'none' }}
                        >
                          <option value="plans">Plans</option>
                          <option value="geotech">Geotech / Soil Reports</option>
                          <option value="permits">Permits</option>
                          <option value="specs">Specifications</option>
                          <option value="other">Other</option>
                        </select>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 20px', background: uploadingDoc ? 'var(--nv-surface-alt)' : '#fff7ed', color: uploadingDoc ? 'var(--nv-text-secondary)' : 'var(--nv-orange-text)', border: '1px solid #fdba74', borderRadius: '8px', fontSize: '13px', fontWeight: '700', letterSpacing: '1px', textTransform: 'uppercase', cursor: uploadingDoc ? 'not-allowed' : 'pointer' }}>
                          {uploadingDoc ? 'Uploading...' : '+ Upload Document'}
                          <input type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.dwg,.zip" style={{ display: 'none' }} disabled={uploadingDoc}
                            onChange={e => { if (e.target.files?.[0]) uploadJobDoc(e.target.files[0]); e.target.value = '' }} />
                        </label>
                      </div>
                    </div>

                    {jobDocs.length > 0 && (
                      <div style={s.card}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                          <p style={{ ...s.cardTitle, marginBottom: 0 }}>Uploaded Documents ({jobDocs.length})</p>
                          <select
                            value={filterDocCategory}
                            onChange={e => setFilterDocCategory(e.target.value)}
                            style={{ padding: '7px 12px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '13px', color: 'var(--nv-text-secondary)', outline: 'none' }}
                          >
                            <option value="all">All categories</option>
                            <option value="plans">Plans</option>
                            <option value="geotech">Geotech / Soil Reports</option>
                            <option value="permits">Permits</option>
                            <option value="specs">Specifications</option>
                            <option value="other">Other</option>
                          </select>
                        </div>
                        {jobDocs.filter(d => filterDocCategory === 'all' || d.category === filterDocCategory).map(d => (
                          <div key={d.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: '1px solid var(--nv-border-dim)' }}>
                            <div>
                              <span style={{ fontSize: '14px', color: 'var(--nv-text-primary)' }}>{d.file_name}</span>
                              <div style={{ display: 'flex', gap: '8px', marginTop: '4px', alignItems: 'center' }}>
                                <span style={{ padding: '2px 8px', background: 'var(--nv-yellow-bg)', color: 'var(--nv-orange-text)', border: '1px solid #fdba74', borderRadius: '4px', fontSize: '12px', fontWeight: '700', textTransform: 'uppercase' }}>
                                  {d.category === 'geotech' ? 'Geotech' : d.category === 'plans' ? 'Plans' : d.category === 'permits' ? 'Permits' : d.category === 'specs' ? 'Specs' : 'Other'}
                                </span>
                                <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{new Date(d.uploaded_at).toLocaleDateString()}</span>
                              </div>
                            </div>
                            <button style={s.btnSm('orange')} onClick={() => openJobDoc(d.storage_path)}>Open</button>
                          </div>
                        ))}
                        {jobDocs.filter(d => filterDocCategory === 'all' || d.category === filterDocCategory).length === 0 && (
                          <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', margin: 0 }}>No documents in this category.</p>
                        )}
                      </div>
                    )}

                    {jobDocs.length === 0 && (
                      <div style={{ ...s.card, textAlign: 'center', padding: '3rem' }}>
                        <p style={{ color: 'var(--nv-text-secondary)', margin: 0 }}>No documents uploaded yet for this job.</p>
                      </div>
                    )}
                  </>
                )}

                {/* PUNCH LIST */}
                {activeTab === 'punch' && (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                      <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>
                        {punchItems.length} item{punchItems.length !== 1 ? 's' : ''}{punchItems.filter(p => p.status === 'open').length > 0 ? ` · ${punchItems.filter(p => p.status === 'open').length} open` : ''}
                      </p>
                      <button style={s.btnSm('orange')} onClick={() => setShowPunchForm(v => !v)}>
                        {showPunchForm ? 'Cancel' : '+ Add item'}
                      </button>
                    </div>

                    {showPunchForm && (
                      <div style={s.card}>
                        <h2 style={s.cardTitle}>Add punch list item</h2>
                        <form onSubmit={async e => {
                          e.preventDefault()
                          setSubmittingPunch(true)
                          const res = await fetch('/api/punch-list', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ job_id: selectedJobId, title: punchForm.title, description: punchForm.description || null, due_date: punchForm.due_date || null, created_by: user.id })
                          })
                          if (!res.ok) { alert('Failed to add item. Please try again.'); setSubmittingPunch(false); return }
                          setPunchForm({ title: '', description: '', due_date: '' })
                          setShowPunchForm(false)
                          await loadPunchItems()
                          setSubmittingPunch(false)
                        }}>
                          <div style={{ marginBottom: '1rem' }}>
                            <label style={s.label}>Item *</label>
                            <input style={s.input} required value={punchForm.title} onChange={e => setPunchForm(f => ({ ...f, title: e.target.value }))} placeholder="Fix cracked drywall in room 204..." />
                          </div>
                          <div style={{ ...s.grid2, marginBottom: '1rem' }} className="rx-grid-2">
                            <div>
                              <label style={s.label}>Description</label>
                              <input style={s.input} value={punchForm.description} onChange={e => setPunchForm(f => ({ ...f, description: e.target.value }))} placeholder="Additional details..." />
                            </div>
                            <div>
                              <label style={s.label}>Due date</label>
                              <input type="date" style={s.input} value={punchForm.due_date} onChange={e => setPunchForm(f => ({ ...f, due_date: e.target.value }))} />
                            </div>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button type="submit" disabled={submittingPunch} style={{ ...s.btn, opacity: submittingPunch ? 0.6 : 1 }}>
                              {submittingPunch ? 'Adding...' : 'Add item'}
                            </button>
                          </div>
                        </form>
                      </div>
                    )}

                    {punchItems.length === 0 && !showPunchForm && (
                      <div style={s.empty}>No punch list items yet.<br />Add items as you walk the site.</div>
                    )}

                    {punchItems.map(item => (
                      <div key={item.id} style={{ ...s.row, border: `1px solid ${item.status === 'approved' ? 'var(--nv-green-border)' : item.status === 'sub_complete' ? 'var(--nv-blue-border)' : item.status === 'rejected' ? 'var(--nv-red-border)' : 'var(--nv-border)'}` }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 16px', background: 'var(--nv-surface-alt)', flexWrap: 'wrap', gap: '8px' }}>
                          <div style={{ flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '3px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '14px', fontWeight: '700', color: item.status === 'approved' ? 'var(--nv-green)' : 'var(--nv-text-primary)' }}>{item.title}</span>
                              <span style={s.badge(item.status === 'sub_complete' ? 'partial' : item.status)}>
                                {item.status === 'sub_complete' ? 'ready to inspect' : item.status}
                              </span>
                            </div>
                            <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                              {item.assigned_company && `${item.assigned_company} · `}
                              {item.due_date && `Due ${new Date(item.due_date + 'T12:00:00').toLocaleDateString()}`}
                              {item.completed_at && ` · Completed ${new Date(item.completed_at).toLocaleDateString()}`}
                            </div>
                            {item.description && <div style={{ fontSize: '13px', color: 'var(--nv-text-secondary)', marginTop: '2px' }}>{item.description}</div>}
                          </div>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            {item.status === 'open' && (
                              <button
                                style={{ ...s.btnSm('green'), opacity: updatingPunch === item.id ? 0.6 : 1 }}
                                disabled={updatingPunch === item.id}
                                onClick={async () => {
                                  setUpdatingPunch(item.id)
                                  const res = await fetch('/api/punch-list', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: item.id, status: 'sub_complete' }) })
                                  if (!res.ok) { alert('Update failed. Please try again.'); setUpdatingPunch(null); return }
                                  await loadPunchItems()
                                  setUpdatingPunch(null)
                                }}
                              >
                                {updatingPunch === item.id ? '...' : 'Mark done'}
                              </button>
                            )}
                            {item.status === 'sub_complete' && (
                              <button
                                style={{ ...s.btnSm(''), opacity: updatingPunch === item.id ? 0.6 : 1 }}
                                disabled={updatingPunch === item.id}
                                onClick={async () => {
                                  setUpdatingPunch(item.id)
                                  const res = await fetch('/api/punch-list', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: item.id, status: 'open' }) })
                                  if (!res.ok) { alert('Update failed. Please try again.'); setUpdatingPunch(null); return }
                                  await loadPunchItems()
                                  setUpdatingPunch(null)
                                }}
                              >
                                {updatingPunch === item.id ? '...' : 'Reopen'}
                              </button>
                            )}
                          </div>
                        </div>
                        {item.pm_notes && (
                          <div style={{ background: 'var(--nv-blue-bg)', borderTop: '1px solid var(--nv-blue-border)', padding: '10px 16px' }}>
                            <p style={{ margin: '0 0 4px', fontSize: '12px', color: 'var(--nv-blue)', textTransform: 'uppercase', letterSpacing: '0.8px', fontWeight: '700' }}>PM Notes</p>
                            <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)', lineHeight: '1.5' }}>{item.pm_notes}</p>
                          </div>
                        )}
                      </div>
                    ))}
                  </>
                )}

                {/* INSPECTIONS (every job type) */}
                {activeTab === 'inspections' && (
                  <FieldInspections jobId={selectedJobId} jobType={selectedJob?.job_type} userId={user?.id} s={s} onCount={setPendingInspections} />
                )}

                {/* SITE PHOTOS */}
                {activeTab === 'photos' && (() => {
                  const allPhotos = [
                    ...standalonePhotos.map(p => ({ path: p.storage_path, name: p.file_name, caption: p.caption, tag: p.tag || null, date: photoDateCentral(p.taken_at), internal_only: p.internal_only === true })),
                    // FINAL reports only (prompt 85); a draft's photos stay inside the draft. A picked
                    // job photo already appears above as its job_photos row — skip the duplicate.
                    ...publishedReports(dailyReports).flatMap(r => (r.photos || []).filter(p => !standalonePhotos.some(sp => sp.storage_path === p.path)).map(p => ({ path: p.path, name: p.name, caption: p.caption || null, tag: p.tag || null, date: r.report_date, fromReport: true, reportId: r.id, internal_only: reportPhotoInternal(p, standalonePhotos) }))),
                  ].sort((a, b) => new Date(b.date) - new Date(a.date))
                  const usedTags = [...new Set(allPhotos.filter(p => p.tag).map(p => p.tag))].sort()
                  const filtered = photoTagFilter === 'all' ? allPhotos : allPhotos.filter(p => p.tag === photoTagFilter)
                  const byDate = filtered.reduce((acc, p) => { const d = p.date || 'Unknown'; (acc[d] = acc[d] || []).push(p); return acc }, {})
                  const dates = Object.keys(byDate).sort((a, b) => new Date(b) - new Date(a))

                  return (
                    <>
                      {/* Upload strip */}
                      <div style={s.card}>
                        <label style={{ ...s.label, marginBottom: '8px' }}>Tag</label>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginBottom: '12px' }}>
                          {PHOTO_TAGS.map(t => (
                            <button key={t} type="button" onClick={() => setTagDraft(prev => prev === t ? '' : t)}
                              style={{ padding: '4px 10px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', border: `1px solid ${tagDraft === t ? '#e8590c' : 'var(--nv-border-strong)'}`, background: tagDraft === t ? '#fff7ed' : 'var(--nv-surface-alt)', color: tagDraft === t ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)', transition: 'all 0.1s' }}>
                              {t}
                            </button>
                          ))}
                        </div>
                        <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                          <div style={{ flex: 1, minWidth: '180px' }}>
                            <label style={s.label}>Caption (optional)</label>
                            <input style={s.input} value={captionDraft} onChange={e => setCaptionDraft(e.target.value)} placeholder="Notes about this photo..." />
                          </div>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '11px 20px', background: uploadingGalleryPhoto ? 'var(--nv-text-tertiary)' : '#e8590c', color: '#fff', borderRadius: '8px', fontSize: '14px', fontWeight: '700', cursor: uploadingGalleryPhoto ? 'not-allowed' : 'pointer', letterSpacing: '1px', textTransform: 'uppercase', flexShrink: 0 }}>
                            {uploadingGalleryPhoto ? 'Uploading...' : '+ Add Photo'}
                            <input type="file" accept="image/*" style={{ display: 'none' }} disabled={uploadingGalleryPhoto} multiple onChange={async e => { for (const f of Array.from(e.target.files || [])) await uploadGalleryPhoto(f, undefined, undefined); e.target.value = '' }} />
                          </label>
                        </div>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginTop: '10px', fontSize: '13px', color: 'var(--nv-text-secondary)', cursor: 'pointer' }} title="Internal only photos are hidden from the owner portal">
                          <input type="checkbox" checked={internalOnlyDraft} onChange={e => setInternalOnlyDraft(e.target.checked)} />
                          Internal only (hide from owner)
                        </label>
                      </div>

                      {/* Migration banner / button */}
                      {migration ? (
                        <div style={{ background: migration.done ? 'var(--nv-green-bg)' : 'var(--nv-surface-alt)', border: `1px solid ${migration.done ? 'var(--nv-green-border)' : 'var(--nv-border-strong)'}`, borderRadius: '12px', padding: '1rem 1.25rem', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                          {migration.done ? (
                            <>
                              <span style={{ color: 'var(--nv-green)', fontSize: '14px', fontWeight: '700', flex: 1 }}>All photos optimized — load times are now faster.</span>
                              <button onClick={() => setMigration(null)} style={s.btnSm()}>Dismiss</button>
                            </>
                          ) : (
                            <>
                              <span style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', flex: 1 }}>Optimizing {migration.processed} / {migration.total} photos...</span>
                              <div style={{ width: '100px', height: '4px', background: 'var(--nv-surface-inset)', borderRadius: '2px', overflow: 'hidden', flexShrink: 0 }}>
                                <div style={{ height: '100%', background: '#e8590c', width: `${migration.total ? (migration.processed / migration.total) * 100 : 0}%`, transition: 'width 0.3s ease' }} />
                              </div>
                            </>
                          )}
                        </div>
                      ) : totalGalleryPhotos > 0 && (
                        <div style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'flex-end' }}>
                          <button onClick={migratePhotos} style={s.btnSm()}>Optimize {totalGalleryPhotos} existing photos</button>
                        </div>
                      )}

                      {/* Tag filter pills */}
                      {usedTags.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '1.25rem' }}>
                          <button onClick={() => setPhotoTagFilter('all')} style={{ padding: '5px 12px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', border: `1px solid ${photoTagFilter === 'all' ? '#e8590c' : 'var(--nv-border-strong)'}`, background: photoTagFilter === 'all' ? '#fff7ed' : 'var(--nv-surface-alt)', color: photoTagFilter === 'all' ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)' }}>
                            All ({allPhotos.length})
                          </button>
                          {usedTags.map(t => (
                            <button key={t} onClick={() => setPhotoTagFilter(prev => prev === t ? 'all' : t)} style={{ padding: '5px 12px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', border: `1px solid ${photoTagFilter === t ? '#e8590c' : 'var(--nv-border-strong)'}`, background: photoTagFilter === t ? '#fff7ed' : 'var(--nv-surface-alt)', color: photoTagFilter === t ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)' }}>
                              {t} ({allPhotos.filter(p => p.tag === t).length})
                            </button>
                          ))}
                        </div>
                      )}

                      {allPhotos.length === 0 && (
                        <div style={s.empty}>No photos yet.<br />Add photos directly or they'll appear here from daily reports.</div>
                      )}
                      {allPhotos.length > 0 && filtered.length === 0 && (
                        <div style={s.empty}>No photos tagged "{photoTagFilter}".</div>
                      )}

                      {dates.map(date => (
                        <div key={date} style={{ marginBottom: '1.5rem' }}>
                          <p style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', margin: '0 0 10px' }}>
                            {new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
                            <span style={{ color: 'var(--nv-text-primary)', marginLeft: '8px' }}>{byDate[date].length} photo{byDate[date].length !== 1 ? 's' : ''}</span>
                          </p>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                            {byDate[date].map((p, i) => (
                              <div key={i} style={{ aspectRatio: '1', background: 'var(--nv-surface-alt)', overflow: 'hidden', borderRadius: '4px', position: 'relative', cursor: 'pointer' }} onClick={() => openLightbox(filtered, filtered.indexOf(p))}>
                                {(photoUrls[tp(p.path)] || photoUrls[p.path])
                                  ? <img src={photoUrls[tp(p.path)] || photoUrls[p.path]} loading="lazy" decoding="async" onError={e => { const full = photoUrls[p.path]; if (full && e.target.src !== full) e.target.src = full }} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} alt={p.name} />
                                  : <div style={{ width: '100%', height: '100%', background: 'var(--nv-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--nv-text-primary)', fontSize: '12px' }}>...</div>
                                }
                                {/* Tag badge */}
                                {p.tag && (
                                  <div style={{ position: 'absolute', top: '4px', left: '4px', background: 'rgba(232,89,12,0.85)', color: '#fff', fontSize: '12px', fontWeight: '800', letterSpacing: '0.5px', textTransform: 'uppercase', padding: '2px 5px', borderRadius: '3px', lineHeight: '1.3', maxWidth: '65%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', backdropFilter: 'blur(2px)' }}>
                                    {p.tag}
                                  </div>
                                )}
                                {p.caption && (
                                  <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, background: 'linear-gradient(transparent, rgba(0,0,0,0.8))', padding: '16px 6px 4px', fontSize: '12px', color: 'var(--nv-text-tertiary)', lineHeight: '1.3', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {p.caption}
                                  </div>
                                )}
                                <button
                                  type="button"
                                  onClick={e => { e.stopPropagation(); deletePhoto(p) }}
                                  style={{ position: 'absolute', top: '4px', right: '4px', width: '22px', height: '22px', background: 'rgba(0,0,0,0.75)', border: 'none', borderRadius: '50%', color: deletingPhoto === p.path ? 'var(--nv-text-tertiary)' : 'var(--nv-red)', fontSize: '13px', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}
                                >
                                  {deletingPhoto === p.path ? '…' : '✕'}
                                </button>
                                {p.internal_only && <div title="Hidden from the owner portal" style={{ position: 'absolute', top: '30px', right: '4px', background: 'rgba(17,24,39,0.85)', color: '#fde68a', fontSize: '12px', fontWeight: '800', letterSpacing: '0.5px', textTransform: 'uppercase', padding: '2px 5px', borderRadius: '3px', lineHeight: '1.3' }}>Internal</div>}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </>
                  )
                })()}

                {/* VEHICLES */}
                {activeTab === 'vehicles' && (() => {
                  const LOG_TYPES = ['Weekly Miles', 'Mileage Update', 'Monthly Photo', 'Oil Change', 'Fuel Fill-up', 'Tire Rotation', 'Inspection', 'Damage Report', 'Other']
                  const needsPhoto = ['Monthly Photo', 'Damage Report'].includes(vehicleLogForm.log_type)
                  const needsFuel = vehicleLogForm.log_type === 'Fuel Fill-up'
                  return (
                    <>
                      {vehicleLogMsg && <div style={{ background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '8px', padding: '12px 16px', marginBottom: '1rem', fontSize: '14px', color: 'var(--nv-green)' }}>{vehicleLogMsg}</div>}
                      {vehicleLogError && <div style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '8px', padding: '12px 16px', marginBottom: '1rem', fontSize: '14px', color: 'var(--nv-red)' }}>{vehicleLogError}</div>}

                      {assignedVehicles.length === 0 && (
                        <div style={s.empty}>No vehicles assigned to you yet. Contact your PM.</div>
                      )}

                      {assignedVehicles.map(v => {
                        const logs = vehicleLogs[v.id] || []
                        const isExpanded = expandedVehicleId === v.id
                        const showForm = showVehicleLogForm === v.id
                        const lastMileage = logs.find(l => l.mileage)?.mileage
                        const lastOilChange = logs.find(l => l.log_type === 'Oil Change')
                        const logTypeBadgeColor = t => t === 'Oil Change' ? 'var(--nv-yellow)' : t === 'Damage Report' ? 'var(--nv-red)' : t === 'Monthly Photo' ? 'var(--nv-blue)' : t === 'Fuel Fill-up' ? 'var(--nv-green)' : t === 'Inspection' ? '#7c3aed' : 'var(--nv-text-secondary)'
                        return (
                          <div key={v.id} style={s.card}>
                            {/* Vehicle header */}
                            <div style={{ marginBottom: '1rem' }}>
                              <h2 style={{ ...s.cardTitle, marginBottom: '4px' }}>{v.name}</h2>
                              <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                                {[v.year, v.make, v.model].filter(Boolean).join(' ')}
                                {v.color && ` · ${v.color}`}
                                {v.license_plate && ` · ${v.license_plate}`}
                              </p>
                              {(lastMileage || lastOilChange) && (
                                <p style={{ margin: '6px 0 0', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                                  {lastMileage && <span>{Number(lastMileage).toLocaleString()} mi last logged</span>}
                                  {lastMileage && lastOilChange && ' · '}
                                  {lastOilChange && <span>Last oil change {new Date(lastOilChange.log_date + 'T12:00:00').toLocaleDateString()}</span>}
                                </p>
                              )}
                            </div>

                            {/* Log form */}
                            {showForm ? (
                              <form onSubmit={e => submitVehicleLog(e, v.id)} style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '10px', padding: '1rem', marginBottom: '1rem' }}>
                                <div style={{ ...s.grid2, marginBottom: '12px' }}>
                                  <div>
                                    <label style={s.label}>Log Type *</label>
                                    <select style={s.input} required value={vehicleLogForm.log_type} onChange={e => setVehicleLogForm(f => ({ ...f, log_type: e.target.value }))}>
                                      {LOG_TYPES.map(t => <option key={t} value={t}>{vehicleLogLabel(t)}</option>)}
                                    </select>
                                  </div>
                                  <div>
                                    <label style={s.label}>Date *</label>
                                    <input type="date" style={s.input} required value={vehicleLogForm.log_date} onChange={e => setVehicleLogForm(f => ({ ...f, log_date: e.target.value }))} />
                                  </div>
                                </div>
                                <div style={{ marginBottom: '12px' }}>
                                  <label style={s.label}>Odometer Reading (miles){vehicleLogForm.log_type === 'Weekly Miles' ? ' *' : ''}</label>
                                  <input type="number" style={s.input} required={vehicleLogForm.log_type === 'Weekly Miles'} value={vehicleLogForm.mileage} onChange={e => setVehicleLogForm(f => ({ ...f, mileage: e.target.value }))} placeholder="e.g. 54200" />
                                </div>
                                {needsFuel && (
                                  <div style={{ ...s.grid2, marginBottom: '12px' }}>
                                    <div>
                                      <label style={s.label}>Gallons</label>
                                      <input type="number" step="0.01" style={s.input} value={vehicleLogForm.fuel_gallons} onChange={e => setVehicleLogForm(f => ({ ...f, fuel_gallons: e.target.value }))} placeholder="0.00" />
                                    </div>
                                    <div>
                                      <label style={s.label}>Total Cost ($)</label>
                                      <input type="number" step="0.01" style={s.input} value={vehicleLogForm.fuel_cost} onChange={e => setVehicleLogForm(f => ({ ...f, fuel_cost: e.target.value }))} placeholder="0.00" />
                                    </div>
                                  </div>
                                )}
                                <div style={{ marginBottom: '12px' }}>
                                  <label style={s.label}>Notes {vehicleLogForm.log_type === 'Inspection' ? '(condition, anything to flag)' : ''}</label>
                                  <input style={s.input} value={vehicleLogForm.notes} onChange={e => setVehicleLogForm(f => ({ ...f, notes: e.target.value }))} placeholder={vehicleLogForm.log_type === 'Damage Report' ? 'Describe the damage...' : 'Optional notes...'} />
                                </div>
                                {(needsPhoto || vehicleLogForm.log_type === 'Damage Report') && (
                                  <div style={{ marginBottom: '12px' }}>
                                    <label style={s.label}>Photo {needsPhoto ? '*' : ''}</label>
                                    <input type="file" accept="image/*" capture="environment" style={{ ...s.input, padding: '8px 14px' }} onChange={e => setVehicleLogFile(e.target.files[0])} required={needsPhoto} />
                                  </div>
                                )}
                                <div style={{ display: 'flex', gap: '8px' }}>
                                  <button type="submit" disabled={submittingVehicleLog} style={{ ...s.btn, opacity: submittingVehicleLog ? 0.6 : 1 }}>{submittingVehicleLog ? 'Saving...' : 'Save Log'}</button>
                                  <button type="button" style={s.btnSm('gray')} onClick={() => setShowVehicleLogForm(null)}>Cancel</button>
                                </div>
                              </form>
                            ) : (
                              <button style={{ ...s.btn, marginBottom: '1rem' }} onClick={() => { setShowVehicleLogForm(v.id); if (!vehicleLogs[v.id]) loadVehicleLogsForVehicle(v.id) }}>+ Log Entry</button>
                            )}

                            {/* Log history toggle */}
                            <button style={{ ...s.btnSm('gray'), marginBottom: '0.75rem' }} onClick={() => { setExpandedVehicleId(x => x === v.id ? null : v.id); if (!vehicleLogs[v.id]) loadVehicleLogsForVehicle(v.id) }}>
                              {isExpanded ? 'Hide History' : `View History (${logs.length})`}
                            </button>

                            {isExpanded && (
                              <div>
                                {logs.length === 0 && <p style={{ fontSize: '14px', color: 'var(--nv-text-secondary)', margin: 0 }}>No logs yet.</p>}
                                {logs.map(l => (
                                  <div key={l.id} style={{ padding: '10px 0', borderTop: '1px solid var(--nv-border)' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '3px', flexWrap: 'wrap' }}>
                                      <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-surface-inset)', color: logTypeBadgeColor(l.log_type), border: '1px solid var(--nv-border-strong)' }}>{vehicleLogLabel(l.log_type)}</span>
                                      <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{new Date(l.log_date + 'T12:00:00').toLocaleDateString()}</span>
                                      {l.mileage && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{Number(l.mileage).toLocaleString()} mi</span>}
                                      {l.fuel_gallons && <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{l.fuel_gallons} gal · ${Number(l.fuel_cost || 0).toFixed(2)}</span>}
                                    </div>
                                    {l.notes && <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--nv-text-tertiary)' }}>{l.notes}</p>}
                                    {l.photo_url && <button style={{ ...s.btnSm('gray'), marginTop: '6px' }} onClick={() => openVehiclePhoto(l.photo_url)}>View Photo</button>}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </>
                  )
                })()}

                {/* TOOLS */}
                {activeTab === 'tools' && (() => {
                  const LOG_TYPE_LABELS = { checkin: 'Check In', checkout: 'Checked Out', damage: 'Damage Report', lost: 'Report Lost', maintenance: 'Needs Maintenance', repair: 'Sent for Repair', found: 'Found / Recovered' }
                  const TOOL_STATUS_PILL = { lost: { label: 'Lost', color: 'var(--nv-red)' }, repair: { label: 'In Repair', color: 'var(--nv-blue)' } }
                  return (
                    <>
                      {toolLogMsg && <div style={{ padding: '12px 16px', borderRadius: '8px', marginBottom: '1rem', fontSize: '14px', background: 'var(--nv-green-bg)', color: 'var(--nv-green)', border: '1px solid var(--nv-green-border)' }}>{toolLogMsg}</div>}
                      {toolLogError && <div style={{ padding: '12px 16px', borderRadius: '8px', marginBottom: '1rem', fontSize: '14px', background: 'var(--nv-red-bg)', color: 'var(--nv-red)', border: '1px solid var(--nv-red-border)' }}>{toolLogError}</div>}
                      {purchaseToolMsg && <div style={{ padding: '12px 16px', borderRadius: '8px', marginBottom: '1rem', fontSize: '14px', background: 'var(--nv-green-bg)', color: 'var(--nv-green)', border: '1px solid var(--nv-green-border)' }}>{purchaseToolMsg}</div>}

                      {/* Purchase tool */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                        <p style={{ margin: 0, fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{myTools.length} tool{myTools.length !== 1 ? 's' : ''} assigned to you</p>
                        <button style={s.btnSm('orange')} onClick={() => setShowPurchaseToolForm(v => !v)}>{showPurchaseToolForm ? 'Cancel' : '+ Log Tool Purchase'}</button>
                      </div>

                      {showPurchaseToolForm && (
                        <div style={s.card}>
                          <h2 style={s.cardTitle}>Log Tool Purchase</h2>
                          <form onSubmit={async e => {
                            e.preventDefault()
                            if (!purchaseToolForm.name) return
                            setPurchasingTool(true)
                            try {
                              const userId = (await supabase.auth.getSession()).data.session?.user.id
                              // Add to tool inventory
                              // Server assigns it to the caller and sets status checked_out.
                              const toolRes = await authFetch('/api/tools', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ name: purchaseToolForm.name, brand: purchaseToolForm.brand || null, category: purchaseToolForm.category, purchase_date: purchaseToolForm.purchase_date, purchase_cost: purchaseToolForm.purchase_cost ? parseFloat(purchaseToolForm.purchase_cost) : null, condition: 'good', assigned_to: userId, status: 'checked_out', notes: purchaseToolForm.notes || null })
                              })
                              const toolOut = await readJsonResponse(toolRes)
                              if (!toolOut.ok) { setPurchaseToolMsg('Failed to log tool purchase: ' + toolOut.error); setPurchasingTool(false); return }
                              // Log as job expense if cost entered and job selected (a second, separate save).
                              if (purchaseToolForm.purchase_cost && selectedJobId) {
                                const costRow = { job_id: selectedJobId, cost_date: purchaseToolForm.purchase_date, description: `Tool purchase: ${purchaseToolForm.name}${purchaseToolForm.brand ? ' (' + purchaseToolForm.brand + ')' : ''}`, category: 'Tools', amount: parseFloat(purchaseToolForm.purchase_cost), status: 'approved' }
                                const costRes = await uploadThenSend({
                                  fetchFn: authFetch, putFn: fetch, file: purchaseToolFile || null, target: 'direct-cost-receipt', context: { job_id: selectedJobId },
                                  send: attachment => fetchJson(authFetch, '/api/direct-costs', jsonInit('POST', attachment ? { ...costRow, attachment } : costRow)),
                                })
                                if (!costRes.ok) {
                                  // The tool IS saved; only the job cost failed. Say exactly that (retrying the form would add the tool twice).
                                  if (userId) loadMyTools(userId)
                                  setPurchaseToolForm({ name: '', category: 'Power Tools', brand: '', purchase_cost: '', purchase_date: localToday(), notes: '' })
                                  setPurchaseToolFile(null)
                                  setShowPurchaseToolForm(false)
                                  setPurchaseToolMsg(`${purchaseToolForm.name} was logged, but its cost was NOT posted to the job (${costRes.stage === 'upload' ? 'receipt upload failed: ' : ''}${costRes.error}). Add the cost on the job manually.`)
                                  setPurchasingTool(false)
                                  return
                                }
                              }
                              if (userId) loadMyTools(userId)
                              setPurchaseToolMsg(`${purchaseToolForm.name} logged.${purchaseToolForm.purchase_cost && selectedJobId ? ' Cost posted to job.' : ''}`)
                              setPurchaseToolForm({ name: '', category: 'Power Tools', brand: '', purchase_cost: '', purchase_date: localToday(), notes: '' })
                              setPurchaseToolFile(null)
                              setShowPurchaseToolForm(false)
                              setTimeout(() => setPurchaseToolMsg(''), 4000)
                            } catch { setPurchaseToolMsg('Failed to log tool purchase. Please try again.') }
                            setPurchasingTool(false)
                          }}>
                            <div style={{ ...s.grid2, marginBottom: '1rem' }}>
                              <div>
                                <label style={s.label}>Tool Name *</label>
                                <input style={s.input} required value={purchaseToolForm.name} onChange={e => setPurchaseToolForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. Dewalt Drill" />
                              </div>
                              <div>
                                <label style={s.label}>Category</label>
                                <select style={s.input} value={purchaseToolForm.category} onChange={e => setPurchaseToolForm(f => ({ ...f, category: e.target.value }))}>
                                  {['Power Tools', 'Hand Tools', 'Measuring & Layout', 'Safety Equipment', 'Fasteners & Hardware', 'Electrical', 'Plumbing', 'Other'].map(c => <option key={c} value={c}>{c}</option>)}
                                </select>
                              </div>
                            </div>
                            <div style={{ ...s.grid2, marginBottom: '1rem' }}>
                              <div>
                                <label style={s.label}>Brand / Model</label>
                                <input style={s.input} value={purchaseToolForm.brand} onChange={e => setPurchaseToolForm(f => ({ ...f, brand: e.target.value }))} placeholder="e.g. Dewalt DCD777" />
                              </div>
                              <div>
                                <label style={s.label}>Purchase Date *</label>
                                <input type="date" style={s.input} required value={purchaseToolForm.purchase_date} onChange={e => setPurchaseToolForm(f => ({ ...f, purchase_date: e.target.value }))} />
                              </div>
                            </div>
                            <div style={{ ...s.grid2, marginBottom: '1rem' }}>
                              <div>
                                <label style={s.label}>Cost ($){selectedJobId ? ' — will post to job' : ''}</label>
                                <input type="number" step="0.01" min="0" style={s.input} value={purchaseToolForm.purchase_cost} onChange={e => setPurchaseToolForm(f => ({ ...f, purchase_cost: e.target.value }))} placeholder="0.00" />
                              </div>
                              <div>
                                <label style={s.label}>Receipt (optional)</label>
                                <input type="file" accept="image/*,application/pdf" style={{ ...s.input, padding: '8px 14px' }} onChange={e => setPurchaseToolFile(e.target.files[0])} />
                              </div>
                            </div>
                            <div style={{ marginBottom: '1rem' }}>
                              <label style={s.label}>Notes</label>
                              <input style={s.input} value={purchaseToolForm.notes} onChange={e => setPurchaseToolForm(f => ({ ...f, notes: e.target.value }))} placeholder="Optional notes..." />
                            </div>
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button type="submit" disabled={purchasingTool} style={{ ...s.btn, opacity: purchasingTool ? 0.6 : 1 }}>{purchasingTool ? 'Saving...' : 'Save Purchase'}</button>
                              <button type="button" style={s.btnSm('gray')} onClick={() => setShowPurchaseToolForm(false)}>Cancel</button>
                            </div>
                          </form>
                        </div>
                      )}

                      {myTools.length === 0 && !showPurchaseToolForm && (
                        <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', padding: '3rem', textAlign: 'center', color: 'var(--nv-text-secondary)', fontSize: '14px' }}>
                          No tools checked out to you. Use the button above to log a tool you purchased.
                        </div>
                      )}

                      {myTools.map(tool => {
                        const isExpanded = expandedToolFieldId === tool.id
                        const logs = toolLogsField[tool.id] || []
                        const isLogging = showToolLogForm === tool.id
                        return (
                          <div key={tool.id} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', marginBottom: '10px', overflow: 'hidden' }}>
                            <div style={{ padding: '14px 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                              <div>
                                <p style={{ margin: '0 0 4px', fontSize: '15px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{tool.name}{TOOL_STATUS_PILL[tool.status] && <span style={{ marginLeft: '8px', fontSize: '12px', fontWeight: 700, color: TOOL_STATUS_PILL[tool.status].color }}>· {TOOL_STATUS_PILL[tool.status].label}</span>}</p>
                                <p style={{ margin: 0, fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                                  {[tool.brand, tool.model].filter(Boolean).join(' ')}
                                  {tool.serial_number && ` · SN: ${tool.serial_number}`}
                                  {tool.job_site && ` · ${tool.job_site}`}
                                </p>
                                <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{tool.category} · Condition: <span style={{ color: tool.condition === 'good' ? 'var(--nv-green)' : tool.condition === 'fair' ? 'var(--nv-yellow)' : 'var(--nv-red)' }}>{tool.condition}</span></p>
                              </div>
                              <div style={{ display: 'flex', gap: '8px', flexShrink: 0, marginLeft: '12px' }}>
                                <button style={s.btnSm('orange')} onClick={() => { setShowToolLogForm(isLogging ? null : tool.id); setExpandedToolFieldId(null) }}>Log</button>
                                <button style={s.btnSm('gray')} onClick={() => { setExpandedToolFieldId(isExpanded ? null : tool.id); if (!toolLogsField[tool.id]) loadToolLogsForTool(tool.id); setShowToolLogForm(null) }}>{isExpanded ? 'Hide' : 'History'}</button>
                              </div>
                            </div>

                            {isLogging && (
                              <div style={{ borderTop: '1px solid var(--nv-border)', padding: '1rem 1.25rem', background: 'var(--nv-surface-alt)' }}>
                                <form onSubmit={e => submitToolLog(e, tool)}>
                                  <div style={{ marginBottom: '12px' }}>
                                    <label style={s.label}>Action</label>
                                    <select style={s.input} value={toolLogForm.log_type} onChange={e => setToolLogForm(f => ({ ...f, log_type: e.target.value }))}>
                                      <option value="checkin">Check In (returning tool)</option>
                                      <option value="damage">Damage Report</option>
                                      <option value="lost">Report Lost</option>
                                      <option value="maintenance">Needs Maintenance</option>
                                    </select>
                                  </div>
                                  <div style={{ marginBottom: '12px' }}>
                                    <label style={s.label}>Date</label>
                                    <input type="date" style={s.input} value={toolLogForm.log_date} onChange={e => setToolLogForm(f => ({ ...f, log_date: e.target.value }))} />
                                  </div>
                                  <div style={{ marginBottom: '12px' }}>
                                    <label style={s.label}>{toolLogForm.log_type === 'checkin' ? 'Notes (optional)' : 'Description *'}</label>
                                    <textarea required={toolLogForm.log_type !== 'checkin'} style={{ ...s.input, height: '80px', resize: 'vertical' }} value={toolLogForm.notes} onChange={e => setToolLogForm(f => ({ ...f, notes: e.target.value }))} placeholder={toolLogForm.log_type === 'damage' ? 'Describe the damage...' : toolLogForm.log_type === 'lost' ? 'Where/when was it last seen...' : ''} />
                                  </div>
                                  <div style={{ display: 'flex', gap: '8px' }}>
                                    <button type="submit" style={{ ...s.btn, opacity: submittingToolLog ? 0.6 : 1 }} disabled={submittingToolLog}>{submittingToolLog ? 'Saving...' : 'Submit'}</button>
                                    <button type="button" style={s.btnSm('gray')} onClick={() => setShowToolLogForm(null)}>Cancel</button>
                                  </div>
                                </form>
                              </div>
                            )}

                            {isExpanded && (
                              <div style={{ borderTop: '1px solid var(--nv-border)', padding: '1rem 1.25rem', background: 'var(--nv-surface-alt)' }}>
                                {logs.length === 0 ? <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', margin: 0 }}>No history yet.</p> : logs.map(l => (
                                  <div key={l.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--nv-border-dim)' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                      <span style={{ padding: '2px 8px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', background: 'var(--nv-surface-inset)', color: l.log_type === 'checkin' ? 'var(--nv-green)' : l.log_type === 'checkout' ? 'var(--nv-yellow)' : l.log_type === 'lost' ? 'var(--nv-red)' : 'var(--nv-text-tertiary)', border: '1px solid var(--nv-border-strong)' }}>{LOG_TYPE_LABELS[l.log_type] || l.log_type}</span>
                                      <span style={{ fontSize: '13px', color: 'var(--nv-text-secondary)' }}>{new Date(l.log_date + 'T12:00:00').toLocaleDateString()}</span>
                                      {l.notes && <span style={{ fontSize: '13px', color: 'var(--nv-text-tertiary)' }}>· {l.notes}</span>}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </>
                  )
                })()}

                {/* 2-WEEK LOOKAHEAD */}
                {activeTab === 'lookahead' && (() => {
                  const weekDays = lookaheadDays(lookaheadWeekStart)
                  const todayStr = localToday()
                  const fmtShort = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
                  const smallBtn = { background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '5px', color: 'var(--nv-text-tertiary)', fontSize: '12px', cursor: 'pointer', padding: '3px 8px' }
                  const copyBtn = (
                    <button onClick={copyLAFromLastWeek} disabled={copyingLA} style={{ padding: '7px 14px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', color: 'var(--nv-text-secondary)', fontSize: '14px', fontWeight: '700', cursor: copyingLA ? 'default' : 'pointer' }}>
                      {copyingLA ? 'Copying...' : 'Copy from last week'}
                    </button>
                  )
                  return (
                    <div>
                      {/* Week navigation */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
                        <button onClick={() => shiftLookaheadWeek(-1)} style={{ padding: '7px 14px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', color: 'var(--nv-text-secondary)', fontSize: '14px', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px' }}>{IC.arrowL} Prev</button>
                        <span style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-secondary)', textAlign: 'center' }}>
                          {fmtShort(weekDays[0])}
                          {' – '}
                          {new Date(weekDays[weekDays.length - 1] + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}
                        </span>
                        <button onClick={() => shiftLookaheadWeek(1)} style={{ padding: '7px 14px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', color: 'var(--nv-text-secondary)', fontSize: '14px', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px' }}>Next {IC.arrowR}</button>
                      </div>

                      {!lookahead ? (
                        <div style={s.card}>
                          <p style={{ color: 'var(--nv-text-secondary)', fontSize: '14px', marginBottom: '1rem', textAlign: 'center', margin: '0 0 1rem' }}>No lookahead created for this week yet.</p>
                          <button onClick={createLookahead} style={{ ...s.btn, width: '100%', textAlign: 'center', marginBottom: '8px' }}>Start This Week's Lookahead</button>
                          <div style={{ display: 'flex', justifyContent: 'center' }}>{copyBtn}</div>
                        </div>
                      ) : (
                        <>
                          <div style={{ marginBottom: '1rem' }}>
                            <WorkflowBar lookahead={lookahead} />
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                              <button onClick={printLookahead} style={{ padding: '7px 14px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', color: 'var(--nv-text-secondary)', fontSize: '14px', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px' }}>{IC.dnload} Download PDF</button>
                              {copyBtn}
                              <button
                                onClick={submitLookaheadFromField}
                                disabled={submittingLA || lookaheadActivities.length === 0 || (lookahead.status && lookahead.status !== 'draft')}
                                title={lookahead.status === 'submitted' ? 'Waiting for PM review. Activities are locked until the PM approves it or sends it back.' : lookahead.status === 'approved' ? 'Reviewed by the PM. Ask the PM to send it back to change it.' : undefined}
                                style={{ padding: '7px 16px', background: submittingLA || lookaheadActivities.length === 0 || (lookahead.status && lookahead.status !== 'draft') ? 'var(--nv-surface-inset)' : '#e8590c', border: 'none', borderRadius: '8px', color: submittingLA || lookaheadActivities.length === 0 || (lookahead.status && lookahead.status !== 'draft') ? 'var(--nv-text-secondary)' : '#fff', fontSize: '14px', fontWeight: '700', cursor: submittingLA || lookaheadActivities.length === 0 || (lookahead.status && lookahead.status !== 'draft') ? 'default' : 'pointer' }}
                              >
                                {submittingLA ? 'Submitting...' : lookahead.status === 'submitted' ? 'Submitted — waiting for PM' : lookahead.status === 'approved' ? 'Reviewed by PM' : lookahead.returned_at ? 'Re-submit to PM' : 'Submit to PM'}
                              </button>
                            </div>
                          </div>

                          <ForecastUnavailableNote info={laForecastInfo} />
                          {[0, 1].map(w => {
                            const wkDays = weekDays.slice(w * 7, w * 7 + 7)
                            const wkActs = activitiesInDays(lookaheadActivities, wkDays)
                            const wkManpower = wkActs.reduce((s, a) => s + (parseInt(a.manpower) || 0) + (a.additional_companies || []).reduce((s2, co) => s2 + (parseInt(co.manpower) || 0), 0), 0)
                            const wkInspections = wkActs.filter(a => a.inspection_required).length
                            const wkConstraints = wkActs.filter(hasOpenConstraint).length
                            return (
                            <div key={w} style={{ marginBottom: '1.25rem' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', paddingBottom: '6px', borderBottom: '1px solid var(--nv-border-dim)' }}>
                                <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Week {w + 1} — {fmtShort(wkDays[0])} – {fmtShort(wkDays[wkDays.length - 1])}</span>
                                <span style={{ display: 'flex', gap: '10px' }}>
                                  {wkManpower > 0 && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)' }}>{wkManpower} workers</span>}
                                  {wkInspections > 0 && <span style={{ fontSize: '12px', color: 'var(--nv-yellow)' }}>⚠ {wkInspections} inspection{wkInspections > 1 ? 's' : ''}</span>}
                                  {wkConstraints > 0 && <span style={{ fontSize: '12px', color: 'var(--nv-red)' }}>{wkConstraints} open constraint{wkConstraints > 1 ? 's' : ''}</span>}
                                </span>
                              </div>
                              <div style={{ overflowX: 'auto', marginBottom: '0.5rem' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(150px, 1fr))', gap: '8px', minWidth: '1120px' }}>
                                  {wkDays.map(dateStr => {
                                    const dayActs = activitiesForDay(lookaheadActivities, dateStr)
                                    const isToday = dateStr === todayStr
                                    const weekend = !isToday && isWeekend(dateStr)
                                    const wx = laForecast[dateStr]
                                    return (
                                      <div key={dateStr} style={{ background: weekend ? 'var(--nv-surface-inset)' : 'var(--nv-surface)', border: `1px solid ${isToday ? '#fdba74' : 'var(--nv-border)'}`, borderRadius: '10px', padding: '10px 8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '4px', gap: '4px' }}>
                                          <div>
                                            <div style={{ fontSize: '13px', fontWeight: '700', color: isToday ? 'var(--nv-orange-text)' : 'var(--nv-text-primary)' }}>
                                              {new Date(dateStr + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}
                                              {' '}<span style={{ fontWeight: '400', color: 'var(--nv-text-tertiary)' }}>{fmtShort(dateStr)}</span>
                                            </div>
                                            {isToday && <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-orange-text)', letterSpacing: '0.5px', textTransform: 'uppercase' }}>Today</div>}
                                            <DayWeather day={wx} align="flex-start" />
                                          </div>
                                          <button onClick={() => openAddLAActivity(dateStr)} style={{ background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '5px', color: 'var(--nv-text-secondary)', fontSize: '12px', fontWeight: '700', cursor: 'pointer', padding: '3px 7px', flexShrink: 0 }}>+</button>
                                        </div>
                                        {dayActs.length === 0 && <div style={{ fontSize: '12px', color: 'var(--nv-text-tertiary)', textAlign: 'center', padding: '8px 0' }}>—</div>}
                                        {dayActs.map(act => {
                                          const tc = act.responsible_type === 'sub' ? { bg: 'var(--nv-blue-bg)', fg: 'var(--nv-blue)', bd: 'var(--nv-blue-border)' } : act.responsible_type === 'other' ? { bg: '#fff7ed', fg: 'var(--nv-orange-text)', bd: '#fed7aa' } : { bg: 'var(--nv-green-bg)', fg: 'var(--nv-green)', bd: 'var(--nv-green-border)' }
                                          const rain = rainFlagged(act, wx)
                                          const cold = coldFlagged(act, wx)
                                          const span = dayOfRange(act, dateStr)
                                          return (
                                            <div key={act.id} style={{ background: tc.bg, border: `1px solid ${rain ? 'var(--nv-red-border)' : cold ? 'var(--nv-blue-border)' : tc.bd}`, borderRadius: '8px', padding: '8px', opacity: act.status === 'done' ? 0.65 : 1 }}>
                                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '4px' }}>
                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                  <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--nv-text-primary)', marginBottom: '4px', textDecoration: act.status === 'done' ? 'line-through' : 'none', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{act.description}</div>
                                                  {act.location && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginBottom: '4px' }}>{act.location}</div>}
                                                  <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                                    <StatusChip status={act.status} onChange={status => patchLAActivity(act, { status })} />
                                                    {span && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', padding: '1px 6px', borderRadius: '99px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)' }}>{span}</span>}
                                                    {rain && <RainTag />}
                                                    {cold && <ColdTag low={wx?.low} />}
                                                    <span style={{ fontSize: '12px', fontWeight: '700', padding: '1px 6px', borderRadius: '99px', background: tc.bg, color: tc.fg, border: `1px solid ${tc.bd}` }}>
                                                      {responsibleLabel(act, lookaheadContracts)}
                                                    </span>
                                                    {act.manpower > 0 && <span style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', padding: '1px 6px', borderRadius: '99px', background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)' }}>{act.manpower} ppl</span>}
                                                    {act.inspection_required && <span style={{ fontSize: '12px', color: 'var(--nv-yellow)', padding: '1px 6px', borderRadius: '99px', background: 'var(--nv-tint-amber)', border: '1px solid var(--nv-st-pending-bd)' }}>Insp</span>}
                                                    {act.committed && <span style={{ fontSize: '12px', color: 'var(--nv-green)', padding: '1px 6px', borderRadius: '99px', background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)' }}>✓</span>}
                                                    {(act.additional_companies || []).length > 0 && <span style={{ fontSize: '12px', color: '#7e22ce', padding: '1px 6px', borderRadius: '99px', background: '#faf5ff', border: '1px solid #e9d5ff' }}>+{act.additional_companies.length}</span>}
                                                  </div>
                                                  {act.constraints && <div style={{ fontSize: '12px', color: hasOpenConstraint(act) ? 'var(--nv-red)' : 'var(--nv-text-secondary)', marginTop: '4px' }}>⚠ {act.constraints}</div>}
                                                  {act.constraints_notes && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', marginTop: '4px', fontStyle: 'italic' }}>{act.constraints_notes}</div>}
                                                </div>
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', flexShrink: 0 }}>
                                                  <button onClick={() => openEditLAActivity(act)} style={smallBtn}>Edit</button>
                                                  <button className="nv-del" onClick={() => deleteLAActivity(act.id)} style={{ background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '4px', color: 'var(--nv-red)', fontSize: '12px', cursor: 'pointer', padding: '2px 5px' }}>✕</button>
                                                  <button onClick={() => duplicateLAActivity(act)} style={smallBtn}>Copy</button>
                                                </div>
                                              </div>
                                            </div>
                                          )
                                        })}
                                      </div>
                                    )
                                  })}
                                </div>
                              </div>
                            </div>
                          )})}
                        </>
                      )}
                    </div>
                  )
                })()}

                {/* LOOKAHEAD ACTIVITY MODAL */}
                {showLAModal && (
                  <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.82)', zIndex: 9000, display: 'flex', alignItems: 'flex-end' }} onClick={e => { if (e.target === e.currentTarget) setShowLAModal(false) }}>
                    <div style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border-strong)', borderRadius: '20px 20px 0 0', width: '100%', maxWidth: '760px', margin: '0 auto', padding: '1.75rem', maxHeight: '85vh', overflowY: 'auto' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                        <h3 style={{ margin: 0, fontSize: '16px', fontWeight: '700', color: 'var(--nv-text-primary)' }}>{editingLAActivity ? 'Edit Activity' : 'Add Activity'}</h3>
                        <button onClick={() => setShowLAModal(false)} style={{ background: 'none', border: 'none', color: 'var(--nv-text-secondary)', fontSize: '20px', cursor: 'pointer', padding: '4px 8px', lineHeight: 1 }}>✕</button>
                      </div>

                      <div style={{ marginBottom: '1rem' }}>
                        <label style={s.label}>Description *</label>
                        <input value={laForm.description || ''} onChange={e => setLaForm(f => ({ ...f, description: e.target.value }))} style={s.input} placeholder="What work is being done?" />
                      </div>
                      <div style={{ marginBottom: '1rem' }}>
                        <ActivityDateFields form={laForm} setForm={setLaForm} labelStyle={s.label} inputStyle={s.input} />
                      </div>
                      <div style={{ marginBottom: '1rem' }}>
                        <label style={s.label}>Location</label>
                        <input value={laForm.location || ''} onChange={e => setLaForm(f => ({ ...f, location: e.target.value }))} style={s.input} placeholder="Area / zone on site" />
                      </div>
                      <div style={{ marginBottom: '1rem' }}>
                        <label style={s.label}>Responsible</label>
                        <select value={laForm.responsible_type || 'own_crew'} onChange={e => setLaForm(f => ({ ...f, responsible_type: e.target.value, sub_id: '', other_company_name: '' }))} style={s.input}>
                          <option value="own_crew">Own Crew (NV)</option>
                          <option value="sub">Subcontractor</option>
                          <option value="other">Other Company</option>
                        </select>
                      </div>
                      {laForm.responsible_type === 'sub' && (
                        <div style={{ marginBottom: '1rem' }}>
                          <label style={s.label}>Subcontractor *</label>
                          <select value={laForm.sub_id || ''} onChange={e => setLaForm(f => ({ ...f, sub_id: e.target.value }))} style={s.input}>
                            <option value="">Select subcontractor...</option>
                            {uniqueSubOptions(lookaheadContracts, laForm.sub_id).map(c => <option key={c.id} value={c.id}>{subName(c)}</option>)}
                          </select>
                        </div>
                      )}
                      {laForm.responsible_type === 'other' && (
                        <div style={{ marginBottom: '1rem' }}>
                          <label style={s.label}>Company Name</label>
                          <input value={laForm.other_company_name || ''} onChange={e => setLaForm(f => ({ ...f, other_company_name: e.target.value }))} style={s.input} placeholder="Utility, city crew, other GC, etc." />
                        </div>
                      )}
                      {(laForm.responsible_type === 'own_crew' || laForm.responsible_type === 'sub') && (
                        <div style={{ marginBottom: '1rem' }}>
                          <label style={s.label}>Manpower (# people)</label>
                          <input type="number" value={laForm.manpower || ''} onChange={e => setLaForm(f => ({ ...f, manpower: e.target.value }))} style={s.input} placeholder="4" min="0" />
                        </div>
                      )}
                      <div style={{ marginBottom: '1rem' }}>
                        <label style={s.label}>Equipment</label>
                        <input value={laForm.equipment || ''} onChange={e => setLaForm(f => ({ ...f, equipment: e.target.value }))} style={s.input} placeholder="Equipment or materials needed" />
                      </div>

                      <div style={{ marginBottom: '1rem' }}>
                        <label style={s.label}>Additional Companies on Site</label>
                        {(laForm.additional_companies || []).map((co, idx) => (
                          <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                            <span style={{ flex: 1, fontSize: '14px', color: 'var(--nv-text-primary)', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '7px', padding: '7px 10px' }}>{co.name}{co.manpower ? ` — ${co.manpower} people` : ''}</span>
                            <button onClick={() => setLaForm(f => ({ ...f, additional_companies: f.additional_companies.filter((_, i) => i !== idx) }))} style={{ background: 'none', border: 'none', color: 'var(--nv-text-secondary)', cursor: 'pointer', fontSize: '16px', lineHeight: 1, padding: '4px' }}>✕</button>
                          </div>
                        ))}
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <input value={newLACoName} onChange={e => setNewLACoName(e.target.value)} style={{ ...s.input, flex: 2 }} placeholder="Company name" />
                          <input type="number" value={newLACoManpower} onChange={e => setNewLACoManpower(e.target.value)} style={{ ...s.input, flex: 1 }} placeholder="Manpower (# people)" min="0" />
                          <button
                            onClick={() => { if (!newLACoName.trim()) return; setLaForm(f => ({ ...f, additional_companies: [...(f.additional_companies || []), { name: newLACoName.trim(), manpower: newLACoManpower ? parseInt(newLACoManpower) : null }] })); setNewLACoName(''); setNewLACoManpower('') }}
                            style={{ background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', color: 'var(--nv-text-secondary)', fontSize: '13px', fontWeight: '700', cursor: 'pointer', padding: '0 12px', whiteSpace: 'nowrap', flexShrink: 0 }}
                          >+ Add</button>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '1rem' }}>
                        {[
                          { key: 'inspection_required', label: 'Inspection Required' },
                          { key: 'inspection_scheduled', label: 'Inspection Scheduled' },
                          { key: 'preceding_work_complete', label: 'Preceding Work Complete', help: PRECEDING_WORK_HELP },
                          { key: 'committed', label: 'Committed', help: COMMITTED_HELP },
                        ].map(({ key, label, help }) => (
                          <div key={key}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
                              <input type="checkbox" checked={!!laForm[key]} onChange={e => setLaForm(f => ({ ...f, [key]: e.target.checked }))} style={{ accentColor: '#e8590c', width: '16px', height: '16px', flexShrink: 0 }} />
                              <span style={{ fontSize: '14px', color: 'var(--nv-text-secondary)' }}>{label}</span>
                            </label>
                            {help && <div style={{ fontSize: '12px', color: 'var(--nv-text-secondary)', margin: '2px 0 0 26px', lineHeight: 1.4 }}>{help}</div>}
                          </div>
                        ))}
                      </div>

                      <div style={{ marginBottom: '1rem' }}>
                        <label style={s.label}>Constraints</label>
                        <textarea value={laForm.constraints || ''} onChange={e => setLaForm(f => ({ ...f, constraints: e.target.value }))} style={{ ...s.input, minHeight: '60px', resize: 'vertical' }} placeholder="Blockers or dependencies: approvals, materials, weather" />
                      </div>
                      <div style={{ marginBottom: '1.5rem' }}>
                        <label style={s.label}>Notes</label>
                        <textarea value={laForm.constraints_notes || ''} onChange={e => setLaForm(f => ({ ...f, constraints_notes: e.target.value }))} style={{ ...s.input, minHeight: '60px', resize: 'vertical' }} placeholder="Anything else the crew should know" />
                      </div>

                      {laError && (
                        <div style={{ marginBottom: '1rem', padding: '10px 12px', background: 'var(--nv-red-bg)', border: '1px solid var(--nv-red-border)', borderRadius: '8px', color: 'var(--nv-red)', fontSize: '14px' }}>
                          Could not save: {laError}
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button onClick={() => setShowLAModal(false)} style={{ flex: 1, padding: '12px', background: 'var(--nv-surface-inset)', border: '1px solid var(--nv-border-strong)', borderRadius: '10px', color: 'var(--nv-text-secondary)', fontSize: '14px', fontWeight: '700', cursor: 'pointer' }}>Cancel</button>
                        <button
                          onClick={saveLAActivity}
                          disabled={savingLA || !!activityProblem(laForm)}
                          style={{ flex: 2, padding: '12px', background: savingLA || activityProblem(laForm) ? 'var(--nv-surface-inset)' : '#e8590c', border: 'none', borderRadius: '10px', color: savingLA || activityProblem(laForm) ? 'var(--nv-text-secondary)' : '#fff', fontSize: '14px', fontWeight: '700', cursor: savingLA || activityProblem(laForm) ? 'default' : 'pointer' }}
                        >
                          {savingLA ? 'Saving...' : editingLAActivity ? 'Update Activity' : 'Add Activity'}
                        </button>
                      </div>
                      <FormHint problem={activityProblem(laForm)} />
                    </div>
                  </div>
                )}

                {activeTab === 'maintenance' && profile?.full_name?.toLowerCase() === 'landon moore' && (
                  <div style={{ padding: '0 0 2rem' }}>
                    <form onSubmit={submitMaintenanceReport} style={{ background: 'var(--nv-surface)', border: '1px solid var(--nv-border)', borderRadius: '12px', padding: '20px', marginBottom: '24px' }}>
                      <div style={{ fontSize: '14px', fontWeight: '800', color: 'var(--nv-text-primary)', marginBottom: '16px', letterSpacing: '-0.2px' }}>New Maintenance Report</div>
                      <div style={{ ...s.grid2, marginBottom: '14px' }} className="rx-grid-2">
                        <div>
                          <label style={s.label}>Date <span style={{ color: 'var(--nv-red)' }}>*</span></label>
                          <input type="date" style={s.input} value={maintenanceForm.report_date} onChange={e => setMaintenanceForm(f => ({ ...f, report_date: e.target.value }))} required />
                        </div>
                        <div>
                          <label style={s.label}>Current Hours</label>
                          <input type="number" style={s.input} value={maintenanceForm.current_hours} onChange={e => setMaintenanceForm(f => ({ ...f, current_hours: e.target.value }))} placeholder="e.g. 1842" min="0" step="0.1" />
                        </div>
                      </div>
                      <div style={{ marginBottom: '14px' }}>
                        <label style={s.label}>Equipment <span style={{ color: 'var(--nv-red)' }}>*</span></label>
                        <select style={s.input} value={maintenanceForm.equipment_name} onChange={e => setMaintenanceForm(f => ({ ...f, equipment_name: e.target.value }))} required>
                          <option value="">Select equipment…</option>
                          <option>Cat Mini Excavator 2025 Model 304-07 Serial AN405295</option>
                          <option>Cat Telehandler 2020 TL943D Serial MLJ01178</option>
                          <option>Cat Telehandler 2018 TL943D Serial MLJ00675</option>
                          <option>Cat Compact Track Loader 2021 259D3 Serial CW909438</option>
                        </select>
                      </div>
                      <div style={{ marginBottom: '14px' }}>
                        <label style={s.label}>Work Performed <span style={{ color: 'var(--nv-red)' }}>*</span></label>
                        <textarea style={{ ...s.input, minHeight: '110px', resize: 'vertical' }} value={maintenanceForm.description} onChange={e => setMaintenanceForm(f => ({ ...f, description: e.target.value }))} placeholder="Oil change, filter replacement, greased fittings, inspected tracks…" required />
                      </div>
                      <div style={{ marginBottom: '16px' }}>
                        <label style={s.label}>Photos</label>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 16px', background: uploadingMxPhoto ? 'var(--nv-surface-inset)' : 'var(--nv-surface)', color: uploadingMxPhoto ? 'var(--nv-text-tertiary)' : 'var(--nv-text-primary)', border: '1px solid var(--nv-border-strong)', borderRadius: '8px', fontSize: '13px', fontWeight: '700', cursor: uploadingMxPhoto ? 'not-allowed' : 'pointer', letterSpacing: '1px', textTransform: 'uppercase' }}>
                          {uploadingMxPhoto ? 'Uploading...' : '+ Add Photos'}
                          <input type="file" accept="image/*" multiple style={{ display: 'none' }} disabled={uploadingMxPhoto} onChange={e => { const files = Array.from(e.target.files || []); e.target.value = ''; uploadMaintenancePhotos(files) }} />
                        </label>
                        {maintenancePhotos.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }}>
                            {maintenancePhotos.map((p, i) => (
                              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border)', borderRadius: '6px', padding: '6px 10px', fontSize: '13px', color: 'var(--nv-text-secondary)' }}>
                                {mxPhotoUrls[p.path] && <img src={mxPhotoUrls[p.path]} alt="" style={{ width: '36px', height: '36px', objectFit: 'cover', borderRadius: '4px' }} />}
                                <span>{p.name}</span>
                                <button className="nv-del" type="button" onClick={() => setMaintenancePhotos(l => l.filter((_, j) => j !== i))} style={{ background: 'none', border: 'none', color: 'var(--nv-red)', cursor: 'pointer', fontSize: '14px', padding: 0, lineHeight: 1 }}>×</button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <button type="submit" disabled={submittingMx || uploadingMxPhoto} style={{ ...s.btn, opacity: submittingMx || uploadingMxPhoto ? 0.6 : 1 }}>
                        {submittingMx ? 'Saving...' : uploadingMxPhoto ? 'Uploading photos...' : 'Save Report'}
                      </button>
                    </form>

                    <div style={{ fontSize: '13px', fontWeight: '800', color: 'var(--nv-text-secondary)', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '12px' }}>
                      Past Reports ({maintenanceReports.length})
                    </div>
                    {maintenanceReports.length === 0 && (
                      <div style={{ color: 'var(--nv-text-tertiary)', fontSize: '14px', textAlign: 'center', padding: '32px 0' }}>No reports yet.</div>
                    )}
                    {maintenanceReports.map(r => (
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
                            <button onClick={() => printMaintenanceReport(r)} style={{ ...s.btnSm('orange'), fontSize: '12px' }}>Export PDF</button>
                            <button onClick={() => sendMaintenanceReport(r)} disabled={!!sendingMxReport} style={{ ...s.btnSm('gray'), fontSize: '12px', opacity: sendingMxReport ? 0.6 : 1 }}>{sendingMxReport === r.id ? 'Sending…' : 'Send Report'}</button>
                            <button onClick={() => deleteMxReport(r.id)} style={{ background: 'none', border: '1px solid var(--nv-red-border)', color: 'var(--nv-red)', borderRadius: '6px', padding: '5px 10px', fontSize: '12px', cursor: 'pointer', fontWeight: '700' }}>Delete</button>
                          </div>
                        </div>
                        <div style={{ fontSize: '14px', color: 'var(--nv-text-primary)', lineHeight: 1.6, whiteSpace: 'pre-wrap', background: 'var(--nv-surface-alt)', borderRadius: '6px', padding: '10px 12px', marginBottom: r.photos?.length ? '10px' : 0 }}>{r.description}</div>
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

          </>
        )}

      </main>

      {/* FLOATING CAMERA BUTTON */}
      {selectedJobId && !lightbox && (
        <div style={{ position: 'fixed', bottom: 'calc(24px + env(safe-area-inset-bottom))', right: '20px', zIndex: 1000, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '10px' }}>
          {fabOpen && (
            <div style={{ background: 'var(--nv-surface-alt)', border: '1px solid var(--nv-border-strong)', borderRadius: '14px', padding: '14px', width: '280px', boxShadow: '0 8px 40px rgba(0,0,0,0.7)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <label style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-text-secondary)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>Tag</label>
                {fabCount > 0 && <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--nv-green)', background: 'var(--nv-green-bg)', border: '1px solid var(--nv-green-border)', borderRadius: '99px', padding: '2px 8px' }}>{fabCount} saved</span>}
              </div>
              {/* Tag pill picker */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginBottom: '10px' }}>
                {PHOTO_TAGS.map(t => (
                  <button key={t} type="button" onClick={() => setFabTag(prev => prev === t ? '' : t)}
                    style={{ padding: '4px 10px', borderRadius: '99px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', border: `1px solid ${fabTag === t ? '#e8590c' : 'var(--nv-border-strong)'}`, background: fabTag === t ? '#fff7ed' : 'var(--nv-surface-alt)', color: fabTag === t ? 'var(--nv-orange-text)' : 'var(--nv-text-secondary)', transition: 'all 0.1s' }}>
                    {t}
                  </button>
                ))}
              </div>
              <input value={fabCaption} onChange={e => setFabCaption(e.target.value)} placeholder="Caption (optional)" style={{ ...s.input, marginBottom: '10px' }} />
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '12px', background: uploadingGalleryPhoto ? 'var(--nv-text-tertiary)' : '#e8590c', color: '#fff', borderRadius: '10px', fontSize: '14px', fontWeight: '700', cursor: uploadingGalleryPhoto ? 'default' : 'pointer', letterSpacing: '0.5px' }}>
                {uploadingGalleryPhoto ? 'Saving...' : fabCount > 0 ? 'Take Another' : 'Take / Choose Photo'}
                <input
                  ref={fabInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  disabled={uploadingGalleryPhoto}
                  onChange={async e => {
                    const files = Array.from(e.target.files || [])
                    if (!files.length) return
                    e.target.value = ''
                    for (const f of files) await uploadGalleryPhoto(f, fabCaption, fabTag, false)
                    setFabCount(n => n + files.length)
                    fabInputRef.current?.click()
                  }}
                />
              </label>
              {fabCount > 0 && (
                <p style={{ margin: '8px 0 0', fontSize: '12px', color: 'var(--nv-text-secondary)', textAlign: 'center' }}>Tap ✕ when done</p>
              )}
            </div>
          )}
          <button
            onClick={() => { setFabOpen(o => { if (o) { setFabCount(0); setFabTag('') } return !o }); setFabCaption('') }}
            style={{ width: '58px', height: '58px', borderRadius: '50%', background: fabOpen ? 'var(--nv-text-primary)' : '#e8590c', border: 'none', color: '#fff', fontSize: '24px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 24px rgba(232,89,12,0.45)', transition: 'background 0.15s' }}
          >
            {fabOpen ? '✕' : IC.camera}
          </button>
        </div>
      )}

      {/* LIGHTBOX */}
      {lightbox && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.97)', zIndex: 9999, display: 'flex', flexDirection: 'column' }}>
          {/* Top bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', background: 'rgba(0,0,0,0.6)', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              {lightbox.photos[lightbox.index]?.tag && (
                <span style={{ background: 'rgba(232,89,12,0.85)', color: '#fff', fontSize: '12px', fontWeight: '800', letterSpacing: '1px', textTransform: 'uppercase', padding: '3px 8px', borderRadius: '4px' }}>
                  {lightbox.photos[lightbox.index].tag}
                </span>
              )}
              {lightbox.photos[lightbox.index]?.caption && <span style={{ color: 'var(--nv-text-primary)', fontWeight: '700', fontSize: '14px' }}>{lightbox.photos[lightbox.index].caption}</span>}
              {lightbox.photos[lightbox.index]?.date && <span style={{ color: 'var(--nv-text-secondary)', fontSize: '13px' }}>{new Date(lightbox.photos[lightbox.index].date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <span style={{ color: 'var(--nv-text-secondary)', fontSize: '13px' }}>{lightbox.index + 1} / {lightbox.photos.length}</span>
              <button onClick={() => setLightbox(null)} style={{ background: 'none', border: 'none', color: 'var(--nv-text-secondary)', fontSize: '22px', cursor: 'pointer', padding: '4px 8px', lineHeight: 1 }}>✕</button>
            </div>
          </div>

          {/* Main image */}
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', overflow: 'hidden', padding: '0 60px' }}>
            {photoUrls[lightbox.photos[lightbox.index]?.path]
              ? <img src={photoUrls[lightbox.photos[lightbox.index].path]} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: '4px', userSelect: 'none' }} alt="" />
              : <div style={{ color: 'var(--nv-text-secondary)', fontSize: '14px' }}>Loading...</div>
            }
            {lightbox.photos.length > 1 && <>
              <button onClick={() => setLightbox(l => ({ ...l, index: (l.index - 1 + l.photos.length) % l.photos.length }))} style={{ position: 'absolute', left: '8px', background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff', fontSize: '28px', width: '44px', height: '44px', borderRadius: '50%', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>‹</button>
              <button onClick={() => setLightbox(l => ({ ...l, index: (l.index + 1) % l.photos.length }))} style={{ position: 'absolute', right: '8px', background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff', fontSize: '28px', width: '44px', height: '44px', borderRadius: '50%', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>›</button>
            </>}
          </div>

          {/* Thumbnail strip */}
          {lightbox.photos.length > 1 && (
            <div style={{ display: 'flex', gap: '4px', padding: '10px 14px', background: 'rgba(0,0,0,0.8)', overflowX: 'auto', flexShrink: 0 }}>
              {lightbox.photos.map((p, i) => (
                <button key={i} onClick={() => setLightbox(l => ({ ...l, index: i }))} style={{ flexShrink: 0, width: '52px', height: '52px', borderRadius: '6px', border: i === lightbox.index ? '2px solid #e8590c' : '2px solid transparent', overflow: 'hidden', cursor: 'pointer', padding: 0, background: 'var(--nv-surface-alt)' }}>
                  {(photoUrls[tp(p.path)] || photoUrls[p.path])
                    ? <img src={photoUrls[tp(p.path)] || photoUrls[p.path]} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} alt="" />
                    : <div style={{ width: '100%', height: '100%', background: 'var(--nv-surface-inset)' }} />
                  }
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

