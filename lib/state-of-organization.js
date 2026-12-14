// State of organization (prompt153): the state a subcontractor is organized in, printed in the
// subcontract entity line ("..., a LLC of the State of Oklahoma ..."). Pure helpers, no Supabase.
// Blank / never set prints Texas, so existing contracts read exactly as before.

export const DEFAULT_STATE_OF_ORGANIZATION = 'Texas'
export const STATE_OF_ORGANIZATION_MAX = 60

export const US_STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
  MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  DC: 'District of Columbia',
}

const BY_NAME = Object.fromEntries(Object.values(US_STATES).map(n => [n.toLowerCase(), n]))

export function normalizeStateOfOrganization(v) {
  if (typeof v !== 'string') return ''
  let s = v.trim().replace(/\s+/g, ' ')
  s = s.replace(/[^A-Za-z .'-]/g, '').trim()
  s = s.slice(0, STATE_OF_ORGANIZATION_MAX)
  if (!s) return ''
  if (/^[A-Za-z]{2}$/.test(s) && US_STATES[s.toUpperCase()]) return US_STATES[s.toUpperCase()]
  const canonical = BY_NAME[s.toLowerCase()]
  if (canonical) return canonical
  return s
}

export function stateOfOrganizationPhrase(v) {
  const n = normalizeStateOfOrganization(v) || DEFAULT_STATE_OF_ORGANIZATION
  if (n === 'District of Columbia') return 'of the District of Columbia'
  return 'of the State of ' + n
}

export function resolveStateOfOrganization({ override, saved, sub, latestSub } = {}) {
  for (const v of [override, saved, sub?.state_of_organization, latestSub]) {
    const n = normalizeStateOfOrganization(v)
    if (n) return n
  }
  return DEFAULT_STATE_OF_ORGANIZATION
}
