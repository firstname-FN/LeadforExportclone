// Universal JSON extractor.
//
// Handles payloads shaped like Apollo.io, Hunter.io, Snov.io, Lusha, Prospeo,
// Outscraper, Volza, Dollar Business, JSON-LD, __NEXT_DATA__, GraphQL envelopes
// and any other JSON object/array with lead-shaped keys. Field detection is
// schema-driven through key synonyms + token heuristics, so unknown providers
// still map into the same normalized lead shape.

import { LeadBuilder } from './evidence.mjs';
import {
  normalizePhone, normalizeUrl, detectSocial, looksLikePhone,
  extractEmailsFromText, extractPhonesFromText, extractSocialsFromText, sanitizeText,
} from './patterns.mjs';

const ALIASES = {
  name: ['name', 'fullname', 'personname', 'contactname', 'leadname', 'displayname', 'profilename', 'primaryname'],
  first_name: ['firstname', 'first', 'givenname', 'fname', 'firstnamedeprecated'],
  last_name: ['lastname', 'last', 'familyname', 'surname', 'lname'],
  email: ['email', 'emailaddress', 'workemail', 'businessemail', 'primaryemail', 'personalemail', 'contactemail', 'officialemail', 'mail', 'emailid', 'workmail', 'officeemail'],
  phone: ['phone', 'phonenumber', 'mobile', 'mobilephone', 'telephone', 'tel', 'contactnumber', 'cell', 'cellphone', 'whatsapp', 'directdial', 'workphone', 'sanitizedphone', 'primaryphone', 'phonenumbers', 'phone_no', 'mobileno', 'contactphone', 'landline', 'whatsappnumber', 'zz_phone', 'number'],
  title: ['title', 'jobtitle', 'position', 'role', 'headline', 'designation', 'currentrole', 'occupation', 'profession', 'worktitle', 'jobrole', 'currentposition'],
  company: ['company', 'companyname', 'organizationname', 'organization', 'employer', 'currentcompany', 'businessname', 'firm', 'accountname', 'company_title', 'orgname', 'worksfor', 'works_for'],
  company_domain: ['companydomain', 'companydomainname', 'domain', 'companywebsite', 'organizationdomain', 'primarydomain', 'companyurl', 'webdomain', 'rootdomain', 'company_website', 'domainname'],
  website: ['website', 'websiteurl', 'site', 'weburl', 'homepage', 'blogurl', 'personwebsite', 'personalwebsite', 'portfolio', 'siteurl'],
  linkedin: ['linkedin', 'linkedinurl', 'linkedinprofile', 'personlinkedinurl', 'linkedinprofileurl', 'linkedinlink', 'linkedin_url', 'linkedin_handle', 'linkedinhandle'],
  twitter: ['twitter', 'twitterurl', 'twitterhandle', 'xurl', 'xprofile', 'xhandle'],
  facebook: ['facebook', 'facebookurl', 'facebookprofile', 'facebookhandle'],
  instagram: ['instagram', 'instagramurl', 'instagramhandle', 'instagramprofile'],
  github: ['github', 'githuburl', 'githubhandle', 'githubprofile'],
  youtube: ['youtube', 'youtubeurl', 'youtubechannel'],
  tiktok: ['tiktok', 'tiktokurl', 'tiktokhandle'],
  crunchbase: ['crunchbase', 'crunchbaseurl', 'crunchbaseprofile'],
  angellist: ['angellist', 'angellisturl', 'wellfoundurl', 'wellfound'],
  telegram: ['telegram', 'telegramurl', 'telegramhandle'],
  calendly: ['calendly', 'calendlyurl'],
  zoominfo: ['zoominfo', 'zoominfourl'],
  glassdoor: ['glassdoor', 'glassdoorurl'],
  location: ['location', 'locationname', 'address', 'fulladdress', 'rawaddress', 'formattedaddress', 'headline_location', 'presentaddress', 'personaladdress', 'contactaddress', 'companyaddress', 'officeaddress', 'displayaddress', 'geolocation'],
  city: ['city', 'locality', 'town'],
  state: ['state', 'region', 'province', 'statecode', 'administrative_area_level_1'],
  country: ['country', 'countryname', 'countrycode', 'nation'],
  postal_code: ['postalcode', 'zipcode', 'zip', 'pincode', 'postcode'],
  industry: ['industry', 'companyindustry', 'sector', 'vertical', 'primarycategory', 'category', 'categories', 'businesscategory', 'industryname', 'companyindustryname'],
  description: ['description', 'summary', 'about', 'bio', 'companydescription', 'shortdescription', 'seodescription', 'snippet', 'intro', 'overview', 'aboutme', 'profile_summary', 'snippets', 'seodescription'],
  seniority: ['seniority', 'senioritylevel', 'managementlevel', 'level'],
  department: ['department', 'departments', 'function', 'jobfunction', 'job_function', 'team'],
  size: ['employees', 'employeecount', 'companysize', 'numberofemployees', 'staffcount', 'estimatednumemployees', 'size', 'employeesrange', 'headcount', 'teamsize', 'numemployees', 'employeecountrange'],
  revenue: ['revenue', 'annualrevenue', 'estimatedannualrevenue', 'companyrevenue', 'organizationrevenue', 'turnover', 'organizationrevenueprinted', 'revenueprinted', 'annualrevenueprinted'],
  funding: ['funding', 'total_funding', 'total_funding_usd', 'funding_total', 'latest_funding_round', 'latest_funding_type', 'last_funding_round', 'total_funding_amount', 'last_funding_at'],
  founded: ['founded', 'foundedyear', 'foundingdate', 'founding_date', 'founded_at', 'established', 'incorporation_year', 'founding_year'],
  skills: ['skills', 'skill', 'expertise', 'specialties', 'specialty', 'competencies', 'skill_names', 'knowsabout', 'knows_about'],
  technologies: ['technologies', 'techstack', 'technology_names', 'technologies_used', 'tech_stack', 'technology_names_list', 'current_technologies'],
  keywords: ['keywords', 'tags', 'labels', 'topics', 'keyword'],
  experience: ['experience', 'workexperience', 'employmenthistory', 'positions', 'work_history', 'jobs', 'employment', 'employment_history', 'experience_history'],
  education: ['education', 'educations', 'schools', 'alumni', 'alumni_of', 'alumniof', 'education_history', 'studies'],
  socials: ['socials', 'social', 'socialprofiles', 'social_links', 'profiles', 'socialurls', 'links', 'contactdata', 'social_media', 'sameas', 'same_as', 'socialprofilesurls'],
  photo: ['photo', 'photourl', 'avatar', 'image', 'imagelink', 'profilepic', 'picture', 'profilepicture', 'logo', 'logourl', 'thumbnail'],
  rating: ['rating', 'score', 'stars', 'reviewrating', 'ratingvalue'],
  reviews: ['reviews', 'reviews_count', 'userc_ratings_total', 'reviewcount', 'reviewscount'],
  department_company: ['companytype', 'organizationtype', 'businesstype'],
};

const NORMALIZED_ALIASES = new Map();
for (const [field, list] of Object.entries(ALIASES)) {
  for (const alias of list) {
    const norm = alias.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!NORMALIZED_ALIASES.has(norm)) NORMALIZED_ALIASES.set(norm, field);
  }
}

const COMPANY_CONTEXT_KEYS = new Set([
  'organization', 'company', 'account', 'employer', 'companyinfo', 'organizationinfo', 'company_details',
  'organization_details', 'companydata', 'accountinfo', 'business', 'org',
]);

const TRADE_HINTS = [
  'hscode', 'hs_code', 'hsn', 'hsncode', 'hsn_code', 'shipment', 'shipments', 'shipmentdate', 'shipment_date',
  'importer', 'importername', 'importer_name', 'importeraddress', 'importer_address', 'importercountry', 'importer_country',
  'exporter', 'exportername', 'exporter_name', 'exporteraddress', 'exporter_address', 'exportercountry', 'exporter_country',
  'consignee', 'consignee_name', 'consignor', 'consignor_name', 'supplier', 'supplier_name', 'supplier_address',
  'buyer', 'buyer_name', 'port', 'port_of_loading', 'port_of_discharge', 'loading_port', 'discharge_port',
  'origin_country', 'destination_country', 'valueusd', 'value_usd', 'usd_value', 'fobvalue', 'fob_value', 'trade_value',
  'quantity', 'qty', 'netweight', 'net_weight', 'grossweight', 'gross_weight', 'shipper', 'notifyparty',
  'bill_of_lading', 'blnumber', 'bl_number', 'container', 'container_number', 'iec', 'importexport', 'trade_data',
  'product', 'product_description', 'product_desc', 'commodity', 'item_description', 'goods',
];
const TRADE_HINT_SET = new Set(TRADE_HINTS.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, '')));

const PERSON_HINTS = ['email', 'firstname', 'lastname', 'fullname', 'jobtitle', 'title', 'headline', 'linkedin', 'phone', 'designation', 'position'];
const COMPANY_HINTS = ['companyname', 'organizationname', 'domain', 'companydomain', 'industry', 'employees', 'revenue', 'founded', 'website'];

const APOLLO_WRAPPERS = ['people', 'contacts', 'persons', 'persons_data', 'results', 'items', 'data', 'records', 'leads', 'rows', 'list', 'hits', 'entities', 'organizations', 'companies', 'accounts', 'places', 'prospects', 'leads_list'];
const TRADE_WRAPPERS = ['shipments', 'trades', 'trade_data', 'export_data', 'import_data', 'shipment_records', 'bill_of_lading', 'bills_of_lading', 'containers'];

function normKey(key) {
  return String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function tokens(key) {
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const META_NOISE_TOKENS = new Set(['id', 'ids', 'uuid', 'guid', 'status', 'source', 'confidence', 'score', 'verification', 'verified', 'grade', 'tier', 'provider', 'type', 'flag', 'reason', 'note', 'notes']);
const META_NOISE_ENDINGS = /(?:^|_)(?:id|ids|uuid|url_hash|hash)$|(?:Id|ID|Ids|IDs|Uuid|UUID|Status|Source|Score|Confidence|Type|Time|At|Timestamp)$/;
function isMetaNoise(key) {
  const nk = normKey(key);
  if (['id', 'ids', 'uuid', 'status', 'type', 'source', 'confidence', 'score', 'provider', 'timestamp', 'createdat', 'updatedat', 'created_at', 'updated_at', 'requestid', 'request_id', 'apiversion', 'api_version', 'language', 'locale', 'currency', 'code', 'emailstatus', 'verificationstatus', 'dataprovider'].includes(nk)) return true;
  const t = tokens(key);
  if (!t.length) return false;
  if (t.length <= 3 && t.every((x) => META_NOISE_TOKENS.has(x))) return true;
  if (t[t.length - 1] === 'id' || t[t.length - 1] === 'ids' || t[t.length - 1] === 'uuid') return true;
  if (META_NOISE_ENDINGS.test(key)) return true;
  // Provider scoring metadata for contact fields
  const contactWords = ['email', 'phone', 'mobile', 'linkedin', 'contact'];
  const metaWords = ['status', 'source', 'confidence', 'score', 'verification', 'verified', 'grade', 'tier', 'provider', 'type', 'raw'];
  if (t.some((x) => contactWords.includes(x)) && t.some((x) => metaWords.includes(x))) return true;
  return false;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Map a raw key to a canonical field using aliases + token heuristics. */
export function fieldForKey(key) {
  const nk = normKey(key);
  if (NORMALIZED_ALIASES.has(nk)) return NORMALIZED_ALIASES.get(nk);
  const t = tokens(key);
  if (!t.length) return null;
  const joined = t.join('');
  if (NORMALIZED_ALIASES.has(joined)) return NORMALIZED_ALIASES.get(joined);

  const has = (...words) => words.some((w) => t.includes(w));
  const ends = (w) => t[t.length - 1] === w;

  const emailMeta = has('status', 'verified', 'verification', 'score', 'confidence', 'source', 'type', 'sent', 'sentcount');
  if ((has('email') || has('emails') || has('mail')) && !emailMeta && (ends('email') || ends('emails') || ends('mail') || has('address') || has('id'))) return 'email';
  if ((ends('phone') || ends('mobile') || ends('telephone') || ends('cell')) && !has('type', 'source', 'status')) return 'phone';
  if (t.length === 1 && t[0] === 'url') return 'website';
  if (has('linkedin')) return 'linkedin';
  if (has('twitter') || t.join('') === 'xurl' || t.join('') === 'xhandle') return 'twitter';
  if (has('facebook')) return 'facebook';
  if (has('instagram')) return 'instagram';
  if (has('github')) return 'github';
  if (has('youtube')) return 'youtube';
  if (has('tiktok')) return 'tiktok';
  if (has('crunchbase')) return 'crunchbase';
  if (has('angellist') || has('wellfound')) return 'angellist';
  if (has('telegram')) return 'telegram';
  if (has('calendly')) return 'calendly';
  if (has('zoominfo')) return 'zoominfo';
  if (has('glassdoor')) return 'glassdoor';
  if (has('job') && has('title')) return 'title';
  if ((has('job') && has('role')) || (has('position') && !has('count', 'history'))) return 'title';
  if (has('designation') || has('headline') || has('occupation') || has('profession')) return 'title';
  if (has('first') && has('name')) return 'first_name';
  if (has('last') && has('name')) return 'last_name';
  if (has('full') && has('name')) return 'name';
  if (has('person') && has('name')) return 'name';
  if (has('contact') && has('name')) return 'name';
  if (has('company') && (has('name') || has('title'))) return 'company';
  if ((has('organization') || has('organisation')) && has('name')) return 'company';
  if (has('employer') && !has('count')) return 'company';
  if ((has('company') && has('domain')) || (has('company') && has('website')) || (has('organization') && has('domain'))) return 'company_domain';
  if (has('industry') || has('sector') || has('vertical')) return 'industry';
  if (has('employee') || has('headcount') || has('staff')) return 'size';
  if (has('revenue') || has('turnover')) return 'revenue';
  if (has('funding')) return 'funding';
  if (has('founded') || (has('year') && has('establish'))) return 'founded';
  if (has('skill') || has('expertise') || has('specialt')) return 'skills';
  if (has('tech') && has('stack')) return 'technologies';
  if (has('technolog')) return 'technologies';
  if (has('keyword')) return 'keywords';
  if (has('seniority')) return 'seniority';
  if (has('department') || (has('job') && has('function'))) return 'department';
  if (has('address') || has('location')) return 'location';
  if (has('website') || has('homepage') || has('siteurl')) return 'website';
  if (ends('city') || ends('locality')) return 'city';
  if (ends('state') || ends('region') || ends('province')) return 'state';
  if (ends('country')) return 'country';
  if (has('zip') || has('postal')) return 'postal_code';
  if (has('description') || has('summary') || has('about') || has('bio') || has('overview')) return 'description';
  if (has('experience') || has('employment')) return 'experience';
  if (has('education')) return 'education';
  if (has('photo') || has('avatar') || has('imageurl') || has('profilepicture') || has('logo')) return 'photo';
  if (has('rating') || has('stars')) return 'rating';
  if (has('reviews') && has('count')) return 'reviews';
  return null;
}

/** Describe what a record object looks like: person, company, trade, place or unknown. */
export function classifyRecord(obj) {
  if (!isPlainObject(obj)) return 'unknown';
  const keys = Object.keys(obj);
  const normKeys = new Set(keys.map(normKey));
  const type = String(obj['@type'] || obj.type || '').toLowerCase();

  if (type) {
    if (type.includes('person') || type === 'profilepage') return 'person';
    if (type.includes('organization') || type.includes('localbusiness') || type.includes('corporation') || type.includes('store') || type.includes('restaurant')) return 'company';
    if (type.includes('jobposting')) return 'job';
  }
  let tradeHintsFound = 0;
  for (const hint of normKeys) {
    if (TRADE_HINT_SET.has(hint)) tradeHintsFound++;
  }
  if (tradeHintsFound >= 2) return 'trade';
  let personScore = 0;
  let companyScore = 0;
  let tradeScore = 0;
  for (const hint of PERSON_HINTS) if (normKeys.has(hint)) personScore++;
  for (const hint of COMPANY_HINTS) if (normKeys.has(hint)) companyScore++;
  for (const hint of TRADE_HINTS) {
    if (normKeys.has(hint.replace(/[^a-z0-9]/g, ''))) tradeScore++;
  }
  if (tradeScore >= 2) return 'trade';
  if (personScore > 0 && personScore >= companyScore - 1) return 'person';
  if (companyScore > 0) return 'company';
  return 'unknown';
}

/** True when the JSON value carries no extractable lead information. */
function isPrimitiveEnvelope(v) {
  return v === null || typeof v !== 'object';
}

function flattenStringArray(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const item of v) {
    if (typeof item === 'string') out.push(item);
    else if (typeof item === 'number') out.push(String(item));
    else if (isPlainObject(item)) {
      const label = item.name ?? item.title ?? item.value ?? item.label ?? item.skill ?? item.technology ?? item.keyword ?? item.word;
      if (typeof label === 'string') out.push(label);
    }
  }
  return out;
}

function valueToString(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (isPlainObject(v)) {
    return v.name ?? v.value ?? v.number ?? v.sanitized_number ?? v.raw_number ?? v.email ?? v.address ?? v.url ?? v.label ?? v.full_address ?? null;
  }
  return null;
}

/**
 * Extract fields from a single record object into a LeadBuilder.
 * @param {object} obj
 * @param {LeadBuilder} b
 * @param {{locator?:string, sourceUrl?:string, context?: 'person'|'company'|'trade'|'unknown', jsonld?:boolean}} opts
 */
export function extractRecord(obj, b, opts = {}) {
  if (!isPlainObject(obj)) return b;
  const locator = opts.locator || '$';
  const context = opts.context || classifyRecord(obj);
  const isCompanyRecord = context === 'company';
  b.recordKinds.add(context);

  let city = null;
  let state = null;
  let country = null;
  let postal = null;
  let composedName = null;
  let firstName = null;
  let lastName = null;

  const handleValue = (field, value, keyPath, { companyContext = false, confidence = 0.75 } = {}) => {
    if (value === null || value === undefined) return;
    const method = `json:${companyContext ? 'company.' : ''}${field}`;
    const loc = `${locator}.${keyPath}`;
    const snippet = typeof value === 'string' ? value.slice(0, 200) : JSON.stringify(value).slice(0, 200);

    switch (field) {
      case 'email': {
        if (typeof value === 'string') {
          const emails = extractEmailsFromText(value);
          if (emails.length) for (const e of emails) b.offerEmail(e.email, { method: keyPath.endsWith('raw') ? 'json:email_raw' : method, locator: loc, snippet: e.raw, confidence: keyPath.includes('unverified') ? 0.55 : 0.8 });
          else if (value.includes('@')) b.offerEmail(value, { method, locator: loc, snippet, confidence: 0.75 });
        } else if (isPlainObject(value)) {
          const e = value.email ?? value.address ?? value.value;
          if (typeof e === 'string') b.offerEmail(e, { method, locator: loc, snippet: e, confidence: value.status === 'verified' || value.verified ? 0.85 : 0.7 });
        } else if (Array.isArray(value)) {
          for (const item of value) handleValue('email', item, keyPath + '[]', { companyContext, confidence });
        }
        return;
      }
      case 'phone': {
        if (Array.isArray(value)) {
          for (const item of value) handleValue('phone', item, keyPath + '[]', { companyContext, confidence });
          return;
        }
        if (isPlainObject(value)) {
          const num = value.sanitized_number ?? value.sanitizedNumber ?? value.raw_number ?? value.rawNumber ?? value.number ?? value.value ?? value.phone;
          if (num) {
            const conf = value.type === 'mobile' ? 0.8 : confidence;
            b.offerPhone(normalizePhone(num), String(num), { method, locator: loc, snippet: JSON.stringify(value).slice(0, 200), confidence: conf });
          }
          return;
        }
        const s = valueToString(value);
        if (s && looksLikePhone(s)) {
          const phone = normalizePhone(s);
          if (phone) b.offerPhone(phone, s, { method, locator: loc, snippet: s, confidence: companyContext ? 0.6 : 0.75 });
        }
        return;
      }
      case 'name': {
        const s = valueToString(value);
        if (s && s.length <= 160 && !s.includes('@') && !/^https?:/i.test(s)) {
          if (companyContext || isCompanyRecord) {
            // Company context (or a company record): "name" is the company name
            b.offer('company', s, { method, locator: loc, snippet: s, confidence: 0.85 });
          } else {
            b.offer('name', s, { method, locator: loc, snippet: s, confidence: 0.8 });
          }
        }
        return;
      }
      case 'first_name': {
        firstName = valueToString(value);
        return;
      }
      case 'last_name': {
        lastName = valueToString(value);
        return;
      }
      case 'company': {
        const s = valueToString(value);
        if (s) b.offer('company', s, { method, locator: loc, snippet: s, confidence: 0.85 });
        return;
      }
      case 'company_domain': {
        const s = valueToString(value);
        if (s) b.offer('company_domain', s, { method, locator: loc, snippet: s, confidence: 0.8 });
        return;
      }
      case 'linkedin': case 'twitter': case 'facebook': case 'instagram': case 'github': case 'youtube':
      case 'tiktok': case 'crunchbase': case 'angellist': case 'telegram': case 'calendly': case 'zoominfo': case 'glassdoor': {
        if (Array.isArray(value)) {
          for (const item of value) handleValue(field, item, keyPath + '[]', { companyContext, confidence });
          return;
        }
        const s2 = valueToString(value);
        if (!s2) return;
        let u = normalizeUrl(s2);
        if (!u && /^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(s2)) u = normalizeUrl('https://' + s2.replace(/^\/+/, ''));
        if (!u) return;
        const kind = companyContext || isCompanyRecord ? 'company' : 'person';
        b.offerSocial(field, u, kind, { method, locator: loc, snippet: s2.slice(0, 200), confidence: 0.8 });
        return;
      }
      case 'website': {
        const s = valueToString(value);
        if (s && !s.includes('@')) {
          b.offer('website', s, { method, locator: loc, snippet: s, confidence: 0.7 });
          if (isCompanyRecord || companyContext || context === 'trade') b.offer('company_domain', s, { method, locator: loc, snippet: s, confidence: 0.75 });
        }
        return;
      }
      case 'title': {
        const s = valueToString(value);
        if (s && s.length <= 200) b.offer('title', s, { method, locator: loc, snippet: s, confidence: companyContext ? 0.55 : 0.8 });
        return;
      }
      case 'location': {
        if (Array.isArray(value)) {
          for (const item of value) handleValue('location', item, `${keyPath}[]`, { companyContext, confidence });
          return;
        }
        if (isPlainObject(value)) {
          const parts = [value.city, value.state, value.region, value.country, value.country_name, value.postal_code, value.zip, value.address, value.full_address, value.street, value.formatted_address]
            .map((x) => (typeof x === 'string' ? x.trim() : null)).filter(Boolean);
          if (value.city || value.state || value.region || value.country) {
            city = value.city || city;
            state = value.state || value.region || state;
            country = value.country || value.country_name || country;
            postal = value.postal_code || value.zip || postal;
          }
          if (parts.length) b.offer('location', [...new Set(parts)].join(', '), { method, locator: loc, snippet: parts.join(', '), confidence: 0.75 });
        } else {
          const s = valueToString(value);
          if (s && s.length <= 200 && !s.includes('@') && !/^https?:/i.test(s)) b.offer('location', s, { method, locator: loc, snippet: s, confidence: 0.7 });
        }
        return;
      }
      case 'city': { city = valueToString(value) || city; return; }
      case 'state': { state = valueToString(value) || state; return; }
      case 'country': { country = valueToString(value) || country; return; }
      case 'postal_code': { postal = valueToString(value) || postal; return; }
      case 'industry': {
        if (Array.isArray(value)) {
          const vals = flattenStringArray(value);
          if (vals.length) b.offer('industry', vals[0], { method, locator: loc, snippet: vals.join(', '), confidence: 0.75 });
          for (const k of vals) b.addKeyword(k, { method, locator: loc, confidence: 0.5 });
          return;
        }
        const s = valueToString(value);
        if (s) b.offer('industry', s, { method, locator: loc, snippet: s, confidence: 0.8 });
        return;
      }
      case 'description': {
        const s = valueToString(value);
        if (s) b.offer('description', s, { method, locator: loc, snippet: s, confidence: 0.7 });
        return;
      }
      case 'size': {
        const s = valueToString(value);
        if (s) {
          b.addCustom('company_size', s, { method, locator: loc, snippet: s, confidence: 0.7 });
          b.offer('company_size', s, { method, locator: loc, snippet: s, confidence: 0.7 });
        }
        return;
      }
      case 'revenue': {
        const s = valueToString(value);
        if (s) {
          b.addCustom('revenue', s, { method, locator: loc, snippet: s, confidence: 0.7 });
          b.offer('revenue', s, { method, locator: loc, snippet: s, confidence: 0.7 });
        }
        return;
      }
      case 'funding': {
        const s = valueToString(value);
        if (s !== null) b.addCustom('funding', s, { method, locator: loc, snippet: String(s).slice(0, 200), confidence: 0.65 });
        else if (isPlainObject(value)) b.addCustom('funding', value, { method, locator: loc, confidence: 0.65 });
        return;
      }
      case 'founded': {
        const s = valueToString(value);
        if (s) b.addCustom('founded', s, { method, locator: loc, snippet: s, confidence: 0.7 });
        return;
      }
      case 'seniority': {
        const s = valueToString(value);
        if (s) b.offer('seniority', s, { method, locator: loc, snippet: s, confidence: 0.75 });
        return;
      }
      case 'department': {
        if (Array.isArray(value)) {
          const vals = flattenStringArray(value);
          if (vals.length) b.offer('department', vals.join(', '), { method, locator: loc, snippet: vals.join(', '), confidence: 0.7 });
          return;
        }
        const s = valueToString(value);
        if (s) b.offer('department', s, { method, locator: loc, snippet: s, confidence: 0.75 });
        return;
      }
      case 'skills': {
        for (const s of flattenStringArray(Array.isArray(value) ? value : [value])) b.addSkill(s, { method, locator: loc, snippet: s, confidence: 0.7 });
        return;
      }
      case 'technologies': {
        for (const s of flattenStringArray(Array.isArray(value) ? value : [value])) b.addTechnology(s, { method, locator: loc, snippet: s, confidence: 0.7 });
        return;
      }
      case 'keywords': {
        if (Array.isArray(value)) for (const s of flattenStringArray(value)) b.addKeyword(s, { method, locator: loc, snippet: s, confidence: 0.65 });
        else {
          const s = valueToString(value);
          if (s) for (const piece of s.split(/[;,]/)) b.addKeyword(piece.trim(), { method, locator: loc, confidence: 0.6 });
        }
        return;
      }
      case 'experience': {
        const list = Array.isArray(value) ? value : [value];
        for (const item of list) {
          if (!isPlainObject(item)) continue;
          b.addExperience({
            title: valueToString(item.title ?? item.position ?? item.role ?? item.job_title ?? item.designation),
            company: valueToString(item.company ?? item.organization ?? item.company_name ?? item.employer ?? item.organization_name),
            duration: valueToString(item.duration ?? item.period ?? item.dates ?? item.date_range ?? (item.start_date ? `${item.start_date} - ${item.end_date || 'present'}` : null)),
            location: valueToString(item.location ?? item.city),
            description: valueToString(item.description ?? item.summary),
          }, { method, locator: `${loc}[]`, confidence: 0.75 });
        }
        return;
      }
      case 'education': {
        const list = Array.isArray(value) ? value : [value];
        for (const item of list) {
          if (typeof item === 'string') { b.addEducation({ school: item }, { method, locator: `${loc}[]`, confidence: 0.65 }); continue; }
          if (!isPlainObject(item)) continue;
          b.addEducation({
            school: valueToString(item.school ?? item.institution ?? item.name ?? item.school_name ?? item.university),
            degree: valueToString(item.degree ?? item.degree_name ?? item.study_type),
            field: valueToString(item.field ?? item.field_of_study ?? item.major ?? item.subject),
            duration: valueToString(item.duration ?? item.period ?? item.dates ?? (item.start_date ? `${item.start_date} - ${item.end_date || 'present'}` : null)),
          }, { method, locator: `${loc}[]`, confidence: 0.75 });
        }
        return;
      }
      case 'socials': {
        if (isPlainObject(value)) {
          for (const [k, v] of Object.entries(value)) {
            const s = valueToString(v);
            if (!s) continue;
            const url = normalizeUrl(s) || (s.includes('.') ? normalizeUrl('https://' + s) : null);
            if (!url) continue;
            const detected = detectSocial(url);
            const soc = detected || detectByChannelName(k, url);
            if (soc) b.offerSocial(soc.platform, soc.url, soc.kind, { method, locator: `${loc}.${k}`, snippet: String(s).slice(0, 200), confidence: 0.75 });
            else b.addCustom(`social_${normKey(k)}`, s, { method, locator: `${loc}.${k}`, confidence: 0.6 });
          }
        } else if (Array.isArray(value)) {
          for (const item of value) {
            if (typeof item === 'string') {
              const url = normalizeUrl(item);
              const soc = url && detectSocial(url);
              if (soc) b.offerSocial(soc.platform, soc.url, soc.kind, { method, locator: `${loc}[]`, confidence: 0.7 });
            } else if (isPlainObject(item)) {
              const url = normalizeUrl(valueToString(item.url ?? item.link ?? item.href ?? item.profile));
              if (url) {
                const soc = detectSocial(url) || detectByChannelName(String(item.type ?? item.platform ?? item.network ?? item.name ?? ''), url);
                if (soc) b.offerSocial(soc.platform, soc.url, soc.kind, { method, locator: `${loc}[]`, confidence: 0.7 });
              }
            }
          }
        } else {
          const s = valueToString(value);
          if (s) for (const soc of extractSocialsFromText(s)) b.offerSocial(soc.platform, soc.url, soc.kind, { method, locator: loc, snippet: soc.raw, confidence: 0.7 });
        }
        return;
      }
      case 'photo': {
        const s = valueToString(value);
        const url = s && normalizeUrl(s);
        if (url) b.addCustom('photo_url', url, { method, locator: loc, snippet: url, confidence: 0.8 });
        return;
      }
      case 'rating': {
        const s = valueToString(value);
        if (s !== null && /^\d+(\.\d+)?$/.test(s)) b.addCustom('rating', s, { method, locator: loc, snippet: s, confidence: 0.7 });
        return;
      }
      case 'reviews': {
        const s = valueToString(value);
        if (s !== null) b.addCustom('reviews_count', s, { method, locator: loc, snippet: s, confidence: 0.7 });
        return;
      }
      default:
        return;
    }
  };

  if (context === 'trade') b.meta.recordKind = 'trade';

  const walk = (node, keyPath, companyContext) => {
    const entries = Object.entries(node);
    for (const [key, value] of entries) {
      if (['@context', '@id', 'id', 'uuid', 'created_at', 'updated_at', 'createdat', 'updatedat'].includes(normKey(key))) continue;
      const childPath = `${keyPath}.${key}`;
      const nk = normKey(key);

      // Company-context containers recurse first so nested keys (domain,
      // employees, revenue, socials) are attributed to the company.
      const valueIsContainer = isPlainObject(value) || Array.isArray(value);
      const isContainerKey = (COMPANY_CONTEXT_KEYS.has(nk) || nk === 'contactpoint' || nk === 'worksfor' || nk === 'companydetails' || nk === 'organizationinfo' || nk === 'companyinfo') && valueIsContainer;
      const field = isContainerKey || nk === 'contactdata' || nk === 'contactinfo' ? null : fieldForKey(key);

      // Trade-record rows are normalized by normalizeTradeRecord() below
      if (context === 'trade' && TRADE_HINT_SET.has(nk)) continue;

      if (field) {
        handleValue(field, value, `${keyPath}.${key}`, { companyContext });
        continue;
      }

      // Recurse into nested containers
      if (isPlainObject(value)) {
        const inner = classifyRecord(value);
        if (isContainerKey) {
          walk(value, childPath, true);
        } else if (inner === 'person' && !companyContext) {
          // nested person object inside a wrapper: recurse as its own record context
          extractRecord(value, b, { locator: `${locator}.${childPath}`, sourceUrl: opts.sourceUrl, context: 'person' });
        } else if (inner === 'trade') {
          walk(value, childPath, false);
          normalizeTradeRecord(value, b, `${locator}.${childPath}`);
        } else {
          walk(value, childPath, companyContext || inner === 'company');
        }
      } else if (Array.isArray(value)) {
        if (isContainerKey) {
          for (let i = 0; i < value.length; i++) {
            if (isPlainObject(value[i])) walk(value[i], `${childPath}[${i}]`, true);
          }
          continue;
        }
        // Arrays: special-case containers of person records, otherwise flatten scalars
        const objects = value.filter(isPlainObject);
        if (objects.length && (APOLLO_WRAPPERS.includes(nk) || objects.some((o) => classifyRecord(o) === 'person'))) {
          for (let i = 0; i < objects.length; i++) {
            const item = objects[i];
            const innerCtx = classifyRecord(item);
            if (innerCtx === 'person') {
              extractRecord(item, b, { locator: `${locator}.${childPath}[${i}]`, sourceUrl: opts.sourceUrl, context: 'person' });
            } else {
              walk(item, `${childPath}[${i}]`, innerCtx === 'company' || companyContext);
            }
          }
        } else if (objects.length && ['experience', 'workexperience', 'positions', 'employment', 'employmenthistory'].includes(nk)) {
          handleValue('experience', value, childPath, { companyContext });
        } else if (objects.length && ['education', 'educations', 'schools'].includes(nk)) {
          handleValue('education', value, childPath, { companyContext });
        } else if (objects.length && ['skills', 'technologies', 'technologynames', 'keywords', 'tags', 'labels'].includes(nk)) {
          handleValue(nk.includes('technolog') ? 'technologies' : nk.includes('skill') ? 'skills' : 'keywords', value, childPath, { companyContext });
        } else if (objects.length) {
          // Unknown array of objects: peek for nested emails/phones/socials/addresses
          for (let i = 0; i < objects.length; i++) {
            const item = objects[i];
            if (JSON.stringify(item).length > 4000) continue;
            walk(item, `${childPath}[${i}]`, companyContext);
          }
        } else {
          // Array of scalars: interpret according to key
          if (['emails', 'emailaddresses', 'email_list', 'contactemails'].includes(nk)) handleValue('email', value, childPath, { companyContext });
          else if (['phones', 'phonenumbers', 'mobile_numbers', 'contactnumbers'].includes(nk)) handleValue('phone', value, childPath, { companyContext });
          else if (['skills', 'keywords', 'technologies'].includes(nk)) handleValue(nk, value, childPath, { companyContext });
          else if (nk === 'socials' || nk === 'links' || nk === 'profiles') handleValue('socials', value, childPath, { companyContext });
          else if (['categories', 'category', 'industries'].includes(nk)) handleValue('industry', value, childPath, { companyContext });
          else {
            // join short scalar arrays into custom data for completeness
            const strs = flattenStringArray(value).filter((s) => s.length < 120);
            if (strs.length) b.addCustom(normKey(key), strs, { method: `json:${key}`, locator: `${locator}.${childPath}`, confidence: 0.4 });
          }
        }
      } else if (typeof value === 'string') {
        // Unknown string keys that look like a known value type
        if (nk.includes('url') || nk.includes('link') || nk.includes('profile')) {
          const url = normalizeUrl(value) || (/(^|\.)[a-z0-9-]+\.(com|io|co|net|org|ai|app|in)(\/|$)/i.test(value) ? normalizeUrl('https://' + value.replace(/^\/+/, '')) : null);
          if (url) {
            const soc = detectSocial(url);
            if (soc) b.offerSocial(soc.platform, soc.url, soc.kind, { method: `json:${key}`, locator: `${locator}.${childPath}`, snippet: value.slice(0, 200), confidence: 0.65 });
            else if (companyContext) b.addCustom(normKey(key), url, { method: `json:${key}`, locator: `${locator}.${childPath}`, confidence: 0.5 });
            else b.addCustom(normKey(key), url, { method: `json:${key}`, locator: `${locator}.${childPath}`, confidence: 0.45 });
          }
        } else if (value.includes('@') && !value.includes(' ') && value.length < 120) {
          const emails = extractEmailsFromText(value);
          for (const e of emails) b.offerEmail(e.email, { method: `json:${key}`, locator: `${locator}.${childPath}`, snippet: value.slice(0, 200), confidence: 0.6 });
        } else if (looksLikePhone(value) && /^[+\d][\d\s().-]{7,}$/.test(value)) {
          const p = normalizePhone(value);
          if (p && value.replace(/\D/g, '').length >= 8) b.offerPhone(p, value, { method: `json:${key}`, locator: `${locator}.${childPath}`, snippet: value.slice(0, 200), confidence: 0.55 });
        } else if (value.length <= 90 && /^[a-z][a-z0-9 -]{1,40}$/i.test(value)) {
          // keep small scalar metadata as custom, minus obvious noise keys
          if (!isMetaNoise(key)) {
            b.addCustom(normKey(key), sanitizeText(value, 120), { method: `json:${key}`, locator: `${locator}.${childPath}`, confidence: 0.35 });
          }
        }
      } else if (typeof value === 'number') {
        if (['rating', 'score', 'stars'].includes(normKey(key)) && value >= 0 && value <= 5) {
          b.addCustom('rating', String(value), { method: `json:${key}`, locator: `${locator}.${childPath}`, confidence: 0.6 });
        }
      }
    }
  };

  walk(obj, '', isCompanyRecord || opts.context === 'company');


  // Company records: the record's display name is also its company name
  if (isCompanyRecord && b.fields.company && !b.fields.name && opts.context !== 'company') {
    b.offer('name', b.fields.company, { method: 'json:company_name_as_contact', locator, snippet: b.fields.company, confidence: 0.5 });
  }

  // Compose name from parts
  if (firstName || lastName) {
    composedName = [firstName, lastName].filter(Boolean).join(' ').trim();
    if (composedName) b.offer('name', composedName, { method: 'json:name_composed', locator, snippet: composedName, confidence: 0.85 });
  }
  // Compose location from parts
  const locParts = [city, state, country].filter(Boolean);
  if (locParts.length) {
    const composed = [...new Set(locParts)].join(', ');
    b.offer('location', composed, { method: 'json:location_composed', locator, snippet: composed, confidence: 0.7 });
    if (city) b.addCustom('city', city, { method: 'json:city', locator, confidence: 0.75 });
    if (state) b.addCustom('state', state, { method: 'json:state', locator, confidence: 0.75 });
    if (country) b.addCustom('country', country, { method: 'json:country', locator, confidence: 0.75 });
    if (postal) b.addCustom('postal_code', postal, { method: 'json:postal_code', locator, confidence: 0.75 });
  }

  // Trade record normalization: company = importer/exporter/supplier/buyer; description keeps product
  if (context === 'trade') normalizeTradeRecord(obj, b, locator);

  return b;
}

function detectByChannelName(channel, url) {
  const c = String(channel || '').toLowerCase();
  const platformMap = {
    linkedin: 'linkedin', twitter: 'twitter', x: 'twitter', facebook: 'facebook', instagram: 'instagram',
    github: 'github', youtube: 'youtube', tiktok: 'tiktok', crunchbase: 'crunchbase', angel: 'angellist',
    telegram: 'telegram', calendly: 'calendly', zoominfo: 'zoominfo', glassdoor: 'glassdoor',
  };
  for (const [needle, platform] of Object.entries(platformMap)) {
    if (c.includes(needle)) {
      const kind = /\/(company|school|showcase)\//i.test(url) ? 'company' : 'person';
      return { platform, url, kind };
    }
  }
  return null;
}

function normalizeTradeRecord(obj, b, locator) {
  const pick = (...keys) => {
    for (const k of keys) {
      for (const [key, v] of Object.entries(obj)) {
        if (normKey(key) === normKey(k)) {
          const s = valueToString(v);
          if (s) return s;
        }
      }
    }
    return null;
  };
  const company = pick('importer', 'importer_name', 'exporter', 'exporter_name', 'supplier', 'supplier_name', 'buyer', 'buyer_name', 'consignee', 'consignee_name', 'shipper', 'shipper_name', 'company_name', 'company');
  if (company && !b.fields.company) b.offer('company', company, { method: 'json:trade_company', locator, snippet: company, confidence: 0.8 });
  const partner = pick('supplier', 'supplier_name', 'exporter', 'exporter_name', 'buyer', 'buyer_name', 'consignee', 'importer');
  if (partner && partner !== company) b.addCustom('trade_partner', partner, { method: 'json:trade_partner', locator, snippet: partner, confidence: 0.75 });
  const hsCode = pick('hs_code', 'hscode', 'hsn', 'hsn_code', 'hsncode');
  if (hsCode) b.addCustom('hs_code', hsCode, { method: 'json:hs_code', locator, snippet: hsCode, confidence: 0.85 });
  const product = pick('product', 'product_description', 'product_desc', 'goods', 'commodity', 'item_description', 'description', 'product_name');
  if (product) {
    b.addCustom('product', product, { method: 'json:product', locator, snippet: product, confidence: 0.8 });
    if (!b.fields.description) b.offer('description', product, { method: 'json:product_description', locator, snippet: product, confidence: 0.6 });
  }
  const value = pick('value_usd', 'valueusd', 'fob_value', 'fobvalue', 'trade_value', 'value', 'amount', 'usd_value', 'shipment_value');
  if (value) b.addCustom('shipment_value', value, { method: 'json:shipment_value', locator, snippet: value, confidence: 0.8 });
  const qty = pick('quantity', 'qty', 'net_weight', 'netweight', 'gross_weight', 'grossweight', 'weight');
  if (qty) b.addCustom('quantity', qty, { method: 'json:quantity', locator, snippet: qty, confidence: 0.75 });
  const date = pick('date', 'shipment_date', 'shipmentdate', 'arrival_date', 'bill_date', 'bl_date');
  if (date) b.addCustom('shipment_date', date, { method: 'json:shipment_date', locator, snippet: date, confidence: 0.8 });
  const port = pick('port', 'port_of_loading', 'port_of_discharge', 'loading_port', 'discharge_port');
  if (port) b.addCustom('port', port, { method: 'json:port', locator, snippet: port, confidence: 0.8 });
  const country = pick('country', 'origin_country', 'destination_country', 'importer_country', 'exporter_country');
  if (country) {
    b.addCustom('trade_country', country, { method: 'json:trade_country', locator, snippet: country, confidence: 0.75 });
    if (!b.fields.location) b.offer('location', country, { method: 'json:trade_country', locator, snippet: country, confidence: 0.55 });
  }
  const address = pick('address', 'importer_address', 'exporter_address', 'supplier_address');
  if (address) b.offer('location', address, { method: 'json:trade_address', locator, snippet: address, confidence: 0.7 });
}

/**
 * Entry point: find record arrays/objects in a JSON document and extract each
 * record into its own LeadBuilder. Returns an array of builders.
 * @param {any} root parsed JSON
 * @param {{sourceUrl?:string, platform?:string}} meta
 * @returns {{builders: LeadBuilder[], shape: string, recordCount: number}}
 */
export function extractFromJson(root, meta = {}) {
  const builders = [];
  const sourceUrl = meta.sourceUrl || null;
  const platform = meta.platform || 'api';
  let shape = 'object';

  const makeBuilder = () => new LeadBuilder({ sourceUrl, platform });

  // Unwrap common envelopes
  let node = root;
  for (let depth = 0; depth < 4; depth++) {
    if (!isPlainObject(node)) break;
    const keys = Object.keys(node);
    const wrapperKey = keys.find((k) => APOLLO_WRAPPERS.includes(normKey(k)) || TRADE_WRAPPERS.includes(normKey(k)));
    const otherKeys = keys.filter((k) => k !== wrapperKey);
    if (wrapperKey && Array.isArray(node[wrapperKey])) {
      // Only unwrap when the wrapper is the dominant payload or sole key
      if (otherKeys.every((k) => ['status', 'success', 'total', 'count', 'page', 'per_page', 'perpage', 'perpage', 'total_pages', 'message', 'error', 'meta', 'pagination', 'credits', 'credits_used', 'request_id', 'requestid', 'api_version', 'timestamp', 'code', 'id', 'total_entries', 'total_count', 'totalshipments', 'totalshipments', 'total_results', 'totalrecords', 'total_records', 'totalresults', 'results'].includes(normKey(k)))) {
        node = node[wrapperKey];
        depth === 0 && (shape = `envelope.${wrapperKey}`);
        break;
      }
    }
    // GraphQL / Apollo style: data.<entity>
    if (keys.length === 1 && keys[0] === 'data' && isPlainObject(node.data)) { node = node.data; continue; }
    if (keys.length === 1 && isPlainObject(node[keys[0]]) && !Array.isArray(node[keys[0]])) {
      const only = node[keys[0]];
      if (classifyRecord(only) === 'unknown' && Object.values(only).some((v) => Array.isArray(v) || isPlainObject(v))) {
        node = only;
        continue;
      }
    }
    break;
  }

  // JSON-LD @graph
  if (isPlainObject(node) && Array.isArray(node['@graph'])) {
    node = node['@graph'];
  }

  if (Array.isArray(node)) {
    shape = shape.startsWith('envelope') ? shape : 'array';
    // Flatten one level of nested arrays (e.g. Outscraper data: [[{...},{...}]])
    if (node.some((x) => Array.isArray(x)) && node.every((x) => Array.isArray(x) || isPlainObject(x))) {
      node = node.flatMap((x) => (Array.isArray(x) ? x : [x]));
    }
    const records = node.filter((item) => isPlainObject(item) || Array.isArray(item));
    if (!records.length) {
      // Array of scalars: maybe list of emails/phones/urls
      const b = makeBuilder();
      extractScalarList(node, b, '$', meta);
      if (!b.isEmpty()) builders.push(b);
      return { builders, shape: 'array.scalars', recordCount: builders.length };
    }
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      if (Array.isArray(rec)) {
        // Array of arrays: rows of values — attempt to map by sibling headers if present; otherwise join strings
        const b = makeBuilder();
        extractRowArray(rec, b, `$[${i}]`, meta);
        if (!b.isEmpty()) builders.push(b);
        continue;
      }
      const ctx = classifyRecord(rec);
      const b = makeBuilder();
      if (ctx === 'person' || ctx === 'company' || ctx === 'trade' || ctx === 'job') {
        extractRecord(rec, b, { locator: `$[${i}]`, sourceUrl, context: ctx });
      } else {
        // Unknown wrapper (e.g. { person: {...}, company: {...} }): walk it as one
        // record so nested person + company blocks fold into a single lead.
        extractRecord(rec, b, { locator: `$[${i}]`, sourceUrl, context: 'unknown' });
      }
      if (!b.isEmpty()) builders.push(b);
    }
    return { builders, shape, recordCount: builders.length };
  }

  if (isPlainObject(node)) {
    const ctx = classifyRecord(node);
    const wrapperArray = Object.keys(node).find((k) => (APOLLO_WRAPPERS.includes(normKey(k)) || TRADE_WRAPPERS.includes(normKey(k))) && (Array.isArray(node[k]) || isPlainObject(node[k])));
    // A container object whose payload lives under a wrapper key is not itself a record
    if (wrapperArray && (ctx === 'trade' || ctx === 'unknown' || ctx === 'company')) {
      const arrays = findRecordArrays(node);
      if (arrays.length) {
        // Context builder: everything in the container except the record arrays
        const contextBuilder = makeBuilder();
        const containerCopy = structuredClone(node);
        for (const a of arrays) {
          const segs = a.path.split('.');
          let parent = containerCopy;
          for (let s = 0; s < segs.length - 1; s++) {
            const seg = segs[s].replace(/\[\d+\]$/, '');
            parent = parent?.[seg];
          }
          const leaf = segs[segs.length - 1].replace(/\[\d+\]$/, '');
          if (parent && typeof parent === 'object') delete parent[leaf];
        }
        try { extractRecord(containerCopy, contextBuilder, { locator: '$', sourceUrl, context: 'company' }); } catch { /* context is best-effort */ }
        const COMPANY_FIELDS = new Set(['company', 'company_domain', 'website', 'industry', 'description', 'size', 'revenue', 'location']);
        const containerHasCompanyFacts = Object.keys(containerCopy).some((k) => COMPANY_FIELDS.has(fieldForKey(k) || ''))
          || Object.values(containerCopy).some((v) => isPlainObject(v) && classifyRecord(v) === 'company');
        for (const found of arrays) {
          for (let i = 0; i < found.value.length; i++) {
            const item = found.value[i];
            if (!isPlainObject(item)) continue;
            const b = makeBuilder();
            const innerCtx = classifyRecord(item);
            extractRecord(item, b, { locator: `$.${found.path}[${i}]`, sourceUrl, context: innerCtx === 'unknown' ? 'person' : innerCtx });
            if (!b.isEmpty()) {
              if (containerHasCompanyFacts) applyContainerFallback(b, contextBuilder);
              builders.push(b);
            }
          }
        }
        return { builders, shape: `nested-arrays(${arrays.map((a) => a.path).join(',')})`, recordCount: builders.length };
      }
    }
    // A single record?
    if (ctx === 'person' || ctx === 'company' || ctx === 'trade' || ctx === 'job') {
      const b = makeBuilder();
      extractRecord(node, b, { locator: '$', sourceUrl, context: ctx });
      if (!b.isEmpty()) builders.push(b);
      return { builders, shape: `single.${ctx}`, recordCount: builders.length };
    }
    // Unknown object: find arrays of records inside
    const arrays = findRecordArrays(node);
    if (arrays.length) {
      for (const found of arrays) {
        for (let i = 0; i < found.value.length; i++) {
          const item = found.value[i];
          if (!isPlainObject(item)) continue;
          const b = makeBuilder();
          const innerCtx = classifyRecord(item);
          extractRecord(item, b, { locator: `$.${found.path}[${i}]`, sourceUrl, context: innerCtx === 'unknown' ? 'unknown' : innerCtx });
          if (!b.isEmpty()) builders.push(b);
        }
      }
      return { builders, shape: `nested-arrays(${arrays.map((a) => a.path).join(',')})`, recordCount: builders.length };
    }
    // Fallback: single object with loose fields (e.g. Hunter's {data:{email,...}} envelope)
    const b = makeBuilder();
    extractRecord(node, b, { locator: '$', sourceUrl, context: 'unknown' });
    if (!b.isEmpty()) builders.push(b);
    return { builders, shape: `single.${ctx}`, recordCount: builders.length };
  }

  // Primitive root
  if (typeof node === 'string') {
    const b = makeBuilder();
    extractFreeText(node, b, '$');
    if (!b.isEmpty()) builders.push(b);
  }
  return { builders, shape: 'primitive', recordCount: builders.length };
}

/** Find the first nested object classified with the given context. */
function findFirstNested(obj, wanted, depth = 0) {
  if (!isPlainObject(obj) || depth > 3) return null;
  for (const v of Object.values(obj)) {
    if (isPlainObject(v)) {
      if (classifyRecord(v) === wanted) return v;
      const deeper = findFirstNested(v, wanted, depth + 1);
      if (deeper) return deeper;
    }
  }
  return null;
}

/**
 * Merge container-level facts (e.g. Hunter's organization_info, sNov's data.domain)
 * into each lead as low-confidence fallbacks when the lead itself lacks them.
 */
function applyContainerFallback(builder, containerBuilder) {
  const fields = ['company', 'company_domain', 'website', 'industry', 'description', 'location', 'company_size', 'revenue', 'founded'];
  for (const field of fields) {
    if (!builder.fields[field] && containerBuilder.fields[field]) {
      builder.offer(field, containerBuilder.fields[field], { method: 'container:fallback', confidence: 0.5 });
    }
  }
  for (const [k, v] of Object.entries(containerBuilder.custom)) {
    if (builder.custom[k] === undefined) builder.custom[k] = v;
  }
  for (const [plat, soc] of Object.entries(containerBuilder.socials)) {
    if (!builder.socials[plat]) builder.offerSocial(plat, soc.url, soc.kind, { method: 'container:fallback_social', confidence: 0.55 });
  }
  if (!builder.fields.email) {
    for (const e of containerBuilder.emails.values()) builder.offerEmail(e.email, { method: 'container:fallback_email', confidence: Math.min(e.confidence, 0.45) });
  }
  if (!builder.fields.phone) {
    for (const p of containerBuilder.phones.values()) builder.offerPhone(p.phone, p.raw, { method: 'container:fallback_phone', confidence: Math.min(p.confidence, 0.4) });
  }
  for (const t of containerBuilder.lists.technologies.values()) builder.addTechnology(t, { method: 'container:fallback_tech', confidence: 0.5 });
}

function findNestedRecords(obj) {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    if (isPlainObject(v)) {
      const c = classifyRecord(v);
      if (c === 'person' || c === 'company' || c === 'trade') out.push({ path: k, value: v });
      else {
        const deeper = findNestedRecords(v);
        for (const d of deeper) out.push({ path: `${k}.${d.path}`, value: d.value });
      }
    }
  }
  return out;
}

function findRecordArrays(obj) {
  const out = [];
  const visit = (node, prefix, depth) => {
    if (depth > 4 || !isPlainObject(node)) return;
    for (const [k, v] of Object.entries(node)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (Array.isArray(v)) {
        // Flatten one level of nested arrays (e.g. Outscraper data: [[{...},{...}]])
        const flat = v.flatMap((x) => (Array.isArray(x) ? x : [x]));
        const objs = flat.filter(isPlainObject);
        if (objs.length && (APOLLO_WRAPPERS.includes(normKey(k)) || TRADE_WRAPPERS.includes(normKey(k)) || objs.some((o) => classifyRecord(o) !== 'unknown'))) {
          out.push({ path, value: objs });
        } else {
          // Array of wrapper objects that may contain nested record arrays (e.g. extraction[].leads[])
          for (let i = 0; i < flat.length && i < 25; i++) {
            if (isPlainObject(flat[i])) visit(flat[i], `${path}[${i}]`, depth + 1);
          }
        }
      } else if (isPlainObject(v)) {
        visit(v, path, depth + 1);
      }
    }
  };
  visit(obj, '', 0);
  // Prefer the largest record array if several exist
  out.sort((a, b) => b.value.length - a.value.length);
  return out.slice(0, 3);
}

function extractRowArray(row, b, locator, meta) {
  // Arrays of scalars: check if they are emails, phones or URLs
  const strings = row.map((x) => (typeof x === 'string' ? x : isPlainObject(x) ? null : String(x))).filter(Boolean);
  extractScalarList(strings, b, locator, meta);
  for (let i = 0; i < row.length; i++) {
    if (isPlainObject(row[i])) extractRecord(row[i], b, { locator: `${locator}[${i}]`, sourceUrl: meta.sourceUrl });
  }
  // Preserve positional scalar row data for tabular exports
  const nonEmpty = row.filter((x) => x !== null && x !== undefined && x !== '' && typeof x !== 'object');
  if (nonEmpty.length >= 2) {
    b.addCustom('row_values', nonEmpty.map((x) => String(x)), { method: 'json:row_array', locator, confidence: 0.4 });
  }
}

function extractScalarList(list, b, locator, meta) {
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.includes('@') && !trimmed.includes(' ')) {
      for (const e of extractEmailsFromText(trimmed)) b.offerEmail(e.email, { method: 'json:scalar_list_email', locator: `${locator}[${i}]`, snippet: trimmed.slice(0, 200), confidence: 0.65 });
      continue;
    }
    const url = normalizeUrl(trimmed);
    if (url) {
      const soc = detectSocial(url);
      if (soc) { b.offerSocial(soc.platform, soc.url, soc.kind, { method: 'json:scalar_list_social', locator: `${locator}[${i}]`, snippet: url, confidence: 0.7 }); continue; }
      b.offer('website', url, { method: 'json:scalar_list_url', locator: `${locator}[${i}]`, snippet: url, confidence: 0.55 });
      continue;
    }
    if (looksLikePhone(trimmed) && trimmed.replace(/\D/g, '').length >= 8) {
      const p = normalizePhone(trimmed);
      if (p) b.offerPhone(p, trimmed, { method: 'json:scalar_list_phone', locator: `${locator}[${i}]`, snippet: trimmed, confidence: 0.6 });
      continue;
    }
    for (const e of extractEmailsFromText(trimmed)) b.offerEmail(e.email, { method: 'json:scalar_list_text_email', locator: `${locator}[${i}]`, confidence: 0.6 });
    for (const p of extractPhonesFromText(trimmed)) b.offerPhone(p.phone, p.raw, { method: 'json:scalar_list_text_phone', locator: `${locator}[${i}]`, confidence: 0.55 });
    for (const s of extractSocialsFromText(trimmed)) b.offerSocial(s.platform, s.url, s.kind, { method: 'json:scalar_list_text_social', locator: `${locator}[${i}]`, confidence: 0.6 });
  }
  void meta;
}

/** Free-text fallback (e.g. JSON string value containing a bio or vCard). */
export function extractFreeText(text, b, locator = '$text') {
  const s = String(text || '');
  for (const e of extractEmailsFromText(s)) b.offerEmail(e.email, { method: 'text:email', locator, snippet: e.raw, confidence: e.source === 'obfuscated' ? 0.6 : 0.7 });
  for (const p of extractPhonesFromText(s)) b.offerPhone(p.phone, p.raw, { method: 'text:phone', locator, snippet: p.raw, confidence: p.labeled ? 0.7 : 0.5 });
  for (const soc of extractSocialsFromText(s)) b.offerSocial(soc.platform, soc.url, soc.kind, { method: 'text:social', locator, snippet: soc.raw, confidence: 0.7 });
  return b;
}
