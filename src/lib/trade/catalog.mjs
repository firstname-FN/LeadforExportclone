// Trade Hub catalog — official, free, public sources of country trade
// information gathered into one place. Pure data + search; no network, no state.
//
// Every link was checked against public sources on the verification date below
// (links, ownership and the kind of data published). Data contents, access
// rules and agreement status change over time — each page says "verify on the
// official portal". Nothing here is login-gated, paid, or scraped.

export const CATALOG_VERIFIED = '2026-12-19';

export const CATALOG_SECTIONS = [
  {
    id: 'stats',
    label: 'Trade statistics & port data',
    blurb: 'Country-specific import/export statistics: who trades what, with whom, by HS code and month or year. Official customs, statistics offices and international aggregators.',
    entries: [
      {
        id: 'un-comtrade', name: 'UN Comtrade', org: 'United Nations Statistics Division', scope: 'Global',
        url: 'https://comtradeplus.un.org/', frequency: 'Monthly & annual',
        gives: 'Official customs trade values and quantities by reporting country, partner and HS commodity (200+ reporters). The public preview API returns up to 500 records with no key; a free account raises limits.',
        tags: ['api', 'hs', 'global', 'statistics'], note: 'Public preview API: comtradeapi.un.org/public/v1/preview/C/A/HS',
      },
      {
        id: 'wits', name: 'WITS — World Integrated Trade Solution', org: 'World Bank', scope: 'Global',
        url: 'https://wits.worldbank.org/', frequency: 'Annual',
        gives: 'Bilateral trade values, tariffs and non-tariff measures aggregated from UN Comtrade and UNCTAD TRAINS for 180+ economies (1988 onwards). Open licence (CC BY 4.0).',
        tags: ['tariff', 'ntm', 'statistics', 'global'], note: 'Downloads in wide, SDMX-CSV and JSON.',
      },
      {
        id: 'itc-trademap', name: 'ITC Trade Map', org: 'International Trade Centre', scope: 'Global',
        url: 'https://www.trademap.org/', frequency: 'Monthly, quarterly & annual',
        gives: 'Trade values, volumes, growth and market share for 230+ economies and 5,300+ products, with company directories in the paid tier only.',
        tags: ['statistics', 'markets', 'global'], note: 'Free account required for some views.',
      },
      {
        id: 'india-tradestat', name: 'TRADESTAT — Export Import Data Bank', org: 'Department of Commerce, India', scope: 'India',
        url: 'https://tradestat.commerce.gov.in/', frequency: 'Monthly & annual',
        gives: 'Commodity-wise, country-wise and region-wise exports/imports at 2/4/6/8-digit ITC-HS level, compiled from DGCI&S data.',
        tags: ['statistics', 'hs', 'india'], note: 'Also has the monthly MEIDB view at /meidb.',
      },
      {
        id: 'dgcis', name: 'DGCI&S Kolkata', org: 'Directorate General of Commercial Intelligence and Statistics, India', scope: 'India',
        url: 'https://www.dgciskol.gov.in/', frequency: 'Monthly',
        gives: 'The official compiler of India\u2019s trade statistics; data dissemination portal publishes aggregated export/import data.',
        tags: ['statistics', 'india'], note: 'Transaction-level (bill-of-entry) data is not published publicly; aggregated data is.',
      },
      {
        id: 'commerce-dashboard', name: 'Commerce Monitoring Dashboard', org: 'Department of Commerce, India', scope: 'India',
        url: 'https://dashboard.commerce.gov.in/commercedashboard.aspx', frequency: 'Monthly & annual',
        gives: 'Month- and year-wise imports, exports and trade balance by principal commodity and by 2/4/6/8-digit HS code, for partner countries.',
        tags: ['statistics', 'india', 'dashboard'],
      },
      {
        id: 'dgft', name: 'DGFT — Directorate General of Foreign Trade', org: 'Ministry of Commerce & Industry, India', scope: 'India',
        url: 'https://www.dgft.gov.in/', frequency: 'Continuous',
        gives: 'Foreign Trade Policy, Importer-Exporter Code (IEC) lookup, e-CoO and e-RCMC services, HS classification and policy notifications.',
        tags: ['policy', 'licensing', 'india'],
      },
      {
        id: 'icegate', name: 'ICEGATE — Indian Customs gateway', org: 'CBIC, India', scope: 'India',
        url: 'https://www.icegate.gov.in/', frequency: 'Continuous',
        gives: 'Public enquiry services (IEC status, licence verification, document tracking) and customs notifications.',
        tags: ['customs', 'india'],
      },
      {
        id: 'indian-trade-portal', name: 'Indian Trade Portal', org: 'Department of Commerce & FIEO, India', scope: 'India',
        url: 'https://indiantradeportal.in/', frequency: 'Continuous',
        gives: 'MFN and preferential tariffs, rules of origin, SPS/TBT measures and market-access information for Indian exporters, with an FTA FAQ.',
        tags: ['tariff', 'fta', 'india'],
      },
      {
        id: 'usa-trade-online', name: 'USA Trade Online', org: 'U.S. Census Bureau', scope: 'United States',
        url: 'https://usatradeonline.census.gov/home', frequency: 'Monthly & annual',
        gives: 'Official U.S. import/export statistics by HS or NAICS, including port-level and district-level data and state exports.',
        tags: ['statistics', 'usa', 'port'], note: 'Free account required to save reports.',
      },
      {
        id: 'usitc-dataweb', name: 'USITC DataWeb', org: 'U.S. International Trade Commission', scope: 'United States',
        url: 'https://dataweb.usitc.gov/', frequency: 'Monthly & annual',
        gives: 'HTS-level U.S. trade data (imports for consumption, exports, balances) by country, district and commodity.',
        tags: ['statistics', 'usa', 'hs'], note: 'Most queries work without an account.',
      },
      {
        id: 'eurostat-comext', name: 'Eurostat Comext', org: 'European Commission', scope: 'European Union',
        url: 'https://ec.europa.eu/eurostat/web/international-trade-in-goods/database', frequency: 'Monthly & annual',
        gives: 'Detailed EU and member-state international trade in goods since 1988, with bulk CSV downloads and an open API.',
        tags: ['statistics', 'eu'],
      },
      {
        id: 'uk-trade-info', name: 'UK Trade Info', org: 'HM Revenue & Customs', scope: 'United Kingdom',
        url: 'https://www.uktradeinfo.com/', frequency: 'Monthly & quarterly',
        gives: 'UK overseas and regional trade in goods statistics, interactive trade tables and bulk datasets.',
        tags: ['statistics', 'uk'],
      },
      {
        id: 'uk-trade-gov', name: 'UK trade in goods statistics', org: 'GOV.UK / HMRC', scope: 'United Kingdom',
        url: 'https://www.gov.uk/government/collections/uk-trade-in-goods-statistics', frequency: 'Monthly & quarterly',
        gives: 'Official releases and data tables for UK overseas (OTS) and regional (RTS) trade in goods.',
        tags: ['statistics', 'uk'],
      },
      {
        id: 'japan-customs', name: 'Trade Statistics of Japan', org: 'Japan Customs (Ministry of Finance)', scope: 'Japan',
        url: 'https://www.customs.go.jp/toukei/info/tsdl_e.htm', frequency: 'Monthly & annual',
        gives: 'Commodity-by-country exports and imports, by customs office and mode of transport (air/sea container), with CSV downloads.',
        tags: ['statistics', 'japan'],
      },
      {
        id: 'china-gacc', name: 'China Customs Statistics (English)', org: 'General Administration of Customs of China', scope: 'China',
        url: 'http://english.customs.gov.cn/Statistics/Statistics?ColumnId=1', frequency: 'Monthly',
        gives: 'Preliminary and final monthly releases: total trade, trade by country/region, by HS section and major commodities.',
        tags: ['statistics', 'china'], note: 'Plain http:// is used because the English site resets TLS connections.',
      },
      {
        id: 'brazil-comexstat', name: 'Comex Stat', org: 'MDIC / SECEX, Brazil', scope: 'Brazil',
        url: 'https://comexstat.mdic.gov.br/pt/home', frequency: 'Monthly',
        gives: 'Official Brazilian exports and imports since 1997 at detailed NCM levels, free and without registration, CSV/Excel export and API.',
        tags: ['statistics', 'brazil'],
      },
      {
        id: 'canada-statcan', name: 'Statistics Canada — International trade', org: 'Statistics Canada', scope: 'Canada',
        url: 'https://www.statcan.gc.ca/en/subjects-start/international_trade', frequency: 'Monthly & annual',
        gives: 'Merchandise imports and exports by partner, province, port, commodity (HS) and mode of transport, plus interactive tools.',
        tags: ['statistics', 'canada'],
      },
      {
        id: 'mexico-inegi', name: 'INEGI — International merchandise trade', org: 'INEGI, Mexico', scope: 'Mexico',
        url: 'https://en.www.inegi.org.mx/programas/comext/', frequency: 'Monthly & annual',
        gives: 'Mexican export and import statistics by partner country, HS product, customs office and mode of transport.',
        tags: ['statistics', 'mexico'],
      },
      {
        id: 'south-africa-sars', name: 'SARS Trade Statistics', org: 'South African Revenue Service', scope: 'South Africa',
        url: 'https://tools.sars.gov.za/tradestatsportal/data_download.aspx', frequency: 'Monthly',
        gives: 'Monthly imports and exports by partner country and HS chapter, with a downloadable data extractor and dashboard.',
        tags: ['statistics', 'africa'],
      },
      {
        id: 'singapore-singstat', name: 'SingStat', org: 'Department of Statistics, Singapore', scope: 'Singapore',
        url: 'https://www.singstat.gov.sg/', frequency: 'Monthly & annual',
        gives: 'Singapore merchandise trade statistics and tables; Enterprise Singapore publishes the detailed trade breakdowns.',
        tags: ['statistics', 'singapore'],
      },
      {
        id: 'saudi-gastat', name: 'GASTAT', org: 'General Authority for Statistics, Saudi Arabia', scope: 'Saudi Arabia',
        url: 'https://www.stats.gov.sa/en', frequency: 'Monthly & annual',
        gives: 'Saudi official statistics including foreign trade (exports, imports, re-exports) by commodity and partner.',
        tags: ['statistics', 'saudi-arabia'],
      },
      {
        id: 'uae-moet-dashboard', name: 'UAE International Trade Relations Dashboard', org: 'Ministry of Economy & Tourism, UAE', scope: 'United Arab Emirates',
        url: 'https://www.moet.gov.ae/en/uae-trade-relation-dashboard', frequency: 'Annual',
        gives: 'UAE non-oil foreign trade with any partner: trade volume, growth, direct trade items, investment facts, agreements, PDF report export.',
        tags: ['statistics', 'uae', 'dashboard'],
      },
      {
        id: 'wto-ttd', name: 'WTO Tariff & Trade Data', org: 'World Trade Organization', scope: 'Global',
        url: 'https://ttd.wto.org/en', frequency: 'Annual (1996 onwards)',
        gives: 'Applied tariffs, bound duties and import statistics notified by 150+ economies; no login required.',
        tags: ['tariff', 'statistics', 'global'],
      },
    ],
  },
  {
    id: 'fta',
    label: 'FTA & tariffs',
    blurb: 'Preferential trade agreements, applied and bound tariffs, rules of origin and certificates of origin — the official lookup tools.',
    entries: [
      {
        id: 'india-trade-agreements', name: 'India — Trade Agreements', org: 'Department of Commerce, India', scope: 'India',
        url: 'https://commerce.gov.in/international-trade/trade-agreements/', frequency: 'As agreements change',
        gives: 'Texts and status of India\u2019s concluded free trade agreements and preferential trade agreements.',
        tags: ['fta', 'india', 'legal'],
      },
      {
        id: 'fta-indian-trade-portal', name: 'Indian Trade Portal — FTA centre', org: 'Department of Commerce & FIEO, India', scope: 'India',
        url: 'https://indiantradeportal.in/', frequency: 'Continuous',
        gives: 'MFN vs preferential tariff, rules of origin, SPS/TBT measures and an FTA FAQ for Indian exporters.',
        tags: ['fta', 'tariff', 'india'],
      },
      {
        id: 'dgft-policy', name: 'DGFT — Foreign Trade Policy', org: 'DGFT, India', scope: 'India',
        url: 'https://www.dgft.gov.in/', frequency: 'Continuous',
        gives: 'Foreign Trade Policy, HS classification, e-CoO (certificate of origin) and e-RCMC applications.',
        tags: ['policy', 'origin', 'india'],
      },
      {
        id: 'eu-access2markets', name: 'Access2Markets — My Trade Assistant', org: 'European Commission', scope: 'European Union',
        url: 'https://trade.ec.europa.eu/access-to-markets/en/home', frequency: 'Continuous',
        gives: 'EU import duties and rules for a specific product and origin, plus ROSA (Rules of Origin Self-Assessment) for EU agreements.',
        tags: ['tariff', 'origin', 'eu', 'lookup'],
      },
      {
        id: 'itc-rules-of-origin', name: 'Rules of Origin Facilitator', org: 'ITC & World Customs Organization', scope: 'Global',
        url: 'https://findrulesoforigin.org/', frequency: 'Continuous',
        gives: 'Product-specific rules of origin, origin certification and documentation for 70+ agreements; free to use.',
        tags: ['origin', 'fta', 'global', 'lookup'],
      },
      {
        id: 'itc-macmap', name: 'Market Access Map', org: 'International Trade Centre', scope: 'Global',
        url: 'https://www.macmap.org/', frequency: 'Annual (from 1996)',
        gives: 'Applied tariffs (MFN and preferential), tariff-rate quotas, trade remedies and non-tariff measures for any market.',
        tags: ['tariff', 'ntm', 'global', 'lookup'],
      },
      {
        id: 'itc-export-potential', name: 'Export Potential Map', org: 'International Trade Centre', scope: 'Global',
        url: 'https://exportpotential.intracen.org/', frequency: 'Annual',
        gives: 'Evidence-based ranking of products and markets with untapped export potential for 220+ countries.',
        tags: ['markets', 'analysis', 'global'],
      },
      {
        id: 'uae-cepa', name: 'UAE Comprehensive Economic Partnership Agreements', org: 'Ministry of Economy, UAE', scope: 'United Arab Emirates',
        url: 'https://moec.gov.ae/en/cepa', frequency: 'As agreements change',
        gives: 'Texts and status of the UAE\u2019s CEPAs (India, Israel, Indonesia, Türkiye, Georgia, Costa Rica, Mauritius and more).',
        tags: ['fta', 'uae', 'cepa'],
      },
      {
        id: 'wto-ttd-tariff', name: 'WTO Tariff & Trade Data', org: 'World Trade Organization', scope: 'Global',
        url: 'https://ttd.wto.org/en', frequency: 'Weekly updates',
        gives: 'Bound and applied tariff schedules, import statistics and bilateral tariff profiles for 150+ economies.',
        tags: ['tariff', 'global', 'lookup'],
      },
      {
        id: 'us-ustr', name: 'Office of the United States Trade Representative', org: 'USTR', scope: 'United States',
        url: 'https://ustr.gov/', frequency: 'As agreements change',
        gives: 'U.S. trade agreement texts, tariff schedules and trade policy notices.',
        tags: ['fta', 'usa'],
      },
    ],
  },
  {
    id: 'missions',
    label: 'Embassies & trade missions',
    blurb: 'Indian missions abroad with commercial wings, and national trade-promotion agencies that publish desk officers and buyer contacts.',
    entries: [
      {
        id: 'mea-missions', name: 'Indian Missions Abroad (directory)', org: 'Ministry of External Affairs, India', scope: 'Global',
        url: 'https://www.mea.gov.in/indian-mission-abroad', frequency: 'Continuous',
        gives: 'Every Indian embassy, high commission and consulate by country, with addresses, phone numbers, officer emails and websites.',
        tags: ['missions', 'directory', 'india'], note: 'Start here for any country not listed below.',
      },
      {
        id: 'igod', name: 'Integrated Government Online Directory', org: 'Government of India', scope: 'Global',
        url: 'https://igod.gov.in/', frequency: 'Continuous',
        gives: 'Contact details of Indian missions abroad and central/state government offices in one directory.',
        tags: ['missions', 'directory', 'india'],
      },
      {
        id: 'itpo', name: 'India Trade Promotion Organisation', org: 'ITPO, Ministry of Commerce, India', scope: 'Global',
        url: 'https://www.itpo.gov.in/', frequency: 'Continuous',
        gives: 'Nodal trade-fair body; events calendar, official directory and contact details. Trade-fair portal: indiatradefair.com.',
        tags: ['missions', 'tpo', 'india', 'events'],
      },
      {
        id: 'emb-usa-washington', name: 'Embassy of India, Washington DC', org: 'Ministry of External Affairs', scope: 'United States',
        url: 'https://www.indianembassyusa.gov.in/', frequency: 'Continuous',
        gives: 'Commercial wing contacts and India\u2013U.S. trade facilitation resources for the American market.',
        tags: ['missions', 'usa'],
      },
      {
        id: 'cg-usa-newyork', name: 'Consulate General of India, New York', org: 'Ministry of External Affairs', scope: 'United States',
        url: 'https://www.indiainnewyork.gov.in/', frequency: 'Continuous',
        gives: 'Consular and commercial contacts for the north-eastern United States, including trade facilitation notices.',
        tags: ['missions', 'usa'],
      },
      {
        id: 'cg-usa-sanfrancisco', name: 'Consulate General of India, San Francisco', org: 'Ministry of External Affairs', scope: 'United States',
        url: 'https://www.cgisf.gov.in/', frequency: 'Continuous',
        gives: 'Consular and commercial contacts for the western United States.',
        tags: ['missions', 'usa'],
      },
      {
        id: 'hc-uk-london', name: 'High Commission of India, London', org: 'Ministry of External Affairs', scope: 'United Kingdom',
        url: 'https://www.hcilondon.gov.in/', frequency: 'Continuous',
        gives: 'Commercial Representative\u2019s office and consular contacts; India\u2013UK trade and investment updates.',
        tags: ['missions', 'uk'],
      },
      {
        id: 'emb-germany-berlin', name: 'Embassy of India, Berlin', org: 'Ministry of External Affairs', scope: 'Germany',
        url: 'https://indianembassyberlin.gov.in/', frequency: 'Continuous',
        gives: 'Commercial Officer contact (com.berlin@mea.gov.in), trade notices and tender announcements.',
        tags: ['missions', 'europe'],
      },
      {
        id: 'emb-france-paris', name: 'Embassy of India, Paris', org: 'Ministry of External Affairs', scope: 'France',
        url: 'https://www.ambinde.fr/', frequency: 'Continuous',
        gives: 'Commercial wing contacts for France and India\u2013EU trade enquiries.',
        tags: ['missions', 'europe'],
      },
      {
        id: 'emb-uae-abudhabi', name: 'Embassy of India, Abu Dhabi', org: 'Ministry of External Affairs', scope: 'United Arab Emirates',
        url: 'https://www.indembassyuae.gov.in/', frequency: 'Continuous',
        gives: 'Commercial and economic wing contacts for the UAE, India\u2019s third-largest trading partner.',
        tags: ['missions', 'uae', 'middle-east'],
      },
      {
        id: 'cg-uae-dubai', name: 'Consulate General of India, Dubai', org: 'Ministry of External Affairs', scope: 'United Arab Emirates',
        url: 'https://www.cgidubai.gov.in/', frequency: 'Continuous',
        gives: 'Consular and commercial contacts for Dubai and the northern emirates, a major re-export hub.',
        tags: ['missions', 'uae', 'middle-east'],
      },
      {
        id: 'emb-saudi-riyadh', name: 'Embassy of India, Riyadh', org: 'Ministry of External Affairs', scope: 'Saudi Arabia',
        url: 'https://www.eoiriyadh.gov.in/', frequency: 'Continuous',
        gives: 'Commercial wing contacts and consular services for Saudi Arabia.',
        tags: ['missions', 'middle-east'],
      },
      {
        id: 'hc-singapore', name: 'High Commission of India, Singapore', org: 'Ministry of External Affairs', scope: 'Singapore',
        url: 'https://www.hcisingapore.gov.in/', frequency: 'Continuous',
        gives: 'Commercial and consular contacts for Singapore, a regional trading and finance hub.',
        tags: ['missions', 'asia', 'asean'],
      },
      {
        id: 'emb-japan-tokyo', name: 'Embassy of India, Tokyo', org: 'Ministry of External Affairs', scope: 'Japan',
        url: 'https://www.indembassy-tokyo.gov.in/', frequency: 'Continuous',
        gives: 'Commercial wing contacts and India\u2013Japan trade updates.',
        tags: ['missions', 'asia'],
      },
      {
        id: 'hc-australia-canberra', name: 'High Commission of India, Canberra', org: 'Ministry of External Affairs', scope: 'Australia',
        url: 'https://www.hcicanberra.gov.in/', frequency: 'Continuous',
        gives: 'Commercial contacts for Australia and the ECTA partner market; consulates in Sydney, Melbourne and Perth.',
        tags: ['missions', 'australia'],
      },
      {
        id: 'hc-canada-ottawa', name: 'High Commission of India, Ottawa', org: 'Ministry of External Affairs', scope: 'Canada',
        url: 'https://www.hciottawa.gov.in/', frequency: 'Continuous',
        gives: 'Commerce, technology and investment wing contacts for Canada.',
        tags: ['missions', 'canada'],
      },
      {
        id: 'hc-kenya-nairobi', name: 'High Commission of India, Nairobi', org: 'Ministry of External Affairs', scope: 'Kenya',
        url: 'https://www.hcinairobi.gov.in/', frequency: 'Continuous',
        gives: 'Second Secretary (Commerce) contact and trade enquiry mailbox for Kenya and East Africa.',
        tags: ['missions', 'africa'],
      },
      {
        id: 'cg-iraq-erbil', name: 'Consulate General of India, Erbil', org: 'Ministry of External Affairs', scope: 'Iraq',
        url: 'https://www.cgierbil.gov.in/', frequency: 'Continuous',
        gives: 'Commercial page listing Indian export promotion councils and chambers with contacts.',
        tags: ['missions', 'middle-east'],
      },
      {
        id: 'jetro', name: 'JETRO — Japan External Trade Organization', org: 'Government of Japan', scope: 'Japan',
        url: 'https://www.jetro.go.jp/', frequency: 'Continuous',
        gives: 'Japan market reports, trade statistics and regional offices that help foreign suppliers find Japanese buyers.',
        tags: ['tpo', 'japan'],
      },
      {
        id: 'enterprisesg', name: 'Enterprise Singapore', org: 'Government of Singapore', scope: 'Singapore',
        url: 'https://www.enterprisesg.gov.sg/', frequency: 'Continuous',
        gives: 'Singapore trade statistics and Global Business Partners / market contacts for companies going global.',
        tags: ['tpo', 'singapore'],
      },
      {
        id: 'kotra', name: 'KOTRA — Korea Trade-Investment Promotion Agency', org: 'Government of Korea', scope: 'South Korea',
        url: 'https://www.kotra.or.kr/', frequency: 'Continuous',
        gives: 'Korea trade offices (KTCs) worldwide, buyer matching and market intelligence reports.',
        tags: ['tpo', 'korea'],
      },
      {
        id: 'austrade', name: 'Austrade', org: 'Australian Trade and Investment Commission', scope: 'Australia',
        url: 'https://www.austrade.gov.au/', frequency: 'Continuous',
        gives: 'Australian market information, trade events and overseas office contacts.',
        tags: ['tpo', 'australia'],
      },
      {
        id: 'us-commercial-service', name: 'U.S. Commercial Service', org: 'International Trade Administration, USA', scope: 'United States',
        url: 'https://www.trade.gov/', frequency: 'Continuous',
        gives: 'U.S. export assistance offices and country commercial guides (market intelligence for the U.S. market).',
        tags: ['tpo', 'usa'],
      },
      {
        id: 'uk-dbt', name: 'UK Department for Business and Trade', org: 'Government of the United Kingdom', scope: 'United Kingdom',
        url: 'https://www.great.gov.uk/', frequency: 'Continuous',
        gives: 'UK export support, market guidance and the Export Support Service.',
        tags: ['tpo', 'uk'],
      },
    ],
  },
  {
    id: 'directories',
    label: 'Directories & associations',
    blurb: 'Chambers of commerce, export promotion councils, commodity boards and apex industry bodies — public member directories and contact pages.',
    entries: [
      {
        id: 'fieo', name: 'FIEO — Federation of Indian Export Organisations', org: 'FIEO, Ministry of Commerce, India', scope: 'India',
        url: 'https://www.fieo.org/', frequency: 'Continuous',
        gives: 'Apex body of Indian export promotion councils; searchable member-exporter directory, trade events and publications.',
        tags: ['association', 'directory', 'india'],
      },
      {
        id: 'apeda', name: 'APEDA', org: 'Agricultural & Processed Food Products Export Development Authority, India', scope: 'India',
        url: 'https://apeda.gov.in/', frequency: 'Continuous',
        gives: 'Exporter registrations and directories for rice, pulses, guar gum, processed foods and other scheduled agro products.',
        tags: ['association', 'agri', 'india'],
      },
      {
        id: 'spices-board', name: 'Spices Board India', org: 'Ministry of Commerce, India', scope: 'India',
        url: 'https://www.indianspices.com/', frequency: 'Continuous',
        gives: 'Exporter database, price data and buyer-seller facilitation for Indian spices and red chilli.',
        tags: ['association', 'spices', 'india'],
      },
      {
        id: 'tea-board', name: 'Tea Board India', org: 'Ministry of Commerce, India', scope: 'India',
        url: 'https://www.teaboard.gov.in/', frequency: 'Continuous',
        gives: 'Registered tea exporters, auction prices, production and export statistics.',
        tags: ['association', 'tea', 'india'],
      },
      {
        id: 'coffee-board', name: 'Coffee Board of India', org: 'Ministry of Commerce, India', scope: 'India',
        url: 'https://www.indiacoffee.org/', frequency: 'Continuous',
        gives: 'Registered coffee exporters, price and export data and export promotion programmes.',
        tags: ['association', 'coffee', 'india'],
      },
      {
        id: 'mpeda', name: 'MPEDA', org: 'Marine Products Export Development Authority, India', scope: 'India',
        url: 'https://www.mpeda.gov.in/', frequency: 'Continuous',
        gives: 'Seafood exporter registrations and export statistics for marine products.',
        tags: ['association', 'seafood', 'india'],
      },
      {
        id: 'eepc', name: 'EEPC India', org: 'Engineering Export Promotion Council, India', scope: 'India',
        url: 'https://www.eepcindia.org/', frequency: 'Continuous',
        gives: 'Member directories and trade fairs for engineering exporters — covers insulated wires, cables, fasteners, nuts and bolts.',
        tags: ['association', 'engineering', 'india'],
      },
      {
        id: 'texprocil', name: 'TEXPROCIL', org: 'The Cotton Textiles Export Promotion Council, India', scope: 'India',
        url: 'https://www.texprocil.org/', frequency: 'Continuous',
        gives: 'Indian cotton textile and home-textile exporter directories — towels and bedsheets.',
        tags: ['association', 'textiles', 'india'],
      },
      {
        id: 'gjepc', name: 'GJEPC', org: 'Gem & Jewellery Export Promotion Council, India', scope: 'India',
        url: 'https://www.gjepc.org/', frequency: 'Continuous',
        gives: 'Apex body for gems and jewellery; member directories and trade events.',
        tags: ['association', 'india'],
      },
      {
        id: 'cepc', name: 'Carpet Export Promotion Council', org: 'CEPC, India', scope: 'India',
        url: 'https://www.indiancarpets.com/', frequency: 'Continuous',
        gives: 'Indian carpet and rug exporter directories and buyer facilitation — carpets.',
        tags: ['association', 'carpets', 'india'],
      },
      {
        id: 'aepc', name: 'AEPC', org: 'Apparel Export Promotion Council, India', scope: 'India',
        url: 'https://www.aepcindia.com/', frequency: 'Continuous',
        gives: 'Indian apparel exporter database — T-shirts and garments.',
        tags: ['association', 'apparel', 'india'],
      },
      {
        id: 'chemexcil', name: 'CHEMEXCIL', org: 'Basic Chemicals, Cosmetics & Dyes Export Promotion Council, India', scope: 'India',
        url: 'https://www.chemexcil.in/', frequency: 'Continuous',
        gives: 'Member directory for chemicals and allied exporters.',
        tags: ['association', 'chemicals', 'india'],
      },
      {
        id: 'cii', name: 'Confederation of Indian Industry (CII)', org: 'CII', scope: 'India',
        url: 'https://www.cii.in/', frequency: 'Continuous',
        gives: 'Apex industry association with sector councils and international partnership desks.',
        tags: ['association', 'chamber', 'india'],
      },
      {
        id: 'ficci', name: 'FICCI', org: 'Federation of Indian Chambers of Commerce & Industry', scope: 'India',
        url: 'https://www.ficci.in/', frequency: 'Continuous',
        gives: 'Chambers of commerce federation with country desks and trade delegations.',
        tags: ['association', 'chamber', 'india'],
      },
      {
        id: 'assocham', name: 'ASSOCHAM', org: 'Associated Chambers of Commerce & Industry of India', scope: 'India',
        url: 'https://www.assocham.org/', frequency: 'Continuous',
        gives: 'Chamber network of 300+ trade associations and 4 lakh+ members across India.',
        tags: ['association', 'chamber', 'india'],
      },
      {
        id: 'icc-wcf', name: 'International Chamber of Commerce / World Chambers Federation', org: 'ICC', scope: 'Global',
        url: 'https://iccwbo.org/', frequency: 'Continuous',
        gives: 'Global federation of 12,000+ chambers of commerce — the route to local chambers in any market.',
        tags: ['association', 'chamber', 'global'],
      },
    ],
  },
  {
    id: 'events',
    label: 'Events, tenders & forums',
    blurb: 'Public procurement notices, trade fairs and buyer-seller meet platforms where importers publish requirements.',
    entries: [
      {
        id: 'itpo-events', name: 'ITPO events calendar', org: 'India Trade Promotion Organisation', scope: 'India',
        url: 'https://www.itpo.gov.in/itpo-event', frequency: 'Ongoing',
        gives: 'Upcoming Indian and overseas trade fairs supported by ITPO, including buyer-seller meets.',
        tags: ['events', 'india'],
      },
      {
        id: 'indiatradefair', name: 'India Trade Fair portal', org: 'ITPO', scope: 'India',
        url: 'https://www.indiatradefair.com/', frequency: 'Ongoing',
        gives: 'Event registrations, stall bookings, visitor registration and tenders for ITPO-organised fairs.',
        tags: ['events', 'india'],
      },
      {
        id: 'gem', name: 'Government e-Marketplace (GeM)', org: 'Government of India', scope: 'India',
        url: 'https://gem.gov.in/', frequency: 'Live',
        gives: 'National public procurement portal where government buyers publish bids for goods and services.',
        tags: ['tender', 'procurement', 'india'],
      },
      {
        id: 'cppp', name: 'Central Public Procurement Portal (CPPP)', org: 'Government of India', scope: 'India',
        url: 'https://eprocure.gov.in/cppp', frequency: 'Live',
        gives: 'Mandatory publishing platform for central government tenders, corrigenda and contract awards.',
        tags: ['tender', 'procurement', 'india'],
      },
      {
        id: 'ted-eu', name: 'TED — Tenders Electronic Daily', org: 'Publications Office of the European Union', scope: 'European Union',
        url: 'https://ted.europa.eu/en/', frequency: 'Daily',
        gives: 'Every EU public contract above threshold — 3,000+ notices per working day, searchable by CPV code and country.',
        tags: ['tender', 'procurement', 'eu'],
      },
      {
        id: 'ungm', name: 'UNGM — UN Global Marketplace', org: 'United Nations', scope: 'Global',
        url: 'https://www.ungm.org/', frequency: 'Live',
        gives: 'Official UN procurement portal: tender notices from UN organisations worldwide (free to view).',
        tags: ['tender', 'procurement', 'global'],
      },
    ],
  },
];

const ALL_ENTRIES = CATALOG_SECTIONS.flatMap((section) => section.entries.map((entry) => ({ ...entry, section: section.id })));

export function allCatalogEntries() {
  return ALL_ENTRIES;
}

export function sectionById(id) {
  return CATALOG_SECTIONS.find((s) => s.id === id) || null;
}

export function catalogEntry(id) {
  return ALL_ENTRIES.find((e) => e.id === id) || null;
}

/** Case-insensitive search across name, organisation, scope, description and tags. */
export function searchCatalog(query, sectionId = null) {
  const q = String(query || '').trim().toLowerCase();
  const pool = sectionId ? ALL_ENTRIES.filter((e) => e.section === sectionId) : ALL_ENTRIES;
  if (!q) return pool;
  const terms = q.split(/\s+/).filter(Boolean);
  return pool.filter((e) => {
    const hay = [e.name, e.org, e.scope, e.gives, e.frequency, (e.tags || []).join(' '), e.note || ''].join(' ').toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

export function catalogStats() {
  const scopes = new Set(ALL_ENTRIES.map((e) => e.scope));
  const bySection = {};
  for (const s of CATALOG_SECTIONS) bySection[s.id] = s.entries.length;
  return { entries: ALL_ENTRIES.length, sections: CATALOG_SECTIONS.length, scopes: scopes.size, bySection };
}

/**
 * Orientation table for India's trade agreements. Status is deliberately
 * conservative ("verify in-force status") — tariff-line eligibility, rules of
 * origin and certification must always be confirmed on the official portal.
 */
export const INDIA_FTAS = [
  { partner: 'United Arab Emirates', agreement: 'India–UAE CEPA', status: 'In force since May 2022', note: 'Fastest-adopted recent agreement for Indian exporters; preferential tariff schedule at 8-digit HS.' },
  { partner: 'Australia', agreement: 'India–Australia ECTA', status: 'In force since Dec 2022', note: 'Goods, services and rules of origin; verify the partner tariff schedule per HS line.' },
  { partner: 'EFTA (Iceland, Liechtenstein, Norway, Switzerland)', agreement: 'India–EFTA TEPA', status: 'Signed 2024; entered into force 1 Oct 2025', note: 'Confirm tariff lines and origin rules before claiming preference.' },
  { partner: 'United Kingdom', agreement: 'India–UK CETA', status: 'Signed 2025 — verify in-force status', note: 'Check commerce.gov.in for customs notification and in-force date.' },
  { partner: 'Oman', agreement: 'India–Oman CEPA', status: 'Signed — verify in-force status', note: 'Check commerce.gov.in for customs notification and in-force date.' },
  { partner: 'New Zealand', agreement: 'India–New Zealand FTA', status: 'Signed — verify in-force status', note: 'Check commerce.gov.in for customs notification and in-force date.' },
  { partner: 'Japan', agreement: 'India–Japan CEPA', status: 'In force since Aug 2011', note: 'Preferential tariff schedules for goods and services.' },
  { partner: 'Republic of Korea', agreement: 'India–Korea CEPA', status: 'In force since Jan 2010', note: 'Upgrade negotiations; check the current schedule.' },
  { partner: 'ASEAN (10 member states)', agreement: 'ASEAN–India Trade in Goods Agreement (AITIGA)', status: 'In force since 2010; review under way', note: 'Rules of origin and operational certification procedures apply.' },
  { partner: 'Mauritius', agreement: 'India–Mauritius CECPA', status: 'In force since Apr 2021', note: 'Covers goods, services and investment.' },
  { partner: 'Sri Lanka', agreement: 'India–Sri Lanka FTA', status: 'In force since 2000', note: 'Preferential tariff; origin certification required.' },
  { partner: 'Malaysia', agreement: 'India–Malaysia CECA', status: 'In force since 2011', note: 'Covers goods and services.' },
  { partner: 'Singapore', agreement: 'India–Singapore CECA', status: 'In force since 2005; reviewed', note: 'Goods, services and investment.' },
  { partner: 'SAFTA (Afghanistan, Bangladesh, Bhutan, Maldives, Nepal, Pakistan, Sri Lanka)', agreement: 'South Asian Free Trade Area', status: 'In force since 2006', note: 'Sensitive lists apply per country.' },
];

/**
 * A curated set of UN Comtrade reporter codes (UN M49 numeric codes; Comtrade
 * uses 699 for India, 251 for the French customs area, 757 for Switzerland +
 * Liechtenstein, 579 for Norway + Svalbard, 842 for the USA).
 */
export const COMTRADE_REPORTERS = [
  { code: '699', name: 'India' },
  { code: '842', name: 'United States' },
  { code: '156', name: 'China' },
  { code: '826', name: 'United Kingdom' },
  { code: '276', name: 'Germany' },
  { code: '251', name: 'France' },
  { code: '528', name: 'Netherlands' },
  { code: '380', name: 'Italy' },
  { code: '724', name: 'Spain' },
  { code: '56', name: 'Belgium' },
  { code: '752', name: 'Sweden' },
  { code: '616', name: 'Poland' },
  { code: '784', name: 'United Arab Emirates' },
  { code: '682', name: 'Saudi Arabia' },
  { code: '634', name: 'Qatar' },
  { code: '414', name: 'Kuwait' },
  { code: '512', name: 'Oman' },
  { code: '48', name: 'Bahrain' },
  { code: '818', name: 'Egypt' },
  { code: '710', name: 'South Africa' },
  { code: '404', name: 'Kenya' },
  { code: '566', name: 'Nigeria' },
  { code: '834', name: 'Tanzania' },
  { code: '800', name: 'Uganda' },
  { code: '288', name: 'Ghana' },
  { code: '231', name: 'Ethiopia' },
  { code: '504', name: 'Morocco' },
  { code: '702', name: 'Singapore' },
  { code: '458', name: 'Malaysia' },
  { code: '764', name: 'Thailand' },
  { code: '704', name: 'Viet Nam' },
  { code: '360', name: 'Indonesia' },
  { code: '608', name: 'Philippines' },
  { code: '392', name: 'Japan' },
  { code: '410', name: 'Rep. of Korea' },
  { code: '36', name: 'Australia' },
  { code: '554', name: 'New Zealand' },
  { code: '124', name: 'Canada' },
  { code: '484', name: 'Mexico' },
  { code: '76', name: 'Brazil' },
  { code: '32', name: 'Argentina' },
  { code: '152', name: 'Chile' },
  { code: '604', name: 'Peru' },
  { code: '170', name: 'Colombia' },
  { code: '144', name: 'Sri Lanka' },
  { code: '50', name: 'Bangladesh' },
  { code: '586', name: 'Pakistan' },
  { code: '524', name: 'Nepal' },
  { code: '792', name: 'Türkiye' },
  { code: '643', name: 'Russian Federation' },
  { code: '804', name: 'Ukraine' },
  { code: '398', name: 'Kazakhstan' },
  { code: '376', name: 'Israel' },
  { code: '400', name: 'Jordan' },
  { code: '422', name: 'Lebanon' },
  { code: '368', name: 'Iraq' },
  { code: '364', name: 'Iran' },
];

export function comtradeReporterName(code) {
  const hit = COMTRADE_REPORTERS.find((r) => r.code === String(code));
  return hit ? hit.name : String(code || '');
}
