// Stockfish Web Worker wrapper: queue, timeouts, cancel, restart.
// Extracted from app.js so worker failure modes are unit-testable with a fake worker.
export class Engine {
  [key: string]: any;
  constructor({ createWorker, onStatus }: any = {}) {
    this.createWorker = createWorker || ((file) => new Worker(file));
    this.onStatus = onStatus || (() => {});
    this.queue = Promise.resolve();
    this.pending = null;
    this.restartCount = 0;
    this.ready = this.init();
    this.ready.catch(() => {}); // surfaced per-search instead
  }
  init() {
    return new Promise((resolve, reject) => {
      const multi = typeof self !== 'undefined' && self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
      const file = multi ? '/engine/stockfish-19-lite.js' : '/engine/stockfish-19-lite-single.js';
      this.mode = multi ? 'multi-thread' : 'single-thread';
      this.worker = this.createWorker(file);
      this.worker.onmessage = (e) => this.onLine(String(e.data));
      this.worker.onerror = () => this.fail(new Error('engine worker failed to load'));
      this._uciResolve = resolve;
      this._uciReject = reject;
      this._initTimer = setTimeout(
        () => this.fail(new Error('engine worker did not initialize within 15s')), 15000);
      this._initTimer.unref?.();
      this.send('uci');
    }).then(async () => {
      // Configure, then require readyok before the engine counts as usable
      // (and before the restart budget resets).
      const threads = this.mode === 'multi-thread'
        ? Math.max(1, Math.min(4, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1)) : 1;
      await new Promise((resolve, reject) => {
        this._readyResolve = resolve;
        this._readyReject = reject;
        this.send(`setoption name Threads value ${threads}`);
        this.send('setoption name Hash value 64');
        this.send('isready');
      });
      clearTimeout(this._initTimer);
      this.restartCount = 0;
      this.onStatus(`engine: Stockfish 19 lite · ${this.mode} · ${threads} thread${threads > 1 ? 's' : ''}`);
    });
  }
  // Terminate the worker, reject anything pending, and start a fresh worker
  // so the next search is usable even if the old one never replies.
  fail(err) {
    clearTimeout(this._initTimer);
    if (this._uciReject) { this._uciReject(err); this._uciResolve = null; this._uciReject = null; }
    if (this._readyReject) { this._readyReject(err); this._readyResolve = null; this._readyReject = null; }
    if (this.pending) {
      const p = this.pending; this.pending = null;
      clearTimeout(p.timer);
      p.reject(err);
    }
    try { this.worker.terminate(); } catch { /* already gone */ }
    this.restartCount++;
    if (this.restartCount > 5) {
      // Permanent startup failure: stop restarting, searches reject explicitly.
      this.onStatus('engine: failed to load');
      this.ready = Promise.reject(err);
      this.ready.catch(() => {});
      return;
    }
    const backoff = Math.min(30000, 500 * 2 ** (this.restartCount - 1));
    this.onStatus('engine: restarting…');
    this.ready = new Promise((r) => setTimeout(r, backoff)).then(() => this.init());
    this.ready.catch(() => { this.onStatus('engine: failed to load'); });
  }
  send(cmd) { this.worker.postMessage(cmd); }
  onLine(line) {
    if (line === 'uciok' && this._uciResolve) {
      this._uciResolve(); this._uciResolve = null; this._uciReject = null; return;
    }
    if (line === 'readyok' && this._readyResolve) {
      this._readyResolve(); this._readyResolve = null; this._readyReject = null; return;
    }
    const p = this.pending;
    if (!p) return;
    if (line.startsWith('info ') && line.includes(' pv ')) {
      const get = (k) => { const m = line.match(new RegExp(` ${k} (-?\\d+)`)); return m ? +m[1] : null; };
      const multipv = get('multipv') || 1;
      const mate = line.match(/ score mate (-?\d+)/);
      const cp = line.match(/ score cp (-?\d+)/);
      const pv = line.split(' pv ')[1].trim().split(/\s+/);
      p.lines[multipv - 1] = {
        depth: get('depth'), multipv, pv,
        score: mate ? { mate: +mate[1] } : { cp: cp ? +cp[1] : 0 },
      };
      if (p.onInfo) p.onInfo(p.lines.filter(Boolean));
    } else if (line.startsWith('bestmove')) {
      const best = line.split(/\s+/)[1];
      this.pending = null;
      clearTimeout(p.timer);
      p.resolve({ bestmove: best === '(none)' ? null : best, lines: p.lines.filter(Boolean) });
    }
  }
  // A cancel token owns one search request (queued or active).
  createToken() { return { cancelled: false }; }
  // opts: {depth, movetime, multipv, skill, elo, onInfo, timeoutMs, token}
  search(fen: string, opts: any = {}) {
    const run = async () => {
      if (opts.token?.cancelled) throw new Error('cancelled');
      await this.ready;
      if (opts.token?.cancelled) throw new Error('cancelled');
      return new Promise((resolve, reject) => {
        const timeoutMs = opts.timeoutMs || Math.max(30000, (opts.movetime || 0) * 10);
        const timer = setTimeout(
          () => this.fail(new Error(`engine search timed out after ${Math.round(timeoutMs / 1000)}s`)),
          timeoutMs);
        this.pending = { lines: [], resolve, reject, onInfo: opts.onInfo, timer, token: opts.token || null };
        if (opts.skill !== undefined) {
          this.send('setoption name UCI_LimitStrength value false');
          this.send(`setoption name Skill Level value ${opts.skill}`);
        } else if (opts.elo) {
          this.send('setoption name Skill Level value 20');
          this.send('setoption name UCI_LimitStrength value true');
          this.send(`setoption name UCI_Elo value ${opts.elo}`);
        } else {
          this.send('setoption name UCI_LimitStrength value false');
          this.send('setoption name Skill Level value 20');
        }
        this.send(`setoption name MultiPV value ${opts.multipv || 1}`);
        this.send(`position fen ${fen}`);
        this.send(`go depth ${opts.depth || 14}` + (opts.movetime ? ` movetime ${opts.movetime}` : ''));
      });
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }
  // Ask the engine to stop; if it does not answer with bestmove promptly,
  // restart the worker and reject the pending search as cancelled.
  // stop(token): cancel only that request. A queued request is marked and
  // never starts; an active one gets UCI stop. Other owners are untouched.
  // stop() with no token stops the active search (legacy callers).
  stop(token) {
    if (token) token.cancelled = true;
    const p = this.pending;
    if (!p) return;
    if (token && p.token !== token) return;
    this.send('stop');
    setTimeout(() => {
      if (this.pending === p) this.fail(new Error('cancelled'));
    }, 1500);
  }
}
