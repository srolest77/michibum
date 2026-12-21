// Única función serverless: Vercel la publica en /api/room
import { handle } from '../lib/api.js';
import { createStore } from '../lib/store.js';

let store;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Usa POST' });
  try {
    store ??= createStore();
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    res.status(200).json(await handle(store, body));
  } catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Error en el servidor, vuelve a intentarlo' });
  }
}
