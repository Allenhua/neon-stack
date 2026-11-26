/* 霓虹叠塔 Neon Stack — 单指街机原型
 * 一次点击落一块，越叠越高；偏移过多即结束。
 * 无外部资源，纯 Canvas，竖屏。 */
(() => {
  'use strict';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  let W = 0, H = 0, DPR = 1;

  const BH = 26;          // 方块高度
  const BW_BASE = 168;    // 起始方块宽度
  const BASE_MARGIN = 78; // 底座离屏底距离
  const PERFECT_EPS = 4;  // 判定“完美”的像素容差
  const BEST_KEY = 'neonstack.best';

  const S = {
    mode: 'ready',        // ready | playing | over
    stack: [],            // {x, w, y, hue}
    cur: null,            // {x, w, dir, speed, hue}
    topY: BH,             // 塔顶世界坐标
    camY: -BASE_MARGIN,
    camTarget: -BASE_MARGIN,
    score: 0,
    best: 0,
    combo: 0,
    particles: [],
    debris: [],
    pops: [],             // 飘字
    shake: 0,
    flash: 0,
    hueShift: 0,
    overAt: 0,
    muted: false
  };

  try { S.best = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0; } catch (e) { S.best = 0; }
  try { S.muted = localStorage.getItem('neonstack.muted') === '1'; } catch (e) {}

  /* ---------- 尺寸 ---------- */
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 120));

  /* ---------- 音效（WebAudio，无外部资源） ---------- */
  let actx = null;
  function blip(freq, dur, type, gain) {
    if (S.muted) return;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      const t = actx.currentTime;
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = type || 'triangle';
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain || 0.09, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 0.12));
      o.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + (dur || 0.12) + 0.02);
    } catch (e) { /* 静默失败 */ }
  }

  /* ---------- 工具 ---------- */
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;

  function hueAt(n) { return (188 + n * 4.5) % 360; }

  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    if (c.roundRect) { c.beginPath(); c.roundRect(x, y, w, h, r); return; }
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  /* 世界坐标 -> 屏幕坐标（y 轴向上为世界正方向） */
  const screenY = (worldY) => H - worldY + S.camY;

  /* ---------- 局内生命周期 ---------- */
  function reset() {
    S.stack = [];
    S.particles = [];
    S.debris = [];
    S.pops = [];
    S.combo = 0;
    S.score = 0;
    S.shake = 0;
    S.flash = 0;
    S.hueShift = 0;

    const w = Math.min(BW_BASE, W * 0.52);
    const x = (W - w) / 2;
    S.stack.push({ x, w, y: 0, hue: hueAt(0) });
    S.topY = BH;
    S.camY = -BASE_MARGIN;
    S.camTarget = -BASE_MARGIN;
    spawnCur();
  }

  function spawnCur() {
    const top = S.stack[S.stack.length - 1];
    const n = S.stack.length;
    const speed = Math.min(150 + n * 11, 460);
    const fromLeft = Math.random() < 0.5;
    S.cur = {
      x: fromLeft ? 0 : W - top.w,
      w: top.w,
      dir: fromLeft ? 1 : -1,
      speed,
      hue: hueAt(n)
    };
  }

  function startGame() {
    reset();
    S.mode = 'playing';
    blip(520, 0.1, 'sine', 0.05);
  }

  function addParticles(x, worldY, n, hue, power) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (0.4 + Math.random()) * (power || 90);
      S.particles.push({
        x, y: worldY,
        vx: Math.cos(a) * sp,
        vy: Math.abs(Math.sin(a)) * sp + 40,
        life: 0.45 + Math.random() * 0.35,
        t: 0,
        hue,
        r: 1.5 + Math.random() * 2.2
      });
    }
  }

  function addPop(worldX, worldY, text, hue) {
    S.pops.push({ x: worldX, y: worldY, text, hue, t: 0, life: 0.9 });
  }

  function drop() {
    const top = S.stack[S.stack.length - 1];
    const cur = S.cur;
    const left = Math.max(top.x, cur.x);
    const right = Math.min(top.x + top.w, cur.x + cur.w);
    const ow = right - left;
    const off = cur.x - top.x;
    const perfect = Math.abs(off) <= PERFECT_EPS;

    if (ow <= 2) return gameOver();

    const n = S.stack.length;
    let nb;
    if (perfect) {
      S.combo++;
      const grow = Math.min(top.w + 6, Math.min(BW_BASE, W * 0.52));
      nb = { x: top.x, w: Math.max(top.w, grow), y: S.topY, hue: hueAt(n) };
      S.score += 1 + Math.min(S.combo, 5);
      S.flash = 0.5;
      addParticles(cur.x + cur.w / 2, S.topY + BH, 18, cur.hue, 140);
      addPop(cur.x + cur.w / 2, S.topY + BH * 2.6, S.combo > 1 ? 'PERFECT x' + S.combo : 'PERFECT', 55);
      blip(660 + Math.min(S.combo, 6) * 70, 0.11, 'sine', 0.075);
    } else {
      S.combo = 0;
      nb = { x: left, w: ow, y: S.topY, hue: hueAt(n) };
      S.score += 1;
      // 被切掉的部分掉下去
      const cutW = cur.w - ow;
      const cutX = off > 0 ? right : cur.x;
      S.debris.push({
        x: cutX, y: S.topY, w: cutW, h: BH, hue: cur.hue,
        vy: 40, vx: off > 0 ? 60 : -60, rot: 0, vr: (off > 0 ? 1 : -1) * (1.5 + Math.random())
      });
      addParticles(left + ow / 2, S.topY, 8, cur.hue, 70);
      S.shake = Math.min(S.shake + 3, 8);
      blip(300, 0.08, 'square', 0.05);
    }

    S.stack.push(nb);
    S.topY += BH;
    spawnCur();
  }

  function gameOver() {
    S.mode = 'over';
    S.overAt = performance.now();
    S.shake = 14;
    S.combo = 0;
    if (S.cur) {
      S.debris.push({
        x: S.cur.x, y: S.topY, w: S.cur.w, h: BH, hue: S.cur.hue,
        vy: 30, vx: (Math.random() - 0.5) * 120, rot: 0, vr: (Math.random() - 0.5) * 6
      });
    }
    addParticles(S.cur ? S.cur.x + S.cur.w / 2 : W / 2, S.topY, 26, 350, 190);
    if (S.score > S.best) {
      S.best = S.score;
      try { localStorage.setItem(BEST_KEY, String(S.best)); } catch (e) {}
    }
    blip(180, 0.35, 'sawtooth', 0.07);
  }

  /* ---------- 输入 ---------- */
  function onTap(e) {
    if (e && e.cancelable) e.preventDefault();
    if (S.mode === 'ready') return startGame();
    if (S.mode === 'over') {
      if (performance.now() - S.overAt < 420) return;
      return startGame();
    }
    drop();
  }

  canvas.addEventListener('pointerdown', onTap, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'ArrowDown' || e.code === 'Enter') {
      e.preventDefault();
      onTap();
    }
    if (e.code === 'KeyM') {
      S.muted = !S.muted;
      try { localStorage.setItem('neonstack.muted', S.muted ? '1' : '0'); } catch (err) {}
    }
  });
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  /* ---------- 更新 ---------- */
  function update(dt) {
    S.hueShift += dt * 12;
    S.shake = Math.max(0, S.shake - dt * 42);
    S.flash = Math.max(0, S.flash - dt * 2.2);

    if (S.mode === 'playing' && S.cur) {
      const cur = S.cur;
      cur.x += cur.dir * cur.speed * dt;
      if (cur.x <= 0) { cur.x = 0; cur.dir = 1; }
      if (cur.x + cur.w >= W) { cur.x = W - cur.w; cur.dir = -1; }
      S.camTarget = Math.max(-BASE_MARGIN, S.topY - H * 0.62);
    } else {
      S.camTarget = Math.max(-BASE_MARGIN, S.topY - H * 0.62);
    }
    S.camY = lerp(S.camY, S.camTarget, Math.min(1, dt * 9));

    for (let i = S.particles.length - 1; i >= 0; i--) {
      const p = S.particles[i];
      p.t += dt;
      p.vy -= 520 * dt;      // 重力（世界 y 向上为正）
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.t >= p.life) S.particles.splice(i, 1);
    }
    for (let i = S.debris.length - 1; i >= 0; i--) {
      const d = S.debris[i];
      d.vy += 900 * dt;
      d.y -= d.vy * dt;
      d.x += d.vx * dt;
      d.rot += d.vr * dt;
      if (screenY(d.y) > H + 120) S.debris.splice(i, 1);
    }
    for (let i = S.pops.length - 1; i >= 0; i--) {
      const p = S.pops[i];
      p.t += dt;
      if (p.t >= p.life) S.pops.splice(i, 1);
    }
  }

  /* ---------- 绘制 ---------- */
  function drawBackground() {
    const topHue = (205 + S.hueShift * 0.6) % 360;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `hsl(${topHue}, 42%, 6%)`);
    g.addColorStop(0.55, `hsl(${(topHue + 26) % 360}, 45%, 9%)`);
    g.addColorStop(1, `hsl(${(topHue + 52) % 360}, 50%, 12%)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // 微微的网格，增加纵深
    ctx.save();
    ctx.globalAlpha = 0.07;
    ctx.strokeStyle = '#9fe8ff';
    ctx.lineWidth = 1;
    const gridH = 64;
    const off = ((S.camY * 0.35) % gridH + gridH) % gridH;
    for (let y = -gridH + off; y < H + gridH; y += gridH) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    for (let x = 0; x < W; x += gridH) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    ctx.restore();
  }

  function drawBlock(b, alpha) {
    const sy = screenY(b.y);
    if (sy > H + BH * 2 || sy < -BH * 3) return;
    const hue = b.hue;
    ctx.save();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    const grad = ctx.createLinearGradient(b.x, sy - BH, b.x, sy);
    grad.addColorStop(0, `hsl(${hue}, 92%, 68%)`);
    grad.addColorStop(1, `hsl(${(hue + 18) % 360}, 88%, 50%)`);
    ctx.fillStyle = grad;
    ctx.shadowColor = `hsla(${hue}, 100%, 62%, 0.65)`;
    ctx.shadowBlur = 14;
    roundRect(ctx, b.x, sy - BH, b.w, BH, 5);
    ctx.fill();
    ctx.shadowBlur = 0;
    // 顶部高光
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    roundRect(ctx, b.x + 2, sy - BH + 2, Math.max(0, b.w - 4), 3, 1.5);
    ctx.fill();
    ctx.restore();
  }

  function drawTower() {
    for (let i = 0; i < S.stack.length; i++) drawBlock(S.stack[i]);
  }

  function drawCur() {
    if (!S.cur || S.mode === 'over') return;
    const c = S.cur;
    const sy = screenY(S.topY);
    const hue = c.hue;
    ctx.save();
    const grad = ctx.createLinearGradient(c.x, sy - BH, c.x, sy);
    grad.addColorStop(0, `hsl(${hue}, 100%, 74%)`);
    grad.addColorStop(1, `hsl(${(hue + 16) % 360}, 95%, 55%)`);
    ctx.fillStyle = grad;
    ctx.shadowColor = `hsla(${hue}, 100%, 66%, 0.9)`;
    ctx.shadowBlur = 22;
    roundRect(ctx, c.x, sy - BH, c.w, BH, 5);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    roundRect(ctx, c.x + 2, sy - BH + 2, Math.max(0, c.w - 4), 3, 1.5);
    ctx.fill();
    ctx.restore();

    // 落点提示：与下方那块的重叠区
    const top = S.stack[S.stack.length - 1];
    const left = Math.max(top.x, c.x);
    const right = Math.min(top.x + top.w, c.x + c.w);
    if (right - left > 0) {
      ctx.save();
      ctx.globalAlpha = 0.22 + 0.12 * Math.sin(performance.now() / 160);
      ctx.fillStyle = `hsl(${hue}, 100%, 75%)`;
      ctx.fillRect(left, sy, right - left, 2);
      ctx.restore();
    }
  }

  function drawDebris() {
    for (const d of S.debris) {
      const sy = screenY(d.y);
      if (sy > H + 200) continue;
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.translate(d.x + d.w / 2, sy - d.h / 2);
      ctx.rotate(d.rot);
      ctx.fillStyle = `hsl(${d.hue}, 80%, 55%)`;
      roundRect(ctx, -d.w / 2, -d.h / 2, d.w, d.h, 4);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawParticles() {
    for (const p of S.particles) {
      const k = 1 - p.t / p.life;
      const sy = screenY(p.y);
      ctx.save();
      ctx.globalAlpha = Math.max(0, k);
      ctx.fillStyle = `hsl(${p.hue}, 100%, ${62 + 20 * k}%)`;
      ctx.beginPath();
      ctx.arc(p.x, sy, p.r * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawPops() {
    for (const p of S.pops) {
      const k = p.t / p.life;
      const sy = screenY(p.y) - k * 46;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - k * 1.1);
      ctx.font = '700 15px -apple-system, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = `hsl(${p.hue}, 100%, 72%)`;
      ctx.shadowColor = `hsla(${p.hue}, 100%, 65%, 0.8)`;
      ctx.shadowBlur = 12;
      ctx.fillText(p.text, p.x, sy);
      ctx.restore();
    }
  }

  function drawHUD() {
    const pad = 20;
    ctx.save();
    ctx.textAlign = 'left';
    ctx.font = '600 12px -apple-system, "PingFang SC", sans-serif';
    ctx.fillStyle = 'rgba(190, 225, 255, 0.5)';
    ctx.fillText('BEST ' + S.best, pad, pad + 6);

    ctx.textAlign = 'center';
    ctx.font = '800 46px -apple-system, "PingFang SC", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.shadowColor = 'rgba(120, 220, 255, 0.55)';
    ctx.shadowBlur = 20;
    ctx.fillText(String(S.score), W / 2, pad + 46);
    ctx.restore();
  }

  function drawReady() {
    ctx.save();
    ctx.fillStyle = 'rgba(4, 6, 14, 0.55)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#eaf6ff';
    ctx.font = '800 30px -apple-system, "PingFang SC", sans-serif';
    ctx.shadowColor = 'rgba(110, 210, 255, 0.7)';
    ctx.shadowBlur = 26;
    ctx.fillText('霓虹叠塔', W / 2, H * 0.36);
    ctx.shadowBlur = 0;
    ctx.font = '400 15px -apple-system, "PingFang SC", sans-serif';
    ctx.fillStyle = 'rgba(210, 232, 255, 0.72)';
    ctx.fillText('点一下，落一块，别叠歪', W / 2, H * 0.36 + 34);

    const a = 0.55 + 0.45 * Math.sin(performance.now() / 420);
    ctx.globalAlpha = a;
    ctx.font = '700 16px -apple-system, "PingFang SC", sans-serif';
    ctx.fillStyle = '#8fe6ff';
    ctx.fillText('轻触屏幕开始', W / 2, H * 0.62);
    ctx.restore();
  }

  function drawOver() {
    ctx.save();
    ctx.fillStyle = 'rgba(4, 6, 14, 0.66)';
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';

    ctx.fillStyle = 'rgba(220, 236, 255, 0.6)';
    ctx.font = '600 13px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText('本局得分', W / 2, H * 0.34);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 68px -apple-system, "PingFang SC", sans-serif';
    ctx.shadowColor = 'rgba(120, 220, 255, 0.6)';
    ctx.shadowBlur = 26;
    ctx.fillText(String(S.score), W / 2, H * 0.34 + 78);
    ctx.shadowBlur = 0;

    ctx.font = '600 13px -apple-system, "PingFang SC", sans-serif';
    ctx.fillStyle = S.score >= S.best && S.score > 0 ? '#7dffc4' : 'rgba(200, 225, 255, 0.55)';
    ctx.fillText(S.score >= S.best && S.score > 0 ? '新纪录' : '最高 ' + S.best, W / 2, H * 0.34 + 112);

    const a = 0.55 + 0.45 * Math.sin(performance.now() / 420);
    ctx.globalAlpha = a;
    ctx.fillStyle = '#8fe6ff';
    ctx.font = '700 16px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText('点一下再来', W / 2, H * 0.66);
    ctx.restore();
  }

  function draw() {
    ctx.save();
    if (S.shake > 0.4) {
      const s = S.shake;
      ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
    }
    drawBackground();
    drawTower();
    drawDebris();
    drawCur();
    drawParticles();
    drawPops();
    ctx.restore();

    if (S.flash > 0.01) {
      ctx.save();
      ctx.globalAlpha = S.flash * 0.25;
      ctx.fillStyle = '#dffcff';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    drawHUD();
    if (S.mode === 'ready') drawReady();
    if (S.mode === 'over') drawOver();
  }

  /* ---------- 主循环 ---------- */
  let last = 0;
  function frame(t) {
    if (!last) last = t;
    let dt = (t - last) / 1000;
    last = t;
    if (dt > 0.05) dt = 0.05;   // 切后台回来不要暴走
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  document.addEventListener('visibilitychange', () => { last = 0; });

  if (location.hash === '#dev') window.__neon = S;   // 仅本地调试用

  resize();
  reset();
  S.mode = 'ready';
  requestAnimationFrame(frame);
})();
