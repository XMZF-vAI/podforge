/* 播客工坊 /app — 主链路逻辑 v3
   流式对话（每轮独立思考模块、工具卡默认折叠、可暂停）
   → 提问交互 → 文稿确认（双主持人音色）→ TTS 分段 → 拼接 → 作品库
   多会话：新建/切换/持久化，刷新不丢记录；图片直通多模态模型 */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const stream = $('#stream'), input = $('#input'), sendBtn = $('#sendBtn');
  const stateChip = $('#stateChip'), steps = [...document.querySelectorAll('#steps li')];
  const draftCard = $('#draftCard'), draftView = $('#draftView'), voicePickers = $('#voicePickers');
  const audioCard = $('#audioCard'), ttsProgress = $('#ttsProgress'), ttsStatus = $('#ttsStatus');
  const player = $('#player'), audio = $('#audio'), downloadBtn = $('#downloadBtn');
  const refsEl = $('#refs'), fileInput = $('#fileInput'), snackEl = $('#snack');
  const sessionPick = $('#sessionPick'), newChatBtn = $('#newChatBtn');
  const paneSide = $('#paneSide'), panelBtn = $('#panelBtn'), sheetBackdrop = $('#sheetBackdrop');
  const isMobile = () => matchMedia('(max-width: 700px)').matches;
  function setPanel(open) {
    if (!paneSide) return;
    paneSide.classList.toggle('is-open', !!open);
    if (sheetBackdrop) sheetBackdrop.hidden = !open;
    if (panelBtn) panelBtn.setAttribute('aria-expanded', String(!!open));
  }
  if (panelBtn) panelBtn.onclick = () => setPanel(!paneSide.classList.contains('is-open'));
  if (sheetBackdrop) sheetBackdrop.onclick = () => setPanel(false);

  /* ══════ 每日配额显示 ══════ */
  const quotaBadge = $('#quotaBadge'), quotaLine = $('#quotaLine');
  let quota = null;
  async function refreshQuota() {
    try {
      quota = await authedFetch('/api/quota', { cache: 'no-store' }).then(r => r.ok ? r.json() : null);
      if (!quota) return;
      const pct = Math.min(100, Math.round(quota.tokens / quota.tokenLimit * 100));
      const text = `今日额度：AI ${pct}% · 播客 ${quota.works}/${quota.workLimit}`;
      if (quotaBadge) { quotaBadge.hidden = false; quotaBadge.textContent = text;
        quotaBadge.title = `AI token ${quota.tokens.toLocaleString()} / ${quota.tokenLimit.toLocaleString()}（北京时间 0 点重置）`; }
      if (quotaLine) { quotaLine.hidden = false; quotaLine.textContent = text; }
    } catch {}
  }

  let references = [];      // {name, text} 或 {img: dataURL, name}
  let conversation = [];    // 发给后端的文本历史
  let draft = null;
  let voiceMap = {};
  let busy = false;
  let abortCtrl = null;
  let snackTimer;

  /* ══════ 登录态：localStorage token（完全不依赖 Cookie） ══════ */
  let authToken = null;
  try {
    // 回调 302 落在 /app#t=<JWT>，fragment 不进服务器/Referer
    const m = /^#t=(.+)$/.exec(location.hash || '');
    if (m) {
      authToken = decodeURIComponent(m[1]);
      localStorage.setItem('pf_token', authToken);
      history.replaceState(null, '', '/app');   // 清掉 URL 里的 token
    } else {
      authToken = localStorage.getItem('pf_token');
    }
  } catch {}
  const authedFetch = async (url, opts = {}) => {
    const h = new Headers(opts.headers || {});
    if (authToken) h.set('Authorization', 'Bearer ' + authToken);
    return fetch(url, { ...opts, headers: h });
  };
  async function startLogin() {
    try {
      const r = await fetch('/api/auth/start', { cache: 'no-store' });
      const d = await r.json();
      if (d.url) { location.replace(d.url); return; }
      throw new Error(d.error || '无法生成登录链接');
    } catch (e) {
      document.body.innerHTML = '<div style="min-height:100svh;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:16px;background:#080808;color:#e8e6e3;font-family:system-ui,sans-serif;padding:24px;text-align:center"><h1 style="font-size:20px">暂时无法登录</h1><p style="color:#a8a6a2;font-size:14px">' + String(e.message).replace(/</g,'&lt;') + '</p><button onclick="location.reload()" style="background:#ff7a29;color:#1a0d00;border:0;border-radius:999px;padding:12px 28px;font-weight:600;cursor:pointer">重试</button></div>';
    }
  }

  const md = (s) => { try { return marked.parse(String(s)); } catch { return '<p>' + String(s).replace(/</g, '&lt;') + '</p>'; } };
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function snack(msg) {
    snackEl.textContent = msg; snackEl.classList.add('is-on');
    clearTimeout(snackTimer); snackTimer = setTimeout(() => snackEl.classList.remove('is-on'), 3000);
  }
  function setState(label, kind = '') {
    stateChip.textContent = label;
    stateChip.className = 'chip' + (kind ? ' is-' + kind : '');
  }
  function setStep(name, state) { for (const li of steps) if (li.dataset.step === name) li.className = state; }
  function resetSteps() { for (const li of steps) li.className = ''; }
  function addNode(html, cls) {
    const d = document.createElement('div');
    d.className = 'msg' + (cls && cls !== 'msg' ? ' ' + cls.replace(/^msg\s+/, '') : '');
    d.innerHTML = html;
    stream.appendChild(d);
    autoScroll(true);
    return d;
  }
  /* 智能滚动：仅当用户位于底部附近才跟随；上滑阅读历史时不打扰 */
  function nearBottom() {
    return stream.scrollHeight - stream.scrollTop - stream.clientHeight < 90;
  }
  function autoScroll(force) {
    if (force || nearBottom()) stream.scrollTop = stream.scrollHeight;
  }
  function setBtn() {
    if (busy) { sendBtn.textContent = '暂停'; sendBtn.classList.add('btn--pause'); sendBtn.setAttribute('aria-label', '暂停生成'); }
    else { sendBtn.textContent = '生成播客'; sendBtn.classList.remove('btn--pause'); sendBtn.setAttribute('aria-label', '生成播客'); }
  }

  /* ══════ 音色表（已实测有效） ══════ */
  const VOICES = [
    { id: 'male-qn-qingse',   name: '青年男声' },
    { id: 'male-qn-jingying', name: '精英男声' },
    { id: 'presenter_male',   name: '主持人男声' },
    { id: 'female-shaonv',    name: '少女女声' },
    { id: 'female-tianmei',   name: '甜美女声' },
    { id: 'presenter_female', name: '主持人女声' },
    { id: 'female-yujie',     name: '御姐女声' },
  ];

  /* ══════ 资料上传（文本 + 图片，图片直通多模态模型） ══════ */
  function renderRefs() {
    refsEl.innerHTML = references.map((r, i) => r.img
      ? `<span class="ref-chip ref-chip--img"><img src="${esc(r.img)}" alt="${esc(r.name)}">${esc(r.name)} <button data-i="${i}" aria-label="移除图片">×</button></span>`
      : `<span class="ref-chip">${esc(r.name)} <button data-i="${i}" aria-label="移除">×</button></span>`).join('');
    refsEl.querySelectorAll('button').forEach(b => b.onclick = () => { references.splice(Number(b.dataset.i), 1); renderRefs(); });
  }
  $('#attachBtn').onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const files = [...fileInput.files];
    for (const f of files) {
      if (/^image\//.test(f.type)) {
        const dataUrl = await compressImage(f);
        references.push({ img: dataUrl, name: f.name.slice(0, 16) });
      } else {
        references.push({ name: f.name, text: (await f.text()).slice(0, 12000) });
      }
    }
    renderRefs(); fileInput.value = '';
    snack('资料已加入');
  };
  function compressImage(file) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => {
        const max = 1024;
        const sc = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => rej(new Error('图片读取失败'));
      img.src = URL.createObjectURL(file);
    });
  }

  /* ══════ 多会话持久化：本地缓存 + 服务端跨设备同步 ══════ */
  let sessions = [];
  let curId = null;
  try { sessions = JSON.parse(localStorage.getItem('pf_sessions') || '[]'); } catch { sessions = []; }
  try { curId = localStorage.getItem('pf_cur'); } catch {}
  if (!sessions.find(s => s.id === curId)) curId = null;

  function curSession() { return sessions.find(s => s.id === curId); }
  let syncTimer = null, syncBusy = false, syncPending = false, lastPushed = null;
  function saveSessions() {
    try { localStorage.setItem('pf_sessions', JSON.stringify(sessions.slice(0, 30))); localStorage.setItem('pf_cur', curId || ''); } catch {}
    scheduleSync();
  }
  /* 防抖上传：本地变更 1.2s 后推服务端；失败静默（下次变更重试），不阻塞交互 */
  function scheduleSync() {
    if (!authToken) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(pushSync, 1200);
  }
  async function pushSync() {
    if (!authToken) return;
    if (syncBusy) { syncPending = true; return; }
    syncBusy = true;
    try {
      const payload = sessions.slice(0, 30);
      const json = JSON.stringify({ sessions: payload });
      // 内容未变不写：显著降低 KV 写入量（免费额度 1000 写/天）
      if (json === lastPushed) return;
      const r = await authedFetch('/api/sync', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: json,
      });
      if (r.ok) lastPushed = json;
    } catch {} finally {
      syncBusy = false;
      if (syncPending) { syncPending = false; scheduleSync(); }
    }
  }
  /* 拉取远端并合并：同 id 取 at 更新的一份；本地独有保留；远端独有加入 */
  async function pullSync() {
    if (!authToken) return false;
    try {
      const r = await authedFetch('/api/sync', { cache: 'no-store' });
      if (!r.ok) return false;
      const d = await r.json();
      const remote = Array.isArray(d.sessions) ? d.sessions : [];
      if (!remote.length) { if (sessions.length) scheduleSync(); return false; }
      const byId = new Map(sessions.map(s => [s.id, s]));
      let changed = false;
      for (const rs of remote) {
        if (!rs || !rs.id) continue;
        const local = byId.get(rs.id);
        if (!local || (rs.at || 0) > (local.at || 0)) { byId.set(rs.id, rs); changed = true; }
      }
      if (changed) {
        sessions = [...byId.values()].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 30);
        if (!sessions.find(s => s.id === curId)) curId = sessions[0] ? sessions[0].id : null;
        try { localStorage.setItem('pf_sessions', JSON.stringify(sessions)); localStorage.setItem('pf_cur', curId || ''); } catch {}
        renderSessionPick();
        lastPushed = null; /* 合并后允许再次推送 */
      }
      return changed;
    } catch { return false; }
  }
  function newSession() {
    curId = 's_' + Date.now();
    sessions.push({ id: curId, title: '新对话', at: Date.now(), items: [] });
    saveSessions(); renderSessionPick();
  }
  function touchSession() {
    const s = curSession(); if (!s) return;
    saveSessions(); renderSessionPick(false);
  }
  function pushItem(item) {
    const s = curSession(); if (!s) return;
    s.items.push(item);
    if (item.type === 'user' && s.title === '新对话') s.title = (item.text || '（图片）').slice(0, 18);
    s.at = Date.now();
    touchSession();
  }
  function renderSessionPick(rebuildSelect = true) {
    if (rebuildSelect) {
      sessionPick.innerHTML = sessions.slice().sort((a, b) => b.at - a.at).map(s =>
        `<option value="${esc(s.id)}"${s.id === curId ? ' selected' : ''}>${esc(s.title)}</option>`).join('');
    }
  }
  function loadSession(id) {
    const s = sessions.find(x => x.id === id); if (!s) return;
    curId = id; saveSessions(); renderSessionPick();
    // 清空现场
    stream.innerHTML = ''; conversation = []; draft = null; voiceMap = {};
    draftCard.hidden = true; audioCard.hidden = true; player.hidden = true;
    resetSteps(); setState('已恢复'); setPanel(false);
    for (const it of s.items) renderItem(it);
  }
  function renderItem(it) {
    if (it.type === 'user') {
      const imgs = (it.imgs || []).map(u => `<img class="msg__pic" src="${esc(u)}" alt="附图">`).join('');
      const ph = it.hasImg && !imgs ? '<span class="msg__note">［附图已发送，历史中不保存图片］</span>' : '';
      addNode(`<span class="msg__label">你</span>${esc(it.text || '')}${imgs}${ph}`, 'msg--user');
    } else if (it.type === 'agent') {
      addNode(`<span class="msg__label">Agent</span>${md(it.md || '')}`, 'msg--agent');
    } else if (it.type === 'answer') {
      addNode(`<span class="msg__label">Agent</span>${md(it.md || '')}`, 'msg--agent');
    } else if (it.type === 'draft') {
      renderDraftMsg(it.draft, true);
    } else if (it.type === 'ask') {
      addNode(`<div class="msg msg--ask" style="width:100%"><span class="msg__label">Agent 想先弄清楚</span>${(it.questions || []).map(q => `<p class="ask__q">${esc(q)}</p>`).join('')}${it.answered ? `<p class="ask__answered">你：${esc(it.answered)}</p>` : ''}</div>`, '');
    } else if (it.type === 'paused') {
      addNode('<span class="msg__label">提示</span>已暂停，可继续补充要求。', 'msg--agent');
    }
  }
  function renderDraftMsg(d, silent) {
    const segHtml = d.segments.map(s =>
      `<div class="draft__seg"><small>主持人 ${esc(s.host)} · 第 ${s.id} 段 · ${esc(s.type)} · 停顿 ${s.pause_after}s</small>${esc(s.text)}</div>`).join('');
    addNode(`<span class="msg__label">文字播客稿 · ${esc(d.title)} · ${esc(d.style_note || '')} · 约 ${Math.round((d.est_duration_sec || 0) / 60)} 分钟</span>${segHtml}${d.sources && d.sources.length ? '<p class="draft__sources">来源：' + d.sources.map(u => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>`).join(' · ') + '</p>' : ''}`, 'msg msg--draft');
    if (!silent) { /* 现场渲染时同时更新侧栏由调用方负责 */ }
  }

  newChatBtn.onclick = () => {
    if (busy) { snack('请先暂停当前生成'); return; }
    newSession();
    stream.innerHTML = ''; conversation = []; draft = null; voiceMap = {};
    draftCard.hidden = true; audioCard.hidden = true; player.hidden = true;
    resetSteps(); setState('待开始'); setPanel(false);
    welcome();
    snack('已新建对话');
  };
  sessionPick.onchange = () => {
    if (busy) { snack('请先暂停当前生成'); renderSessionPick(); return; }
    loadSession(sessionPick.value);
  };
  window.addEventListener('beforeunload', saveSessions);

  /* ══════ 流式生成（可暂停） ══════ */
  let thinkEl = null, thinkBody = null, thinkBuf = '', thinkRound = 0, thinkEnded = true;
  let contentEl = null, contentBuf = '', contentIsJson = false;
  let mdTimer = null;
  const throttleMd = (el, html) => { clearTimeout(mdTimer); mdTimer = setTimeout(() => { el.innerHTML = html; }, 80); };
  function resetStreamBubbles() { thinkEl = thinkBody = contentEl = null; thinkBuf = ''; contentBuf = ''; contentIsJson = false; thinkEnded = true; }

  function ensureThink() {
    if (thinkEl && !thinkEnded) return thinkBody;
    thinkRound++; thinkEnded = false; thinkBuf = '';
    thinkEl = document.createElement('details');
    thinkEl.className = 'msg msg--think'; thinkEl.open = true;
    thinkEl.innerHTML = `<summary>思考中 · 第 ${thinkRound} 轮</summary><div class="msg__think-body"></div>`;
    stream.appendChild(thinkEl); thinkBody = thinkEl.querySelector('.msg__think-body');
    return thinkBody;
  }
  function endThink() {
    if (!thinkEl || thinkEnded) return;
    thinkEnded = true; thinkEl.open = false;
    thinkEl.querySelector('summary').textContent = `思考 · 第 ${thinkRound} 轮（${thinkBuf.length} 字）`;
  }
  function ensureContent() {
    if (contentEl) return contentEl;
    contentEl = addNode('', 'msg msg--agent');
    return contentEl;
  }

  async function generate(userText, imgs) {
    if (busy) return;
    busy = true; setBtn();
    abortCtrl = new AbortController();
    draftCard.hidden = true; audioCard.hidden = true; player.hidden = true;
    resetStreamBubbles(); resetSteps(); setState('研究中', 'busy'); setStep('research', 'is-active');

    // 多模态消息
    const hasImg = imgs && imgs.length;
    const contentMsg = hasImg
      ? [{ type: 'text', text: userText || '（看图说话）' }, ...imgs.map(u => ({ type: 'image_url', image_url: { url: u } }))]
      : userText;
    conversation.push({ role: 'user', content: typeof contentMsg === 'string' ? contentMsg : (userText || '（附图）') + '（附图）' });

    const history = conversation.slice(0, -1);

    try {
      const res = await authedFetch('/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: abortCtrl.signal,
        body: JSON.stringify({
          message: contentMsg,
          history: history.map(m => ({ role: m.role, content: m.content })),
          references: references.filter(r => r.text).map(r => `[${r.name}]\n${r.text}`),
        }),
      });
      if (!res.ok || !res.body) { const d = await res.json().catch(() => ({})); throw new Error(d.error || ('HTTP ' + res.status)); }

      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '', finalDraft = null, askQuestions = null, answer = '';

      const handle = (ev) => {
        if (ev.t === 'reasoning') {
          const b = ensureThink();
          thinkBuf += ev.v;
          b.textContent = thinkBuf;
          autoScroll();
        } else if (ev.t === 'reasoning_done') {
          endThink();
        } else if (ev.t === 'tool_start') {
          endThink();
          const label = ev.name === 'web_search' ? '联网搜索 · ' + (ev.args && ev.args.query || '')
            : ev.name === 'web_fetch' ? '读取网页 · ' + (ev.args && ev.args.url || '') : '调用工具 · ' + ev.name;
          addNode(`<span class="tool-running">${esc(label)}</span><span class="spinner"></span>`, 'msg msg--tool');
        } else if (ev.t === 'tool_result') {
          const last = [...stream.querySelectorAll('.msg--tool')].pop();
          if (last) {
            const label = ev.name === 'web_search' ? '搜索结果' : '网页内容';
            last.innerHTML = `<details><summary>${esc(label)} · ${esc(ev.name)} · ${(ev.args && (ev.args.query || ev.args.url)) ? esc(String(ev.args.query || ev.args.url)).slice(0, 60) : ''}</summary><pre>${esc(String(ev.result).slice(0, 500))}</pre></details>`;
          }
        } else if (ev.t === 'content') {
          contentBuf += ev.v;
          const el = ensureContent();
          if (contentBuf.trimStart().startsWith('{')) {
            contentIsJson = true;
            el.innerHTML = `<span class="msg__label">Agent</span>正在撰写播客稿…（已写 ${contentBuf.length} 字）`;
          } else {
            throttleMd(el, `<span class="msg__label">Agent</span>${md(contentBuf)}`);
          }
          autoScroll();
        } else if (ev.t === 'ask') {
          askQuestions = ev.questions;
        } else if (ev.t === 'draft') {
          finalDraft = ev.draft;
        } else if (ev.t === 'answer') {
          answer = ev.answer || '';
        } else if (ev.t === 'usage') {
          refreshQuota();
        } else if (ev.t === 'error') {
          addNode(`<span class="msg__label">错误</span>${esc(ev.error)}${ev.detail ? '<pre>' + esc(JSON.stringify(ev.detail)) + '</pre>' : ''}`, 'msg msg--error');
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, i); buf = buf.slice(i + 2);
          for (const line of frame.split('\n')) {
            if (!line.startsWith('data:')) continue;
            try { handle(JSON.parse(line.slice(5).trim())); } catch {}
          }
        }
      }
      endThink();

      // ── 收尾 ──
      if (finalDraft) {
        draft = finalDraft; voiceMap = {};
        conversation.push({ role: 'assistant', content: JSON.stringify(finalDraft) });
        pushItem({ type: 'user', text: typeof contentMsg === 'string' ? contentMsg : (userText || '（附图）'), hasImg: !!(imgs && imgs.length) });
        pushItem({ type: 'draft', draft: finalDraft });
        setState('待你确认', ''); resetSteps();
        setStep('research', 'is-done'); setStep('draft', 'is-done'); setStep('confirm', 'is-active');
        if (contentEl && contentIsJson) contentEl.innerHTML = '<span class="msg__label">Agent</span>文稿已完成，见下方与右侧确认面板。';
        renderDraft();
      } else if (askQuestions) {
        conversation.push({ role: 'assistant', content: '[向用户提问] ' + askQuestions.join(' / ') });
        setState('等你回答');
        pushItem({ type: 'user', text: typeof contentMsg === 'string' ? contentMsg : (userText || '（附图）'), hasImg: !!(imgs && imgs.length) });
        renderAsk(askQuestions);
      } else if (answer) {
        conversation.push({ role: 'assistant', content: answer });
        setState('就绪');
        pushItem({ type: 'user', text: typeof contentMsg === 'string' ? contentMsg : (userText || '（附图）'), hasImg: !!(imgs && imgs.length) });
        pushItem({ type: 'answer', md: answer });
      } else {
        setState('就绪');
      }
    } catch (e) {
      if (e.name === 'AbortError') {
        endThink();
        setState('已暂停');
        pushItem({ type: 'user', text: typeof contentMsg === 'string' ? contentMsg : (userText || '（附图）'), hasImg: !!(imgs && imgs.length) });
        pushItem({ type: 'paused' });
        addNode('<span class="msg__label">提示</span>已暂停。可以继续补充要求，或点击生成播客重新开始。', 'msg--agent');
      } else {
        addNode(`<span class="msg__label">错误</span>${esc(e.message)}`, 'msg msg--error');
        setState('出错了');
      }
    } finally {
      busy = false; abortCtrl = null; setBtn();
    }
  }

  /* ── 提问 UI ── */
  let curAskNode = null;
  function renderAsk(questions) {
    curAskNode = document.createElement('div');
    curAskNode.className = 'msg msg--ask';
    curAskNode.innerHTML = `<span class="msg__label">Agent 想先弄清楚</span>` +
      questions.map(q => `<p class="ask__q">${esc(q)}</p>`).join('') +
      `<div class="ask__row"><input class="ask__input" type="text" placeholder="回答 Agent（可一次答多条）" aria-label="回答提问"><button class="btn btn--filled ask__go">回答并继续</button></div>`;
    stream.appendChild(curAskNode); curAskNode.scrollIntoView({ block: 'end' });
    const inp = curAskNode.querySelector('.ask__input');
    const go = () => {
      const a = inp.value.trim(); if (!a) { inp.focus(); return; }
      curAskNode.querySelector('.ask__row').innerHTML = `<p class="ask__answered">你：${esc(a)}</p>`;
      pushItem({ type: 'ask', questions, answered: a });
      generate(a);
    };
    curAskNode.querySelector('.ask__go').onclick = go;
    inp.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    inp.focus();
  }

  /* ── 文稿渲染 + 音色选择 ── */
  function pickDefaultVoice(desc) {
    return /女|她|姐|妹|温柔|甜美|活泼/.test(desc || '') ? 'presenter_female' : 'presenter_male';
  }
  function renderDraft() {
    // 每段用 textarea：用户可直接在稿子上改字，确认时生效
    draftView.innerHTML = `<p style="margin:0 0 6px;font-weight:600">${esc(draft.title)}</p>` +
      `<p class="draft__edit-hint">稿子可直接编辑，改动将直接用于配音。</p>` +
      draft.segments.map(s => `<div class="draft__seg"><small>主持人 ${esc(s.host)} · 第 ${s.id} 段 · ${esc(s.type)} · 停顿 ${s.pause_after}s</small><textarea class="seg-edit" data-id="${esc(s.id)}" rows="${Math.max(3, Math.ceil(s.text.length / 28))}" aria-label="第 ${s.id} 段文字">${esc(s.text)}</textarea></div>`).join('');
    voicePickers.innerHTML = draft.hosts.map(h => `
      <div class="voice-row">
        <span class="voice-row__host">主持人 ${esc(h.id)}</span>
        <span class="voice-row__desc" title="${esc(h.desc)}">${esc(h.desc)}</span>
        <select class="voice-row__sel" data-host="${esc(h.id)}" aria-label="主持人 ${esc(h.id)} 的音色">
          ${VOICES.map(v => `<option value="${v.id}">${v.name}</option>`).join('')}
        </select>
      </div>`).join('');
    voicePickers.querySelectorAll('select').forEach(sel => {
      const host = draft.hosts.find(h => h.id === sel.dataset.host);
      sel.value = pickDefaultVoice(host && host.desc);
      voiceMap[sel.dataset.host] = sel.value;
      sel.onchange = () => { voiceMap[sel.dataset.host] = sel.value; };
    });
    draftCard.hidden = false;
    if (isMobile()) setPanel(true);
    snack('文稿已就绪，可直接改字或调整音色后确认');
  }

  /* ── 确认门禁 → TTS（可暂停，主区实时进度） ── */
  let ttsAbort = false;
  $('#confirmBtn').onclick = async () => {
    if (!draft || busy) return;
    // 应用用户在稿子上的手动编辑（直接改字，不经 AI）
    draftView.querySelectorAll('.seg-edit').forEach(t => {
      const seg = draft.segments.find(s => String(s.id) === String(t.dataset.id));
      if (seg && t.value.trim() && t.value.trim() !== seg.text) seg.text = t.value.trim();
    });
    busy = true; setBtn(); $('#confirmBtn').disabled = true;
    setStep('confirm', 'is-done'); setStep('tts', 'is-active');
    setState('合成中', 'busy');
    audioCard.hidden = false; player.hidden = true;
    if (isMobile()) setPanel(true);
    ttsProgress.style.width = '0%'; ttsStatus.textContent = '正在分段合成…';
    // 主区实时进度气泡：用户视线不离对话流也能看到进展
    const live = addNode('<span class="msg__label">音频生成</span><span class="tts-live"><span class="spinner"></span> 正在准备合成…</span>', 'msg--agent');
    const liveText = () => live.querySelector('.tts-live');
    addNode('<span class="msg__label">已确认</span>开始生成音频（此前未产生任何语音合成调用）', 'msg--user');

    const segs = draft.segments;
    const urls = [];
    let failed = 0;
    let quotaStop = false;
    for (let i = 0; i < segs.length; i++) {
      if (ttsAbort || quotaStop) break;
      const who = segs[i].host;
      const line = `正在合成第 ${i + 1} / ${segs.length} 段 · 主持人 ${who} · ${voiceMap[who] || 'male-qn-qingse'}`;
      ttsStatus.textContent = line;
      liveText().innerHTML = `<span class="spinner"></span> ${esc(line)}`;
      autoScroll();
      let ok = false;
      for (let attempt = 0; attempt < 3 && !ok && !ttsAbort && !quotaStop; attempt++) {
        try {
          const r = await authedFetch('/api/tts', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: segs[i].text, pause_after: segs[i].pause_after, voice_id: voiceMap[who] || 'male-qn-qingse' }),
          });
          const d = await r.json();
          if (r.ok && d.audio) { urls.push(d.audio); ok = true; }
          else if (d.code === 'QUOTA_WORK') { quotaStop = true; break; }
          else failed++;
        } catch { failed++; }
        if (!ok && !ttsAbort) await new Promise(res => setTimeout(res, 800 * (attempt + 1)));
      }
      if (!ok && !ttsAbort) urls.push(null);
      ttsProgress.style.width = Math.round(Math.min(i + 1, segs.length) / segs.length * 90) + '%';
    }

    const good = urls.filter(Boolean);
    if (quotaStop) {
      liveText().innerHTML = '今天的播客名额（' + (quota ? quota.workLimit : 8) + ' 个）已用完，明天 0 点重置；已有的作品仍可试听与下载。';
      ttsStatus.textContent = '今日播客名额已用完';
      setState('名额已用完');
      busy = false; setBtn(); $('#confirmBtn').disabled = false;
      snack('今日播客名额已用完');
      return;
    }
    if (ttsAbort && good.length < segs.length) {
      liveText().innerHTML = `已暂停 · 已合成 ${good.length} / ${segs.length} 段。可点「确认，生成音频」继续合成剩余段落，或继续对话修改稿子。`;
      ttsStatus.textContent = `已暂停（${good.length}/${segs.length}）`;
      setState('已暂停');
      busy = false; setBtn(); $('#confirmBtn').disabled = false;
      snack('音频生成已暂停');
      return;
    }
    if (!good.length) {
      liveText().innerHTML = `全部 ${segs.length} 段合成失败，请重试`;
      ttsStatus.textContent = `全部 ${segs.length} 段合成失败，请重试`;
      setState('合成失败'); busy = false; setBtn(); $('#confirmBtn').disabled = false;
      snack('合成失败，请稍后重试'); return;
    }

    ttsStatus.textContent = '正在拼接为完整音频…';
    liveText().innerHTML = `<span class="spinner"></span> 正在拼接为完整音频…`;
    autoScroll();
    try {
      const blob = await concatenateMp3s(good);
      const url = URL.createObjectURL(blob);
      audio.src = url; downloadBtn.href = url;
      downloadBtn.download = (draft.title || 'podcast').replace(/[\\/:*?"<>|]/g, '') + '.mp3';
      player.hidden = false;
      ttsProgress.style.width = '100%';
      const missing = urls.includes(null) ? ` · ${urls.length - good.length} 段缺失` : '';
      ttsStatus.textContent = `完成 · ${good.length} 段${missing}`;
      liveText().innerHTML = `完成 · 共 ${good.length} 段，已存入作品库，右侧播放器可试听与下载`;
      setState('已完成', 'done'); setStep('tts', 'is-done');
      addNode('<span class="msg__label">完成</span>音频已生成。<strong>请尽快下载保存</strong>：云端音频默认只保留 7 天，到期后作品记录仍在，但音频会自动删除，届时无法试听与下载。', 'msg--agent');
      try {
        const meta = {
          id: 'ep_' + Date.now(),
          title: draft.title || '未命名播客',
          date: new Date().toLocaleString('zh-CN'),
          segCount: good.length,
          hosts: draft.hosts.map(h => h.id).join(' & '),
        };
        await idbPut({ ...meta, mp3: blob, draft });
        const synced = await pushWork(blob, meta);
        const note = document.getElementById('savedNote');
        if (note) note.textContent = synced.ok ? '已同步云端（保留 7 天，请尽快下载）' : '已存入本机作品库（云端同步失败，稍后可重试）';
      } catch {}
    } catch (e) {
      ttsStatus.textContent = '拼接失败，已载入第一段';
      liveText().innerHTML = `拼接未完成（${esc(e.message)}），已载入第一段`;
      audio.src = good[0]; downloadBtn.href = good[0]; player.hidden = false;
      setState('部分完成');
    }
    busy = false; setBtn(); $('#confirmBtn').disabled = false;
  };

  $('#rejectBtn').onclick = () => {
    draftCard.hidden = true; resetSteps(); setState('待修改');
    addNode('<span class="msg__label">已驳回</span>小改动：直接在右侧稿子里编辑文字，改完点「确认，生成音频」；大改动：在下方输入修改意见发给我，我会改稿（小改不再重新联网）。', 'msg--agent');
    pushItem({ type: 'paused' });
    input.focus();
  };

  async function concatenateMp3s(urls) {
    const buffers = await Promise.all(urls.map(async u => {
      const r = await fetch(u);
      if (!r.ok) throw new Error('音频下载失败');
      return new Uint8Array(await r.arrayBuffer());
    }));
    let total = 0; for (const b of buffers) total += b.length;
    const out = new Uint8Array(total);
    let off = 0; for (const b of buffers) { out.set(b, off); off += b.length; }
    return new Blob([out], { type: 'audio/mpeg' });
  }

  /* ── 视图切换 ── */
  document.querySelectorAll('.rail__item[data-view]').forEach(btn => btn.onclick = () => {
    document.querySelectorAll('.rail__item').forEach(b => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    const v = btn.dataset.view;
    $('#viewCreate').hidden = v !== 'create';
    $('#viewLibrary').hidden = v !== 'library';
    if (v === 'library') renderLibrary();
  });

  /* ── 作品库 ── */
  const dbp = new Promise((res, rej) => {
    const r = indexedDB.open('podforge', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('episodes', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  async function idbPut(ep) { const db = await dbp; return new Promise((res, rej) => { const tx = db.transaction('episodes', 'readwrite'); tx.objectStore('episodes').put(ep); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
  async function idbAll() { const db = await dbp; return new Promise((res, rej) => { const rq = db.transaction('episodes').objectStore('episodes').getAll(); rq.onsuccess = () => res(rq.result || []); rq.onerror = () => rej(rq.error); }); }
  async function idbDel(id) { const db = await dbp; return new Promise((res, rej) => { const tx = db.transaction('episodes', 'readwrite'); tx.objectStore('episodes').delete(id); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
  let libAudioUrl = null;

  /* 上传作品音频到云端（失败不影响本地播放） */
  async function pushWork(blob, meta) {
    try {
      const q = new URLSearchParams({ id: meta.id, title: meta.title, segCount: String(meta.segCount || 0), hosts: meta.hosts || '' });
      const r = await authedFetch('/api/works?' + q.toString(), {
        method: 'POST', headers: { 'Content-Type': 'audio/mpeg' }, body: blob,
      });
      if (!r.ok) return { ok: false };
      const d = await r.json().catch(() => ({}));
      return { ok: true, expiresAt: d.expiresAt, ttlDays: d.ttlDays };
    } catch { return { ok: false }; }
  }
  async function fetchRemoteWorks() {
    try {
      const r = await authedFetch('/api/works', { cache: 'no-store' });
      if (!r.ok) return { works: [], ttlDays: 7 };
      const d = await r.json();
      return { works: Array.isArray(d.works) ? d.works : [], ttlDays: d.ttlDays || 7 };
    } catch { return { works: [], ttlDays: 7 }; }
  }
  /* 取音频：本机有就用本机 blob，否则鉴权从云端拉；云端已删则抛出带 code 的错误 */
  async function audioBlobFor(id, list) {
    const local = list.find(e => e.id === id);
    if (local && local.mp3) return local.mp3;
    const r = await authedFetch('/api/work-audio?id=' + encodeURIComponent(id), { cache: 'no-store' });
    if (r.status === 410) { const e = new Error('该作品的云端音频已被删除，无法试听或下载'); e.code = 'WORK_DELETED'; throw e; }
    if (!r.ok) throw new Error('云端音频读取失败');
    return await r.blob();
  }

  async function renderLibrary() {
    let local = [];
    try { local = await idbAll(); } catch {}
    const { works: remote, ttlDays } = await fetchRemoteWorks();
    const byId = new Map();
    for (const e of local) byId.set(e.id, { ...e, local: true });
    for (const w of remote) {
      const cur = byId.get(w.id);
      if (cur) { cur.cloud = true; cur.deleted = !!w.deleted; cur.expiresAt = w.expiresAt; if (!cur.date) cur.date = w.date; }
      else byId.set(w.id, { ...w, cloud: true, local: false, deleted: !!w.deleted });
    }
    const list = [...byId.values()].sort((a, b) => String(b.id).localeCompare(String(a.id)));
    const canGet = (e) => !!(e.mp3 || (e.cloud && !e.deleted));
    $('#libraryList').innerHTML = list.length
      ? list.map(e => {
          const dead = !canGet(e);
          const exp = e.expiresAt ? new Date(e.expiresAt) : null;
          const expText = exp ? ` · 云端保留至 ${exp.toLocaleDateString('zh-CN')}` : '';
          return `
        <div class="lib-item${dead ? ' is-dead' : ''}">
          <div class="lib-item__info">
            <h3>${esc(e.title)}</h3>
            <p>${e.hosts || 'A'} · ${e.segCount || 0} 段 · ${esc(e.date || '')}${e.deleted ? ` · <span class="lib-dead">云端音频已被删除</span>` : (e.cloud ? ` · 已同步云端${expText}` : '')}${e.local && e.deleted ? ' · 本机副本仍可播放' : ''}</p>
          </div>
          <div class="lib-item__actions">
            <button class="btn btn--tonal" data-play="${esc(e.id)}"${dead ? ' disabled' : ''}>试听</button>
            <button class="btn btn--tonal" data-dl="${esc(e.id)}"${dead ? ' disabled' : ''}>下载</button>
            <button class="btn btn--quiet-danger" data-del="${esc(e.id)}">删除记录</button>
          </div>
        </div>`;
        }).join('')
      : '<p class="library__empty">还没有作品。去「创作」做一期播客吧。</p>';

    const find = (id) => list.find(x => x.id === id);
    const deadNotice = () => snack('该作品的云端音频已被删除（到期自动清理），无法试听或下载');
    $('#libraryList').querySelectorAll('[data-play]').forEach(b => b.onclick = async () => {
      const id = b.dataset.play;
      const item = find(id);
      if (!item || !canGet(item)) { deadNotice(); return; }
      b.disabled = true; b.textContent = '加载中…';
      try {
        const blob = await audioBlobFor(id, list);
        if (libAudioUrl) URL.revokeObjectURL(libAudioUrl);
        libAudioUrl = URL.createObjectURL(blob);
        new Audio(libAudioUrl).play();
        b.textContent = '播放中…';
      } catch (e) {
        b.textContent = '无法播放';
        snack(e.code === 'WORK_DELETED' ? '该作品的云端音频已被删除，无法试听或下载' : '读取失败，请稍后重试');
      }
      setTimeout(() => { b.textContent = '试听'; b.disabled = !canGet(find(id) || {}); }, 2500);
    });
    $('#libraryList').querySelectorAll('[data-dl]').forEach(b => b.onclick = async () => {
      const id = b.dataset.dl;
      const item = find(id);
      if (!item || !canGet(item)) { deadNotice(); return; }
      b.disabled = true; b.textContent = '准备中…';
      try {
        const blob = await audioBlobFor(id, list);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = ((find(id) || {}).title || 'podcast') + '.mp3';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        b.textContent = '已开始下载';
      } catch (e) {
        b.textContent = '无法下载';
        snack(e.code === 'WORK_DELETED' ? '该作品的云端音频已被删除，无法试听或下载' : '下载失败，请稍后重试');
      }
      setTimeout(() => { b.textContent = '下载'; b.disabled = !canGet(find(id) || {}); }, 2000);
    });
    $('#libraryList').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      const id = b.dataset.del;
      await idbDel(id).catch(() => {});
      await authedFetch('/api/works?id=' + encodeURIComponent(id), { method: 'DELETE' }).catch(() => {});
      renderLibrary();
    });
  }

  /* ── 发送按钮：生成 / 暂停（对话流与音频合成两个阶段都可中断） ── */
  sendBtn.onclick = () => {
    if (busy && abortCtrl) { abortCtrl.abort(); return; }
    if (busy) { ttsAbort = true; snack('正在暂停音频生成…'); return; }
    const t = input.value.trim();
    const imgs = references.filter(r => r.img).map(r => r.img);
    if (!t && !imgs.length) { snack('先说说你想做什么播客'); input.focus(); return; }
    input.value = '';
    // 图片消息展示后即从资料区移除
    references = references.filter(r => !r.img);
    renderRefs();
    const textShown = t || '（看图说播客）';
    const imgsHtml = imgs.map(u => `<img class="msg__pic" src="${esc(u)}" alt="附图">`).join('');
    addNode(`<span class="msg__label">你</span>${esc(textShown)}${imgsHtml}`, 'msg--user');
    generate(t, imgs);
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!busy) sendBtn.onclick(); }
  };

  /* ── 启动：无 token 直接去登录（一次性跳转，无 Cookie、无中转页、无循环） ── */
  function welcome() {
    addNode('<span class="msg__label">播客工坊</span>你好，说说你想做的播客——主题、风格、时长、给谁听，单人口播还是双主持对谈。可以直接附图片。信息不够时我会先问你几个问题；我也会联网研究。文稿写好后等你确认才配音。', 'msg--agent');
  }
  if (!authToken) {
    // 直接发起登录：/api/auth/start 返回热土 URL，location.replace 一次跳转
    startLogin();
  } else {
    authedFetch('/api/me').then(r => r.json()).then(async (d) => {
      if (!d.loggedIn) {
        try { localStorage.removeItem('pf_token'); } catch {}
        startLogin();
        return;
      }
      $('#userName').textContent = (d.name || '我').slice(0, 2);
      // 先拉取云端会话并合并，再渲染（换设备后能直接看到历史）
      await pullSync();
      if (!curId) { newSession(); welcome(); }
      else {
        const s = curSession();
        if (!s || !s.items.length) welcome();
        else loadSession(curId);
        renderSessionPick();
      }
      setBtn();
      refreshQuota();
    }).catch(() => startLogin());
  }
})();
