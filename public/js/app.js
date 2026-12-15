import { Chess } from '/vendor/chess.js';
import {
  CLASSIFICATION_META,
  classifyMove,
  formatEval,
  negateScore,
  scoreToWinPercent
} from '/shared/classifier.js';
import { getPieceSvg } from '/js/pieces.js';
import { isMuted, playChessSound, setMuted } from '/js/sound.js';
import { AI_DIFFICULTIES, StockfishWorkerClient } from '/js/stockfishClient.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_ORDER = ['q', 'r', 'b', 'n', 'p'];
const PIECE_UNICODE = {
  wp: '♙', wn: '♘', wb: '♗', wr: '♖', wq: '♕',
  bp: '♟', bn: '♞', bb: '♝', br: '♜', bq: '♛'
};

const analysisEngine = new StockfishWorkerClient();
const aiEngine = new StockfishWorkerClient();

const state = {
  guestName: '',
  mode: 'ai', // 'ai' | 'online'
  orientation: 'w',
  boardTheme: 'wood', // 'wood' | 'emerald'
  showArrow: true,

  // AI Mode State
  aiGame: new Chess(),
  aiMoves: [],
  aiPlayerColor: 'w',
  aiDifficulty: 'medium',
  aiResult: null, // { score, reason }
  aiThinking: false,

  // Online Mode State
  ws: null,
  wsConnected: false,
  clientId: null,
  lobbyRooms: [],
  onlineRoom: null,
  chatMessages: [],

  // Shared Interaction & Review State
  selectedSquare: null,
  legalTargets: [],
  pendingPromotion: null, // { from, to }
  viewPly: null, // null = live, number = 0..moves.length
  resultDismissed: false,

  // Stockfish Analysis Cache
  gameEpoch: 1,
  posEvalCache: new Map(), // fen -> { score, bestUci, bestSan }
  moveAnalyses: new Map(), // ply (1-based) -> classification result
  analyzingPlies: new Set(),
  lastArrowMove: null // { from, to, color }
};

// DOM References
const el = {
  btnModeAi: document.getElementById('btn-mode-ai'),
  btnModeOnline: document.getElementById('btn-mode-online'),
  btnEditGuest: document.getElementById('btn-edit-guest'),
  headerGuestName: document.getElementById('header-guest-name'),
  btnThemeToggle: document.getElementById('btn-theme-toggle'),
  btnSoundToggle: document.getElementById('btn-sound-toggle'),

  evalFillBlack: document.getElementById('eval-fill-black'),
  evalScoreLabel: document.getElementById('eval-score-label'),
  boardFrame: document.getElementById('board-frame'),
  chessboard: document.getElementById('chessboard'),
  arrowLayer: document.getElementById('board-arrow-layer'),
  promotionModal: document.getElementById('promotion-modal'),
  promotionChoices: document.getElementById('promotion-choices'),
  resultBanner: document.getElementById('result-banner'),
  resultScore: document.getElementById('result-score'),
  resultText: document.getElementById('result-text'),
  btnBannerNew: document.getElementById('btn-banner-new'),
  btnBannerClose: document.getElementById('btn-banner-close'),

  topAvatar: document.getElementById('top-avatar'),
  topName: document.getElementById('top-name'),
  topTag: document.getElementById('top-tag'),
  topCaptured: document.getElementById('top-captured'),
  topTurnIndicator: document.getElementById('top-turn-indicator'),
  topClock: document.getElementById('top-clock'),

  bottomAvatar: document.getElementById('bottom-avatar'),
  bottomName: document.getElementById('bottom-name'),
  bottomTag: document.getElementById('bottom-tag'),
  bottomCaptured: document.getElementById('bottom-captured'),
  bottomTurnIndicator: document.getElementById('bottom-turn-indicator'),
  bottomClock: document.getElementById('bottom-clock'),

  btnNavStart: document.getElementById('btn-nav-start'),
  btnNavPrev: document.getElementById('btn-nav-prev'),
  btnNavNext: document.getElementById('btn-nav-next'),
  btnNavEnd: document.getElementById('btn-nav-end'),
  btnFlipBoard: document.getElementById('btn-flip-board'),
  btnToggleArrow: document.getElementById('btn-toggle-arrow'),
  reviewNotice: document.getElementById('review-notice'),
  reviewPly: document.getElementById('review-ply'),
  btnBackLive: document.getElementById('btn-back-live'),

  engineStatus: document.getElementById('engine-status'),
  analysisMoveSan: document.getElementById('analysis-move-san'),
  analysisBadge: document.getElementById('analysis-badge'),
  analysisExplanation: document.getElementById('analysis-explanation'),
  analysisBestMove: document.getElementById('analysis-best-move'),
  analysisEvalText: document.getElementById('analysis-eval-text'),

  sumWGood: document.getElementById('sum-w-good'),
  sumWInaccuracy: document.getElementById('sum-w-inaccuracy'),
  sumWMistake: document.getElementById('sum-w-mistake'),
  sumWBlunder: document.getElementById('sum-w-blunder'),
  sumBGood: document.getElementById('sum-b-good'),
  sumBInaccuracy: document.getElementById('sum-b-inaccuracy'),
  sumBMistake: document.getElementById('sum-b-mistake'),
  sumBBlunder: document.getElementById('sum-b-blunder'),

  moveCountLabel: document.getElementById('move-count-label'),
  moveList: document.getElementById('move-list'),

  aiPanel: document.getElementById('ai-panel'),
  aiDifficulty: document.getElementById('ai-difficulty'),
  aiColor: document.getElementById('ai-color'),
  btnAiNew: document.getElementById('btn-ai-new'),
  btnAiUndo: document.getElementById('btn-ai-undo'),
  btnAiResign: document.getElementById('btn-ai-resign'),

  onlinePanel: document.getElementById('online-panel'),
  wsStatus: document.getElementById('ws-status'),
  onlineLobby: document.getElementById('online-lobby'),
  onlineColor: document.getElementById('online-color'),
  onlineTime: document.getElementById('online-time'),
  onlinePublic: document.getElementById('online-public'),
  btnCreateRoom: document.getElementById('btn-create-room'),
  inputRoomCode: document.getElementById('input-room-code'),
  btnJoinCode: document.getElementById('btn-join-code'),
  btnRefreshRooms: document.getElementById('btn-refresh-rooms'),
  publicRoomsList: document.getElementById('public-rooms-list'),

  onlineRoom: document.getElementById('online-room'),
  roomCodeDisplay: document.getElementById('room-code-display'),
  btnCopyCode: document.getElementById('btn-copy-code'),
  roomStatusBanner: document.getElementById('room-status-banner'),
  drawOfferBox: document.getElementById('draw-offer-box'),
  btnAcceptDraw: document.getElementById('btn-accept-draw'),
  btnDeclineDraw: document.getElementById('btn-decline-draw'),
  btnOnlineDraw: document.getElementById('btn-online-draw'),
  btnOnlineResign: document.getElementById('btn-online-resign'),
  btnOnlineRematch: document.getElementById('btn-online-rematch'),
  btnLeaveRoom: document.getElementById('btn-leave-room'),
  chatMessages: document.getElementById('chat-messages'),
  chatForm: document.getElementById('chat-form'),
  chatInput: document.getElementById('chat-input'),

  guestModal: document.getElementById('guest-modal'),
  guestForm: document.getElementById('guest-form'),
  guestNameInput: document.getElementById('guest-name-input'),
  btnRandomGuest: document.getElementById('btn-random-guest'),
  toastContainer: document.getElementById('toast-container')
};

// ---------------- Utility Helpers ----------------

function showToast(message, isError = false) {
  const item = document.createElement('div');
  item.className = `toast ${isError ? 'toast-error' : ''}`;
  item.textContent = message;
  el.toastContainer.appendChild(item);
  setTimeout(() => {
    item.remove();
  }, 3400);
}

function generateRandomGuestName() {
  return `Kỳ Thủ ${Math.floor(1000 + Math.random() * 9000)}`;
}

function uciToSan(fen, uci) {
  if (!uci || uci.length < 4) return null;
  try {
    const temp = new Chess(fen);
    const move = temp.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4] || undefined
    });
    return move ? move.san : uci;
  } catch {
    return uci;
  }
}

function formatClock(ms) {
  if (ms === null || ms === undefined) return '--:--';
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getActiveMoves() {
  if (state.mode === 'ai') return state.aiMoves;
  return state.onlineRoom ? state.onlineRoom.moves : [];
}

function getLiveFen() {
  if (state.mode === 'ai') return state.aiGame.fen();
  return state.onlineRoom ? state.onlineRoom.fen : START_FEN;
}

function getViewedFenAndPly() {
  const moves = getActiveMoves();
  if (state.viewPly === null || state.viewPly >= moves.length) {
    return { fen: getLiveFen(), ply: moves.length, isLive: true };
  }
  if (state.viewPly <= 0) {
    return { fen: START_FEN, ply: 0, isLive: moves.length === 0 };
  }
  return {
    fen: moves[state.viewPly - 1].fenAfter,
    ply: state.viewPly,
    isLive: false
  };
}

function computeCapturedAndMaterial(fen) {
  const startCounts = {
    w: { p: 8, n: 2, b: 2, r: 2, q: 1 },
    b: { p: 8, n: 2, b: 2, r: 2, q: 1 }
  };
  const boardCounts = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 }
  };

  const c = new Chess(fen);
  let wMat = 0;
  let bMat = 0;
  for (const row of c.board()) {
    for (const sq of row) {
      if (!sq) continue;
      if (sq.type !== 'k') {
        boardCounts[sq.color][sq.type] += 1;
        if (sq.color === 'w') wMat += PIECE_VALUES[sq.type];
        else bMat += PIECE_VALUES[sq.type];
      }
    }
  }

  // Pieces captured BY White (black's missing pieces) and BY Black (white's missing pieces)
  const capturedByWhite = [];
  const capturedByBlack = [];
  for (const t of PIECE_ORDER) {
    const missingBlack = Math.max(0, startCounts.b[t] - boardCounts.b[t]);
    for (let i = 0; i < missingBlack; i += 1) capturedByWhite.push(PIECE_UNICODE[`b${t}`]);
    const missingWhite = Math.max(0, startCounts.w[t] - boardCounts.w[t]);
    for (let i = 0; i < missingWhite; i += 1) capturedByBlack.push(PIECE_UNICODE[`w${t}`]);
  }

  return {
    capturedByWhite,
    capturedByBlack,
    wDiff: wMat - bMat,
    bDiff: bMat - wMat
  };
}

function canPlayerMoveNow() {
  const { isLive } = getViewedFenAndPly();
  if (!isLive || state.pendingPromotion) return false;

  if (state.mode === 'ai') {
    if (state.aiResult || state.aiGame.isGameOver() || state.aiThinking) return false;
    return state.aiGame.turn() === state.aiPlayerColor;
  }

  const room = state.onlineRoom;
  if (!room || room.status !== 'playing') return false;
  return room.yourRole === room.turn;
}

// ---------------- Stockfish Analysis Pipeline ----------------

async function evaluateFenCached(fen, epoch) {
  if (state.posEvalCache.has(fen)) {
    return state.posEvalCache.get(fen);
  }
  const c = new Chess(fen);
  if (c.isCheckmate()) {
    const score = { type: 'mate', value: -1 };
    const result = { score, bestUci: null, bestSan: null };
    state.posEvalCache.set(fen, result);
    return result;
  }
  if (c.isGameOver()) {
    const score = { type: 'cp', value: 0 };
    const result = { score, bestUci: null, bestSan: null };
    state.posEvalCache.set(fen, result);
    return result;
  }

  const res = await analysisEngine.evaluate(fen, { depth: 12, movetime: 420, skillLevel: 20 });
  if (res.cancelled || epoch !== state.gameEpoch) return null;

  const bestSan = res.bestMove ? uciToSan(fen, res.bestMove) : null;
  const result = {
    score: res.score || { type: 'cp', value: 0 },
    bestUci: res.bestMove,
    bestSan
  };
  state.posEvalCache.set(fen, result);
  return result;
}

async function analyzeMove(ply, moveEntry, epoch) {
  if (state.moveAnalyses.has(ply) || state.analyzingPlies.has(ply)) return;
  state.analyzingPlies.add(ply);
  try {
    const beforeEval = await evaluateFenCached(moveEntry.fenBefore, epoch);
    if (!beforeEval || epoch !== state.gameEpoch) return;

    const afterEval = await evaluateFenCached(moveEntry.fenAfter, epoch);
    if (!afterEval || epoch !== state.gameEpoch) return;

    const afterChess = new Chess(moveEntry.fenAfter);
    const isCheckmate = afterChess.isCheckmate();
    const isDraw = !isCheckmate && afterChess.isGameOver();
    const inCheck = afterChess.inCheck();

    // Eval from mover's perspective
    const evalBeforeMover = beforeEval.score;
    const evalAfterMover = isCheckmate
      ? { type: 'mate', value: 1 }
      : negateScore(afterEval.score);

    const evalAfterWhite =
      moveEntry.color === 'w' ? evalAfterMover : negateScore(evalAfterMover);

    const cls = classifyMove({
      evalBefore: evalBeforeMover,
      evalAfter: evalAfterMover,
      playedUci: moveEntry.lan,
      bestUci: beforeEval.bestUci,
      bestSan: beforeEval.bestSan,
      moveInfo: moveEntry,
      isCheckmate,
      isDraw,
      inCheck
    });

    state.moveAnalyses.set(ply, {
      ...cls,
      evalAfterWhite,
      bestUciBefore: beforeEval.bestUci,
      bestSanBefore: beforeEval.bestSan,
      bestUciAfter: afterEval.bestUci,
      bestSanAfter: afterEval.bestSan
    });

    if (epoch === state.gameEpoch) {
      renderAll();
    }
  } catch {
    // Ignore transient worker errors if game changed
  } finally {
    state.analyzingPlies.delete(ply);
  }
}

function resetAnalysisForNewGame() {
  state.gameEpoch += 1;
  analysisEngine.cancelPending();
  state.moveAnalyses.clear();
  state.analyzingPlies.clear();
  state.viewPly = null;
  state.selectedSquare = null;
  state.legalTargets = [];
  state.pendingPromotion = null;
  state.resultDismissed = false;

  const epoch = state.gameEpoch;
  evaluateFenCached(START_FEN, epoch).then(() => {
    if (epoch === state.gameEpoch) renderAnalysisAndEval();
  });
}

function queueMissingMoveAnalyses() {
  const moves = getActiveMoves();
  const epoch = state.gameEpoch;
  for (let i = 0; i < moves.length; i += 1) {
    const ply = i + 1;
    if (!state.moveAnalyses.has(ply) && !state.analyzingPlies.has(ply)) {
      analyzeMove(ply, moves[i], epoch);
    }
  }
}

// ---------------- AI Mode Logic ----------------

function startNewAiGame() {
  aiEngine.cancelPending();
  state.aiThinking = false;
  state.aiGame = new Chess();
  state.aiMoves = [];
  state.aiResult = null;

  const pref = el.aiColor.value;
  if (pref === 'random') {
    state.aiPlayerColor = Math.random() < 0.5 ? 'w' : 'b';
  } else {
    state.aiPlayerColor = pref;
  }
  state.aiDifficulty = el.aiDifficulty.value;
  state.orientation = state.aiPlayerColor;

  resetAnalysisForNewGame();
  renderAll();

  if (state.aiPlayerColor === 'b') {
    triggerAiMove();
  }
}

function evaluateAiGameOver() {
  const c = state.aiGame;
  if (c.isCheckmate()) {
    const winner = c.turn() === 'w' ? 'b' : 'w';
    state.aiResult = {
      score: winner === 'w' ? '1 - 0' : '0 - 1',
      reason:
        winner === state.aiPlayerColor
          ? 'Chiếu hết! Bạn đã đánh bại Stockfish.'
          : 'Chiếu hết! Stockfish đã giành chiến thắng.'
    };
    return true;
  }
  if (c.isStalemate()) {
    state.aiResult = { score: '½ - ½', reason: 'Hòa cờ (Stalemate).' };
    return true;
  }
  if (c.isThreefoldRepetition()) {
    state.aiResult = { score: '½ - ½', reason: 'Hòa cờ do lặp lại thế cờ 3 lần.' };
    return true;
  }
  if (c.isInsufficientMaterial()) {
    state.aiResult = { score: '½ - ½', reason: 'Hòa cờ do không đủ lực lượng chiếu hết.' };
    return true;
  }
  if (c.isDraw()) {
    state.aiResult = { score: '½ - ½', reason: 'Hòa cờ theo luật 50 nước.' };
    return true;
  }
  return false;
}

function applyLocalAiMove(moveObj) {
  let moveResult = null;
  try {
    moveResult = state.aiGame.move(moveObj);
  } catch {
    return null;
  }
  if (!moveResult) return null;

  const inCheck = state.aiGame.inCheck();
  const entry = {
    ply: state.aiMoves.length + 1,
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
    inCheck
  };
  state.aiMoves.push(entry);

  const ended = evaluateAiGameOver();
  if (ended) playChessSound('end');
  else if (inCheck) playChessSound('check');
  else if (entry.flags.includes('k') || entry.flags.includes('q')) playChessSound('castle');
  else if (entry.captured) playChessSound('capture');
  else playChessSound('move');

  const epoch = state.gameEpoch;
  analyzeMove(entry.ply, entry, epoch);
  return entry;
}

async function triggerAiMove() {
  if (state.mode !== 'ai' || state.aiResult || state.aiGame.isGameOver()) return;
  if (state.aiGame.turn() === state.aiPlayerColor) return;

  const epoch = state.gameEpoch;
  const fenAtRequest = state.aiGame.fen();
  const diff = AI_DIFFICULTIES[state.aiDifficulty] || AI_DIFFICULTIES.medium;
  state.aiThinking = true;
  renderPlayerBars();

  try {
    const res = await aiEngine.evaluate(fenAtRequest, {
      skillLevel: diff.skillLevel,
      depth: diff.depth,
      movetime: diff.movetime
    });
    if (res.cancelled || epoch !== state.gameEpoch || state.mode !== 'ai') return;
    if (state.aiGame.fen() !== fenAtRequest || !res.bestMove) return;

    const uci = res.bestMove;
    applyLocalAiMove({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4] || 'q'
    });
  } catch {
    showToast('Stockfish gặp sự cố khi tính nước đi.', true);
  } finally {
    state.aiThinking = false;
    renderAll();
  }
}

function undoAiMove() {
  if (state.mode !== 'ai' || state.aiMoves.length === 0) return;
  aiEngine.cancelPending();
  state.aiThinking = false;
  state.aiResult = null;
  state.resultDismissed = false;

  // Undo AI reply + player's last move (or 1 move if it's currently AI's turn)
  const steps = state.aiGame.turn() === state.aiPlayerColor && state.aiMoves.length >= 2 ? 2 : 1;
  for (let i = 0; i < steps; i += 1) {
    state.aiGame.undo();
    const removed = state.aiMoves.pop();
    if (removed) {
      state.moveAnalyses.delete(removed.ply);
      state.analyzingPlies.delete(removed.ply);
    }
  }

  state.viewPly = null;
  state.selectedSquare = null;
  state.legalTargets = [];
  renderAll();
}

// ---------------- Online Mode (WebSocket) ----------------

function wsSend(payload) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(payload));
    return true;
  }
  showToast('Chưa kết nối tới máy chủ.', true);
  return false;
}

function updateWsStatusBadge(connected) {
  state.wsConnected = connected;
  el.wsStatus.textContent = connected ? 'Đã kết nối' : 'Đang kết nối lại...';
  el.wsStatus.className = `status-pill ${connected ? 'status-ready' : 'status-loading'}`;
}

function connectWebSocket() {
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${window.location.host}/ws`;
  const ws = new WebSocket(wsUrl);
  state.ws = ws;

  let heartbeatTimer = null;

  ws.onopen = () => {
    updateWsStatusBadge(true);
    if (state.guestName) {
      wsSend({ type: 'set_guest', name: state.guestName });
    }
    wsSend({ type: 'list_rooms' });
    heartbeatTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }));
      }
    }, 25000);
  };

  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }

    if (msg.type === 'welcome') {
      state.clientId = msg.clientId;
      state.lobbyRooms = msg.rooms || [];
      if (state.guestName) {
        wsSend({ type: 'set_guest', name: state.guestName });
      }
      renderLobbyRooms();
      return;
    }

    if (msg.type === 'guest_updated') {
      state.guestName = msg.guestName;
      el.headerGuestName.textContent = state.guestName;
      localStorage.setItem('covua_guest_name', state.guestName);
      return;
    }

    if (msg.type === 'lobby_rooms') {
      state.lobbyRooms = msg.rooms || [];
      renderLobbyRooms();
      return;
    }

    if (msg.type === 'left_room') {
      state.onlineRoom = null;
      state.chatMessages = [];
      resetAnalysisForNewGame();
      renderAll();
      return;
    }

    if (msg.type === 'room_state') {
      handleIncomingRoomState(msg.room, msg.lastMove);
      return;
    }

    if (msg.type === 'chat_message') {
      state.chatMessages.push(msg);
      if (state.chatMessages.length > 80) state.chatMessages.shift();
      renderChat();
      return;
    }

    if (msg.type === 'error') {
      showToast(msg.message || 'Có lỗi xảy ra.', true);
    }
  };

  ws.onclose = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    updateWsStatusBadge(false);
    state.ws = null;
    setTimeout(() => {
      connectWebSocket();
    }, 2500);
  };
}

function handleIncomingRoomState(room, lastMove) {
  const prevRoom = state.onlineRoom;
  const isNewRoomOrReset =
    !prevRoom || prevRoom.code !== room.code || room.moves.length < prevRoom.moves.length;

  state.onlineRoom = room;
  state.selectedSquare = null;
  state.legalTargets = [];

  if (isNewRoomOrReset) {
    if (!prevRoom || prevRoom.code !== room.code) {
      state.chatMessages = [];
    }
    state.orientation = room.yourRole === 'b' ? 'b' : 'w';
    resetAnalysisForNewGame();
  }

  if (lastMove) {
    if (room.status === 'finished') playChessSound('end');
    else if (lastMove.inCheck) playChessSound('check');
    else if (lastMove.flags?.includes('k') || lastMove.flags?.includes('q')) playChessSound('castle');
    else if (lastMove.captured) playChessSound('capture');
    else playChessSound('move');
  } else if (prevRoom && prevRoom.status === 'playing' && room.status === 'finished') {
    playChessSound('end');
  }

  if (state.mode === 'online') {
    queueMissingMoveAnalyses();
    renderAll();
  }
}

// ---------------- Player Move Submission ----------------

function submitMove(from, to, promotion = undefined) {
  const { fen } = getViewedFenAndPly();
  const c = new Chess(fen);
  const piece = c.get(from);
  if (!piece) return;

  // Check if promotion modal is needed
  const targetRank = to[1];
  const isPromo =
    piece.type === 'p' &&
    ((piece.color === 'w' && targetRank === '8') || (piece.color === 'b' && targetRank === '1'));

  if (isPromo && !promotion) {
    const legal = c.moves({ square: from, verbose: true }).some((m) => m.to === to && m.promotion);
    if (legal) {
      openPromotionModal(from, to, piece.color);
      return;
    }
  }

  state.selectedSquare = null;
  state.legalTargets = [];

  if (state.mode === 'ai') {
    const played = applyLocalAiMove({ from, to, promotion: promotion || 'q' });
    if (!played) return;
    state.viewPly = null;
    renderAll();
    if (!state.aiResult && !state.aiGame.isGameOver()) {
      triggerAiMove();
    }
  } else {
    // Validate locally first for crisp feedback before sending over WS
    try {
      const testMove = c.move({ from, to, promotion: promotion || 'q' });
      if (!testMove) return;
    } catch {
      return;
    }
    wsSend({ type: 'make_move', from, to, promotion: promotion || 'q' });
    state.viewPly = null;
    renderAll();
  }
}

function openPromotionModal(from, to, color) {
  state.pendingPromotion = { from, to };
  el.promotionChoices.innerHTML = '';
  for (const type of ['q', 'r', 'b', 'n']) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'promo-btn';
    btn.innerHTML = getPieceSvg(color, type);
    btn.addEventListener('click', () => {
      const pending = state.pendingPromotion;
      state.pendingPromotion = null;
      el.promotionModal.classList.add('hidden');
      if (pending) submitMove(pending.from, pending.to, type);
    });
    el.promotionChoices.appendChild(btn);
  }
  el.promotionModal.classList.remove('hidden');
}

// ---------------- Board Rendering & Pointer Drag/Click ----------------

let dragState = null;

function squareToIndices(sq) {
  const file = 'abcdefgh'.indexOf(sq[0]);
  const rank = Number(sq[1]) - 1;
  return { file, rank };
}

function squareCenterCoords(sq) {
  const { file, rank } = squareToIndices(sq);
  const col = state.orientation === 'w' ? file : 7 - file;
  const row = state.orientation === 'w' ? 7 - rank : rank;
  return {
    x: col * 100 + 50,
    y: row * 100 + 50
  };
}

function renderArrowOverlay() {
  el.arrowLayer.innerHTML = '';
  if (!state.showArrow) return;

  const { ply } = getViewedFenAndPly();
  if (ply <= 0) return;

  const cls = state.moveAnalyses.get(ply);
  if (!cls || !cls.bestUciBefore || cls.key === 'good') return;

  // Only highlight the stronger alternative for the already-played move when it wasn't 'good'
  const arrowUci = cls.bestUciBefore;
  const strokeColor = 'rgba(59, 130, 246, 0.82)';

  if (arrowUci.length < 4) return;
  const from = arrowUci.slice(0, 2);
  const to = arrowUci.slice(2, 4);
  const p1 = squareCenterCoords(from);
  const p2 = squareCenterCoords(to);

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const ux = dx / len;
  const uy = dy / len;
  const startX = p1.x + ux * 16;
  const startY = p1.y + uy * 16;
  const endX = p2.x - ux * 20;
  const endY = p2.y - uy * 20;

  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
  marker.setAttribute('id', 'sf-arrowhead');
  marker.setAttribute('markerWidth', '5');
  marker.setAttribute('markerHeight', '5');
  marker.setAttribute('refX', '2.5');
  marker.setAttribute('refY', '2.5');
  marker.setAttribute('orient', 'auto');
  const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  poly.setAttribute('points', '0 0, 5 2.5, 0 5');
  poly.setAttribute('fill', strokeColor);
  marker.appendChild(poly);
  defs.appendChild(marker);
  el.arrowLayer.appendChild(defs);

  const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  line.setAttribute('x1', String(startX));
  line.setAttribute('y1', String(startY));
  line.setAttribute('x2', String(endX));
  line.setAttribute('y2', String(endY));
  line.setAttribute('stroke', strokeColor);
  line.setAttribute('stroke-width', '14');
  line.setAttribute('stroke-linecap', 'round');
  line.setAttribute('marker-end', 'url(#sf-arrowhead)');
  el.arrowLayer.appendChild(line);
}

function renderBoard() {
  const { fen, ply, isLive } = getViewedFenAndPly();
  const chess = new Chess(fen);
  const board = chess.board();
  const moves = getActiveMoves();
  const lastMove = ply > 0 ? moves[ply - 1] : null;
  const inCheck = chess.inCheck();
  const turn = chess.turn();

  el.boardFrame.classList.toggle('theme-emerald', state.boardTheme === 'emerald');
  el.boardFrame.classList.toggle('theme-wood', state.boardTheme !== 'emerald');

  el.chessboard.innerHTML = '';

  const rows = state.orientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const cols = state.orientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];

  for (let rIdx = 0; rIdx < 8; rIdx += 1) {
    const r = rows[rIdx];
    for (let cIdx = 0; cIdx < 8; cIdx += 1) {
      const col = cols[cIdx];
      const fileChar = 'abcdefgh'[col];
      const rankNum = 8 - r;
      const sqName = `${fileChar}${rankNum}`;
      const isLight = (r + col) % 2 === 0;
      const piece = board[r][col];

      const sqEl = document.createElement('div');
      sqEl.className = `square ${isLight ? 'light' : 'dark'}`;
      sqEl.dataset.square = sqName;
      sqEl.setAttribute('role', 'gridcell');
      sqEl.setAttribute('aria-label', sqName);

      if (lastMove && (lastMove.from === sqName || lastMove.to === sqName)) {
        sqEl.classList.add('last-move');
      }
      if (state.selectedSquare === sqName) {
        sqEl.classList.add('selected');
      }
      if (inCheck && piece && piece.type === 'k' && piece.color === turn) {
        sqEl.classList.add('in-check');
      }

      const legalMove = state.legalTargets.find((m) => m.to === sqName);
      if (legalMove) {
        sqEl.classList.add(piece || legalMove.flags?.includes('e') ? 'legal-capture' : 'legal-dot');
      }

      if (cIdx === 0) {
        const rankLabel = document.createElement('span');
        rankLabel.className = 'coord-rank';
        rankLabel.textContent = String(rankNum);
        sqEl.appendChild(rankLabel);
      }
      if (rIdx === 7) {
        const fileLabel = document.createElement('span');
        fileLabel.className = 'coord-file';
        fileLabel.textContent = fileChar;
        sqEl.appendChild(fileLabel);
      }

      if (piece) {
        const pWrap = document.createElement('div');
        pWrap.className = 'piece-wrap';
        pWrap.innerHTML = getPieceSvg(piece.color, piece.type);
        sqEl.appendChild(pWrap);
      }

      sqEl.addEventListener('pointerdown', (e) => onSquarePointerDown(e, sqName, piece, chess, isLive));
      el.chessboard.appendChild(sqEl);
    }
  }

  renderArrowOverlay();
}

function selectSquare(sqName, chess) {
  const moves = chess.moves({ square: sqName, verbose: true });
  state.selectedSquare = sqName;
  state.legalTargets = moves;
  renderBoard();
}

function onSquarePointerDown(e, sqName, piece, chess, isLive) {
  if (e.button !== 0 && e.pointerType === 'mouse') return;

  // Allow clicking legal target when already selected
  if (state.selectedSquare && state.legalTargets.some((m) => m.to === sqName)) {
    submitMove(state.selectedSquare, sqName);
    return;
  }

  if (!isLive || !canPlayerMoveNow()) {
    state.selectedSquare = null;
    state.legalTargets = [];
    renderBoard();
    return;
  }

  const movableColor = state.mode === 'ai' ? state.aiPlayerColor : state.onlineRoom?.yourRole;
  if (!piece || piece.color !== movableColor || piece.color !== chess.turn()) {
    state.selectedSquare = null;
    state.legalTargets = [];
    renderBoard();
    return;
  }

  // Select square and start drag detection
  selectSquare(sqName, chess);

  const startX = e.clientX;
  const startY = e.clientY;
  let dragging = false;
  let ghost = null;

  const onMove = (ev) => {
    const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
    if (!dragging && dist > 6) {
      dragging = true;
      ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      ghost.innerHTML = getPieceSvg(piece.color, piece.type);
      document.body.appendChild(ghost);
    }
    if (ghost) {
      ghost.style.left = `${ev.clientX}px`;
      ghost.style.top = `${ev.clientY}px`;
    }
  };

  const cleanup = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', cleanup);
    if (ghost) ghost.remove();
    dragState = null;
  };

  const onUp = (ev) => {
    const wasDragging = dragging;
    cleanup();
    if (!wasDragging) return;

    const targetEl = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.square');
    const dropSq = targetEl?.dataset?.square;
    if (dropSq && dropSq !== sqName && state.legalTargets.some((m) => m.to === dropSq)) {
      submitMove(sqName, dropSq);
    }
  };

  dragState = { cleanup };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', cleanup);
}

// ---------------- Sidebar & HUD Rendering ----------------

function renderPlayerBars() {
  const { fen } = getViewedFenAndPly();
  const { capturedByWhite, capturedByBlack, wDiff, bDiff } = computeCapturedAndMaterial(fen);

  const topColor = state.orientation === 'w' ? 'b' : 'w';
  const bottomColor = state.orientation === 'w' ? 'w' : 'b';

  let wInfo = { name: 'Trắng', tag: '', clock: null };
  let bInfo = { name: 'Đen', tag: '', clock: null };
  let turn = 'w';
  let isPlaying = false;

  if (state.mode === 'ai') {
    const diffLabel = AI_DIFFICULTIES[state.aiDifficulty]?.label.split(' ')[0] || 'Máy';
    const playerInfo = { name: state.guestName || 'Bạn', tag: 'Khách', clock: null };
    const aiInfo = {
      name: state.aiThinking ? 'Stockfish (đang nghĩ...)' : 'Stockfish 19',
      tag: diffLabel,
      clock: null
    };
    wInfo = state.aiPlayerColor === 'w' ? aiInfo : playerInfo;
    bInfo = state.aiPlayerColor === 'b' ? aiInfo : playerInfo;
    turn = state.aiGame.turn();
    isPlaying = !state.aiResult && !state.aiGame.isGameOver();
  } else if (state.onlineRoom) {
    const r = state.onlineRoom;
    wInfo = {
      name: r.players.w ? r.players.w.name : 'Đang chờ...',
      tag: r.yourRole === 'w' ? 'Bạn · Trắng' : 'Trắng',
      clock: r.clocks?.w ?? null
    };
    bInfo = {
      name: r.players.b ? r.players.b.name : 'Đang chờ...',
      tag: r.yourRole === 'b' ? 'Bạn · Đen' : 'Đen',
      clock: r.clocks?.b ?? null
    };
    turn = r.turn;
    isPlaying = r.status === 'playing';
  } else {
    wInfo = { name: state.guestName || 'Bạn', tag: 'Trắng', clock: null };
    bInfo = { name: 'Đối thủ Online', tag: 'Đen', clock: null };
  }

  const topData = topColor === 'w' ? wInfo : bInfo;
  const bottomData = bottomColor === 'w' ? wInfo : bInfo;

  el.topAvatar.className = `player-avatar ${topColor === 'w' ? 'white-avatar' : 'black-avatar'}`;
  el.topAvatar.textContent = topColor === 'w' ? '♔' : '♚';
  el.topName.textContent = topData.name;
  el.topTag.textContent = topData.tag;

  el.bottomAvatar.className = `player-avatar ${bottomColor === 'w' ? 'white-avatar' : 'black-avatar'}`;
  el.bottomAvatar.textContent = bottomColor === 'w' ? '♔' : '♚';
  el.bottomName.textContent = bottomData.name;
  el.bottomTag.textContent = bottomData.tag;

  const renderCaps = (targetEl, pieces, diff) => {
    targetEl.innerHTML = pieces.join(' ');
    if (diff > 0) {
      const span = document.createElement('span');
      span.className = 'material-adv';
      span.textContent = `+${diff}`;
      targetEl.appendChild(span);
    }
  };

  renderCaps(
    el.topCaptured,
    topColor === 'w' ? capturedByWhite : capturedByBlack,
    topColor === 'w' ? wDiff : bDiff
  );
  renderCaps(
    el.bottomCaptured,
    bottomColor === 'w' ? capturedByWhite : capturedByBlack,
    bottomColor === 'w' ? wDiff : bDiff
  );

  el.topTurnIndicator.classList.toggle('hidden', !(isPlaying && turn === topColor));
  el.bottomTurnIndicator.classList.toggle('hidden', !(isPlaying && turn === bottomColor));

  const renderClockEl = (clockEl, ms, active) => {
    if (ms === null || ms === undefined) {
      clockEl.classList.add('hidden');
      return;
    }
    clockEl.classList.remove('hidden');
    clockEl.textContent = formatClock(ms);
    clockEl.classList.toggle('clock-active', active);
    clockEl.classList.toggle('clock-low', ms < 20000);
  };

  renderClockEl(el.topClock, topData.clock, isPlaying && turn === topColor);
  renderClockEl(el.bottomClock, bottomData.clock, isPlaying && turn === bottomColor);
}

function renderMoveList() {
  const moves = getActiveMoves();
  const { ply } = getViewedFenAndPly();
  el.moveCountLabel.textContent = `${moves.length} nước`;

  if (moves.length === 0) {
    el.moveList.innerHTML = '<div class="empty-moves">Chưa có nước đi nào.</div>';
  } else {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < moves.length; i += 2) {
      const row = document.createElement('div');
      row.className = 'move-row';

      const num = document.createElement('span');
      num.className = 'move-num';
      num.textContent = `${Math.floor(i / 2) + 1}.`;
      row.appendChild(num);

      for (const offset of [0, 1]) {
        const m = moves[i + offset];
        if (!m) {
          row.appendChild(document.createElement('span'));
          continue;
        }
        const cellPly = i + offset + 1;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `move-cell ${ply === cellPly ? 'active' : ''}`;

        const sanSpan = document.createElement('span');
        sanSpan.textContent = m.san;
        btn.appendChild(sanSpan);

        const cls = state.moveAnalyses.get(cellPly);
        if (cls) {
          const dot = document.createElement('span');
          dot.className = `cls-dot dot-${cls.key}`;
          dot.title = cls.label;
          btn.appendChild(dot);
        }

        btn.addEventListener('click', () => {
          state.viewPly = cellPly >= moves.length ? null : cellPly;
          state.selectedSquare = null;
          state.legalTargets = [];
          renderAll();
        });
        row.appendChild(btn);
      }

      frag.appendChild(row);
    }
    el.moveList.innerHTML = '';
    el.moveList.appendChild(frag);
    if (ply === moves.length) {
      el.moveList.scrollTop = el.moveList.scrollHeight;
    }
  }

  const isReviewing = state.viewPly !== null && state.viewPly < moves.length;
  el.reviewNotice.classList.toggle('hidden', !isReviewing);
  el.reviewPly.textContent = String(ply);
}

function renderAnalysisAndEval() {
  const moves = getActiveMoves();
  const { fen, ply } = getViewedFenAndPly();

  // Compute summary counts
  const counts = {
    w: { good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
    b: { good: 0, inaccuracy: 0, mistake: 0, blunder: 0 }
  };
  for (let i = 0; i < moves.length; i += 1) {
    const cls = state.moveAnalyses.get(i + 1);
    if (cls && counts[moves[i].color]?.[cls.key] !== undefined) {
      counts[moves[i].color][cls.key] += 1;
    }
  }

  el.sumWGood.textContent = String(counts.w.good);
  el.sumWInaccuracy.textContent = String(counts.w.inaccuracy);
  el.sumWMistake.textContent = String(counts.w.mistake);
  el.sumWBlunder.textContent = String(counts.w.blunder);
  el.sumBGood.textContent = String(counts.b.good);
  el.sumBInaccuracy.textContent = String(counts.b.inaccuracy);
  el.sumBMistake.textContent = String(counts.b.mistake);
  el.sumBBlunder.textContent = String(counts.b.blunder);

  // Eval bar score from White's POV
  let evalWhite = { type: 'cp', value: 0 };
  if (ply > 0 && state.moveAnalyses.has(ply)) {
    evalWhite = state.moveAnalyses.get(ply).evalAfterWhite;
  } else if (state.posEvalCache.has(fen)) {
    const cached = state.posEvalCache.get(fen);
    const turn = new Chess(fen).turn();
    evalWhite = turn === 'w' ? cached.score : negateScore(cached.score);
  }

  const whiteWinPct = scoreToWinPercent(evalWhite);
  const blackPct = Math.max(4, Math.min(96, 100 - whiteWinPct));
  const isMobileEval = window.matchMedia('(max-width: 680px)').matches;
  if (isMobileEval) {
    el.evalFillBlack.style.width = `${blackPct}%`;
    el.evalFillBlack.style.height = '100%';
  } else {
    el.evalFillBlack.style.height = `${blackPct}%`;
    el.evalFillBlack.style.width = '100%';
  }

  const evalText = formatEval(evalWhite);
  el.evalScoreLabel.textContent = evalText;
  el.analysisEvalText.textContent = evalText;

  // Move analysis card
  if (ply === 0) {
    el.analysisMoveSan.textContent = 'Thế cờ ban đầu';
    el.analysisBadge.textContent = 'Sẵn sàng';
    el.analysisBadge.className = 'move-badge badge-neutral';
    el.analysisExplanation.textContent =
      'Đi nước đầu tiên để Stockfish phân tích chất lượng từng nước đi và giải thích ngắn gọn.';
    el.analysisBestMove.textContent = '—';
    return;
  }

  const move = moves[ply - 1];
  const turnLabel = `${Math.floor((ply - 1) / 2) + 1}${move.color === 'w' ? '.' : '...'} ${move.san}`;
  el.analysisMoveSan.textContent = turnLabel;

  const cls = state.moveAnalyses.get(ply);
  if (!cls) {
    el.analysisBadge.textContent = 'Đang phân tích...';
    el.analysisBadge.className = 'move-badge badge-neutral';
    el.analysisExplanation.textContent = 'Stockfish đang tính toán đánh giá nước đi này...';
    el.analysisBestMove.textContent = '—';
    return;
  }

  el.analysisBadge.textContent = `${cls.symbol} ${cls.label}`;
  el.analysisBadge.className = `move-badge ${cls.badgeClass}`;
  el.analysisExplanation.textContent = cls.explanation;
  el.analysisBestMove.textContent = cls.bestSanBefore || '—';
}

function renderResultBanner() {
  let result = null;
  if (state.mode === 'ai' && state.aiResult) {
    result = state.aiResult;
  } else if (state.mode === 'online' && state.onlineRoom?.status === 'finished') {
    result = {
      score: state.onlineRoom.result || 'Kết thúc',
      reason: state.onlineRoom.resultReason || 'Ván đấu đã kết thúc.'
    };
  }

  if (!result || state.resultDismissed) {
    el.resultBanner.classList.add('hidden');
    return;
  }

  el.resultScore.textContent = result.score;
  el.resultText.textContent = result.reason;
  el.btnBannerNew.textContent = state.mode === 'ai' ? 'Ván mới' : 'Tái đấu';
  el.btnBannerNew.classList.toggle(
    'hidden',
    state.mode === 'online' && state.onlineRoom?.yourRole === 'spectator'
  );
  el.resultBanner.classList.remove('hidden');
}

function renderModePanels() {
  const isAi = state.mode === 'ai';
  el.btnModeAi.classList.toggle('active', isAi);
  el.btnModeOnline.classList.toggle('active', !isAi);
  el.aiPanel.classList.toggle('hidden', !isAi);
  el.onlinePanel.classList.toggle('hidden', isAi);

  if (isAi) {
    el.btnAiUndo.disabled = state.aiMoves.length === 0;
    el.btnAiResign.disabled = Boolean(state.aiResult) || state.aiGame.isGameOver();
    return;
  }

  const r = state.onlineRoom;
  el.onlineLobby.classList.toggle('hidden', Boolean(r));
  el.onlineRoom.classList.toggle('hidden', !r);

  if (r) {
    el.roomCodeDisplay.textContent = r.code;
    if (r.status === 'waiting') {
      el.roomStatusBanner.textContent = `Đang chờ đối thủ vào phòng (chia sẻ mã ${r.code})...`;
    } else if (r.status === 'playing') {
      const turnText = r.turn === 'w' ? 'Quân Trắng' : 'Quân Đen';
      const yourTurn = r.yourRole === r.turn ? ' — Đến lượt bạn!' : '';
      el.roomStatusBanner.textContent = `Đang thi đấu · Lượt ${turnText}${yourTurn}`;
    } else {
      el.roomStatusBanner.textContent = r.resultReason || 'Ván đấu đã kết thúc.';
    }

    const isPlayer = r.yourRole === 'w' || r.yourRole === 'b';
    const hasDrawOfferFromOpponent =
      isPlayer && r.status === 'playing' && r.drawOfferFrom && r.drawOfferFrom !== r.yourRole;
    el.drawOfferBox.classList.toggle('hidden', !hasDrawOfferFromOpponent);

    el.btnOnlineDraw.classList.toggle('hidden', !isPlayer || r.status !== 'playing');
    el.btnOnlineDraw.disabled = r.drawOfferFrom === r.yourRole;
    el.btnOnlineDraw.textContent =
      r.drawOfferFrom === r.yourRole ? 'Đã mời hòa' : 'Cầu hòa';

    el.btnOnlineResign.classList.toggle('hidden', !isPlayer || r.status !== 'playing');

    const canRematch = isPlayer && r.status === 'finished' && r.players.w && r.players.b;
    el.btnOnlineRematch.classList.toggle('hidden', !canRematch);
    el.btnOnlineRematch.disabled = r.rematchFrom === r.yourRole;
    el.btnOnlineRematch.textContent =
      r.rematchFrom === r.yourRole
        ? 'Đang chờ đối thủ...'
        : r.rematchFrom
        ? 'Chấp nhận tái đấu'
        : 'Tái đấu';
  }
}

function renderLobbyRooms() {
  if (state.lobbyRooms.length === 0) {
    el.publicRoomsList.innerHTML = '<div class="muted-text">Chưa có phòng công khai nào đang chờ.</div>';
    return;
  }

  el.publicRoomsList.innerHTML = '';
  for (const room of state.lobbyRooms) {
    const item = document.createElement('div');
    item.className = 'room-item';

    const info = document.createElement('div');
    const timeText =
      room.timeMinutes > 0
        ? `${room.timeMinutes}p${room.incrementSeconds ? `+${room.incrementSeconds}s` : ''}`
        : 'Không giới hạn';
    info.innerHTML = `<strong>${room.code}</strong> · ${escapeHtml(room.hostName)} <div class="muted-text">${timeText}</div>`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = 'Tham gia';
    btn.addEventListener('click', () => {
      wsSend({ type: 'join_room', code: room.code, guestName: state.guestName });
    });

    item.appendChild(info);
    item.appendChild(btn);
    el.publicRoomsList.appendChild(item);
  }
}

function renderChat() {
  el.chatMessages.innerHTML = '';
  for (const msg of state.chatMessages) {
    const line = document.createElement('div');
    line.className = `chat-line ${msg.isSystem ? 'system' : ''}`;
    if (msg.isSystem) {
      line.textContent = msg.text;
    } else {
      const sender = document.createElement('strong');
      sender.textContent = `${msg.senderName}: `;
      line.appendChild(sender);
      line.appendChild(document.createTextNode(msg.text));
    }
    el.chatMessages.appendChild(line);
  }
  el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderAll() {
  renderPlayerBars();
  renderBoard();
  renderMoveList();
  renderAnalysisAndEval();
  renderResultBanner();
  renderModePanels();
}

// ---------------- Event Listeners ----------------

function bindEvents() {
  // Mode Switching
  el.btnModeAi.addEventListener('click', () => {
    if (state.mode === 'ai') return;
    state.mode = 'ai';
    state.viewPly = null;
    state.selectedSquare = null;
    state.legalTargets = [];
    state.resultDismissed = false;
    state.orientation = state.aiPlayerColor;
    resetAnalysisForNewGame();
    queueMissingMoveAnalyses();
    renderAll();
  });

  el.btnModeOnline.addEventListener('click', () => {
    if (state.mode === 'online') return;
    state.mode = 'online';
    state.viewPly = null;
    state.selectedSquare = null;
    state.legalTargets = [];
    state.resultDismissed = false;
    connectWebSocket();
    if (state.onlineRoom) {
      state.orientation = state.onlineRoom.yourRole === 'b' ? 'b' : 'w';
    } else {
      state.orientation = 'w';
    }
    resetAnalysisForNewGame();
    queueMissingMoveAnalyses();
    renderAll();
  });

  // Guest Name Modal
  el.btnEditGuest.addEventListener('click', () => {
    el.guestNameInput.value = state.guestName;
    el.guestModal.classList.remove('hidden');
    el.guestNameInput.focus();
  });

  el.btnRandomGuest.addEventListener('click', () => {
    el.guestNameInput.value = generateRandomGuestName();
  });

  el.guestForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const cleaned = el.guestNameInput.value.trim().slice(0, 24) || generateRandomGuestName();
    state.guestName = cleaned;
    el.headerGuestName.textContent = cleaned;
    localStorage.setItem('covua_guest_name', cleaned);
    el.guestModal.classList.add('hidden');
    if (state.wsConnected) {
      wsSend({ type: 'set_guest', name: cleaned });
    }
    renderPlayerBars();
  });

  // Theme & Sound
  el.btnThemeToggle.addEventListener('click', () => {
    state.boardTheme = state.boardTheme === 'wood' ? 'emerald' : 'wood';
    renderBoard();
  });

  el.btnSoundToggle.addEventListener('click', () => {
    setMuted(!isMuted());
    el.btnSoundToggle.textContent = isMuted() ? '🔇' : '🔊';
  });

  // Board Nav & Tools
  el.btnFlipBoard.addEventListener('click', () => {
    state.orientation = state.orientation === 'w' ? 'b' : 'w';
    renderAll();
  });

  el.btnToggleArrow.addEventListener('click', () => {
    state.showArrow = !state.showArrow;
    el.btnToggleArrow.classList.toggle('active', state.showArrow);
    renderArrowOverlay();
  });

  el.btnNavStart.addEventListener('click', () => {
    state.viewPly = 0;
    state.selectedSquare = null;
    state.legalTargets = [];
    renderAll();
  });

  el.btnNavPrev.addEventListener('click', () => {
    const moves = getActiveMoves();
    const cur = state.viewPly === null ? moves.length : state.viewPly;
    state.viewPly = Math.max(0, cur - 1);
    state.selectedSquare = null;
    state.legalTargets = [];
    renderAll();
  });

  el.btnNavNext.addEventListener('click', () => {
    const moves = getActiveMoves();
    const cur = state.viewPly === null ? moves.length : state.viewPly;
    const next = cur + 1;
    state.viewPly = next >= moves.length ? null : next;
    state.selectedSquare = null;
    state.legalTargets = [];
    renderAll();
  });

  el.btnNavEnd.addEventListener('click', () => {
    state.viewPly = null;
    state.selectedSquare = null;
    state.legalTargets = [];
    renderAll();
  });

  el.btnBackLive.addEventListener('click', () => {
    state.viewPly = null;
    renderAll();
  });

  // Result Banner
  el.btnBannerClose.addEventListener('click', () => {
    state.resultDismissed = true;
    renderResultBanner();
  });

  el.btnBannerNew.addEventListener('click', () => {
    if (state.mode === 'ai') {
      startNewAiGame();
    } else if (state.onlineRoom) {
      wsSend({ type: 'request_rematch' });
      state.resultDismissed = true;
      renderResultBanner();
    }
  });

  // AI Controls
  el.btnAiNew.addEventListener('click', startNewAiGame);
  el.btnAiUndo.addEventListener('click', undoAiMove);
  el.btnAiResign.addEventListener('click', () => {
    if (state.aiResult || state.aiGame.isGameOver()) return;
    aiEngine.cancelPending();
    state.aiThinking = false;
    const winner = state.aiPlayerColor === 'w' ? '0 - 1' : '1 - 0';
    state.aiResult = { score: winner, reason: 'Bạn đã đầu hàng.' };
    playChessSound('end');
    renderAll();
  });

  // Online Controls
  el.btnCreateRoom.addEventListener('click', () => {
    const [timeMinutes, incrementSeconds] = el.onlineTime.value.split('-').map(Number);
    wsSend({
      type: 'create_room',
      guestName: state.guestName,
      options: {
        colorPref: el.onlineColor.value,
        timeMinutes,
        incrementSeconds,
        isPublic: el.onlinePublic.checked
      }
    });
  });

  el.btnJoinCode.addEventListener('click', () => {
    const code = el.inputRoomCode.value.trim().toUpperCase();
    if (!code) {
      showToast('Vui lòng nhập mã phòng.', true);
      return;
    }
    wsSend({ type: 'join_room', code, guestName: state.guestName });
  });

  el.btnRefreshRooms.addEventListener('click', () => {
    wsSend({ type: 'list_rooms' });
  });

  el.btnCopyCode.addEventListener('click', async () => {
    if (!state.onlineRoom) return;
    try {
      await navigator.clipboard.writeText(state.onlineRoom.code);
      showToast(`Đã sao chép mã phòng ${state.onlineRoom.code}`);
    } catch {
      showToast(`Mã phòng: ${state.onlineRoom.code}`);
    }
  });

  el.btnOnlineDraw.addEventListener('click', () => wsSend({ type: 'offer_draw' }));
  el.btnAcceptDraw.addEventListener('click', () => wsSend({ type: 'respond_draw', accept: true }));
  el.btnDeclineDraw.addEventListener('click', () => wsSend({ type: 'respond_draw', accept: false }));
  el.btnOnlineResign.addEventListener('click', () => wsSend({ type: 'resign' }));
  el.btnOnlineRematch.addEventListener('click', () => wsSend({ type: 'request_rematch' }));
  el.btnLeaveRoom.addEventListener('click', () => wsSend({ type: 'leave_room' }));

  el.chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = el.chatInput.value.trim();
    if (!text) return;
    if (wsSend({ type: 'chat_message', text })) {
      el.chatInput.value = '';
    }
  });

  // Mobile Tabs
  for (const tabBtn of document.querySelectorAll('.mobile-tab')) {
    tabBtn.addEventListener('click', () => {
      document.querySelectorAll('.mobile-tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.side-group').forEach((g) => g.classList.remove('active'));
      tabBtn.classList.add('active');
      document.getElementById(tabBtn.dataset.tab)?.classList.add('active');
    });
  }

  // Responsive eval bar re-render on resize
  window.addEventListener('resize', () => {
    renderAnalysisAndEval();
  });

  // Live online clock display ticker
  setInterval(() => {
    if (
      state.mode === 'online' &&
      state.onlineRoom &&
      state.onlineRoom.status === 'playing' &&
      state.onlineRoom.timeMinutes > 0
    ) {
      const turn = state.onlineRoom.turn;
      if (typeof state.onlineRoom.clocks[turn] === 'number') {
        state.onlineRoom.clocks[turn] = Math.max(0, state.onlineRoom.clocks[turn] - 1000);
        renderPlayerBars();
      }
    }
  }, 1000);
}

// ---------------- Initialization ----------------

function init() {
  const savedGuest = localStorage.getItem('covua_guest_name');
  if (savedGuest) {
    state.guestName = savedGuest;
  } else {
    state.guestName = generateRandomGuestName();
    el.guestNameInput.value = state.guestName;
    el.guestModal.classList.remove('hidden');
  }
  el.headerGuestName.textContent = state.guestName;

  analysisEngine.onStatus((st) => {
    if (st.error) {
      el.engineStatus.textContent = 'Lỗi Stockfish';
      el.engineStatus.className = 'status-pill status-error';
    } else if (!st.ready) {
      el.engineStatus.textContent = 'Đang tải Stockfish...';
      el.engineStatus.className = 'status-pill status-loading';
    } else if (st.busy) {
      el.engineStatus.textContent = 'Đang phân tích...';
      el.engineStatus.className = 'status-pill status-loading';
    } else {
      el.engineStatus.textContent = 'Stockfish 19 sẵn sàng';
      el.engineStatus.className = 'status-pill status-ready';
    }
  });

  bindEvents();
  startNewAiGame();

  // Warm up Stockfish engines
  analysisEngine.init().catch((err) => showToast(err.message, true));
  aiEngine.init().catch(() => {});
  connectWebSocket();
}

init();
