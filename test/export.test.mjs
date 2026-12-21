import test from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, toJsonExport, buildColumns, csvEscape, neutralizeFormula, leadToRow, BASE_COLUMNS } from '../src/lib/export.mjs';
import { classifyEmail, sanitizeText, normalizeDomain, detectSocial, normalizeSocialUrl, splitName, titleCaseName } from '../src/lib/extract/patterns.mjs';
import { parseCsv } from '../src/lib/extract/text.mjs';

function sampleLead(overrides = {}) {
  const data = {
    source_url: 'https://www.apollo.io/people/x',
    platform: 'apollo',
    extracted_at: '2026-01-01T00:00:00.000Z',
    name: 'Priya Sharma', first_name: 'Priya', last_name: 'Sharma',
    title: 'VP of Supply Chain', seniority: 'vp', department: 'operations',
    email: 'priya.sharma@northstarrobotics.com', email_type: 'personal',
    phone: '+919822044112',
    company: 'Northstar Robotics', company_domain: 'northstarrobotics.com', website: 'https://northstarrobotics.com/',
    industry: 'Industrial Automation', location: 'Pune, Maharashtra, India',
    socials: { linkedin: 'https://www.linkedin.com/in/priya-sharma-8a1b2c3d', twitter: 'https://x.com/priya_scm', crunchbase: 'https://www.crunchbase.com/organization/northstar' },
    skills: ['Supply Chain Planning', 'SAP'],
    technologies: ['Snowflake'],
    experience: [{ title: 'VP', company: 'Northstar Robotics', duration: '2021 - Present' }],
    education: [{ school: 'IIT Bombay', degree: 'B.Tech' }],
    custom: { company_size: '480', revenue: '82000000', founded: '2012', hs_code: '5407.52' },
    description: 'Ops leader',
    completeness: 94,
  };
  return {
    id: 1, job_id: 1, source_url: data.source_url, platform: 'apollo',
    name: data.name, title: data.title, company: data.company, company_domain: data.company_domain,
    email: data.email, phone: data.phone, linkedin: data.socials.linkedin, location: data.location, industry: data.industry,
    data: JSON.stringify(data),
    evidence: JSON.stringify([{ field: 'email', value: data.email, method: 'json:email', locator: '$[0].email', snippet: data.email, confidence: 0.8 }]),
    warnings: JSON.stringify([]),
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('CSV columns include base columns plus discovered socials and custom fields', () => {
  const cols = buildColumns([sampleLead()]);
  for (const c of ['name', 'email', 'phone', 'linkedin', 'twitter', 'company', 'company_domain', 'industry', 'location', 'x_hs_code', 'x_company_size', 'social_crunchbase']) {
    assert.ok(cols.includes(c), `expected column ${c}`);
  }
  assert.ok(!cols.includes('x_row_values'));
});

test('CSV export is Excel-safe and neutralizes formulas', () => {
  const lead = sampleLead();
  const data = JSON.parse(lead.data);
  data.name = '=HYPERLINK("http://evil.example","click")';
  data.custom.founded = '+2012';
  lead.data = JSON.stringify(data);
  lead.name = data.name;
  const csv = toCsv([lead]);
  assert.ok(csv.startsWith('\uFEFF'), 'UTF-8 BOM for Excel');
  const header = csv.replace(/^\uFEFF/, '').split('\r\n')[0].split(',');
  const nameCol = header.findIndex((h) => h === 'name');
  const dataLine = csv.split('\r\n')[1];
  // Parse the line back with the project's CSV parser to check the stored value
  const parsedRows = parseCsv(dataLine);
  assert.equal(parsedRows[0][nameCol], `'=HYPERLINK("http://evil.example","click")`);
  // Phone-like values stay intact
  assert.equal(neutralizeFormula('+919822044112'), '+919822044112');
  assert.equal(neutralizeFormula('=1+1'), "'=1+1");
  assert.equal(csvEscape('a,"b"\nc'), '"a,""b""\nc"');
});

test('CSV + evidence export appends evidence_json', () => {
  const lead = sampleLead();
  const csv = toCsv([lead], { includeEvidence: true });
  const header = csv.replace(/^\uFEFF/, '').split('\r\n')[0];
  assert.ok(header.endsWith(',evidence_json'));
  const line = csv.split('\r\n')[1];
  assert.ok(line.includes('json:email'));
});

test('JSON export carries nested data + evidence', () => {
  const lead = sampleLead();
  const parsed = JSON.parse(toJsonExport([lead]));
  assert.equal(parsed.count, 1);
  assert.equal(parsed.leads[0].email, 'priya.sharma@northstarrobotics.com');
  assert.equal(parsed.leads[0].evidence.length, 1);
  assert.equal(parsed.leads[0].custom.hs_code, '5407.52');
  const noEv = JSON.parse(toJsonExport([lead], { includeEvidence: false }));
  assert.equal(noEv.leads[0].evidence, undefined);
});

test('leadToRow flattens socials, lists, custom fields', () => {
  const lead = sampleLead();
  const cols = buildColumns([lead]);
  const row = leadToRow(lead, cols);
  assert.equal(row.linkedin, 'https://www.linkedin.com/in/priya-sharma-8a1b2c3d');
  assert.equal(row.twitter, 'https://x.com/priya_scm');
  assert.equal(row.other_socials, 'crunchbase: https://www.crunchbase.com/organization/northstar');
  assert.equal(row.skills, 'Supply Chain Planning; SAP');
  assert.equal(row.experience, 'VP @ Northstar Robotics @ 2021 - Present');
  assert.equal(row.x_hs_code, '5407.52');
  assert.equal(row.evidence_count, 1);
  for (const c of BASE_COLUMNS) assert.ok(Object.prototype.hasOwnProperty.call(row, c));
});

test('email classification: role / free / disposable', () => {
  assert.equal(classifyEmail('info@acme.com').type, 'role');
  assert.equal(classifyEmail('priya@acme.com').type, 'personal');
  assert.equal(classifyEmail('a@gmail.com').free, true);
  assert.equal(classifyEmail('x@mailinator.com').disposable, true);
});

test('social detection normalises tracking params and share links', () => {
  const li = detectSocial('https://www.linkedin.com/in/jane-doe?utm_source=x&trk=y');
  assert.equal(li.platform, 'linkedin');
  assert.equal(li.kind, 'person');
  assert.equal(li.url, 'https://www.linkedin.com/in/jane-doe');
  const co = detectSocial('https://www.linkedin.com/company/acme/');
  assert.equal(co.kind, 'company');
  const tw = detectSocial('https://twitter.com/jane/status/123');
  assert.equal(tw.url, 'https://x.com/jane');
  assert.equal(detectSocial('https://example.com/about'), null);
  assert.equal(normalizeSocialUrl('github', new URL('https://github.com/foo/bar?tab=repositories')), 'https://github.com/foo');
});

test('name and domain helpers', () => {
  assert.equal(titleCaseName('PRIYA SHARMA'), 'Priya Sharma');
  assert.deepEqual(splitName('Ananya Deshpande'), { first: 'Ananya', last: 'Deshpande' });
  assert.equal(normalizeDomain('https://www.Acme.com/path?x=1'), 'acme.com');
  assert.equal(normalizeDomain('not a domain'), null);
  assert.equal(sanitizeText('  a\n\t b  '), 'a b');
});
