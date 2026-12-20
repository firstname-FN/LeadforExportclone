// EXIM lead scoring: a transparent, deterministic 0–100 ICP score.
// Every point is attributable to an evidence-backed rule so the user can see
// why a buyer ranks where they do (no black-box model, no paid enrichment).

import {
  INDUSTRIES, REGIONS, regionForCountry, industriesForText, matchRole, matchOrgType, isExcludedCompany,
} from './taxonomy.mjs';

/** Parse "US$ 48,600" / "$1.2m" / "₹1.5 Cr" style trade values to a rough USD number. */
export function parseTradeValue(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw).trim();
  if (!s) return null;
  const m = s.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(lakh|crore|cr|k|m|mn|million|billion|bn)?/i);
  if (!m) return null;
  let n = Number.parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] || '').toLowerCase();
  if (unit === 'k') n *= 1e3;
  else if (unit === 'lakh') n *= 1e5;
  else if (unit === 'crore' || unit === 'cr') n *= 1e7;
  else if (unit === 'm' || unit === 'mn' || unit === 'million') n *= 1e6;
  else if (unit === 'billion' || unit === 'bn') n *= 1e9;
  // Rough currency normalisation (₹ → USD ~ 1/83, € → 1.08, £ → 1.27)
  if (/₹|\brs\.?\b|\binr\b/i.test(s)) n /= 83;
  else if (/€|\beur\b/i.test(s)) n *= 1.08;
  else if (/£|\bgbp\b/i.test(s)) n *= 1.27;
  return Math.round(n);
}

/** Count FCL containers mentioned anywhere in a row ("2 x 40HC", "1x20ft", "3 FCL"). */
export function parseContainers(row) {
  const blob = [
    row.container, row.container_type, row.containers, row.quantity, row.qty, row.shipment,
    row['container count'], row['no of containers'], row.fcl,
  ].filter(Boolean).join(' ');
  const m = blob.match(/(\d+(?:\.\d+)?)\s*(?:x\s*|\*)?\s*(20|40|45)\s*(?:'|ft|feet|gp|hc|hq|dc|'?)/i)
    || blob.match(/(\d+)\s*(?:x\s*)?fcl/i)
    || blob.match(/\b([1-9]\d*)\s*(?:containers?|cntr)\b/i);
  if (m) return Math.max(1, Math.round(Number.parseFloat(m[1])));
  if (/\b(fcl|20ft|40ft|20'|40'|40hc|20gp|40hq)\b/i.test(blob)) return 1;
  return null;
}

/**
 * Score a lead. Returns { score, tier, reasons[], flags[], matched: {...} }.
 * `lead` can be the flat EXIM lead shape (name, title, company, email, phone,
 * website, location, country, industry, custom {...}) or an enriched
 * extractor lead (data.custom holds trade fields).
 */
export function scoreLead(lead) {
  const custom = lead.custom || lead.data?.custom || {};
  const reasons = [];
  const flags = [];
  let score = 0;
  const clamp = (pts) => Math.max(0, Math.min(100, pts));

  const blob = [
    lead.company, lead.title, lead.industry, lead.products, lead.location, lead.country,
    custom.product, custom.commodity, custom.hs_code, custom.hs, custom.trade_partner,
    custom.company_type, custom.description, custom.sector,
  ].filter(Boolean).join(' ');

  // --- Contact channel (max 25) -------------------------------------------
  const hasEmail = Boolean(lead.email);
  const hasPhone = Boolean(lead.phone);
  const hasWebsite = Boolean(lead.website || lead.company_domain);
  const socials = lead.socials || {};
  const hasSocial = Boolean(lead.linkedin || Object.values(socials).some(Boolean));
  let channelPts = 0;
  if (hasEmail) channelPts += 10;
  if (hasPhone) channelPts += 9;
  if (hasWebsite) channelPts += 6;
  else if (hasSocial) channelPts += 3;
  score += channelPts;
  if (channelPts > 0) reasons.push(`contact channels: ${channelPts}/25`);
  if (!hasEmail) flags.push('no_email');
  if (!hasPhone) flags.push('no_phone');
  if (!hasWebsite) flags.push('no_website');

  // --- Role fit (max 25) ---------------------------------------------------
  const role = matchRole(lead.title);
  if (role?.excluded) {
    score -= 25;
    flags.push('excluded_intermediary');
    reasons.push('intermediary/broker title (−25)');
  } else if (role) {
    score += 25;
    reasons.push(`target role: ${role.label} (+25)`);
  } else if (lead.title) {
    score += 8;
    reasons.push('named contact, non-target title (+8)');
  } else {
    flags.push('generic_contact');
    reasons.push('generic mailbox only, no named role (0)');
  }

  // --- Region fit (max 15) -------------------------------------------------
  let regionId = lead.region && REGIONS[lead.region] ? lead.region : null;
  if (!regionId) regionId = regionForCountry(lead.country || lead.location);
  if (!regionId) {
    for (const r of ['usa', 'uk', 'europe', 'uae', 'middle_east', 'africa', 'asia']) {
      if (new RegExp(`\\b${REGIONS[r].label.split(' ')[0]}\\b`, 'i').test(lead.location || '')) { regionId = r; break; }
    }
  }
  if (regionId) {
    score += 15;
    reasons.push(`target region: ${REGIONS[regionId].label} (+15)`);
  } else if (lead.location || lead.country) {
    score += 4;
    reasons.push('location known, outside target regions (+4)');
    flags.push('outside_target_region');
  } else {
    flags.push('no_location');
  }

  // --- Industry / product fit (max 20) ------------------------------------
  let matchedIndustries = Array.isArray(lead.industries) && lead.industries.length
    ? lead.industries.filter((id) => INDUSTRIES.some((i) => i.id === id))
    : [];
  if (!matchedIndustries.length) matchedIndustries = industriesForText(blob);
  // An explicit industry/sector that is clearly not a listed commodity ("Marketing
  // & Advertising", "Logistics") from a non-EXIM import of LeadForge leads is not
  // a product match — even if some unrelated word happens to overlap.
  const industryWords = String(lead.industry || custom.sector || '').trim();
  const industryIsCommodity = matchedIndustries.length > 0;
  const industryLooksLikeCategory = industryWords && /(marketing|advertis|software|logistics|freight|packaging|machinery|automation|financ|insurance|consult|media|design|recruit|real estate|education|healthcare|hotel|restaurant(?! group| chain))/i.test(industryWords);
  if (industryLooksLikeCategory) matchedIndustries = [];
  if (industryIsCommodity && matchedIndustries.length) {
    score += 20;
    reasons.push(`product match: ${matchedIndustries.join(', ')} (+20)`);
  } else if (industryWords && !industryLooksLikeCategory) {
    score += 6;
    reasons.push('industry given, not a listed commodity (+6)');
  } else if (industryWords && industryLooksLikeCategory) {
    reasons.push('industry is outside the EXIM commodity list (0)');
    flags.push('not_exim_commodity');
  } else if (!lead.industry) {
    flags.push('no_product_match');
  }

  // --- Organisation type (max 10) -----------------------------------------
  const orgType = matchOrgType(lead.company_type || custom.company_type || lead.company || blob);
  if (orgType === 'association') {
    score += 8;
    reasons.push('trade association (buyer-discovery source) (+8)');
  } else if (orgType) {
    score += 10;
    reasons.push(`org type: ${orgType} (+10)`);
  }
  if (isExcludedCompany(lead.company)) {
    score -= 20;
    flags.push('excluded_intermediary');
    reasons.push('broker/agent company name (−20)');
  }

  // --- Trade signal: FCL / order value (max 10) ---------------------------
  const containers = parseContainers({ ...custom, ...lead });
  const tradeValue = parseTradeValue(custom.shipment_value || custom.value_usd || custom.value || custom.trade_value || lead.trade_value);
  if (containers && containers >= 1) {
    score += 6;
    reasons.push(`${containers} container(s) evidenced (+6)`);
    if (containers >= 2) {
      score += 4;
      reasons.push('multi-container shipment (+4)');
    }
  } else if (tradeValue && tradeValue >= 10000) {
    score += 6;
    reasons.push(`trade value ~$${Math.round(tradeValue).toLocaleString('en-US')} (+6)`);
  }
  if (lead.repeat_buyer) {
    score += 5;
    reasons.push('repeat buyer (+5)');
  }

  score = clamp(score);
  const tier = score >= 75 ? 'A' : score >= 55 ? 'B' : score >= 35 ? 'C' : 'D';
  return {
    score, tier, reasons, flags,
    matched: {
      role: role && !role.excluded ? role.id : null,
      region: regionId,
      industries: matchedIndustries,
      org_type: orgType,
      containers,
      trade_value_usd: tradeValue,
    },
  };
}
