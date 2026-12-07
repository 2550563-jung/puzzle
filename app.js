(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const MIN = 2, MAX = 10, SIZE = 800;

  /* ───────── 공용 도구 ───────── */
  const fmtTime = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  const svgUrl = (m) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(m.svg());
  function fillSelect(sel, val, min, max) {
    sel.innerHTML = '';
    for (let i = min || MIN; i <= (max || MAX); i++) { const o = document.createElement('option'); o.value = i; o.textContent = i + '조각'; sel.appendChild(o); }
    sel.value = val;
  }
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('sp-records') || '{}'); } catch (e) { return {}; } },
    set(v) { try { localStorage.setItem('sp-records', JSON.stringify(v)); } catch (e) { /* 저장 불가 환경 */ } }
  };
  const recKey = (id, r, c) => id + ':' + c + 'x' + r;

  /* ───────── 퍼즐 판 (솔로·멀티 공용) ───────── */
  class Board {
    constructor(el) { this.el = el; this.tiles = []; this.perm = []; this.rows = 0; this.cols = 0; this.onTap = null; }
    static shuffled(rows, cols) {
      const n = rows * cols, perm = Array.from({ length: n }, (_, i) => i);
      let b = n - 1, last = -1;
      const steps = Math.max(120, n * 40);
      for (let i = 0; i < steps || perm.every((v, k) => v === k); i++) {
        const nb = [], r = Math.floor(b / cols), c = b % cols;
        if (r > 0) nb.push(b - cols); if (r < rows - 1) nb.push(b + cols);
        if (c > 0) nb.push(b - 1); if (c < cols - 1) nb.push(b + 1);
        const cand = nb.filter((p) => p !== last);
        const p = cand[Math.floor(Math.random() * cand.length)];
        perm[b] = perm[p]; perm[p] = n - 1; last = b; b = p;
      }
      return perm;
    }
    build(src, rows, cols, perm) {
      this.rows = rows; this.cols = cols; const n = rows * cols;
      this.el.innerHTML = ''; this.el.classList.remove('solved'); this.tiles = [];
      for (let id = 0; id < n; id++) {
        const el = document.createElement('div');
        el.className = 'tile' + (id === n - 1 ? ' blank' : '');
        el.style.width = (100 / cols) + '%'; el.style.height = (100 / rows) + '%';
        el.style.backgroundImage = 'url("' + src + '")';
        el.style.backgroundSize = (cols * 100) + '% ' + (rows * 100) + '%';
        const tc = id % cols, tr = Math.floor(id / cols);
        el.style.backgroundPosition = (cols > 1 ? tc / (cols - 1) * 100 : 0) + '% ' + (rows > 1 ? tr / (rows - 1) * 100 : 0) + '%';
        const num = document.createElement('span'); num.className = 'num'; num.textContent = id + 1; el.appendChild(num);
        el.dataset.id = id;
        el.addEventListener('pointerdown', (e) => { e.preventDefault(); if (this.onTap) this.onTap(this.perm.indexOf(id)); });
        this.el.appendChild(el); this.tiles[id] = el;
      }
      this.perm = perm ? perm.slice() : Array.from({ length: n }, (_, i) => i);
      this.layout();
    }
    layout() {
      const { rows, cols } = this;
      this.perm.forEach((id, pos) => {
        const el = this.tiles[id];
        el.style.left = (pos % cols) * 100 / cols + '%';
        el.style.top = Math.floor(pos / cols) * 100 / rows + '%';
      });
    }
    blankPos() { return this.perm.indexOf(this.rows * this.cols - 1); }
    canMove(pos) {
      const { cols } = this, b = this.blankPos();
      if (pos < 0 || pos === b || pos >= this.perm.length) return false;
      return Math.floor(pos / cols) === Math.floor(b / cols) || pos % cols === b % cols;
    }
    move(pos) {
      if (!this.canMove(pos)) return false;
      const { cols } = this, n = this.perm.length, b = this.blankPos();
      const step = Math.floor(pos / cols) === Math.floor(b / cols) ? (pos % cols < b % cols ? 1 : -1) : (pos < b ? 1 : -1) * cols;
      for (let p = b; p !== pos; p -= step) this.perm[p] = this.perm[p - step];
      this.perm[pos] = n - 1;
      this.layout();
      return true;
    }
    isSolved() { return this.perm.every((id, i) => id === i); }
    correct() { let c = 0; this.perm.forEach((id, i) => { if (id === i && id !== this.perm.length - 1) c++; }); return c; }
    setNumbers(on) { this.el.classList.toggle('show-num', !!on); }
    setSolved(on) { this.el.classList.toggle('solved', !!on); }
    /* 방향키: 빈칸으로 움직일 조각의 위치 */
    keyPos(key) {
      const { rows, cols } = this, b = this.blankPos(), r = Math.floor(b / cols), c = b % cols;
      if (key === 'ArrowUp' && r < rows - 1) return b + cols;
      if (key === 'ArrowDown' && r > 0) return b - cols;
      if (key === 'ArrowLeft' && c < cols - 1) return b + 1;
      if (key === 'ArrowRight' && c > 0) return b - 1;
      return -1;
    }
  }

  /* ───────── 텍스트 이미지 ───────── */
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16), f = (v) => Math.max(0, Math.min(255, v + amt));
    return 'rgb(' + f(n >> 16) + ',' + f((n >> 8) & 255) + ',' + f(n & 255) + ')';
  }
  function renderText(o) {
    const cv = document.createElement('canvas'); cv.width = cv.height = SIZE;
    const ctx = cv.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, SIZE, SIZE); g.addColorStop(0, shade(o.bg, 40)); g.addColorStop(1, shade(o.bg, -50));
    ctx.fillStyle = g; ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = 'rgba(255,255,255,.10)';
    for (let y = 20; y < SIZE; y += 40) for (let x = ((y / 40) % 2) * 20 + 20; x < SIZE; x += 40) { ctx.beginPath(); ctx.arc(x, y, 6, 0, 6.283); ctx.fill(); }
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 10; ctx.strokeRect(30, 30, SIZE - 60, SIZE - 60);
    if (!o.text.trim()) return cv;
    const lines = o.text.split('\n').map((l) => l.trim() ? l : ' ').slice(0, 8);
    const maxW = SIZE - 160, maxH = SIZE - 160, w0 = o.bold ? '700 ' : '400 ';
    let fs = 360;
    for (; fs > 16; fs -= 4) {
      ctx.font = w0 + fs + 'px ' + o.font;
      if (Math.max.apply(null, lines.map((l) => ctx.measureText(l).width)) <= maxW && lines.length * fs * 1.2 <= maxH) break;
    }
    ctx.font = w0 + fs + 'px ' + o.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = o.fg;
    ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    const lh = fs * 1.2, y0 = SIZE / 2 - (lines.length - 1) * lh / 2;
    lines.forEach((l, i) => ctx.fillText(l, SIZE / 2, y0 + i * lh));
    return cv;
  }
  function squareFromFile(f, size, cb, fail) {
    const url = URL.createObjectURL(f), im = new Image();
    im.onload = () => {
      const cv = document.createElement('canvas'); cv.width = cv.height = size;
      const s = Math.min(im.width, im.height);
      cv.getContext('2d').drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url); cb(cv.toDataURL('image/jpeg', 0.85));
    };
    im.onerror = () => { URL.revokeObjectURL(url); fail(); };
    im.src = url;
  }
  function downscale(canvasOrUrl, size, cb) {
    const draw = (img) => { const cv = document.createElement('canvas'); cv.width = cv.height = size; cv.getContext('2d').drawImage(img, 0, 0, size, size); cb(cv.toDataURL('image/jpeg', 0.8)); };
    if (canvasOrUrl instanceof HTMLCanvasElement) draw(canvasOrUrl);
    else { const im = new Image(); im.onload = () => draw(im); im.src = canvasOrUrl; }
  }

  /* ───────── 화면 전환 ───────── */
  const views = { gallery: $('gallery'), play: $('play'), custom: $('custom'), multi: $('multi') };
  const leaveHooks = [];
  function show(name) {
    Object.keys(views).forEach((k) => { views[k].hidden = k !== name; });
    window.scrollTo(0, 0);
    if (name !== 'play') stopTimer();
    leaveHooks.forEach((fn) => fn(name));
  }
  function goHome() { show('gallery'); renderGrid(); }

  /* ───────── 목록 ───────── */
  let activeTheme = '전체';
  function renderChips() {
    const box = $('chips'); box.innerHTML = '';
    ['전체'].concat(window.THEMES).forEach((t) => {
      const b = document.createElement('button');
      b.className = 'chip' + (t === activeTheme ? ' active' : ''); b.textContent = t;
      b.onclick = () => { activeTheme = t; renderChips(); renderGrid(); };
      box.appendChild(b);
    });
  }
  function renderGrid() {
    const g = $('grid'); g.innerHTML = '';
    const rec = store.get();
    const mk = (cls, html, fn) => { const b = document.createElement('button'); b.className = 'card ' + cls; b.innerHTML = html; b.onclick = fn; g.appendChild(b); };
    mk('custom-card', '<div class="big">👥</div><div class="nm">함께 하기</div><div class="sub">협동 · 경쟁 (최대 5명)</div>', () => window.MP && window.MP.open());
    mk('custom-card alt', '<div class="big">✨</div><div class="nm">커스텀 만들기</div><div class="sub">내 사진 · 글자로 퍼즐</div>', openCustom);
    window.MAPS.filter((m) => activeTheme === '전체' || m.theme === activeTheme).forEach((m) => {
      const r = rec[recKey(m.id, m.size, m.size)];
      mk('', '<img loading="lazy" alt="" src="' + svgUrl(m) + '">' + (r ? '<span class="done">✓ 완료</span>' : '') +
        '<div class="meta"><div class="nm">' + m.id + '. ' + m.name + '</div><div class="sub"><span>' + m.theme + '</span><span>' + m.size + '×' + m.size + '</span></div></div>', () => openMap(m));
    });
    let n = 0; window.MAPS.forEach((m) => { if (Object.keys(rec).some((k) => k.indexOf(m.id + ':') === 0)) n++; });
    $('clear-count').innerHTML = '클리어 <b>' + n + '</b> / ' + window.MAPS.length;
  }

  /* ───────── 솔로 플레이 ───────── */
  const board = new Board($('board'));
  let cur = null, moves = 0, seconds = 0, timer = null, started = false, solved = false;
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
  function startTimer() { if (timer) return; timer = setInterval(() => { seconds++; $('st-time').textContent = fmtTime(seconds); }, 1000); }

  function openMap(m) { cur = { id: m.id, name: m.name, src: svgUrl(m), rows: m.size, cols: m.size, custom: false }; startPlay(); }
  function startPlay() {
    show('play');
    $('play-title').textContent = cur.custom ? '커스텀 퍼즐' : cur.id + '. ' + cur.name;
    fillSelect($('sel-cols'), cur.cols); fillSelect($('sel-rows'), cur.rows);
    $('peek').style.backgroundImage = 'url("' + cur.src + '")';
    $('peek').hidden = true; $('peek-btn').textContent = '👁 원본 보기';
    buildSolo();
  }
  function buildSolo() {
    board.build(cur.src, cur.rows, cur.cols, Board.shuffled(cur.rows, cur.cols));
    board.setNumbers($('show-num').checked);
    $('piece-total').textContent = '총 ' + (cur.rows * cur.cols) + '조각';
    moves = 0; seconds = 0; started = false; solved = false; stopTimer();
    $('win').hidden = true; $('st-moves').textContent = '0'; $('st-time').textContent = '00:00';
    updateBest();
  }
  function updateBest() {
    const r = cur.custom ? null : store.get()[recKey(cur.id, cur.rows, cur.cols)];
    $('st-best').textContent = r ? r.moves + '회 · ' + fmtTime(r.time) : '-';
  }
  function soloMove(pos) {
    if (solved || !board.move(pos)) return;
    moves++; $('st-moves').textContent = moves;
    if (!started) { started = true; startTimer(); }
    if (board.isSolved()) win();
  }
  board.onTap = soloMove;
  function win() {
    solved = true; stopTimer(); board.setSolved(true);
    let msg = moves + '번 만에 ' + fmtTime(seconds) + ' 걸렸어요.';
    if (!cur.custom) {
      const all = store.get(), k = recKey(cur.id, cur.rows, cur.cols), old = all[k];
      if (!old || moves < old.moves || (moves === old.moves && seconds < old.time)) {
        all[k] = { moves, time: seconds }; store.set(all); msg += old ? ' 🏆 최고 기록 갱신!' : ' 🏆 첫 클리어!';
      }
      updateBest();
    }
    $('win-text').textContent = msg;
    setTimeout(() => { if (solved) $('win').hidden = false; }, 650);
  }
  $('shuffle').onclick = buildSolo; $('win-again').onclick = buildSolo;
  $('win-list').onclick = goHome; $('back').onclick = goHome;
  $('show-num').onchange = () => board.setNumbers($('show-num').checked);
  $('peek-btn').onclick = () => { const p = $('peek'); p.hidden = !p.hidden; $('peek-btn').textContent = p.hidden ? '👁 원본 보기' : '🙈 원본 숨기기'; };
  const onSize = () => { cur.cols = +$('sel-cols').value; cur.rows = +$('sel-rows').value; buildSolo(); };
  $('sel-cols').onchange = onSize; $('sel-rows').onchange = onSize;
  document.addEventListener('keydown', (e) => {
    if (views.play.hidden || !cur || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName || '')) return;
    const pos = board.keyPos(e.key);
    if (pos >= 0) { e.preventDefault(); soloMove(pos); }
  });
  $('home-link').onclick = goHome;
  $('home-link').onkeydown = (e) => { if (e.key === 'Enter') goHome(); };

  /* ───────── 커스텀 ───────── */
  const prev = $('preview'), pctx = prev.getContext('2d');
  let customTab = 'image', imgData = null;
  const readText = (p) => ({ text: $(p + 'txt').value, fg: $(p + 'txt-color').value, bg: $(p + 'bg-color').value, font: $(p + 'txt-font').value, bold: $(p + 'txt-bold').checked });

  function openCustom() {
    show('custom');
    if (!$('c-cols').options.length) { fillSelect($('c-cols'), 3); fillSelect($('c-rows'), 3); }
    updateTotal(); refreshPreview();
  }
  const updateTotal = () => { $('c-total').textContent = '총 ' + ($('c-cols').value * $('c-rows').value) + '조각'; };
  $('c-cols').onchange = updateTotal; $('c-rows').onchange = updateTotal; $('custom-back').onclick = goHome;
  document.querySelectorAll('.tab').forEach((t) => {
    t.onclick = () => {
      customTab = t.dataset.tab;
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      $('tab-image').hidden = customTab !== 'image'; $('tab-text').hidden = customTab !== 'text'; refreshPreview();
    };
  });
  function loadFile(f) {
    if (!f || !/^image\//.test(f.type)) { alert('이미지 파일을 선택해 주세요.'); return; }
    squareFromFile(f, SIZE, (d) => { imgData = d; refreshPreview(); }, () => alert('이미지를 불러오지 못했어요.'));
  }
  $('file').onchange = (e) => loadFile(e.target.files[0]);
  const drop = $('drop');
  ['dragover', 'dragenter'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => loadFile(e.dataTransfer.files[0]));
  const customReady = () => customTab === 'text' ? !!$('txt').value.trim() : !!imgData;
  function refreshPreview() {
    pctx.clearRect(0, 0, prev.width, prev.height);
    const ok = customReady(); $('preview-empty').hidden = ok; $('custom-start').disabled = !ok;
    if (!ok) return;
    if (customTab === 'text') pctx.drawImage(renderText(readText('')), 0, 0, prev.width, prev.height);
    else { const im = new Image(); im.onload = () => pctx.drawImage(im, 0, 0, prev.width, prev.height); im.src = imgData; }
  }
  ['txt', 'txt-color', 'bg-color', 'txt-font', 'txt-bold'].forEach((id) => { $(id).addEventListener('input', refreshPreview); $(id).addEventListener('change', refreshPreview); });
  $('custom-start').onclick = () => {
    if (!customReady()) return;
    const src = customTab === 'text' ? renderText(readText('')).toDataURL('image/png') : imgData;
    cur = { id: 0, name: '커스텀', src, rows: +$('c-rows').value, cols: +$('c-cols').value, custom: true };
    startPlay();
  };

  window.App = { $, Board, show, goHome, fmtTime, svgUrl, fillSelect, renderText, squareFromFile, downscale, readText, leaveHooks };
  renderChips(); renderGrid();
})();
