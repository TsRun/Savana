/** Date SQLite (« 2026-12-29 10:00:00 », en UTC mais sans le dire) en millisecondes. 0 si absente ou illisible. */
export function sqliteTime(value) {
  if (!value) return 0;
  const text = String(value);
  return Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.test(text) ? `${text.slice(0, 19).replace(' ', 'T')}Z` : text) || 0;
}
