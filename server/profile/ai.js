import * as llm from '../pipeline/llm.js';
import { clip } from '../util/text.js';
import { SHAPE, aiSchema, profileText, sanitizeProfile, sanitizeSection } from './model.js';

const RULES = `You help a software engineering job seeker in India build a truthful profile. It is used to match jobs and to write short cold emails to startup founders.
Rules:
- Never invent facts: no made-up companies, dates, numbers, users, links, awards or skills. Only use what the person wrote or what the provided sources say.
- Improve wording: fix grammar, make it concise and specific, prefer concrete results. Keep the person's own voice.
- Use standard names for technologies (e.g. "react js" -> "React", "node" -> "Node.js", "postgres" -> "PostgreSQL").
- Leave a field empty when nothing supports it.`;

const SECTION_GUIDE = {
  basics: 'A one-line headline should say who they are, e.g. "Final-year CS student building AI tools". Keep status, college, degree, graduation year, company, role and city as stated.',
  preferences: 'Normalise role names (e.g. "Backend Engineer", "AI Engineer", "Software Engineering Intern"), locations and domains. Keep the stated level and start date.',
  skills: 'Normalise and de-duplicate skills. "top" holds at most 3 skills the person is strongest in, taken from what they wrote.',
  experience: 'Rewrite each role as 1-4 bullets: action verb, what was built, technology, and the result if stated.',
  projects: 'Give each project a one-line description (what it does and for whom) and 1-3 highlights about how it was built or what it achieved.',
  achievements: 'One achievement per line, specific and short (hackathon wins, ratings, open source, papers, awards).',
  story: 'Tighten "why startups" and "motivation" into 1-3 sincere sentences each. Do not add claims.',
};

const withQuestions = (data) => ({
  type: 'OBJECT',
  properties: {
    data,
    questions: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Up to 3 short follow-up questions' },
  },
  required: ['data', 'questions'],
});

const questionsRule = 'Then ask up to 3 short, friendly follow-up questions about important missing details that would make cold emails stronger (results, numbers, users, the hardest technical part, links). Ask nothing when nothing important is missing. Never ask for something already answered.';

export async function polishSection(section, value, profile) {
  const shape = SHAPE.fields[section];
  const out = await llm.json(
    `${RULES}\n\n${SECTION_GUIDE[section] || ''}\n${questionsRule}`,
    `Section: ${section}\nWhat the person entered:\n${JSON.stringify(value, null, 1)}\n\nThe rest of their profile, for context only:\n${profileText(profile, { exclude: [section, 'aboutMe'] })}`,
    withQuestions(aiSchema(shape)),
    { temperature: 0.2, maxTokens: 3000 },
  );
  return {
    data: sanitizeSection(section, out.data),
    questions: (Array.isArray(out.questions) ? out.questions : []).filter((q) => typeof q === 'string' && q.trim()).slice(0, 3),
  };
}

const IMPORTABLE = ['basics', 'preferences', 'skills', 'experience', 'projects', 'achievements', 'socials'];
const importSchema = {
  type: 'OBJECT',
  properties: Object.fromEntries(IMPORTABLE.map((s) => [s, aiSchema(SHAPE.fields[s])])),
};

// Resume, LinkedIn PDF export, or a few lines the person typed about themselves.
export async function extractProfile(text, kind) {
  const what = { resume: 'their resume', linkedin: 'their LinkedIn profile export', intro: 'a short note they wrote about themselves' }[kind];
  const out = await llm.json(
    `${RULES}\nExtract a structured profile from ${what}. Put links into socials (github, linkedin, x, portfolio, leetcode, codeforces, blog). Only fill preferences when the text states what they want.`,
    clip(text, 15_000),
    importSchema,
    { temperature: 0.1, maxTokens: 6000 },
  );
  return sanitizeProfile(Object.fromEntries(IMPORTABLE.map((s) => [s, out?.[s]])));
}

// Turns what was read from GitHub, a portfolio etc. into short notes plus profile suggestions.
export async function summarizeSources(sources, profile) {
  const readable = Object.entries(sources).filter(([, s]) => s.status === 'ok' && s.text);
  if (!readable.length) return { summaries: {}, suggestions: sanitizeProfile({}) };
  const out = await llm.json(
    `${RULES}\nYou are given content read from the person's public profiles. For each source write a 1-2 sentence factual summary of what it shows about them. Then suggest profile additions supported by the sources: skills, projects (only real repositories or projects shown), and achievements.`,
    `${readable.map(([kind, s]) => `### ${kind} (${s.url})\n${s.text}`).join('\n\n')}\n\nCurrent profile, to avoid repeating it:\n${profileText(profile, { exclude: ['aboutMe', 'notes'] })}`,
    {
      type: 'OBJECT',
      properties: {
        summaries: { type: 'ARRAY', items: { type: 'OBJECT', properties: { source: { type: 'STRING' }, summary: { type: 'STRING' } }, required: ['source', 'summary'] } },
        skills: { type: 'ARRAY', items: { type: 'STRING' } },
        projects: aiSchema(SHAPE.fields.projects),
        achievements: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: ['summaries'],
    },
    { temperature: 0.2, maxTokens: 4000 },
  );
  const summaries = Object.fromEntries((out.summaries || [])
    .filter((s) => sources[s.source]).map((s) => [s.source, clip(String(s.summary || ''), 400)]));
  const suggestions = sanitizeProfile({
    skills: { list: out.skills },
    projects: (out.projects || []).map((p) => ({ ...p, source: 'ai' })),
    achievements: out.achievements,
  });
  return { summaries, suggestions };
}

const sourceNotes = (sources) => Object.entries(sources)
  .map(([kind, s]) => (s.summary ? `- ${kind}: ${s.summary}` : null)).filter(Boolean).join('\n');

// The pitch line used in emails and the "About me" document the AI reads before writing anything.
export async function writeProfileDocs(profile, sources) {
  const out = await llm.json(
    `${RULES}\nWrite two things in the first person:
1. "pitch": one sentence (max 25 words) a founder would remember, naming their focus and strongest proof.
2. "aboutMe": a complete, well-organised profile document in Markdown (headings: Summary, What I'm looking for, Skills, Experience, Projects, Achievements, Links, Why startups). Include every fact provided, including answers to follow-up questions. No fluff, no invented facts.
Tone: ${profile.story.tone || 'friendly'}.`,
    `Profile:\n${profileText(profile, { exclude: ['aboutMe', 'pitch'] })}\n\nWhat their public profiles show:\n${sourceNotes(sources) || '- nothing read yet'}`,
    { type: 'OBJECT', properties: { pitch: { type: 'STRING' }, aboutMe: { type: 'STRING' } }, required: ['pitch', 'aboutMe'] },
    { temperature: 0.3, maxTokens: 4000 },
  );
  return { pitch: clip(String(out.pitch || ''), 400), aboutMe: clip(String(out.aboutMe || ''), 6000) };
}

const ADJUSTMENTS = {
  shorter: 'Make it shorter: at most 4 short sentences.',
  casual: 'Make the tone more casual and warm.',
  formal: 'Make the tone more formal and polished.',
  project: 'Feature a different project from the profile than the previous draft did.',
};

// A preview of the kind of email JobIntel writes, to a real company from the user's matches.
export async function sampleEmail(profile, company, { adjust, previous } = {}) {
  const out = await llm.json(
    `${RULES}\nWrite a cold email from this person to a startup founder or CTO. Max 5 short sentences of body text. Reference the company's specific signal, mention the single most relevant project with its link if available, and end with a low-friction ask like a 10-minute chat. No clichés such as "I hope this email finds you well". Subject: lower-case, natural, under 8 words. Sign with their name.${adjust ? `\n${ADJUSTMENTS[adjust] || ''}` : ''}`,
    `About the person:\n${clip(profile.aboutMe, 4000) || profileText(profile, { exclude: ['notes'] })}\n\nCompany:\n${JSON.stringify(company, null, 1)}${previous ? `\n\nPrevious draft:\nSubject: ${previous.subject}\n${previous.body}` : ''}`,
    { type: 'OBJECT', properties: { subject: { type: 'STRING' }, body: { type: 'STRING' } }, required: ['subject', 'body'] },
    { temperature: 0.5, maxTokens: 800 },
  );
  return { subject: clip(String(out.subject || ''), 200), body: clip(String(out.body || ''), 3000) };
}
