// Le serveur local : le lancer, et le dire à l'utilisateur quand il ne démarre pas ou s'arrête.
// Sans dépendance à Electron : main.cjs donne `launch`, `ask`...

const QUIT = 'Quitter';
const RETRY = 'Réessayer';
const RESTORE = 'Reprendre la copie';

/**
 * @param {object} deps
 * @param {(env: object) => import('child_process').ChildProcess} deps.launch
 * @param {(port: number) => void} deps.onPort serveur prêt
 * @param {(question: { title: string, message: string, buttons: string[] }) => Promise<string>} deps.ask rend le bouton choisi
 * @param {() => void} deps.quit
 */
function createBackend({ launch, onPort, ask, quit }) {
  let child = null;

  function start({ restore = false } = {}) {
    let startError = null;
    let ready = false;
    let current;
    try {
      current = launch(restore ? { SAVANA_RESTORE_DB: '1' } : {});
    } catch (err) {
      return failed({ message: err.message });
    }
    child = current;

    current.on('message', (msg) => {
      if (msg?.type === 'START_ERROR') startError = msg;
      if (msg?.type === 'PORT') {
        ready = true;
        onPort(msg.port);
      }
    });
    const ended = (message) => {
      if (child !== current) return; // arrêt demandé, ou déjà signalé
      child = null;
      return failed(startError || { message });
    };
    current.on('error', (err) => ended(err.message));
    current.on('exit', () => ended(ready
      ? 'La partie de Savana qui gère tes comptes s\'est arrêtée.'
      : 'La partie de Savana qui gère tes comptes n\'a pas démarré.'));
  }

  async function failed({ message, canRestore }) {
    const buttons = [...(canRestore ? [RESTORE] : []), RETRY, QUIT];
    const answer = await ask({ title: 'Savana ne peut pas continuer', message, buttons });
    if (answer === QUIT) return quit();
    return start({ restore: answer === RESTORE });
  }

  function stop() {
    const running = child;
    child = null;
    running?.kill();
  }

  return { start, stop, isRunning: () => !!child };
}

module.exports = { createBackend };
