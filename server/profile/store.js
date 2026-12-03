import { getSetting, setSetting } from '../db.js';
import { getConfig } from '../config.js';
import { candidateFields, sanitizeProfile } from './model.js';

// Profile data lives in the user's workspace settings:
//   profile          - the profile itself (model.js)
//   profile_sources  - what was read from each social link: { [kind]: { status, url, summary, data, note, fetchedAt } }
//   onboarding       - { step, completedAt, dismissedAt }

export function getProfile() {
  const saved = getSetting('profile', null);
  if (saved) return sanitizeProfile(saved);
  // Before onboarding, start from what sign-in and the old profile form already know.
  const candidate = getConfig().candidate;
  return sanitizeProfile({
    basics: { name: candidate.name },
    socials: { github: candidate.githubUrl, linkedin: candidate.linkedinUrl, portfolio: candidate.portfolioUrl, resume: candidate.resumeUrl },
    pitch: candidate.oneLinerPitch,
  });
}

// Saves the profile and copies the fields that matching, scoring and drafts read into config.candidate.
export function saveProfile(profile) {
  const clean = sanitizeProfile(profile);
  setSetting('profile', clean);
  const config = getSetting('config', {});
  setSetting('config', { ...config, candidate: { ...(config.candidate || {}), ...candidateFields(clean) } });
  return clean;
}

export const getSources = () => getSetting('profile_sources', {});
export const saveSources = (sources) => setSetting('profile_sources', sources);

export function getOnboarding() {
  return { step: 0, completedAt: null, dismissedAt: null, ...getSetting('onboarding', {}) };
}

export function updateOnboarding({ step, completed, dismissed }) {
  const state = getOnboarding();
  if (Number.isInteger(step) && step >= 0 && step < 20) state.step = step;
  if (completed) state.completedAt = new Date().toISOString();
  if (dismissed) state.dismissedAt = new Date().toISOString();
  setSetting('onboarding', state);
  return state;
}

// Everything the email writers need about the candidate.
export function outreachCandidate() {
  const profile = getProfile();
  return { ...getConfig().candidate, projects: profile.projects, aboutMe: profile.aboutMe, tone: profile.story.tone, headline: profile.basics.headline };
}
