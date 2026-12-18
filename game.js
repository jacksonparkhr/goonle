(() => {
  "use strict";

  const MOON = "goon"; // target word
  const MAX_HINTS = 3;
  const EPOCH = new Date(2026, 10, 30); // Nov 30 2026 = Daily #1 (local time)
  const STORE_KEY = "goonle-v1";

  // ---------- word data ----------
  const COMMON_SET = new Set(COMMON);
  const DICT4_SET = new Set(DICT4);
  const ALPHA = "abcdefghijklmnopqrstuvwxyz";

  // The one gate for every guess: DICT4 = common words + Feetle list + Poople list + modern words
  function isWord(w) {
    return DICT4_SET.has(w);
  }

  function neighbors(w, set) {
    const out = [];
    for (let i = 0; i < 4; i++) {
      for (const c of ALPHA) {
        if (c === w[i]) continue;
        const x = w.slice(0, i) + c + w.slice(i + 1);
        if (set.has(x)) out.push(x);
      }
    }
    return out;
  }

  // Words most players know (FAMILIAR in words.js) + the daily start words.
  // Hints and give-up paths prefer these, but par uses every accepted word (like Feetle).
  const FAMILIAR_SET = new Set([...FAMILIAR, ...DAILY]);

  // BFS over every accepted word from a target -> distance map
  const bfsCache = new Map();
  function distancesTo(target) {
    if (bfsCache.has(target)) return bfsCache.get(target);
    const dist = new Map([[target, 0]]);
    const q = [target];
    for (let h = 0; h < q.length; h++) {
      const w = q[h];
      for (const x of neighbors(w, DICT4_SET)) {
        if (!dist.has(x)) { dist.set(x, dist.get(w) + 1); q.push(x); }
      }
    }
    bfsCache.set(target, dist);
    return dist;
  }

  // Among all shortest paths to target, pick the one with the fewest unfamiliar words
  const scoreCache = new Map();
  function unfamiliarScore(w, target, dist) {
    const key = target + ":" + w;
    if (scoreCache.has(key)) return scoreCache.get(key);
    let best = 0, bestNext = null;
    if (w !== target) {
      best = Infinity;
      for (const x of neighbors(w, DICT4_SET)) {
        if (dist.get(x) !== dist.get(w) - 1) continue;
        const sc = unfamiliarScore(x, target, dist)[0] + (FAMILIAR_SET.has(x) || x === target ? 0 : 1);
        if (sc < best) { best = sc; bestNext = x; }
      }
    }
    const r = [best, bestNext];
    scoreCache.set(key, r);
    return r;
  }
  function shortestPath(from, target) {
    const dist = distancesTo(target);
    if (!dist.has(from)) return null;
    const path = [from];
    let cur = from;
    while (cur !== target) {
      cur = unfamiliarScore(cur, target, dist)[1];
      path.push(cur);
    }
    return path;
  }

  function parFrom(start, target) {
    const d = distancesTo(target).get(start);
    return d == null ? null : d;
  }

  // Path for hints / give-up: never steps back onto a word already on the ladder
  // (so a hint can't send you back to the start word). Falls back to any path if needed.
  function forwardPath(from, target, used) {
    const banned = new Set(used); banned.delete(from); banned.delete(target);
    const dist = new Map([[target, 0]]);
    const q = [target];
    for (let h = 0; h < q.length && !dist.has(from); h++) {
      for (const x of neighbors(q[h], DICT4_SET)) {
        if (!dist.has(x) && !banned.has(x)) { dist.set(x, dist.get(q[h]) + 1); q.push(x); }
      }
    }
    if (!dist.has(from)) return shortestPath(from, target);
    const path = [from];
    let cur = from;
    while (cur !== target) {
      const d = dist.get(cur);
      const next = neighbors(cur, DICT4_SET).filter(x => dist.get(x) === d - 1);
      // prefer a well-known word, ideally one that keeps the rest of the route well-known too
      next.sort((a, b) =>
        (FAMILIAR_SET.has(b) || b === target) - (FAMILIAR_SET.has(a) || a === target) ||
        unfamiliarScore(a, target, distancesTo(target))[0] - unfamiliarScore(b, target, distancesTo(target))[0]);
      cur = next[0];
      path.push(cur);
    }
    return path;
  }

  // ---------- puzzle selection ----------
  // DAILY (words.js) is one year of start words whose par spread matches Feetle's:
  // 4 steps 23%, 5 steps 42%, 6 steps 29%, 7 steps 5%, 8 steps 1%.
  function todayNumber() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((today - EPOCH) / 86400000) + 1;
  }
  function dailyWord(n) {
    const len = DAILY.length;
    return DAILY[(((n - 1) % len) + len) % len];
  }
  function dayDate(n) {               // the calendar date of Daily #n
    return new Date(EPOCH.getFullYear(), EPOCH.getMonth(), EPOCH.getDate() + n - 1);
  }

  // ---------- storage ----------
  function load() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch { /* ignore */ }
  }
  const store = load();
  store.games = store.games || {};
  store.archive = store.archive || {};   // day number -> game, for past daily puzzles
  // A finished or started daily from an earlier day moves into the archive,
  // so the Archive shows how you did on it.
  {
    const d = store.games.daily;
    if (d && d.day < todayNumber() && !store.archive[d.day]) store.archive[d.day] = { ...d, mode: "archive" };
  }
  store.stats = store.stats || {
    played: 0, won: 0, streak: 0, maxStreak: 0, lastDay: null,
    dist: { under: 0, par: 0, p1: 0, p2: 0, p3: 0, lost: 0 },
  };

  // ---------- points & ranks ----------
  // Every solved puzzle earns points once (saved on the game as g.pts). Points stack up into ranks.
  // [points needed, name, emoji]. A daily player who usually hits par makes ~150-250 a day:
  // Wood in a day or two, Gold in ~6 weeks, Diamond in ~4 months, Goon God in most of a year.
  const RANKS = [
    [0, "The Innocent", "🔩", "Iron"], [300, "Grass Toucher", "🌱", "Grass"],
    [800, "Bronze Beater", "🥉", "Bronze"], [1600, "Silver Stroker", "🥈", "Silver"],
    [3000, "Golden Gooner", "🥇", "Gold"], [5000, "Emerald Edger", "💚", "Emerald"],
    [9000, "Ruby Rubber", "♦️", "Ruby"], [15000, "Platinum Pumper", "💿", "Platinum"],
    [25000, "Diamond Drooler", "💎", "Diamond"], [50000, "The Goonfather", "👑", "Goonfather"],
  ];
  const MODE_BASE = { daily: 100, archive: 50, reverse: 50, unlimited: 20 };
  const UNLIMITED_PER_DAY = 5;   // only the first 5 Unlimited solves each day earn points
  function scoreGame(g, streak = 0) {
    const d = g.path.length - 1 - g.par;
    const parBonus = d < 0 ? 60 : d === 0 ? 40 : d === 1 ? 15 : d === 2 ? 5 : 0;
    const streakBonus = g.mode === "daily" ? Math.min(100, 10 * Math.max(0, streak - 1)) : 0;
    return { base: MODE_BASE[g.mode] ?? 30, parBonus, streakBonus,
             total: (MODE_BASE[g.mode] ?? 30) + parBonus + streakBonus };
  }
  function rankIndex(pts) {
    let i = 0;
    while (i + 1 < RANKS.length && pts >= RANKS[i + 1][0]) i++;
    return i;
  }
  function rankInfo(pts = store.points) {
    const i = rankIndex(pts);
    const next = RANKS[i + 1];
    const from = RANKS[i][0];
    return { i, name: RANKS[i][1], emoji: RANKS[i][2], tier: RANKS[i][3], pts, next: next && `${next[2]} ${next[1]}`, need: next ? next[0] - pts : 0,
             progress: next ? (pts - from) / (next[0] - from) : 1 };
  }
  // First run with points: give credit for puzzles already solved before ranks existed.
  if (typeof store.points !== "number") {
    store.points = 0;
    const credit = g => {
      if (g && g.status === "won" && g.pts == null) { g.pts = scoreGame({ ...g, mode: "archive" }).total; store.points += g.pts; }
    };
    Object.values(store.archive).forEach(credit);
    const d = store.games.daily, a = d && store.archive[d.day];
    if (d && d.status === "won" && d.pts == null && a && a.pts != null) d.pts = a.pts;  // same puzzle, already credited
    credit(d);
    credit(store.games.unlimited);
    save();
  }
  let lastAward = null;   // {total, base, parBonus, streakBonus, rankUp} for the game just won

  // ---------- sound effects ----------
  // Every sound is synthesized with Web Audio (no audio files), so there's nothing extra to load.
  // Browsers only allow audio after the player's first tap or key press; the context is created then.
  const sfx = (() => {
    let ctx = null, master = null, noiseBuf = null;
    const last = {};                                   // per-sound throttle, so bursts don't pile up
    const muted = () => !!store.muted;

    function ready() {
      if (muted()) return false;
      try {
        if (!ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return false;
          ctx = new AC();
          master = ctx.createGain(); master.gain.value = 0.55; master.connect(ctx.destination);
          noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
          const d = noiseBuf.getChannelData(0);
          for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        }
        if (ctx.state === "suspended") ctx.resume();
        return true;
      } catch { return false; }
    }
    function gap(name, ms) {                           // true if this sound played too recently
      const now = performance.now();
      if (last[name] && now - last[name] < ms) return true;
      last[name] = now; return false;
    }
    function env(g, t, vol, attack, decay) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    }
    // a pitched blip that can slide from one frequency to another
    function tone(f1, f2, dur, type, vol, when = 0) {
      const t = ctx.currentTime + when, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(f1, t);
      if (f2 !== f1) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
      env(g, t, vol, 0.005, dur); o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.05);
    }
    // filtered noise: the wet, splashy part of every effect
    function noise(dur, filter, f1, f2, vol, when = 0, q = 1) {
      const t = ctx.currentTime + when, src = ctx.createBufferSource(), bq = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = noiseBuf; bq.type = filter; bq.Q.value = q;
      bq.frequency.setValueAtTime(f1, t);
      if (f2 !== f1) bq.frequency.exponentialRampToValueAtTime(f2, t + dur);
      env(g, t, vol, 0.004, dur);
      src.connect(bq).connect(g).connect(master); src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
    }

    return {
      unlock() { ready(); },
      key() { if (!ready() || gap("key", 35)) return; noise(0.035, "highpass", 2500, 2500, 0.12); tone(1200, 900, 0.03, "triangle", 0.05); },
      back() { if (!ready() || gap("key", 35)) return; tone(500, 350, 0.05, "triangle", 0.07); },
      bad() { if (!ready() || gap("bad", 200)) return; tone(160, 90, 0.16, "square", 0.08); tone(120, 70, 0.18, "square", 0.07, 0.11); },
      whoosh() { if (!ready() || gap("whoosh", 60)) return; noise(0.3, "bandpass", 500, 2800, 0.16, 0, 1.6); },
      splat(big = false) {
        if (!ready() || gap("splat", big ? 70 : 40)) return;
        const v = big ? 0.32 : 0.4;
        noise(big ? 0.35 : 0.22, "lowpass", 1800, 300, v);            // wet slap
        tone(big ? 140 : 190, 55, big ? 0.22 : 0.14, "sine", v * 0.9); // thump
        noise(0.12, "highpass", 3500, 3500, v * 0.35, 0.03);          // droplets
      },
      hint() { if (!ready()) return; tone(880, 880, 0.12, "sine", 0.12); tone(1320, 1320, 0.18, "sine", 0.1, 0.09); },
      flood() { if (!ready()) return; noise(0.9, "lowpass", 2500, 200, 0.35); tone(90, 40, 0.6, "sine", 0.3); },
      // a short low "uuuhh" groan: a buzzy voice-like tone shaped by vowel formants, pitch rising then sagging
      groan() {
        if (!ready()) return;
        const t = ctx.currentTime, dur = 0.85;
        const src = ctx.createOscillator(); src.type = "sawtooth";
        src.frequency.setValueAtTime(105, t);
        src.frequency.linearRampToValueAtTime(150, t + 0.22);
        src.frequency.linearRampToValueAtTime(135, t + 0.5);
        src.frequency.exponentialRampToValueAtTime(82, t + dur);
        const lfo = ctx.createOscillator(), lfoAmt = ctx.createGain();   // shaky vibrato
        lfo.frequency.value = 6.5; lfoAmt.gain.value = 4; lfo.connect(lfoAmt).connect(src.frequency);
        const out = ctx.createGain();
        out.gain.setValueAtTime(0.0001, t);
        out.gain.exponentialRampToValueAtTime(0.9, t + 0.09);
        out.gain.setValueAtTime(0.9, t + 0.55);
        out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        // "uh" sliding toward "oh": three formant bands
        [[650, 480, 1], [1080, 820, 0.5], [2500, 2400, 0.18]].forEach(([fa, fb, amp]) => {
          const bp = ctx.createBiquadFilter(), g = ctx.createGain();
          bp.type = "bandpass"; bp.Q.value = 7;
          bp.frequency.setValueAtTime(fa, t); bp.frequency.linearRampToValueAtTime(fb, t + dur);
          g.gain.value = amp; src.connect(bp).connect(g).connect(out);
        });
        out.connect(master);
        noise(dur * 0.9, "bandpass", 900, 600, 0.05, 0, 1.5);           // a bit of breath
        src.start(t); lfo.start(t); src.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
      },
      // GOON is made: a rising "whoop" into a bright major arpeggio with a sparkly tail
      win() {
        if (!ready()) return;
        tone(220, 880, 0.35, "sine", 0.18);                           // whoop up
        noise(0.4, "bandpass", 600, 5000, 0.1, 0, 2);                 // rushing air under it
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {          // C E G C
          tone(f, f, 0.32, "triangle", 0.16, 0.28 + i * 0.085);
          tone(f * 2, f * 2, 0.18, "sine", 0.04, 0.28 + i * 0.085);   // shimmer octave
        });
        [1046.5, 783.99, 1046.5, 1318.5].forEach(f =>                 // held final chord
          tone(f, f, 0.9, "triangle", 0.07, 0.66));
        for (let i = 0; i < 7; i++)                                   // twinkles
          tone(2000 + Math.random() * 2000, 2000 + Math.random() * 2000, 0.07, "sine", 0.05, 0.75 + i * 0.07);
      },
      gooner() {
        if (!ready()) return;
        tone(110, 38, 0.45, "sine", 0.55);                            // heavy boom
        noise(0.35, "lowpass", 3000, 400, 0.4);                       // splash
        [261.63, 329.63, 392, 523.25].forEach(f =>                    // big brassy chord stab
          tone(f, f, 0.55, "sawtooth", 0.035, 0.02));
        tone(330, 330, 0.12, "square", 0.05, 0.02); tone(495, 495, 0.2, "square", 0.04, 0.08); // punchy accent
        tone(1568, 1568, 0.4, "sine", 0.06, 0.12); tone(2093, 2093, 0.5, "sine", 0.05, 0.2);   // ding on top
      },
      setMuted(m) { store.muted = m; save(); if (!m) ready(); },
      isMuted: muted,
    };
  })();
  // unlock audio on the first interaction anywhere
  addEventListener("pointerdown", () => sfx.unlock(), { once: true });
  addEventListener("keydown", () => sfx.unlock(), { once: true });

  // ---------- game state ----------
  let mode = "daily";
  let game = null;   // {mode, day, start, target, par, path[], status, hints}
  let buffer = "";
  let busy = false;

  function newGame(m, pastDay) {
    const day = m === "archive" ? pastDay : todayNumber();
    let start, target;
    if (m === "daily" || m === "archive") { start = dailyWord(day); target = MOON; }
    else if (m === "reverse") { start = MOON; target = dailyWord(day); }
    else {
      start = DAILY[Math.floor(Math.random() * DAILY.length)];
      target = MOON;
    }
    return { mode: m, day, start, target, par: parFrom(start, target),
             path: [start], status: "playing", hints: 0 };
  }

  function puzzleLabel(g) {
    return g.mode === "daily" ? `Daily #${g.day}`
      : g.mode === "archive" ? `Archive #${g.day}`
      : g.mode === "reverse" ? `Reverse #${g.day}` : "Unlimited";
  }
  function shortDate(n) {
    return dayDate(n).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  }

  // Play a past daily puzzle. It is saved on its own and never touches the streak.
  function openArchiveGame(day) {
    if (day >= todayNumber()) { mode = "daily"; game = getGame("daily"); }
    else {
      mode = "archive";
      if (!store.archive[day]) { store.archive[day] = newGame("archive", day); save(); }
      game = store.archive[day];
    }
    buffer = ""; toast(""); closeModals(); render();
    if (game.status === "won") toast("Solved! ⭐", "good", 0);
  }

  function getGame(m) {
    const saved = store.games[m];
    const day = todayNumber();
    const fresh = saved && (m === "unlimited" ||
      (saved.day === day && saved.start === newGame(m).start && saved.target === newGame(m).target));
    if (fresh) return saved;
    const g = newGame(m);
    store.games[m] = g; save();
    return g;
  }

  // ---------- DOM ----------
  const $ = id => document.getElementById(id);
  const ladderEl = $("ladder");
  const toastEl = $("toast");
  let toastTimer = null;

  function toast(msg, kind = "", ms = 2200) {
    toastEl.textContent = msg;
    toastEl.className = "toast " + kind;
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(() => { toastEl.textContent = ""; }, ms);
  }

  function makeRow(word, opts = {}) {
    const row = document.createElement("div");
    row.className = "row" + (opts.cls ? " " + opts.cls : "");
    if (opts.num != null) {
      const n = document.createElement("span");
      n.className = "num"; n.textContent = opts.num;
      row.appendChild(n);
    }
    for (let i = 0; i < 4; i++) {
      const t = document.createElement("div");
      t.className = "tile";
      const ch = word[i] || "";
      t.textContent = ch;
      if (opts.input) {
        t.classList.add("input");
        if (ch) t.classList.add("filled");
        if (i === word.length) t.classList.add("cursor");
      } else if (opts.isTarget) {
        t.classList.add("target");
      } else {
        if (ch === game.target[i]) t.classList.add("match");
        if (opts.prev && opts.prev[i] !== ch) t.classList.add("changed");
      }
      row.appendChild(t);
    }
    return row;
  }

  function render(animateLast = false) {
    ladderEl.innerHTML = "";
    const p = game.path;
    p.forEach((w, i) => {
      const last = i === p.length - 1;
      let cls = i === 0 ? "start" : "";
      if (last && game.status === "won") cls += " win";
      if (last && animateLast && i > 0) cls += " flip";
      ladderEl.appendChild(makeRow(w, { prev: p[i - 1], num: i === 0 ? "" : i, cls }));
    });

    if (game.status === "playing") {
      ladderEl.appendChild(makeRow(buffer, { input: true, num: p.length }));
    } else if (game.status === "lost") {
      const sol = forwardPath(p[p.length - 1], game.target, p) || [];
      sol.slice(1).forEach((w, i) => {
        ladderEl.appendChild(makeRow(w, { prev: sol[i], cls: "solution" }));
      });
    }

    // meta + controls
    $("puzzle-label").textContent = game.mode === "archive"
      ? `${puzzleLabel(game)} · ${shortDate(game.day)}` : puzzleLabel(game);
    $("par").textContent = game.par ?? "–";
    $("steps").textContent = p.length - 1;
    $("tagline").innerHTML = game.mode === "reverse"
      ? `Start on <b>GOON</b> and climb down to <b>${game.target.toUpperCase()}</b>.`
      : `Get to <b>GOON</b> in as few steps as possible.`;

    const playing = game.status === "playing";
    $("btn-next").classList.toggle("hidden", playing || (game.mode !== "unlimited" && game.mode !== "archive"));
    $("btn-next").textContent = game.mode === "archive" ? "More past puzzles →" : "Next puzzle →";

    document.querySelectorAll(".modes button").forEach(b =>
      b.classList.toggle("active", b.dataset.mode === mode));
    document.querySelectorAll(".key[data-k]").forEach(k =>
      k.classList.toggle("hot", game.target.includes(k.dataset.k)));

    requestAnimationFrame(() => {
      const anchor = ladderEl.querySelector(".input, .win, .solution:last-child");
      const row = anchor && anchor.closest(".row");
      if (row) row.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }

  function shakeInput() {
    sfx.bad();
    const row = ladderEl.querySelector(".tile.input")?.parentElement;
    if (!row) return;
    row.classList.remove("shake"); void row.offsetWidth; row.classList.add("shake");
  }

  // ---------- splash animation ----------
  // A white drop flies up from the player's keyboard and splats onto a tile.
  // The splat shape (same circles as the logo), drawn ONCE into a picture. Every splat on screen
  // then reuses that one picture, so phones only move it around instead of redrawing a shape.
  const SPLAT_CIRCLES = [[20,21,10],[12,14,5],[27,12,4.5],[30,25,5],[13,29,4.5],[22,31,3.5],
    [20,9,3],[5,20,2],[35,17,1.8],[34,34,2.2],[6,34,1.6],[25,3.5,1.6]];
  try {
    const c = document.createElement("canvas"), px = 768, k = px / 40;
    c.width = c.height = px;
    const x = c.getContext("2d");
    x.fillStyle = "#fff";
    for (const [cx, cy, r] of SPLAT_CIRCLES) { x.beginPath(); x.arc(cx * k, cy * k, r * k, 0, Math.PI * 2); x.fill(); }
    document.documentElement.style.setProperty("--splat-img", `url(${c.toDataURL("image/png")})`);
  } catch { /* no canvas: splats just won't show */ }
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Spawns a fixed-position white element and returns it
  function blob(cls, x, y, w, h) {
    const e = document.createElement("div");
    e.className = cls;
    Object.assign(e.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
    document.body.appendChild(e);
    return e;
  }
  const rand = (a, b) => a + Math.random() * (b - a);

  // Path of a thrown drop: quadratic curve from start to end that bows upward
  function curve(sx, sy, ex, ey, lift, n) {
    const cx = (sx + ex) / 2 + rand(-30, 30), cy = Math.min(sy, ey) - lift;
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      const x = u * u * sx + 2 * u * t * cx + t * t * ex;
      const y = u * u * sy + 2 * u * t * cy + t * t * ey;
      // direction of travel, so the drop can stretch along it
      const dx = 2 * u * (cx - sx) + 2 * t * (ex - cx), dy = 2 * u * (cy - sy) + 2 * t * (ey - cy);
      pts.push({ x, y, ang: Math.atan2(dy, dx) * 180 / Math.PI + 90, t });
    }
    return pts;
  }

  function splashOnto(tile, delay = 0) {
    if (!tile || reduceMotion || !tile.animate) { sfx.splat(); return; }
    setTimeout(() => sfx.whoosh(), delay);
    const kb = $("keyboard").getBoundingClientRect();
    const t = tile.getBoundingClientRect();
    const sx = kb.left + kb.width / 2 + rand(-40, 40), sy = kb.top + 10;   // fired from the player's keys
    const ex = t.left + t.width / 2, ey = t.top + t.height / 2;
    const pts = curve(sx, sy, ex, ey, rand(40, 90), 12);
    const FLY = 340;

    // main drop + a trail of smaller droplets, each stretched along its direction of travel
    [[16, 0], [10, 35], [7, 65], [5, 95]].forEach(([size, lag], i) => {
      const d = blob("drop", 0, 0, size, size);
      const frames = pts.map(p => ({
        transform: `translate(${p.x - size / 2}px, ${p.y - size / 2}px) rotate(${p.ang}deg) scale(${1 - p.t * 0.15}, ${1 + Math.sin(p.t * Math.PI) * 1.4})`,
        opacity: p.t < 0.05 ? 0 : 1,
        offset: p.t,
      }));
      const anim = d.animate(frames, { duration: FLY, delay: delay + lag, easing: "cubic-bezier(.45,.05,.8,.6)", fill: "both" });
      anim.onfinish = () => {
        d.remove();
        if (i !== 0 || !tile.isConnected) return;   // the board was redrawn meanwhile: nothing to hit
        const now = tile.getBoundingClientRect();
        impact(tile, now.left + now.width / 2, now.top + now.height / 2, now.width);
      };
    });
  }

  function impact(tile, ex, ey, w) {
    sfx.splat();
    // the splat: overshoots, settles, then slowly fades
    const rot = rand(0, 360), size = w * 1.2;
    const splat = blob("splat", ex - size / 2, ey - size / 2, size, size);
    splat.animate([
      { transform: `rotate(${rot}deg) scale(.15)`, opacity: 1 },
      { transform: `rotate(${rot + 8}deg) scale(1.3, 1.15)`, opacity: 1, offset: 0.12 },
      { transform: `rotate(${rot}deg) scale(.95, 1.02)`, opacity: 1, offset: 0.22 },
      { transform: `rotate(${rot}deg) scale(1)`, opacity: 1, offset: 0.7 },
      { transform: `rotate(${rot}deg) scale(1.04)`, opacity: 0 },
    ], { duration: 1500, easing: "ease-out", fill: "both" }).onfinish = () => splat.remove();

    // spray: droplets burst outward and fall with gravity
    for (let i = 0; i < 6; i++) {
      const s = rand(3, 7), ang = rand(0, Math.PI * 2), dist = rand(w * 0.6, w * 1.3);
      const dx = Math.cos(ang) * dist, dy = Math.sin(ang) * dist;
      const p = blob("drop", ex - s / 2, ey - s / 2, s, s);
      p.animate([
        { transform: "translate(0,0) scale(1)", opacity: 1 },
        { transform: `translate(${dx * 0.7}px, ${dy * 0.7 - 12}px) scale(1)`, opacity: 1, offset: 0.45 },
        { transform: `translate(${dx}px, ${dy + 28}px) scale(.5)`, opacity: 0 },
      ], { duration: rand(450, 700), easing: "cubic-bezier(.2,.7,.4,1)", fill: "both" }).onfinish = () => p.remove();
    }

    // drips: run down from the bottom of the splat
    for (let i = 0; i < 2; i++) {
      const dw = rand(4, 6), x = ex + rand(-w * 0.3, w * 0.3), y = ey + w * 0.25;
      const drip = blob("drip", x - dw / 2, y, dw, 6);
      drip.animate([
        { transform: "translateY(0) scaleY(1)", opacity: 0 },
        { transform: "translateY(0) scaleY(1)", opacity: 1, offset: 0.15 },
        { transform: `translateY(${rand(14, 26)}px) scaleY(3.2)`, opacity: 1, offset: 0.75 },
        { transform: `translateY(${rand(30, 40)}px) scaleY(2)`, opacity: 0 },
      ], { duration: rand(1100, 1500), delay: rand(120, 300), easing: "ease-in", fill: "both" }).onfinish = () => drip.remove();
    }

    // the box takes the hit: squash, rebound, wobble; the row jolts a little
    tile.animate([
      { transform: "scale(1)" }, { transform: "scale(1.12, .78)" }, { transform: "scale(.92, 1.1)" },
      { transform: "scale(1.04, .97)" }, { transform: "scale(1)" },
    ], { duration: 420, easing: "ease-out" });
    tile.parentElement?.animate([
      { transform: "translateY(0)" }, { transform: "translateY(4px)" }, { transform: "translateY(-2px)" }, { transform: "translateY(0)" },
    ], { duration: 260, easing: "ease-out" });
  }

  // ---------- winning finale: the whole screen gets splashed, then it all fades away ----------
  // Finale: barrage → screen covered → white clears → GOONER! → stats.
  // Each stage starts when the previous one has actually finished (not on a fixed clock),
  // so the order stays right even on a slow phone.
  const F_START = 300, F_GAP = 45, F_HOLD = 300, F_CLEAR_MS = 450, F_WORD_MS = 1700;
  let statsOpenedForWin = false;
  function openStatsOnce() { if (!statsOpenedForWin) { statsOpenedForWin = true; openStats(); } }
  function finaleRuns() { return !reduceMotion && !!document.body.animate; }

  function finale() {
    if (!finaleRuns()) return;
    statsOpenedForWin = false;
    setTimeout(openStatsOnce, 9000);   // safety net if an animation never reports back
    goonerPic = makeGoonerPicture();   // draw GOONER! now, while the barrage flies, so it's ready in time
    const W = innerWidth, H = innerHeight;
    const layer = document.createElement("div");
    layer.className = "finale";
    document.body.appendChild(layer);
    const kb = $("keyboard").getBoundingClientRect();

    // land spots spread over a grid so the splats end up covering everything
    const cols = 4, rows = 5, shots = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
      shots.push({ x: (c + 0.5) * W / cols + rand(-W / 10, W / 10), y: (r + 0.5) * H / rows + rand(-H / 12, H / 12) });
    shots.sort(() => Math.random() - 0.5);

    shots.forEach((shot, i) => {
      const delay = F_START + i * F_GAP + rand(0, 30);   // rapid-fire right after the four tile hits
      const sx = kb.left + kb.width / 2 + rand(-kb.width / 3, kb.width / 3), sy = H + 20;
      const pts = curve(sx, sy, shot.x, shot.y, rand(30, 120), 10);
      const size = rand(18, 26);
      const d = blob("drop", 0, 0, size, size);
      layer.appendChild(d);
      d.animate(pts.map(p => ({
        transform: `translate(${p.x - size / 2}px, ${p.y - size / 2}px) rotate(${p.ang}deg) scale(1, ${1 + Math.sin(p.t * Math.PI) * 1.8})`,
        offset: p.t,
      })), { duration: rand(240, 300), delay, easing: "cubic-bezier(.4,.1,.8,.6)", fill: "both" })
        .onfinish = () => {
          d.remove();
          bigSplat(layer, shot.x, shot.y, Math.max(W, H) * rand(0.32, 0.48));
          if (++landed === shots.length) covered();
        };
    });
    let landed = 0;

    // once every splat has landed: a quick white flash, a short hold, then the white slides away
    // and GOONER! is left behind
    function covered() {
      sfx.flood();
      const flash = document.createElement("div");
      flash.className = "finale-flash";
      layer.appendChild(flash);
      flash.animate([{ opacity: 0 }, { opacity: 0.35 }, { opacity: 0 }], { duration: 300 });
      const clear = layer.animate([
        { opacity: 1, transform: "translateY(0)" },
        { opacity: 0, transform: "translateY(40px)" },
      ], { duration: F_CLEAR_MS, delay: F_HOLD, easing: "ease-in", fill: "both" });
      clear.onfinish = () => layer.remove();
      setTimeout(goonerWord, F_HOLD + 150);
    }
    // screen shake on the heaviest part of the barrage
    document.querySelector("main")?.animate([
      { transform: "translate(0,0)" }, { transform: "translate(-6px,4px)" }, { transform: "translate(5px,-3px)" },
      { transform: "translate(-3px,2px)" }, { transform: "translate(0,0)" },
    ], { duration: 320, delay: F_START + 500 });
  }

  // "GOONER!" written diagonally in splashed white: lands with a splat, drips, holds, then melts away.
  // The rough splattered letters used to be a live filter the browser redrew on every frame (slow on
  // phones). Now the word is drawn ONCE into a picture before it's needed; the animation only moves it.
  let goonerPic = null;
  function makeGoonerPicture() {
    const W = innerWidth, H = innerHeight;
    const fs = Math.min(W * 0.165, H * 0.12, 140);
    const font = `"Arial Black", "Helvetica Neue", Impact, system-ui, sans-serif`;
    let tw = fs * 4.6;
    try {
      const m = document.createElement("canvas").getContext("2d");
      m.font = `900 ${fs}px ${font}`;
      tw = m.measureText("GOONER!").width * 0.98;
    } catch { /* keep the estimate */ }
    const w = Math.ceil(tw + fs * 0.4), h = Math.ceil(fs * 1.3);
    const base = h / 2 + fs * 0.36;
    const fam = font.replace(/"/g, "'");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <filter id="s" x="-5%" y="-15%" width="110%" height="130%">
        <feTurbulence type="fractalNoise" baseFrequency=".045" numOctaves="2" seed="7" result="n"/>
        <feDisplacementMap in="SourceGraphic" in2="n" scale="9"/></filter>
      <g filter="url(#s)" font-family="${fam}" font-weight="900" font-size="${fs}" text-anchor="middle">
        <text x="${w / 2}" y="${base + 3}" fill="#000" fill-opacity=".8">GOONER!</text>
        <text x="${w / 2}" y="${base}" fill="#fff" stroke="#111" stroke-width="4" stroke-linejoin="round" paint-order="stroke">GOONER!</text>
      </g></svg>`;
    const img = new Image();
    img.alt = "";
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    const ready = (img.decode ? img.decode() : Promise.resolve()).catch(() => {});
    return { img, w, h, fs, base, ready };
  }

  function goonerWord() {
    const pic = goonerPic || makeGoonerPicture();
    goonerPic = null;
    const W = innerWidth, H = innerHeight;
    const { fs, w: ww, h: wh } = pic;
    const wrap = document.createElement("div");
    wrap.className = "gooner";
    wrap.style.opacity = "0";                 // stays hidden until the picture is ready
    const word = document.createElement("div");
    word.className = "gooner-word";
    Object.assign(word.style, { width: ww + "px", height: wh + "px" });
    word.appendChild(pic.img);
    wrap.appendChild(word);
    document.body.appendChild(wrap);

    // splats sprinkled along the word and drips hanging off the letters
    for (let i = 0; i < 7; i++) {
      const sz = rand(fs * 0.35, fs * 0.7);
      const sp = document.createElement("div");
      sp.className = "gooner-splat";
      Object.assign(sp.style, { width: sz + "px", height: sz + "px",
        left: (i / 6) * ww - sz / 2 + rand(-10, 10) + "px", top: rand(-sz * 0.3, wh - sz * 0.6) + "px",
        transform: `rotate(${rand(0, 360)}deg)` });
      word.appendChild(sp);
    }
    const drips = [];
    for (let i = 0; i < 6; i++) {
      const dr = document.createElement("div");
      dr.className = "gooner-drip";
      const dw = rand(fs * 0.06, fs * 0.11);
      Object.assign(dr.style, { width: dw + "px", height: dw * 1.4 + "px", left: rand(0.08, 0.92) * ww + "px", top: pic.base - fs * 0.12 + "px" });
      word.appendChild(dr);
      drips.push(dr);
    }

    pic.ready.then(() => {
      wrap.style.opacity = "";
      setTimeout(() => sfx.gooner(), 180);
      // slam in at an angle, settle, hold, then slide down and melt away
      wrap.animate([
        { transform: "translate(-50%,-50%) rotate(-24deg) scale(2.2)", opacity: 0 },
        { transform: "translate(-50%,-50%) rotate(-20deg) scale(.9)", opacity: 1, offset: 0.12 },
        { transform: "translate(-50%,-50%) rotate(-23deg) scale(1.05)", opacity: 1, offset: 0.2 },
        { transform: "translate(-50%,-50%) rotate(-22deg) scale(1)", opacity: 1, offset: 0.78 },
        { transform: "translate(-50%,calc(-50% + 50px)) rotate(-22deg) scale(1.02)", opacity: 0 },
      ], { duration: F_WORD_MS, easing: "ease-out", fill: "both" }).onfinish = () => { wrap.remove(); openStatsOnce(); };
      drips.forEach(d => d.animate([
        { transform: "scaleY(1)" }, { transform: `scaleY(${rand(3, 7)})` },
      ], { duration: 1500, delay: rand(250, 600), easing: "ease-in", fill: "both" }));
      // spray burst when it lands
      for (let i = 0; i < 10; i++) {
        const ds = rand(5, 11), a = rand(0, Math.PI * 2), dist = rand(W * 0.2, W * 0.5);
        const p = blob("drop", W / 2 - ds / 2, H / 2 - ds / 2, ds, ds);
        p.style.zIndex = 41;
        p.animate([
          { transform: "translate(0,0)", opacity: 1 },
          { transform: `translate(${Math.cos(a) * dist}px, ${Math.sin(a) * dist * 0.7 + 40}px)`, opacity: 0 },
        ], { duration: rand(500, 800), delay: 230, easing: "cubic-bezier(.2,.7,.4,1)", fill: "both" }).onfinish = () => p.remove();
      }
      document.querySelector("main")?.animate([
        { transform: "translate(0,0)" }, { transform: "translate(5px,-4px)" }, { transform: "translate(-4px,3px)" }, { transform: "translate(0,0)" },
      ], { duration: 300, delay: 240 });
    });
  }

  function bigSplat(layer, x, y, size) {
    sfx.splat(true);
    const rot = rand(0, 360);
    const s = blob("splat", x - size / 2, y - size / 2, size, size);
    layer.appendChild(s);
    s.animate([
      { transform: `rotate(${rot}deg) scale(.1)` },
      { transform: `rotate(${rot + 10}deg) scale(1.25, 1.1)`, offset: 0.35 },
      { transform: `rotate(${rot}deg) scale(1)` },
    ], { duration: 320, easing: "ease-out", fill: "both" });
    // spray off each big hit
    for (let i = 0; i < 4; i++) {
      const ds = rand(6, 12), a = rand(0, Math.PI * 2), dist = size * rand(0.45, 0.8);
      const p = blob("drop", x - ds / 2, y - ds / 2, ds, ds);
      layer.appendChild(p);
      p.animate([
        { transform: "translate(0,0)", opacity: 1 },
        { transform: `translate(${Math.cos(a) * dist}px, ${Math.sin(a) * dist + 30}px)`, opacity: 1 },
      ], { duration: rand(300, 500), easing: "cubic-bezier(.2,.7,.4,1)", fill: "both" });
    }
    // a long drip sliding down the screen
    for (let i = 0; i < 1; i++) {
      const dw = rand(8, 14), dx = x + rand(-size * 0.25, size * 0.25);
      const drip = blob("drip", dx - dw / 2, y + size * 0.15, dw, 12);
      layer.appendChild(drip);
      drip.animate([
        { transform: "translateY(0) scaleY(1)" },
        { transform: `translateY(${rand(40, 120)}px) scaleY(${rand(4, 8)})` },
      ], { duration: rand(1200, 1800), delay: rand(100, 300), easing: "ease-in", fill: "both" });
    }
  }

  // Splash the letter you just changed (or the whole row when you reach GOON)
  function splashLatest() {
    const p = game.path;
    if (p.length < 2) return;
    // render() scrolls the board to the newest row smoothly a frame later; do that scroll now,
    // instantly, so the drop aims at where the box will actually be (not where it was)
    const anchor = ladderEl.querySelector(".input, .win")?.closest(".row");
    if (anchor) anchor.scrollIntoView({ block: "nearest", behavior: "instant" });
    const row = ladderEl.querySelectorAll(".row")[p.length - 1];
    if (!row) return;
    const tiles = row.querySelectorAll(".tile");
    if (game.status === "won") { tiles.forEach((t, i) => splashOnto(t, i * 110)); finale(); return; }
    const prev = p[p.length - 2], cur = p[p.length - 1];
    for (let i = 0; i < 4; i++) if (prev[i] !== cur[i]) splashOnto(tiles[i]);
  }

  // ---------- input ----------
  // Keys pressed after a puzzle is finished used to be silently ignored, which looked like a
  // broken keyboard. Now they say what's going on, and Enter starts the next Unlimited puzzle.
  let lastDoneHint = 0;
  function pressWhenDone(k) {
    if ((game.mode === "unlimited" || game.mode === "archive") && k === "enter") return $("btn-next").click();
    const now = performance.now();
    if (now - lastDoneHint < 1500) return;
    lastDoneHint = now;
    toast(game.mode === "unlimited" ? "Solved! Press Enter for the next puzzle"
      : game.mode === "archive" ? "Done! Press Enter for more past puzzles"
      : "Today’s puzzle is done. Try Unlimited or the Archive, or come back tomorrow", "good", 2600);
  }

  function press(k) {
    if (busy) return;
    if (game.status !== "playing") return pressWhenDone(k);
    if (k === "enter") return submit();
    if (k === "back") { if (buffer) sfx.back(); buffer = buffer.slice(0, -1); return render(); }
    if (/^[a-z]$/.test(k) && buffer.length < 4) { buffer += k; sfx.key(); render(); lb.started(game); }
  }

  function submit() {
    const w = buffer;
    const cur = game.path[game.path.length - 1];
    if (w.length < 4) { toast("Not enough letters", "bad"); return shakeInput(); }
    let diff = 0;
    for (let i = 0; i < 4; i++) if (w[i] !== cur[i]) diff++;
    if (diff === 0) { toast("That’s the same word", "bad"); return shakeInput(); }
    if (diff > 1) { toast("Change exactly one letter", "bad"); return shakeInput(); }
    if (!isWord(w)) { toast(`${w.toUpperCase()} isn’t a word`, "bad"); return shakeInput(); }

    game.path.push(w);
    buffer = "";
    if (w === game.target) { finish(true); splashLatest(); return; }
    save();
    render(true);
    splashLatest();
  }

  // GoatCounter events (only counted on the real site; harmless if the script is blocked)
  function track(name) {
    try {
      if (!/goonle\.fun$/.test(location.hostname)) return;
      window.goatcounter?.count?.({ path: name, title: name, event: true });
    } catch { /* ignore */ }
  }

  function finish(won) {
    game.status = won ? "won" : "lost";
    if (game.mode === "daily") recordDaily(won);
    lastAward = null;
    if (won && game.pts == null) {
      const before = rankIndex(store.points);
      let award = scoreGame(game, store.stats.streak);
      if (game.mode === "unlimited") {
        const today = todayNumber();
        if (!store.unl || store.unl.day !== today) store.unl = { day: today, n: 0 };
        if (store.unl.n >= UNLIMITED_PER_DAY) award = { base: 0, parBonus: 0, streakBonus: 0, total: 0, capped: true };
        else store.unl.n++;
      }
      game.pts = award.total;
      store.points += award.total;
      lastAward = { ...award, game, rankUp: rankIndex(store.points) > before };
    }
    if (game.mode === "daily") store.archive[game.day] = { ...game, mode: "archive" };
    if (won) lb.queue(game);
    save();
    renderRankChip();
    renderStreakChip();
    render(true);
    if (won) {
      track(`solved-${game.mode}`);
      sfx.groan();                       // the splash shoots...
      setTimeout(() => sfx.win(), 450);  // ...then the celebration
      const steps = game.path.length - 1;
      const d = steps - game.par;
      const msg = d < 0 ? "Shortcut through the stars! Under par! 🌠"
        : d === 0 ? "Right on par — perfect landing! ⭐"
        : d === 1 ? "Touchdown! One over par. 🚀" : `Made it! ${d} over par. 🚀`;
      toast(!lastAward ? msg : lastAward.capped ? `${msg} (Unlimited points maxed today)` : `${msg} +${lastAward.total} pts`, "good", 0);
      if (lastAward?.rankUp) track("rank-up");
      if (!finaleRuns()) setTimeout(openStats, 1400);   // otherwise the finale opens the stats when it ends
    } else {
      toast("Here’s a path to GOON 👇", "", 0);
    }
  }

  function recordDaily(won) {
    const s = store.stats;
    if (s.lastPlayedDay === game.day) return; // only once per day
    s.lastPlayedDay = game.day;
    s.played++;
    if (won) {
      s.won++;
      s.streak = s.lastDay === game.day - 1 ? s.streak + 1 : 1;
      s.maxStreak = Math.max(s.maxStreak, s.streak);
      s.lastDay = game.day;
      const d = game.path.length - 1 - game.par;
      s.dist[d < 0 ? "under" : d === 0 ? "par" : d === 1 ? "p1" : d === 2 ? "p2" : "p3"]++;
    } else {
      s.streak = 0;
      s.dist.lost++;
    }
  }

  // ---------- actions ----------
  $("btn-next").onclick = () => {
    if (game.mode === "archive") return openArchive();
    store.games.unlimited = newGame("unlimited"); save();
    game = store.games.unlimited; buffer = ""; toast(""); render();
  };

  document.querySelectorAll(".modes button").forEach(b => b.onclick = () => {
    if (b.dataset.mode === "archive") return openArchive();
    mode = b.dataset.mode; game = getGame(mode); buffer = ""; toast(""); render();
    if (game.status === "won") toast("Solved! ⭐", "good", 0);
  });

  // keyboard
  const kb = $("keyboard");
  ["qwertyuiop", "asdfghjkl", "<zxcvbnm>"].forEach(r => {
    const row = document.createElement("div");
    row.className = "kb-row";
    if (r === "asdfghjkl") row.appendChild(Object.assign(document.createElement("div"), { className: "kb-spacer" }));
    for (const ch of r) {
      const b = document.createElement("button");
      b.className = "key";
      if (ch === "<") { b.textContent = "Enter"; b.classList.add("wide"); b.onclick = () => press("enter"); }
      else if (ch === ">") { b.textContent = "⌫"; b.classList.add("wide"); b.setAttribute("aria-label", "Backspace"); b.onclick = () => press("back"); }
      else { b.textContent = ch; b.dataset.k = ch; b.onclick = () => press(ch); }
      row.appendChild(b);
    }
    if (r === "asdfghjkl") row.appendChild(Object.assign(document.createElement("div"), { className: "kb-spacer" }));
    kb.appendChild(row);
  });
  document.addEventListener("keydown", e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (!document.querySelector(".modal:not(.hidden)")) {
      if (e.key === "Enter") { e.preventDefault(); press("enter"); }
      else if (e.key === "Backspace") press("back");
      else if (/^[a-zA-Z]$/.test(e.key)) press(e.key.toLowerCase());
    }
    if (e.key === "Escape") closeModals();
  });

  // ---------- modals ----------
  function closeModals() { document.querySelectorAll(".modal").forEach(m => m.classList.add("hidden")); }
  document.querySelectorAll(".modal").forEach(m => {
    m.addEventListener("click", e => { if (e.target === m || e.target.hasAttribute("data-close")) closeModals(); });
  });
  $("btn-settings").onclick = () => { showSound(); $("modal-settings").classList.remove("hidden"); };
  $("set-help").onclick = () => { closeModals(); $("modal-help").classList.remove("hidden"); };
  $("set-sound").onclick = () => { sfx.setMuted(!sfx.isMuted()); showSound(); if (!sfx.isMuted()) sfx.hint(); };
  $("btn-stats").onclick = openStats;
  const soundBtn = $("btn-sound");
  function showSound() {
    $("set-sound-val").textContent = sfx.isMuted() ? "Off" : "On";
    $("set-sound-ico").textContent = sfx.isMuted() ? "🔇" : "🔊";
    if (!soundBtn) return;
    soundBtn.textContent = sfx.isMuted() ? "🔇" : "🔊";
    soundBtn.setAttribute("aria-label", sfx.isMuted() ? "Turn sound on" : "Turn sound off");
  }
  if (soundBtn) soundBtn.onclick = () => { sfx.setMuted(!sfx.isMuted()); showSound(); if (!sfx.isMuted()) sfx.hint(); };
  showSound();

  // ---------- archive ----------
  function openArchive() {
    const list = $("archive-list");
    list.innerHTML = "";
    const today = todayNumber();
    for (let n = today; n >= 1; n--) {
      const g = n === today ? store.games.daily : store.archive[n];
      const fresh = g && g.day === n;
      let status = "Play", cls = "";
      if (fresh && g.status === "won") {
        const d = g.path.length - 1 - g.par;
        status = d < 0 ? "Under par 🌠" : d === 0 ? "On par ⭐" : `+${d}`;
        cls = "won";
      } else if (fresh && g.status === "lost") { status = "Gave up"; cls = "lost"; }
      else if (fresh && g.path.length > 1) { status = "In progress"; cls = "going"; }
      const b = document.createElement("button");
      b.className = "arc-item " + cls + (game.mode !== "unlimited" && game.day === n ? " current" : "");
      b.innerHTML = `<span class="arc-num">#${n}</span><span class="arc-date">${n === today ? "Today" : shortDate(n)}</span><span class="arc-status">${status}</span>`;
      b.onclick = () => openArchiveGame(n);
      list.appendChild(b);
    }
    $("modal-archive").classList.remove("hidden");
    track("open-archive");
  }

  function currentStreak() {
    const s = store.stats;
    return s.lastDay != null && s.lastDay >= todayNumber() - 1 ? s.streak : 0;
  }

  function renderRankChip() {
    const r = rankInfo();
    $("rank-chip-emoji").textContent = r.emoji;
    $("rank-chip-name").textContent = r.name;
  }
  $("rank-chip").onclick = openStats;
  $("streak-chip").onclick = openStats;

  // 🔥 count on the main screen, shown once there is a streak to protect
  function renderStreakChip() {
    const n = currentStreak();
    $("streak-chip").textContent = `🔥 ${n}`;
    $("streak-chip").setAttribute("aria-label", `${n}-day streak`);
    $("streak-chip").classList.toggle("hidden", !n);
    $("streak-dot").classList.toggle("hidden", !n);
  }

  // Streak card at the top of Statistics: how long the streak is and what keeps it going
  function renderStreakCard() {
    const s = store.stats, today = todayNumber(), n = currentStreak();
    const solved = n > 0 && s.lastDay === today;      // today's Daily is already solved
    const lost = !n && s.lastPlayedDay === today;     // today's Daily was given up
    $("streak-card").classList.toggle("hidden", !n && !lost);
    if (!n && !lost) return;
    $("streak-card").classList.toggle("risk", n > 0 && !solved);
    $("streak-title").textContent = n ? `${n}-day streak` : "Start a new streak";
    $("streak-msg").textContent = solved ? `Come back tomorrow to make it ${n + 1}.`
      : n ? "Solve today’s Daily to keep it alive!"
      : "Solve tomorrow’s Daily to get it going again.";
    // the last 7 days, today on the right
    $("streak-week").innerHTML = "";
    for (let d = today - 6; d <= today; d++) {
      const c = document.createElement("span");
      c.className = (n && d <= s.lastDay && d > s.lastDay - n ? "on" : "") + (d === today ? " today" : "");
      c.textContent = "SMTWTFS"[dayDate(d).getDay()];
      $("streak-week").append(c);
    }
  }

  function renderRankCard() {
    const r = rankInfo();
    $("rank-name").innerHTML = `${r.emoji} ${r.name}`;
    $("rank-pts").textContent = r.pts.toLocaleString();
    $("rank-next").textContent = r.next
      ? `${r.need.toLocaleString()} pts to ${r.next}` : "Top rank reached. You are The Goonfather. 👑";
    const aw = lastAward && lastAward.game === game ? lastAward : null;
    const fill = $("rank-fill");
    fill.style.transition = "none";
    if (aw && !aw.seen) {
      // first look after a win: the bar fills up from where it was before
      const span = (RANKS[r.i + 1]?.[0] ?? r.pts) - RANKS[r.i][0] || 1;
      const from = aw.rankUp ? 0 : Math.max(0, r.progress - aw.total / span);
      fill.style.width = `${from * 100}%`;
      void fill.offsetWidth;
      fill.style.transition = "width .9s cubic-bezier(.2,.8,.2,1) .25s";
      if (aw.rankUp) sfx.hint();
      aw.seen = true;
    }
    fill.style.width = `${r.progress * 100}%`;
    const award = $("rank-award");
    award.classList.toggle("hidden", !aw);
    if (aw) {
      const parts = [`${aw.base} solve`];
      if (aw.parBonus) parts.push(`${aw.parBonus} par bonus`);
      if (aw.streakBonus) parts.push(`${aw.streakBonus} streak`);
      award.innerHTML = aw.capped
        ? `<b>+0 pts</b> <span>Unlimited points are maxed for today (${UNLIMITED_PER_DAY} a day). Daily and Archive still count!</span>`
        : `<b>+${aw.total} pts</b> <span>${parts.join(" + ")}</span>`;
    }
    $("rank-card").classList.toggle("up", !!(aw && aw.rankUp));
    $("rank-list").innerHTML = RANKS.map(([at, name, emoji, tier], i) =>
      `<li class="${i < r.i ? "got" : i === r.i ? "now" : ""}"><span>${emoji} ${name}</span><span>${at.toLocaleString()}</span></li>`
    ).join("");
  }

  function openStats() {
    renderRankCard();
    renderStreakCard();
    const s = store.stats;
    $("st-played").textContent = s.played;
    $("st-won").textContent = s.played ? Math.round((s.won / s.played) * 100) : 0;
    $("st-streak").textContent = currentStreak();
    $("st-max").textContent = s.maxStreak;
    const labels = [["under", "Under par"], ["par", "Par"], ["p1", "+1"], ["p2", "+2"], ["p3", "+3 or more"]];
    const max = Math.max(1, ...Object.values(s.dist));
    $("st-dist").innerHTML = labels.map(([k, l]) =>
      `<div class="bar-row"><span class="lbl">${l}</span><span class="bar ${k === "under" || k === "par" ? "gold" : ""}" style="width:${8 + (s.dist[k] / max) * 80}%">${s.dist[k]}</span></div>`
    ).join("");
    const done = game.status !== "playing";
    $("result-box").classList.toggle("hidden", !done);
    if (done) renderResultCard($("result-box"));
    $("btn-share").classList.toggle("hidden", !done);
    $("more-stats").open = false;                         // always start short; players can tap to open
    updateCountdown();
    $("modal-stats").classList.remove("hidden");
  }

  // The page runs inside a sandboxed frame, so location.href is not a link people can open.
  const SHARE_URL = "https://goonle.fun/";

  // The result shown in the Statistics window: a real mini board, not text.
  // (Share results still copies the spoiler-free emoji version below.)
  function renderResultCard(box) {
    const steps = game.path.length - 1;
    const label = puzzleLabel(game);
    const verdict = steps < game.par ? "Under par 🌠" : steps === game.par ? "On par ⭐"
      : `${steps - game.par} over par`;
    const el = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    };
    box.innerHTML = "";
    const head = el("div", "rc-head");
    head.append(el("span", "rc-title", label), el("span", "rc-verdict", verdict));
    const chips = el("div", "rc-chips");
    for (const [n, l] of [[steps, "Steps"], [game.par, "Par"]]) {
      const c = el("div", "rc-chip");
      c.append(el("b", null, n), el("span", null, l));
      chips.append(c);
    }
    const board = el("div", "rc-board");
    game.path.forEach((w, i) => {
      const row = el("div", "rc-row" + (i === 0 ? " start" : ""));
      [...w].forEach((ch, j) => row.append(el("div", "rc-tile" + (ch === game.target[j] ? " match" : ""), ch)));
      board.append(row);
    });
    box.append(head, chips, board);
  }

  function shareText(withLink = true) {
    const label = game.mode === "daily" ? `Goonle #${game.day}`
      : game.mode === "archive" ? `Goonle #${game.day} (archive)`
      : game.mode === "reverse" ? `Goonle Reverse #${game.day}` : "Goonle Unlimited";
    const steps = game.path.length - 1;
    const badge = steps < game.par ? " 🌠" : steps === game.par ? " ⭐" : "";
    const head = `${game.start.toUpperCase()} → ${game.target.toUpperCase()} in ${steps} (par ${game.par})${badge}`;
    // one row per step you played (the start word isn't yours, so it's left out)
    const grid = game.path.slice(1).map(w =>
      [...w].map((c, j) => c === game.target[j] ? "🟨" : "⬛").join("")).join("\n");
    const rank = `${rankInfo().emoji} ${rankInfo().name} · ${store.points.toLocaleString()} pts`;
    return `${label}\n${head}\n\n${grid}\n${rank}${withLink ? "\n\n" + SHARE_URL : ""}`;
  }

  async function copy(text) {
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(text);
      toast("Copied to clipboard 📋", "good");
    } catch {
      prompt("Copy your result:", text);
    }
  }
  $("btn-share").onclick = () => { track("share-results"); copy(shareText()); };
  $("btn-share-streak").onclick = () => track("share-streak") ||
    copy(`I'm on a ${currentStreak()}-day Goonle streak (best ${store.stats.maxStreak}), rank ${rankInfo().emoji} ${rankInfo().name}! Can you reach GOON?\n${SHARE_URL}`);

  function updateCountdown() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const ms = next - now;
    const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
    $("countdown").textContent = `Next puzzle in ${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
  }
  setInterval(() => {
    if (!$("modal-stats").classList.contains("hidden")) updateCountdown();
  }, 1000);


  // ---------- online leaderboard ----------
  // A small server (Cloudflare Worker) re-checks every ladder and keeps the real scores,
  // so the boards can't be faked by editing this page. Points shown on the boards come from
  // the server; your rank chip still uses the points saved on this device.
  const lb = (() => {
    const API = window.GOONLE_API ?? "https://goonle-api.goonle.workers.dev";   // the leaderboard server; "" hides the leaderboard
    const on = !!API;
    if (!store.token) {
      const b = new Uint8Array(24); crypto.getRandomValues(b);
      store.token = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    }
    store.lb = store.lb || { pending: [], started: null, synced: false, nick: null };
    const L = store.lb;
    const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

    async function call(path, body) {
      const r = await fetch(API + path, body
        ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: store.token, ...body }) }
        : undefined);
      const j = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, ...j };
    }

    let flushing = false;
    async function flush() {
      if (!on || flushing) return;
      flushing = true;
      try {
        while (L.pending.length) {
          let r;
          try { r = await call("/api/solve", L.pending[0]); } catch { break; }   // offline: try again later
          if (r.status >= 500) break;
          L.pending.shift(); save();                                              // done, or rejected for good
        }
      } finally { flushing = false; }
    }

    function queue(g) {
      if (!["daily", "archive", "unlimited"].includes(g.mode)) return;
      L.pending.push({ mode: g.mode, day: g.day, path: g.path.slice() });
      save(); flush();
    }

    function started(g) {
      if (!on || g.mode !== "daily" || L.started === g.day) return;
      L.started = g.day; save();
      call("/api/start", { day: g.day }).catch(() => {});
    }

    // First time with the leaderboard: send puzzles already solved on this device (the server checks each one)
    if (on && !L.synced) {
      const today = todayNumber();
      Object.values(store.archive).forEach(g => {
        if (g && g.status === "won") L.pending.push({ mode: g.day === today ? "daily" : "archive", day: g.day, path: g.path.slice() });
      });
      L.synced = true;
    }
    save();
    if (on) setTimeout(flush, 1500);
    window.addEventListener("online", flush);

    // ----- the leaderboard window -----
    let tab = "today";
    const fmtTime = s => s == null ? "" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    const parTxt = (steps, par) => steps < par ? `${par - steps} under par` : steps === par ? "par" : `+${steps - par}`;

    function showNick(edit) {
      $("lb-nick").classList.toggle("hidden", !edit);
      $("lb-who").classList.toggle("hidden", edit || !L.nick);
      $("lb-who-name").textContent = L.nick || "";
      if (edit) { $("lb-nick-input").value = L.nick || ""; $("lb-nick-err").textContent = ""; }
    }

    async function load() {
      const list = $("lb-list"), me = $("lb-me");
      list.innerHTML = `<li class="lb-empty">Loading…</li>`; me.textContent = "";
      document.querySelectorAll("[data-lb]").forEach(b => b.classList.toggle("active", b.dataset.lb === tab));
      await flush();
      let r;
      try {
        r = await call("/api/board", { type: tab, day: todayNumber() });   // POST keeps the private token out of the URL
      } catch { list.innerHTML = `<li class="lb-empty">Can’t reach the leaderboard. Check your connection.</li>`; return; }
      if (!r.ok) { list.innerHTML = `<li class="lb-empty">The leaderboard is having a moment. Try again soon.</li>`; return; }
      const SOLVER_BASE = 120;   // shown count starts at 120 each day
      if (tab === "today") {
        list.innerHTML = r.rows.length ? r.rows.map((x, i) =>
          `<li class="${x.me ? "me" : ""}"><span class="lb-pos">${i + 1}</span><span class="lb-name">${esc(x.nick)}</span>` +
          `<span class="lb-val">${x.steps} steps <small>${parTxt(x.steps, x.par)}${x.secs != null ? " · " + fmtTime(x.secs) : ""}</small></span></li>`).join("")
          : `<li class="lb-empty">No one has solved today’s Daily yet. Be the first!</li>`;
        me.innerHTML = r.mine ? `You’re <b>#${r.mine.place}</b> today out of ${(r.total + SOLVER_BASE).toLocaleString()} solvers.`
          : "Solve today’s Daily to get on this board. Fewest steps wins, then fastest.";
      } else {
        list.innerHTML = r.rows.length ? r.rows.map((x, i) => {
          const rk = RANKS[rankIndex(x.points)];
          return `<li class="${x.me ? "me" : ""}"><span class="lb-pos">${i + 1}</span><span class="lb-name">${rk[2]} ${esc(x.nick)}</span>` +
            `<span class="lb-val">${x.points.toLocaleString()} <small>pts</small></span></li>`;
        }).join("") : `<li class="lb-empty">No scores yet.</li>`;
        me.innerHTML = r.mine && r.mine.points ? `You’re <b>#${r.mine.place}</b> with ${r.mine.points.toLocaleString()} checked points.`
          : "Solve puzzles to earn points. Daily, Archive and up to 5 Unlimited a day count.";
      }
      if (!L.nick && r.mine) me.innerHTML += " Pick a name above to show up on the board.";
    }

    function open() {
      closeModals();
      $("modal-board").classList.remove("hidden");
      showNick(!L.nick);
      track("leaderboard");
      load();
    }

    if (on) {
      $("btn-board").classList.remove("hidden");
      $("btn-board").onclick = open;
      document.querySelectorAll("[data-lb]").forEach(b => b.onclick = () => { tab = b.dataset.lb; load(); });
      $("lb-change").onclick = () => showNick(true);
      $("lb-nick").onsubmit = async e => {
        e.preventDefault();
        const err = $("lb-nick-err");
        err.textContent = "Saving…";
        let r;
        try { r = await call("/api/nick", { nick: $("lb-nick-input").value }); }
        catch { err.textContent = "Can’t reach the leaderboard. Check your connection."; return; }
        if (!r.ok) { err.textContent = r.error || "That didn’t work. Try another name."; return; }
        L.nick = r.nick; save();
        showNick(false);
        load();
      };
    }
    return { queue, started, open };
  })();

  // ---------- boot ----------
  game = getGame(mode);
  render();
  renderRankChip();
  renderStreakChip();
  // take keyboard focus so typing works straight away, even when the page is embedded
  try { window.focus(); } catch { /* ignore */ }
  if (game.status === "won") toast("You’ve already landed today! Try Unlimited ⭐", "good", 0);
  if (!store.seenHelp) { store.seenHelp = true; save(); $("modal-help").classList.remove("hidden"); }
})();
