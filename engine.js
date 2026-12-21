// Motor de Michibum: toda la lógica de la partida vive aquí.
// El estado es un objeto JSON plano que se guarda en Redis entre peticiones.
import { randomUUID } from 'node:crypto';

export const WINDOW_MS = 3500;   // tiempo para responder con «Va a ser que no»
export const CHOICE_MS = 30000;  // tiempo máximo para elegir (soborno, esconder bomba, descarte)
export const MAX_PLAYERS = 5;

const COUNTS = {
  zarpazo: 4, escaqueo: 4, soborno: 4, remolino: 4, bola: 5, nihablar: 5,
  aguacate: 4, ninja: 4, disco: 4, pizza: 4, siesta: 4,
};

export const NAMES = {
  bomba: 'Michi Bomba', antibombas: 'Desactivación', zarpazo: 'Ataque', escaqueo: 'Pasar',
  soborno: 'Favor', remolino: 'Barajar', bola: 'Ver el futuro', nihablar: 'Va a ser que no',
  aguacate: 'Michi Aguacate', ninja: 'Gato Ninja', disco: 'Gato Disco', pizza: 'Gato Pizza', siesta: 'Gato Siesta',
};

const ACTIONS = ['zarpazo', 'escaqueo', 'soborno', 'remolino', 'bola'];
const AVATARS = ['🐱', '🦊', '🐼', '🐸', '🐯', '🐨', '🐵', '🦉'];

export const typeOf = (id) => String(id).split('-')[0];
const rid = (n) => randomUUID().replace(/-/g, '').slice(0, n);

export function err(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function log(s, text) {
  s.log.push({ id: ++s.seq, text });
  if (s.log.length > 40) s.log.shift();
}

function note(s, p, text) {
  p.notes.push({ id: ++s.seq, text });
  if (p.notes.length > 6) p.notes.shift();
}

const byId = (s, id) => s.players.find((p) => p.id === id);
const alivePlayers = (s) => s.players.filter((p) => p.alive);
const current = (s) => s.players[s.turn];

function nextAliveIdx(s, from) {
  const n = s.players.length;
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    if (s.players[i].alive) return i;
  }
  return from;
}

// ---------- Sala ----------

export function newRoom(code) {
  return {
    code, v: 0, phase: 'lobby', hostId: null, players: [],
    deck: [], discard: [], turn: 0, turnsLeft: 1, underAttack: false,
    pending: null, log: [], seq: 0, winner: null, event: null,
  };
}

function cleanName(name) {
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return n || 'Michi';
}

export function addPlayer(s, rawName) {
  if (s.phase === 'playing') throw err('La partida ya ha empezado. Espera a que termine para entrar.');
  if (s.players.length >= MAX_PLAYERS) throw err(`La sala está llena (máximo ${MAX_PLAYERS}).`);
  let name = cleanName(rawName);
  if (s.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) name = `${name} ${s.players.length + 1}`;
  const used = new Set(s.players.map((p) => p.avatar));
  const p = {
    id: rid(8), token: rid(24), name,
    avatar: AVATARS.find((a) => !used.has(a)) || '🐱',
    hand: [], alive: true, left: false, peek: null, notes: [],
  };
  s.players.push(p);
  if (!s.hostId) s.hostId = p.id;
  log(s, `${name} entra en la sala`);
  return p;
}

export function startGame(s, me) {
  if (s.phase === 'playing') throw err('La partida ya está en marcha');
  if (me.id !== s.hostId) throw err('Solo quien creó la sala puede empezar');
  s.players = s.players.filter((p) => !p.left);
  const n = s.players.length;
  if (n < 2) throw err('Hacen falta al menos 2 jugadores');

  const deck = [];
  for (const [t, c] of Object.entries(COUNTS)) for (let i = 0; i < c; i++) deck.push(`${t}-${i}`);
  shuffle(deck);
  s.players.forEach((p, i) => {
    p.hand = shuffle([`antibombas-${i}`, ...deck.splice(0, 7)]);
    Object.assign(p, { alive: true, left: false, peek: null, notes: [] });
  });
  // Con 2-3 jugadores se devuelven solo 2 Desactivaciones al mazo; con 4-5, las que sobran (2 o 1).
  const extra = Math.min(2, 6 - n);
  for (let i = 0; i < extra; i++) deck.push(`antibombas-${n + i}`);
  for (let i = 0; i < n - 1; i++) deck.push(`bomba-${i}`);
  shuffle(deck);

  Object.assign(s, {
    deck, discard: [], phase: 'playing', turn: Math.floor(Math.random() * n),
    turnsLeft: 1, underAttack: false, pending: null, winner: null, event: null, log: [],
  });
  log(s, `¡Empieza la partida! Hay ${n - 1} ${n - 1 === 1 ? 'Michi Bomba' : 'Michi Bombas'} en el mazo. Empieza ${current(s).name}.`);
}

// ---------- Turnos ----------

function passTurn(s, turns) {
  current(s).peek = null;
  s.turn = nextAliveIdx(s, s.turn);
  s.turnsLeft = turns;
  s.underAttack = false;
}

// Consume un turno del jugador actual (al robar, al esconder la bomba o con Pasar).
function finishTurn(s) {
  current(s).peek = null;
  s.turnsLeft -= 1;
  if (s.turnsLeft <= 0) passTurn(s, 1);
}

function needPlaying(s) {
  if (s.phase !== 'playing') throw err('La partida no está en marcha');
}

function needMyTurn(s, me) {
  needPlaying(s);
  if (!me.alive) throw err('Has explotado: ahora solo puedes mirar');
  if (current(s).id !== me.id) throw err('No es tu turno');
  if (s.pending) throw err('Espera a que termine la jugada en curso');
}

function needTarget(s, me, targetId) {
  const t = byId(s, targetId);
  if (!t || !t.alive || t.id === me.id) throw err('Elige a otro jugador que siga en la partida');
  if (!t.hand.length) throw err(`${t.name} no tiene cartas`);
  return t.id;
}

// ---------- Jugar cartas ----------

export function play(s, me, cardIds, opts, now) {
  needMyTurn(s, me);
  const ids = [...new Set(Array.isArray(cardIds) ? cardIds.map(String) : [])];
  if (!ids.length) throw err('Elige alguna carta');
  for (const id of ids) if (!me.hand.includes(id)) throw err('Esa carta no está en tu mano');
  const types = ids.map(typeOf);
  let action;

  if (ids.length === 1) {
    const t = types[0];
    if (!ACTIONS.includes(t)) {
      if (t === 'nihablar') throw err('«Va a ser que no» se usa para cancelar lo que juega otro');
      if (t === 'antibombas') throw err('La Desactivación se usa solo cuando robas una Michi Bomba');
      throw err('Las cartas de gato solo sirven en pareja, trío o combo de 5 distintas');
    }
    action = { type: t };
    if (t === 'soborno') action.target = needTarget(s, me, opts.target);
  } else if (ids.length === 2 || ids.length === 3) {
    if (types.some((t) => t !== types[0])) throw err('Una pareja o un trío tiene que ser de cartas iguales');
    action = { type: ids.length === 2 ? 'pareja' : 'trio', card: types[0], target: needTarget(s, me, opts.target) };
    if (ids.length === 3) {
      if (!NAMES[opts.named] || opts.named === 'bomba') throw err('Elige qué carta quieres pedir');
      action.named = opts.named;
    }
  } else if (ids.length === 5) {
    if (new Set(types).size !== 5) throw err('El combo de 5 necesita 5 cartas distintas');
    action = { type: 'cinco' };
  } else {
    throw err('Juega 1 carta, una pareja, un trío o 5 cartas distintas');
  }

  me.hand = me.hand.filter((id) => !ids.includes(id));
  s.discard.push(...ids);
  action.by = me.id;
  action.cards = types;
  s.pending = { kind: 'window', action, nopes: 0, lastNoper: null, deadline: now + WINDOW_MS };
  log(s, describe(s, action));
}

function describe(s, a) {
  const by = byId(s, a.by)?.name;
  const t = byId(s, a.target)?.name;
  switch (a.type) {
    case 'zarpazo': return `⚔️ ${by} juega Ataque`;
    case 'escaqueo': return `💨 ${by} juega Pasar`;
    case 'soborno': return `🙏 ${by} le pide un Favor a ${t}`;
    case 'remolino': return `🔀 ${by} juega Barajar`;
    case 'bola': return `🔮 ${by} juega Ver el futuro`;
    case 'pareja': return `${by} juega una pareja de ${NAMES[a.card]} contra ${t}`;
    case 'trio': return `${by} juega un trío y le pide a ${t}: ${NAMES[a.named]}`;
    case 'cinco': return `${by} juega 5 cartas distintas para rebuscar en el descarte`;
    default: return `${by} juega`;
  }
}

export function canNope(s, p) {
  const w = s.pending;
  if (!w || w.kind !== 'window' || !p.alive || s.phase !== 'playing') return false;
  return w.nopes % 2 === 0 ? p.id !== w.action.by : p.id !== w.lastNoper;
}

export function nope(s, me, now) {
  needPlaying(s);
  const w = s.pending;
  if (!w || w.kind !== 'window') throw err('Ya no hay nada que cancelar');
  if (!canNope(s, me)) throw err('Ahora no puedes usar «Va a ser que no»');
  const id = me.hand.find((c) => typeOf(c) === 'nihablar');
  if (!id) throw err('No tienes ningún «Va a ser que no»');
  me.hand.splice(me.hand.indexOf(id), 1);
  s.discard.push(id);
  w.nopes += 1;
  w.lastNoper = me.id;
  w.deadline = now + WINDOW_MS;
  log(s, w.nopes % 2 ? `✋ ${me.name}: ¡Va a ser que no!` : `✋ ${me.name}: ¡Pues va a ser que sí!`);
}

function transfer(s, from, to, id, how) {
  from.hand.splice(from.hand.indexOf(id), 1);
  to.hand.push(id);
  const n = NAMES[typeOf(id)];
  if (how === 'favor') {
    note(s, to, `${from.name} te da: ${n}`);
    note(s, from, `Le das a ${to.name}: ${n}`);
  } else {
    note(s, to, `Le quitas a ${from.name}: ${n}`);
    note(s, from, `${to.name} te quita: ${n}`);
  }
}

function applyAction(s, a, now) {
  const me = byId(s, a.by);
  if (!me || !me.alive) return;
  const t = a.target ? byId(s, a.target) : null;
  switch (a.type) {
    case 'zarpazo': {
      const turns = (s.underAttack ? s.turnsLeft : 0) + 2;
      passTurn(s, turns);
      s.underAttack = true;
      log(s, `${current(s).name} tiene que jugar ${turns} turnos seguidos`);
      break;
    }
    case 'escaqueo':
      finishTurn(s);
      break;
    case 'soborno':
      if (t && t.alive && t.hand.length) s.pending = { kind: 'favor', by: me.id, target: t.id, deadline: now + CHOICE_MS };
      else log(s, `${t ? t.name : 'Ese jugador'} ya no tiene cartas`);
      break;
    case 'remolino':
      shuffle(s.deck);
      s.players.forEach((p) => { p.peek = null; });
      log(s, 'El mazo queda bien barajado');
      break;
    case 'bola':
      me.peek = { id: ++s.seq, cards: s.deck.slice(0, 3).map(typeOf) };
      break;
    case 'pareja':
      if (t && t.alive && t.hand.length) {
        transfer(s, t, me, t.hand[Math.floor(Math.random() * t.hand.length)], 'steal');
        log(s, `${me.name} le quita una carta al azar a ${t.name}`);
      } else log(s, `${t ? t.name : 'Ese jugador'} ya no tiene cartas`);
      break;
    case 'trio': {
      const found = t && t.alive ? t.hand.find((c) => typeOf(c) === a.named) : null;
      if (found) {
        transfer(s, t, me, found, 'steal');
        log(s, `¡Bingo! ${t.name} tenía ${NAMES[a.named]} y se lo da a ${me.name}`);
      } else log(s, `${t ? t.name : 'Ese jugador'} no tenía ${NAMES[a.named]}`);
      break;
    }
    case 'cinco':
      if (s.discard.some((c) => typeOf(c) !== 'bomba')) s.pending = { kind: 'pick', by: me.id, deadline: now + CHOICE_MS };
      break;
  }
}

// ---------- Robar ----------

export function draw(s, me, now) {
  needMyTurn(s, me);
  const c = s.deck.shift();
  if (!c) throw err('El mazo está vacío');
  if (typeOf(c) === 'bomba') {
    const d = me.hand.find((x) => typeOf(x) === 'antibombas');
    if (d) {
      me.hand.splice(me.hand.indexOf(d), 1);
      s.discard.push(d);
      s.pending = { kind: 'insert', by: me.id, card: c, deadline: now + CHOICE_MS };
      s.event = { id: ++s.seq, kind: 'defuse', pid: me.id };
      log(s, `💣 ¡${me.name} ha robado una Michi Bomba… y la desactiva!`);
    } else {
      s.discard.push(...me.hand, c);
      me.hand = [];
      me.alive = false;
      me.peek = null;
      s.event = { id: ++s.seq, kind: 'boom', pid: me.id };
      log(s, `💥 ¡BUM! ${me.name} ha explotado`);
      afterElimination(s, me);
    }
    return { drawn: null };
  }
  me.hand.push(c);
  log(s, `${me.name} roba una carta`);
  finishTurn(s);
  return { drawn: c };
}

export function insertBomb(s, me, pos) {
  const pd = s.pending;
  if (!pd || pd.kind !== 'insert' || pd.by !== me.id) throw err('No tienes ninguna bomba que esconder');
  const p = Math.max(0, Math.min(s.deck.length, Math.floor(Number(pos) || 0)));
  s.deck.splice(p, 0, pd.card);
  s.pending = null;
  log(s, `${me.name} vuelve a esconder la bomba en el mazo 🤫`);
  finishTurn(s);
}

export function giveCard(s, me, cardId) {
  const pd = s.pending;
  if (!pd || pd.kind !== 'favor' || pd.target !== me.id) throw err('Nadie te está pidiendo una carta');
  if (!me.hand.includes(cardId)) throw err('Esa carta no está en tu mano');
  const to = byId(s, pd.by);
  s.pending = null;
  if (to && to.alive) {
    transfer(s, me, to, cardId, 'favor');
    log(s, `${me.name} le da una carta a ${to.name}`);
  }
}

export function pickDiscard(s, me, type) {
  const pd = s.pending;
  if (!pd || pd.kind !== 'pick' || pd.by !== me.id) throw err('Ahora no puedes coger del descarte');
  if (type === 'bomba') throw err('No puedes coger una Michi Bomba');
  const idx = s.discard.findLastIndex((c) => typeOf(c) === type);
  if (idx < 0) throw err('Esa carta no está en el descarte');
  const [c] = s.discard.splice(idx, 1);
  me.hand.push(c);
  s.pending = null;
  log(s, `${me.name} rescata del descarte: ${NAMES[type]}`);
}

// ---------- Salidas y final ----------

function afterElimination(s, p) {
  const alive = alivePlayers(s);
  // Siempre debe quedar exactamente una bomba menos que jugadores vivos.
  const bombs = s.deck.filter((c) => typeOf(c) === 'bomba');
  while (bombs.length > Math.max(alive.length - 1, 0)) {
    const b = bombs.pop();
    s.deck.splice(s.deck.indexOf(b), 1);
  }
  if (alive.length <= 1) {
    s.phase = 'over';
    s.pending = null;
    s.winner = alive[0]?.id || null;
    s.event = { id: ++s.seq, kind: 'win', pid: s.winner };
    log(s, alive[0] ? `🏆 ¡${alive[0].name} gana la partida!` : 'Partida terminada');
    return;
  }
  if (current(s).id === p.id) passTurn(s, 1);
}

export function removePlayer(s, target, how) {
  if (s.phase !== 'playing') {
    s.players = s.players.filter((x) => x.id !== target.id);
    if (s.hostId === target.id) s.hostId = s.players[0]?.id || null;
    log(s, how === 'kick' ? `${target.name} ha sido expulsado de la sala` : `${target.name} sale de la sala`);
    return;
  }
  target.left = true;
  if (s.hostId === target.id) s.hostId = s.players.find((x) => !x.left)?.id || null;
  if (!target.alive) return;
  target.alive = false;
  s.discard.push(...target.hand);
  target.hand = [];
  target.peek = null;
  const pd = s.pending;
  if (pd && ((pd.kind === 'insert' && pd.by === target.id) ||
             (pd.kind === 'favor' && (pd.by === target.id || pd.target === target.id)) ||
             (pd.kind === 'pick' && pd.by === target.id))) {
    s.pending = null;
  }
  log(s, how === 'kick' ? `${target.name} ha sido expulsado de la partida` : `${target.name} abandona la partida`);
  afterElimination(s, target);
}

// Resuelve lo que haya caducado (ventana de «Va a ser que no», elecciones sin responder).
export function tick(s, now) {
  let changed = false;
  for (let guard = 0; guard < 6 && s.pending && s.pending.deadline <= now; guard++) {
    const pd = s.pending;
    changed = true;
    if (pd.kind === 'window') {
      s.pending = null;
      if (pd.nopes % 2 === 1) log(s, 'Jugada cancelada ✋');
      else applyAction(s, pd.action, now);
    } else if (pd.kind === 'favor') {
      const t = byId(s, pd.target);
      if (t && t.hand.length) giveCard(s, t, t.hand[Math.floor(Math.random() * t.hand.length)]);
      else s.pending = null;
    } else if (pd.kind === 'insert') {
      insertBomb(s, byId(s, pd.by), Math.floor(Math.random() * (s.deck.length + 1)));
    } else if (pd.kind === 'pick') {
      const options = [...new Set(s.discard.map(typeOf).filter((t) => t !== 'bomba'))];
      if (options.length) pickDiscard(s, byId(s, pd.by), options[Math.floor(Math.random() * options.length)]);
      else s.pending = null;
    } else {
      s.pending = null;
    }
  }
  return changed;
}

// ---------- Vista personal (cada uno solo ve su mano) ----------

export function viewFor(s, pid, now) {
  const me = byId(s, pid);
  const pd = s.pending;
  let pending = null;
  if (pd) {
    pending = { kind: pd.kind, by: pd.by, msLeft: Math.max(0, pd.deadline - now) };
    if (pd.kind === 'window') {
      const a = pd.action;
      pending.action = { type: a.type, by: a.by, target: a.target || null, named: a.named || null, card: a.card || null, cards: a.cards };
      pending.nopes = pd.nopes;
      pending.lastNoper = pd.lastNoper;
      pending.canNope = !!me && canNope(s, me) && me.hand.some((c) => typeOf(c) === 'nihablar');
    }
    if (pd.kind === 'favor') pending.target = pd.target;
  }
  return {
    code: s.code, v: s.v, phase: s.phase, hostId: s.hostId,
    me: me ? { id: me.id, name: me.name, avatar: me.avatar, alive: me.alive, hand: me.hand, peek: me.peek, notes: me.notes } : null,
    players: s.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, alive: p.alive, left: !!p.left, count: p.hand.length })),
    turn: s.phase === 'playing' ? current(s).id : null,
    turnsLeft: s.turnsLeft,
    deckCount: s.deck.length,
    bombs: s.deck.filter((c) => typeOf(c) === 'bomba').length,
    discard: s.discard.map(typeOf),
    pending,
    log: s.log.slice(-12),
    winner: s.winner,
    event: s.event,
  };
}
