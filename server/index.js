import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { RoomManager, sanitizeGuestName } from './roomManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export function createChessServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });
  const roomManager = new RoomManager();
  const clients = new Map(); // clientId -> { id, name, ws }

  // Serve vendor ESM & Stockfish WASM cleanly
  const sendOpts = { dotfiles: 'allow' };

  app.get('/vendor/chess.js', (_req, res) => {
    res.type('application/javascript; charset=utf-8');
    res.sendFile(path.join(ROOT_DIR, 'node_modules/chess.js/dist/esm/chess.js'), sendOpts);
  });

  app.get('/vendor/stockfish/stockfish-19-lite-single.js', (_req, res) => {
    res.type('application/javascript; charset=utf-8');
    res.sendFile(path.join(ROOT_DIR, 'node_modules/stockfish/bin/stockfish-19-lite-single.js'), sendOpts);
  });

  app.get('/vendor/stockfish/stockfish-19-lite-single.wasm', (_req, res) => {
    res.type('application/wasm');
    res.sendFile(path.join(ROOT_DIR, 'node_modules/stockfish/bin/stockfish-19-lite-single.wasm'), sendOpts);
  });

  app.get('/shared/classifier.js', (_req, res) => {
    res.type('application/javascript; charset=utf-8');
    res.sendFile(path.join(ROOT_DIR, 'shared/classifier.js'), sendOpts);
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      rooms: roomManager.rooms.size,
      clients: clients.size
    });
  });

  app.get('/api/rooms', (_req, res) => {
    res.json({ rooms: roomManager.getPublicRooms() });
  });

  app.use(express.static(path.join(ROOT_DIR, 'public'), { dotfiles: 'allow' }));

  function sendTo(ws, payload) {
    if (ws && ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function broadcastRoomState(room, extra = {}) {
    if (!room) return;
    const recipientIds = new Set();
    if (room.players.w) recipientIds.add(room.players.w.id);
    if (room.players.b) recipientIds.add(room.players.b.id);
    for (const specId of room.spectators.keys()) recipientIds.add(specId);

    for (const cid of recipientIds) {
      const client = clients.get(cid);
      if (client) {
        sendTo(client.ws, {
          type: 'room_state',
          room: roomManager.serializeRoom(room, cid),
          ...extra
        });
      }
    }
  }

  function broadcastLobbyRooms() {
    const rooms = roomManager.getPublicRooms();
    for (const client of clients.values()) {
      if (!roomManager.getRoomByClient(client.id)) {
        sendTo(client.ws, { type: 'lobby_rooms', rooms });
      }
    }
  }

  function broadcastChat(room, senderName, role, text, isSystem = false) {
    const recipientIds = new Set();
    if (room.players.w) recipientIds.add(room.players.w.id);
    if (room.players.b) recipientIds.add(room.players.b.id);
    for (const specId of room.spectators.keys()) recipientIds.add(specId);

    const message = {
      type: 'chat_message',
      senderName,
      role,
      text,
      isSystem,
      timestamp: Date.now()
    };

    for (const cid of recipientIds) {
      const client = clients.get(cid);
      if (client) sendTo(client.ws, message);
    }
  }

  wss.on('connection', (ws) => {
    const clientId = crypto.randomUUID();
    const client = {
      id: clientId,
      name: sanitizeGuestName(''),
      ws
    };
    clients.set(clientId, client);

    sendTo(ws, {
      type: 'welcome',
      clientId,
      guestName: client.name,
      rooms: roomManager.getPublicRooms()
    });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        sendTo(ws, { type: 'error', message: 'Dữ liệu gửi lên không hợp lệ.' });
        return;
      }

      switch (msg.type) {
        case 'ping': {
          sendTo(ws, { type: 'pong' });
          break;
        }

        case 'set_guest': {
          client.name = sanitizeGuestName(msg.name);
          const room = roomManager.getRoomByClient(client.id);
          if (room) {
            if (room.players.w?.id === client.id) room.players.w.name = client.name;
            if (room.players.b?.id === client.id) room.players.b.name = client.name;
            if (room.spectators.has(client.id)) room.spectators.get(client.id).name = client.name;
            broadcastRoomState(room);
          }
          sendTo(ws, { type: 'guest_updated', guestName: client.name });
          broadcastLobbyRooms();
          break;
        }

        case 'list_rooms': {
          sendTo(ws, { type: 'lobby_rooms', rooms: roomManager.getPublicRooms() });
          break;
        }

        case 'create_room': {
          if (msg.guestName) client.name = sanitizeGuestName(msg.guestName);
          const res = roomManager.createRoom(client, msg.options || {});
          if (!res.ok) {
            sendTo(ws, { type: 'error', message: res.error });
            return;
          }
          broadcastRoomState(res.room);
          broadcastChat(res.room, 'Hệ thống', 'system', `${client.name} đã tạo phòng ${res.room.code}.`, true);
          broadcastLobbyRooms();
          break;
        }

        case 'join_room': {
          if (msg.guestName) client.name = sanitizeGuestName(msg.guestName);
          const res = roomManager.joinRoom(client, msg.code);
          if (!res.ok) {
            sendTo(ws, { type: 'error', message: res.error });
            return;
          }
          broadcastRoomState(res.room);
          const roleLabel =
            res.role === 'w' ? 'Quân Trắng' : res.role === 'b' ? 'Quân Đen' : 'Khán giả';
          broadcastChat(
            res.room,
            'Hệ thống',
            'system',
            `${client.name} đã vào phòng (${roleLabel}).`,
            true
          );
          broadcastLobbyRooms();
          break;
        }

        case 'leave_room': {
          const left = roomManager.leaveRoom(client.id);
          sendTo(ws, { type: 'left_room' });
          if (left && !left.closed) {
            broadcastRoomState(left.room);
            broadcastChat(left.room, 'Hệ thống', 'system', `${client.name} đã rời phòng.`, true);
          }
          broadcastLobbyRooms();
          break;
        }

        case 'make_move': {
          const res = roomManager.makeMove(client.id, {
            from: msg.from,
            to: msg.to,
            promotion: msg.promotion
          });
          if (!res.ok) {
            sendTo(ws, { type: 'error', message: res.error });
            return;
          }
          broadcastRoomState(res.room, { lastMove: res.move || null });
          break;
        }

        case 'resign': {
          const res = roomManager.resign(client.id);
          if (!res.ok) {
            sendTo(ws, { type: 'error', message: res.error });
            return;
          }
          broadcastRoomState(res.room);
          broadcastChat(res.room, 'Hệ thống', 'system', res.room.resultReason, true);
          break;
        }

        case 'offer_draw': {
          const res = roomManager.offerDraw(client.id);
          if (!res.ok) {
            sendTo(ws, { type: 'error', message: res.error });
            return;
          }
          broadcastRoomState(res.room);
          if (res.accepted) {
            broadcastChat(res.room, 'Hệ thống', 'system', res.room.resultReason, true);
          } else {
            broadcastChat(res.room, 'Hệ thống', 'system', `${client.name} đề nghị hòa cờ.`, true);
          }
          break;
        }

        case 'respond_draw': {
          const res = roomManager.respondDraw(client.id, Boolean(msg.accept));
          if (!res.ok) {
            sendTo(ws, { type: 'error', message: res.error });
            return;
          }
          broadcastRoomState(res.room);
          broadcastChat(
            res.room,
            'Hệ thống',
            'system',
            res.accepted ? 'Hai bên đồng ý hòa cờ.' : `${client.name} đã từ chối lời mời hòa.`,
            true
          );
          break;
        }

        case 'request_rematch': {
          const res = roomManager.requestRematch(client.id);
          if (!res.ok) {
            sendTo(ws, { type: 'error', message: res.error });
            return;
          }
          broadcastRoomState(res.room);
          broadcastChat(
            res.room,
            'Hệ thống',
            'system',
            res.restarted
              ? 'Ván tái đấu đã bắt đầu (đổi màu quân)!'
              : `${client.name} muốn chơi lại ván mới.`,
            true
          );
          break;
        }

        case 'chat_message': {
          const room = roomManager.getRoomByClient(client.id);
          if (!room) {
            sendTo(ws, { type: 'error', message: 'Bạn chưa ở trong phòng.' });
            return;
          }
          const text = String(msg.text || '').replace(/[\r\n]/g, ' ').trim().slice(0, 200);
          if (!text) return;
          const role = roomManager.getPlayerRole(room, client.id) || 'spectator';
          broadcastChat(room, client.name, role, text, false);
          break;
        }

        default:
          sendTo(ws, { type: 'error', message: 'Lệnh không được hỗ trợ.' });
      }
    });

    ws.on('close', () => {
      const left = roomManager.leaveRoom(client.id);
      clients.delete(client.id);
      if (left && !left.closed) {
        broadcastRoomState(left.room);
        broadcastChat(left.room, 'Hệ thống', 'system', `${client.name} đã mất kết nối.`, true);
      }
      broadcastLobbyRooms();
    });
  });

  // Periodic timeout check for timed online games
  const clockInterval = setInterval(() => {
    const now = Date.now();
    for (const room of roomManager.rooms.values()) {
      if (room.status === 'playing' && room.timeMinutes > 0) {
        const res = roomManager.syncClock(room, now);
        if (res?.timedOut) {
          broadcastRoomState(room);
          broadcastChat(room, 'Hệ thống', 'system', room.resultReason, true);
        }
      }
    }
  }, 1000);
  clockInterval.unref();

  function closeServer() {
    clearInterval(clockInterval);
    return new Promise((resolve) => {
      wss.close(() => {
        server.close(() => resolve());
      });
    });
  }

  return { app, server, wss, roomManager, closeServer };
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const addrs = [];
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        addrs.push(net.address);
      }
    }
  }
  return addrs;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const { server } = createChessServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`\n♟️  Website Cờ Vua Online đang chạy tại:`);
    console.log(`   - Local:   http://localhost:${port}`);
    for (const ip of getLanAddresses()) {
      console.log(`   - Mạng LAN: http://${ip}:${port}`);
    }
    console.log('');
  });
}
