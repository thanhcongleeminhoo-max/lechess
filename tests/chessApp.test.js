import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { WebSocket } from 'ws';
import { Chess } from 'chess.js';
import { classifyMove, formatEval, negateScore } from '../shared/classifier.js';
import { RoomManager, sanitizeGuestName } from '../server/roomManager.js';
import { createChessServer } from '../server/index.js';

const require = createRequire(import.meta.url);

// ---------------- 1. Classifier Tests ----------------

test('classifyMove classifies good, inaccuracy, mistake, blunder, and checkmate', () => {
  const baseMove = { san: 'Nf3', piece: 'n', captured: null, promotion: null, flags: 'n', color: 'w' };

  const good = classifyMove({
    evalBefore: { type: 'cp', value: 30 },
    evalAfter: { type: 'cp', value: 35 },
    playedUci: 'g1f3',
    bestUci: 'g1f3',
    bestSan: 'Nf3',
    moveInfo: baseMove
  });
  assert.equal(good.key, 'good');
  assert.equal(good.label, 'Tốt');
  assert.match(good.explanation, /tối ưu/);

  const inaccuracy = classifyMove({
    evalBefore: { type: 'cp', value: 50 },
    evalAfter: { type: 'cp', value: -35 },
    playedUci: 'a2a3',
    bestUci: 'd2d4',
    bestSan: 'd4',
    moveInfo: { ...baseMove, san: 'a3', piece: 'p' }
  });
  assert.equal(inaccuracy.key, 'inaccuracy');
  assert.equal(inaccuracy.label, 'Chưa chính xác');
  assert.match(inaccuracy.explanation, /d4/);

  const mistake = classifyMove({
    evalBefore: { type: 'cp', value: 60 },
    evalAfter: { type: 'cp', value: -110 },
    playedUci: 'f2f3',
    bestUci: 'e2e4',
    bestSan: 'e4',
    moveInfo: { ...baseMove, san: 'f3', piece: 'p' }
  });
  assert.equal(mistake.key, 'mistake');
  assert.equal(mistake.label, 'Sai lầm');

  const blunder = classifyMove({
    evalBefore: { type: 'cp', value: 40 },
    evalAfter: { type: 'cp', value: -380 },
    playedUci: 'g2g4',
    bestUci: 'e2e4',
    bestSan: 'e4',
    moveInfo: { ...baseMove, san: 'g4', piece: 'p' }
  });
  assert.equal(blunder.key, 'blunder');
  assert.equal(blunder.label, 'Blunder');

  const mateBlunder = classifyMove({
    evalBefore: { type: 'cp', value: 20 },
    evalAfter: { type: 'mate', value: -2 },
    playedUci: 'g2g4',
    bestUci: 'e2e4',
    bestSan: 'e4',
    moveInfo: { ...baseMove, san: 'g4', piece: 'p' }
  });
  assert.equal(mateBlunder.key, 'blunder');
  assert.match(mateBlunder.explanation, /chiếu hết trong 2 nước/);

  const mateDelivered = classifyMove({
    evalBefore: { type: 'mate', value: 1 },
    evalAfter: { type: 'mate', value: 1 },
    playedUci: 'd8h4',
    bestUci: 'd8h4',
    bestSan: 'Qh4#',
    moveInfo: { ...baseMove, san: 'Qh4#', piece: 'q' },
    isCheckmate: true
  });
  assert.equal(mateDelivered.key, 'good');
  assert.match(mateDelivered.explanation, /Chiếu hết/);
});

test('formatEval and negateScore format scores properly', () => {
  assert.equal(formatEval({ type: 'cp', value: 145 }), '+1.45');
  assert.equal(formatEval({ type: 'cp', value: -80 }), '-0.80');
  assert.equal(formatEval({ type: 'mate', value: 3 }), '#3');
  assert.equal(formatEval({ type: 'mate', value: -2 }), '-#2');
  assert.deepEqual(negateScore({ type: 'cp', value: 55 }), { type: 'cp', value: -55 });
});

// ---------------- 2. RoomManager Unit Tests ----------------

test('RoomManager enforces chess rules, turns, checkmate, draw, and rematch', () => {
  const rm = new RoomManager();
  assert.match(sanitizeGuestName(''), /^Khách \d{4}$/);
  assert.equal(sanitizeGuestName('  <b>An</b>  '), 'b An /b');

  const p1 = { id: 'c1', name: 'An' };
  const p2 = { id: 'c2', name: 'Bình' };
  const p3 = { id: 'c3', name: 'Cường' };

  const created = rm.createRoom(p1, { colorPref: 'w', timeMinutes: 5, incrementSeconds: 3 });
  assert.equal(created.ok, true);
  assert.equal(created.role, 'w');
  const code = created.room.code;

  const joined = rm.joinRoom(p2, code);
  assert.equal(joined.ok, true);
  assert.equal(joined.role, 'b');
  assert.equal(joined.room.status, 'playing');

  const spec = rm.joinRoom(p3, code);
  assert.equal(spec.role, 'spectator');

  // Out of turn rejected
  assert.equal(rm.makeMove('c2', { from: 'e7', to: 'e5' }).ok, false);
  // Illegal move rejected
  assert.equal(rm.makeMove('c1', { from: 'e2', to: 'e5' }).ok, false);

  // Fool's Mate: 1. f3 e5 2. g4 Qh4#
  assert.equal(rm.makeMove('c1', { from: 'f2', to: 'f3' }).ok, true);
  assert.equal(rm.makeMove('c2', { from: 'e7', to: 'e5' }).ok, true);
  assert.equal(rm.makeMove('c1', { from: 'g2', to: 'g4' }).ok, true);
  const mate = rm.makeMove('c2', { from: 'd8', to: 'h4' });
  assert.equal(mate.ok, true);
  assert.equal(mate.room.status, 'finished');
  assert.equal(mate.room.result, '0-1');

  // Rematch swaps colors and resets game
  assert.equal(rm.requestRematch('c1').restarted, false);
  const rematch = rm.requestRematch('c2');
  assert.equal(rematch.restarted, true);
  assert.equal(rematch.room.players.w.id, 'c2');
  assert.equal(rematch.room.players.b.id, 'c1');
  assert.equal(rematch.room.status, 'playing');
});

// ---------------- 3. HTTP + WebSocket Integration Tests ----------------

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks)
          });
        });
      })
      .on('error', reject);
  });
}

function connectClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const messages = [];
    const waiters = [];

    ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      const idx = waiters.findIndex((w) => w.predicate(msg));
      if (idx !== -1) {
        const w = waiters.splice(idx, 1)[0];
        w.resolve(msg);
      } else {
        messages.push(msg);
      }
    });

    ws.on('open', () => {
      resolve({
        ws,
        send: (obj) => ws.send(JSON.stringify(obj)),
        waitFor: (predicate, timeoutMs = 4000) => {
          const existingIdx = messages.findIndex(predicate);
          if (existingIdx !== -1) {
            return Promise.resolve(messages.splice(existingIdx, 1)[0]);
          }
          return new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error('Timeout waiting for WS message')), timeoutMs);
            waiters.push({
              predicate,
              resolve: (m) => {
                clearTimeout(t);
                res(m);
              }
            });
          });
        }
      });
    });
    ws.on('error', reject);
  });
}

test('HTTP endpoints and WebSocket multiplayer end-to-end', async () => {
  const { server, closeServer } = createChessServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  try {
    const htmlRes = await httpGet(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.body.toString('utf8'), /lechess/);

    const chessRes = await httpGet(`${baseUrl}/vendor/chess.js`);
    assert.equal(chessRes.status, 200);

    const wasmRes = await httpGet(`${baseUrl}/vendor/stockfish/stockfish-19-lite-single.wasm`);
    assert.equal(wasmRes.status, 200);
    assert.match(String(wasmRes.headers['content-type']), /application\/wasm/);

    const c1 = await connectClient(wsUrl);
    const c2 = await connectClient(wsUrl);
    await c1.waitFor((m) => m.type === 'welcome');
    await c2.waitFor((m) => m.type === 'welcome');

    c1.send({ type: 'create_room', guestName: 'Minh', options: { colorPref: 'w', isPublic: true } });
    const createdState = await c1.waitFor((m) => m.type === 'room_state');
    const code = createdState.room.code;
    assert.equal(createdState.room.players.w.name, 'Minh');

    const roomsApi = await httpGet(`${baseUrl}/api/rooms`);
    const roomsJson = JSON.parse(roomsApi.body.toString('utf8'));
    assert.equal(roomsJson.rooms.some((r) => r.code === code), true);

    c2.send({ type: 'join_room', code, guestName: 'Lan' });
    const joined1 = await c1.waitFor((m) => m.type === 'room_state' && m.room.status === 'playing');
    const joined2 = await c2.waitFor((m) => m.type === 'room_state' && m.room.status === 'playing');
    assert.equal(joined1.room.players.b.name, 'Lan');
    assert.equal(joined2.room.yourRole, 'b');

    c1.send({ type: 'make_move', from: 'e2', to: 'e4' });
    const moved2 = await c2.waitFor((m) => m.type === 'room_state' && m.room.moves.length === 1);
    assert.equal(moved2.room.moves[0].san, 'e4');

    c1.send({ type: 'chat_message', text: 'Chúc bạn chơi vui!' });
    const chat2 = await c2.waitFor((m) => m.type === 'chat_message' && !m.isSystem);
    assert.equal(chat2.text, 'Chúc bạn chơi vui!');

    c2.send({ type: 'offer_draw' });
    await c1.waitFor((m) => m.type === 'room_state' && m.room.drawOfferFrom === 'b');
    c1.send({ type: 'respond_draw', accept: true });
    const drawn = await c2.waitFor((m) => m.type === 'room_state' && m.room.status === 'finished');
    assert.equal(drawn.room.result, '1/2-1/2');

    c1.ws.close();
    c2.ws.close();
  } finally {
    await closeServer();
  }
});

// ---------------- 4. Stockfish Engine Smoke Test ----------------

test('Stockfish lite-single engine initializes UCI and returns legal bestmove', async () => {
  const initStockfish = require('stockfish');
  let bestMove = null;
  let lastScore = null;

  const result = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Stockfish timed out')), 10000);
    const sf = initStockfish('lite-single', (line) => {
      const text = String(line || '');
      if (text === 'uciok') {
        setImmediate(() => sf.processCommand('isready'));
      } else if (text === 'readyok') {
        setImmediate(() => {
          sf.processCommand('position startpos');
          sf.processCommand('go depth 5');
        });
      } else if (text.startsWith('info ') && text.includes(' score ')) {
        lastScore = text;
      } else if (text.startsWith('bestmove ')) {
        bestMove = text.split(/\s+/)[1];
        clearTimeout(timeout);
        setImmediate(() => sf.terminate());
        resolve({ bestMove, lastScore });
      }
    });
    sf.processCommand('uci');
  });

  assert.ok(result.bestMove && result.bestMove.length >= 4);
  const c = new Chess();
  const moveObj = c.move({
    from: result.bestMove.slice(0, 2),
    to: result.bestMove.slice(2, 4),
    promotion: result.bestMove[4] || undefined
  });
  assert.ok(moveObj);
});
