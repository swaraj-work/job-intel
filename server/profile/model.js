// The candidate profile: one shape drives sanitising, the empty default, merging and the AI schemas.
// Every field is optional; empty strings, empty lists and null mean "not answered".

const str = (max = 200) => ({ t: 'str', max });
const list = (max = 30, len = 80) => ({ t: 'list', max, len });
const bool = { t: 'bool' };
const oneOf = (...values) => ({ t: 'enum', values });
const obj = (fields) => ({ t: 'obj', fields });
const arr = (item, max) => ({ t: 'arr', item, max });

const EXPERIENCE = obj({
  company: str(120), role: str(120), start: str(20), end: str(20), location: str(80), bullets: list(6, 300),
});
const PROJECT = obj({
  name: str(120), oneLiner: str(240), url: str(300), repo: str(300), stack: list(15, 40), highlights: list(5, 300),
  source: oneOf('', 'manual', 'resume', 'github', 'ai'),
});

export const SHAPE = obj({
  basics: obj({
    name: str(120), headline: str(160), status: oneOf('', 'student', 'graduate', 'working'),
    college: str(160), degree: str(120), graduationYear: str(10), company: str(120), currentRole: str(120),
    city: str(80), openToRelocate: bool,
  }),
  preferences: obj({
    roles: list(12, 80), level: oneOf('', 'internship', 'fresher', '0-2 years', '2+ years'), employmentTypes: list(4, 30),
    locations: list(12, 60), remoteOk: bool, stages: list(6, 30), domains: list(15, 40), startWhen: str(40),
    minPay: str(60), avoid: list(20, 40),
  }),
  skills: obj({ list: list(40, 40), top: list(3, 40), learning: list(10, 40) }),
  experience: arr(EXPERIENCE, 8),
  projects: arr(PROJECT, 10),
  achievements: list(15, 300),
  socials: obj({
    github: str(300), linkedin: str(300), x: str(300), portfolio: str(300), leetcode: str(300), codeforces: str(300), blog: str(300), resume: str(300),
  }),
  story: obj({ whyStartups: str(800), motivation: str(800), tone: oneOf('', 'friendly', 'formal'), extra: str(1500) }),
  notes: arr(obj({ q: str(300), a: str(800) }), 40),
  pitch: str(400),
  aboutMe: str(6000),
});

export const SECTIONS = Object.keys(SHAPE.fields);

function clean(shape, value) {
  switch (shape.t) {
    case 'str': return typeof value === 'string' ? value.trim().slice(0, shape.max) : typeof value === 'number' ? String(value).slice(0, shape.max) : '';
    case 'enum': return shape.values.includes(value) ? value : '';
    case 'bool': return typeof value === 'boolean' ? value : null;
    case 'list': {
      const items = (Array.isArray(value) ? value : typeof value === 'string' ? value.split('\n') : [])
        .filter((v) => typeof v === 'string').map((v) => v.trim().slice(0, shape.len)).filter(Boolean);
      return uniqueBy(items, (v) => v.toLowerCase()).slice(0, shape.max);
    }
    case 'arr': return (Array.isArray(value) ? value : []).map((v) => clean(shape.item, v)).filter((v) => !isEmpty(v)).slice(0, shape.max);
    case 'obj': {
      const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      return Object.fromEntries(Object.entries(shape.fields).map(([key, field]) => [key, clean(field, source[key])]));
    }
    default: throw new Error(`Unknown shape ${shape.t}`);
  }
}

export const emptyProfile = () => clean(SHAPE, {});
export const sanitizeProfile = (value) => clean(SHAPE, value);

export function sanitizeSection(section, value) {
  if (!SHAPE.fields[section]) throw new Error('Unknown profile section');
  return clean(SHAPE.fields[section], value);
}

export function isEmpty(value) {
  if (value == null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.values(value).every(isEmpty);
  return false;
}

function uniqueBy(items, key) {
  const seen = new Set();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const itemKey = {
  experience: (e) => `${e.company}|${e.role}`.toLowerCase().replace(/[^a-z0-9|]/g, ''),
  projects: (p) => p.name.toLowerCase().replace(/[^a-z0-9]/g, ''),
  notes: (n) => n.q.toLowerCase(),
};

// Adds what `incoming` knows without overwriting anything the user already has.
// Lists are unioned, and list items (jobs, projects) are appended only when they are new, so importing
// the same resume twice does not duplicate anything.
export function mergeProfile(base, incoming) {
  const merged = structuredClone(base);
  const filled = [];
  const add = (shape, target, value, key) => {
    if (isEmpty(value)) return false;
    if (shape.t === 'obj') {
      let changed = false;
      for (const [field, sub] of Object.entries(shape.fields)) {
        if (sub.t === 'obj' || sub.t === 'list' || sub.t === 'arr') changed = add(sub, target[field], value[field], field) || changed;
        else if (isEmpty(target[field]) && !isEmpty(value[field])) { target[field] = value[field]; changed = true; }
      }
      return changed;
    }
    if (shape.t === 'list') {
      const before = target.length;
      const union = uniqueBy([...target, ...value], (v) => v.toLowerCase()).slice(0, shape.max);
      target.splice(0, target.length, ...union);
      return target.length !== before;
    }
    if (shape.t === 'arr') {
      const keyOf = itemKey[key] || JSON.stringify;
      const known = new Set(target.map(keyOf));
      const before = target.length;
      for (const item of value) {
        if (known.has(keyOf(item)) || target.length >= shape.max) continue;
        known.add(keyOf(item));
        target.push(item);
      }
      return target.length !== before;
    }
    return false;
  };
  const fresh = sanitizeProfile(incoming);
  for (const section of SECTIONS) {
    const shape = SHAPE.fields[section];
    if (shape.t === 'obj' || shape.t === 'list' || shape.t === 'arr') {
      if (add(shape, merged[section], fresh[section], section)) filled.push(section);
    } else if (isEmpty(merged[section]) && !isEmpty(fresh[section])) {
      merged[section] = fresh[section];
      filled.push(section);
    }
  }
  return { profile: merged, filled };
}

// The scoring and matching code reads `config.candidate`; these are the fields the profile drives.
export function candidateFields(p) {
  const out = {};
  const set = (key, value) => { if (!isEmpty(value)) out[key] = value; };
  set('name', p.basics.name);
  set('targetRoles', p.preferences.roles);
  set('skills', [...new Set([...p.skills.top, ...p.skills.list])]);
  set('experience', { internship: 'Internship', fresher: 'Fresher', '0-2 years': '0-2 years', '2+ years': '2+ years' }[p.preferences.level]);
  const places = [...p.preferences.locations, p.preferences.remoteOk ? 'Remote' : null].filter(Boolean);
  set('location', places.length ? places.join(' / ') : p.basics.city);
  set('portfolioUrl', p.socials.portfolio);
  set('githubUrl', p.socials.github);
  set('linkedinUrl', p.socials.linkedin);
  set('resumeUrl', p.socials.resume);
  set('oneLinerPitch', p.pitch);
  return out;
}

const WEIGHTS = { basics: 10, preferences: 15, skills: 15, experience: 10, projects: 20, achievements: 5, socials: 10, story: 5, pitch: 5, aboutMe: 5 };
export function completeness(p) {
  const score = Object.entries(WEIGHTS).reduce((sum, [section, weight]) => sum + (isEmpty(p[section]) ? 0 : weight), 0);
  return { percent: score, missing: Object.keys(WEIGHTS).filter((section) => isEmpty(p[section])) };
}

// Gemini-style JSON schema for a shape, used to ask the AI for data in exactly this format.
export function aiSchema(shape) {
  switch (shape.t) {
    case 'str': return { type: 'STRING' };
    case 'enum': return { type: 'STRING', enum: shape.values.filter(Boolean), nullable: true };
    case 'bool': return { type: 'BOOLEAN', nullable: true };
    case 'list': return { type: 'ARRAY', items: { type: 'STRING' } };
    case 'arr': return { type: 'ARRAY', items: aiSchema(shape.item) };
    case 'obj': return { type: 'OBJECT', properties: Object.fromEntries(Object.entries(shape.fields).map(([k, v]) => [k, aiSchema(v)])) };
    default: throw new Error(`Unknown shape ${shape.t}`);
  }
}

// A compact plain-text view of everything known, for AI prompts. Empty fields are left out.
export function profileText(p, { exclude = [] } = {}) {
  const prune = (v) => {
    if (Array.isArray(v)) return v.map(prune).filter((x) => !isEmpty(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, prune(x)]).filter(([, x]) => !isEmpty(x)));
    return v;
  };
  const data = prune(Object.fromEntries(Object.entries(p).filter(([k]) => !exclude.includes(k))));
  return JSON.stringify(data, null, 1).slice(0, 12_000);
}

// The project whose stack overlaps most with a company's stack; the first project when nothing overlaps.
export function bestProject(projects, techStack = []) {
  if (!projects?.length) return null;
  const stack = techStack.map((t) => t.toLowerCase());
  const overlap = (p) => p.stack.filter((s) => stack.some((t) => t.includes(s.toLowerCase()) || s.toLowerCase().includes(t))).length;
  return [...projects].sort((a, b) => overlap(b) - overlap(a))[0];
}
