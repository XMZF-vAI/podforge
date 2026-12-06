/* ═══════════════════════════════════════════════════════════
   播客工坊 PodForge — 落地页动效
   概念「声波锻造 Sonic Forge」：
   - Hero：一条会呼吸的活声波（输入驱动 + 环境动效并存）
   - How：三段波形随滚动，从散点 → 线条 → 平滑成品（锻造的隐喻）
   - Player：试听波形随播放进度点亮
   纯 Canvas2D + rAF，无依赖。reduced-motion 与后台标签页均有兜底。
   ═══════════════════════════════════════════════════════════ */
(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ACCENT = '#ff7a29';
  const DPR = Math.min(devicePixelRatio || 1, 2);

  /* 通用：把 canvas 尺寸对齐 CSS 盒，返回 ctx 与逻辑宽高 */
  function fit(canvas) {
    const r = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    canvas.width = w * DPR;
    canvas.height = h * DPR;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    return { ctx, w, h };
  }

  /* ── 伪随机（可复现的波形轮廓） ─────────────────────── */
  function hash(n) { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }

  /* ══════════ HERO 声波 ══════════ */
  function heroWave() {
    const canvas = document.getElementById('waveCanvas');
    if (!canvas) return;
    let size = fit(canvas);
    let t = 0, mx = 0.68, my = 0.5, tx = 0.68, ty = 0.5;
    // 指针驱动（输入），环境呼吸不依赖指针（环境）——两者并存
    canvas.parentElement.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      tx = (e.clientX - r.left) / r.width;
      ty = (e.clientY - r.top) / r.height;
    });
    // 入场后轻微跟随；mx/my 用作波形能量重心
    function frame() {
      mx += (tx - mx) * 0.06;
      my += (ty - my) * 0.06;
      const { ctx, w, h } = size;
      ctx.clearRect(0, 0, w, h);
      const bars = Math.min(120, Math.floor(w / 9));
      const mid = h * (0.55 + (my - 0.5) * 0.08);
      for (let i = 0; i < bars; i++) {
        const p = i / bars;
        // 能量：中心强、两端弱，叠加指针位置的影响
        const focus = Math.exp(-Math.pow((p - mx) * 2.2, 2));
        const shape = 0.28 + 0.72 * Math.abs(Math.sin(p * 6.5 + t * 0.6)) * focus;
        const breathe = 0.6 + 0.4 * Math.sin(t * 1.2 + p * 10);
        const amp = (h * 0.30) * shape * breathe + 6;
        const x = (i + 0.5) * (w / bars);
        const alpha = 0.05 + 0.5 * focus;
        ctx.strokeStyle = `rgba(255,122,41,${alpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(1.2, w / bars - 3);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x, mid - amp);
        ctx.lineTo(x, mid + amp);
        ctx.stroke();
      }
      t += 0.016;
      rafId = requestAnimationFrame(frame);
    }
    let rafId;
    if (reduced) {
      // 静帧：画一条完整波形，不跑循环
      renderStill();
    } else {
      rafId = requestAnimationFrame(frame);
    }
    function renderStill() {
      const { ctx, w, h } = size;
      ctx.clearRect(0, 0, w, h);
      const bars = Math.min(120, Math.floor(w / 9));
      const mid = h * 0.55;
      for (let i = 0; i < bars; i++) {
        const p = i / bars;
        const amp = h * 0.24 * Math.abs(Math.sin(p * 6.5)) + 4;
        const x = (i + 0.5) * (w / bars);
        ctx.strokeStyle = 'rgba(255,122,41,0.32)';
        ctx.lineWidth = Math.max(1.2, w / bars - 3);
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, mid - amp); ctx.lineTo(x, mid + amp); ctx.stroke();
      }
    }
    addEventListener('resize', () => { size = fit(canvas); if (reduced) renderStill(); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { cancelAnimationFrame(rafId); }
      else if (!reduced) { rafId = requestAnimationFrame(frame); }
    });
  }

  /* ══════════ HOW 三段波形（滚动进度 → 锻造形态） ══════════ */
  function howWaves() {
    const canvases = [...document.querySelectorAll('.how__wave')];
    if (!canvases.length) return;
    const states = canvases.map(() => ({ size: null, progress: 0 }));
    function measure() { states.forEach((s, i) => { s.size = fit(canvases[i]); }); }
    measure();

    // 用 IntersectionObserver 求每个 canvas 在视口里的可见比例 → 驱动形态
    function draw(i, prog) {
      const s = states[i]; if (!s.size) return;
      const { ctx, w, h } = s.size;
      ctx.clearRect(0, 0, w, h);
      const mid = h / 2;
      const mode = canvases[i].dataset.wave;
      const N = Math.max(24, Math.floor(w / 6));
      ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      for (let k = 0; k < N; k++) {
        const p = k / N;
        const seed = hash(k + i * 100);
        let amp;
        if (mode === 'scatter') {
          // 研究：散乱的资料点，随进入视口逐渐聚拢
          amp = (h * 0.36) * seed * (1 - prog * 0.5);
        } else if (mode === 'lines') {
          // 文稿：规整但有棱角的线条
          amp = (h * 0.30) * Math.abs(Math.sin(p * 14 + seed)) * (0.4 + prog * 0.6);
        } else {
          // 成品：平滑连贯的声波
          amp = (h * 0.32) * Math.abs(Math.sin(p * 5.5 + 0.6)) * (0.5 + prog * 0.5);
        }
        if (amp < 1) continue;
        const x = (k + 0.5) * (w / N);
        ctx.globalAlpha = 0.35 + prog * 0.5;
        ctx.beginPath(); ctx.moveTo(x, mid - amp); ctx.lineTo(x, mid + amp); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // 初值
    states.forEach((_, i) => draw(i, reduced ? 1 : 0));
    if (reduced) return;

    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        const i = canvases.indexOf(e.target);
        if (i < 0) return;
        states[i].progress = Math.min(1, Math.max(0, e.intersectionRatio));
        draw(i, states[i].progress);
      });
    }, { threshold: [0, 0.15, 0.35, 0.55, 0.75, 1] });
    canvases.forEach((c) => io.observe(c));
    addEventListener('resize', () => { measure(); states.forEach((_, i) => draw(i, states[i].progress)); });
  }

  /* ══════════ PLAYER：波形随播放进度点亮 ══════════ */
  function player() {
    const canvas = document.getElementById('playerWave');
    const btn = document.getElementById('playBtn');
    const curEl = document.getElementById('cur');
    const durEl = document.getElementById('dur');
    if (!canvas || !btn) return;
    let size = fit(canvas);
    let playing = false, played = 0;               // played: 0..1
    const DUR = 22;                                // 示例时长（秒，与 sample.mp3 一致）
    const bars = 96;
    const heights = Array.from({ length: bars }, (_, k) => 0.15 + 0.85 * Math.abs(hash(k * 3.7)));

    // 用真实合成的示例音频（MiniMax TTS 产出）；文件缺失时降级为纯视觉演示
    const audio = new Audio('/assets/sample.mp3');
    audio.preload = 'metadata';
    let hasAudio = false;
    audio.addEventListener('loadedmetadata', () => { hasAudio = true; durEl.textContent = fmt(audio.duration); });
    audio.addEventListener('error', () => { hasAudio = false; });
    audio.addEventListener('timeupdate', () => { if (audio.duration) played = audio.currentTime / audio.duration; curEl.textContent = fmt(audio.currentTime); draw(); });
    audio.addEventListener('ended', () => { setPlaying(false); played = 0; curEl.textContent = fmt(0); draw(); });
    durEl.textContent = fmt(DUR);

    function fmt(s) { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
    function draw() {
      const { ctx, w, h } = size;
      ctx.clearRect(0, 0, w, h);
      const mid = h / 2, step = w / bars;
      for (let k = 0; k < bars; k++) {
        const p = k / bars;
        const x = (k + 0.5) * step;
        const amp = (h * 0.42) * heights[k];
        const on = p <= played;
        ctx.strokeStyle = on ? ACCENT : 'rgba(240,240,240,0.22)';
        ctx.lineWidth = Math.max(1.5, step - 2.5);
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, mid - amp); ctx.lineTo(x, mid + amp); ctx.stroke();
      }
      // 播放头
      if (played > 0) {
        const x = played * w;
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
    }
    draw();

    function setPlaying(on) {
      playing = on;
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', on ? '暂停示例' : '播放示例');
      btn.querySelector('.icon-play').hidden = on;
      btn.querySelector('.player__icon-pause').hidden = !on;
      if (hasAudio) { if (on) audio.play().catch(() => {}); else audio.pause(); }
    }
    btn.addEventListener('click', () => setPlaying(!playing));

    // 无真实音频时的纯视觉推进（让波形会走，仍是可用的演示）
    let last = performance.now();
    function tick(now) {
      const dt = (now - last) / 1000; last = now;
      if (playing && !hasAudio) {
        played += dt / DUR;
        if (played >= 1) { played = 0; setPlaying(false); }
        curEl.textContent = fmt(played * DUR);
        draw();
      }
      requestAnimationFrame(tick);
    }
    if (!reduced) requestAnimationFrame(tick);
    addEventListener('resize', () => { size = fit(canvas); draw(); });
  }

  /* ══════════ 入场（只给 hero 三两个真需要到达的元素，非全页 fade-up） ══════════ */
  function intro() {
    if (reduced) return;
    const items = [
      ['.hero .eyebrow', 0],
      ['.hero__title .line:nth-child(1)', 80],
      ['.hero__title .line:nth-child(2)', 160],
      ['.hero__title .line:nth-child(3)', 240],
      ['.hero__sub', 340],
      ['.hero__cta', 440],
    ];
    items.forEach(([sel, delay]) => {
      const el = document.querySelector(sel); if (!el) return;
      el.animate(
        [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 620, delay, easing: 'cubic-bezier(.22,.61,.36,1)', fill: 'backwards' }
      );
    });
  }

  /* ── 页脚年份 ───────────────────────────────────────── */
  const y = document.getElementById('year'); if (y) y.textContent = new Date().getFullYear();

  /* ── 启动 ───────────────────────────────────────────── */
  heroWave();
  howWaves();
  player();
  intro();
})();
