// Builds the site into dist/.
// On Netlify it reads the approved coaches from Airtable (view "Live" of table "Coaches").
// Locally, without AIRTABLE_TOKEN, it uses src/sample-coaches.json so you can preview the site.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = p => path.join(root, 'src', p);
const dist = p => path.join(root, 'dist', p);
const readJson = async p => JSON.parse(await readFile(p, 'utf8'));

let TABLE = 'Coaches'; // if the base has no table by this name, the one table with a "Live" view is used
const VIEW = 'Live';
const onNetlify = process.env.NETLIFY === 'true';
const production = onNetlify && process.env.CONTEXT === 'production';
const warnings = [];
const warn = m => { warnings.push(m); console.warn('WARNING: ' + m); };

const catalog = await readJson(src('catalog.json'));
const config = await readJson(path.join(root, 'site.config.json'));

/* ---------- configuration check ---------- */
const placeholders = [];
(function scan(o, p) {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object') scan(v, p + k + '.');
    else if (typeof v === 'string' && v.includes('TO FILL')) placeholders.push(p + k);
  }
})(config, '');
if (placeholders.length) {
  const msg = 'site.config.json still has TO FILL values: ' + placeholders.join(', ');
  if (production) throw new Error(msg + '. The legal pages would be incomplete, so the production build stops here.');
  warn(msg);
}

/* ---------- Airtable ---------- */
async function airtable(url) {
  if (process.env.AIRTABLE_MOCK_DIR) { // used by the tests only
    const name = url.includes('/meta/') ? 'schema.json' : 'records.json';
    return readJson(path.join(process.env.AIRTABLE_MOCK_DIR, name));
  }
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + process.env.AIRTABLE_TOKEN } });
  if (!res.ok) throw new Error(`Airtable answered ${res.status} for ${url.replace(/\?.*/, '')}: ${await res.text()}`);
  return res.json();
}
async function loadAirtable() {
  const rawBase = (process.env.AIRTABLE_BASE_ID || '').trim();
  if (!rawBase && !process.env.AIRTABLE_MOCK_DIR) throw new Error('AIRTABLE_BASE_ID is not set.');
  // Accept a pasted Airtable address or "app…/tbl…/viw…" path: keep only the base ID.
  const baseMatch = rawBase.match(/app[A-Za-z0-9]{14}/);
  if (rawBase && !baseMatch) throw new Error('AIRTABLE_BASE_ID does not contain an Airtable base ID (it starts with "app", for example appAbC123xyz4567).');
  const base = baseMatch ? baseMatch[0] : rawBase;
  if (rawBase && base !== rawBase) warn('AIRTABLE_BASE_ID contains more than the base ID; using only the part that starts with "app". You can shorten it in Netlify to just that part.');
  let schema = null;
  try { schema = await airtable(`https://api.airtable.com/v0/meta/bases/${base}/tables`); }
  catch (e) { warn('Could not read the base structure (is the schema.bases:read scope on the token?). Option lists fall back to defaults. ' + e.message); }
  if (schema?.tables && !schema.tables.some(t => t.name === TABLE)) {
    const withLive = schema.tables.filter(t => t.views?.some(v => v.name === VIEW));
    if (withLive.length !== 1) throw new Error(`No table named "${TABLE}" in the Airtable base, and no single table with a "${VIEW}" view to use instead. Tables found: ${schema.tables.map(t => `"${t.name}"`).join(', ')}. Rename the coaches table to "${TABLE}" in Airtable.`);
    warn(`No table named "${TABLE}" in the Airtable base; using "${withLive[0].name}", the table with a "${VIEW}" view. Rename it to "${TABLE}" in Airtable to silence this warning.`);
    TABLE = withLive[0].name;
  }
  const records = [];
  let offset = '';
  do {
    const q = new URLSearchParams({ view: VIEW, pageSize: '100' });
    if (offset) q.set('offset', offset);
    const page = await airtable(`https://api.airtable.com/v0/${base}/${encodeURIComponent(TABLE)}?${q}`);
    records.push(...page.records);
    offset = page.offset || '';
  } while (offset && !process.env.AIRTABLE_MOCK_DIR);
  return { records, schema };
}

/* ---------- mapping ---------- */
const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const lookup = (map, value, what, coach) => {
  if (value == null || value === '') return undefined;
  const hit = Object.entries(map).find(([k]) => norm(k) === norm(value));
  if (!hit) warn(`${coach}: unknown ${what} "${value}". Check the option's spelling in Airtable.`);
  return hit?.[1];
};
const arr = v => Array.isArray(v) ? v : v == null || v === '' ? [] : [v];
const services = catalog.groups.flatMap(g => g.services);
const svcByName = Object.fromEntries(services.map(s => [s.airtable, s]));
const commitByName = Object.fromEntries(catalog.commitments.map(c => [c.airtable, c.id]));

function mapCoach(rec) {
  const f = rec.fields;
  const name = (f['Name'] || '').trim();
  if (!name) { warn(`Record ${rec.id} has no name and is skipped.`); return null; }
  if (!f['Core commitments']) { warn(`${name} has not ticked Core commitments and is skipped.`); return null; }
  const svc = {};
  for (const label of arr(f['Services'])) {
    const s = lookup(svcByName, label, 'service', name);
    if (!s) continue;
    const entry = {};
    if (s.subField) {
      const subs = arr(f[s.subField]).filter(x => {
        const ok = s.subs.some(y => norm(y) === norm(x));
        if (!ok) warn(`${name}: unknown option "${x}" in ${s.subField}.`);
        return ok;
      }).map(x => s.subs.find(y => norm(y) === norm(x)));
      entry.subs = subs.length ? subs : [...s.subs]; // nothing ticked: covers every format
    }
    if (s.langField) {
      entry.langs = arr(f[s.langField]);
      if (!entry.langs.length) warn(`${name} offers ${s.label} but ticked no language for it.`);
    }
    svc[s.id] = entry;
  }
  if (!Object.keys(svc).length) warn(`${name} covers no known service and will never be matched.`);
  if (!(f['AI safety background'] || '').trim()) warn(`${name} has no AI safety background filled in.`);
  const num = (v, d) => Number.isFinite(+v) && v !== '' && v != null ? Math.max(0, Math.round(+v)) : d;
  const progs = arr(f['Programs required']), reads = arr(f['Readings required']);
  const hours = num(f['Minimum hours on AI safety'], 0);
  const orgs = arr(f['Affiliation required']).map(x => lookup(catalog.orgTypes, x, 'organisation type', name)).filter(Boolean);
  const pricing = lookup(catalog.pricing, f['Pricing'], 'pricing', name) || 'ask';
  return {
    id: rec.id,
    name,
    bio: (f['Bio'] || '').trim(),
    background: (f['AI safety background'] || '').trim(),
    langs: arr(f['Coaching languages']),
    website: /^https?:\/\//i.test(f['Website'] || '') ? f['Website'] : '',
    price: { type: pricing, text: pricing === 'free' ? '' : (f['Pricing details'] || '').trim() },
    svc,
    req: {
      adult: !!f['Requires 18+'],
      km: norm(f['Knowledge conditions']) === 'all' ? 'all' : 'any',
      prog: { on: progs.length > 0, n: Math.max(1, num(f['Minimum programs'], 1)), list: progs },
      read: { on: reads.length > 0, n: Math.max(1, num(f['Minimum readings'], 1)), list: reads },
      hours: { on: hours > 0, min: hours },
      org: { on: orgs.length > 0, types: orgs, vol: !norm(f['Volunteers count']).startsWith('no') },
      excl: lookup(catalog.exclude, f['Exclude'] || 'No restriction', 'exclusion', name) || 'none',
      pledge: { on: arr(f['Pledges accepted']).length > 0, list: arr(f['Pledges accepted']) },
      views: !!f['Reads views first']
    },
    com: arr(f['Additional commitments']).map(x => lookup(commitByName, x, 'commitment', name)).filter(Boolean)
  };
}

function optionLists(schema, coaches) {
  const lists = structuredClone(catalog.defaultLists);
  const table = schema?.tables?.find(t => t.name === TABLE);
  if (schema && !table) warn(`No table named "${TABLE}" in the base structure.`);
  const choices = name => table?.fields?.find(x => x.name === name)?.options?.choices?.map(c => c.name);
  for (const [key, field] of Object.entries(catalog.listFields)) {
    const c = choices(field);
    if (c?.length) lists[key] = c;
  }
  const accent = choices('Accent languages');
  if (accent?.length) lists.languages = [...new Set([...lists.languages, ...accent])];
  // whatever a coach uses must be answerable by clients
  for (const c of coaches) {
    lists.programs = [...new Set([...lists.programs, ...c.req.prog.list])];
    lists.readings = [...new Set([...lists.readings, ...c.req.read.list])];
    lists.pledges = [...new Set([...lists.pledges, ...c.req.pledge.list])];
    lists.languages = [...new Set([...lists.languages, ...c.langs, ...(c.svc.accent?.langs || [])])];
  }
  if (table) {
    const names = new Set(table.fields.map(x => x.name));
    const expected = ['Name', 'Bio', 'AI safety background', 'Coaching languages', 'Website', 'Pricing', 'Pricing details', 'Services', 'Requires 18+',
      'Programs required', 'Minimum programs', 'Readings required', 'Minimum readings', 'Minimum hours on AI safety',
      'Knowledge conditions', 'Affiliation required', 'Volunteers count', 'Exclude', 'Pledges accepted', 'Reads views first',
      'Core commitments', 'Additional commitments', 'Approved', ...services.flatMap(s => [s.subField, s.langField]).filter(Boolean)];
    const missing = [...new Set(expected)].filter(n => !names.has(n));
    if (missing.length) warn('Fields not found in Airtable (check their exact names): ' + missing.join(', '));
  }
  return lists;
}

/* ---------- build ---------- */
let coaches, lists, sample = false;
if (process.env.AIRTABLE_TOKEN || process.env.AIRTABLE_MOCK_DIR) {
  const { records, schema } = await loadAirtable();
  coaches = records.map(mapCoach).filter(Boolean);
  lists = optionLists(schema, coaches);
  console.log(`Read ${records.length} record(s) from the "${VIEW}" view; ${coaches.length} coach(es) published.`);
} else {
  if (onNetlify) throw new Error('AIRTABLE_TOKEN is not set in Netlify. Add it under Project configuration > Environment variables.');
  coaches = await readJson(src('sample-coaches.json'));
  lists = optionLists(null, coaches);
  sample = true;
  console.log('No AIRTABLE_TOKEN: building with the fictional sample coaches.');
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fill = (html, extra = {}) => {
  const vars = { ...flat(config), ...extra };
  return html.replace(/\{\{([\w.]+)\}\}/g, (_, k) => {
    if (!(k in vars)) throw new Error(`Template uses {{${k}}}, which is not in site.config.json.`);
    return esc(vars[k]);
  });
};
function flat(o, p = '', out = {}) {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, p + k + '.', out); else out[p + k] = v;
  }
  return out;
}

const data = { catalog, lists, coaches, sample, config: { siteName: config.siteName, operatorFirstName: config.operator.displayName, coachFormUrl: config.coachFormUrl, contactEmail: config.operator.email } };
const json = JSON.stringify(data).replace(/</g, '\\u003c');
const today = new Date();
const updated = today.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });

await rm(path.join(root, 'dist'), { recursive: true, force: true });
await mkdir(path.join(root, 'dist'), { recursive: true });
const index = fill(await readFile(src('index.html'), 'utf8'), { updated }).replace('/*__DATA__*/null', json);
await writeFile(dist('index.html'), index);
for (const page of ['privacy.html', 'legal.html']) {
  await writeFile(dist(page), fill(await readFile(src(page), 'utf8'), { updated }));
}
await writeFile(dist('robots.txt'), 'User-agent: *\nAllow: /\n');
console.log(`Built dist/ with ${coaches.length} coach(es)${warnings.length ? `, ${warnings.length} warning(s) above` : ''}.`);
