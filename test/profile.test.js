import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = await mkdtemp(join(tmpdir(), 'jobintel-profile-'));
process.env.DB_PATH = join(directory, 'catalog.db');
for (const key of ['GROQ_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'APP_SECRET_KEY']) delete process.env[key];
process.env.DISABLE_AGENT = '1';

const model = await import('../server/profile/model.js');
const { createSealer } = await import('../server/util/secrets.js');
const { githubUser, readSocials } = await import('../server/profile/socials.js');
const { fallbackExtract } = await import('../server/profile/fallback.js');
const { outreachDraft } = await import('../server/pipeline/outreach.js');

test.after(() => rm(directory, { recursive: true, force: true }));

test('profile imports fill gaps without duplicating or overwriting', () => {
  const start = model.mergeProfile(model.emptyProfile(), {
    basics: { name: 'Asha', openToRelocate: false, status: 'not-a-status' },
    skills: { list: ['React', 'react', 'Node.js'] },
    projects: [{ name: 'Job Intel', stack: ['Node.js'] }, { name: 'job-intel' }],
    unknownSection: { anything: true },
  }).profile;
  assert.equal(start.basics.status, '');
  assert.equal(start.basics.openToRelocate, false);
  assert.deepEqual(start.skills.list, ['React', 'Node.js']);
  assert.equal(start.projects.length, 1);
  assert.equal('unknownSection' in start, false);

  const { profile, filled } = model.mergeProfile(start, { basics: { name: 'Someone else' }, skills: { list: ['Python'] }, projects: [{ name: 'JOB INTEL' }] });
  assert.equal(profile.basics.name, 'Asha');
  assert.deepEqual(filled, ['skills']);
  assert.deepEqual(profile.skills.list, ['React', 'Node.js', 'Python']);

  profile.preferences = model.sanitizeSection('preferences', { roles: ['Backend Engineer'], locations: ['Pune'], remoteOk: true, level: 'fresher' });
  assert.deepEqual(model.candidateFields(profile), {
    name: 'Asha', targetRoles: ['Backend Engineer'], skills: ['React', 'Node.js', 'Python'], experience: 'Fresher', location: 'Pune / Remote',
  });
  assert.equal(model.bestProject([{ name: 'A', stack: ['Go'] }, { name: 'B', stack: ['React'] }], ['React', 'Next.js']).name, 'B');
});

test('sealed secrets only open with the same key and workspace', () => {
  const sealer = createSealer(randomBytes(32));
  const sealed = sealer.seal('gsk_secret', 'workspace-a');
  assert.equal(sealer.unseal(sealed, 'workspace-a'), 'gsk_secret');
  assert.throws(() => sealer.unseal(sealed, 'workspace-b'));
  assert.throws(() => createSealer(randomBytes(32)).unseal(sealed, 'workspace-a'));
});

test('imports without AI still find profile links and skills', () => {
  const found = fallbackExtract('Built APIs with Node.js, PostgreSQL and C++. https://github.com/asha-dev https://www.linkedin.com/in/asha/ Java and JavaScript');
  assert.equal(found.socials.github, 'https://github.com/asha-dev');
  assert.equal(found.socials.linkedin, 'https://www.linkedin.com/in/asha');
  assert.deepEqual(found.skills.list.sort(), ['C++', 'Java', 'JavaScript', 'Node.js', 'PostgreSQL']);
});

test('social readers use public APIs and keep sign-in sites as links', async (t) => {
  assert.equal(githubUser('https://github.com/octo-cat/'), 'octo-cat');
  assert.equal(githubUser('@octo'), 'octo');
  assert.equal(githubUser('https://gitlab.com/octo'), null);
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { host, pathname } = new URL(url);
    if (host === 'api.github.com' && pathname === '/users/octo') return Response.json({ name: 'Octo', bio: 'Builds tools', public_repos: 2, followers: 5 });
    if (host === 'api.github.com') return Response.json([
      { name: 'fork', fork: true, stargazers_count: 99, pushed_at: '2026-01-01' },
      { name: 'agent', description: 'An AI agent', language: 'Python', stargazers_count: 12, topics: ['llm'], html_url: 'https://github.com/octo/agent', homepage: '', pushed_at: '2026-01-02' },
    ]);
    if (host === 'raw.githubusercontent.com') return new Response('not found', { status: 404 });
    if (host === 'codeforces.com') return Response.json({ status: 'OK', result: [{ rating: 1650, maxRating: 1702, rank: 'expert', maxRank: 'expert' }] });
    throw new Error('unexpected ' + url);
  });
  const read = await readSocials({ github: 'octo', linkedin: 'https://linkedin.com/in/octo', codeforces: 'octo', x: '' });
  assert.equal(read.github.status, 'ok');
  assert.deepEqual(read.github.data.repos.map((r) => r.name), ['agent']);
  assert.match(read.github.text, /agent \(Python, 12★, llm\): An AI agent/);
  assert.equal(read.linkedin.status, 'link');
  assert.equal(read.codeforces.data.rating, 1650);
  assert.equal('x' in read, false);
});

test('outreach templates mention the project closest to the company stack', () => {
  const draft = outreachDraft({ name: 'Acme', tech_stack: '["React"]' }, [], {
    name: 'Asha', targetRoles: ['Backend Engineer'], skills: ['Python'],
    projects: [{ name: 'CLI', oneLiner: 'A CLI', stack: ['Go'] }, { name: 'Dash', oneLiner: 'A React dashboard.', url: 'https://dash.example', stack: ['React'] }],
  }, null, 'intro');
  assert.match(draft.body, /Recently I built Dash: A React dashboard \(https:\/\/dash\.example\)\./);
});

// Minimal one-page PDF with real text, offsets computed so pdf.js reads it without repair.
function pdfWith(text) {
  const stream = `BT /F1 10 Tf 40 750 Td (${text}) Tj ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

test('profile API: personal AI key, polishing, imports, links and pitch stay inside one account', async (t) => {
  const { createApp } = await import('../server/app.js');
  const { db } = await import('../server/db.js');
  const { initializeDiscovery } = await import('../server/workspaces.js');
  initializeDiscovery();

  const sessions = {};
  for (const name of ['asha', 'ravi']) {
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run(id, `google-${name}`, `${name}@example.test`, name[0].toUpperCase() + name.slice(1), Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(createHash('sha256').update(token).digest('base64url'), id, Date.now() + 60_000);
    sessions[name] = `jobintel_session=${token}`;
  }

  const groqCalls = [];
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const { host } = new URL(url);
    if (host === '127.0.0.1') return realFetch(url, options);
    if (host === 'api.github.com') {
      return Response.json(url.includes('/repos') ? [{ name: 'agent', description: 'An AI agent', language: 'Python', stargazers_count: 3, html_url: 'https://github.com/asha/agent', pushed_at: '2026-01-01' }] : { name: 'Asha', public_repos: 1 });
    }
    if (host === 'raw.githubusercontent.com') return new Response('', { status: 404 });
    assert.equal(host, 'api.groq.com');
    const request = JSON.parse(options.body);
    groqCalls.push({ auth: options.headers.authorization, system: request.messages[0].content, user: request.messages[1].content });
    const system = request.messages[0].content;
    const user = request.messages[1].content;
    const content = user.includes('Return {"ok": true}') ? { ok: true }
      : user.startsWith('Section: projects') ? { data: [{ name: 'JobIntel', oneLiner: 'Finds startup jobs for engineers.', stack: ['node'] }], questions: ['How many people use it?'] }
      : system.includes('Extract a structured profile') ? { basics: { name: 'Asha Rao', college: 'IIT Example' }, skills: { list: ['Python', 'FastAPI'] }, projects: [] }
      : system.includes('public profiles') ? { summaries: [{ source: 'github', summary: 'Python AI projects.' }], skills: ['LLMs'], projects: [{ name: 'agent', oneLiner: 'An AI agent' }] }
      : system.includes('Write two things') ? { pitch: 'Backend engineer who ships AI tools.', aboutMe: '## Summary\nAsha builds AI tools.' }
      : system.includes('Write a cold email') ? { subject: 'quick question', body: 'Hi there' }
      : assert.fail('unexpected prompt');
    return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
  });

  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  server.on('request', createApp({ origin, clientId: 'id', clientSecret: 'secret' }));
  const call = async (account, path, { method = 'GET', body, raw, type } = {}) => {
    const response = await realFetch(origin + path, {
      method, headers: { cookie: sessions[account], ...(body ? { 'content-type': 'application/json' } : {}), ...(raw ? { 'content-type': type } : {}) },
      body: raw || (body && JSON.stringify(body)),
    });
    return { status: response.status, data: await response.json() };
  };
  const ok = async (...args) => {
    const { status, data } = await call(...args);
    assert.equal(status, 200, JSON.stringify(data));
    return data;
  };

  let state = await ok('asha', '/api/profile');
  assert.equal(state.profile.basics.name, 'Asha');
  assert.equal(state.ai.available, false);
  assert.equal(state.onboarding.step, 0);
  const noAi = await call('asha', '/api/profile/polish', { method: 'POST', body: { section: 'projects', value: [] } });
  assert.equal(noAi.status, 409);
  assert.equal(noAi.data.code, 'ai_required');
  assert.equal((await call('asha', '/api/profile/ai-key', { method: 'PUT', body: { provider: 'groq', key: 'short' } })).status, 400);

  const key = 'gsk_' + 'a'.repeat(40);
  state = await ok('asha', '/api/profile/ai-key', { method: 'PUT', body: { provider: 'groq', key } });
  assert.equal(state.ai.personal.last4, 'aaaa');
  assert.equal(state.ai.available, true);
  assert.equal(JSON.stringify(state).includes(key), false);
  assert.equal(groqCalls.at(-1).auth, `Bearer ${key}`);
  assert.equal((await ok('ravi', '/api/profile')).ai.personal, null);

  const polished = await ok('asha', '/api/profile/polish', { method: 'POST', body: { section: 'projects', value: [{ name: 'jobintel', oneLiner: 'job finder' }] } });
  assert.equal(polished.data[0].oneLiner, 'Finds startup jobs for engineers.');
  assert.deepEqual(polished.questions, ['How many people use it?']);
  state = await ok('asha', '/api/profile', { method: 'PUT', body: { section: 'projects', value: polished.data } });
  state = await ok('asha', '/api/profile/answers', { method: 'POST', body: { answers: [{ q: 'How many people use it?', a: '40 students' }] } });
  assert.deepEqual(state.profile.notes, [{ q: 'How many people use it?', a: '40 students' }]);

  const imported = await ok('asha', '/api/profile/resume?kind=resume', { method: 'POST', type: 'application/pdf', raw: pdfWith('Asha Rao, IIT Example. Python and FastAPI developer who builds backend services and AI agents for students. '.repeat(2)) });
  assert.deepEqual(imported.filled, ['basics', 'skills']);
  assert.equal(imported.profile.basics.name, 'Asha', 'imports never overwrite answers');
  assert.equal(imported.profile.basics.college, 'IIT Example');
  assert.match(groqCalls.at(-1).user, /FastAPI developer/);
  assert.equal((await call('asha', '/api/profile/resume', { method: 'POST', type: 'application/pdf', raw: Buffer.from('not a pdf') })).status, 400);

  state = await ok('asha', '/api/profile/socials', { method: 'POST', body: { socials: { github: 'asha', linkedin: 'https://linkedin.com/in/asha' } } });
  assert.equal(state.sources.github.summary, 'Python AI projects.');
  assert.equal(state.sources.github.text, undefined);
  assert.equal(state.sources.linkedin.status, 'link');
  assert.deepEqual(state.profile.projects.map((p) => p.name), ['JobIntel', 'agent']);
  assert.ok(state.profile.skills.list.includes('LLMs'));

  state = await ok('asha', '/api/profile/story', { method: 'POST', body: { story: { whyStartups: 'Ownership', tone: 'friendly' } } });
  assert.equal(state.profile.pitch, 'Backend engineer who ships AI tools.');
  assert.match(groqCalls.at(-1).user, /40 students/, 'follow-up answers reach the AI');
  assert.equal((await ok('asha', '/api/stats')).candidate.oneLinerPitch, 'Backend engineer who ships AI tools.');
  const sample = await ok('asha', '/api/profile/sample-email', { method: 'POST', body: { adjust: 'shorter' } });
  assert.equal(sample.subject, 'quick question');
  assert.match(groqCalls.at(-1).system, /shorter/);

  assert.ok((await ok('asha', '/api/profile/onboarding', { method: 'PUT', body: { step: 4, completed: true } })).completedAt);
  assert.equal((await ok('ravi', '/api/profile')).onboarding.completedAt, null);
  assert.equal((await ok('ravi', '/api/profile')).profile.pitch, '');
  assert.equal((await ok('asha', '/api/profile/ai-key', { method: 'DELETE' })).ai.personal, null);
});
