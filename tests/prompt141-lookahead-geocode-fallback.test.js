/**
 * Prompt 141 — Lookahead 14-day forecast: geocode fallback when the job Location has no comma
 * before the city ("2505 Prince Street Conway, AR"), plus the "weather unavailable" note.
 * Fake fetch (Open-Meteo-shaped fixtures from prompt141-before-numbers.md), fake db.
 * No network, no DB, no email.
 */
import { describe, it, expect, jest } from '@jest/globals'
import {
  jobZip, pickInStateResult, cityWordCandidates, forecastUnavailableMessage, WEATHER_NO_LOCATION, WEATHER_NOT_FOUND, jobPlace,
} from '../lib/lookahead-weather'
import { loadJobForecast, geocodeFallback } from '../lib/lookahead-forecast'

const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8')

const r = (name, admin1, country_code, latitude, longitude) => ({ name, admin1, country_code, latitude, longitude })
const CONWAY_AR = r('Conway', 'Arkansas', 'US', 35.0887, -92.4421)
const LITTLE_ROCK = r('Little Rock', 'Arkansas', 'US', 34.74648, -92.28959)
const LONGVIEW = r('Longview', 'Texas', 'US', 32.5007, -94.74049)
const FLINT = r('Flint', 'Texas', 'US', 32.20404, -95.34856)
const WYLIE = r('Wylie', 'Texas', 'US', 33.01512, -96.53888)
const LE_MANS = r('Le Mans', 'Pays de la Loire Region', 'FR', 48.0021, 0.20251)

const DEFAULT_GEO = {
  Conway: [CONWAY_AR],
  'Little Rock': [LITTLE_ROCK],
  Longview: [LONGVIEW],
  Flint: [FLINT],
  Wylie: [WYLIE],
  72032: [CONWAY_AR, LE_MANS],
  72223: [LITTLE_ROCK],
  75601: [LONGVIEW],
  75604: [LONGVIEW],
  75605: [LONGVIEW],
  Lane: [r('Lane', 'South Carolina', 'US', 33.52155, -79.87869), r('Lane', 'Oklahoma', 'US', 34.29871, -95.98804), r('Lane', 'Kansas', 'US', 38.43974, -95.08219)],
}

const FORECAST = { daily: { time: ['2026-12-11'], temperature_2m_max: [60], temperature_2m_min: [40], precipitation_probability_max: [10], weather_code: [0] } }

function makeFetch(geo = DEFAULT_GEO) {
  const geocodeNames = []
  const forecastCalls = []
  const fetchImpl = jest.fn(async url => {
    const u = new URL(url)
    if (u.hostname.startsWith('geocoding-api')) {
      const name = u.searchParams.get('name')
      geocodeNames.push(name)
      const results = geo[name]
      return { ok: true, json: async () => (results ? { results } : {}) }
    }
    forecastCalls.push({ lat: Number(u.searchParams.get('latitude')), lng: Number(u.searchParams.get('longitude')) })
    return { ok: true, json: async () => FORECAST }
  })
  return { fetchImpl, geocodeNames, forecastCalls }
}

const db = job => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: job }) }) }) }) })
const load = (job, fetchImpl) => loadJobForecast(db(job), 'J1', { fetchImpl, useCache: false })

describe('comma-less location with a trailing zip', () => {
  it('17401 Chenal Parkway Little Rock, Arkansas 72223 → zip before words', async () => {
    const f = makeFetch()
    const res = await load({ location: '17401 Chenal Parkway Little Rock, Arkansas 72223' }, f.fetchImpl)
    expect(Object.keys(res.days)).toEqual(['2026-12-11'])
    expect(res.place).toBe('Little Rock, Arkansas')
    expect(f.geocodeNames).toEqual(['17401 Chenal Parkway Little Rock', '72223'])
    expect(f.forecastCalls).toEqual([{ lat: 34.74648, lng: -92.28959 }])
  })

  it('1406 McCann Rd Longview, Tx 75601 → Longview via zip 75601', async () => {
    const f = makeFetch()
    const res = await load({ location: '1406 McCann Rd Longview, Tx 75601' }, f.fetchImpl)
    expect(res.place).toBe('Longview, Texas')
    expect(f.geocodeNames).toEqual(['1406 McCann Rd Longview', '75601'])
    expect(f.forecastCalls).toEqual([{ lat: 32.5007, lng: -94.74049 }])
  })
})

describe('comma-less location without a zip → word fallback', () => {
  it('2505 Prince Street Conway, AR → Conway, Arkansas', async () => {
    const f = makeFetch()
    const res = await load({ location: '2505 Prince Street Conway, AR' }, f.fetchImpl)
    expect(f.geocodeNames).toEqual(['2505 Prince Street Conway', 'Prince Street Conway', 'Street Conway', 'Conway'])
    expect(res.place).toBe('Conway, Arkansas')
    expect(Object.keys(res.days)).toEqual(['2026-12-11'])
    expect(f.forecastCalls).toEqual([{ lat: 35.0887, lng: -92.4421 }])
  })

  it('Flint TX (leading 5-digit street number is not a zip)', async () => {
    const f = makeFetch()
    const res = await load({ location: '18755 HWY 155 S Flint, TX ' }, f.fetchImpl)
    expect(f.geocodeNames).toEqual(['18755 HWY 155 S Flint', '155 S Flint', 'S Flint', 'Flint'])
    expect(f.geocodeNames).not.toContain('18755')
    expect(res.place).toBe('Flint, Texas')
  })

  it('Wylie TX', async () => {
    const f = makeFetch()
    const res = await load({ location: '903 Kirby Street Wylie, Texas ' }, f.fetchImpl)
    expect(res.place).toBe('Wylie, Texas')
    expect(f.forecastCalls).toEqual([{ lat: 33.01512, lng: -96.53888 }])
  })

  it('all 8 snapshot rows resolve in the right state', async () => {
    const rows = [
      ['18755 HWY 155 S Flint, TX ', 'Flint, Texas'],
      ['903 Kirby Street Wylie, Texas ', 'Wylie, Texas'],
      ['1406 McCann Rd Longview, Tx 75601', 'Longview, Texas'],
      ['17401 Chenal Parkway Little Rock, Arkansas 72223', 'Little Rock, Arkansas'],
      ['2505 Prince Street Conway, AR', 'Conway, Arkansas'],
      ['100 Coolant Ln Longview, TX 75604', 'Longview, Texas'],
      ['153 Shortleaf Lane Longview, TX 75605', 'Longview, Texas'],
      ['5 Thorntree Longview, TX 75605', 'Longview, Texas'],
    ]
    for (const [location, place] of rows) {
      const f = makeFetch()
      const res = await load({ location }, f.fetchImpl)
      expect(res.place).toBe(place)
      expect(Object.keys(res.days).length).toBe(1)
    }
  })
})

describe('wrong state is rejected', () => {
  it('only Conway, South Carolina → not found, no forecast call', async () => {
    const f = makeFetch({ Conway: [r('Conway', 'South Carolina', 'US', 33.83, -79.04)] })
    const res = await load({ location: '2505 Prince Street Conway, AR' }, f.fetchImpl)
    expect(res).toEqual({ days: {}, reason: 'Job location not found' })
    expect(f.forecastCalls).toEqual([])
  })

  it('zip whose only US result is in another state → not found', async () => {
    const f = makeFetch({ 72223: [r('Somewhere', 'Ohio', 'US', 40, -82)] })
    const res = await load({ location: '17401 Chenal Parkway Little Rock, Arkansas 72223' }, f.fetchImpl)
    expect(res).toEqual({ days: {}, reason: 'Job location not found' })
    expect(f.forecastCalls).toEqual([])
  })
})

describe('no state known → word fallback skipped', () => {
  it('254 Shortleaf Lane → one geocode only, never "Lane"', async () => {
    expect(jobPlace({ location: '254 Shortleaf Lane' })).toEqual({ name: '254 Shortleaf Lane', region: null })
    const f = makeFetch()
    const res = await load({ location: '254 Shortleaf Lane' }, f.fetchImpl)
    expect(f.geocodeNames).toEqual(['254 Shortleaf Lane'])
    expect(res).toEqual({ days: {}, reason: 'Job location not found' })
    expect(f.forecastCalls).toEqual([])
  })

  it('geocodeFallback returns null without calling getJson', async () => {
    const getJson = jest.fn(async () => ({ results: DEFAULT_GEO.Lane }))
    const hit = await geocodeFallback({ location: '254 Shortleaf Lane' }, { name: '254 Shortleaf Lane', region: null }, getJson)
    expect(hit).toBeNull()
    expect(getJson).not.toHaveBeenCalled()
  })
})

describe('zip path with no state', () => {
  it('Somewhere 72032 → Conway, Arkansas (Le Mans dropped)', async () => {
    expect(jobPlace({ location: 'Somewhere 72032' }).region).toBeNull()
    const f = makeFetch()
    const res = await load({ location: 'Somewhere 72032' }, f.fetchImpl)
    expect(f.geocodeNames).toEqual(['Somewhere', '72032'])
    expect(res.place).toBe('Conway, Arkansas')
    expect(f.forecastCalls).toEqual([{ lat: 35.0887, lng: -92.4421 }])
  })
})

describe('normal comma location is unchanged', () => {
  it('2505 Prince Street, Conway, AR → exactly 1 geocode + 1 forecast', async () => {
    const f = makeFetch()
    const res = await load({ location: '2505 Prince Street, Conway, AR' }, f.fetchImpl)
    expect(f.fetchImpl).toHaveBeenCalledTimes(2)
    expect(f.geocodeNames).toEqual(['Conway'])
    expect(res.place).toBe('Conway, Arkansas')
  })
})

describe('empty location', () => {
  it('→ No job location, 0 fetch calls, note says No job location set', async () => {
    const f = makeFetch()
    const res = await load({ location: '' }, f.fetchImpl)
    expect(res).toEqual({ days: {}, reason: 'No job location' })
    expect(f.fetchImpl).not.toHaveBeenCalled()
    expect(forecastUnavailableMessage({ loaded: true, ...res })).toBe('No job location set')
  })
})

describe('pure helpers', () => {
  it('jobZip reads only the trailing zip', () => {
    expect(jobZip({ location: '18755 HWY 155 S Flint, TX ' })).toBeNull()
    expect(jobZip({ location: '903 Kirby Street Wylie, Texas ' })).toBeNull()
    expect(jobZip({ location: '1406 McCann Rd Longview, Tx 75601' })).toBe('75601')
    expect(jobZip({ location: '17401 Chenal Parkway Little Rock, Arkansas 72223' })).toBe('72223')
    expect(jobZip({ location: '2505 Prince Street Conway, AR' })).toBeNull()
    expect(jobZip({ location: '100 Coolant Ln Longview, TX 75604' })).toBe('75604')
    expect(jobZip({ location: '153 Shortleaf Lane Longview, TX 75605' })).toBe('75605')
    expect(jobZip({ location: '5 Thorntree Longview, TX 75605' })).toBe('75605')
    expect(jobZip({ location: 'Fargo, ND 58102-1234' })).toBe('58102')
    expect(jobZip({ zip: '72032', location: 'x 75601' })).toBe('72032')
    expect(jobZip({ zip_code: '72223' })).toBe('72223')
    expect(jobZip({ zip: 'abc', location: '' })).toBeNull()
    expect(jobZip(null)).toBeNull()
  })

  it('cityWordCandidates', () => {
    expect(cityWordCandidates('2505 Prince Street Conway')).toEqual(['Prince Street Conway', 'Street Conway', 'Conway'])
    expect(cityWordCandidates('17401 Chenal Parkway Little Rock')).toEqual(['Parkway Little Rock', 'Little Rock', 'Rock'])
    expect(cityWordCandidates('Conway')).toEqual([])
    expect(cityWordCandidates('Little Rock')).toEqual(['Rock'])
    expect(cityWordCandidates('')).toEqual([])
  })

  it('pickInStateResult is strict', () => {
    const sc = r('Conway', 'South Carolina', 'US', 1, 2)
    expect(pickInStateResult([sc, CONWAY_AR], 'Arkansas')).toEqual({ lat: 35.0887, lng: -92.4421, label: 'Conway, Arkansas' })
    expect(pickInStateResult([sc], 'Arkansas')).toBeNull()
    expect(pickInStateResult([LE_MANS], null)).toBeNull()
    expect(pickInStateResult([LE_MANS, CONWAY_AR], null)).toEqual({ lat: 35.0887, lng: -92.4421, label: 'Conway, Arkansas' })
    expect(pickInStateResult(undefined, 'Arkansas')).toBeNull()
  })

  it('forecastUnavailableMessage', () => {
    expect(forecastUnavailableMessage()).toBe('')
    expect(forecastUnavailableMessage({ loaded: false })).toBe('')
    expect(forecastUnavailableMessage({ loaded: true, days: { '2026-12-11': {} } })).toBe('')
    expect(forecastUnavailableMessage({ loaded: true, days: {}, reason: 'No job location' })).toBe(WEATHER_NO_LOCATION)
    expect(WEATHER_NO_LOCATION).toBe('No job location set')
    const nf = "Weather unavailable: job location not found, check the job's Location"
    expect(WEATHER_NOT_FOUND).toBe(nf)
    expect(forecastUnavailableMessage({ loaded: true, days: {}, reason: 'Job location not found' })).toBe(nf)
    expect(forecastUnavailableMessage({ loaded: true, days: {}, reason: 'HTTP 500' })).toBe(nf)
    expect(forecastUnavailableMessage({ loaded: true, days: {}, error: 'Server error (500)' })).toBe(nf)
    expect(forecastUnavailableMessage({ loaded: true, days: {} })).toBe(nf)
  })
})

describe('source checks', () => {
  it('LookaheadShared exports the hook, the old hook and the note', () => {
    const src = read('app/components/lookahead/LookaheadShared.js')
    expect(src).toMatch(/export function useLookaheadForecastInfo\(/)
    expect(src).toMatch(/export function useLookaheadForecast\(/)
    expect(src).toMatch(/export function ForecastUnavailableNote\(/)
  })

  it('job page note sits before week 1 and the Location input has the placeholder', () => {
    const src = read('app/jobdetail/page.js')
    const note = src.indexOf('<ForecastUnavailableNote info={lookaheadForecastInfo}')
    expect(note).toBeGreaterThan(-1)
    expect(note).toBeLessThan(src.indexOf('renderWeekGrid(week1'))
    expect(src).toContain('placeholder="Street, City, ST ZIP"')
  })

  it('field app note sits before the weeks', () => {
    const src = read('app/field/page.js')
    const note = src.indexOf('<ForecastUnavailableNote info={laForecastInfo}')
    expect(note).toBeGreaterThan(-1)
    expect(note).toBeLessThan(src.indexOf('[0, 1].map(w =>'))
  })

  it('lookahead-print and the weather route are untouched', () => {
    const diff = execFileSync('git', ['diff', 'HEAD', '--', 'lib/lookahead-print.js', 'app/api/lookahead-weather/route.js'], { cwd: ROOT, encoding: 'utf8' })
    expect(diff).toBe('')
  })
})
