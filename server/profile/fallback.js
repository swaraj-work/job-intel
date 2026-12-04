import { sanitizeProfile } from './model.js';

// Without an AI key, imports still pick up profile links and well-known skill names.
const LINKS = [
  ['github', /\bhttps?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9-]+\/?(?=[\s)\]>,]|$)/i],
  ['linkedin', /\bhttps?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[\w-]+\/?/i],
  ['x', /\bhttps?:\/\/(?:www\.)?(?:x|twitter)\.com\/\w{1,15}\/?(?=[\s)\]>,]|$)/i],
  ['leetcode', /\bhttps?:\/\/(?:www\.)?leetcode\.com\/(?:u\/)?[\w-]+\/?/i],
  ['codeforces', /\bhttps?:\/\/(?:www\.)?codeforces\.com\/profile\/[\w.-]+/i],
];

const SKILLS = ['JavaScript', 'TypeScript', 'Python', 'Java', 'Go', 'Rust', 'C++', 'C#', 'Kotlin', 'Swift', 'SQL',
  'React', 'Next.js', 'Vue', 'Angular', 'Svelte', 'Node.js', 'Express', 'NestJS', 'Django', 'Flask', 'FastAPI', 'Spring Boot',
  'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'SQLite', 'GraphQL', 'REST APIs', 'Docker', 'Kubernetes', 'AWS', 'GCP', 'Azure',
  'Tailwind', 'Git', 'Linux', 'TensorFlow', 'PyTorch', 'LangChain', 'LLMs', 'Machine Learning', 'Firebase', 'Supabase', 'Flutter', 'React Native'];
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function fallbackExtract(text) {
  const socials = {};
  for (const [kind, re] of LINKS) {
    const m = text.match(re);
    if (m) socials[kind] = m[0].replace(/\/$/, '');
  }
  const list = SKILLS.filter((skill) => new RegExp(`(?:^|[^\\w+#.])${escape(skill)}(?![\\w+#])`, 'i').test(text));
  return sanitizeProfile({ socials, skills: { list } });
}
