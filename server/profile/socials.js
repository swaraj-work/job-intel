import { fetchJson, fetchText } from '../util/http.js';
import { publicUrl } from '../util/public-network.js';
import { clip } from '../util/text.js';

// Reads what each public profile link exposes. Every reader returns
// { status: 'ok' | 'link' | 'failed', url, text?, data?, note? }:
//   ok     - content was read; `text` is fed to the AI, `data` is shown in the UI
//   link   - the site cannot be read without signing in; the link is kept as is
//   failed - reading was attempted and did not work (`note` says why)

const GITHUB_USER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const handleFrom = (value, hosts) => {
  const raw = String(value || '').trim().replace(/^@/, '');
  if (!raw) return null;
  if (!/[/.]/.test(raw)) return raw;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!hosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))) return null;
    return url.pathname.split('/').filter(Boolean).find((part) => !['u', 'profile'].includes(part)) || null;
  } catch {
    return null;
  }
};

export function githubUser(value) {
  const user = handleFrom(value, ['github.com']);
  return user && GITHUB_USER.test(user) ? user : null;
}

async function readGithub(value) {
  const user = githubUser(value);
  if (!user) return { status: 'failed', note: 'Enter a GitHub username or profile URL' };
  const headers = { accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) };
  const url = `https://github.com/${user}`;
  try {
    const [profile, repos] = await Promise.all([
      fetchJson(`https://api.github.com/users/${user}`, { headers }),
      fetchJson(`https://api.github.com/users/${user}/repos?type=owner&sort=pushed&per_page=50`, { headers }),
    ]);
    const readme = await fetchText(`https://raw.githubusercontent.com/${user}/${user}/HEAD/README.md`, { accept: 'text/plain' })
      .then((r) => r.text).catch(() => '');
    const top = repos.filter((r) => !r.fork && !r.archived)
      .sort((a, b) => (b.stargazers_count - a.stargazers_count) || (Date.parse(b.pushed_at) - Date.parse(a.pushed_at)))
      .slice(0, 12)
      .map((r) => ({
        name: r.name, description: r.description || '', language: r.language || '', stars: r.stargazers_count,
        topics: (r.topics || []).slice(0, 6), url: r.html_url, homepage: r.homepage || '', pushedAt: r.pushed_at,
      }));
    const data = {
      name: profile.name || user, bio: profile.bio || '', company: profile.company || '', location: profile.location || '',
      blog: profile.blog || '', followers: profile.followers, publicRepos: profile.public_repos, repos: top,
    };
    const text = [
      `GitHub ${user}: ${data.name}. ${data.bio}`.trim(),
      data.location && `Location: ${data.location}`,
      `${data.publicRepos} public repositories, ${data.followers} followers.`,
      ...top.map((r) => `- ${r.name} (${[r.language, `${r.stars}★`, ...r.topics].filter(Boolean).join(', ')}): ${r.description}${r.homepage ? ` [${r.homepage}]` : ''}`),
      readme && `Profile README:\n${clip(readme, 3000)}`,
    ].filter(Boolean).join('\n');
    return { status: 'ok', url, text, data };
  } catch (error) {
    return { status: 'failed', url, note: error.status === 404 ? 'No GitHub user with that name' : `GitHub could not be read (${error.message})` };
  }
}

async function readCodeforces(value) {
  const handle = handleFrom(value, ['codeforces.com']);
  if (!handle || !/^[\w.-]{1,24}$/.test(handle)) return { status: 'failed', note: 'Enter a Codeforces handle or profile URL' };
  const url = `https://codeforces.com/profile/${handle}`;
  try {
    const body = await fetchJson(`https://codeforces.com/api/user.info?handles=${encodeURIComponent(handle)}`);
    const u = body.result?.[0];
    if (!u) return { status: 'failed', url, note: 'No Codeforces user with that handle' };
    const data = { rating: u.rating ?? null, maxRating: u.maxRating ?? null, rank: u.rank || 'unrated', maxRank: u.maxRank || '' };
    return { status: 'ok', url, data, text: `Codeforces ${handle}: rating ${data.rating ?? 'unrated'} (${data.rank}), max ${data.maxRating ?? '-'} (${data.maxRank}).` };
  } catch (error) {
    return { status: 'failed', url, note: `Codeforces could not be read (${error.message})` };
  }
}

const BLOCKED = /^Title: (?:Sign Up|Log ?in|Just a moment|Access Denied|Security Check)|authwall|Performing security verification|requiring CAPTCHA/im;

// Pages that need a browser (portfolio sites, X profiles) are read through Jina Reader as Markdown.
async function readPage(value, label) {
  let url;
  try {
    url = publicUrl(/^https?:\/\//i.test(value) ? value : `https://${value}`).href;
  } catch {
    return { status: 'failed', note: `Enter a public ${label} URL` };
  }
  try {
    const { text } = await fetchText(`https://r.jina.ai/${url}`, { accept: 'text/plain', timeoutMs: 45_000 });
    if (BLOCKED.test(text.slice(0, 3000))) return { status: 'failed', url, note: `${label} asked for a sign-in or a bot check` };
    const body = text.split(/^Markdown Content:\s*$/m).pop()
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
    if (body.length < 40) return { status: 'failed', url, note: `${label} returned no readable text` };
    return { status: 'ok', url, text: clip(body, 6000) };
  } catch (error) {
    return { status: 'failed', url, note: `${label} could not be read (${error.message})` };
  }
}

function xUrl(value) {
  const handle = handleFrom(value, ['x.com', 'twitter.com']);
  return handle && /^\w{1,15}$/.test(handle) ? `https://x.com/${handle}` : null;
}

export const READERS = {
  github: readGithub,
  linkedin: async (value) => ({ status: 'link', url: value, note: 'LinkedIn requires sign-in. Upload your LinkedIn “Save to PDF” export in the first step instead.' }),
  x: async (value) => {
    const url = xUrl(value);
    if (!url) return { status: 'failed', note: 'Enter an X handle or profile URL' };
    const read = await readPage(url, 'X');
    // Only the bio area is reliable; posts often need a sign-in.
    return read.status === 'ok' ? { ...read, text: clip(read.text, 1500) } : read;
  },
  portfolio: (value) => readPage(value, 'Portfolio'),
  blog: (value) => readPage(value, 'Blog'),
  resume: (value) => readPage(value, 'Resume link'),
  codeforces: readCodeforces,
  leetcode: async (value) => ({ status: 'link', url: value, note: 'LeetCode blocks automated reading. Add your rating or solved count under Achievements.' }),
};

// Reads every filled link; at most three sites at a time.
export async function readSocials(socials) {
  const entries = Object.entries(socials).filter(([kind, value]) => READERS[kind] && value);
  const results = {};
  for (let i = 0; i < entries.length; i += 3) {
    await Promise.all(entries.slice(i, i + 3).map(async ([kind, value]) => {
      results[kind] = { ...(await READERS[kind](value)), input: value, fetchedAt: new Date().toISOString() };
    }));
  }
  return results;
}
