// prompt115: role-preview seed jobs (migration 019) are hidden from job lists/pickers.
const {
  isPreviewJob,
  isArchivedJob,
  inActiveJobList,
  inCompletedJobList,
  isActiveStatusJob,
} = require('../lib/job-lifecycle')

const previewJobs = [
  { id: '33333333-0000-0000-0000-000000003301', job_number: 'PREVIEW-001', project_name: '[PREVIEW] Medical Office Building', job_type: 'commercial', status: 'active', archived: false, is_preview_data: true },
  { id: '33333333-0000-0000-0000-000000003302', job_number: 'PREVIEW-002', project_name: '[PREVIEW] Retail Strip Center', job_type: 'commercial', status: 'active', archived: false, is_preview_data: true },
  { id: '33333333-0000-0000-0000-000000003303', job_number: 'PREVIEW-003', project_name: '[PREVIEW] Warehouse Renovation', job_type: 'commercial', status: 'active', archived: false, is_preview_data: true },
]
const realJob = { id: 'real-1', job_number: '1001', project_name: 'Real Job', job_type: 'commercial', status: 'active', archived: false, is_preview_data: false }
const qaJob = { id: 'qa-1013', job_number: 'TEST-QA-1013', project_name: 'QA Job', job_type: 'commercial', status: 'active', archived: false, is_preview_data: false }

describe('isPreviewJob', () => {
  test('true only when is_preview_data === true', () => {
    expect(isPreviewJob({ is_preview_data: true })).toBe(true)
    previewJobs.forEach(j => expect(isPreviewJob(j)).toBe(true))
  })

  test.each([
    ['false', { is_preview_data: false }],
    ['null', { is_preview_data: null }],
    ['undefined', { is_preview_data: undefined }],
    ['missing field', {}],
    ['0', { is_preview_data: 0 }],
    ['1', { is_preview_data: 1 }],
    ["'true' string", { is_preview_data: 'true' }],
  ])('false for %s', (_label, job) => {
    expect(isPreviewJob(job)).toBe(false)
  })

  test('false for a null / undefined job', () => {
    expect(isPreviewJob(null)).toBe(false)
    expect(isPreviewJob(undefined)).toBe(false)
  })
})

describe('filtering a mixed job list', () => {
  const mixed = [realJob, ...previewJobs, qaJob]

  test('preview jobs drop out; real and TEST-QA-1013 jobs stay', () => {
    const visible = mixed.filter(j => !isPreviewJob(j))
    expect(visible.map(j => j.job_number)).toEqual(['1001', 'TEST-QA-1013'])
  })

  test('searching "preview" over the filtered list finds nothing', () => {
    const visible = mixed.filter(j => !isPreviewJob(j))
    expect(visible.filter(j => j.project_name.toLowerCase().includes('preview') || j.job_number.toLowerCase().includes('preview'))).toEqual([])
  })

  test('active commercial count drops by exactly the preview jobs', () => {
    const before = mixed.filter(inActiveJobList).length
    const after = mixed.filter(j => !isPreviewJob(j) && inActiveJobList(j)).length
    expect(before - after).toBe(3)
  })

  test('a completed or archived preview job is still hidden', () => {
    const done = { ...previewJobs[0], status: 'complete' }
    const archived = { ...previewJobs[1], archived: true }
    const list = [done, archived, { ...realJob, status: 'complete' }]
    expect(list.filter(j => !isPreviewJob(j) && inCompletedJobList(j)).map(j => j.id)).toEqual(['real-1'])
  })
})

describe('lifecycle helpers stay preview-agnostic', () => {
  test('preview jobs are still active / in the active list by the existing helpers', () => {
    previewJobs.forEach(j => {
      expect(isArchivedJob(j)).toBe(false)
      expect(inActiveJobList(j)).toBe(true)
      expect(inCompletedJobList(j)).toBe(false)
      expect(isActiveStatusJob(j)).toBe(true)
    })
  })
})
