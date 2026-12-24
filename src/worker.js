import { DurableObject } from 'cloudflare:workers';
import { contentSecurityPolicy } from './security.js';
import { createHand, act, legalActions, publicHand, showWinnerCards } from './poker.js';
import { applyBuyIn, config, dealDelay, integer, nickname, nextDealTime, snapshot, DEFAULT_DEAL_DELAY, SEATS, TURN_MS } from './session.js';

const ROOM_CODE = /^[A-Z2-9]{10}$/;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOKEN = /^[a-f\d-]{36}$/;
const json = (data, status = 200) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' }
});

function code() {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), n => ALPHABET[n % 32]).join('');
}

async function input(request) {
  const raw = await request.text();
  if (raw.length > 4096) throw new Error('Request is too large.');
  const data = JSON.parse(raw);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected a JSON object.');
  return data;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return servePage(request, env, url);
    const origin = request.headers.get('Origin');
    if (!origin || (origin !== url.origin && origin !== env.PUBLIC_APP_ORIGIN)) {
      return json({ error: 'Open the table on an allowed site.' }, 403);
    }
    const crossOrigin = origin !== url.origin;
    const headers = crossOrigin ? {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin'
    } : {};
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { Vary: 'Origin', ...headers } });
    }
    const response = await route(request, env, url);
    if (!crossOrigin || response.status === 101) return response;
    const outgoing = new Response(response.body, response);
    for (const [name, value] of Object.entries(headers)) outgoing.headers.set(name, value);
    return outgoing;
  }
};

async function servePage(request, env, url) {
  const assetRequest = /^\/room\/[A-Z2-9]{10}\/?$/i.test(url.pathname)
    ? new Request(new URL('/', url), request)
    : request;
  const asset = await env.ASSETS.fetch(assetRequest);
  if (!asset.headers.get('Content-Type')?.startsWith('text/html')) return asset;
  const response = new Response(asset.body, asset);
  response.headers.set('Content-Security-Policy', contentSecurityPolicy(url.origin, { frameProtection: true }));
  response.headers.set('Referrer-Policy', 'strict-origin');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  return response;
}

async function route(request, env, url) {
  const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  if (request.method === 'POST' && contentType !== 'application/json') {
    return json({ error: 'Send JSON for this request.' }, 415);
  }
  try {
    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      const body = await input(request);
      const settings = config(body);
      for (let i = 0; i < 3; i++) {
        const roomCode = code();
        const response = await env.ROOMS.getByName(roomCode).fetch('https://room/create', {
          method: 'POST', body: JSON.stringify({ settings, roomCode, name: body.nickname })
        });
        if (response.status !== 409) return response;
      }
      return json({ error: 'Could not allocate a room. Try again.' }, 503);
    }
    const match = url.pathname.match(/^\/api\/rooms\/([^/]+)\/(join|socket)$/);
    if (!match || !ROOM_CODE.test(match[1])) return json({ error: 'Room not found.' }, 404);
    const room = env.ROOMS.getByName(match[1]);
    if (match[2] === 'socket' && request.method === 'GET' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      return room.fetch(new Request('https://room/socket', request));
    }
    if (match[2] === 'join' && request.method === 'POST') {
      const body = await input(request);
      return room.fetch('https://room/join', { method: 'POST', body: JSON.stringify(body) });
    }
    return json({ error: 'Unsupported request.' }, 405);
  } catch (error) {
    return json({ error: error instanceof SyntaxError ? 'Invalid request.' : error.message }, 400);
  }
}

export class PokerRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS room (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS history (hand INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    const saved = this.sql.exec('SELECT data FROM room WHERE id = 1').toArray()[0];
    this.room = saved ? JSON.parse(saved.data) : null;
    this.iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
    if (env.ICE_STUN_URL) this.iceServers = [{ urls: env.ICE_STUN_URL }];
  }

  persist(room, ledger, history) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('INSERT OR REPLACE INTO room VALUES (1, ?)', JSON.stringify(room));
      if (ledger) this.sql.exec('INSERT INTO ledger(data) VALUES (?)', JSON.stringify(ledger));
      if (history) this.sql.exec('INSERT INTO history VALUES (?, ?)', room.number, JSON.stringify(history));
    });
    this.room = room;
  }

  identity(room, name) {
    if (room.players.length >= 64) throw new Error('This room has reached its guest limit.');
    const player = {
      id: crypto.randomUUID(), token: crypto.randomUUID(), name: nickname(name),
      seat: null, stack: 0, buyIns: 0
    };
    room.players.push(player);
    return { code: room.code, token: player.token };
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    try {
      if (path === '/create') {
        const { settings, roomCode, name } = await request.json();
        if (this.room) return json({}, 409);
        const room = { code: roomCode, settings, players: [], number: 0, issued: 0, hand: null, deadline: null, nextDealAt: null, paused: false };
        const result = this.identity(room, name);
        room.host = room.players[0].id;
        this.persist(room);
        return json(result, 201);
      }
      if (!this.room) return json({ error: 'Room not found.' }, 404);
      if (path === '/join') {
        const { name, token } = await request.json();
        if (typeof token === 'string' && TOKEN.test(token)) {
          if (this.room.players.some(player => player.token === token)) return json({ code: this.room.code, token });
          return json({ error: 'This browser’s seat key is no longer valid.' }, 401);
        }
        const room = structuredClone(this.room);
        const result = this.identity(room, name);
        this.persist(room);
        return json(result, 201);
      }
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    } catch (error) {
      return json({ error: error.message }, 400);
    }
  }

  send(socket, payload) {
    if (socket.readyState === 1) {
      try { socket.send(JSON.stringify(payload)); } catch { /* Connection closed during send. */ }
    }
  }

  presence(sockets) {
    const presence = new Map();
    for (const socket of sockets) {
      const session = socket.deserializeAttachment();
      if (socket.readyState === 1 && session) presence.set(session.id, { ...session, socket });
    }
    return presence;
  }

  videoAudience(presence) {
    // Give seated players priority and use open spots for guests waiting to play.
    const online = this.room.players.filter(player => presence.has(player.id));
    return new Set([...online.filter(player => player.seat !== null),
      ...online.filter(player => player.seat === null)].slice(0, SEATS).map(player => player.id));
  }

  broadcast() {
    const room = this.room;
    const sockets = this.ctx.getWebSockets();
    const presence = this.presence(sockets);
    const audience = this.videoAudience(presence);
    const players = room.players.map(({ id, name, seat, stack, buyIns }) => ({
      id, name, seat, stack, buyIns,
      netChips: stack - buyIns + (room.hand?.phase !== 'complete'
        ? room.hand?.players.find(p => p.id === id)?.committed ?? 0 : 0),
      online: presence.has(id), camera: Boolean(presence.get(id)?.camera),
      mediaSession: audience.has(id) ? presence.get(id).mediaSession ?? id : null
    }));
    for (const socket of sockets) {
      const session = socket.deserializeAttachment();
      if (!session) continue;
      const player = room.players.find(item => item.id === session.id);
      if (!player) continue;
      this.send(socket, { type: 'state', state: {
        self: player.id, host: room.host, code: room.code,
        settings: { dealDelay: DEFAULT_DEAL_DELAY, ...room.settings }, players,
        nextDealAt: room.nextDealAt ?? null, paused: Boolean(room.paused),
        number: room.number, revision: room.revision, deadline: room.deadline,
        autoAction: room.autoActions?.[player.id] ?? null,
        hand: room.hand ? publicHand(room.hand, player.id) : null,
        legal: room.hand ? legalActions(room.hand, player.seat) : null
      } });
    }
  }

  async webSocketMessage(socket, raw) {
    try {
      if (typeof raw !== 'string' || raw.length > 32_768) throw new Error('Invalid message.');
      const message = JSON.parse(raw);
      const session = socket.deserializeAttachment();
      if (!session) {
        const player = message.type === 'auth' && this.room.players.find(item => item.token === message.token);
        if (!player) return socket.close(1008, 'Invalid seat key');
        for (const old of this.ctx.getWebSockets()) {
          if (old === socket || old.deserializeAttachment()?.id !== player.id) continue;
          old.serializeAttachment(null);
          old.close(4001, 'Table opened in another tab');
        }
        socket.serializeAttachment({ id: player.id, camera: false, mediaSession: crypto.randomUUID() });
        this.send(socket, { type: 'ice', servers: this.iceServers });
        const chat = this.sql.exec('SELECT data FROM chat ORDER BY id DESC LIMIT 100').toArray();
        this.send(socket, { type: 'chat-history', entries: chat.reverse().map(row => JSON.parse(row.data)) });
        await this.updatePresence();
        return;
      }
      if (message.type === 'chat') {
        const text = typeof message.text === 'string' ? message.text.trim() : '';
        if (!text || text.length > 300) throw new Error('Enter a message of up to 300 characters.');
        const time = Date.now();
        if (time - (session.messageAt ?? 0) < 650) throw new Error('Wait a moment before sending another message.');
        const player = this.room.players.find(item => item.id === session.id);
        const entry = { text, name: player.name, player: player.id, time };
        const { id } = this.sql.exec('INSERT INTO chat(data) VALUES (?) RETURNING id', JSON.stringify(entry)).one();
        if (id > 100) this.sql.exec('DELETE FROM chat WHERE id <= ?', id - 100);
        socket.serializeAttachment({ ...session, messageAt: time });
        for (const target of this.ctx.getWebSockets()) {
          if (target.deserializeAttachment()) this.send(target, { type: 'chat', entry });
        }
        return;
      }
      if (message.type === 'signal') {
        if (message.to === session.id || !message.signal || typeof message.signal !== 'object') return;
        const presence = this.presence(this.ctx.getWebSockets());
        const audience = this.videoAudience(presence);
        const target = presence.get(message.to);
        if (!audience.has(session.id) || !audience.has(message.to) || (!target.camera && !session.camera)) return;
        const targetSession = target.mediaSession ?? target.id;
        if (message.toSession && message.toSession !== targetSession) return;
        this.send(target.socket, {
          type: 'signal', from: session.id, fromSession: session.mediaSession ?? session.id, signal: message.signal
        });
        return;
      }
      if (message.type === 'camera') {
        const player = this.room.players.find(item => item.id === session.id);
        const camera = player.seat !== null && message.enabled === true;
        if (camera === session.camera) return;
        socket.serializeAttachment({ ...session, camera });
        this.broadcast();
        return;
      }
      if (message.type === 'ledger') {
        const entries = this.sql.exec('SELECT data FROM ledger ORDER BY id DESC LIMIT 50 OFFSET ?', integer(message.offset ?? 0, 'Offset', 0, 1_000_000)).toArray();
        this.send(socket, { type: 'ledger', offset: message.offset ?? 0, entries: entries.map(row => JSON.parse(row.data)) });
        return;
      }
      if (message.type === 'history') {
        const subject = this.room.players.find(item => item.id === message.id);
        if (!subject) throw new Error('Player not found.');
        const rows = this.sql.exec('SELECT hand, data FROM history WHERE hand > ? ORDER BY hand LIMIT 250', integer(message.after ?? 0, 'Hand', 0, 1_000_000)).toArray();
        this.send(socket, { type: 'history', id: subject.id, after: message.after ?? 0, points: rows.map(row => [
          row.hand, JSON.parse(row.data).find(([id]) => id === subject.id)?.[1] ?? 0
        ]) });
        return;
      }
      await this.change(session.id, message, socket);
    } catch (error) {
      this.send(socket, { type: 'error', message: error instanceof SyntaxError ? 'Invalid message.' : error.message });
    }
  }

  async change(id, message, socket) {
    const room = structuredClone(this.room);
    const player = room.players.find(item => item.id === id);
    const playing = room.hand && room.hand.phase !== 'complete';
    let ledger;
    switch (message.type) {
      case 'nickname':
        player.name = nickname(message.name);
        break;
      case 'seat': {
        if (playing && room.hand.players.some(item => item.seat === player.seat)) {
          throw new Error('Change seats after the hand ends.');
        }
        const seat = message.seat === null ? null : integer(message.seat, 'Seat', 0, SEATS - 1);
        if (room.players.some(item => item.id !== id && item.seat === seat && seat !== null)) {
          throw new Error('That seat is occupied.');
        }
        player.seat = seat;
        if (seat === null && socket) socket.serializeAttachment({ ...socket.deserializeAttachment(), camera: false });
        break;
      }
      case 'buyin':
        if (player.seat === null) throw new Error('Choose a seat first.');
        if (playing && room.hand.players.some(item => item.seat === player.seat)) {
          throw new Error('Add chips after the hand ends.');
        }
        ledger = applyBuyIn(room, player, message.amount);
        break;
      case 'table-settings':
        if (id !== room.host) throw new Error('Only the host can change table settings.');
        if (typeof message.paused !== 'boolean') throw new Error('Choose whether to pause dealing.');
        room.settings.dealDelay = dealDelay(message.dealDelay);
        if (room.paused !== message.paused || room.settings.dealDelay !== this.room.settings.dealDelay) room.nextDealAt = null;
        room.paused = message.paused;
        break;
      case 'act':
        if (!playing || player.seat === null || message.hand !== room.number || message.revision !== room.revision) {
          throw new Error('The table has moved on. Try again on your turn.');
        }
        room.hand = act(room.hand, player.seat, { type: message.action, amount: message.amount });
        return this.updateHand(room);
      case 'show-cards': {
        if (!room.hand || message.hand !== room.number) throw new Error('That hand is no longer at the table.');
        const revealed = showWinnerCards(room.hand, id);
        if (revealed === room.hand) return;
        room.hand = revealed;
        break;
      }
      case 'auto-action': {
        const entry = room.hand?.players.find(item => item.id === id);
        if (!playing || !entry || entry.folded || !entry.stack || room.hand.currentSeat === entry.seat ||
          message.hand !== room.number || message.revision !== room.revision) {
          throw new Error('You can queue an action while waiting for your turn.');
        }
        if (![null, 'check-fold', 'call-any'].includes(message.mode)) throw new Error('Unknown automatic action.');
        room.autoActions ??= {};
        if (message.mode === null) delete room.autoActions[id];
        else room.autoActions[id] = message.mode;
        break;
      }
      default:
        throw new Error('Unknown table action.');
    }
    room.nextDealAt = nextDealTime(room, this.fundedPlayers(room).length);
    const previousAlarm = this.room.deadline ?? this.room.nextDealAt;
    this.persist(room, ledger);
    this.broadcast();
    await this.scheduleAlarm(previousAlarm, room.deadline ?? room.nextDealAt);
  }

  fundedPlayers(room) {
    const online = this.presence(this.ctx.getWebSockets());
    return room.players.filter(player => player.seat !== null && player.stack > 0 && online.has(player.id))
      .sort((a, b) => a.seat - b.seat);
  }

  scheduleAlarm(previous, next) {
    if (next === previous) return;
    return next ? this.ctx.storage.setAlarm(next) : this.ctx.storage.deleteAlarm();
  }

  async updatePresence() {
    const room = this.room;
    const next = nextDealTime(room, this.fundedPlayers(room).length);
    if (next !== (room.nextDealAt ?? null)) {
      this.persist({ ...room, nextDealAt: next });
      this.broadcast();
      await this.scheduleAlarm(room.deadline ?? room.nextDealAt, room.deadline ?? next);
    } else this.broadcast();
  }

  async dealHand(room, seated) {
    const previous = room.hand;
    const anchor = seated.length === 2 && previous ? previous.bigBlindSeat : previous?.dealerSeat;
    const next = seated.find(item => item.seat > (anchor ?? -1)) ?? seated[0];
    const dealer = seated.length === 2 && previous ? seated.find(item => item !== next) : next;
    room.hand = createHand(seated.map(({ id, seat, stack }) => ({ id, seat, stack })), dealer.seat, room.settings);
    room.number++;
    room.autoActions = {};
    room.nextDealAt = null;
    await this.updateHand(room);
  }

  async updateHand(room) {
    const previousAlarm = this.room.deadline ?? this.room.nextDealAt;
    while (true) {
      for (const entry of room.hand.players) room.players.find(item => item.id === entry.id).stack = entry.stack;
      const complete = room.hand.phase === 'complete';
      room.revision = (room.revision ?? 0) + 1;
      room.deadline = complete ? null : Date.now() + TURN_MS;
      room.nextDealAt = nextDealTime(room, complete ? this.fundedPlayers(room).length : 0);
      if (complete) room.autoActions = {};
      this.persist(room, undefined, complete ? snapshot(room) : undefined);
      this.broadcast();

      const actor = room.hand.players.find(p => p.seat === room.hand.currentSeat);
      const mode = actor && room.autoActions?.[actor.id];
      if (!mode) break;
      const legal = legalActions(room.hand, actor.seat);
      const type = legal.check ? 'check' : mode === 'call-any' ? 'call' : 'fold';
      room = structuredClone(room);
      delete room.autoActions[actor.id];
      room.hand = act(room.hand, actor.seat, { type });
    }
    await this.scheduleAlarm(previousAlarm, room.deadline ?? room.nextDealAt);
  }

  async alarm() {
    const room = this.room;
    const due = room?.deadline ?? room?.nextDealAt;
    if (!due) return;
    if (due > Date.now()) {
      await this.ctx.storage.setAlarm(due);
      return;
    }
    if (!room.deadline) {
      const seated = this.fundedPlayers(room);
      if (room.paused || seated.length < 2) await this.updatePresence();
      else await this.dealHand(structuredClone(room), seated);
      return;
    }
    const seat = room.hand.currentSeat;
    const player = room.players.find(item => item.seat === seat);
    await this.change(player.id, {
      type: 'act', action: legalActions(room.hand, seat).check ? 'check' : 'fold',
      hand: room.number, revision: room.revision
    });
  }

  async webSocketClose(socket) {
    socket.serializeAttachment(null);
    await this.updatePresence();
  }

  webSocketError(socket) {
    return this.webSocketClose(socket);
  }
}
