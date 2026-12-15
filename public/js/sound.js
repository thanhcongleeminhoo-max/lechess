let audioCtx = null;
let muted = false;

export function setMuted(value) {
  muted = Boolean(value);
}

export function isMuted() {
  return muted;
}

function getCtx() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function tone(freq, duration, type = 'triangle', gainPeak = 0.12, delay = 0) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.01);
}

export function playChessSound(kind) {
  if (muted) return;
  try {
    if (kind === 'move') {
      tone(210, 0.07, 'triangle', 0.12);
    } else if (kind === 'capture') {
      tone(160, 0.09, 'sawtooth', 0.11);
      tone(280, 0.06, 'triangle', 0.08, 0.015);
    } else if (kind === 'castle') {
      tone(210, 0.06, 'triangle', 0.11);
      tone(260, 0.07, 'triangle', 0.11, 0.07);
    } else if (kind === 'check') {
      tone(440, 0.11, 'sine', 0.12);
      tone(587, 0.12, 'sine', 0.1, 0.05);
    } else if (kind === 'end') {
      tone(330, 0.12, 'sine', 0.12);
      tone(440, 0.18, 'sine', 0.12, 0.1);
    }
  } catch {
    // Ignore audio errors when browser autoplay policy blocks sound
  }
}
