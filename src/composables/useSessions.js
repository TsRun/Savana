import { ref } from 'vue';
import { useApi } from './useApi';
import { useToasts } from './useToasts';
import { useConfirm } from './useConfirm';
import { accountName, SESSION_OLD_DAYS, useAccounts } from './useAccounts';
import { agoLabel, daysAgo } from '../utils/dates';

const { request } = useApi();
const { showToast } = useToasts();
const { showConfirm, confirmed, answer } = useConfirm();
const { desktop, accounts, fetchAccounts, fetchCredentials, saveCredentials } = useAccounts();

const DESKTOP_ONLY = 'Disponible seulement dans l\'application installée';

// Reconnexion de tous les comptes en cours : bloque les autres actions de session
const redoingAll = ref(false);
let stopped = false;
// Nombre d'ouvertures de LoL en cours : une nouvelle demande remplace la précédente
const opening = ref(0);

const NOT_OPENED = {
  'session-refused': 'Riot refuse la session',
  'riot-silent': 'Riot est ouvert, mais n\'indique pas si le compte est connecté. Réessaie.',
  'riot-closed': 'Riot se ferme tout seul. Réessaie.',
  'launch-refused': 'Riot est connecté, mais refuse de lancer LoL. Clique sur « Jouer » dans Riot.',
  'league-closed': 'LoL se referme dès qu\'il démarre, même après plusieurs essais. Regarde s\'il affiche un message, ou redémarre le PC.',
  'riot-background': 'Riot reste en arrière-plan. Ferme-le depuis la zone de notification de Windows, puis réessaie.',
  timeout: 'Riot n\'a pas ouvert LoL à temps. Regarde s\'il affiche une mise à jour ou un message.'
};

/** 'ok' (à essayer, quel que soit son âge), 'refused' (Riot a refusé celle-ci) ou 'missing' */
export const sessionState = (account) => {
  if (!account.hasSession) return 'missing';
  return account.sessionRefused ? 'refused' : 'ok';
};

/** Indication sous le bouton de la ligne, '' s'il n'y a rien à dire. */
export const sessionHint = (account) => {
  if (sessionState(account) === 'refused') return 'Refusée par Riot';
  const age = account.hasSession ? daysAgo(account.sessionSavedAt) : null;
  return age > SESSION_OLD_DAYS ? `Session de ${age} jours` : '';
};

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// === COMPTE CONNECTÉ À RIOT ===

/** { state, loggedIn, puuid, riotId } du client Riot. Son nom arrive parfois quelques secondes après la connexion. */
async function readRiotAccount() {
  for (let tries = 0; ; tries++) {
    const login = await desktop.readRiotAccount();
    if (!login.loggedIn || login.riotId || tries === 4) return login;
    await wait(1000);
  }
}

/** Même chose, avec `account` : le compte de Savana connecté, ou null s'il n'est pas reconnu. */
const readRiotLogin = async () => {
  const login = await readRiotAccount();
  if (!login.loggedIn) return { ...login, account: null };
  const { id } = await request('/smurfs/identify', { method: 'POST', body: { puuid: login.puuid, riotId: login.riotId } })
    .catch(() => ({ id: null }));
  return { ...login, account: accounts.value.find(a => a.id === id) || null };
};

/** À dire quand Riot n'a pas de compte connecté. */
export const notLoggedIn = ({ state }) => (state === 'out' ? 'Riot n\'est connecté à aucun compte' : 'Riot est fermé ou ne répond pas');

/**
 * Enregistre la session ouverte dans Riot pour ce compte. Lève une erreur, sans toucher à la session
 * déjà enregistrée, si personne n'est connecté ou si c'est un autre compte.
 * Compte non reconnu : `ask` demande à l'utilisateur, sinon c'est un refus.
 */
const storeSession = async (account, { ask = false } = {}) => {
  const login = await readRiotLogin();
  if (!login.loggedIn) throw new Error(notLoggedIn(login));
  if (login.account && login.account.id !== account.id) throw new Error(`Riot est connecté à ${accountName(login.account)}`);
  if (!login.account) {
    const connected = login.riotId || 'un compte sans nom lisible';
    const ok = ask && await confirmed({
      title: 'Est-ce le bon compte ?',
      message: `Riot est connecté à ${connected}, que Savana ne reconnaît pas.\nEnregistrer sa session pour ${account.Pseudo} ? Elle remplacera celle qui existe.`,
      confirmText: 'Oui, enregistrer',
      cancelText: 'Non'
    });
    if (!ok) throw new Error(`Riot est connecté à ${connected}, que Savana ne reconnaît pas`);
  }

  const res = await desktop.saveSession(account.SessionKey);
  if (!res.success) throw new Error(res.error || 'erreur inconnue');
};

/**
 * Affiche les identifiants, sous `intro`, pendant que l'utilisateur se connecte dans Riot.
 * La fenêtre se valide seule dès que la connexion est détectée.
 * @returns {Promise<'confirm'|'cancel'|'third'>}
 */
const askManualLogin = async (account, { title, intro = '', cancelText, thirdText = '' }) => {
  let done = false;
  desktop.waitRiotLogin({ timeout: 120000 }).then(res => { if (!done && res.loggedIn) answer('confirm'); });

  const current = await fetchCredentials(account.id).catch(() => null);
  const before = { username: current?.username || account.UserName || '', password: current?.password || '' };
  const { action, data } = await showConfirm({
    title,
    message: `${intro && `${intro}\n`}Connecte-toi à ${accountName(account)} dans le client Riot, en cochant « Rester connecté ».\nSavana détecte la connexion et enregistre la session.`,
    confirmText: 'C\'est fait',
    cancelText,
    thirdText,
    locked: true,
    inputs: [
      { key: 'username', label: 'Identifiant', value: before.username },
      { key: 'password', label: 'Mot de passe', type: 'password', value: before.password }
    ]
  });
  done = true;
  if (action !== 'confirm') return action; // annulé ou passé : rien de ce qui est saisi n'est gardé

  const username = data.username.trim();
  const password = data.password.trim();
  if (username !== before.username || password !== before.password) {
    try {
      // Seulement ce qui a changé : un champ non chargé et laissé vide n'écrase rien
      await saveCredentials(account.id, {
        username: username !== before.username ? username : undefined,
        password: password !== before.password ? password : undefined
      });
    } catch (err) {
      showToast(`Identifiants non enregistrés : ${err.message}`, 'error');
    }
  }
  return action;
};

// === ACTIONS ===

/** Ferme Riot et relance LoL avec la session de ce compte. */
async function connect(account) {
  if (!desktop) return showToast(DESKTOP_ONLY, 'error');
  const name = accountName(account);
  const ok = await confirmed({
    title: `Se connecter à ${name} ?`,
    message: 'Riot et LoL vont se fermer, puis se rouvrir sur ce compte.',
    confirmText: 'Se connecter'
  });
  if (!ok) return;
  await openSession(account);
}

// Riot est ouvert sur son écran de connexion : il suffit de s'y connecter
const TO_SIGN_IN = ['session-refused', 'signed-out'];

/** Attend que LoL soit ouvert. Rend 'opened', 'session-refused', 'signed-out' ou 'cancelled', et lève une erreur sinon. */
const waitForLeague = async (open) => {
  opening.value++;
  try {
    const res = await open();
    if (!res.success) throw new Error(res.error || 'erreur inconnue');
    if (res.opened) return 'opened';
    if (TO_SIGN_IN.includes(res.reason) || res.reason === 'cancelled') return res.reason;
    throw new Error(NOT_OPENED[res.reason] || 'erreur inconnue');
  } finally {
    opening.value--;
  }
};

const announceOpened = (name) => showToast(`LoL est ouvert sur ${name}`, 'success');

/** Une fois LoL ouvert, garde la session que Riot renouvelle. En arrière-plan : un échec laisse la copie d'avant. */
const renewSession = (account) => desktop.renewSession(account.SessionKey)
  .then(({ renewed }) => (renewed ? fetchAccounts() : null))
  .catch(err => console.error('Session non renouvelée :', err));

const announceNotOpened = (name, reason) => showToast(`LoL n'est pas ouvert sur ${name} : ${reason}`, 'error');

/** Change de compte avec la session enregistrée. Si Riot la refuse, propose de la refaire. */
const openSession = async (account) => {
  const name = accountName(account);
  try {
    const result = await waitForLeague(() => desktop.loadSession(account.SessionKey));
    await fetchAccounts(); // session refusée, ou qui ne l'est plus
    if (result === 'opened') {
      announceOpened(name);
      renewSession(account);
    }
    if (result === 'session-refused') await signInAndOpen(account, `Riot refuse la session de ${name} : elle a expiré ou a été fermée.`);
    if (result === 'signed-out') await signInAndOpen(account, `Riot s'est déconnecté de ${name} avant d'ouvrir LoL.`);
  } catch (err) {
    announceNotOpened(name, err.message);
  }
};

/** Connexion à la main dans Riot déjà ouvert, puis session enregistrée et LoL ouvert. */
const signInAndOpen = async (account, intro) => {
  await desktop.resetAbortFlag();
  const answered = await askManualLogin(account, { title: `Refaire la session de ${accountName(account)}`, intro, cancelText: 'Annuler' });
  if (answered !== 'confirm') return await desktop.abortRiotOperations();
  await wait(1000); // Riot finit d'écrire ses jetons
  await storeAndOpen(account);
};

/** Enregistre la session ouverte dans Riot, puis ouvre LoL. */
const storeAndOpen = async (account) => {
  const name = accountName(account);
  try {
    await storeSession(account, { ask: true });
    showToast(`Session de ${name} enregistrée`, 'success');
  } catch (err) {
    return showToast(`Session de ${name} non enregistrée : ${err.message}`, 'error');
  }
  await fetchAccounts();
  try {
    const result = await waitForLeague(() => desktop.openLeague());
    if (result === 'opened') {
      announceOpened(name);
      renewSession(account);
    }
    // Pas de nouvelle fenêtre : l'utilisateur vient de se connecter, il tournerait en rond
    if (TO_SIGN_IN.includes(result)) announceNotOpened(name, 'Riot n\'est connecté à aucun compte');
  } catch (err) {
    announceNotOpened(name, err.message);
  }
};

/** Arrête l'ouverture de LoL en cours. Riot reste ouvert. */
const stopOpening = () => desktop?.abortRiotOperations();

/** Enregistre la session du compte, en passant par une connexion dans Riot s'il n'y est pas déjà connecté, puis ouvre LoL. */
async function redoSession(account) {
  if (!desktop) return showToast(DESKTOP_ONLY, 'error');
  const name = accountName(account);
  try {
    const login = await readRiotLogin();
    if (login.account?.id !== account.id) {
      const { action } = await showConfirm({
        title: `Refaire la session de ${name}`,
        message: `${sessionNote(account)}\nRiot et LoL vont se fermer, puis Riot s'ouvre pour que tu te connectes à ce compte. LoL s'ouvre ensuite.`,
        confirmText: 'Ouvrir Riot',
        thirdText: account.hasSession ? 'Essayer la session actuelle' : ''
      });
      if (action === 'third') return await openSession(account);
      if (action !== 'confirm') return;

      await openRiotOnly();
      await signInAndOpen(account);
    } else {
      await storeAndOpen(account);
    }
  } catch (err) {
    showToast(`Session de ${name} non refaite : ${err.message}`, 'error');
  }
}

/** Riot sans LoL, pour s'y connecter à la main. */
const openRiotOnly = async () => {
  const res = await desktop.launchRiotOnly();
  if (!res.success) throw new Error(res.error || 'Riot ne s\'ouvre pas');
};

const sessionNote = (account) => {
  if (!account.hasSession) return 'Aucune session enregistrée pour ce compte.';
  const refused = sessionState(account) === 'refused' ? ', refusée par Riot au dernier essai' : '';
  return `Session enregistrée ${agoLabel(daysAgo(account.sessionSavedAt) ?? 0)}${refused}.`;
};

/** Efface la session enregistrée, sans toucher au compte. */
async function forgetSession(account) {
  const name = accountName(account);
  const ok = await confirmed({
    title: `Effacer la session de ${name} ?`,
    message: 'Le compte reste dans Savana, mais il faudra refaire sa session pour s\'y connecter en un clic.',
    confirmText: 'Effacer la session',
    type: 'danger'
  });
  if (!ok) return;
  try {
    const res = await desktop.deleteSession(account.SessionKey);
    if (!res.success) throw new Error(res.error || 'erreur inconnue');
    showToast(`Session de ${name} effacée`, 'success');
  } catch (err) {
    showToast(`Session non effacée : ${err.message}`, 'error');
  }
  await fetchAccounts();
}

/** Déconnecte Riot : ferme Riot et LoL, et supprime la session active. */
async function signOut() {
  if (!desktop) return showToast(DESKTOP_ONLY, 'error');
  const ok = await confirmed({
    title: 'Se déconnecter de Riot ?',
    message: 'Riot et LoL vont se fermer, puis Riot se rouvre sans compte. Les sessions enregistrées dans Savana ne changent pas.',
    confirmText: 'Fermer Riot et LoL',
    type: 'danger'
  });
  if (!ok) return;
  try {
    const res = await desktop.resetRiotClient();
    if (!res.success) throw new Error(res.error || 'erreur inconnue');
    showToast('Riot est déconnecté', 'success');
  } catch (err) {
    showToast(`Déconnexion impossible : ${err.message}`, 'error');
  }
}

// === TOUTES LES SESSIONS ===

/** Un compte de la série. Rend 'saved', 'skipped' ou 'stopped'. */
const redoOne = async (account, position, total) => {
  const label = `[${position}/${total}] ${accountName(account)}`; // la barre d'état en tire l'avancement
  let loggedIn = false;
  let intro = '';
  const res = account.hasSession
    ? await desktop.loadSessionRiotOnly(account.SessionKey, { timeout: 25000, label })
    : { success: false, error: 'no-session' };
  if (stopped) return 'stopped';
  if (res.success) {
    loggedIn = res.clientStarted && (await desktop.checkRiotLogin()).loggedIn;
    if (!res.clientStarted) intro = 'Riot met du temps à s\'ouvrir. S\'il ne s\'affiche pas, passe ce compte.';
  } else if (res.error === 'no-session') {
    await openRiotOnly(); // session absente ou illisible
  } else {
    throw new Error(res.error || 'Riot ne s\'ouvre pas');
  }
  if (stopped) return 'stopped';

  if (!loggedIn) {
    const action = await askManualLogin(account, { title: `Compte ${position} sur ${total} : ${accountName(account)}`, intro, cancelText: 'Passer ce compte', thirdText: 'Tout arrêter' });
    if (stopped || action === 'third') return 'stopped';
    if (action !== 'confirm') return 'skipped';
  }
  await wait(1000); // Riot finit d'écrire ses jetons
  if (stopped) return 'stopped';
  await storeSession(account);
  return 'saved';
};

/** Reconnecte chaque compte l'un après l'autre et réenregistre sa session, puis remet la session de départ. */
async function redoAllSessions() {
  if (!desktop) return showToast(DESKTOP_ONLY, 'error');
  if (redoingAll.value) return;
  if (!accounts.value.length) return showToast('Aucun compte enregistré', 'error');
  const ok = await confirmed({
    title: 'Refaire toutes les sessions ?',
    message: 'Savana ouvre Riot pour chaque compte et réenregistre sa session. Quand la session actuelle ne marche plus, tu te connectes toi-même.\nRiot et LoL vont se fermer, puis Savana remet le compte connecté au départ.',
    confirmText: 'Commencer'
  });
  if (!ok) return;

  redoingAll.value = true;
  stopped = false;
  await desktop.resetAbortFlag();
  const list = [...accounts.value];
  const count = { saved: 0, skipped: 0 };
  const failures = [];
  const problems = []; // ce qui a échoué en dehors des comptes
  let toPutBack = false;
  let alreadyDone = null;

  try {
    // Le compte déjà connecté est enregistré tout de suite, sans fermer Riot
    try {
      const login = await readRiotLogin();
      if (login.loggedIn) {
        const backup = await desktop.backupRiotSession();
        toPutBack = backup.success;
        if (!backup.success) problems.push(`Le compte connecté au départ n'est pas remis : ${backup.error || 'erreur inconnue'}`);
        const account = list.find(a => a.id === login.account?.id);
        if (account) {
          await storeSession(account);
          alreadyDone = account.id;
          count.saved++;
        }
      }
    } catch (err) {
      console.error('Compte connecté non enregistré, repris avec les autres :', err);
    }

    for (const [i, account] of list.entries()) {
      if (stopped) break;
      if (account.id === alreadyDone) continue;
      const name = accountName(account);
      try {
        const result = await redoOne(account, i + 1, list.length);
        if (result === 'stopped') { stopped = true; break; }
        count[result]++;
      } catch (err) {
        failures.push(`${name} : ${err.message}`);
        showToast(`Session de ${name} non enregistrée : ${err.message}`, 'error');
      }
    }

    desktop.updateLaunchStatus({ status: 'idle' });
    if (toPutBack) {
      const back = await desktop.restoreRiotSession().catch(err => ({ success: false, error: err.message }));
      if (!back.success) problems.push(`Compte connecté au départ non remis : ${back.error || 'erreur inconnue'}`);
    }
  } finally {
    redoingAll.value = false;
  }

  await fetchAccounts();
  const parts = [`enregistrées : ${count.saved}`];
  if (count.skipped) parts.push(`passées : ${count.skipped}`);
  if (failures.length) parts.push(`en échec : ${failures.length}`);
  const errors = [...failures, ...problems];
  showToast([`${stopped ? 'Arrêté' : 'Terminé'}. Sessions ${parts.join(', ')}`, ...errors].join('\n'), errors.length ? 'error' : 'success');
}

/** Arrête la série après l'étape en cours. */
function stopRedoAll() {
  stopped = true;
  desktop?.abortRiotOperations();
  answer('third');
}

export const useSessions = () => ({
  readRiotAccount, redoingAll, opening, stopOpening, connect, redoSession, forgetSession, signOut, redoAllSessions, stopRedoAll
});
