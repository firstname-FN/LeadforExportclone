// Product-specific trade association & directory catalog for the EXIM
// Buyer Intelligence module.
//
// Pure data + search (no network, no state). Every entry is a public,
// payment-free directory that belongs to a trade body, export council,
// commodity board or chamber, mapped to the exporter's commodity segments.
//
// `access` is honest about what the public site allows:
//   • "public-list"     – the member list is rendered on a public page
//   • "public-table"    – a public table of members (sometimes paginated/JS)
//   • "public-search"   – a public search form (state/product/letter filters)
//   • "public-pdf"      – published PDF lists (e.g. top exporters)
//   • "login-required"  – members-only area; LeadForge never logs in or scrapes it
//
// Links were checked against public sources on ASSOC_VERIFIED; directory
// structure changes over time, so the extractor always re-reads the live page
// and reports what it actually found instead of trusting this note.

import { INDUSTRIES, INDUSTRY_BY_ID } from './taxonomy.mjs';

export const ASSOC_VERIFIED = '2026-12-19';

/**
 * Each entry:
 *   id, name, org, scope ('India' | target-market country/region), url,
 *   access, commodities (industry ids, or ['*'] for cross-commodity),
 *   kind ('buyer-directory' | 'exporter-directory' | 'chamber-directory' | 'supplier-directory'),
 *   gives (what the list contains), note (caveats / access truth).
 */
export const ASSOCIATIONS = [
  // ----------------------------- Cross-commodity -----------------------------
  {
    id: 'apeda-exporter-directory', name: 'APEDA Exporter Directory', org: 'APEDA, Ministry of Commerce, India',
    scope: 'India', url: 'https://apeda.gov.in/exporter-directory', access: 'public-search',
    kind: 'exporter-directory', commodities: ['*'],
    gives: 'Registered Indian exporters of rice, pulses, guar gum, processed foods and other scheduled agro products, filterable by state, exporter type and product.',
    note: 'Every query needs a state; results return email + mobile (no website column). Enrichment can read the company site when a domain is known.',
  },
  {
    id: 'fieo-members', name: 'FIEO member exporters', org: 'Federation of Indian Export Organisations',
    scope: 'India', url: 'https://www.fieo.org/', access: 'public-search',
    kind: 'exporter-directory', commodities: ['*'],
    gives: 'Apex body of export promotion councils; member-exporter directory and council links across all product lines.',
    note: 'Directory is reached from the members menu; council sub-sites (below) carry the product-specific lists.',
  },
  {
    id: 'dubai-chamber-directory', name: 'Dubai Chamber Commercial Directory', org: 'Dubai Chambers, UAE',
    scope: 'UAE', url: 'https://www.dubaichamber.com/en/resources/commercial-directory', access: 'public-search',
    kind: 'chamber-directory', commodities: ['*'],
    gives: 'Chamber-affiliated Dubai companies searchable by company name and licensed business activity (e.g. "General Trading", "Foodstuff Trading"), with phone and P.O. Box.',
    note: 'Public open-data directory; search by licence activity to find importers/wholesalers for a commodity.',
  },

  // ---------------------------------- Rice -----------------------------------
  {
    id: 'usa-rice-supplier-directory', name: 'USA Rice Supplier Directory', org: 'USA Rice Federation',
    scope: 'USA', url: 'https://my.usarice.com/Rice-Supplier-Directory', access: 'public-table',
    kind: 'supplier-directory', commodities: ['rice'],
    gives: 'U.S. rice millers and suppliers with phone, address and website, filterable by location and rice type (Basmati, Jasmine, parboiled, organic…).',
    note: 'Public tables with phone + website per member; no email column, so admitted rows carry the phone channel.',
  },
  {
    id: 'uk-rice-association', name: 'UK Rice Association & European Rice Millers members', org: 'Love Rice (UK Rice Association / Federation of European Rice Millers)',
    scope: 'UK / Europe', url: 'https://www.loverice.org/contact/', access: 'public-list',
    kind: 'buyer-directory', commodities: ['rice'],
    gives: 'Named member companies of the UK Rice Association (Tilda, Veetee, Westmill, Surya, East End…) and European millers by country.',
    note: 'Names only — extracted as seeds; enrichment reads each company website for email/phone.',
  },

  // --------------------------------- Pulses ----------------------------------
  {
    id: 'pulses-uk-members', name: 'Pulses UK / PGRO member directory', org: 'Pulses UK (now part of AIC) / PGRO',
    scope: 'UK', url: 'https://www.pulsesuk.co.uk/members/azpage/stu/', access: 'public-list',
    kind: 'buyer-directory', commodities: ['pulses'],
    gives: 'UK processors and users of pulse crops with contact name, telephone, mobile, email and website, browsable by letter and sector (incl. import trade).',
    note: 'Pulses UK merged into AIC; the legacy member pages remain public while the PGRO Industry Directory replaces them.',
  },

  // ---------------------------- Spices & red chilli --------------------------
  {
    id: 'spices-board-trader-directory', name: 'Spices Board Trader Directory', org: 'Spices Board India',
    scope: 'India', url: 'http://www.spicesboard.in/directory/tis/TraderSearch.php', access: 'public-search',
    kind: 'exporter-directory', commodities: ['spices', 'red_chilli'],
    gives: 'Registered spice exporters/dealers searchable by IEC code, trader name, state, commodity, spice and certifications (Spice House, HACCP, organic).',
    note: 'Public search form; commodity and spice are required filters. Results are rendered by the board portal.',
  },
  {
    id: 'asta-directory', name: 'American Spice Trade Association member directory', org: 'ASTA',
    scope: 'USA', url: 'https://astaspice.org/membership/directory', access: 'login-required',
    kind: 'buyer-directory', commodities: ['spices', 'red_chilli'],
    gives: 'US spice and seasoning importers, traders and packers (≈100 member companies).',
    note: 'Members-only directory behind a login — LeadForge will not sign in or scrape it. Use the association as a lead (public contact page) instead.',
  },
  {
    id: 'esa-spices', name: 'European Spice Association members', org: 'ESA',
    scope: 'Europe', url: 'https://www.esa-spices.org/', access: 'public-list',
    kind: 'buyer-directory', commodities: ['spices', 'red_chilli'],
    gives: 'European spice and seasoning trade members (importers, processors, traders).',
    note: 'Member list is linked from the association site; verify the current members page before extracting.',
  },

  // ------------------------------- Tea & coffee ------------------------------
  {
    id: 'teaboard-top-exporters', name: 'Tea Board top exporters', org: 'Tea Board India',
    scope: 'India', url: 'https://www.teaboard.gov.in/TEABOARDPAGE/NTg=', access: 'public-pdf',
    kind: 'exporter-directory', commodities: ['tea_coffee'],
    gives: 'Official list of top Indian tea exporters with address, state, contact number and email (published as a PDF from export returns).',
    note: 'Published PDF lists; open a list and paste its text into the Obfuscated/plain email extractor, or import a CSV once converted.',
  },
  {
    id: 'nca-business-directory', name: 'National Coffee Association Business Directory', org: 'NCA, USA',
    scope: 'USA', url: 'https://www.ncausa.org/Industry-Resources/Business-Directory', access: 'public-table',
    kind: 'buyer-directory', commodities: ['tea_coffee'],
    gives: 'NCA member companies with city, state, country and business type (roaster, distributor, importer, green coffee exporter…).',
    note: 'Public table; no email column — rows become seeds for website enrichment.',
  },
  {
    id: 'tea-assoc-usa', name: 'Tea Association of the USA', org: 'Tea Association of the U.S.A.',
    scope: 'USA', url: 'https://www.teausa.org/', access: 'public-search',
    kind: 'buyer-directory', commodities: ['tea_coffee'],
    gives: 'US tea importers, packers and traders (≈100 member companies, most of US tea imports).',
    note: 'Member directory may require a member login; only extract pages that load publicly.',
  },
  {
    id: 'coffee-board-india', name: 'Coffee Board registered exporters', org: 'Coffee Board of India',
    scope: 'India', url: 'https://www.indiacoffee.org/', access: 'public-search',
    kind: 'exporter-directory', commodities: ['tea_coffee'],
    gives: 'Registered Indian coffee exporters, exporter directory and export statistics.',
    note: 'Directory link is inside the exporters section of the board site.',
  },

  // --------------------------------- Marbles ---------------------------------
  {
    id: 'natural-stone-institute-directory', name: 'Natural Stone Institute public member directory', org: 'NSI (successor to Marble Institute of America)',
    scope: 'USA / global', url: 'https://associationdatabase.com/aws/nsi/pt/sp/public_members_directory', access: 'public-search',
    kind: 'buyer-directory', commodities: ['marbles'],
    gives: 'Natural stone importers, distributors, fabricators and quarriers in 55 countries, searchable by primary business and location.',
    note: 'Public directory (accredited-company lists are separate searches on the same site).',
  },

  // --------------------------- Insulated wires & cables ----------------------
  {
    id: 'naed-member-directory', name: 'NAED Member Directory', org: 'National Association of Electrical Distributors, USA',
    scope: 'USA', url: 'https://members.naed.org/memberdirectory', access: 'public-table',
    kind: 'buyer-directory', commodities: ['insulated_wires'],
    gives: 'US electrical distributors (account name, branch, city, state, member type) including wire and cable distributors.',
    note: 'Public search shows account rows; the full export behind "Log In" is members-only and is not accessed.',
  },

  // --------------------------- Nuts, bolts & fasteners -----------------------
  {
    id: 'nfda-member-list', name: 'NFDA Member List', org: 'National Fastener Distributors Association, USA',
    scope: 'USA / North America', url: 'https://www.nfda-fastener.org/member-list1', access: 'public-list',
    kind: 'buyer-directory', commodities: ['nuts_bolts'],
    gives: 'Fastener distributor members (Accu, Bossard America, Bufab USA, Copper State Bolt & Nut, Endries…), printed as a public list.',
    note: 'Names only on the public page — rows become seeds; enrichment looks up each distributor website.',
  },
  {
    id: 'pac-west-fastener', name: 'Pacific-West Fastener Association', org: 'Pac-West, USA',
    scope: 'USA (West)', url: 'https://www.pac-west.org/', access: 'public-search',
    kind: 'buyer-directory', commodities: ['nuts_bolts'],
    gives: '≈150 fastener distributor, manufacturer-representative and supplier members in the western US.',
    note: 'Member list page is public; the searchable member database is members-only and is not accessed.',
  },

  // ------------------------------ Towels & bedsheets -------------------------
  {
    id: 'texprocil-directory', name: 'TEXPROCIL member directory', org: 'The Cotton Textiles Export Promotion Council, India',
    scope: 'India', url: 'https://www.texprocil.org/', access: 'public-search',
    kind: 'exporter-directory', commodities: ['towels_bedsheets', 'tshirts_carpets'],
    gives: 'Indian cotton textile and home-textile exporters — towels, bedsheets, made-ups and fabrics.',
    note: 'Member exporter search on the council site.',
  },
  {
    id: 'usaita-members', name: 'USA-ITA members', org: 'United States Association of Importers of Textiles and Apparel',
    scope: 'USA', url: 'https://www.usaita.com/', access: 'public-list',
    kind: 'buyer-directory', commodities: ['towels_bedsheets', 'tshirts_carpets'],
    gives: 'US importers of textiles, apparel and home textiles; company directory of members.',
    note: 'Public member directory; names and websites lead to seeds/enrichment.',
  },

  // ----------------------------- Carpets & T-shirts --------------------------
  {
    id: 'oria-members', name: 'Oriental Rug Importers Association members', org: 'ORIA, USA',
    scope: 'USA', url: 'https://www.oria.org/', access: 'public-list',
    kind: 'buyer-directory', commodities: ['tshirts_carpets'],
    gives: '≈70 US area-rug and oriental carpet importers, wholesalers and manufacturers.',
    note: 'Member company list is public; names lead to seeds/enrichment.',
  },
  {
    id: 'cepc-directory', name: 'CEPC — Carpet Export Promotion Council', org: 'CEPC, India',
    scope: 'India', url: 'https://www.cepc.co.in/', access: 'public-search',
    kind: 'exporter-directory', commodities: ['tshirts_carpets'],
    gives: '≈2,500 Indian handmade carpet, rug and floor-covering exporter members.',
    note: 'Member exporter directory on the council site.',
  },
  {
    id: 'aafa-members', name: 'AAFA member directory', org: 'American Apparel & Footwear Association',
    scope: 'USA', url: 'https://www.apparelandfootwear.org/', access: 'public-search',
    kind: 'buyer-directory', commodities: ['tshirts_carpets'],
    gives: 'US apparel and footwear brands, importers, retailers and suppliers.',
    note: 'Directory is reached from the membership section; only extract public pages.',
  },

  // ---------------------------- Engineering / guar ---------------------------
  {
    id: 'eepc-members', name: 'EEPC India member exporters', org: 'EEPC India (Engineering Export Promotion Council)',
    scope: 'India', url: 'https://www.eepcindia.org/', access: 'public-search',
    kind: 'exporter-directory', commodities: ['nuts_bolts', 'insulated_wires', 'barriers'],
    gives: 'Indian engineering exporters by product panel — fasteners, wires and cables, metal products and road-safety barriers.',
    note: 'Public exporter search; panel codes map to product families.',
  },
];

export const ASSOCIATION_BY_ID = Object.fromEntries(ASSOCIATIONS.map((a) => [a.id, a]));

const ACCESS_LABELS = {
  'public-list': 'Public member list',
  'public-table': 'Public directory table',
  'public-search': 'Public search form',
  'public-pdf': 'Published PDF list',
  'login-required': 'Members-only (not extracted)',
};

export function accessLabel(access) {
  return ACCESS_LABELS[access] || access;
}

/** Human label for an association's commodity mapping. */
export function commoditiesLabel(entry) {
  const list = entry.commodities || [];
  if (list.includes('*')) return 'All commodities';
  return list.map((id) => INDUSTRY_BY_ID[id]?.label?.replace(/\s*\(.*\)$/, '') || id).join(', ');
}

/**
 * Associations for a commodity id (or all). Cross-commodity entries (`*`) are
 * always included, flagged so the UI can separate them.
 */
export function associationsForCommodity(commodityId) {
  const all = ASSOCIATIONS.map((a) => ({ ...a, crossCommodity: (a.commodities || []).includes('*') }));
  if (!commodityId || !INDUSTRY_BY_ID[commodityId]) return all;
  return all.filter((a) => a.crossCommodity || (a.commodities || []).includes(commodityId));
}

/** Filter by commodity, region text, free-text query and access type. */
export function searchAssociations({ commodity = '', scope = '', q = '', access = '' } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  const scopeNeedle = String(scope || '').trim().toLowerCase();
  return associationsForCommodity(commodity).filter((a) => {
    if (access && a.access !== access) return false;
    if (scopeNeedle && !String(a.scope || '').toLowerCase().includes(scopeNeedle)) return false;
    if (!needle) return true;
    const blob = `${a.name} ${a.org} ${a.scope} ${a.gives} ${a.note} ${commoditiesLabel(a)} ${a.kind}`.toLowerCase();
    return needle.split(/\s+/).every((w) => blob.includes(w));
  });
}

export function associationStats() {
  const byCommodity = {};
  for (const i of INDUSTRIES) byCommodity[i.id] = associationsForCommodity(i.id).length;
  const byAccess = {};
  for (const a of ASSOCIATIONS) byAccess[a.access] = (byAccess[a.access] || 0) + 1;
  const loginOnly = ASSOCIATIONS.filter((a) => a.access === 'login-required').length;
  return {
    total: ASSOCIATIONS.length,
    extractable: ASSOCIATIONS.length - loginOnly,
    loginOnly,
    commodities: INDUSTRIES.length,
    byCommodity,
    byAccess,
  };
}
