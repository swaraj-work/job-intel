// Onboarding wizard and Profile page. Both edit the same profile through one form builder:
// each step lists its fields, and the same definitions render the wizard, the review step and the editors.
import { $, $$, esc, api, toast, ago } from './lib.js';

// ---------- field definitions ----------
const OPTIONS = {
  roles: ['AI Engineer', 'Backend Engineer', 'Full Stack Developer', 'Frontend Engineer', 'Software Engineer', 'SDE I', 'Software Engineering Intern', 'ML Engineer', 'DevOps Engineer', 'Mobile Developer'],
  locations: ['Bengaluru', 'Hyderabad', 'Pune', 'Mumbai', 'Delhi NCR', 'Chennai', 'Remote'],
  employmentTypes: ['Internship', 'Full-time', 'Contract'],
  stages: ['Pre-seed / Seed', 'Series A', 'Series B+', 'YC-backed', 'Any stage'],
  domains: ['AI / LLMs', 'Developer tools', 'Fintech', 'SaaS', 'Healthtech', 'Edtech', 'E-commerce', 'Climate', 'Gaming', 'Consumer apps'],
  skills: ['JavaScript', 'TypeScript', 'Python', 'Java', 'Go', 'C++', 'React', 'Next.js', 'Node.js', 'FastAPI', 'Django', 'PostgreSQL', 'MongoDB', 'Redis', 'Docker', 'AWS', 'LLMs', 'LangChain', 'Machine Learning'],
};

const text = (key, label, placeholder = '', extra = {}) => ({ key, label, type: 'text', placeholder, ...extra });
const area = (key, label, placeholder = '', extra = {}) => ({ key, label, type: 'textarea', placeholder, ...extra });

const STEPS = [
  { id: 'ai', title: 'Connect your AI', intro: 'Your own Groq or Gemini key lets JobIntel read your resume, polish your answers and write your emails. It is stored encrypted and used only for your account. You can skip this and add it later in Profile.' },
  { id: 'start', title: 'Start with what you have', intro: 'Upload a resume or your LinkedIn PDF, or write a few lines about yourself. We fill in the next steps from it, and you confirm.' },
  {
    id: 'basics', section: 'basics', title: 'About you', polish: true,
    fields: [
      text('name', 'Your name', 'Asha Rao'),
      text('headline', 'One-line headline', 'Final-year CS student building AI tools', { full: true }),
      { key: 'status', label: 'Right now I am', type: 'select', options: [['', 'Choose…'], ['student', 'A student'], ['graduate', 'A recent graduate'], ['working', 'Working']] },
      text('city', 'City', 'Bengaluru'),
      text('college', 'College', 'IIT Example'),
      text('degree', 'Degree', 'B.Tech Computer Science'),
      text('graduationYear', 'Graduation year', '2026'),
      text('company', 'Current company (if working)', ''),
      text('currentRole', 'Current role (if working)', ''),
      { key: 'openToRelocate', label: 'Open to relocating?', type: 'yesno' },
    ],
  },
  {
    id: 'preferences', section: 'preferences', title: 'What are you looking for?',
    fields: [
      { key: 'roles', label: 'Roles', type: 'chips', options: OPTIONS.roles, full: true },
      { key: 'level', label: 'Level', type: 'select', options: [['', 'Choose…'], ['internship', 'Internship'], ['fresher', 'Fresher'], ['0-2 years', '0–2 years'], ['2+ years', '2+ years']] },
      { key: 'remoteOk', label: 'Remote is fine?', type: 'yesno' },
      { key: 'employmentTypes', label: 'Type', type: 'chips', options: OPTIONS.employmentTypes, full: true },
      { key: 'locations', label: 'Locations', type: 'chips', options: OPTIONS.locations, full: true },
      { key: 'stages', label: 'Company stage', type: 'chips', options: OPTIONS.stages, full: true },
      { key: 'domains', label: 'Domains you like', type: 'chips', options: OPTIONS.domains, full: true },
      text('startWhen', 'Can start', 'Immediately / June 2026'),
      text('minPay', 'Minimum stipend or salary', '₹30k/month or ₹8 LPA'),
      { key: 'avoid', label: 'Avoid (companies, tech or domains)', type: 'chips', options: [], full: true },
    ],
  },
  {
    id: 'skills', section: 'skills', title: 'Your skills', polish: true,
    fields: [
      { key: 'list', label: 'Skills', type: 'chips', options: OPTIONS.skills, full: true },
      { key: 'top', label: 'Your strongest 3 (used in emails)', type: 'chips', options: [], max: 3, full: true, hint: 'Type a skill and press Enter.' },
      { key: 'learning', label: 'Currently learning', type: 'chips', options: [], full: true },
    ],
  },
  {
    id: 'experience', section: 'experience', title: 'Experience', polish: true, intro: 'Internships, jobs, freelance work or research. Rough notes are fine: the AI rewrites them as clear bullet points.',
    repeat: { noun: 'role', fields: [text('company', 'Company'), text('role', 'Role'), text('start', 'From', 'Jun 2025'), text('end', 'To', 'Present'), area('bullets', 'What you did (one point per line)', 'Built the payments API in Node.js…', { lines: true, full: true })] },
  },
  {
    id: 'projects', section: 'projects', title: 'Projects', polish: true, intro: 'Your strongest proof. Each email mentions the project closest to that startup’s stack.',
    repeat: { noun: 'project', fields: [text('name', 'Name'), text('url', 'Live link or demo', 'https://…'), text('oneLiner', 'What it does', 'A tool that…', { full: true }), text('repo', 'Code', 'https://github.com/…'), { key: 'stack', label: 'Stack', type: 'chips', options: [] }, area('highlights', 'Highlights: results, users, hard parts (one per line)', '', { lines: true, full: true })] },
  },
  {
    id: 'achievements', section: 'achievements', title: 'Achievements', polish: true, intro: 'Hackathons, competitive programming ratings, open source, papers, awards. One per line.',
    fields: [area('', 'Achievements', 'Won Smart India Hackathon 2025\nCodeforces Expert (1650)', { lines: true, full: true, rows: 6 })],
  },
  {
    id: 'socials', section: 'socials', title: 'Your links', intro: 'We read what each site makes public: GitHub repositories, your portfolio, your X bio, Codeforces rating. LinkedIn and LeetCode need a sign-in, so they are kept as links.',
    fields: [text('github', 'GitHub', 'https://github.com/you'), text('linkedin', 'LinkedIn', 'https://linkedin.com/in/you'), text('portfolio', 'Portfolio', 'https://you.dev'), text('x', 'X', 'https://x.com/you'), text('blog', 'Blog', 'https://…'), text('leetcode', 'LeetCode', 'https://leetcode.com/u/you'), text('codeforces', 'Codeforces', 'https://codeforces.com/profile/you'), text('resume', 'Resume link', 'https://…')],
  },
  {
    id: 'story', section: 'story', title: 'Your story and pitch',
    fields: [
      area('whyStartups', 'Why do you want to work at a startup?', 'I like owning features end to end…', { full: true }),
      area('motivation', 'What kind of problems excite you?', '', { full: true }),
      { key: 'tone', label: 'Email tone', type: 'select', options: [['friendly', 'Friendly'], ['formal', 'Formal']] },
      area('extra', 'Anything else the AI should know about you?', '', { full: true }),
    ],
  },
];
const DONE = STEPS.length;

// ---------- form builder ----------
function fieldHtml(f, value, path) {
  const id = `f-${path}`.replace(/[^\w-]/g, '-');
  const label = `<label for="${id}">${esc(f.label)}</label>`;
  const wrap = (inner) => `<div class="pf-field${f.full ? ' full' : ''}" data-field="${esc(f.key)}">${label}${inner}${f.hint ? `<small class="muted">${esc(f.hint)}</small>` : ''}</div>`;
  switch (f.type) {
    case 'textarea': {
      const v = f.lines ? (value || []).join('\n') : value || '';
      return wrap(`<textarea class="input pf-area" id="${id}" rows="${f.rows || 3}" placeholder="${esc(f.placeholder)}">${esc(v)}</textarea>`);
    }
    case 'select':
      return wrap(`<select class="input" id="${id}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${v === (value || '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`);
    case 'yesno':
      return wrap(`<select class="input" id="${id}">${[['', 'Not sure'], ['yes', 'Yes'], ['no', 'No']].map(([v, l]) => `<option value="${v}" ${(value === true ? 'yes' : value === false ? 'no' : '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`);
    case 'chips': {
      const selected = value || [];
      const all = [...new Set([...f.options, ...selected])];
      return wrap(`<div class="chips" data-max="${f.max || ''}" role="group" aria-label="${esc(f.label)}">${all.map((o) => chipHtml(o, selected.includes(o))).join('')}<input class="chip-add" id="${id}" placeholder="Add…" aria-label="Add to ${esc(f.label)}"></div>`);
    }
    default:
      return wrap(`<input class="input" id="${id}" value="${esc(value || '')}" placeholder="${esc(f.placeholder)}">`);
  }
}
const chipHtml = (label, on) => `<button type="button" class="chip${on ? ' on' : ''}" aria-pressed="${on}">${esc(label)}</button>`;

function readField(el, f) {
  switch (f.type) {
    case 'textarea': {
      const v = $('textarea', el).value;
      return f.lines ? v.split('\n').map((x) => x.trim()).filter(Boolean) : v.trim();
    }
    case 'yesno': return { yes: true, no: false }[$('select', el).value] ?? null;
    case 'select': return $('select', el).value;
    case 'chips': return $$('.chip.on', el).map((c) => c.textContent);
    default: return $('input', el).value.trim();
  }
}

function formHtml(step, value) {
  if (step.repeat) {
    const items = value?.length ? value : [{}];
    return `<div class="pf-repeat">${items.map((item, i) => `<div class="pf-item" data-item>
        <div class="pf-item-head"><b>${esc(step.repeat.noun[0].toUpperCase() + step.repeat.noun.slice(1))} ${i + 1}</b><button type="button" class="link-btn" data-remove>Remove</button></div>
        <div class="pf-grid">${step.repeat.fields.map((f) => fieldHtml(f, item[f.key], `${step.id}-${i}-${f.key}`)).join('')}</div></div>`).join('')}
      <button type="button" class="btn small" data-add>Add another ${esc(step.repeat.noun)}</button></div>`;
  }
  // A step with one unnamed field edits the whole section value (e.g. achievements).
  if (step.fields.length === 1 && !step.fields[0].key) return `<div class="pf-grid">${fieldHtml(step.fields[0], value, step.id)}</div>`;
  return `<div class="pf-grid">${step.fields.map((f) => fieldHtml(f, value?.[f.key], `${step.id}-${f.key}`)).join('')}</div>`;
}

function readForm(step, root) {
  if (step.repeat) {
    return $$('[data-item]', root).map((item) => Object.fromEntries(step.repeat.fields.map((f) => [f.key, readField($(`[data-field="${f.key}"]`, item), f)])));
  }
  if (step.fields.length === 1 && !step.fields[0].key) return readField($('[data-field=""]', root), step.fields[0]);
  return Object.fromEntries(step.fields.map((f) => [f.key, readField($(`[data-field="${f.key}"]`, root), f)]));
}

const isEmpty = (v) => v == null || v === '' || (Array.isArray(v) ? v.every(isEmpty) : typeof v === 'object' && Object.values(v).every(isEmpty));

// Chip toggling, custom chips and repeat add/remove, bound once per rendered form.
function bindForm(step, root, getValue) {
  root.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip) {
      const group = chip.closest('.chips');
      const max = Number(group.dataset.max) || Infinity;
      if (!chip.classList.contains('on') && $$('.chip.on', group).length >= max) return toast(`Pick up to ${max}`);
      chip.classList.toggle('on');
      chip.setAttribute('aria-pressed', chip.classList.contains('on'));
      return;
    }
    if (e.target.closest('[data-add]')) {
      const value = getValue();
      value.push({});
      root.querySelector('.pf-form').innerHTML = formHtml(step, value);
    }
    const remove = e.target.closest('[data-remove]');
    if (remove) {
      const items = $$('[data-item]', root);
      const value = getValue().filter((_, i) => items[i] !== remove.closest('[data-item]'));
      root.querySelector('.pf-form').innerHTML = formHtml(step, value);
    }
  });
  root.addEventListener('keydown', (e) => {
    if (!e.target.classList.contains('chip-add') || e.key !== 'Enter') return;
    e.preventDefault();
    const label = e.target.value.trim();
    if (!label) return;
    const group = e.target.closest('.chips');
    const existing = $$('.chip', group).find((c) => c.textContent.toLowerCase() === label.toLowerCase());
    if (existing) existing.classList.add('on');
    else e.target.insertAdjacentHTML('beforebegin', chipHtml(label, true));
    e.target.value = '';
  });
}

// ---------- AI key panel (wizard step 1 and Profile page) ----------
const KEY_HELP = {
  groq: ['Groq', 'https://console.groq.com/keys', ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile']],
  gemini: ['Gemini', 'https://aistudio.google.com/apikey', ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite']],
};

function aiPanelHtml(ai) {
  const p = ai.personal;
  const status = p
    ? `<div class="ai-status ok">Using your ${esc(KEY_HELP[p.provider]?.[0] || p.provider)} key ••••${esc(p.last4)} · ${esc(p.model)}${p.readable ? '' : ' · <b>cannot be read, save it again</b>'} <button type="button" class="link-btn" data-ai-remove>Remove</button></div>`
    : ai.server ? `<div class="ai-status">Using the server’s ${esc(KEY_HELP[ai.server.provider]?.[0])} key. Add your own to use your quota.</div>`
      : '<div class="ai-status warn">No AI key yet: imports, polishing and AI emails are off.</div>';
  const provider = p?.provider || 'groq';
  return `${status}
    <div class="pf-grid ai-form">
      <div class="pf-field"><label for="aiProvider">Provider</label><select class="input" id="aiProvider">${Object.entries(KEY_HELP).map(([id, [label]]) => `<option value="${id}" ${id === provider ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
      <div class="pf-field"><label for="aiModel">Model</label><input class="input" id="aiModel" list="aiModels" placeholder="${esc(ai.providers.find((x) => x.id === provider)?.defaultModel || '')}"><datalist id="aiModels"></datalist></div>
      <div class="pf-field full"><label for="aiKey">API key</label><input class="input" id="aiKey" type="password" autocomplete="off" spellcheck="false" placeholder="${p ? 'Paste a new key to replace the saved one' : 'Paste your key'}"><small class="muted" id="aiKeyHelp"></small></div>
    </div>
    <div class="row-end"><button type="button" class="btn primary" data-ai-save>Save and test</button></div>`;
}

function bindAiPanel(root, ai, onChange) {
  const sync = () => {
    const [label, url, models] = KEY_HELP[$('#aiProvider', root).value];
    $('#aiModels', root).innerHTML = models.map((m) => `<option value="${esc(m)}">`).join('');
    $('#aiModel', root).placeholder = ai.providers.find((x) => x.id === $('#aiProvider', root).value)?.defaultModel || '';
    $('#aiKeyHelp', root).innerHTML = `Get a free key at <a class="link" href="${url}" target="_blank" rel="noopener">${label}</a>.`;
  };
  $('#aiProvider', root).onchange = sync;
  sync();
  $('[data-ai-save]', root).onclick = async ({ currentTarget }) => {
    const key = $('#aiKey', root).value.trim();
    if (!key) return toast('Paste your API key first');
    currentTarget.disabled = true;
    currentTarget.textContent = 'Testing…';
    try {
      const view = await api('/profile/ai-key', { method: 'PUT', body: { provider: $('#aiProvider', root).value, key, model: $('#aiModel', root).value.trim() } });
      toast('AI key works and is saved.');
      onChange(view);
    } catch (error) {
      toast(error.message);
      currentTarget.disabled = false;
      currentTarget.textContent = 'Save and test';
    }
  };
  const remove = $('[data-ai-remove]', root);
  if (remove) remove.onclick = async () => {
    if (!confirm('Remove your saved AI key?')) return;
    onChange(await api('/profile/ai-key', { method: 'DELETE' }));
  };
}

// ---------- wizard ----------
const ob = { open: false, step: 0, mode: 'wizard', view: null, review: null, docs: null, sample: null, startTab: 'resume' };

export async function initProfile() {
  try {
    const view = await api('/profile');
    if (!view.onboarding.completedAt && !view.onboarding.dismissedAt) openOnboarding({ view, step: view.onboarding.step });
  } catch { /* signed out or offline: nothing to show */ }
}

export async function openOnboarding({ view, step = 0, mode = 'wizard' } = {}) {
  ob.view = view || await api('/profile');
  ob.mode = mode;
  ob.open = true;
  ob.review = null;
  ob.docs = null;
  go(Math.min(step, DONE));
  $('#onboarding').hidden = false;
  document.body.classList.add('ob-open');
}

function closeOnboarding() {
  ob.open = false;
  $('#onboarding').hidden = true;
  document.body.classList.remove('ob-open');
  if (location.hash === '#config') loadProfilePage();
}

function go(step) {
  ob.step = step;
  ob.review = null;
  if (ob.mode === 'wizard') api('/profile/onboarding', { method: 'PUT', body: { step } }).catch(() => {});
  render();
}

const sectionValue = (step) => ob.view.profile[step.section];

function render() {
  const root = $('#onboarding');
  const step = STEPS[ob.step];
  const wizard = ob.mode === 'wizard';
  const pct = Math.round((ob.step / DONE) * 100);
  root.innerHTML = `<div class="ob-shell" role="dialog" aria-modal="true" aria-labelledby="obTitle">
    <header class="ob-top">
      <span class="ob-brand">JobIntel</span>
      ${wizard ? `<div class="ob-progress" aria-label="Setup progress"><i style="width:${pct}%"></i></div><span class="muted small">${ob.step < DONE ? `Step ${ob.step + 1} of ${DONE}` : 'Done'}</span>` : '<span class="spacer"></span>'}
      <button type="button" class="btn ghost small" data-close>${wizard ? 'Skip setup' : 'Close'}</button>
    </header>
    <main class="ob-card">${step ? stepHtml(step) : doneHtml()}</main>
  </div>`;
  bindStep(root, step);
  $('[data-close]', root).onclick = async () => {
    if (wizard && ob.step < DONE) await api('/profile/onboarding', { method: 'PUT', body: { dismissed: true } }).catch(() => {});
    closeOnboarding();
  };
  const focus = $('.ob-card input:not([type=file]), .ob-card textarea, .ob-card select', root);
  if (focus) focus.focus({ preventScroll: true });
}

function footerHtml({ primary = 'Continue', skip = true, back = true } = {}) {
  const wizard = ob.mode === 'wizard';
  return `<footer class="ob-foot">
    ${wizard && back && ob.step > 0 ? '<button type="button" class="btn ghost" data-back>Back</button>' : ''}
    <span class="spacer"></span>
    ${wizard && skip ? '<button type="button" class="btn ghost" data-skip>Skip this step</button>' : ''}
    <button type="button" class="btn primary" data-next>${wizard ? primary : primary === 'Continue' ? 'Save' : primary}</button>
  </footer>`;
}

function stepHtml(step) {
  const head = `<h1 id="obTitle">${esc(step.title)}</h1>${step.intro ? `<p class="muted">${esc(step.intro)}</p>` : ''}`;
  if (step.id === 'ai') return `${head}<div class="panel">${aiPanelHtml(ob.view.ai)}</div>${footerHtml({ primary: ob.view.ai.available ? 'Continue' : 'Continue without AI', skip: false })}`;
  if (step.id === 'start') {
    const tab = ob.startTab;
    return `${head}
      <div class="seg ob-tabs" role="tablist">${[['resume', 'Resume PDF'], ['linkedin', 'LinkedIn PDF'], ['intro', 'Write about yourself']].map(([id, l]) => `<button role="tab" aria-selected="${tab === id}" class="${tab === id ? 'on' : ''}" data-tab="${id}">${l}</button>`).join('')}</div>
      <div class="panel">${tab === 'intro'
        ? `<label for="obIntro" class="small muted">Who you are, what you have built, what you want next. Rough notes are fine.</label><textarea class="input pf-area" id="obIntro" rows="8" placeholder="I'm a final-year CS student at … I built … I want a backend or AI internship at an early-stage startup in Bengaluru or remote."></textarea>`
        : `<label class="drop" for="obFile"><input type="file" id="obFile" accept="application/pdf"><b>Choose a PDF</b><span class="muted small" id="obFileName">${tab === 'linkedin' ? 'On LinkedIn: open your profile → More → Save to PDF.' : 'Up to 5 MB. Only the details are kept, not the file.'}</span></label>`}
        ${ob.view.ai.available ? '' : '<p class="small muted">Without an AI key only links and well-known skills are picked up.</p>'}</div>
      ${footerHtml()}`;
  }
  if (step.id === 'socials') {
    return `${head}<div class="panel pf-form">${formHtml(step, sectionValue(step))}</div>
      <div class="row-end"><button type="button" class="btn" data-read>Read my links</button></div>
      <div id="obSources">${sourcesHtml(ob.view.sources)}</div>${footerHtml()}`;
  }
  if (step.id === 'story' && ob.docs) return docsHtml(head);
  if (ob.review) {
    const r = ob.review;
    return `${head}
      <div class="ob-review"><b>Here’s how I understood it.</b> Edit anything before saving.
        <button type="button" class="link-btn" data-toggle-original>${r.showing === 'ai' ? 'Use my original wording' : 'Use the AI version'}</button></div>
      <div class="panel pf-form">${formHtml(step, r.showing === 'ai' ? r.polished : r.original)}</div>
      ${r.questions.length ? `<div class="panel ob-questions"><h3>A few quick questions <span class="muted small">(optional, makes your emails stronger)</span></h3>
        ${r.questions.map((q, i) => `<label for="obQ${i}">${esc(q)}</label><input class="input" id="obQ${i}" data-q="${esc(q)}">`).join('')}</div>` : ''}
      ${footerHtml({ primary: 'Save and continue', skip: false })}`;
  }
  return `${head}<div class="panel pf-form">${formHtml(step, sectionValue(step))}</div>
    ${step.polish && ob.view.ai.available ? '<p class="small muted">On Continue, the AI polishes this and may ask a couple of questions.</p>' : ''}
    ${footerHtml()}`;
}

function sourcesHtml(sources = {}) {
  const rows = Object.entries(sources);
  if (!rows.length) return '';
  const icon = { ok: '✓', link: '🔗', failed: '⚠' };
  return `<div class="panel src-list">${rows.map(([kind, s]) => `<div class="src-row ${esc(s.status)}"><span class="src-icon">${icon[s.status] || ''}</span>
    <div><b>${esc(kind)}</b> <span class="muted small">${s.status === 'ok' ? `read ${ago(s.fetchedAt)}` : ''}</span>
    <div class="small">${esc(s.summary || s.note || '')}</div></div></div>`).join('')}</div>`;
}

function docsHtml(head) {
  const s = ob.sample;
  return `${head}
    <div class="panel"><div class="pf-field full"><label for="obPitch">Your one-line pitch</label><input class="input" id="obPitch" value="${esc(ob.docs.pitch)}"></div>
      <div class="pf-field full"><label for="obAbout">About me: everything the AI knows before writing to a founder</label><textarea class="input pf-area mono" id="obAbout" rows="12">${esc(ob.docs.aboutMe)}</textarea></div></div>
    <div class="panel"><div class="panel-head"><h3>Sample email${s ? ` to ${esc(s.company)}` : ''}</h3><button type="button" class="btn small" data-sample>${s ? 'Write another' : 'Write a sample'}</button></div>
      ${s ? `<div class="sample"><b>${esc(s.subject)}</b><pre>${esc(s.body)}</pre></div>
        <div class="chips">${[['shorter', 'Shorter'], ['casual', 'More casual'], ['formal', 'More formal'], ['project', 'Use another project']].map(([id, l]) => `<button type="button" class="chip" data-adjust="${id}">${l}</button>`).join('')}</div>` : '<p class="muted small">See how JobIntel would write to one of your top matches.</p>'}</div>
    ${footerHtml({ primary: ob.mode === 'wizard' ? 'Finish' : 'Save', skip: false })}`;
}

function doneHtml() {
  const { percent, missing } = ob.view.completeness;
  return `<h1 id="obTitle">You’re set up</h1>
    <p class="muted">Profile ${percent}% complete${missing.length ? `. You can add ${esc(missing.slice(0, 3).join(', '))} later in Profile.` : '.'}</p>
    <div class="ob-progress big"><i style="width:${percent}%"></i></div>
    <footer class="ob-foot"><span class="spacer"></span><a class="btn" href="#config" data-finish>Open profile</a><a class="btn primary" href="#jobs" data-finish>See my matches</a></footer>`;
}

function bindStep(root, step) {
  const card = $('.ob-card', root);
  const back = $('[data-back]', card);
  if (back) back.onclick = () => go(ob.step - 1);
  const skip = $('[data-skip]', card);
  if (skip) skip.onclick = () => go(ob.step + 1);
  $$('[data-finish]', card).forEach((a) => (a.onclick = closeOnboarding));
  if (!step) return;
  const next = $('[data-next]', card);
  const run = (fn) => async () => {
    next.disabled = true;
    const label = next.textContent;
    next.textContent = 'Working…';
    try { await fn(); } catch (error) { toast(error.message); } finally { if (next.isConnected) { next.disabled = false; next.textContent = label; } }
  };
  const advance = () => (ob.mode === 'wizard' ? go(ob.step + 1) : closeOnboarding());

  if (step.id === 'ai') {
    bindAiPanel(card, ob.view.ai, (view) => { ob.view = view; render(); });
    next.onclick = advance;
    return;
  }
  if (step.id === 'start') {
    $$('[data-tab]', card).forEach((b) => (b.onclick = () => { ob.startTab = b.dataset.tab; render(); }));
    const file = $('#obFile', card);
    if (file) file.onchange = () => { $('#obFileName', card).textContent = file.files[0]?.name || ''; };
    next.onclick = run(async () => {
      let result;
      if (file?.files[0]) {
        if (file.files[0].size > 5 * 1024 * 1024) throw new Error('That PDF is larger than 5 MB');
        result = await api(`/profile/resume?kind=${ob.startTab}`, { method: 'POST', raw: file.files[0], type: 'application/pdf' });
      } else if ($('#obIntro', card)?.value.trim()) {
        result = await api('/profile/import', { method: 'POST', body: { text: $('#obIntro', card).value } });
      }
      if (result) {
        ob.view = result;
        toast(result.filled.length ? `Filled in: ${result.filled.join(', ')}. Check each step.` : 'Nothing new found to fill in.');
      }
      advance();
    });
    return;
  }

  const form = $('.pf-form', card);
  if (form) bindForm(step, card, () => readForm(step, form));

  if (step.id === 'socials') {
    $('[data-read]', card).onclick = async ({ currentTarget }) => {
      currentTarget.disabled = true;
      currentTarget.textContent = 'Reading…';
      try {
        ob.view = await api('/profile/socials', { method: 'POST', body: { socials: readForm(step, form) } });
        $('#obSources', card).innerHTML = sourcesHtml(ob.view.sources);
        if (ob.view.filled.length) toast(`Added from your links: ${ob.view.filled.join(', ')}`);
      } catch (error) { toast(error.message); }
      currentTarget.disabled = false;
      currentTarget.textContent = 'Read my links';
    };
  }

  if (step.id === 'story' && ob.docs) {
    const sample = async (adjust) => {
      ob.docs = { pitch: $('#obPitch', card).value, aboutMe: $('#obAbout', card).value };
      try {
        ob.sample = await api('/profile/sample-email', { method: 'POST', body: { adjust, previous: ob.sample } });
        render();
      } catch (error) { toast(error.message); }
    };
    $('[data-sample]', card).onclick = () => sample();
    $$('[data-adjust]', card).forEach((b) => (b.onclick = () => sample(b.dataset.adjust)));
    next.onclick = run(async () => {
      await api('/profile', { method: 'PUT', body: { section: 'pitch', value: $('#obPitch', card).value } });
      ob.view = await api('/profile', { method: 'PUT', body: { section: 'aboutMe', value: $('#obAbout', card).value } });
      if (ob.mode === 'wizard') await api('/profile/onboarding', { method: 'PUT', body: { completed: true } });
      ob.docs = null;
      advance();
    });
    return;
  }

  const toggle = $('[data-toggle-original]', card);
  if (toggle) toggle.onclick = () => { ob.review.showing = ob.review.showing === 'ai' ? 'original' : 'ai'; render(); };

  next.onclick = run(async () => {
    const value = readForm(step, form);
    if (step.id === 'story') {
      if (!ob.view.ai.available) {
        ob.view = await api('/profile', { method: 'PUT', body: { section: 'story', value } });
        if (ob.mode === 'wizard') await api('/profile/onboarding', { method: 'PUT', body: { completed: true } });
        return advance();
      }
      ob.view = await api('/profile/story', { method: 'POST', body: { story: value } });
      ob.docs = { pitch: ob.view.profile.pitch, aboutMe: ob.view.profile.aboutMe };
      ob.sample = null;
      return render();
    }
    if (isEmpty(value) && ob.mode === 'wizard') return advance(); // nothing entered: move on without saving
    if (step.polish && ob.view.ai.available && !ob.review) {
      try {
        const { data, questions } = await api('/profile/polish', { method: 'POST', body: { section: step.section, value } });
        ob.review = { original: value, polished: data, questions, showing: 'ai' };
        return render();
      } catch (error) {
        if (error.code !== 'ai_required') toast(`AI polishing failed, saving as written. ${error.message}`);
      }
    }
    const answers = $$('[data-q]', card).map((input) => ({ q: input.dataset.q, a: input.value.trim() })).filter((x) => x.a);
    ob.view = await api('/profile', { method: 'PUT', body: { section: step.section, value } });
    if (answers.length) ob.view = await api('/profile/answers', { method: 'POST', body: { answers } });
    advance();
  });
}

// ---------- Profile page ----------
const SUMMARY = {
  basics: (v) => v.headline || [v.status, v.college || v.company, v.city].filter(Boolean).join(' · '),
  preferences: (v) => [v.roles.slice(0, 3).join(', '), v.locations.slice(0, 3).join(', ')].filter(Boolean).join(' · '),
  skills: (v) => [...v.top, ...v.list.filter((s) => !v.top.includes(s))].slice(0, 8).join(', '),
  experience: (v) => v.map((e) => [e.role, e.company].filter(Boolean).join(' at ')).join(' · '),
  projects: (v) => v.map((p) => p.name).join(', '),
  achievements: (v) => (v.length ? `${v.length} listed` : ''),
  socials: (v) => Object.entries(v).filter(([, x]) => x).map(([k]) => k).join(', '),
  story: (v) => v.whyStartups,
};

export async function loadProfilePage() {
  const root = $('#profilePage');
  if (!root) return;
  const view = await api('/profile');
  const { percent, missing } = view.completeness;
  const p = view.profile;
  root.innerHTML = `
    <div class="panel"><div class="panel-head"><h3>${percent}% complete</h3><span class="muted small">The more you add, the better the matches and emails</span></div>
      <div class="ob-progress"><i style="width:${percent}%"></i></div>
      ${missing.length ? `<p class="small muted">Missing: ${esc(missing.join(', '))}</p>` : ''}
      <div class="pf-sections">${STEPS.filter((s) => s.section).map((s, i) => `<div class="pf-section">
        <div><b>${esc(s.title)}</b><div class="small muted trunc">${esc(SUMMARY[s.section](p[s.section]) || 'Not filled yet')}</div></div>
        <button type="button" class="btn small" data-edit="${STEPS.indexOf(s)}">Edit</button></div>`).join('')}</div>
      <div class="row-end"><button type="button" class="btn" data-edit="1">Import resume or text</button><button type="button" class="btn" data-setup>Run setup again</button></div></div>
    <div class="panel"><div class="panel-head"><h3>Pitch and About me</h3><span class="muted small">Used for every email</span></div>
      <div class="pf-field full"><label for="pfPitch">One-line pitch</label><input class="input" id="pfPitch" value="${esc(p.pitch)}"></div>
      <div class="pf-field full"><label for="pfAbout">About me</label><textarea class="input pf-area mono" id="pfAbout" rows="10">${esc(p.aboutMe)}</textarea></div>
      <div class="row-end">${view.ai.available ? '<button type="button" class="btn" data-rewrite>Rewrite with AI</button>' : ''}<button type="button" class="btn primary" data-save-docs>Save</button></div>
      ${sourcesHtml(view.sources)}</div>
    <div class="panel"><div class="panel-head"><h3>AI key</h3></div><div id="pfAi">${aiPanelHtml(view.ai)}</div></div>`;
  bindAiPanel($('#pfAi', root), view.ai, () => loadProfilePage());
  $$('[data-edit]', root).forEach((b) => (b.onclick = () => openOnboarding({ view, step: Number(b.dataset.edit), mode: 'edit' })));
  $('[data-setup]', root).onclick = () => openOnboarding({ view, step: 0, mode: 'wizard' });
  $('[data-save-docs]', root).onclick = async () => {
    await api('/profile', { method: 'PUT', body: { section: 'pitch', value: $('#pfPitch', root).value } });
    await api('/profile', { method: 'PUT', body: { section: 'aboutMe', value: $('#pfAbout', root).value } });
    toast('Saved.');
  };
  const rewrite = $('[data-rewrite]', root);
  if (rewrite) rewrite.onclick = async () => {
    if (!confirm('Rewrite the pitch and About me from your profile? Your edits here will be replaced.')) return;
    rewrite.disabled = true;
    rewrite.textContent = 'Writing…';
    try {
      await api('/profile/story', { method: 'POST', body: { story: p.story } });
      await loadProfilePage();
      toast('Rewritten from your profile.');
    } catch (error) {
      toast(error.message);
      rewrite.disabled = false;
      rewrite.textContent = 'Rewrite with AI';
    }
  };
}
