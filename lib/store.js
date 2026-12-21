// Almacén del estado de cada sala.
// En Vercel usa Upstash Redis (gratis desde el Marketplace de Vercel).
// En local, sin variables de entorno, usa memoria para que puedas probar con `npm run dev`.
import { Redis } from '@upstash/redis';

const TTL = 60 * 60 * 8; // las salas se borran solas tras 8 horas sin actividad

// Escribe el estado solo si nadie lo ha cambiado desde que lo leímos (evita pisar jugadas simultáneas).
const CAS = `
local cur = redis.call('GET', KEYS[2])
if not cur then cur = '0' end
if cur ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[4]))
redis.call('SET', KEYS[2], ARGV[3], 'EX', tonumber(ARGV[4]))
return 1
`;

const kState = (c) => `michibum:s:${c}`;
const kVer = (c) => `michibum:v:${c}`;

export function createStore() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

  if (!url || !token) {
    if (process.env.VERCEL) {
      const e = new Error('Falta conectar la base de datos: añade Upstash Redis al proyecto en Vercel (Storage) y vuelve a desplegar.');
      e.status = 503;
      throw e;
    }
    return memoryStore();
  }

  const r = new Redis({ url, token, automaticDeserialization: false });
  return {
    async getVersion(code) {
      const v = await r.get(kVer(code));
      return v == null ? null : Number(v);
    },
    async load(code) {
      const [st, v] = await r.mget(kState(code), kVer(code));
      return { state: st ? JSON.parse(st) : null, v: v == null ? 0 : Number(v) };
    },
    async cas(code, expected, state) {
      const res = await r.eval(CAS, [kState(code), kVer(code)], [String(expected), JSON.stringify(state), String(state.v), String(TTL)]);
      return Number(res) === 1;
    },
  };
}

function memoryStore() {
  const rooms = new Map();
  return {
    async getVersion(code) { return rooms.has(code) ? rooms.get(code).v : null; },
    async load(code) {
      const r = rooms.get(code);
      return r ? { state: JSON.parse(r.json), v: r.v } : { state: null, v: 0 };
    },
    async cas(code, expected, state) {
      const cur = rooms.get(code)?.v ?? 0;
      if (cur !== expected) return false;
      rooms.set(code, { json: JSON.stringify(state), v: state.v });
      return true;
    },
  };
}
