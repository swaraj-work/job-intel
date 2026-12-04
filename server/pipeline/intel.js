// Classifies Reddit posts as startup hiring opportunities and scores how urgently to act on them.
import { matchOpening } from './opportunities.js';

const textOf = (item) => `${item.title} ${item.summary || ''}`;

// ---------- Reddit Startup Hiring Classifier ----------
const R_HIRING = /\b(\[hiring\]|we('re| are) hiring|hiring\b|looking for (a |an )?(developer|engineer|coder|programmer|full[- ]?stack|backend|frontend)|join our (team|startup)|founding engineer|co-?founder)\b/i;
const R_DEV_ROLES = /\b(software engineer|full[- ]?stack|backend|frontend|react|node|python|ai engineer|developer|mobile dev|devops)\b/i;
const R_EARLY_STAGE = /\b(startup|early[- ]stage|seed|pre-seed|equity|founding|first engineer|co-founder|bootstrapped)\b/i;
const R_EMAIL = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/;

export const REDDIT_BANDS = [
  { id: 'high', label: 'High priority', min: 80, action: 'Reach out immediately (<1 day old, high founder responsiveness).' },
  { id: 'research', label: 'Research', min: 50, action: 'Qualify team size and find direct founder email.' },
  { id: 'monitor', label: 'Monitor', min: 0, action: 'Older or general discussion thread.' },
];
export const bandOf = (score) => REDDIT_BANDS.find((b) => score >= b.min) || REDDIT_BANDS[2];

export function classifyReddit(item, source) {
  const title = item.title || '';
  const t = textOf(item);

  // Must be hiring or looking for builders
  const isHiring = R_HIRING.test(title) || R_HIRING.test(t.slice(0, 300));
  if (!isHiring || !matchOpening(item, source)) return null;

  // Skip "for hire" / candidate job seeker posts
  if (/^\s*\[(for hire)\]/i.test(title) || /\bi am looking for a job\b/i.test(t)) return null;

  const roleMatch = R_DEV_ROLES.test(title) || R_DEV_ROLES.test(t);
  const earlyStage = R_EARLY_STAGE.test(t);
  const hasEmail = R_EMAIL.test(t);

  // 100-point model for Reddit hiring opportunities
  const parts = [
    [isHiring, 35, 'Explicit hiring post'],
    [roleMatch, 25, 'Engineering / Developer role match'],
    [earlyStage, 20, 'Early-stage startup / direct founder contact'],
    [hasEmail, 20, 'Direct contact email listed in post'],
  ];

  let score = parts.reduce((s, [on, pts]) => s + (on ? pts : 0), 0);
  const ageDays = item.published_at ? (Date.now() - new Date(item.published_at).getTime()) / 86400000 : 0;
  if (ageDays > 3) score -= 15;
  score = Math.max(0, Math.min(100, score));

  const band = bandOf(score);
  const emailMatch = t.match(R_EMAIL);
  const angle = emailMatch
    ? `Direct email in post (${emailMatch[0]}): send 5-line intro referencing this Reddit post.`
    : `Find founder's email via domain or send a short direct message.`;

  return {
    category: 'voice',
    importance: band.id === 'high' ? 3 : band.id === 'research' ? 2 : 1,
    score,
    so_what: angle,
    meta: {
      sub: item.meta?.sub || source.params?.sub || 'reddit',
      roleMatch,
      earlyStage,
      hasEmail,
      contactEmail: emailMatch ? emailMatch[0] : null,
      band: band.id,
      signals: parts.filter(([on]) => on).map(([, , label]) => label),
    },
  };
}
