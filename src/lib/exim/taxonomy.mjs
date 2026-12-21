// EXIM Buyer Intelligence — domain taxonomy for an Indian merchant exporter.
// Everything here is data only: commodity groups, target regions, target
// buying roles, exclusion rules and KPI benchmarks. No network, no state.

/** Commodity groups the exporter sells (user's product lines). */
export const INDUSTRIES = [
  { id: 'rice', label: 'Rice (Basmati & Non-basmati)', hs: ['1006.30', '1006.40', '1006.20'], keywords: ['basmati', 'non-basmati', 'rice', 'paddy', 'sella', 'parboiled', '1121', '1509', 'steam rice'] },
  { id: 'pulses', label: 'Pulses', hs: ['0713.31', '0713.32', '0713.33', '0713.60'], keywords: ['pulses', 'dal', 'lentil', 'chana', 'chickpea', 'toor', 'moong', 'urad', 'rajma', 'kidney bean', 'kabuli', 'masoor'] },
  { id: 'red_chilli', label: 'Red Chilli', hs: ['0904.21', '0904.22'], keywords: ['chilli', 'chili', 'chillies', 'mirch', 'teja', 'byadgi', 'paprika', 'capsicum'] },
  { id: 'spices', label: 'Spices', hs: ['0906', '0907', '0908', '0909', '0910'], keywords: ['spice', 'spices', 'turmeric', 'cumin', 'jeera', 'coriander', 'dhaniya', 'pepper', 'cardamom', 'clove', 'cinnamon', 'fenugreek', 'fennel', 'masala', 'ginger', 'nutmeg'] },
  { id: 'guar_gum', label: 'Guar Gum', hs: ['1302.32', '0713.34'], keywords: ['guar', 'guargum', 'guar gum', 'cluster bean', 'galactomannan', 'guaran'] },
  { id: 'tea_coffee', label: 'Tea & Coffee', hs: ['0901', '0902', '0903'], keywords: ['tea', 'coffee', 'assam', 'darjeeling', 'arabica', 'robusta', 'instant coffee', 'green tea', 'black tea', 'chai'] },
  { id: 'marbles', label: 'Marbles & Stone', hs: ['2515', '6802'], keywords: ['marble', 'marbles', 'granite', 'stone', 'slab', 'tile', 'onyx', 'quartz', 'travertine'] },
  { id: 'insulated_wires', label: 'Insulated Wires & Cables', hs: ['8544'], keywords: ['wire', 'wires', 'cable', 'cables', 'insulated', 'conductor', 'copper wire', 'house wire', 'power cable'] },
  { id: 'nuts_bolts', label: 'Nuts, Bolts & Fasteners', hs: ['7318', '7317'], keywords: ['nut', 'nuts', 'bolt', 'bolts', 'fastener', 'fasteners', 'screw', 'screws', 'washer', 'rivet', 'anchor', 'threaded'] },
  { id: 'barriers', label: 'Barriers (safety / road barriers — clarify with exporter)', hs: [], keywords: ['barrier', 'barriers', 'crash barrier', 'road barrier', 'safety barrier', 'jersey barrier', 'traffic barrier', 'w-beam', 'guardrail'] },
  { id: 'towels_bedsheets', label: 'Towels & Bedsheets (home textiles)', hs: ['6302'], keywords: ['towel', 'towels', 'bedsheet', 'bedsheets', 'bed sheet', 'linen', 'bedding', 'home textile', 'terry', 'duvet', 'pillow cover', 'bath mat'] },
  { id: 'tshirts_carpets', label: 'T-shirts & Carpets', hs: ['6109', '5701', '5702', '5703'], keywords: ['t-shirt', 'tshirt', 't shirts', 'tee', 'carpet', 'carpets', 'rug', 'rugs', 'mat', 'tufted', 'handknotted', 'dhurrie', 'knitwear', 'apparel'] },
];

export const INDUSTRY_BY_ID = Object.fromEntries(INDUSTRIES.map((i) => [i.id, i]));

/** Target regions with their countries (English names + common variants). */
export const REGIONS = {
  usa: {
    label: 'USA',
    countries: [
      'united states', 'usa', 'u.s.', 'u.s.a.', 'america', 'united states of america',
      'new york', 'los angeles', 'chicago', 'houston', 'phoenix', 'philadelphia', 'san antonio', 'san diego', 'dallas', 'san jose',
      'austin', 'jacksonville', 'fort worth', 'columbus', 'charlotte', 'indianapolis', 'seattle', 'denver', 'washington dc',
      'boston', 'atlanta', 'miami', 'detroit', 'minneapolis', 'tampa', 'orlando', 'las vegas', 'portland', 'sacramento',
      'st louis', 'pittsburgh', 'cincinnati', 'kansas city', 'new jersey', 'california', 'texas', 'florida', 'illinois', 'georgia',
    ],
  },
  uk: {
    label: 'UK',
    countries: [
      'united kingdom', 'uk', 'u.k.', 'england', 'scotland', 'wales', 'northern ireland', 'great britain', 'britain',
      'london', 'manchester', 'birmingham', 'leeds', 'glasgow', 'liverpool', 'bristol', 'edinburgh', 'sheffield',
      'nottingham', 'leicester', 'coventry', 'belfast', 'cardiff', 'southampton', 'newcastle', 'brighton', 'reading',
    ],
  },
  europe: {
    label: 'Europe',
    countries: [
      'germany', 'deutschland', 'berlin', 'munich', 'münchen', 'hamburg', 'frankfurt', 'cologne', 'stuttgart', 'düsseldorf', 'dusseldorf',
      'france', 'paris', 'lyon', 'marseille', 'toulouse', 'lille', 'bordeaux', 'netherlands', 'holland', 'belgium', 'spain', 'españa', 'portugal', 'italy', 'italia',
      'poland', 'sweden', 'norway', 'denmark', 'finland', 'ireland', 'austria', 'switzerland', 'swiss', 'czech republic', 'czechia',
      'slovakia', 'slovenia', 'hungary', 'romania', 'bulgaria', 'greece', 'croatia', 'serbia', 'lithuania', 'latvia', 'estonia',
      'luxembourg', 'malta', 'cyprus', 'iceland',
      'amsterdam', 'rotterdam', 'utrecht', 'eindhoven', 'brussels', 'antwerp', 'ghent', 'zurich', 'zürich', 'geneva', 'basel',
      'madrid', 'barcelona', 'valencia', 'seville', 'lisbon', 'porto', 'rome', 'milan', 'milano', 'naples', 'turin', 'florence', 'venice',
      'stockholm', 'gothenburg', 'malmo', 'oslo', 'bergen', 'copenhagen', 'aarhus', 'helsinki', 'espoo', 'tampere',
      'warsaw', 'krakow', 'gdansk', 'poznan', 'prague', 'brno', 'bratislava', 'budapest', 'bucharest', 'cluj', 'sofia', 'plovdiv',
      'athens', 'thessaloniki', 'zagreb', 'belgrade', 'ljubljana', 'vilnius', 'riga', 'tallinn', 'dublin', 'cork', 'vienna', 'wien',
      'reykjavik', 'valletta', 'nicosia', 'luxembourg city',
    ],
  },
  uae: { label: 'UAE', countries: ['united arab emirates', 'uae', 'u.a.e.', 'dubai', 'abu dhabi', 'sharjah', 'ajman', 'ras al khaimah', 'fujairah', 'umm al quwain'] },
  middle_east: {
    label: 'Middle East',
    countries: [
      'saudi arabia', 'ksa', 'riyadh', 'jeddah', 'dammam', 'qatar', 'doha', 'kuwait', 'bahrain', 'oman', 'muscat', 'jordan',
      'amman', 'lebanon', 'beirut', 'iraq', 'baghdad', 'erbil', 'yemen', 'syria', 'israel', 'tel aviv', 'palestine',
    ],
  },
  africa: {
    label: 'Africa',
    countries: [
      'nigeria', 'lagos', 'abuja', 'kenya', 'nairobi', 'mombasa', 'south africa', 'johannesburg', 'cape town', 'durban',
      'egypt', 'cairo', 'alexandria', 'ghana', 'accra', 'tanzania', 'dar es salaam', 'ethiopia', 'addis ababa', 'uganda',
      'kampala', 'morocco', 'casablanca', 'algeria', 'tunisia', 'senegal', 'dakar', 'ivory coast', 'cote d\'ivoire', 'abidjan',
      'cameroon', 'douala', 'zambia', 'lusaka', 'zimbabwe', 'harare', 'mozambique', 'maputo', 'angola', 'luanda', 'libya',
      'sudan', 'khartoum', 'rwanda', 'kigali', 'botswana', 'namibia', 'windhoek', 'mauritius', 'madagascar', 'benin', 'togo',
    ],
  },
  asia: {
    label: 'Asia & Oceania (ex-India)',
    countries: [
      'singapore', 'malaysia', 'kuala lumpur', 'penang', 'indonesia', 'jakarta', 'surabaya', 'thailand', 'bangkok',
      'vietnam', 'viet nam', 'ho chi minh', 'hanoi', 'philippines', 'manila', 'china', 'shanghai', 'shenzhen', 'guangzhou',
      'hong kong', 'japan', 'tokyo', 'osaka', 'south korea', 'korea', 'seoul', 'taiwan', 'taipei', 'bangladesh', 'dhaka',
      'chittagong', 'sri lanka', 'colombo', 'nepal', 'kathmandu', 'pakistan', 'karachi', 'lahore', 'myanmar', 'yangon',
      'cambodia', 'phnom penh', 'australia', 'sydney', 'melbourne', 'new zealand', 'auckland', 'maldives', 'male',
      'brunei', 'laos', 'mongolia', 'fiji', 'papua new guinea',
    ],
  },
};

export const REGION_BY_ID = REGIONS;

/** Flattened country → region map for fast lookups. */
export const COUNTRY_TO_REGION = (() => {
  const map = new Map();
  for (const [regionId, region] of Object.entries(REGIONS)) {
    for (const c of region.countries) map.set(c, regionId);
  }
  return map;
})();

/** Target decision-maker roles (titles that count as a buying contact). */
export const TARGET_ROLES = [
  { id: 'procurement_manager', label: 'Procurement Manager', patterns: [/procurement\s*(manager|head|director|lead|officer|executive|specialist)/i, /purchase\s*manager/i] },
  { id: 'import_manager', label: 'Import Manager', patterns: [/import\s*(manager|head|director|lead|officer|executive|controller|coordinator)/i, /imports?\s*(manager|head)/i] },
  { id: 'head_of_sourcing', label: 'Head of Sourcing', patterns: [/head\s*(of|,)?\s*sourcing/i, /sourcing\s*(head|director|manager|lead|vice president|vp)/i, /strategic\s*sourcing/i] },
  { id: 'category_buyer', label: 'Category Buyer', patterns: [/category\s*(buyer|manager|head|lead|director)/i, /buying\s*(manager|head|director|lead)/i, /^buyer$/i, /\bbuyer\b/i] },
  { id: 'owner_director', label: 'Owner / Director', patterns: [/\b(owner|proprietor|proprietress|founder|co-founder|managing director|director|ceo|chief executive|president|partner|principal|chairman|md)\b/i] },
  { id: 'supply_chain', label: 'Supply Chain / Operations', patterns: [/supply\s*chain/i, /operations?\s*(manager|director|head)/i, /logistics\s*(manager|head|director)/i, /sourcing/i] },
];

/** Titles that describe an intermediary, not a buyer (excluded by the user). */
export const EXCLUDED_ROLES = /(\bbroker\b|\bagent\b|commission\s*agent|indenting\s*agent|middleman|trading\s*agent|sourcing\s*agent|representative\s*agent|freight\s*forwarder|customs\s*broker)/i;

/** Company-name words that signal an intermediary rather than an importer. */
export const EXCLUDED_COMPANY = /(\bbrokers?\b|\bagency\b|\bindenting\b|commission\s*agent|freight\s*forward|logistics\s*llc|shipping\s*line)/i;

/** Organisation types the user wants (mapped from names/text). */
export const ORG_TYPES = [
  { id: 'importer', label: 'Direct importer', patterns: [/import(er|ers|ing|s)?\b/i, /trading\s*(co|company|house|llc|ltd|inc)/i] },
  { id: 'wholesaler', label: 'Wholesale distributor', patterns: [/wholesal(e|er|ers|ing)/i, /distribut(or|ors|ion)/i, /cash\s*&?\s*carry/i, /bulk\s*suppl/i] },
  { id: 'retail_chain', label: 'Retail chain', patterns: [/retail(er|ers|chain|group)?/i, /supermarket/i, /hypermarket/i, /grocery\s*chain/i, /department\s*store/i, /mart\b/i] },
  { id: 'oem', label: 'OEM / manufacturer', patterns: [/manufactur(er|ers|ing)/i, /\boem\b/i, /factory|mills?\b|industries\b|works\b|processing/i] },
  { id: 'association', label: 'Trade association', patterns: [/association|federation|chamber\s*of\s*commerce|council\b|union\b|guild|society|institute\b|exporters?\s*(association|forum)/i] },
  { id: 'food_service', label: 'Food service / HoReCa', patterns: [/food\s*service/i, /catering/i, /restaurant\s*(group|chain)/i, /hotel\s*(group|chain)/i, /horeca/i] },
];

/** Industry benchmarks used for the KPI panel (sourced from common B2B outbound practice). */
export const KPI_BENCHMARKS = {
  target_leads_per_month: 500,
  source:
    'Targets set by the workspace owner (500 qualified leads/month, ≥1 FCL / > ₹1 Cr monthly purchase intent). ' +
    'Industry reference points for cold B2B outreach in food/commodity trade: 15–25% email open floor is considered weak, ' +
    '65–75% completion of the 3-channel sequence is healthy, 2–5% reply rate and 1–2% meeting/quote rate are typical for cold lists ' +
    'when the list is gated for a contact channel and a buying role. Treat the numbers as floors to beat, not guarantees.',
  kpis: [
    { id: 'leads_sourced', label: 'Leads sourced this month', benchmark: '= 500 target', direction: 'up' },
    { id: 'admission_rate', label: 'Admission rate (contactable + role matched)', benchmark: '≥ 55% of sourced', direction: 'up' },
    { id: 'channel_complete', label: 'Leads with email + phone/WhatsApp', benchmark: '≥ 40%', direction: 'up' },
    { id: 'decision_maker_rate', label: 'Decision-maker (target role) share', benchmark: '≥ 60%', direction: 'up' },
    { id: 'tier_a_rate', label: 'Tier A (score ≥ 75) share', benchmark: '≥ 15%', direction: 'up' },
    { id: 'repeat_buyer_rate', label: 'Repeat buyers identified', benchmark: '≥ 10% of active', direction: 'up' },
    { id: 'contacted_rate', label: 'Leads touched (any channel)', benchmark: '≥ 70%', direction: 'up' },
    { id: 'replied_rate', label: 'Reply rate', benchmark: '2–5%', direction: 'up' },
    { id: 'shortfall_carried', label: 'Shortfall carried into next month', benchmark: '0 (fully covered)', direction: 'down' },
  ],
};

export const CRM_STATUSES = [
  'new', 'qualified', 'contacted', 'replied', 'meeting', 'quoted', 'won', 'lost', 'nurture', 'disqualified',
];

export const OUTREACH_CHANNELS = ['email', 'phone', 'whatsapp', 'linkedin', 'other'];

export function regionForCountry(country) {
  if (!country) return null;
  const key = String(country).trim().toLowerCase();
  if (!key) return null;
  if (COUNTRY_TO_REGION.has(key)) return COUNTRY_TO_REGION.get(key);
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Whole-word fuzzy match only: "Chicago, IL" → chicago, "Greater London" → london,
  // but "India" must NOT match "Indianapolis" and "Cochin" must NOT match "china".
  for (const [name, regionId] of COUNTRY_TO_REGION) {
    if (name.length < 4 && name !== 'uk' && name !== 'uae' && name !== 'usa') continue;
    if (new RegExp(`(^|[^a-z])${esc(name)}([^a-z]|$)`).test(key)) return regionId;
  }
  // Reverse direction: the field itself is a country name embedded in a longer place name
  if (key.length >= 5) {
    for (const [name, regionId] of COUNTRY_TO_REGION) {
      if (name.length < 4) continue;
      if (new RegExp(`(^|[^a-z])${esc(key)}([^a-z]|$)`).test(name)) return regionId;
    }
  }
  return null;
}

/** Find the first country/city name appearing in free text. Returns { country, region } or null. */
export function detectCountry(text) {
  if (!text) return null;
  const low = String(text).toLowerCase();
  let best = null;
  for (const [name, regionId] of COUNTRY_TO_REGION) {
    if (name.length < 4) continue;
    const idx = low.indexOf(name);
    if (idx === -1) continue;
    // Word-boundary sanity check
    const before = low[idx - 1];
    const after = low[idx + name.length];
    if ((before && /[a-z]/.test(before)) || (after && /[a-z]/.test(after))) continue;
    if (!best || idx < best.idx || (idx === best.idx && name.length > best.name.length)) best = { idx, name, region: regionId };
  }
  if (!best) return null;
  return { country: best.name.replace(/\b[a-z]/g, (m) => m.toUpperCase()), region: best.region };
}

export function regionsForText(text) {
  const found = new Set();
  if (!text) return [];
  const low = String(text).toLowerCase();
  for (const [name, regionId] of COUNTRY_TO_REGION) {
    if (name.length < 4) continue;
    if (new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(low)) found.add(regionId);
  }
  return [...found];
}

export function industriesForText(text) {
  const found = new Set();
  if (!text) return [];
  const low = String(text).toLowerCase();
  for (const ind of INDUSTRIES) {
    for (const kw of ind.keywords) {
      if (new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(low)) { found.add(ind.id); break; }
    }
    for (const hs of ind.hs) {
      if (low.includes(hs)) { found.add(ind.id); break; }
    }
  }
  return [...found];
}

export function matchRole(title) {
  if (!title) return null;
  if (EXCLUDED_ROLES.test(title)) return { id: 'excluded', label: 'Intermediary (excluded)', excluded: true };
  // Score each role family by the most specific pattern that matched, so
  // "Import Manager" is an Import Manager and never a generic owner/director hit.
  let best = null;
  for (const role of TARGET_ROLES) {
    for (const p of role.patterns) {
      const m = title.match(p);
      if (!m) continue;
      const specificity = m[0].length;
      if (!best || specificity > best.specificity) best = { id: role.id, label: role.label, excluded: false, specificity };
    }
  }
  return best ? { id: best.id, label: best.label, excluded: false } : null;
}

export function matchOrgType(text) {
  if (!text) return null;
  for (const ot of ORG_TYPES) if (ot.patterns.some((p) => p.test(text))) return ot.id;
  return null;
}

export function isExcludedCompany(name) {
  return name ? EXCLUDED_COMPANY.test(name) : false;
}
