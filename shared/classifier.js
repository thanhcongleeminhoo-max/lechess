const PIECE_NAMES_VI = {
  p: 'Tốt',
  n: 'Mã',
  b: 'Tượng',
  r: 'Xe',
  q: 'Hậu',
  k: 'Vua'
};

export const CLASSIFICATION_META = {
  good: {
    key: 'good',
    label: 'Tốt',
    shortLabel: 'Tốt',
    badgeClass: 'badge-good',
    symbol: '✓'
  },
  inaccuracy: {
    key: 'inaccuracy',
    label: 'Chưa chính xác',
    shortLabel: 'Chưa chính xác',
    badgeClass: 'badge-inaccuracy',
    symbol: '?!'
  },
  mistake: {
    key: 'mistake',
    label: 'Sai lầm',
    shortLabel: 'Sai lầm',
    badgeClass: 'badge-mistake',
    symbol: '?'
  },
  blunder: {
    key: 'blunder',
    label: 'Blunder',
    shortLabel: 'Blunder',
    badgeClass: 'badge-blunder',
    symbol: '??'
  }
};

/**
 * Convert a Stockfish UCI score (from a single perspective) into expected win percentage (0..100).
 * Uses Lichess-style logistic curve over centipawns.
 */
export function scoreToWinPercent(score) {
  if (!score) return 50;
  if (score.type === 'mate') {
    if (score.value > 0) return 100;
    if (score.value < 0) return 0;
    return 50;
  }
  const cp = Math.max(-2000, Math.min(2000, score.value));
  const win = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
  return Math.max(0, Math.min(100, win));
}

/**
 * Convert score into a comparable numeric centipawn-like value.
 */
export function scoreToCp(score) {
  if (!score) return 0;
  if (score.type === 'mate') {
    if (score.value > 0) return 10000 - Math.min(score.value, 50) * 10;
    if (score.value < 0) return -10000 + Math.min(Math.abs(score.value), 50) * 10;
    return 0;
  }
  return score.value;
}

/**
 * Flip score perspective (White <-> Black).
 */
export function negateScore(score) {
  if (!score) return { type: 'cp', value: 0 };
  return {
    type: score.type,
    value: score.value === 0 ? 0 : -score.value
  };
}

/**
 * Format score from White's perspective for display (e.g. "+0.45", "-1.30", "#3", "-#2").
 */
export function formatEval(scoreFromWhite) {
  if (!scoreFromWhite) return '0.00';
  if (scoreFromWhite.type === 'mate') {
    const v = scoreFromWhite.value;
    return v > 0 ? `#${v}` : `-#${Math.abs(v)}`;
  }
  const pawns = scoreFromWhite.value / 100;
  if (Math.abs(pawns) < 0.05) return '0.00';
  const sign = pawns > 0 ? '+' : '';
  return `${sign}${pawns.toFixed(2)}`;
}

function describeMoveAction(moveInfo, inCheck) {
  if (!moveInfo) return 'Nước đi';
  const flags = moveInfo.flags || '';
  if (flags.includes('k')) return 'Nhập thành cánh vua';
  if (flags.includes('q')) return 'Nhập thành cánh hậu';

  const pieceName = PIECE_NAMES_VI[moveInfo.piece] || 'Quân';
  const parts = [];
  if (moveInfo.captured) {
    const capName = PIECE_NAMES_VI[moveInfo.captured] || 'quân';
    parts.push(`${pieceName} ăn ${capName}`);
  } else {
    parts.push(`Di chuyển ${pieceName}`);
  }
  if (moveInfo.promotion) {
    parts.push(`phong cấp ${PIECE_NAMES_VI[moveInfo.promotion] || 'Hậu'}`);
  }
  if (inCheck) {
    parts.push('chiếu tướng');
  }
  return parts.join(', ');
}

function formatPawnDelta(cpLoss) {
  const pawns = (cpLoss / 100).toFixed(1);
  return pawns === '0.0' ? '0.1' : pawns;
}

/**
 * Classify a played move using Stockfish evaluations before and after the move
 * (both provided from the MOVER's perspective).
 */
export function classifyMove({
  evalBefore,
  evalAfter,
  playedUci,
  bestUci,
  bestSan,
  moveInfo,
  isCheckmate = false,
  isDraw = false,
  inCheck = false
}) {
  if (isCheckmate) {
    return {
      ...CLASSIFICATION_META.good,
      isBestMove: true,
      cpLoss: 0,
      winLoss: 0,
      explanation: 'Chiếu hết! Nước đi dứt điểm mang lại chiến thắng.'
    };
  }

  const safeBefore = evalBefore || { type: 'cp', value: 0 };
  const safeAfter = evalAfter || { type: 'cp', value: 0 };

  const winBefore = scoreToWinPercent(safeBefore);
  const winAfter = scoreToWinPercent(safeAfter);
  const winLoss = Math.max(0, winBefore - winAfter);

  const cpBefore = scoreToCp(safeBefore);
  const cpAfter = scoreToCp(safeAfter);
  const cpLoss = Math.max(0, cpBefore - cpAfter);

  const isExactBest = Boolean(playedUci && bestUci && playedUci === bestUci);
  const recText = bestSan && bestSan !== moveInfo?.san ? ` Phương án mạnh hơn là ${bestSan}.` : '';
  const actionDesc = describeMoveAction(moveInfo, inCheck);

  if (isDraw) {
    if (cpBefore >= 200) {
      return {
        ...CLASSIFICATION_META.blunder,
        isBestMove: false,
        cpLoss,
        winLoss,
        explanation: `Nước đi dẫn đến hòa cờ khi bạn đang nắm ưu thế lớn.${recText}`
      };
    }
    return {
      ...CLASSIFICATION_META.good,
      isBestMove: isExactBest,
      cpLoss: 0,
      winLoss: 0,
      explanation: 'Ván đấu kết thúc với kết quả hòa.'
    };
  }

  if (isExactBest) {
    let reason = `${actionDesc} — đây là nước đi tối ưu nhất theo Stockfish.`;
    if (safeAfter.type === 'mate' && safeAfter.value > 0) {
      reason = `${actionDesc} — mở ra đòn chiếu hết trong ${safeAfter.value} nước.`;
    } else if (moveInfo?.captured && cpAfter > 120) {
      reason = `${actionDesc}, giúp gia tăng hoặc củng cố ưu thế rõ rệt.`;
    }
    return {
      ...CLASSIFICATION_META.good,
      isBestMove: true,
      cpLoss: 0,
      winLoss: 0,
      explanation: reason
    };
  }

  // Walked into forced mate
  if (safeAfter.type === 'mate' && safeAfter.value < 0 && !(safeBefore.type === 'mate' && safeBefore.value < 0)) {
    const mateIn = Math.abs(safeAfter.value);
    return {
      ...CLASSIFICATION_META.blunder,
      isBestMove: false,
      cpLoss,
      winLoss,
      explanation: `${actionDesc} nhưng để lộ sơ hở khiến đối phương có thể chiếu hết trong ${mateIn} nước.${recText}`
    };
  }

  // Missed forced mate
  if (safeBefore.type === 'mate' && safeBefore.value > 0 && safeAfter.type !== 'mate') {
    if (safeAfter.value < 300 || winLoss >= 18) {
      return {
        ...CLASSIFICATION_META.blunder,
        isBestMove: false,
        cpLoss,
        winLoss,
        explanation: `Bỏ lỡ đòn chiếu hết trong ${safeBefore.value} nước và làm mất ưu thế thắng.${recText}`
      };
    }
    return {
      ...CLASSIFICATION_META.mistake,
      isBestMove: false,
      cpLoss,
      winLoss,
      explanation: `Bỏ lỡ cơ hội chiếu hết trong ${safeBefore.value} nước dù vẫn còn lợi thế.${recText}`
    };
  }

  // Standard win-probability + centipawn classification
  if (winLoss < 3.5 || cpLoss <= 40) {
    return {
      ...CLASSIFICATION_META.good,
      isBestMove: false,
      cpLoss,
      winLoss,
      explanation: `${actionDesc} hợp lý, giữ vững thế trận cân bằng và an toàn.`
    };
  }

  if (winLoss < 9) {
    return {
      ...CLASSIFICATION_META.inaccuracy,
      isBestMove: false,
      cpLoss,
      winLoss,
      explanation: `${actionDesc} hơi thiếu chính xác, giảm nhẹ khoảng ${formatPawnDelta(cpLoss)} tốt lợi thế.${recText}`
    };
  }

  if (winLoss < 18) {
    const extra = moveInfo?.captured ? ' (có thể là đổi quân bất lợi)' : ' làm suy yếu cấu trúc hoặc vị trí quân';
    return {
      ...CLASSIFICATION_META.mistake,
      isBestMove: false,
      cpLoss,
      winLoss,
      explanation: `${actionDesc}${extra}, mất khoảng ${formatPawnDelta(cpLoss)} tốt lợi thế.${recText}`
    };
  }

  return {
    ...CLASSIFICATION_META.blunder,
    isBestMove: false,
    cpLoss,
    winLoss,
    explanation: `Sai lầm nghiêm trọng (${actionDesc.toLowerCase()}), làm mất khoảng ${formatPawnDelta(cpLoss)} tốt và đảo ngược cục diện.${recText}`
  };
}
