import test from 'node:test';
import assert from 'node:assert/strict';
import { extractForInput } from '../src/lib/extract/index.mjs';
import { parseCsv, extractFromCsv, extractFromVcard } from '../src/lib/extract/text.mjs';
import { parseTitleParts } from '../src/lib/extract/html.mjs';
import {
  normalizePhone, cleanEmail, decodeObfuscatedEmails, extractEmailsFromText, parseMoney, splitName,
} from '../src/lib/extract/patterns.mjs';
import { extractFromJson, fieldForKey, classifyRecord } from '../src/lib/extract/json.mjs';
import { splitPastedItems, classifyInput, detectPlatform } from '../src/lib/url.mjs';

const leadNames = (r) => r.leads.map((l) => l.name || l.company || l.email).filter(Boolean);

test('patterns: phones normalize to E.164', () => {
  assert.equal(normalizePhone('+91 98220 44112'), '+919822044112');
  assert.equal(normalizePhone('(415) 555-0100'), '+14155550100');
  assert.equal(normalizePhone('9822044112'), '+919822044112'); // Indian 10-digit mobile
  assert.equal(normalizePhone('+1 415 555 0100 ext 22'), '+14155550100');
  assert.equal(normalizePhone('not a phone'), null);
});

test('patterns: emails and obfuscation', () => {
  assert.equal(cleanEmail('Mailto:John.Doe@Acme.com.'), 'john.doe@acme.com');
  assert.equal(cleanEmail('logo@2x.png'), null);
  const obf = decodeObfuscatedEmails('Reach kunal.joshi [at] deccanapparel [dot] com or sales(at)acme(dot)co');
  assert.deepEqual(obf.map((o) => o.email).sort(), ['kunal.joshi@deccanapparel.com', 'sales@acme.co']);
  const found = extractEmailsFromText('contact: priya.sharma@northstarrobotics.com and +919822044112');
  assert.equal(found.length, 1);
});

test('patterns: money parsing and title parsing', () => {
  assert.equal(parseMoney('$48,600'), 48600);
  assert.equal(parseMoney('USD 2.5M'), 2500000);
  assert.equal(parseMoney('₹ 45,00,000'), 4500000);
  assert.equal(parseMoney(''), null);
  const parts = parseTitleParts('Ananya Deshpande - Director of Operations - Northstar Robotics | LinkedIn');
  assert.equal(parts.name, 'Ananya Deshpande');
  assert.equal(parts.title, 'Director of Operations');
  assert.equal(parts.company, 'Northstar Robotics');
});

test('url intake: classification and platform detection', () => {
  assert.equal(classifyInput('https://www.apollo.io/people/x').platform, 'apollo');
  assert.equal(classifyInput('https://www.linkedin.com/in/jane').platform, 'linkedin');
  assert.equal(classifyInput('acme.com').mode, 'url');
  assert.equal(classifyInput('{"a":1}').mode, 'json');
  assert.equal(classifyInput('<div>x</div>').mode, 'html');
  assert.equal(classifyInput('demo://apollo-contacts').fixture, 'apollo-contacts');
  assert.equal(classifyInput('ftp://example.com').mode, 'invalid');
  assert.equal(detectPlatform('https://api.hunter.io/v2/domain-search'), 'hunter');
  assert.equal(detectPlatform('https://random-shop.example/products'), 'website');
});

test('splitPastedItems keeps multi-line JSON blobs intact', () => {
  const text = `demo://apollo-contacts\n{\n  "name": "A",\n  "nested": {"b": 2}\n}\nhttps://example.com/x`;
  const items = splitPastedItems(text);
  assert.equal(items.length, 3);
  assert.equal(items[0], 'demo://apollo-contacts');
  assert.equal(JSON.parse(items[1]).nested.b, 2);
  assert.equal(items[2], 'https://example.com/x');
});

test('JSON schema mapping: aliases identify canonical fields', () => {
  assert.equal(fieldForKey('work_email'), 'email');
  assert.equal(fieldForKey('personLinkedInUrl'), 'linkedin');
  assert.equal(fieldForKey('estimated_num_employees'), 'size');
  assert.equal(fieldForKey('organization_name'), 'company');
  assert.equal(classifyRecord({ first_name: 'A', email: 'a@b.co', title: 'CEO' }), 'person');
  assert.equal(classifyRecord({ importer_name: 'X', hs_code: '0904.11', supplier_name: 'Y' }), 'trade');
});

test('Apollo contacts fixture yields 5 complete leads', async () => {
  const r = await extractForInput('demo://apollo-contacts');
  assert.equal(r.leads.length, 5);
  const priya = r.leads.find((l) => l.name === 'Priya Sharma');
  assert.equal(priya.email, 'priya.sharma@northstarrobotics.com');
  assert.equal(priya.phone, '+919822044112');
  assert.equal(priya.company, 'Northstar Robotics');
  assert.equal(priya.title, 'VP of Supply Chain');
  assert.equal(priya.linkedin, 'https://www.linkedin.com/in/priya-sharma-8a1b2c3d');
  assert.equal(priya.location, 'Pune, Maharashtra, India');
  assert.ok(priya.evidence.length > 8);
  assert.ok(priya.evidence.every((e) => e.method && e.confidence > 0));
  assert.equal(priya.data.custom.company_linkedin, 'https://www.linkedin.com/company/northstar-robotics');
  assert.ok(priya.data.socials.twitter);
});

test('Hunter fixture: people + container org context + confidence evidence', async () => {
  const r = await extractForInput('demo://hunter-domain-search');
  assert.equal(r.leads.length, 3);
  const claire = r.leads.find((l) => l.name === 'Claire Dubois');
  assert.equal(claire.company, 'Cloudpeak Media');
  assert.equal(claire.location, 'Paris, France');
  assert.ok(claire.evidence.some((e) => e.field === 'email' && e.method.startsWith('json')));
  const generic = r.leads.find((l) => l.email === 'hello@cloudpeakmedia.com');
  assert.equal(generic.data.email_type, 'role');
});

test('Snov, Lusha and Prospeo fixtures map nested shapes', async () => {
  const snov = await extractForInput('demo://snov-domain-emails');
  assert.equal(snov.leads.length, 3);
  assert.equal(snov.leads[0].company, 'Greenfield AgriTech');

  const lusha = await extractForInput('demo://lusha-contacts');
  assert.equal(lusha.leads.length, 2);
  const thomas = lusha.leads.find((l) => l.name === 'Thomas Berger');
  assert.equal(thomas.phone, '+4915123456789'); // mobile preferred over work line
  assert.equal(thomas.data.custom.company_size, '201-500');

  const prospeo = await extractForInput('demo://prospeo-search');
  assert.equal(prospeo.leads.length, 2);
  const lucas = prospeo.leads.find((l) => l.name === 'Lucas Fernandes');
  assert.equal(lucas.company, 'Aurora Equipment');
  assert.equal(lucas.location, 'Sao Paulo, SP, Brazil');
  assert.ok(lucas.data.technologies.includes('Salesforce'), 'company technologies attach to the person lead');
  assert.equal(lucas.data.custom.company_size, '501-1000');
});

test('Outscraper places: nested arrays flattened to one lead per place', async () => {
  const r = await extractForInput('demo://outscraper-places');
  assert.equal(r.leads.length, 2);
  const bistro = r.leads.find((l) => l.name === 'Saffron & Sage Bistro');
  assert.equal(bistro.email, 'hello@saffronandsage.in');
  assert.equal(bistro.phone, '+912041007788');
  assert.equal(bistro.data.custom.rating, '4.6');
  assert.equal(bistro.data.custom.reviews_count, '1284');
  assert.ok(bistro.data.socials.instagram);
});

test('lead gate: trade rows without any contact channel are dropped, rows with contact are kept and remain distinct', async () => {
  const volza = await extractForInput('demo://volza-shipments');
  // 4 shipment rows: row 0 (exporter email/website/phone) and row 2 (importer website) pass;
  // rows 1 and 3 carry only company + address and are dropped.
  assert.equal(volza.leads.length, 2);
  assert.equal(volza.dropped.length, 2);
  assert.ok(volza.dropped.every((d) => d.drop_reason === 'no_contact_channel'));
  assert.deepEqual(volza.dropped.map((d) => d.company).sort(), ['Meridian Textiles Pvt Ltd', 'Suryodaya Garments LLP']);
  const first = volza.leads.find((l) => l.data.custom.shipment_value === '$48,600');
  assert.ok(first);
  assert.equal(first.company, 'Meridian Textiles Pvt Ltd');
  assert.equal(first.email, 'exports@loomtech.cn');
  assert.equal(first.company_domain, 'loomtech.cn');
  assert.equal(first.data.custom.hs_code, '5407.52');
  assert.equal(first.data.custom.trade_partner, 'Zhejiang Loomtech Co. Ltd');
  assert.equal(first.data.custom.port, 'Ningbo');
  const second = volza.leads.find((l) => l.company === 'Deccan Apparel Exports');
  assert.ok(second);
  assert.equal(second.company_domain, 'deccanapparel.com');

  const db = await extractForInput('demo://dollarbusiness-trade');
  assert.equal(db.leads.length, 1);
  assert.equal(db.leads[0].company, 'Kaveri Spice Traders');
  assert.equal(db.leads[0].email, 'farhan@kaverispice.in');
  assert.equal(db.leads[0].data.custom.trade_partner, 'Saigon Spice Export JSC');
  assert.equal(db.dropped.length, 1);
  assert.equal(db.dropped[0].company, 'Nordic Roasters AB');
});

test('lead gate: company + address only (no email/phone/website/social) is rejected with a clear reason', async () => {
  const payload = JSON.stringify({
    shipments: [
      { importer: 'Ghost Traders Pvt Ltd', importer_address: '12 Some Road, Pune, India', hs_code: '1006.30', value_usd: '$20,000' },
    ],
  });
  await assert.rejects(() => extractForInput(payload), (err) => {
    assert.equal(err.code, 'no_contact_data');
    assert.match(err.message, /email, phone, website or social/i);
    assert.match(err.message, /Ghost Traders/);
    return true;
  });

  // Same row with a website passes
  const withSite = JSON.stringify({
    shipments: [
      { importer: 'Ghost Traders Pvt Ltd', importer_address: '12 Some Road, Pune, India', importer_website: 'https://ghosttraders.in', hs_code: '1006.30' },
    ],
  });
  const ok = await extractForInput(withSite);
  assert.equal(ok.leads.length, 1);
  assert.equal(ok.leads[0].company_domain, 'ghosttraders.in');

  // A bare person record with name + title but no channel is dropped
  const personNoContact = JSON.stringify([{ name: 'Jane Doe', job_title: 'Procurement Manager', company_name: 'Acme Imports' }]);
  await assert.rejects(() => extractForInput(personNoContact), (err) => err.code === 'no_contact_data');

  // Social profile alone counts as a channel
  const socialOnly = JSON.stringify([{ name: 'Jane Doe', company_name: 'Acme Imports', linkedin_url: 'https://www.linkedin.com/in/jane-doe-acme' }]);
  const socialOk = await extractForInput(socialOnly);
  assert.equal(socialOk.leads.length, 1);
  assert.equal(socialOk.leads[0].linkedin, 'https://www.linkedin.com/in/jane-doe-acme');
});

test('LinkedIn profile HTML: JSON-LD + visible text merged into one lead', async () => {
  const r = await extractForInput('demo://linkedin-profile');
  assert.equal(r.leads.length, 1);
  const l = r.leads[0];
  assert.equal(l.name, 'Ananya Deshpande');
  assert.equal(l.title, 'Director of Operations');
  assert.equal(l.company, 'Northstar Robotics');
  assert.equal(l.email, 'ananya.d@northstarrobotics.com');
  assert.equal(l.phone, '+912067124412');
  assert.equal(l.linkedin, 'https://www.linkedin.com/in/ananya-deshpande-ops');
  assert.ok(l.location.startsWith('Pune'));
  assert.equal(l.data.socials.twitter, 'https://x.com/ananya_ops');
  assert.ok(l.data.socials.github);
  assert.ok(l.data.education.length >= 2);
  assert.ok(l.evidence.some((e) => e.method === 'html:mailto'));
  assert.ok(l.evidence.some((e) => e.locator && e.locator.startsWith('jsonld')));
});

test('LinkedIn company page + Crunchbase + ZoomInfo + RocketReach', async () => {
  const co = await extractForInput('demo://linkedin-company');
  assert.equal(co.leads.length, 1);
  assert.equal(co.leads[0].company, 'Northstar Robotics');
  assert.equal(co.leads[0].company_domain, 'northstarrobotics.com');
  assert.equal(co.leads[0].email, 'info@northstarrobotics.com');
  assert.ok(co.leads[0].data.socials.youtube);
  assert.equal(co.leads[0].data.custom.company_size, '480');

  const cb = await extractForInput('demo://crunchbase-company');
  assert.equal(cb.leads[0].company, 'Kestrel Analytics');
  assert.equal(cb.leads[0].title, null, 'tagline is not mistaken for a job title');
  assert.equal(cb.leads[0].data.custom.founded, '2017');

  const zi = await extractForInput('demo://zoominfo-profile');
  assert.equal(zi.leads[0].name, 'Thomas Berger');
  assert.equal(zi.leads[0].company, 'Kestrel Analytics');
  assert.equal(zi.leads[0].email, 't.berger@kestrelanalytics.com');

  const rr = await extractForInput('demo://rocketreach-profile');
  assert.equal(rr.leads[0].name, 'Aisha Bello');
  assert.equal(rr.leads[0].phone, '+23412714400');
});

test('GitHub profile: handle + email + socials without placeholder handles', async () => {
  const r = await extractForInput('demo://github-profile');
  assert.equal(r.leads.length, 1);
  const l = r.leads[0];
  assert.equal(l.name, 'Rohan Mehta');
  assert.equal(l.email, 'rohan.mehta@vertexfinancial.io');
  assert.equal(l.company, 'Vertex Financial');
  assert.ok(l.data.socials.github && l.data.socials.twitter && l.data.socials.linkedin);
  assert.ok(l.data.socials.twitter.includes('/rohan_builds'));
});

test('Company website: crawls contact/about/team and splits people from org', async () => {
  const r = await extractForInput('demo://company-website');
  assert.ok(r.meta.pages.length >= 3, 'crawled multiple pages');
  const people = r.leads.filter((l) => l.name);
  assert.equal(people.length, 4, 'team members extracted as separate leads');
  const ananya = people.find((l) => l.name === 'Ananya Deshpande');
  assert.equal(ananya.title, 'Director of Operations');
  assert.equal(ananya.email, 'ananya.d@northstarrobotics.com');
  assert.equal(ananya.company, 'Northstar Robotics');
  const org = r.leads.find((l) => !l.name && l.email === 'info@northstarrobotics.com');
  assert.ok(org, 'site-level contact lead present');
  assert.equal(org.company_domain, 'northstarrobotics.com');
  assert.ok(org.data.technologies.length === 0 || Array.isArray(org.data.technologies));
});

test('Directory listing: one lead per card; experience/education items ignored', async () => {
  const dir = await extractForInput('demo://directory-listing');
  assert.equal(dir.leads.length, 6);
  const ritu = dir.leads.find((l) => l.name === 'Ritu Malhotra');
  assert.equal(ritu.title, 'Export Manager');
  assert.equal(ritu.company, 'Meridian Textiles Pvt Ltd');
  assert.equal(ritu.email, 'ritu.malhotra@meridiantextiles.in');
  assert.equal(ritu.phone, '+912027000112');
  assert.equal(ritu.linkedin, 'https://www.linkedin.com/in/ritu-malhotra-export');
});

test('CSV and vCard inputs (pasted and file modes)', async () => {
  const csv = await extractForInput('demo://lead-magnet-csv');
  assert.equal(csv.leads.length, 6);
  const kunal = csv.leads.find((l) => l.name === 'Kunal Joshi');
  assert.equal(kunal.email, 'kunal.joshi@deccanapparel.com', 'obfuscated [at]/[dot] decoded');

  const vcf = await extractForInput('demo://vcard-team');
  assert.equal(vcf.leads.length, 3);
  const ananya = vcf.leads.find((l) => l.name === 'Ananya Deshpande');
  assert.equal(ananya.email, 'ananya.d@northstarrobotics.com');
  assert.equal(ananya.linkedin, 'https://www.linkedin.com/in/ananya-deshpande-ops');
  assert.equal(ananya.company, 'Northstar Robotics');
});

test('Embedded dashboard JSON state: leads inside recent_extractions[].leads[]', async () => {
  const r = await extractForInput('demo://platform-dashboard');
  assert.equal(r.leads.length, 2);
  assert.equal(r.leads[0].name, 'Priya Sharma');
  assert.equal(r.leads[0].email, 'priya.sharma@northstarrobotics.com');
});

test('JSON paste with unknown keys still maps via token heuristics', async () => {
  const payload = JSON.stringify([{
    prospectFullName: 'Nadia Hassan',
    currentJobRole: 'Head of Partnerships',
    businessName: 'Atlas EdTech',
    workEmailAddress: 'nadia@atlasedtech.co',
    mobileNo: '+44 7700 900123',
    linkedInUrl: 'linkedin.com/in/nadia-hassan',
    officeCity: 'London', officeCountry: 'United Kingdom',
  }]);
  const r = await extractForInput(payload);
  assert.equal(r.leads.length, 1);
  const l = r.leads[0];
  assert.equal(l.name, 'Nadia Hassan');
  assert.equal(l.title, 'Head of Partnerships');
  assert.equal(l.company, 'Atlas EdTech');
  assert.equal(l.email, 'nadia@atlasedtech.co');
  assert.equal(l.phone, '+447700900123');
  assert.equal(l.linkedin, 'https://www.linkedin.com/in/nadia-hassan');
  assert.equal(l.location, 'London, United Kingdom');
});

test('HTML paste: mailto/tel/social/JSON-LD', async () => {
  const html = `<html><head><script type="application/ld+json">
    {"@type":"Person","name":"Ivan Petrov","jobTitle":"CTO","email":"ivan@petrov.dev","worksFor":{"@type":"Organization","name":"Nimbus Labs"}}
  </script></head><body><a href="mailto:sales@nimbuslabs.io">Email</a><a href="tel:+14155550123">Call</a>
  <a href="https://www.linkedin.com/in/ivan-petrov">LinkedIn</a></body></html>`;
  const r = await extractForInput(html);
  assert.ok(r.leads.length >= 1);
  const ivan = r.leads.find((l) => l.name === 'Ivan Petrov');
  assert.ok(ivan);
  assert.equal(ivan.email, 'ivan@petrov.dev');
  assert.equal(ivan.company, 'Nimbus Labs');
});

test('login page and error API fixtures are not treated as leads', async () => {
  await assert.rejects(() => extractForInput('demo://platform-login'), /login page/i);
  await assert.rejects(() => extractForInput('demo://api-error-signin'), /No lead data/i);
  await assert.rejects(() => extractForInput('demo://sitemap'), /sitemap/i);
});

test('invalid inputs produce clear errors', async () => {
  await assert.rejects(() => extractForInput(''), /Empty input/i);
  await assert.rejects(() => extractForInput('demo://does-not-exist'), /Unknown demo fixture/i);
  await assert.rejects(() => extractForInput('{"broken": '), /could not be parsed/i);
});

test('CSV parser handles quoted newlines and delimiters', () => {
  const rows = parseCsv('a,b\n"x,y","line1\nline2"\n1,"say ""hi"""');
  assert.deepEqual(rows, [['a', 'b'], ['x,y', 'line1\nline2'], ['1', 'say "hi"']]);
  const semi = parseCsv('name;email\nAna;ana@x.io');
  assert.deepEqual(semi[1], ['Ana', 'ana@x.io']);
});

test('CSV extractor maps headers to canonical fields', () => {
  const builders = extractFromCsv('Full Name,Job Title,Company,Email,Phone,LinkedIn\nAna Silva,CTO,Acme,ana@acme.io,+1 415 555 0100,https://linkedin.com/in/ana-silva');
  assert.equal(builders.length, 1);
  const lead = builders[0].build();
  assert.equal(lead.name, 'Ana Silva');
  assert.equal(lead.title, 'CTO');
  assert.equal(lead.email, 'ana@acme.io');
  assert.equal(lead.linkedin, 'https://www.linkedin.com/in/ana-silva');
});

test('vCard extractor handles multiple cards', () => {
  const vcf = ['BEGIN:VCARD', 'FN:One Person', 'EMAIL:one@x.io', 'END:VCARD', 'BEGIN:VCARD', 'FN:Two Person', 'TEL:+14155550100', 'END:VCARD'].join('\n');
  const builders = extractFromVcard(vcf);
  assert.equal(builders.length, 2);
  assert.equal(builders[0].build().email, 'one@x.io');
  assert.equal(builders[1].build().phone, '+14155550100');
});

test('extractFromJson never throws on empty or primitive documents', () => {
  for (const doc of [{}, [], '', 'hello', 42, null]) {
    const res = extractFromJson(doc, { platform: 'api' });
    assert.ok(Array.isArray(res.builders));
  }
});
