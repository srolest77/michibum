// Traduce las peticiones del móvil en jugadas sobre el estado guardado.
import * as G from './engine.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const genCode = () => Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function auth(s, pid, token) {
  const me = s.players.find((p) => p.id === pid);
  if (!me || me.token !== token || me.left) throw G.err('Ya no estás en esta sala', 403);
  return me;
}

// Lee, aplica la jugada y guarda. Si dos personas juegan a la vez, reintenta con el estado nuevo.
async function mutate(store, code, body, fn, { onlyTick = false } = {}) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { state: s, v } = await store.load(code);
    if (!s) throw G.err('Esta sala ya no existe', 404);
    const now = Date.now();
    const ticked = G.tick(s, now);
    let me = fn === join ? null : auth(s, body.pid, body.token);
    if (onlyTick && !ticked) return { view: G.viewFor(s, me.id, now) };
    const extra = (fn && fn(s, me, now, body)) || {};
    if (extra.pid) me = { id: extra.pid };
    s.v = v + 1;
    if (await store.cas(code, v, s)) return { ...extra, view: G.viewFor(s, me.id, now) };
    await sleep(20 + Math.random() * 60);
  }
  throw G.err('Hay mucho jaleo en la sala, vuelve a intentarlo', 409);
}

function join(s, _me, _now, body) {
  const p = G.addPlayer(s, body.name);
  return { pid: p.id, token: p.token };
}

const OPS = {
  start: (s, me) => G.startGame(s, me),
  play: (s, me, now, b) => G.play(s, me, b.cards, { target: b.target, named: b.named }, now),
  nope: (s, me, now) => G.nope(s, me, now),
  draw: (s, me, now) => G.draw(s, me, now),
  insert: (s, me, _n, b) => G.insertBomb(s, me, b.pos),
  give: (s, me, _n, b) => G.giveCard(s, me, String(b.card)),
  pick: (s, me, _n, b) => G.pickDiscard(s, me, String(b.type)),
  leave: (s, me) => G.removePlayer(s, me, 'leave'),
  kick: (s, me, _n, b) => {
    if (me.id !== s.hostId) throw G.err('Solo quien creó la sala puede expulsar');
    const t = s.players.find((p) => p.id === b.target);
    if (!t || t.id === me.id) throw G.err('Elige a otro jugador');
    G.removePlayer(s, t, 'kick');
  },
};

export async function handle(store, body = {}) {
  const op = String(body.op || '');
  const code = String(body.code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

  if (op === 'create') {
    for (let i = 0; i < 12; i++) {
      const c = genCode();
      if ((await store.getVersion(c)) != null) continue;
      const s = G.newRoom(c);
      const p = G.addPlayer(s, body.name);
      s.v = 1;
      if (await store.cas(c, 0, s)) return { code: c, pid: p.id, token: p.token, view: G.viewFor(s, p.id, Date.now()) };
    }
    throw G.err('No se ha podido crear la sala, inténtalo otra vez', 503);
  }

  if (code.length !== 4) throw G.err('El código de sala tiene 4 letras');

  if (op === 'join') {
    if ((await store.getVersion(code)) == null) throw G.err('No existe ninguna sala con ese código', 404);
    return { code, ...(await mutate(store, code, body, join)) };
  }

  if (op === 'poll') {
    const v = await store.getVersion(code);
    if (v == null) throw G.err('Esta sala ya no existe', 404);
    if (!body.tick && Number(body.since) === v) return { same: true };
    const { state: s } = await store.load(code);
    if (!s) throw G.err('Esta sala ya no existe', 404);
    const me = auth(s, body.pid, body.token);
    if (s.pending && s.pending.deadline <= Date.now()) return mutate(store, code, body, null, { onlyTick: true });
    return { view: G.viewFor(s, me.id, Date.now()) };
  }

  const fn = OPS[op];
  if (!fn) throw G.err('Acción desconocida');
  return mutate(store, code, body, fn);
}
