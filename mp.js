/* 함께 하기 — 온라인 방 (Supabase Realtime Broadcast + Presence, DB 테이블 불필요)
 *  협동: 한 판을 번갈아 한 번씩 (호스트가 이동을 검증하고 순서를 정함)
 *  경쟁: 같은 섞임의 퍼즐을 각자 풀어 순위·이동 횟수·시간을 기록
 */
(function () {
  'use strict';
  const A = window.App;
  const { $, Board, show, goHome, fmtTime, svgUrl, fillSelect, renderText, squareFromFile, downscale, readText, leaveHooks } = A;
  const MAXP = 5, TURN_MS = 20000, COLORS = ['#6c5ce7', '#e17055', '#00b894', '#0984e3', '#e84393'];
  const EVENTS = ['hello', 'settings', 'start', 'move_req', 'move', 'turn', 'sync_req', 'sync', 'progress', 'done', 'rank', 'win', 'end', 'lobby'];

  const rid = (n) => Math.random().toString(36).slice(2, 2 + n);
  const makeCode = () => { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 5; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const me = { id: rid(8), name: '' };
  let sb = null, ch = null, code = '', creator = false, validated = false, tries = 0;
  let players = {}, hostId = null, known = {};
  let settings = { mode: 'coop', src: 'map', mapId: 1, rows: 3, cols: 3, label: '', phase: 'lobby', hasCustom: false };
  let hostPhoto = null;           // 호스트가 고른 사진(480px)
  let game = null, locked = true, pending = false, tickTimer = null, turnTimer = null, cdTimer = null, startTimeout = null;
  const board = new Board($('mboard'));

  const isHost = () => hostId === me.id;
  const nameOf = (id) => (players[id] && players[id].name) || (game && game.names && game.names[id]) || '?';
  const colorOf = (id) => COLORS[Math.max(0, (game ? game.ids : Object.keys(players)).indexOf(id)) % COLORS.length];
  const present = (id) => !!players[id];

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2200);
  }

  /* ───────── 연결 ───────── */
  function send(event, payload) { if (ch) ch.send({ type: 'broadcast', event, payload: payload || {} }); }

  function connect(rcode, asCreator) {
    if (!window.supabase || !window.SUPABASE_URL) { $('m-msg').textContent = '온라인 기능을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.'; return; }
    if (!sb) sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_KEY);
    disconnect(true);
    code = rcode; creator = asCreator; validated = false; players = {}; known = {}; hostId = null; game = null;
    $('m-msg').textContent = '연결 중…';
    ch = sb.channel('puzzle-room-' + code, { config: { broadcast: { self: false }, presence: { key: me.id } } });
    ch.on('presence', { event: 'sync' }, onSync);
    EVENTS.forEach((ev) => ch.on('broadcast', { event: ev }, (m) => { try { handlers[ev](m.payload || {}); } catch (e) { console.error(ev, e); } }));
    ch.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await ch.track({ id: me.id, name: me.name, joinedAt: Date.now(), creator: asCreator });
        setTimeout(validate, 1300);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        $('m-msg').textContent = '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'; disconnect(true);
      }
    });
  }

  function validate() {
    if (validated || !ch) return;
    onSync();
    const others = Object.keys(players).filter((id) => id !== me.id);
    if (creator) {
      if (others.length) { if (++tries < 4) return connect(makeCode(), true); return fail('빈 방 코드를 찾지 못했어요. 다시 시도해 주세요.'); }
    } else {
      if (!others.length) return fail('그런 방이 없어요. 코드를 다시 확인해 주세요.');
      if (others.length >= MAXP) return fail('방이 가득 찼어요 (최대 ' + MAXP + '명).');
    }
    validated = true; tries = 0;
    $('m-entry').hidden = true; $('m-lobby').hidden = false; $('m-game').hidden = true;
    $('m-room-code').textContent = code;
    send('hello', { id: me.id });
    refreshLobby();
  }
  function fail(msg) { disconnect(true); $('m-msg').textContent = msg; $('m-entry').hidden = false; $('m-lobby').hidden = true; }

  function disconnect(keepView) {
    clearTimers();
    if (ch && sb) { try { ch.untrack(); } catch (e) { /* 무시 */ } try { sb.removeChannel(ch); } catch (e) { /* 무시 */ } }
    ch = null; game = null; players = {}; hostId = null; known = {}; validated = false;
    if (!keepView) { $('m-entry').hidden = false; $('m-lobby').hidden = true; $('m-game').hidden = true; $('m-msg').textContent = ''; }
  }
  function clearTimers() { clearInterval(tickTimer); clearTimeout(turnTimer); clearInterval(cdTimer); clearTimeout(startTimeout); tickTimer = turnTimer = cdTimer = startTimeout = null; }

  /* ───────── 접속자(Presence) ───────── */
  function readPresence() {
    const st = ch.presenceState(), out = {};
    Object.keys(st).forEach((k) => { const m = st[k] && st[k][0]; if (m && m.id) out[m.id] = m; });
    return out;
  }
  function calcHost() {
    const list = Object.values(players); if (!list.length) return null;
    const by = (a, b) => (a.joinedAt - b.joinedAt) || (a.id < b.id ? -1 : 1);
    const cr = list.filter((p) => p.creator).sort(by);
    return (cr.length ? cr[0] : list.sort(by)[0]).id;
  }
  function onSync() {
    if (!ch) return;
    players = readPresence();
    const prevHost = hostId; hostId = calcHost();
    if (!validated) return;
    if (isHost()) {
      Object.keys(players).forEach((id) => { if (!known[id] && id !== me.id) send('settings', publicSettings()); });
    }
    known = {}; Object.keys(players).forEach((id) => { known[id] = true; });
    if (game && !game.over) handleLeavers();
    if (prevHost !== hostId && isHost()) {
      applySettingsToUI();
      if (game && !game.over && game.mode === 'coop') startTurnTimer();
    }
    if (!$('m-game').hidden) { renderBanner(); renderProgress(); }
    refreshLobby();
  }
  function handleLeavers() {
    if (!isHost() && game.turnId && !present(game.turnId)) return;   // 호스트가 처리
    if (game.mode === 'coop' && game.turnId && !present(game.turnId) && isHost()) { advanceTurn(); }
    if (game.mode === 'race' && isHost()) checkRaceEnd();
  }

  /* ───────── 대기실 ───────── */
  function publicSettings() { return { mode: settings.mode, src: settings.src, mapId: settings.mapId, rows: settings.rows, cols: settings.cols, label: settings.label, phase: game && !game.over ? 'game' : 'lobby' }; }
  function srcLabel() {
    if (settings.src === 'map') { const m = window.MAPS[settings.mapId - 1]; return m ? m.id + '. ' + m.name : ''; }
    return { random: '랜덤 맵', photo: '내 사진', text: '텍스트' }[settings.src] || '';
  }
  function refreshLobby() {
    if ($('m-lobby').hidden) return;
    const ul = $('m-players'); ul.innerHTML = '';
    const ids = Object.keys(players).sort((a, b) => (players[a].joinedAt - players[b].joinedAt) || (a < b ? -1 : 1));
    ids.forEach((id, i) => {
      const li = document.createElement('li');
      li.innerHTML = '<span class="dot" style="background:' + COLORS[i % COLORS.length] + '"></span>' + esc(players[id].name || '?') +
        (id === hostId ? ' 👑' : '') + (id === me.id ? ' <span class="tag">(나)</span>' : '');
      ul.appendChild(li);
    });
    const host = isHost();
    $('m-settings').hidden = !host; $('m-summary').hidden = host; $('m-start').hidden = !host;
    const inGame = !!(game && !game.over) || settings.phase === 'game';
    if (host) {
      $('m-start').disabled = ids.length < 2 || (game && !game.over);
      $('m-wait').textContent = ids.length < 2 ? '친구가 들어오면 시작할 수 있어요. 방 코드나 링크를 알려 주세요.' : (ids.length + '명 참가 중');
    } else {
      $('m-summary').innerHTML = '<b>' + (settings.mode === 'race' ? '🏁 경쟁' : '🤝 협동') + '</b> · ' + esc(settings.label || srcLabel()) + ' · ' + settings.cols + '×' + settings.rows;
      $('m-wait').textContent = inGame ? '게임이 진행 중이에요. 끝나면 다음 판에 함께해요.' : '방장이 시작하기를 기다리는 중…';
    }
  }

  function readSettingsUI() {
    settings.mode = document.querySelector('input[name="m-mode"]:checked').value;
    settings.src = $('m-src').value; settings.mapId = +$('m-map').value;
    settings.rows = +$('m-rows').value; settings.cols = +$('m-cols').value;
    $('m-map-wrap').hidden = settings.src !== 'map';
    $('m-photo-wrap').hidden = settings.src !== 'photo'; $('m-text-wrap').hidden = settings.src !== 'text';
    settings.label = srcLabel();
  }
  function applySettingsToUI() {
    const r = document.querySelector('input[name="m-mode"][value="' + settings.mode + '"]'); if (r) r.checked = true;
    $('m-src').value = settings.src; $('m-map').value = settings.mapId;
    $('m-cols').value = settings.cols; $('m-rows').value = settings.rows;
    $('m-map-wrap').hidden = settings.src !== 'map'; $('m-photo-wrap').hidden = settings.src !== 'photo'; $('m-text-wrap').hidden = settings.src !== 'text';
  }
  function onSettingsChanged(ev) {
    if (ev && ev.target && ev.target.id === 'm-map') { const m = window.MAPS[+$('m-map').value - 1]; fillSelect($('m-cols'), m.size); fillSelect($('m-rows'), m.size); }
    readSettingsUI(); send('settings', publicSettings());
  }

  /* ───────── 게임 시작 ───────── */
  function startGame() {
    if (!isHost() || (game && !game.over)) return;
    readSettingsUI();
    const ids = Object.keys(players).sort((a, b) => (players[a].joinedAt - players[b].joinedAt) || (a < b ? -1 : 1));
    if (ids.length < 2) { toast('2명 이상 필요해요'); return; }
    let rows = settings.rows, cols = settings.cols, src;
    const finish = () => {
      const payload = { gid: rid(6), mode: settings.mode, src, rows, cols, perm: Board.shuffled(rows, cols), ids, names: {} };
      ids.forEach((id) => { payload.names[id] = players[id].name; });
      send('start', payload); beginGame(payload);
    };
    if (settings.src === 'random') {
      const m = window.MAPS[Math.floor(Math.random() * window.MAPS.length)]; src = { t: 'map', id: m.id }; rows = cols = m.size;
      $('m-rows').value = rows; $('m-cols').value = cols; settings.rows = rows; settings.cols = cols; finish();
    } else if (settings.src === 'map') { src = { t: 'map', id: settings.mapId }; finish(); }
    else if (settings.src === 'photo') {
      if (!hostPhoto) { toast('사진을 먼저 골라 주세요'); return; }
      src = { t: 'img', data: hostPhoto }; finish();
    } else { downscale(renderText(readText('m-')), 480, (d) => { src = { t: 'img', data: d }; finish(); }); }
  }

  function beginGame(p) {
    if (!p.ids.includes(me.id)) { settings.phase = 'game'; refreshLobby(); return; }   // 늦게 들어온 사람은 관전 대기
    clearTimers();
    const url = p.src.t === 'map' ? svgUrl(window.MAPS[p.src.id - 1]) : p.src.data;
    game = { gid: p.gid, mode: p.mode, rows: p.rows, cols: p.cols, ids: p.ids.slice(), names: p.names, url, seq: 0, turnId: p.ids[0], moves: 0, myMoves: 0, counts: {}, prog: {}, ranks: {}, rankN: 0, over: false, startedAt: null, finishedMe: false, turnAt: 0, srcLabel: p.src.t === 'map' ? window.MAPS[p.src.id - 1].name : '커스텀' };
    p.ids.forEach((id) => { game.counts[id] = 0; game.prog[id] = { c: 0, m: 0 }; });
    board.build(url, p.rows, p.cols, p.perm); board.setNumbers($('m-num').checked); board.onTap = onTap;
    $('m-peekimg').style.backgroundImage = 'url("' + url + '")'; $('m-peekimg').hidden = true; $('m-peek').textContent = '👁 원본 보기';
    $('m-result').hidden = true; $('m-moves').textContent = '0'; $('m-time').textContent = '00:00'; $('m-total').textContent = '0';
    $('m-total-lbl').textContent = p.mode === 'coop' ? '전체 이동' : '맞춘 조각';
    $('m-total').textContent = p.mode === 'coop' ? '0' : '0/' + (p.rows * p.cols - 1);
    $('m-lobby').hidden = true; $('m-game').hidden = false; $('m-entry').hidden = true;
    pending = false; locked = true; renderBanner(); renderProgress();
    let n = 3; const cd = $('m-cd'); cd.hidden = false; cd.textContent = n;
    cdTimer = setInterval(() => {
      n--; if (n > 0) { cd.textContent = n; return; }
      clearInterval(cdTimer); cdTimer = null; cd.textContent = '시작!';
      startTimeout = setTimeout(() => { cd.hidden = true; }, 500);
      locked = false; game.startedAt = Date.now(); game.turnAt = Date.now();
      tickTimer = setInterval(tick, 400);
      if (game.mode === 'coop' && isHost()) startTurnTimer();
      renderBanner();
    }, 1000);
  }
  const elapsed = () => game && game.startedAt ? Math.floor((Date.now() - game.startedAt) / 1000) : 0;
  function tick() {
    if (!game) return;
    if (!game.finishedMe && !game.over) $('m-time').textContent = fmtTime(elapsed());
    if (game.mode === 'coop') renderBanner();
  }

  /* ───────── 입력 ───────── */
  function onTap(pos) {
    if (!game || locked || game.over) return;
    if (game.mode === 'coop') {
      if (game.turnId !== me.id) { toast('지금은 ' + nameOf(game.turnId) + '님 차례예요'); return; }
      if (pending || !board.canMove(pos)) return;
      if (isHost()) hostMove(me.id, pos); else { pending = true; send('move_req', { gid: game.gid, id: me.id, pos }); setTimeout(() => { pending = false; }, 2500); }
    } else {
      if (game.finishedMe || !board.move(pos)) return;
      game.myMoves++; $('m-moves').textContent = game.myMoves;
      const c = board.correct(); game.prog[me.id] = { c, m: game.myMoves }; $('m-total').textContent = c + '/' + (game.rows * game.cols - 1);
      send('progress', { gid: game.gid, id: me.id, c, m: game.myMoves });
      renderProgress();
      if (board.isSolved()) finishRace();
    }
  }
  document.addEventListener('keydown', (e) => {
    if ($('multi').hidden || $('m-game').hidden || !game || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName || '')) return;
    const pos = board.keyPos(e.key); if (pos >= 0) { e.preventDefault(); onTap(pos); }
  });

  /* ───────── 협동 ───────── */
  function nextTurn(id) {
    const ids = game.ids, n = ids.length, i = ids.indexOf(id);
    for (let k = 1; k <= n; k++) { const c = ids[(i + k) % n]; if (present(c)) return c; }
    return id;
  }
  function hostMove(id, pos) {
    if (!game || game.over || id !== game.turnId || !board.canMove(pos)) return;
    board.move(pos); game.seq++; game.moves++; game.counts[id] = (game.counts[id] || 0) + 1;
    const solved = board.isSolved();
    game.turnId = solved ? null : nextTurn(id); game.turnAt = Date.now();
    send('move', { gid: game.gid, seq: game.seq, pos, by: id, next: game.turnId });
    afterMove(id);
    if (solved) {
      game.over = true; clearTimeout(turnTimer); const res = { gid: game.gid, moves: game.moves, time: elapsed(), counts: game.counts };
      send('win', res); showCoopWin(res);
    } else startTurnTimer();
  }
  function afterMove(by) {
    pending = false; $('m-total').textContent = game.moves;
    if (by === me.id) { game.myMoves++; $('m-moves').textContent = game.myMoves; }
    board.setSolved(board.isSolved()); renderBanner(); renderProgress();
  }
  function startTurnTimer() {
    clearTimeout(turnTimer); if (!isHost() || !game || game.over || game.mode !== 'coop') return;
    const seq = game.seq, who = game.turnId;
    turnTimer = setTimeout(() => { if (game && !game.over && game.seq === seq && game.turnId === who) advanceTurn(true); }, TURN_MS);
  }
  function advanceTurn(timeout) {
    game.turnId = nextTurn(game.turnId); game.turnAt = Date.now();
    send('turn', { gid: game.gid, id: game.turnId, seq: game.seq });
    pending = false; renderBanner(); renderProgress(); startTurnTimer();
    if (timeout) toast('시간이 지나 차례가 넘어갔어요');
  }
  function showCoopWin(r) {
    clearInterval(tickTimer); $('m-time').textContent = fmtTime(r.time); board.setSolved(true);
    let rows = game.ids.map((id) => '<tr class="' + (id === me.id ? 'me' : '') + '"><td></td><td>' + esc(nameOf(id)) + '</td><td>' + (r.counts[id] || 0) + '회</td></tr>').join('');
    openResult('🎉', '함께 완성!', '<p class="muted">총 ' + r.moves + '번 · ' + fmtTime(r.time) + ' 걸렸어요</p><table class="res-table"><tr><th></th><th>이름</th><th>내 이동</th></tr>' + rows + '</table>', true);
  }

  /* ───────── 경쟁 ───────── */
  function finishRace() {
    game.finishedMe = true; const time = elapsed(), moves = game.myMoves;
    clearInterval(tickTimer); $('m-time').textContent = fmtTime(time); board.setSolved(true);
    if (isHost()) hostRank(me.id, moves, time); else send('done', { gid: game.gid, id: me.id, moves, time });
    renderRaceResult();
  }
  function hostRank(id, moves, time) {
    if (!game || game.ranks[id]) return;
    game.ranks[id] = { rank: ++game.rankN, moves, time };
    send('rank', { gid: game.gid, id, rank: game.ranks[id].rank, moves, time });
    renderProgress(); renderRaceResult(); checkRaceEnd();
  }
  function checkRaceEnd() {
    if (!isHost() || !game || game.over || game.mode !== 'race') return;
    const alive = game.ids.filter(present);
    if (alive.every((id) => game.ranks[id])) endRace();
  }
  function endRace() { if (!game || game.over) return; game.over = true; send('end', { gid: game.gid, progress: game.prog }); renderRaceResult(); }
  function renderRaceResult() {
    if (!game || (!game.finishedMe && !game.over)) return;
    const done = Object.keys(game.ranks).sort((a, b) => game.ranks[a].rank - game.ranks[b].rank);
    const minMoves = done.length ? Math.min.apply(null, done.map((id) => game.ranks[id].moves)) : 0;
    const rest = game.ids.filter((id) => !game.ranks[id]).sort((a, b) => (game.prog[b].c || 0) - (game.prog[a].c || 0));
    const total = game.rows * game.cols - 1;
    let rows = done.map((id) => { const r = game.ranks[id]; return '<tr class="' + (id === me.id ? 'me' : '') + '"><td>' + r.rank + '위</td><td>' + esc(nameOf(id)) + (r.moves === minMoves && done.length > 1 ? '<span class="badge">⚡최소 이동</span>' : '') + '</td><td>' + r.moves + '회</td><td>' + fmtTime(r.time) + '</td></tr>'; }).join('');
    rows += rest.map((id) => '<tr class="' + (id === me.id ? 'me' : '') + '"><td>-</td><td>' + esc(nameOf(id)) + (present(id) ? '' : ' (나감)') + '</td><td colspan="2" class="muted">' + (game.over ? '미완료 ' : '진행 중 ') + Math.round((game.prog[id].c || 0) * 100 / total) + '%</td></tr>').join('');
    const mine = game.ranks[me.id];
    openResult(game.over ? '🏁' : '🎉', game.over ? '경쟁 결과' : (mine ? mine.rank + '위로 완성!' : '완성!'),
      '<table class="res-table"><tr><th>순위</th><th>이름</th><th>이동</th><th>시간</th></tr>' + rows + '</table>' + (game.over ? '' : '<p class="muted">다른 사람이 끝나길 기다리는 중…</p>'), game.over);
  }

  /* ───────── 결과창 ───────── */
  function openResult(emoji, title, body, final) {
    $('m-res-emoji').textContent = emoji; $('m-res-title').textContent = title; $('m-res-body').innerHTML = body;
    const act = $('m-res-actions'); act.innerHTML = '';
    const add = (t, fn, ghost) => { const b = document.createElement('button'); b.className = 'btn' + (ghost ? ' ghost' : ''); b.textContent = t; b.onclick = fn; act.appendChild(b); };
    if (final) {
      if (isHost()) { add('한 판 더', () => { $('m-result').hidden = true; game.over = true; startGame(); }); add('대기실로', backToLobby, true); }
      else add('방장을 기다리는 중…', () => {}, true);
      add('나가기', leaveRoom, true);
    } else {
      if (isHost()) add('결과 마감', endRace, true);
      add('보드 보기', () => { $('m-result').hidden = true; }, true);
    }
    $('m-result').hidden = false;
  }
  function backToLobby() { send('lobby', {}); toLobby(); }
  function toLobby() {
    clearTimers(); game = null; settings.phase = 'lobby'; $('m-result').hidden = true;
    $('m-game').hidden = true; $('m-lobby').hidden = false; refreshLobby();
  }

  /* ───────── 화면 표시 ───────── */
  function renderBanner() {
    const b = $('m-banner'); if (!game) return;
    if (game.mode === 'race') { b.className = 'banner'; b.textContent = game.over ? '경쟁 종료' : '🏁 경쟁! 가장 먼저 완성하세요 (' + game.cols + '×' + game.rows + ')'; return; }
    if (game.over) { b.className = 'banner'; b.textContent = '🎉 함께 완성했어요!'; return; }
    const mine = game.turnId === me.id, left = Math.max(0, Math.ceil((TURN_MS - (Date.now() - game.turnAt)) / 1000));
    b.className = 'banner' + (mine ? ' mine' : '');
    b.textContent = locked ? '곧 시작해요…' : (mine ? '내 차례! 조각을 한 번 밀어요' : nameOf(game.turnId) + '님 차례') + ' · ' + left + '초';
  }
  function renderProgress() {
    const ul = $('m-progress'); if (!game) return; ul.innerHTML = '';
    const total = game.rows * game.cols - 1;
    game.ids.forEach((id) => {
      const li = document.createElement('li');
      let pct, right;
      if (game.mode === 'race') { const p = game.prog[id] || { c: 0, m: 0 }, r = game.ranks[id]; pct = r ? 100 : Math.round(p.c * 100 / total); right = (r ? r.rank + '위 · ' : '') + p.m + '회'; if (r) right = r.rank + '위 · ' + r.moves + '회'; }
      else { pct = Math.min(100, Math.round((game.counts[id] || 0) * 100 / Math.max(1, game.moves))); right = (game.counts[id] || 0) + '회'; }
      li.className = (game.mode === 'coop' && game.turnId === id ? 'turn ' : '') + (present(id) ? '' : 'gone');
      li.innerHTML = '<span class="nm" style="color:' + colorOf(id) + '">' + esc(nameOf(id)) + (id === me.id ? '(나)' : '') + '</span><span class="bar"><i style="width:' + pct + '%;background:' + colorOf(id) + '"></i></span><span>' + right + '</span>';
      ul.appendChild(li);
    });
  }

  /* ───────── 수신 처리 ───────── */
  const handlers = {
    hello() { if (isHost()) send('settings', publicSettings()); },
    settings(p) {
      if (isHost()) return;
      settings = Object.assign(settings, p);
      if (game && game.over && p.phase === 'lobby' && !$('m-lobby').hidden) { /* 그대로 */ }
      refreshLobby();
    },
    start(p) { if (hostId !== me.id) beginGame(p); },
    lobby() { toLobby(); },
    move_req(p) { if (isHost() && game && p.gid === game.gid) hostMove(p.id, p.pos); },
    move(p) {
      if (!game || p.gid !== game.gid || isHost()) return;
      if (p.seq <= game.seq) return;
      if (p.seq !== game.seq + 1) { send('sync_req', { gid: game.gid, id: me.id }); return; }
      board.move(p.pos); game.seq = p.seq; game.moves++; game.counts[p.by] = (game.counts[p.by] || 0) + 1;
      game.turnId = p.next; game.turnAt = Date.now(); afterMove(p.by);
    },
    turn(p) { if (!game || p.gid !== game.gid || isHost()) return; game.turnId = p.id; game.turnAt = Date.now(); pending = false; renderBanner(); renderProgress(); },
    sync_req(p) { if (isHost() && game && p.gid === game.gid) send('sync', { gid: game.gid, perm: board.perm, seq: game.seq, moves: game.moves, turnId: game.turnId, counts: game.counts }); },
    sync(p) {
      if (!game || p.gid !== game.gid || isHost()) return;
      board.perm = p.perm.slice(); board.layout(); game.seq = p.seq; game.moves = p.moves; game.turnId = p.turnId; game.counts = p.counts; game.turnAt = Date.now(); pending = false;
      $('m-total').textContent = game.moves; renderBanner(); renderProgress();
    },
    win(p) { if (!game || p.gid !== game.gid || isHost()) return; game.over = true; game.counts = p.counts; game.moves = p.moves; $('m-total').textContent = p.moves; renderBanner(); showCoopWin(p); },
    progress(p) { if (!game || p.gid !== game.gid) return; game.prog[p.id] = { c: p.c, m: p.m }; renderProgress(); if (game.finishedMe || game.over) renderRaceResult(); },
    done(p) { if (isHost() && game && p.gid === game.gid) hostRank(p.id, p.moves, p.time); },
    rank(p) {
      if (!game || p.gid !== game.gid || isHost()) return;
      game.ranks[p.id] = { rank: p.rank, moves: p.moves, time: p.time }; game.rankN = Math.max(game.rankN, p.rank);
      renderProgress(); if (game.finishedMe || game.over) renderRaceResult();
    },
    end(p) { if (!game || p.gid !== game.gid || isHost()) return; game.over = true; if (p.progress) game.prog = Object.assign(game.prog, p.progress); renderBanner(); renderRaceResult(); }
  };

  /* ───────── 진입·UI 연결 ───────── */
  function leaveRoom() { disconnect(false); }
  function open() {
    show('multi');
    if (!$('m-map').options.length) {
      window.MAPS.forEach((m) => { const o = document.createElement('option'); o.value = m.id; o.textContent = m.id + '. ' + m.name + ' (' + m.theme + ')'; $('m-map').appendChild(o); });
      fillSelect($('m-cols'), 3); fillSelect($('m-rows'), 3);
      const m0 = window.MAPS[0]; $('m-cols').value = m0.size; $('m-rows').value = m0.size;
    }
    $('m-name').value = $('m-name').value || safeGet('sp-name');
    if (!ch) { $('m-entry').hidden = false; $('m-lobby').hidden = true; $('m-game').hidden = true; }
    readSettingsUI();
  }
  const safeGet = (k) => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const safeSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* 무시 */ } };
  function needName() {
    const n = $('m-name').value.trim();
    if (!n) { $('m-msg').textContent = '닉네임을 먼저 입력해 주세요.'; $('m-name').focus(); return false; }
    me.name = n.slice(0, 10); safeSet('sp-name', me.name); return true;
  }
  $('m-create').onclick = () => { if (needName()) { tries = 0; connect(makeCode(), true); } };
  $('m-join').onclick = () => {
    if (!needName()) return;
    const c = $('m-code').value.trim().toUpperCase();
    if (c.length !== 5) { $('m-msg').textContent = '방 코드는 5자리예요.'; return; }
    connect(c, false);
  };
  $('m-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('m-join').click(); });
  $('m-back').onclick = () => { disconnect(false); goHome(); };
  $('m-leave').onclick = leaveRoom; $('m-quit').onclick = leaveRoom;
  $('m-copy').onclick = () => {
    const url = location.origin + location.pathname + '?room=' + code;
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('링크를 복사했어요'), () => { prompt('이 링크를 공유하세요', url); });
  };
  $('m-start').onclick = startGame;
  $('m-num').onchange = () => board.setNumbers($('m-num').checked);
  $('m-peek').onclick = () => { const p = $('m-peekimg'); p.hidden = !p.hidden; $('m-peek').textContent = p.hidden ? '👁 원본 보기' : '🙈 원본 숨기기'; };
  document.querySelectorAll('input[name="m-mode"]').forEach((r) => { r.onchange = onSettingsChanged; });
  ['m-src', 'm-map', 'm-cols', 'm-rows'].forEach((id) => { $(id).onchange = onSettingsChanged; });
  $('m-file').onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    squareFromFile(f, 480, (d) => { hostPhoto = d; $('m-photo-state').textContent = '✓ 사진 준비됨'; }, () => { $('m-photo-state').textContent = '불러오지 못했어요'; });
  };
  leaveHooks.push((name) => { if (name !== 'multi' && ch) disconnect(false); });
  window.addEventListener('beforeunload', () => { if (ch) { try { ch.untrack(); } catch (e) { /* 무시 */ } } });

  window.MP = { open };
  const qs = new URLSearchParams(location.search).get('room');
  if (qs) { open(); $('m-code').value = qs.toUpperCase().slice(0, 5); $('m-msg').textContent = '닉네임을 입력하고 "참가"를 눌러 주세요.'; }
})();
