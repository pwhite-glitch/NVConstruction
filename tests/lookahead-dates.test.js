import { describe, it, expect } from '@jest/globals'
import {
  addDays, mondayOf, lookaheadDays, activityOnDay, activitiesForDay, activitiesInDays, workingDaysOf,
  workingDaysBetween, addWorkingDays, shiftActivity, moveActivityTo, rangeLabel, dayOfRange, planCopyForward, isWeekend,
} from '../lib/lookahead-dates'

// Mon 2026-11-02 .. Sun 2026-11-15
const MON = '2026-11-02'

describe('working days', () => {
  it('lookaheadDays is the 14 calendar days (Mon–Sun, Mon–Sun) from the Monday', () => {
    const days = lookaheadDays(MON)
    expect(days).toHaveLength(14)
    expect(days).toEqual([
      '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08',
      '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15',
    ])
    expect(days).toContain('2026-11-07') // Sat
    expect(days).toContain('2026-11-08') // Sun
    expect(days).toContain('2026-11-14') // Sat
    expect(days).toContain('2026-11-15') // Sun
    expect(days[days.length - 1]).toBe('2026-11-15')
    expect(days[days.length - 1]).not.toBe('2026-11-13')
  })

  it('mondayOf', () => {
    expect(mondayOf('2026-11-04')).toBe(MON)
    expect(mondayOf('2026-11-08')).toBe(MON) // Sunday belongs to the week before
    expect(mondayOf(MON)).toBe(MON)
  })

  it('addWorkingDays skips weekends both ways', () => {
    expect(addWorkingDays('2026-11-06', 1)).toBe('2026-11-09')
    expect(addWorkingDays('2026-11-09', -1)).toBe('2026-11-06')
    expect(addWorkingDays('2026-11-04', 0)).toBe('2026-11-04')
  })

  it('workingDaysBetween', () => {
    expect(workingDaysBetween('2026-11-05', '2026-11-10')).toBe(3)
    expect(workingDaysBetween('2026-11-10', '2026-11-05')).toBe(-3)
    expect(workingDaysBetween(MON, MON)).toBe(0)
  })
})

describe('multi-day activities', () => {
  const single = { id: 's', planned_date: '2026-11-04', end_date: null }
  const multi = { id: 'm', planned_date: '2026-11-05', end_date: '2026-11-10' } // Thu..Tue across a weekend

  it('a single-day activity (end = start or null) shows on one day', () => {
    expect(workingDaysOf(single)).toEqual(['2026-11-04'])
    expect(workingDaysOf({ ...single, end_date: '2026-11-04' })).toEqual(['2026-11-04'])
    expect(rangeLabel(single)).toBeNull()
  })

  it('shows on every working day in its range, not the weekend', () => {
    expect(workingDaysOf(multi)).toEqual(['2026-11-05', '2026-11-06', '2026-11-09', '2026-11-10'])
    expect(activityOnDay(multi, '2026-11-07')).toBe(false)
    expect(activitiesForDay([single, multi], '2026-11-09').map(a => a.id)).toEqual(['m'])
    expect(activitiesForDay([single, multi], '2026-11-04').map(a => a.id)).toEqual(['s'])
  })

  it('counts each activity once per week', () => {
    const days = lookaheadDays(MON)
    expect(activitiesInDays([single, multi], days.slice(0, 7)).map(a => a.id)).toEqual(['s', 'm'])
    expect(activitiesInDays([single, multi], days.slice(7, 14)).map(a => a.id)).toEqual(['m'])
    const sat = { id: 'sat', planned_date: '2026-11-07', end_date: null }
    expect(activitiesInDays([single, multi, sat], days.slice(0, 7)).map(a => a.id)).toEqual(['s', 'm', 'sat'])
    expect(activitiesInDays([single, multi, sat], days.slice(7, 14)).map(a => a.id)).toEqual(['m'])
  })

  it('labels', () => {
    expect(rangeLabel(multi)).toMatch(/4 days$/)
    expect(dayOfRange(multi, '2026-11-09')).toBe('Day 3 of 4')
    expect(dayOfRange(single, '2026-11-04')).toBeNull()
  })

  it('drag: dropping day 1 of a range one day later moves the whole range', () => {
    expect(shiftActivity(multi, '2026-11-05', '2026-11-06')).toEqual({ planned_date: '2026-11-06', end_date: '2026-11-11' })
  })

  it('drag: dropping the Monday card back to Friday moves by one working day', () => {
    expect(shiftActivity(multi, '2026-11-09', '2026-11-06')).toEqual({ planned_date: '2026-11-04', end_date: '2026-11-09' })
  })

  it('drag a single-day activity', () => {
    expect(shiftActivity(single, '2026-11-04', '2026-11-12')).toEqual({ planned_date: '2026-11-12', end_date: null })
  })

  it('Move to day keeps the working-day length', () => {
    expect(moveActivityTo(multi, '2026-11-11')).toEqual({ planned_date: '2026-11-11', end_date: '2026-11-16' })
    expect(moveActivityTo(single, '2026-11-09')).toEqual({ planned_date: '2026-11-09', end_date: null })
  })
})

describe('weekend-dated work (prompt 121)', () => {
  const multi = { id: 'm', planned_date: '2026-11-05', end_date: '2026-11-10' } // Thu..Tue, not weekend-dated
  const sat = { id: 'sat', planned_date: '2026-11-07', end_date: null } // Saturday only
  const friSat = { id: 'fs', planned_date: '2026-11-06', end_date: '2026-11-07' }
  const satMon = { id: 'sm', planned_date: '2026-11-07', end_date: '2026-11-09' }
  const friMon = { id: 'fm', planned_date: '2026-11-06', end_date: '2026-11-09' }

  it('isWeekend is Sat/Sun only', () => {
    expect(isWeekend('2026-11-07')).toBe(true)
    expect(isWeekend('2026-11-08')).toBe(true)
    expect(isWeekend('2026-11-06')).toBe(false)
    expect(isWeekend('2026-11-09')).toBe(false)
  })

  it('a Saturday-only activity shows on Saturday only and counts in the lookahead', () => {
    expect(activityOnDay(sat, '2026-11-07')).toBe(true)
    expect(activityOnDay(sat, '2026-11-06')).toBe(false)
    expect(activityOnDay(sat, '2026-11-08')).toBe(false)
    expect(activitiesInDays([sat], lookaheadDays(MON)).map(a => a.id)).toEqual(['sat'])
    expect(activitiesForDay([multi, sat], '2026-11-07').map(a => a.id)).toEqual(['sat'])
  })

  it('a weekday span across the weekend (Thu–Tue, Fri–Mon) is not drawn on Sat/Sun', () => {
    for (const a of [multi, friMon]) {
      expect(activityOnDay(a, '2026-11-07')).toBe(false)
      expect(activityOnDay(a, '2026-11-08')).toBe(false)
    }
    expect(activityOnDay(friMon, '2026-11-06')).toBe(true)
    expect(activityOnDay(friMon, '2026-11-09')).toBe(true)
  })

  it('Fri–Sat shows on Friday and Saturday, not Sunday', () => {
    expect(activityOnDay(friSat, '2026-11-06')).toBe(true)
    expect(activityOnDay(friSat, '2026-11-07')).toBe(true)
    expect(activityOnDay(friSat, '2026-11-08')).toBe(false)
  })

  it('Sat–Mon shows on Saturday, Sunday and Monday', () => {
    expect(activityOnDay(satMon, '2026-11-07')).toBe(true)
    expect(activityOnDay(satMon, '2026-11-08')).toBe(true)
    expect(activityOnDay(satMon, '2026-11-09')).toBe(true)
    expect(activityOnDay(satMon, '2026-11-06')).toBe(false)
    expect(activityOnDay(satMon, '2026-11-10')).toBe(false)
  })

  it('labels stay on working days: Fri–Sat is "1 day", Thu–Tue is still 4 days', () => {
    expect(rangeLabel(friSat)).toMatch(/^Fri,? 11\/6 – Sat,? 11\/7 · 1 day$/)
    expect(workingDaysOf(friSat)).toEqual(['2026-11-06'])
    expect(dayOfRange(friSat, '2026-11-07')).toBeNull()
    expect(rangeLabel(multi)).toMatch(/4 days$/)
  })

  it('drag Friday → Saturday moves by +1 calendar day; Friday → Monday is still one working day', () => {
    expect(shiftActivity({ id: 'f', planned_date: '2026-11-06', end_date: null }, '2026-11-06', '2026-11-07'))
      .toEqual({ planned_date: '2026-11-07', end_date: null })
    expect(shiftActivity(friMon, '2026-11-06', '2026-11-07')).toEqual({ planned_date: '2026-11-07', end_date: '2026-11-10' })
    expect(shiftActivity({ id: 'f', planned_date: '2026-11-06', end_date: null }, '2026-11-06', '2026-11-09'))
      .toEqual({ planned_date: '2026-11-09', end_date: null })
    expect(shiftActivity(multi, '2026-11-06', '2026-11-09')).toEqual({ planned_date: '2026-11-06', end_date: '2026-11-11' })
  })
})

describe('planCopyForward (Copy from last week)', () => {
  const THIS = '2026-11-09'
  const base = { description: 'Frame walls', responsible_type: 'own_crew', manpower: 4, lookahead_id: 'prev' }
  const prev = [
    { ...base, id: 'p1', planned_date: '2026-11-03', status: 'in_progress' }, // Tue last week -> Tue this week
    { ...base, id: 'p2', description: 'Pour slab', planned_date: '2026-11-04', status: 'done' }, // finished: skipped
    { ...base, id: 'p3', description: 'Set steel', planned_date: '2026-11-10', status: 'not_started' }, // already this week: kept
    { ...base, id: 'p4', description: 'Grade lot', planned_date: '2026-11-05', end_date: '2026-11-11', status: 'delayed' }, // spans into this week
    { ...base, id: 'p5', description: 'Old item', planned_date: '2026-11-06' }, // no status (before migration 035)
  ]

  it('carries unfinished work to the matching days', () => {
    const rows = planCopyForward(prev, [], THIS)
    expect(rows.map(r => [r.carried_from_id, r.planned_date, r.end_date, r.status])).toEqual([
      ['p1', '2026-11-10', null, 'in_progress'],
      ['p3', '2026-11-10', null, 'not_started'],
      ['p4', '2026-11-09', '2026-11-11', 'delayed'],
      ['p5', '2026-11-13', null, 'not_started'],
    ])
  })

  it('copies the work details but not the id or old lookahead', () => {
    const [row] = planCopyForward(prev, [], THIS)
    expect(row).toMatchObject({ description: 'Frame walls', responsible_type: 'own_crew', manpower: 4 })
    expect(row).not.toHaveProperty('id')
    expect(row).not.toHaveProperty('lookahead_id')
  })

  it('moves a multi-day activity entirely in last week by one week', () => {
    const rows = planCopyForward([{ ...base, id: 'x', planned_date: '2026-11-02', end_date: '2026-11-04' }], [], THIS)
    expect(rows[0]).toMatchObject({ planned_date: '2026-11-09', end_date: '2026-11-11' })
  })

  it('pressing it twice copies nothing new', () => {
    const first = planCopyForward(prev, [], THIS).map((r, i) => ({ ...r, id: `n${i}` }))
    expect(planCopyForward(prev, first, THIS)).toEqual([])
  })

  it('before migration 035 (no carried_from_id) it still skips same description on same day', () => {
    const existing = planCopyForward(prev, [], THIS).map(({ carried_from_id, ...r }) => r)
    expect(planCopyForward(prev, existing, THIS)).toEqual([])
  })

  it('skips blank descriptions', () => {
    expect(planCopyForward([{ ...base, id: 'b', description: '  ', planned_date: '2026-11-03' }], [], THIS)).toEqual([])
  })
})

describe('addDays', () => {
  it('crosses month ends', () => {
    expect(addDays('2026-10-30', 3)).toBe('2026-11-02')
  })
})
