import express from 'express';
import { extractLinks, extractText, getDocumentProxy } from 'unpdf';
import { q, J } from '../db.js';
import * as llm from '../pipeline/llm.js';
import { rescoreAll } from '../pipeline/score.js';
import { allow, HttpError, wrap } from '../util/route.js';
import { clip } from '../util/text.js';
import { SECTIONS, completeness, mergeProfile, sanitizeSection } from './model.js';
import { getOnboarding, getProfile, getSources, saveProfile, saveSources, updateOnboarding } from './store.js';
import { extractProfile, polishSection, sampleEmail, summarizeSources, writeProfileDocs } from './ai.js';
import { fallbackExtract } from './fallback.js';
import { readSocials } from './socials.js';

export const profileRouter = express.Router();

// Sections whose changes affect matching and scores.
const SCORED = new Set(['basics', 'preferences', 'skills']);

function view() {
  const profile = getProfile();
  const sources = Object.fromEntries(Object.entries(getSources())
    .map(([kind, { text, ...rest }]) => [kind, rest])); // raw page text stays on the server
  return { profile, completeness: completeness(profile), sources, onboarding: getOnboarding(), ai: { ...llm.personalKeyInfo(), available: llm.available() } };
}

const aiLimit = (req, res) => allow(req, res, 'profile-ai', 30, 60_000);
function requireAi() {
  if (!llm.available()) throw new HttpError(409, 'Add your Groq or Gemini key to use AI here.', 'ai_required');
}

profileRouter.get('/', wrap((req, res) => res.json(view())));

profileRouter.put('/', wrap((req, res) => {
  const { section, value } = req.body || {};
  if (!SECTIONS.includes(section)) throw new HttpError(400, 'Unknown profile section');
  const profile = getProfile();
  profile[section] = sanitizeSection(section, value);
  saveProfile(profile);
  if (SCORED.has(section)) rescoreAll();
  res.json(view());
}));

// Answers to the AI's follow-up questions become part of what the AI knows about the user.
profileRouter.post('/answers', wrap((req, res) => {
  const answers = (Array.isArray(req.body?.answers) ? req.body.answers : []).filter((x) => x?.q && x?.a);
  const { profile } = mergeProfile(getProfile(), { notes: answers });
  saveProfile(profile);
  res.json(view());
}));

profileRouter.post('/polish', wrap(async (req, res) => {
  if (!aiLimit(req, res)) return;
  requireAi();
  const { section, value } = req.body || {};
  if (!SECTIONS.includes(section)) throw new HttpError(400, 'Unknown profile section');
  res.json(await polishSection(section, sanitizeSection(section, value), getProfile()));
}));

// Imported data only fills gaps, so nothing the user already wrote is overwritten.
async function importText(text, kind) {
  const extracted = llm.available() ? await extractProfile(text, kind) : fallbackExtract(text);
  const { profile, filled } = mergeProfile(getProfile(), extracted);
  saveProfile(profile);
  if (filled.some((s) => SCORED.has(s))) rescoreAll();
  return { ...view(), filled, usedAi: llm.available() };
}

profileRouter.post('/import', wrap(async (req, res) => {
  if (!aiLimit(req, res)) return;
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 8000) : '';
  if (text.length < 20) throw new HttpError(400, 'Write at least a sentence or two about yourself');
  const result = await importText(text, 'intro');
  // Keep the person's own words: they are good context for every email.
  const profile = getProfile();
  if (!profile.story.extra) {
    profile.story.extra = clip(text, 1500);
    saveProfile(profile);
  }
  res.json({ ...result, profile: getProfile() });
}));

// Resume or LinkedIn "Save to PDF" export. Only the extracted profile is kept, not the file.
profileRouter.post('/resume', express.raw({ type: 'application/pdf', limit: '5mb' }), wrap(async (req, res) => {
  if (!aiLimit(req, res)) return;
  const kind = req.query.kind === 'linkedin' ? 'linkedin' : 'resume';
  if (!Buffer.isBuffer(req.body) || req.body.subarray(0, 5).toString() !== '%PDF-') throw new HttpError(400, 'Upload a PDF file');
  let text;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(req.body));
    const [{ text: pages }, { links }] = await Promise.all([extractText(pdf, { mergePages: true }), extractLinks(pdf)]);
    text = `${pages}\n\nLinks in the document:\n${[...new Set(links)].join('\n')}`;
  } catch {
    throw new HttpError(400, 'That PDF could not be read. Try exporting it again.');
  }
  if (text.replace(/\s/g, '').length < 100) throw new HttpError(400, 'No text found in that PDF. Scanned images cannot be read.');
  res.json(await importText(text, kind));
}));

profileRouter.post('/socials', wrap(async (req, res) => {
  if (!aiLimit(req, res)) return;
  const profile = getProfile();
  profile.socials = sanitizeSection('socials', req.body?.socials);
  saveProfile(profile);
  const read = await readSocials(profile.socials);
  let suggestions;
  if (llm.available()) {
    const summary = await summarizeSources(read, profile);
    for (const [kind, text] of Object.entries(summary.summaries)) read[kind].summary = text;
    suggestions = summary.suggestions;
  } else {
    // Without AI, the best-starred GitHub repositories that have a description become project suggestions.
    const repos = (read.github?.data?.repos || []).filter((r) => r.description).slice(0, 5);
    suggestions = { projects: repos.map((r) => ({ name: r.name, oneLiner: r.description, url: r.homepage, repo: r.url, stack: [r.language, ...r.topics].filter(Boolean), source: 'github' })) };
  }
  const merged = mergeProfile(profile, suggestions);
  saveProfile(merged.profile);
  if (merged.filled.includes('skills')) rescoreAll();
  for (const source of Object.values(read)) {
    if (source.status === 'ok' && !source.summary) source.summary = clip(source.text.split('\n')[0], 300);
  }
  saveSources(read);
  res.json({ ...view(), filled: merged.filled });
}));

// Saves the story answers, then writes the pitch and the "About me" document.
profileRouter.post('/story', wrap(async (req, res) => {
  if (!aiLimit(req, res)) return;
  const profile = getProfile();
  profile.story = sanitizeSection('story', req.body?.story);
  saveProfile(profile);
  requireAi();
  const docs = await writeProfileDocs(profile, getSources());
  saveProfile({ ...profile, ...docs });
  res.json(view());
}));

// A best-match company: the top-scoring startup, else the newest hiring post with a company name.
function sampleCompany() {
  const c = q.get(`SELECT * FROM companies WHERE status != 'dismissed' ORDER BY score DESC, last_event_at DESC LIMIT 1`);
  if (c) {
    const ev = q.get('SELECT type, title, stage, amount_text FROM events WHERE company_id = ? ORDER BY occurred_at DESC LIMIT 1', c.id);
    return { name: c.name, description: c.description, sector: c.sector, techStack: J(c.tech_stack, []), latestSignal: ev };
  }
  const job = q.get(`SELECT title, summary, meta FROM raw_items WHERE meta LIKE '%"company"%' ORDER BY COALESCE(published_at, fetched_at) DESC LIMIT 1`);
  if (job) return { name: J(job.meta, {}).job?.company, latestSignal: { type: 'hiring', title: job.title }, description: clip(job.summary || '', 400) };
  return { name: 'an early-stage AI startup in Bengaluru', latestSignal: { type: 'funding', title: 'Raised a seed round last week' } };
}

profileRouter.post('/sample-email', wrap(async (req, res) => {
  if (!aiLimit(req, res)) return;
  requireAi();
  const company = sampleCompany();
  const previous = req.body?.previous && typeof req.body.previous.body === 'string' ? { subject: String(req.body.previous.subject || ''), body: req.body.previous.body.slice(0, 3000) } : null;
  const email = await sampleEmail(getProfile(), company, { adjust: req.body?.adjust, previous });
  res.json({ company: company.name, ...email });
}));

profileRouter.put('/onboarding', wrap((req, res) => res.json(updateOnboarding(req.body || {}))));

profileRouter.put('/ai-key', wrap(async (req, res) => {
  if (!allow(req, res, 'ai-key', 6, 60_000)) return;
  const creds = llm.validateKeyInput(req.body || {});
  try {
    await llm.testKey(creds);
  } catch (error) {
    throw new HttpError(400, `The key did not work: ${error.message}`);
  }
  llm.savePersonalKey(creds);
  res.json(view());
}));

profileRouter.delete('/ai-key', wrap((req, res) => {
  llm.removePersonalKey();
  res.json(view());
}));
