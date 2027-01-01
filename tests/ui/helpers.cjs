// Charge un module de src/ avec esbuild, comme le ferait Vite, sans navigateur.
const path = require('node:path');
const { build } = require('esbuild');

const ROOT = path.join(__dirname, '../..');

/** Exports des modules demandés, avec un état neuf à chaque appel. */
async function loadModules(...files) {
  const { outputFiles } = await build({
    stdin: { contents: files.map(f => `export * from './src/${f}';`).join('\n'), resolveDir: ROOT },
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent'
  });
  const module = { exports: {} };
  // Les longues minuteries (messages affichés 6 s) ne retiennent pas la fin des tests
  const timer = (fn, ms, ...args) => {
    const id = setTimeout(fn, ms, ...args);
    return ms >= 3000 ? id.unref() : id;
  };
  new Function('module', 'exports', 'require', 'setTimeout', outputFiles[0].text)(module, module.exports, require, timer);
  return module.exports;
}

module.exports = { loadModules };
