// Le vrai serveur, assemblé comme dans l'application installée et lancé comme par Electron.
const esbuild = require('esbuild');
const { fork } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '../..');
const KEY = 'ab'.repeat(32); // clé de la base d'essai
const OLD_BASE = path.join(__dirname, 'fixtures/base-44cd468.sqlite3'); // créée par la version 44cd468, données inventées

async function buildBackend() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'savana-backend-'));
  const script = path.join(home, 'backend/server.mjs');
  await esbuild.build({
    entryPoints: [path.join(root, 'server/server.js')], outfile: script, bundle: true, platform: 'node', format: 'esm', logLevel: 'error',
    banner: { js: 'import{createRequire as _r}from"module";import{fileURLToPath as _f}from"url";import{dirname as _d}from"path";const require=_r(import.meta.url);const __filename=_f(import.meta.url);const __dirname=_d(__filename);' }
  });
  fs.copyFileSync(path.join(root, 'node_modules/sql.js/dist/sql-wasm.wasm'), path.join(home, 'backend/sql-wasm.wasm'));
  const running = new Set();

  return {
    /** Dossier de données neuf, avec la base donnée (contenu ou rien). */
    userData(base) {
      const dir = fs.mkdtempSync(path.join(home, 'data-'));
      if (base !== undefined) fs.writeFileSync(path.join(dir, 'smurfs.db'), base);
      return dir;
    },
    /** Lance le serveur et rend son premier message (PORT ou START_ERROR), ou { type: 'EXIT' }. */
    async start(dir, env = {}) {
      const child = fork(script, [], {
        env: { PATH: process.env.PATH, ELECTRON_MODE: 'true', USER_DATA_PATH: dir, SAVANA_DB_KEY: KEY, ...env }, stdio: ['ignore', 'pipe', 'pipe', 'ipc']
      });
      let log = '';
      for (const s of [child.stdout, child.stderr]) s.on('data', d => { log += d; });
      running.add(child);
      const exited = new Promise(resolve => child.once('exit', (code) => { running.delete(child); resolve({ type: 'EXIT', code }); }));
      const message = await Promise.race([new Promise(resolve => child.once('message', resolve)), exited]);
      if (message.type !== 'PORT') await exited;
      return {
        ...message,
        log: () => log,
        api: async (url, body, method = body ? 'POST' : 'GET') => {
          const res = await fetch(`http://localhost:${message.port}/api${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
          return { status: res.status, body: await res.json() };
        },
        stop: () => { child.kill('SIGKILL'); return exited; }
      };
    },
    async clean() {
      for (const child of running) child.kill('SIGKILL');
      fs.rmSync(home, { recursive: true, force: true });
    }
  };
}

module.exports = { buildBackend, KEY, OLD_BASE };
