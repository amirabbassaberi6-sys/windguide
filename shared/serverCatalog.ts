import { CountryFilterId, WindscribeLocation } from './types';

export interface PriorityCountryMeta {
  id: Exclude<CountryFilterId, 'all' | 'top5'>;
  nameFa: string;
  nameEn: string;
  code: string;
}

export const PRIORITY_COUNTRIES: PriorityCountryMeta[] = [
  { id: 'us', nameFa: 'آمریکا', nameEn: 'United States', code: 'US' },
  { id: 'de', nameFa: 'آلمان', nameEn: 'Germany', code: 'DE' },
  { id: 'nl', nameFa: 'هلند', nameEn: 'Netherlands', code: 'NL' },
  { id: 'jp', nameFa: 'ژاپن', nameEn: 'Japan', code: 'JP' },
  { id: 'uk', nameFa: 'انگلیس', nameEn: 'United Kingdom', code: 'GB' },
];

export const TOP5_COUNTRY_IDS: Array<Exclude<CountryFilterId, 'all' | 'top5' | 'other'>> = [
  'us',
  'de',
  'nl',
  'jp',
  'uk',
];

const US_CITY_HINTS = new Set([
  'anchorage',
  'ashburn',
  'atlanta',
  'austin',
  'baltimore',
  'bend',
  'boston',
  'buffalo',
  'charlotte',
  'chicago',
  'cincinnati',
  'cleveland',
  'columbus',
  'dallas',
  'denver',
  'detroit',
  'fremont',
  'hillsboro',
  'honolulu',
  'houston',
  'indianapolis',
  'kansas city',
  'las vegas',
  'los angeles',
  'louisville',
  'memphis',
  'mesa',
  'miami',
  'milwaukee',
  'minneapolis',
  'nashville',
  'new jersey',
  'new orleans',
  'new york',
  'oklahoma city',
  'omaha',
  'orlando',
  'philadelphia',
  'phoenix',
  'pittsburgh',
  'portland',
  'raleigh',
  'sacramento',
  'salt lake city',
  'san antonio',
  'san diego',
  'san francisco',
  'san jose',
  'santa clara',
  'santa monica',
  'scottsdale',
  'seattle',
  'south bend',
  'st louis',
  'st. louis',
  'st. paul',
  'tampa',
  'tucson',
  'tulsa',
  'washington dc',
]);

const DE_CITY_HINTS = new Set(['frankfurt', 'berlin', 'munich', 'dusseldorf', 'hamburg']);
const NL_CITY_HINTS = new Set(['amsterdam', 'rotterdam', 'the hague']);
const JP_CITY_HINTS = new Set(['tokyo', 'osaka']);
const UK_CITY_HINTS = new Set(['london', 'manchester', 'edinburgh', 'glasgow']);

export function classifyLocationCountry(
  region: string,
  city: string
): Exclude<CountryFilterId, 'all' | 'top5'> {
  const r = region.trim().toLowerCase();
  const c = city.trim().toLowerCase();

  if (
    /^u\.?s\.?(?:\s|-|$)/i.test(r) ||
    r.includes('united states') ||
    r.includes('usa') ||
    US_CITY_HINTS.has(c)
  ) {
    return 'us';
  }
  if (r.includes('germany') || r === 'de' || DE_CITY_HINTS.has(c)) {
    return 'de';
  }
  if (r.includes('netherlands') || r.includes('holland') || r === 'nl' || NL_CITY_HINTS.has(c)) {
    return 'nl';
  }
  if (r.includes('japan') || r === 'jp' || JP_CITY_HINTS.has(c)) {
    return 'jp';
  }
  if (
    r.includes('united kingdom') ||
    r === 'uk' ||
    r === 'gb' ||
    r.includes('england') ||
    r.includes('britain') ||
    UK_CITY_HINTS.has(c)
  ) {
    return 'uk';
  }

  return 'other';
}

export function getCountryLabelFa(country: Exclude<CountryFilterId, 'all' | 'top5'>): string {
  const found = PRIORITY_COUNTRIES.find((c) => c.id === country);
  return found ? found.nameFa : 'سایر کشورها';
}

export function matchesCountryFilter(
  country: Exclude<CountryFilterId, 'all' | 'top5'>,
  filter: CountryFilterId
): boolean {
  if (filter === 'all') return true;
  if (filter === 'top5') return country !== 'other';
  return country === filter;
}

/**
 * Real Windscribe city catalog across USA, Germany, Netherlands, Japan, UK, and key regional hubs.
 * Used ONLY as a clean fallback if the user's installed windscribe-cli is an older version
 * that does not print locations to stdout. Newer Windscribe Desktop CLI always overrides this
 * dynamically with 100% live output from `windscribe-cli locations`.
 */
const FALLBACK_CATALOG_SEEDS: Array<{
  region: string;
  city: string;
  nickname: string;
  isProOnly: boolean;
}> = [
  // United States (US East / Central / West)
  { region: 'US East', city: 'New York', nickname: 'Empire', isProOnly: false },
  { region: 'US East', city: 'New York', nickname: 'Grand Central', isProOnly: true },
  { region: 'US East', city: 'New York', nickname: 'Gotham', isProOnly: true },
  { region: 'US East', city: 'Washington DC', nickname: 'Precedent', isProOnly: false },
  { region: 'US East', city: 'Miami', nickname: 'Snow', isProOnly: false },
  { region: 'US East', city: 'Miami', nickname: 'Vice', isProOnly: false },
  { region: 'US East', city: 'Chicago', nickname: 'The L', isProOnly: false },
  { region: 'US East', city: 'Chicago', nickname: 'Bulls', isProOnly: true },
  { region: 'US East', city: 'Boston', nickname: 'MIT', isProOnly: true },
  { region: 'US East', city: 'New Jersey', nickname: 'Situation', isProOnly: true },
  { region: 'US East', city: 'Philadelphia', nickname: 'Fresh Prince', isProOnly: true },
  { region: 'US East', city: 'Charlotte', nickname: 'Earnhardt', isProOnly: true },
  { region: 'US East', city: 'Orlando', nickname: 'Tofu Driver', isProOnly: true },
  { region: 'US East', city: 'Detroit', nickname: 'Coney Dog', isProOnly: true },
  { region: 'US East', city: 'Buffalo', nickname: 'Bill', isProOnly: true },
  { region: 'US East', city: 'Ashburn', nickname: 'Cloud City', isProOnly: true },
  { region: 'US East', city: 'Raleigh', nickname: 'Belt Buckle', isProOnly: true },
  { region: 'US East', city: 'Tampa', nickname: 'Cuban Sandwich', isProOnly: true },
  { region: 'US Central', city: 'Atlanta', nickname: 'Mountain', isProOnly: false },
  { region: 'US Central', city: 'Atlanta', nickname: 'Piedmont', isProOnly: true },
  { region: 'US Central', city: 'Dallas', nickname: 'Ranch', isProOnly: false },
  { region: 'US Central', city: 'Dallas', nickname: 'BBQ', isProOnly: true },
  { region: 'US Central', city: 'Denver', nickname: 'Nuggets', isProOnly: true },
  { region: 'US Central', city: 'Kansas City', nickname: 'Barbecue', isProOnly: true },
  { region: 'US Central', city: 'Salt Lake City', nickname: 'Temple Sqr', isProOnly: true },
  { region: 'US Central', city: 'New Orleans', nickname: 'Big Easy', isProOnly: true },
  { region: 'US Central', city: 'South Bend', nickname: 'Hawkins', isProOnly: true },
  { region: 'US West', city: 'Los Angeles', nickname: 'Dogg', isProOnly: false },
  { region: 'US West', city: 'Los Angeles', nickname: 'Pac', isProOnly: true },
  { region: 'US West', city: 'Seattle', nickname: 'Cobain', isProOnly: false },
  { region: 'US West', city: 'Seattle', nickname: 'Hendrix', isProOnly: true },
  { region: 'US West', city: 'San Francisco', nickname: 'Sanitation', isProOnly: true },
  { region: 'US West', city: 'San Jose', nickname: 'Santana', isProOnly: true },
  { region: 'US West', city: 'Santa Clara', nickname: 'Silicon', isProOnly: true },
  { region: 'US West', city: 'Phoenix', nickname: 'Floatie', isProOnly: true },
  { region: 'US West', city: 'Las Vegas', nickname: 'Casino', isProOnly: true },
  { region: 'US West', city: 'Bend', nickname: 'Oregon Trail', isProOnly: true },

  // Germany
  { region: 'Germany', city: 'Frankfurt', nickname: 'Castle', isProOnly: false },
  { region: 'Germany', city: 'Frankfurt', nickname: 'Wurstchen', isProOnly: true },
  { region: 'Germany', city: 'Berlin', nickname: 'Berghain', isProOnly: true },

  // Netherlands
  { region: 'Netherlands', city: 'Amsterdam', nickname: 'Canal', isProOnly: false },
  { region: 'Netherlands', city: 'Amsterdam', nickname: 'Red Light', isProOnly: false },
  { region: 'Netherlands', city: 'Amsterdam', nickname: 'Tulip', isProOnly: true },

  // Japan
  { region: 'Japan', city: 'Tokyo', nickname: 'Drift', isProOnly: true },
  { region: 'Japan', city: 'Tokyo', nickname: 'Wabi', isProOnly: true },
  { region: 'Japan', city: 'Osaka', nickname: 'Umeda', isProOnly: true },

  // United Kingdom
  { region: 'United Kingdom', city: 'London', nickname: 'Crumpets', isProOnly: false },
  { region: 'United Kingdom', city: 'London', nickname: 'Custard', isProOnly: false },
  { region: 'United Kingdom', city: 'London', nickname: 'Biscuits', isProOnly: true },
  { region: 'United Kingdom', city: 'Manchester', nickname: 'City', isProOnly: true },
  { region: 'United Kingdom', city: 'Edinburgh', nickname: 'Haggis', isProOnly: true },

  // Additional popular EU/Regional Windscribe cities
  { region: 'Switzerland', city: 'Zurich', nickname: 'Alphorn', isProOnly: false },
  { region: 'Switzerland', city: 'Zurich', nickname: 'Lindenhof', isProOnly: true },
  { region: 'Austria', city: 'Vienna', nickname: 'Hofburg', isProOnly: true },
  { region: 'France', city: 'Paris', nickname: 'Seine', isProOnly: false },
  { region: 'Romania', city: 'Bucharest', nickname: 'No Vampires', isProOnly: false },
  { region: 'Turkey', city: 'Istanbul', nickname: 'Ataturk', isProOnly: false },
];

export function getFallbackWindscribeLocations(): WindscribeLocation[] {
  return FALLBACK_CATALOG_SEEDS.map((item) => {
    const country = classifyLocationCountry(item.region, item.city);
    return {
      id: `${item.region}::${item.city}::${item.nickname}`.toLowerCase(),
      region: item.region,
      city: item.city,
      nickname: item.nickname,
      // In fallback mode connect by city name so older CLI works reliably even if a nickname changed
      connectTarget: item.city,
      country,
      isProOnly: item.isProOnly,
      isDisabled: false,
      is10Gbps: false,
      rawLine: `${item.region} - ${item.city} - ${item.nickname}`,
    };
  });
}

/**
 * Returns a normalized country bucket key so sub-regions like "US East", "US Central",
 * and "US West" all group together under "us" (and regional suffixes are stripped for others).
 */
export function getCountryBucketKey(
  loc: Pick<WindscribeLocation, 'country' | 'region' | 'city'>
): string {
  if (loc.country !== 'other') {
    return loc.country;
  }
  const regionClean = (loc.region || '')
    .trim()
    .toLowerCase()
    .replace(/\b(east|west|north|south|central|southeast|southwest|northeast|northwest)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return regionClean || loc.city.trim().toLowerCase() || 'other';
}

/**
 * Computes the exact count of unique testable locations and countries that Quick Scan
 * (capped per country) or Deep Scan (all locations) will schedule for a given scope.
 */
export function computeScanLocationPreview(
  locations: WindscribeLocation[],
  proLockedCities: string[],
  mode: 'quick' | 'deep',
  countryScope: CountryFilterId,
  perCountryQuickCap: number
): { locationCount: number; countryCount: number } {
  const lockedSet = new Set(proLockedCities.map((c) => c.toLowerCase()));
  const seenTargets = new Set<string>();
  const countByBucket = new Map<string, number>();

  for (const loc of locations) {
    if (loc.isDisabled) continue;
    if (
      lockedSet.has(loc.city.toLowerCase()) ||
      lockedSet.has(loc.connectTarget.toLowerCase())
    ) {
      continue;
    }
    if (!matchesCountryFilter(loc.country, countryScope)) continue;
    const targetKey = loc.connectTarget.toLowerCase();
    if (seenTargets.has(targetKey)) continue;
    seenTargets.add(targetKey);

    const bucket = getCountryBucketKey(loc);
    countByBucket.set(bucket, (countByBucket.get(bucket) ?? 0) + 1);
  }

  let locationCount = 0;
  const cap = Math.max(1, perCountryQuickCap);
  for (const cnt of countByBucket.values()) {
    locationCount += mode === 'quick' ? Math.min(cnt, cap) : cnt;
  }

  return {
    locationCount,
    countryCount: countByBucket.size,
  };
}
