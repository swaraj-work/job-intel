import { q } from '../db.js';

// Stores a classified Reddit hiring post once; the same URL or title is never stored twice.
// Returns true when a new row was written.
export function saveIntel(intel, item, source, rawId) {
  const title = intel.title || item.title;
  if (q.get('SELECT 1 FROM intel WHERE url = ? OR title = ?', item.url, title)) return false;
  q.run(`INSERT INTO intel(raw_item_id, source_id, category, title, summary, so_what, importance, url, published_at, meta, score)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  rawId, source.id, intel.category, title, intel.summary || '', intel.so_what,
  Math.max(1, Math.min(3, intel.importance || 2)), item.url, item.published_at, JSON.stringify(intel.meta || {}), intel.score ?? null);
  return true;
}
