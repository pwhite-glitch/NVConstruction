// prompt122: TEST-QA-1013 is hidden from job lists/pickers by an explicit id + job_number
// allowlist (UI-only), alongside the prompt115 preview seeds. No name regex.
const {
  isPreviewJob,
  isHiddenTestJob,
  isHiddenJob,
  HIDDEN_TEST_JOB_IDS,
  HIDDEN_TEST_JOB_NUMBERS,
  HIDDEN_TEST_JOB_IDS_IN,
  inActiveJobList,
  isActiveStatusJob,
} = require('../lib/job-lifecycle')

const QA_ID = '03b07fb2-2736-4000-9c0d-b984db27bf82'
const QA_NUM = 'TEST-QA-1013'

const previewJobs = [
  { id: '33333333-3333-4333-8333-333333333301', job_number: 'PREVIEW-001', project_name: '[PREVIEW] Medical Office Building', job_type: 'commercial', status: 'active', archived: false, is_preview_data: true },
  { id: '33333333-3333-4333-8333-333333333302', job_number: 'PREVIEW-002', project_name: '[PREVIEW] Retail Strip Center', job_type: 'commercial', status: 'active', archived: false, is_preview_data: true },
  { id: '33333333-3333-4333-8333-333333333303', job_number: 'PREVIEW-003', project_name: '[PREVIEW] Warehouse Renovation', job_type: 'commercial', status: 'active', archived: false, is_preview_data: true },
]
const qaJob = { id: QA_ID, job_number: QA_NUM, project_name: '[TEST] Portal Functionality Review - No Real Work', job_type: 'commercial', status: 'active', archived: false, is_preview_data: false, nv_role: 'gc' }
const realJob = { id: 'real-1', job_number: '1001', project_name: 'Real Job', job_type: 'commercial', status: 'active', archived: false, is_preview_data: false }
const demolition = { id: 'c002749e-4421-4d06-9eb5-17337cff884e', job_number: '127', project_name: '7 Point Demolition', job_type: 'commercial', status: 'active', archived: false, is_preview_data: false }
const testingLab = { id: 'lab-1', job_number: '2001', project_name: 'Materials Testing Laboratory', job_type: 'commercial', status: 'active', archived: false, is_preview_data: false }
const contest = { id: 'stage-1', job_number: '2002', project_name: 'Contest Stage', location: 'QA Blvd', job_type: 'commercial', status: 'active', archived: false, is_preview_data: false }
const residential = { id: 'res-1', job_number: 'R-101', project_name: 'NoLo Lot 2 Blk 4', job_type: 'residential', status: 'active', archived: false, is_preview_data: false }

describe('allowlist', () => {
  test('exactly the TEST-QA-1013 id and number', () => {
    expect([...HIDDEN_TEST_JOB_IDS]).toEqual([QA_ID])
    expect([...HIDDEN_TEST_JOB_NUMBERS]).toEqual([QA_NUM])
    expect(HIDDEN_TEST_JOB_IDS_IN).toBe(`(${QA_ID})`)
  })
})

describe('isHiddenTestJob', () => {
  test('true by id, by job_number, and with both', () => {
    expect(isHiddenTestJob({ id: QA_ID })).toBe(true)
    expect(isHiddenTestJob({ job_number: QA_NUM })).toBe(true)
    expect(isHiddenTestJob(qaJob)).toBe(true)
  })

  test.each([
    ['missing id and number', { project_name: '[TEST] anything' }],
    ['other id and number', { id: 'x', job_number: 'TEST-QA-1014' }],
    ['lowercase number', { job_number: 'test-qa-1013' }],
  ])('false for %s', (_l, j) => {
    expect(isHiddenTestJob(j)).toBe(false)
  })
})

describe('isHiddenJob', () => {
  test('true for the three PREVIEW seeds and TEST-QA-1013', () => {
    previewJobs.forEach(j => expect(isHiddenJob(j)).toBe(true))
    expect(isHiddenJob(qaJob)).toBe(true)
  })

  test.each([
    ['real job', realJob],
    ['7 Point Demolition (#127)', demolition],
    ['Materials Testing Laboratory', testingLab],
    ['Contest Stage', contest],
    ['residential job', residential],
    ['null', null],
    ['undefined', undefined],
    ['{}', {}],
  ])('false (and isHiddenTestJob false) for %s', (_l, j) => {
    expect(isHiddenJob(j)).toBe(false)
    expect(isHiddenTestJob(j)).toBe(false)
  })

  test('filtering a mixed list keeps real + lookalike names, drops PREVIEW-00x and TEST-QA-1013', () => {
    const mixed = [...previewJobs, qaJob, realJob, demolition, testingLab, contest, residential]
    expect(mixed.filter(j => !isHiddenJob(j)).map(j => j.job_number)).toEqual(['1001', '127', '2001', '2002', 'R-101'])
  })
})

describe('existing helpers unchanged', () => {
  test('active helpers stay hidden-job-agnostic', () => {
    expect(inActiveJobList(qaJob)).toBe(true)
    expect(isActiveStatusJob(qaJob)).toBe(true)
  })

  test('isPreviewJob is still false for TEST-QA-1013 (prompt115 rule intact)', () => {
    expect(isPreviewJob(qaJob)).toBe(false)
    previewJobs.forEach(j => expect(isPreviewJob(j)).toBe(true))
  })
})
