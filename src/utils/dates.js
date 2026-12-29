const DAY_MS = 24 * 60 * 60 * 1000;

// SQLite écrit « 2026-12-29 17:04:00 » en UTC, sans le dire
export const parseDate = (value) => {
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) return new Date(`${value.replace(' ', 'T')}Z`);
  return new Date(value);
};

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Nombre de jours de calendrier écoulés, null si la date manque. */
export const daysAgo = (value) => {
  if (!value) return null;
  return Math.max(0, Math.round((startOfDay(new Date()) - startOfDay(parseDate(value))) / DAY_MS));
};

/** « aujourd'hui », « hier », « il y a 3 jours » */
export const agoLabel = (days) => (days === 0 ? "aujourd'hui" : days === 1 ? 'hier' : `il y a ${days} jours`);

export const dayLabel = (value) => {
  const date = parseDate(value);
  const options = { day: 'numeric', month: 'long' };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
  return date.toLocaleDateString('fr-FR', options);
};

/** « Aujourd'hui, 18:12 », « Hier, 9:30 », « 27 décembre, 18:12 » */
export const momentLabel = (value) => {
  const days = daysAgo(value);
  const day = days === 0 ? "Aujourd'hui" : days === 1 ? 'Hier' : dayLabel(value);
  return `${day}, ${parseDate(value).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
};

export const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
