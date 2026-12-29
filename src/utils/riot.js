// Lecture des données Riot renvoyées par le backend : rangs, bilans, icônes.

export const QUEUES = { soloq: 'SoloQ', flex: 'Flex' };

const TIERS = {
  IRON: 'Fer', BRONZE: 'Bronze', SILVER: 'Argent', GOLD: 'Or', PLATINUM: 'Platine', EMERALD: 'Émeraude',
  DIAMOND: 'Diamant', MASTER: 'Maître', GRANDMASTER: 'Grand maître', CHALLENGER: 'Challenger'
};
const TIER_ORDER = Object.keys(TIERS);
const NO_DIVISION = ['MASTER', 'GRANDMASTER', 'CHALLENGER'];
const DIVISION_SCORE = { IV: 100, III: 200, II: 300, I: 400 };

const ROLES = {
  TOP: ['Top', 'top'], JUNGLE: ['Jungle', 'jungle'],
  MIDDLE: ['Mid', 'middle'], MID: ['Mid', 'middle'],
  BOTTOM: ['Bot', 'bottom'], BOT: ['Bot', 'bottom'],
  UTILITY: ['Support', 'support'], SUPPORT: ['Support', 'support']
};

/** « Zephyr#EUW » => { name: 'Zephyr', tag: '#EUW' } */
export const splitRiotId = (riotId) => {
  const [name, tag] = (riotId || '').split('#');
  return { name: name || 'Compte sans nom', tag: tag ? `#${tag}` : '' };
};

export const tierLabel = ({ tier, rank }) => {
  const key = tier.toUpperCase();
  const name = TIERS[key] || tier;
  return rank && !NO_DIVISION.includes(key) ? `${name} ${rank}` : name;
};

export const rankScore = (rank) => {
  if (!rank?.tier) return -1;
  return TIER_ORDER.indexOf(rank.tier.toUpperCase()) * 1000 + (DIVISION_SCORE[rank.rank] || 0) + (rank.lp || 0);
};

export const accountRank = (account, queue) => (queue === 'flex' ? account.Elo_Flex : account.Elo_SoloQ) || null;

/** Rang à afficher : celui de la file choisie, sinon celui de l'autre file (otherQueue dit laquelle). */
export const shownRank = (account, queue) => {
  const rank = accountRank(account, queue);
  if (rank?.tier) return { ...rank, otherQueue: null };
  const other = queue === 'flex' ? 'soloq' : 'flex';
  const fallback = accountRank(account, other);
  return fallback?.tier ? { ...fallback, otherQueue: other } : null;
};

/** Bilan de la saison classée, sinon celui des dernières parties. null si aucune partie. */
export const record = (rank, stats) => {
  const season = (rank?.wins || 0) + (rank?.losses || 0);
  if (season > 0) return { winrate: Math.round((rank.wins / season) * 100), games: season };
  if (stats?.total_games > 0) return { winrate: Math.round(stats.winrate || 0), games: stats.total_games };
  return null;
};

export const winTone = (winrate) => (winrate >= 55 ? 'is-good' : winrate < 50 ? 'is-bad' : '');

export const topChampions = (stats) => (stats?.best_champions || []).slice(0, 3);

export const championIcon = (name) => `/assets/champions/${name === 'FiddleSticks' ? 'Fiddlesticks' : name}.png`;
export const rankIcon = (tier) => `/assets/ranks/${tier.toLowerCase()}.png`;

/** { label, icon } ou null si le rôle est inconnu. */
export const roleInfo = (role) => {
  const found = ROLES[role?.toUpperCase()];
  return found ? { label: found[0], icon: `/assets/roles/${found[1]}.svg` } : null;
};

/** Deuxième ligne du rang : LP, puis ce qu'il faut savoir (autre file, ou rang de la saison passée). */
export const rankDetail = (rank) => {
  const lp = `${rank.lp || 0} LP`;
  if (rank.otherQueue) return `${lp} en ${QUEUES[rank.otherQueue]}`;
  return (rank.wins || 0) + (rank.losses || 0) === 0 ? `${lp}, saison passée` : lp;
};
