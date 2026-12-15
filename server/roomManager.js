import { Chess } from 'chess.js';
import crypto from 'node:crypto';

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function sanitizeGuestName(rawName) {
  const cleaned = String(rawName || '')
    .replace(/[\r\n\t<>]/g, ' ')
    .trim()
    .slice(0, 24);
  return cleaned || `Khách ${Math.floor(1000 + Math.random() * 9000)}`;
}

export function generateRoomCode(existingRooms) {
  for (let i = 0; i < 20; i += 1) {
    let code = '';
    for (let j = 0; j < 6; j += 1) {
      code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
    }
    if (!existingRooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

export class RoomManager {
  constructor() {
    this.rooms = new Map();
    this.clientToRoom = new Map();
  }

  getPublicRooms() {
    const list = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic) continue;
      if (room.status === 'waiting') {
        const host = room.players.w || room.players.b;
        list.push({
          code: room.code,
          hostName: host ? host.name : 'Khách',
          hostColor: room.players.w ? 'w' : 'b',
          timeMinutes: room.timeMinutes,
          incrementSeconds: room.incrementSeconds,
          createdAt: room.createdAt
        });
      }
    }
    list.sort((a, b) => b.createdAt - a.createdAt);
    return list;
  }

  getRoom(code) {
    if (!code) return null;
    return this.rooms.get(String(code).trim().toUpperCase()) || null;
  }

  getRoomByClient(clientId) {
    const code = this.clientToRoom.get(clientId);
    return code ? this.rooms.get(code) || null : null;
  }

  createRoom(client, options = {}) {
    this.leaveRoom(client.id);

    const code = generateRoomCode(this.rooms);
    const pref = options.colorPref || 'random';
    let creatorColor = 'w';
    if (pref === 'b') creatorColor = 'b';
    else if (pref === 'random') creatorColor = Math.random() < 0.5 ? 'w' : 'b';

    const timeMinutes = Math.max(0, Math.min(60, Number(options.timeMinutes) || 0));
    const incrementSeconds = Math.max(0, Math.min(30, Number(options.incrementSeconds) || 0));
    const initialMs = timeMinutes > 0 ? timeMinutes * 60 * 1000 : null;

    const room = {
      code,
      chess: new Chess(),
      moves: [],
      players: {
        w: null,
        b: null
      },
      spectators: new Map(),
      isPublic: options.isPublic !== false,
      timeMinutes,
      incrementSeconds,
      clocks: {
        w: initialMs,
        b: initialMs
      },
      lastTickAt: null,
      status: 'waiting', // 'waiting' | 'playing' | 'finished'
      result: null, // '1-0' | '0-1' | '1/2-1/2'
      resultReason: null,
      drawOfferFrom: null,
      rematchFrom: null,
      createdAt: Date.now()
    };

    room.players[creatorColor] = {
      id: client.id,
      name: client.name,
      connected: true
    };

    this.rooms.set(code, room);
    this.clientToRoom.set(client.id, code);
    return { ok: true, room, role: creatorColor };
  }

  joinRoom(client, rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, error: 'Không tìm thấy phòng có mã này.' };
    }

    const existingRoom = this.getRoomByClient(client.id);
    if (existingRoom && existingRoom.code !== code) {
      this.leaveRoom(client.id);
    }

    // Reconnect or already seated
    if (room.players.w?.id === client.id) {
      room.players.w.name = client.name;
      room.players.w.connected = true;
      this.clientToRoom.set(client.id, code);
      return { ok: true, room, role: 'w' };
    }
    if (room.players.b?.id === client.id) {
      room.players.b.name = client.name;
      room.players.b.connected = true;
      this.clientToRoom.set(client.id, code);
      return { ok: true, room, role: 'b' };
    }

    let role = 'spectator';
    if (!room.players.w) {
      room.players.w = { id: client.id, name: client.name, connected: true };
      role = 'w';
    } else if (!room.players.b) {
      room.players.b = { id: client.id, name: client.name, connected: true };
      role = 'b';
    } else {
      room.spectators.set(client.id, { id: client.id, name: client.name });
    }

    this.clientToRoom.set(client.id, code);

    if (room.status === 'waiting' && room.players.w && room.players.b) {
      room.status = 'playing';
      room.lastTickAt = Date.now();
    }

    return { ok: true, room, role };
  }

  getPlayerRole(room, clientId) {
    if (room.players.w?.id === clientId) return 'w';
    if (room.players.b?.id === clientId) return 'b';
    if (room.spectators.has(clientId)) return 'spectator';
    return null;
  }

  syncClock(room, now = Date.now()) {
    if (room.status !== 'playing' || room.timeMinutes <= 0 || !room.lastTickAt) {
      return null;
    }
    // Clock starts running after White's first move or immediately upon game start
    const turn = room.chess.turn();
    const elapsed = Math.max(0, now - room.lastTickAt);
    room.lastTickAt = now;
    room.clocks[turn] = Math.max(0, room.clocks[turn] - elapsed);
    if (room.clocks[turn] <= 0) {
      room.status = 'finished';
      room.result = turn === 'w' ? '0-1' : '1-0';
      room.resultReason = `${turn === 'w' ? 'Quân Trắng' : 'Quân Đen'} hết giờ thi đấu.`;
      room.drawOfferFrom = null;
      return { timedOut: turn };
    }
    return { timedOut: null };
  }

  makeMove(clientId, moveInput, now = Date.now()) {
    const room = this.getRoomByClient(clientId);
    if (!room) return { ok: false, error: 'Bạn chưa tham gia phòng nào.' };
    if (room.status !== 'playing') {
      return { ok: false, error: 'Ván đấu chưa bắt đầu hoặc đã kết thúc.' };
    }

    const role = this.getPlayerRole(room, clientId);
    const turn = room.chess.turn();
    if (role !== turn) {
      return { ok: false, error: 'Chưa đến lượt đi của bạn.' };
    }

    const timeoutCheck = this.syncClock(room, now);
    if (timeoutCheck?.timedOut) {
      return { ok: true, room, timeoutEnded: true };
    }

    let moveResult;
    try {
      moveResult = room.chess.move({
        from: moveInput.from,
        to: moveInput.to,
        promotion: moveInput.promotion || 'q'
      });
    } catch {
      return { ok: false, error: 'Nước đi không hợp lệ theo luật cờ vua.' };
    }

    if (!moveResult) {
      return { ok: false, error: 'Nước đi không hợp lệ theo luật cờ vua.' };
    }

    if (room.timeMinutes > 0 && room.incrementSeconds > 0) {
      room.clocks[role] += room.incrementSeconds * 1000;
    }
    room.lastTickAt = now;
    room.drawOfferFrom = null;

    const entry = {
      ply: room.moves.length + 1,
      san: moveResult.san,
      lan: moveResult.lan,
      from: moveResult.from,
      to: moveResult.to,
      color: moveResult.color,
      piece: moveResult.piece,
      captured: moveResult.captured || null,
      promotion: moveResult.promotion || null,
      flags: moveResult.flags,
      fenBefore: moveResult.before,
      fenAfter: moveResult.after,
      inCheck: room.chess.inCheck()
    };
    room.moves.push(entry);

    this.#evaluateGameEnd(room);
    return { ok: true, room, move: entry };
  }

  #evaluateGameEnd(room) {
    const c = room.chess;
    if (c.isCheckmate()) {
      const winner = c.turn() === 'w' ? 'b' : 'w';
      room.status = 'finished';
      room.result = winner === 'w' ? '1-0' : '0-1';
      room.resultReason = `Chiếu hết! ${winner === 'w' ? 'Quân Trắng' : 'Quân Đen'} giành chiến thắng.`;
      return;
    }
    if (c.isStalemate()) {
      room.status = 'finished';
      room.result = '1/2-1/2';
      room.resultReason = 'Hòa cờ do hết nước đi hợp lệ (Stalemate).';
      return;
    }
    if (c.isThreefoldRepetition()) {
      room.status = 'finished';
      room.result = '1/2-1/2';
      room.resultReason = 'Hòa cờ do lặp lại thế cờ 3 lần.';
      return;
    }
    if (c.isInsufficientMaterial()) {
      room.status = 'finished';
      room.result = '1/2-1/2';
      room.resultReason = 'Hòa cờ do không đủ lực lượng chiếu hết.';
      return;
    }
    if (c.isDraw()) {
      room.status = 'finished';
      room.result = '1/2-1/2';
      room.resultReason = 'Hòa cờ theo luật 50 nước.';
    }
  }

  resign(clientId) {
    const room = this.getRoomByClient(clientId);
    if (!room) return { ok: false, error: 'Không tìm thấy phòng.' };
    const role = this.getPlayerRole(room, clientId);
    if (role !== 'w' && role !== 'b') {
      return { ok: false, error: 'Khán giả không thể đầu hàng.' };
    }
    if (room.status !== 'playing') {
      return { ok: false, error: 'Ván đấu không đang diễn ra.' };
    }
    const winner = role === 'w' ? 'b' : 'w';
    room.status = 'finished';
    room.result = winner === 'w' ? '1-0' : '0-1';
    room.resultReason = `${role === 'w' ? 'Quân Trắng' : 'Quân Đen'} đã đầu hàng.`;
    room.drawOfferFrom = null;
    return { ok: true, room };
  }

  offerDraw(clientId) {
    const room = this.getRoomByClient(clientId);
    if (!room) return { ok: false, error: 'Không tìm thấy phòng.' };
    const role = this.getPlayerRole(room, clientId);
    if (role !== 'w' && role !== 'b') {
      return { ok: false, error: 'Chỉ người chơi mới có thể cầu hòa.' };
    }
    if (room.status !== 'playing') {
      return { ok: false, error: 'Ván đấu không đang diễn ra.' };
    }
    if (room.drawOfferFrom === role) {
      return { ok: false, error: 'Bạn đã gửi lời mời hòa rồi.' };
    }
    // If opponent already offered draw, offering back accepts it
    if (room.drawOfferFrom && room.drawOfferFrom !== role) {
      room.status = 'finished';
      room.result = '1/2-1/2';
      room.resultReason = 'Hai bên đồng ý hòa cờ.';
      room.drawOfferFrom = null;
      return { ok: true, room, accepted: true };
    }
    room.drawOfferFrom = role;
    return { ok: true, room, offeredBy: role };
  }

  respondDraw(clientId, accept) {
    const room = this.getRoomByClient(clientId);
    if (!room) return { ok: false, error: 'Không tìm thấy phòng.' };
    const role = this.getPlayerRole(room, clientId);
    if (role !== 'w' && role !== 'b') {
      return { ok: false, error: 'Chỉ người chơi mới có thể phản hồi.' };
    }
    if (!room.drawOfferFrom || room.drawOfferFrom === role || room.status !== 'playing') {
      return { ok: false, error: 'Không có lời mời hòa nào cần phản hồi.' };
    }
    if (accept) {
      room.status = 'finished';
      room.result = '1/2-1/2';
      room.resultReason = 'Hai bên đồng ý hòa cờ.';
      room.drawOfferFrom = null;
      return { ok: true, room, accepted: true };
    }
    room.drawOfferFrom = null;
    return { ok: true, room, accepted: false };
  }

  requestRematch(clientId) {
    const room = this.getRoomByClient(clientId);
    if (!room) return { ok: false, error: 'Không tìm thấy phòng.' };
    const role = this.getPlayerRole(room, clientId);
    if (role !== 'w' && role !== 'b') {
      return { ok: false, error: 'Chỉ người chơi mới có thể mời tái đấu.' };
    }
    if (room.status !== 'finished') {
      return { ok: false, error: 'Ván đấu chưa kết thúc.' };
    }
    if (!room.players.w || !room.players.b) {
      return { ok: false, error: 'Cần đủ 2 người chơi trong phòng để tái đấu.' };
    }
    if (room.rematchFrom && room.rematchFrom !== role) {
      // Both agreed -> reset & swap colors
      const prevW = room.players.w;
      const prevB = room.players.b;
      room.players.w = prevB;
      room.players.b = prevW;
      room.chess = new Chess();
      room.moves = [];
      const initialMs = room.timeMinutes > 0 ? room.timeMinutes * 60 * 1000 : null;
      room.clocks = { w: initialMs, b: initialMs };
      room.lastTickAt = Date.now();
      room.status = 'playing';
      room.result = null;
      room.resultReason = null;
      room.drawOfferFrom = null;
      room.rematchFrom = null;
      return { ok: true, room, restarted: true };
    }
    room.rematchFrom = role;
    return { ok: true, room, restarted: false, requestedBy: role };
  }

  leaveRoom(clientId) {
    const code = this.clientToRoom.get(clientId);
    if (!code) return null;
    this.clientToRoom.delete(clientId);

    const room = this.rooms.get(code);
    if (!room) return null;

    if (room.spectators.has(clientId)) {
      room.spectators.delete(clientId);
      return { room, closed: false, leftRole: 'spectator' };
    }

    const role = this.getPlayerRole(room, clientId);
    if (!role) return null;

    const leaverName = room.players[role]?.name || 'Người chơi';

    if (room.status === 'playing') {
      const winner = role === 'w' ? 'b' : 'w';
      room.status = 'finished';
      room.result = winner === 'w' ? '1-0' : '0-1';
      room.resultReason = `${leaverName} đã rời phòng. ${winner === 'w' ? 'Quân Trắng' : 'Quân Đen'} thắng.`;
      room.drawOfferFrom = null;
    }

    room.players[role] = null;

    if (!room.players.w && !room.players.b) {
      for (const specId of room.spectators.keys()) {
        this.clientToRoom.delete(specId);
      }
      this.rooms.delete(code);
      return { room, closed: true, leftRole: role };
    }

    return { room, closed: false, leftRole: role };
  }

  serializeRoom(room, viewerId = null) {
    const clocks = { ...room.clocks };
    if (room.status === 'playing' && room.timeMinutes > 0 && room.lastTickAt) {
      const turn = room.chess.turn();
      const elapsed = Math.max(0, Date.now() - room.lastTickAt);
      clocks[turn] = Math.max(0, clocks[turn] - elapsed);
    }

    return {
      code: room.code,
      fen: room.chess.fen(),
      turn: room.chess.turn(),
      inCheck: room.chess.inCheck(),
      isGameOver: room.chess.isGameOver(),
      moves: room.moves,
      players: {
        w: room.players.w ? { name: room.players.w.name, connected: room.players.w.connected } : null,
        b: room.players.b ? { name: room.players.b.name, connected: room.players.b.connected } : null
      },
      spectatorCount: room.spectators.size,
      yourRole: viewerId ? this.getPlayerRole(room, viewerId) : null,
      isPublic: room.isPublic,
      timeMinutes: room.timeMinutes,
      incrementSeconds: room.incrementSeconds,
      clocks,
      status: room.status,
      result: room.result,
      resultReason: room.resultReason,
      drawOfferFrom: room.drawOfferFrom,
      rematchFrom: room.rematchFrom
    };
  }
}
