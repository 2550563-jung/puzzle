(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const MIN = 2, MAX = 10;

  /* ───────── 저장소 (기록) ───────── */
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('sp-records') || '{}'); } catch (e) { return {}; } },
    set(v) { try { localStorage.setItem('sp-records', JSON.stringify(v)); } catch (e) { /* 저장 불가 환경 무시 */ }
    }
  };
  const recKey = (id, r, c) => id + ':' + c + 'x' + r;
  const fmtTime = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  const svgUrl = (m) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(m.svg());

  /* ───────── 화면 전환 ───────── */
  const views = { gallery: $('gallery'), play: $('play'), custom: $('custom') };
  function show(name) {
    Object.keys(views).forEach((k) => { views[k].hidden = k !== name; });
    window.scrollTo(0, 0);
    if (name !== 'play') stopTimer();
  }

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
    const cc = document.createElement('button');
    cc.className = 'card custom-card';
    cc.innerHTML = '<div class="big">✨</div><div class="nm">커스텀 만들기</div><div class="sub">내 사진 · 글자로 퍼즐</div>';
    cc.onclick = openCustom; g.appendChild(cc);
    window.MAPS.filter((m) => activeTheme === '전체' || m.theme === activeTheme).forEach((m) => {
      const b = document.createElement('button'); b.className = 'card';
      const r = rec[recKey(m.id, m.size, m.size)];
      b.innerHTML = '<img loading="lazy" alt="" src="' + svgUrl(m) + '">' + (r ? '<span class="done">✓ 완료</span>' : '') +
        '<div class="meta"><div class="nm">' + m.id + '. ' + m.name + '</div><div class="sub"><span>' + m.theme + '</span><span>' + m.size + '×' + m.size + '</span></div></div>';
      b.onclick = () => openMap(m); g.appendChild(b);
    });
    let n = 0; window.MAPS.forEach((m) => { const r = rec; if (Object.keys(r).some((k) => k.indexOf(m.id + ':') === 0)) n++; });
    $('clear-count').innerHTML = '클리어 <b>' + n + '</b> / ' + window.MAPS.length;
  }

  /* ───────── 퍼즐 상태 ───────── */
  let cur = null;       // {id, name, src, rows, cols, custom}
  let perm = [];        // perm[위치] = 조각 번호, 마지막 번호(n-1)가 빈칸
  let tiles = [];       // 조각 번호 → 엘리먼트
  let moves = 0, seconds = 0, timer = null, started = false, solved = false;

  function fillSelect(sel, val) {
    sel.innerHTML = '';
    for (let i = MIN; i <= MAX; i++) { const o = document.createElement('option'); o.value = i; o.textContent = i + '조각'; sel.appendChild(o); }
    sel.value = val;
  }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
  function startTimer() { if (timer) return; timer = setInterval(() => { seconds++; $('st-time').textContent = fmtTime(seconds); }, 1000); }

  function openMap(m) {
    cur = { id: m.id, name: m.name, src: svgUrl(m), rows: m.size, cols: m.size, custom: false };
    startPlay();
  }
  function startPlay() {
    show('play');
    $('play-title').textContent = cur.custom ? '커스텀 퍼즐' : cur.id + '. ' + cur.name;
    fillSelect($('sel-cols'), cur.cols); fillSelect($('sel-rows'), cur.rows);
    $('peek').style.backgroundImage = 'url("' + cur.src + '")';
    $('peek').hidden = true; $('peek-btn').textContent = '👁 원본 보기';
    buildBoard();
  }

  function buildBoard() {
    const { rows, cols } = cur, n = rows * cols;
    const board = $('board');
    board.innerHTML = ''; board.classList.remove('solved');
    $('win').hidden = true; solved = false;
    tiles = [];
    for (let id = 0; id < n; id++) {
      const el = document.createElement('div');
      el.className = 'tile' + (id === n - 1 ? ' blank' : '');
      el.style.width = (100 / cols) + '%'; el.style.height = (100 / rows) + '%';
      el.style.backgroundImage = 'url("' + cur.src + '")';
      el.style.backgroundSize = (cols * 100) + '% ' + (rows * 100) + '%';
      const tc = id % cols, tr = Math.floor(id / cols);
      el.style.backgroundPosition = (cols > 1 ? tc / (cols - 1) * 100 : 0) + '% ' + (rows > 1 ? tr / (rows - 1) * 100 : 0) + '%';
      const num = document.createElement('span'); num.className = 'num'; num.textContent = id + 1; el.appendChild(num);
      el.dataset.id = id;
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); const pos = perm.indexOf(id); tryMove(pos); });
      board.appendChild(el); tiles[id] = el;
    }
    board.classList.toggle('show-num', $('show-num').checked);
    $('piece-total').textContent = '총 ' + n + '조각';
    shuffle();
  }

  function layout() {
    const { rows, cols } = cur;
    perm.forEach((id, pos) => {
      const el = tiles[id];
      el.style.left = (pos % cols) * 100 / cols + '%';
      el.style.top = Math.floor(pos / cols) * 100 / rows + '%';
    });
  }
  function isSolved() { return perm.every((id, i) => id === i); }

  function shuffle() {
    const { rows, cols } = cur, n = rows * cols;
    perm = Array.from({ length: n }, (_, i) => i);
    let b = n - 1, last = -1;
    const steps = Math.max(120, n * 40);
    for (let i = 0; i < steps || isSolved(); i++) {
      const nb = [];
      const r = Math.floor(b / cols), c = b % cols;
      if (r > 0) nb.push(b - cols); if (r < rows - 1) nb.push(b + cols);
      if (c > 0) nb.push(b - 1); if (c < cols - 1) nb.push(b + 1);
      const cand = nb.filter((p) => p !== last);
      const p = cand[Math.floor(Math.random() * cand.length)];
      perm[b] = perm[p]; perm[p] = n - 1; last = b; b = p;
    }
    moves = 0; seconds = 0; started = false; solved = false; stopTimer();
    $('board').classList.remove('solved'); $('win').hidden = true;
    $('st-moves').textContent = '0'; $('st-time').textContent = '00:00';
    updateBest(); layout();
  }

  function updateBest() {
    const r = cur.custom ? null : store.get()[recKey(cur.id, cur.rows, cur.cols)];
    $('st-best').textContent = r ? r.moves + '회 · ' + fmtTime(r.time) : '-';
  }

  function tryMove(pos) {
    if (solved || pos < 0) return;
    const { rows, cols } = cur, n = rows * cols;
    const b = perm.indexOf(n - 1);
    const r = Math.floor(pos / cols), c = pos % cols, br = Math.floor(b / cols), bc = b % cols;
    if (pos === b) return;
    let step;
    if (r === br) step = c < bc ? 1 : -1;
    else if (c === bc) step = (r < br ? 1 : -1) * cols;
    else return;
    for (let p = b; p !== pos; p -= step) perm[p] = perm[p - step];
    perm[pos] = n - 1;
    moves++; $('st-moves').textContent = moves;
    if (!started) { started = true; startTimer(); }
    layout();
    if (isSolved()) win();
  }

  function win() {
    solved = true; stopTimer();
    $('board').classList.add('solved');
    let msg = moves + '번 만에 ' + fmtTime(seconds) + ' 걸렸어요.';
    if (!cur.custom) {
      const all = store.get(), k = recKey(cur.id, cur.rows, cur.cols), old = all[k];
      if (!old || moves < old.moves || (moves === old.moves && seconds < old.time)) {
        all[k] = { moves, time: seconds };
        store.set(all); msg += old ? ' 🏆 최고 기록 갱신!' : ' 🏆 첫 클리어!';
      }
      updateBest();
    }
    $('win-text').textContent = msg;
    setTimeout(() => { if (solved) $('win').hidden = false; }, 650);
  }

  /* ───────── 플레이 컨트롤 ───────── */
  $('shuffle').onclick = shuffle;
  $('win-again').onclick = shuffle;
  $('win-list').onclick = goHome;
  $('back').onclick = goHome;
  $('show-num').onchange = () => $('board').classList.toggle('show-num', $('show-num').checked);
  $('peek-btn').onclick = () => {
    const p = $('peek'); p.hidden = !p.hidden;
    $('peek-btn').textContent = p.hidden ? '👁 원본 보기' : '🙈 원본 숨기기';
  };
  function onSizeChange() {
    cur.cols = +$('sel-cols').value; cur.rows = +$('sel-rows').value; buildBoard();
  }
  $('sel-cols').onchange = onSizeChange; $('sel-rows').onchange = onSizeChange;
  document.addEventListener('keydown', (e) => {
    if (views.play.hidden || !cur) return;
    if (/INPUT|SELECT|TEXTAREA/.test((e.target.tagName || ''))) return;
    const { rows, cols } = cur, n = rows * cols, b = perm.indexOf(n - 1), r = Math.floor(b / cols), c = b % cols;
    let pos = -1;
    if (e.key === 'ArrowUp' && r < rows - 1) pos = b + cols;
    else if (e.key === 'ArrowDown' && r > 0) pos = b - cols;
    else if (e.key === 'ArrowLeft' && c < cols - 1) pos = b + 1;
    else if (e.key === 'ArrowRight' && c > 0) pos = b - 1;
    if (pos >= 0) { e.preventDefault(); tryMove(pos); }
  });
  function goHome() { show('gallery'); renderGrid(); }
  $('home-link').onclick = goHome;
  $('home-link').onkeydown = (e) => { if (e.key === 'Enter') goHome(); };

  /* ───────── 커스텀 ───────── */
  const SIZE = 800;
  const prev = $('preview'), pctx = prev.getContext('2d');
  let customTab = 'image', imgData = null; // imgData: 이미지 탭의 dataURL

  function openCustom() {
    show('custom');
    if (!$('c-cols').options.length) { fillSelect($('c-cols'), 3); fillSelect($('c-rows'), 3); }
    updateTotal(); refreshPreview();
  }
  function updateTotal() { $('c-total').textContent = '총 ' + ($('c-cols').value * $('c-rows').value) + '조각'; }
  $('c-cols').onchange = updateTotal; $('c-rows').onchange = updateTotal;
  $('custom-back').onclick = goHome;
  document.querySelectorAll('.tab').forEach((t) => {
    t.onclick = () => {
      customTab = t.dataset.tab;
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      $('tab-image').hidden = customTab !== 'image'; $('tab-text').hidden = customTab !== 'text';
      refreshPreview();
    };
  });

  function loadFile(f) {
    if (!f || !/^image\//.test(f.type)) { alert('이미지 파일을 선택해 주세요.'); return; }
    const url = URL.createObjectURL(f), im = new Image();
    im.onload = () => {
      const cv = document.createElement('canvas'); cv.width = cv.height = SIZE;
      const s = Math.min(im.width, im.height), sx = (im.width - s) / 2, sy = (im.height - s) / 2;
      cv.getContext('2d').drawImage(im, sx, sy, s, s, 0, 0, SIZE, SIZE);
      imgData = cv.toDataURL('image/jpeg', 0.9); URL.revokeObjectURL(url); refreshPreview();
    };
    im.onerror = () => { URL.revokeObjectURL(url); alert('이미지를 불러오지 못했어요.'); };
    im.src = url;
  }
  $('file').onchange = (e) => loadFile(e.target.files[0]);
  const drop = $('drop');
  ['dragover', 'dragenter'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => loadFile(e.dataTransfer.files[0]));

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const f = (v) => Math.max(0, Math.min(255, v + amt));
    return 'rgb(' + f(n >> 16) + ',' + f((n >> 8) & 255) + ',' + f(n & 255) + ')';
  }
  function drawText(ctx) {
    const bgc = $('bg-color').value, fg = $('txt-color').value, font = $('txt-font').value, bold = $('txt-bold').checked;
    const g = ctx.createLinearGradient(0, 0, SIZE, SIZE); g.addColorStop(0, shade(bgc, 40)); g.addColorStop(1, shade(bgc, -50));
    ctx.fillStyle = g; ctx.fillRect(0, 0, SIZE, SIZE);
    // 조각을 구별하기 쉽도록 은은한 무늬를 넣음
    ctx.fillStyle = 'rgba(255,255,255,.10)';
    for (let y = 20; y < SIZE; y += 40) for (let x = ((y / 40) % 2) * 20 + 20; x < SIZE; x += 40) { ctx.beginPath(); ctx.arc(x, y, 6, 0, 6.283); ctx.fill(); }
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 10; ctx.strokeRect(30, 30, SIZE - 60, SIZE - 60);
    const lines = $('txt').value.split('\n').map((l) => l.trim() ? l : ' ').slice(0, 8);
    if (!$('txt').value.trim()) return;
    const maxW = SIZE - 160, maxH = SIZE - 160;
    let fs = 360;
    for (; fs > 16; fs -= 4) {
      ctx.font = (bold ? '700 ' : '400 ') + fs + 'px ' + font;
      const w = Math.max.apply(null, lines.map((l) => ctx.measureText(l).width));
      if (w <= maxW && lines.length * fs * 1.2 <= maxH) break;
    }
    ctx.font = (bold ? '700 ' : '400 ') + fs + 'px ' + font;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = fg;
    ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
    const lh = fs * 1.2, y0 = SIZE / 2 - (lines.length - 1) * lh / 2;
    lines.forEach((l, i) => ctx.fillText(l, SIZE / 2, y0 + i * lh));
    ctx.shadowColor = 'transparent';
  }
  function customReady() { return customTab === 'text' ? !!$('txt').value.trim() : !!imgData; }
  function refreshPreview() {
    pctx.clearRect(0, 0, prev.width, prev.height);
    const ok = customReady();
    $('preview-empty').hidden = ok; $('custom-start').disabled = !ok;
    if (!ok) return;
    if (customTab === 'text') {
      const cv = document.createElement('canvas'); cv.width = cv.height = SIZE; drawText(cv.getContext('2d'));
      pctx.drawImage(cv, 0, 0, prev.width, prev.height);
    } else {
      const im = new Image(); im.onload = () => pctx.drawImage(im, 0, 0, prev.width, prev.height); im.src = imgData;
    }
  }
  ['txt', 'txt-color', 'bg-color', 'txt-font', 'txt-bold'].forEach((id) => { $(id).addEventListener('input', refreshPreview); $(id).addEventListener('change', refreshPreview); });

  $('custom-start').onclick = () => {
    if (!customReady()) return;
    let src;
    if (customTab === 'text') {
      const cv = document.createElement('canvas'); cv.width = cv.height = SIZE; drawText(cv.getContext('2d')); src = cv.toDataURL('image/png');
    } else src = imgData;
    cur = { id: 0, name: '커스텀', src, rows: +$('c-rows').value, cols: +$('c-cols').value, custom: true };
    startPlay();
  };

  /* ───────── 시작 ───────── */
  renderChips(); renderGrid();
})();
