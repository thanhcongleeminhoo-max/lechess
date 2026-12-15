const ENGINE_URL = '/vendor/stockfish/stockfish-19-lite-single.js';

export const AI_DIFFICULTIES = {
  beginner: { label: 'Mới chơi (~800)', skillLevel: 2, depth: 5, movetime: 250 },
  easy: { label: 'Dễ (~1200)', skillLevel: 6, depth: 8, movetime: 350 },
  medium: { label: 'Trung bình (~1600)', skillLevel: 11, depth: 10, movetime: 500 },
  hard: { label: 'Khá mạnh (~2000)', skillLevel: 16, depth: 13, movetime: 750 },
  master: { label: 'Tối đa (Stockfish)', skillLevel: 20, depth: 15, movetime: 1100 }
};

export function parseInfoLine(line) {
  if (typeof line !== 'string' || !line.startsWith('info ')) return null;
  const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
  if (!scoreMatch) return null;

  const depthMatch = line.match(/\bdepth\s+(\d+)/);
  const pvMatch = line.match(/\bpv\s+(.+)$/);
  const isBound = /\b(upperbound|lowerbound)\b/.test(line);

  return {
    depth: depthMatch ? Number(depthMatch[1]) : 0,
    score: {
      type: scoreMatch[1],
      value: Number(scoreMatch[2])
    },
    pv: pvMatch ? pvMatch[1].trim().split(/\s+/) : [],
    isBound
  };
}

export class StockfishWorkerClient {
  constructor() {
    this.worker = null;
    this.readyPromise = null;
    this.queue = [];
    this.activeJob = null;
    this.listeners = new Set();
    this.currentSkill = 20;
    this.isReady = false;
  }

  onStatus(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  #emitStatus(status) {
    for (const fn of this.listeners) {
      try {
        fn(status);
      } catch {
        // Ignore listener errors
      }
    }
  }

  async init() {
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise((resolve, reject) => {
      try {
        const worker = new Worker(ENGINE_URL);
        this.worker = worker;

        let gotUciOk = false;
        const timeout = setTimeout(() => {
          if (!this.isReady) {
            reject(new Error('Stockfish khởi tạo quá thời gian.'));
          }
        }, 15000);

        worker.onmessage = (ev) => {
          const line = String(ev.data || '').trim();
          if (!line) return;

          if (line === 'uciok') {
            gotUciOk = true;
            worker.postMessage('isready');
            return;
          }

          if (line === 'readyok') {
            if (!this.isReady) {
              this.isReady = true;
              clearTimeout(timeout);
              this.#emitStatus({ ready: true, busy: false });
              resolve();
            } else if (this.activeJob?.waitingReady) {
              this.activeJob.onReady();
            }
            return;
          }

          if (this.activeJob) {
            this.activeJob.onLine(line);
          }
        };

        worker.onerror = (err) => {
          clearTimeout(timeout);
          this.#emitStatus({ ready: false, error: err?.message || 'Lỗi Web Worker Stockfish' });
          if (!gotUciOk) {
            reject(new Error('Không thể khởi chạy Stockfish Web Worker.'));
          }
        };

        this.#emitStatus({ ready: false, busy: true });
        worker.postMessage('uci');
      } catch (err) {
        reject(err);
      }
    });

    return this.readyPromise;
  }

  cancelPending() {
    while (this.queue.length > 0) {
      const job = this.queue.shift();
      job.resolve({ cancelled: true });
    }
    if (this.activeJob && !this.activeJob.aborted) {
      this.activeJob.aborted = true;
      try {
        this.worker?.postMessage('stop');
      } catch {
        // Ignore
      }
    }
  }

  async evaluate(fen, options = {}) {
    await this.init();
    const { depth = 12, movetime = 450, skillLevel = 20 } = options;

    return new Promise((resolve, reject) => {
      this.queue.push({
        fen,
        depth,
        movetime,
        skillLevel,
        resolve,
        reject
      });
      this.#pump();
    });
  }

  #pump() {
    if (this.activeJob || this.queue.length === 0 || !this.worker) return;

    const jobSpec = this.queue.shift();
    let bestScore = { type: 'cp', value: 0 };
    let bestPv = [];
    let bestDepth = 0;

    const finish = (result) => {
      this.activeJob = null;
      this.#emitStatus({ ready: true, busy: this.queue.length > 0 });
      jobSpec.resolve(result);
      this.#pump();
    };

    const job = {
      aborted: false,
      waitingReady: true,
      onReady: () => {
        job.waitingReady = false;
        if (job.aborted) {
          finish({ cancelled: true });
          return;
        }
        if (jobSpec.skillLevel !== this.currentSkill) {
          this.currentSkill = jobSpec.skillLevel;
          this.worker.postMessage(`setoption name Skill Level value ${jobSpec.skillLevel}`);
        }
        this.worker.postMessage(`position fen ${jobSpec.fen}`);
        const goCmd = jobSpec.movetime
          ? `go depth ${jobSpec.depth} movetime ${jobSpec.movetime}`
          : `go depth ${jobSpec.depth}`;
        this.worker.postMessage(goCmd);
      },
      onLine: (line) => {
        if (line.startsWith('info ')) {
          const parsed = parseInfoLine(line);
          if (parsed && (!parsed.isBound || parsed.depth > bestDepth)) {
            if (parsed.depth >= bestDepth || !parsed.isBound) {
              bestDepth = parsed.depth;
              bestScore = parsed.score;
              if (parsed.pv.length > 0) bestPv = parsed.pv;
            }
          }
          return;
        }

        if (line.startsWith('bestmove ')) {
          const match = line.match(/^bestmove\s+(\S+)/);
          const rawBest = match ? match[1] : null;
          const bestMove = rawBest && rawBest !== '(none)' ? rawBest : null;
          finish({
            cancelled: job.aborted,
            fen: jobSpec.fen,
            bestMove,
            score: bestScore,
            pv: bestPv,
            depth: bestDepth
          });
        }
      }
    };

    this.activeJob = job;
    this.#emitStatus({ ready: true, busy: true });
    this.worker.postMessage('isready');
  }

  terminate() {
    this.cancelPending();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.readyPromise = null;
    this.isReady = false;
  }
}
