import { ref } from 'vue';

const apiUrl = ref('');

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/** Trouve l'adresse du backend et attend qu'il réponde (10 s au plus). */
async function initApi() {
  if (window.location.protocol.startsWith('http')) {
    apiUrl.value = '/api';
  } else if (window.electronAPI) {
    let config = await window.electronAPI.getApiConfig();
    while (!config) {
      await sleep(500);
      config = await window.electronAPI.getApiConfig();
    }
    apiUrl.value = config.baseUrl;
  }
  for (let tries = 0; tries < 20; tries++) {
    try {
      // En dev, le proxy de Vite répond 500 tant que le backend n'est pas prêt
      if ((await fetch(`${apiUrl.value}/auth/me`, { credentials: 'include' })).status < 500) return;
    } catch { /* pas encore prêt */ }
    await sleep(500);
  }
}

const send = (path, { method = 'GET', body } = {}) => fetch(apiUrl.value + path, {
  method,
  credentials: 'include',
  ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
});

/** Appelle le backend et rend le JSON. Lève une erreur avec `status` et `data` si la réponse est en échec. */
async function request(path, options) {
  const res = await send(path, options);
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `Erreur ${res.status}`), { status: res.status, data });
  return data;
}

export const useApi = () => ({ initApi, send, request });
