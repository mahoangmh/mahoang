// ======================================
// GD MAP FORUM - App Logic (Online Version)
// Supabase + Auth + Permissions
// ======================================

(function () {
  'use strict';

  // ---- Supabase Client ----
  let sb;
  try {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  } catch (e) {
    document.body.innerHTML = '<div style="color:#ff2244;text-align:center;padding:60px;font-family:sans-serif;"><h1>⚠️ Supabase 설정 필요!</h1><p>config.js에 Supabase URL과 anon key를 넣어줘!</p></div>';
    return;
  }

  // ---- State ----
  let currentUser = null;   // { id, nickname, role, can_add, can_edit, can_delete, can_rank, session_token }
  let maps = [];
  let myVotes = new Set();
  let editingMapId = null;

  // ---- DOM Helpers ----
  const $ = (s) => document.querySelector(s);
  const show = (el) => { if (typeof el === 'string') el = $(el); if (el) { el.style.display = ''; el.classList.remove('hidden'); } };
  const hide = (el) => { if (typeof el === 'string') el = $(el); if (el) { el.style.display = 'none'; el.classList.add('hidden'); } };

  // ---- Toast ----
  function toast(msg, type = 'success') {
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.innerHTML = `<span>${type === 'success' ? '✅' : '❌'}</span> ${msg}`;
    $('#toastContainer').appendChild(t);
    setTimeout(() => t.remove(), 3000);
  }

  // ---- Escape HTML ----
  function esc(str) {
    if (!str) return '';
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }

  // ---- Difficulty Emoji ----
  function diffEmoji(d) {
    return { 'Auto':'⚙️','Easy':'🟢','Normal':'🟡','Hard':'🟠','Harder':'🔴','Insane':'🟣',
      'Easy Demon':'😈','Medium Demon':'👿','Hard Demon':'💀','Insane Demon':'☠️','Extreme Demon':'👹'
    }[d] || '⭐';
  }

  // ---- Permissions Check ----
  function can(action) {
    if (!currentUser) return false;
    if (currentUser.role === 'admin' || currentUser.role === 'superadmin') return true;
    if (currentUser.role === 'user') return currentUser['can_' + action] === true;
    return false;
  }
  function isLoggedIn() { return currentUser !== null; }
  function isGuest() { return currentUser === null; }

  // ---- Session Storage ----
  function saveSession() {
    if (currentUser) localStorage.setItem('gd_session', JSON.stringify({ token: currentUser.session_token }));
    else localStorage.removeItem('gd_session');
  }
  function loadSession() {
    try { return JSON.parse(localStorage.getItem('gd_session')); } catch { return null; }
  }

  // ======== AUTH ========

  async function doSignup() {
    const nick = $('#signupNickname').value.trim();
    const pass = $('#signupPassword').value;
    const errEl = $('#signupError');
    errEl.classList.remove('visible');

    if (nick.length < 2) { errEl.textContent = '닉네임은 2글자 이상이어야 해!'; errEl.classList.add('visible'); return; }
    if (pass.length < 4) { errEl.textContent = '비밀번호는 4글자 이상이어야 해!'; errEl.classList.add('visible'); return; }

    try {
      const { data, error } = await sb.rpc('signup', { p_nickname: nick, p_password: pass });
      if (error) throw error;
      currentUser = data;
      saveSession();
      enterApp();
      toast(`환영해, ${nick}! 🎉`);
    } catch (e) {
      const msg = e.message || '';
      if (msg.includes('NICKNAME_EXISTS')) errEl.textContent = '이미 사용 중인 닉네임이야!';
      else if (msg.includes('NICKNAME_TOO_SHORT')) errEl.textContent = '닉네임은 2글자 이상!';
      else if (msg.includes('PASSWORD_TOO_SHORT')) errEl.textContent = '비밀번호는 4글자 이상!';
      else errEl.textContent = '가입 실패: ' + msg;
      errEl.classList.add('visible');
    }
  }

  async function doLogin() {
    const nick = $('#loginNickname').value.trim();
    const pass = $('#loginPassword').value;
    const errEl = $('#loginError');
    errEl.classList.remove('visible');

    if (!nick || !pass) { errEl.textContent = '닉네임과 비밀번호를 입력해줘!'; errEl.classList.add('visible'); return; }

    try {
      const { data, error } = await sb.rpc('login', { p_nickname: nick, p_password: pass });
      if (error) throw error;
      currentUser = data;
      saveSession();
      enterApp();
      toast(`다시 왔구나, ${nick}! 👋`);
    } catch (e) {
      const msg = e.message || '';
      if (msg.includes('INVALID_CREDENTIALS')) errEl.textContent = '닉네임 또는 비밀번호가 틀렸어!';
      else errEl.textContent = '로그인 실패: ' + msg;
      errEl.classList.add('visible');
    }
  }

  async function restoreSession() {
    const session = loadSession();
    if (!session || !session.token) return false;
    try {
      const { data, error } = await sb.rpc('get_me', { p_token: session.token });
      if (error) throw error;
      currentUser = { ...data, session_token: session.token };
      return true;
    } catch {
      localStorage.removeItem('gd_session');
      return false;
    }
  }

  function doLogout() {
    currentUser = null;
    localStorage.removeItem('gd_session');
    showAuthScreen();
    toast('로그아웃 완료!');
  }

  function enterAsGuest() {
    currentUser = null;
    enterApp();
  }

  // ======== ADMIN CODE ========

  async function submitAdminCode() {
    const code = $('#adminCodeInput').value.trim();
    const errEl = $('#adminCodeError');
    errEl.classList.remove('visible');

    if (!code) { errEl.textContent = '코드를 입력해줘!'; errEl.classList.add('visible'); return; }
    if (!currentUser || !currentUser.session_token) { errEl.textContent = '먼저 로그인해줘!'; errEl.classList.add('visible'); return; }

    try {
      const { data, error } = await sb.rpc('activate_admin', { p_token: currentUser.session_token, p_admin_code: code });
      if (error) throw error;
      currentUser = { ...data, session_token: currentUser.session_token };
      closeModal('adminCodeModal');
      updateHeaderUI();
      renderMaps();
      toast('👑 관리자로 승격됐어!');
    } catch (e) {
      if ((e.message || '').includes('INVALID_ADMIN_CODE')) errEl.textContent = '잘못된 관리자 코드야!';
      else errEl.textContent = '오류: ' + (e.message || '');
      errEl.classList.add('visible');
    }
  }

  // ======== PROFILE ========
  function openProfileModal() {
    if (!currentUser) return;
    $('#profileModalName').textContent = currentUser.nickname;
    const roleMap = { 'superadmin': '🌟 최고 관리자', 'admin': '👑 관리자', 'user': '🎮 유저', 'viewer': '👀 관전자' };
    $('#profileModalRole').textContent = roleMap[currentUser.role] || currentUser.role;
    
    $('#profileModalScore').textContent = currentUser.score || 0;
    $('#profileModalBio').textContent = currentUser.bio || '자기소개가 없습니다.';
    
    show('#profileModalBio'); hide('#profileModalBioEdit');
    $('#profileModalBioEdit').value = currentUser.bio || '';
    hide('#saveBioBtn'); show('#editBioBtn');

    if (currentUser.role !== 'superadmin') {
      show('#profileSuperAdminBtn');
    } else {
      hide('#profileSuperAdminBtn');
    }

    if (currentUser.role !== 'admin' && currentUser.role !== 'superadmin') {
      show('#adminCodeBtn');
    } else {
      hide('#adminCodeBtn');
    }

    openModal('profileModal');
  }

  async function activateSuperAdmin() {
    const code = prompt("👑 최종 관리자 인증 코드를 입력하세요:");
    if (!code) return;

    try {
      const { data, error } = await sb.rpc('activate_superadmin', { p_token: currentUser.session_token, p_super_code: code });
      if (error) throw error;
      currentUser = { ...data, session_token: currentUser.session_token };
      closeModal('profileModal');
      updateHeaderUI();
      renderMaps();
      toast('🌟 최종 관리자로 승격되었어!!!');
    } catch (e) {
      toast('인증 실패: 잘못된 코드입니다!', 'error');
    }
  }

  // ======== SCREEN MANAGEMENT ========

  function showAuthScreen() {
    $('#authScreen').classList.remove('hidden');
    $('#appScreen').classList.remove('visible');
  }

  async function enterApp() {
    $('#authScreen').classList.add('hidden');
    $('#appScreen').classList.add('visible');
    updateHeaderUI();
    await loadMyVotes();
    loadMaps();
    setupRealtime();
  }

  function updateHeaderUI() {
    if (isGuest()) {
      show('#headerLoginBtn');
      hide('#userBadge'); hide('#adminCodeBtn'); hide('#adminPanelBtn'); hide('#addMapBtn'); hide('#logoutBtn');
      hide('#mailBtn'); hide('#pollsBtn');
    } else {
      hide('#headerLoginBtn');
      show('#userBadge'); show('#logoutBtn');
      show('#mailBtn'); show('#pollsBtn');

      // Badge
      $('#badgeName').textContent = currentUser.nickname;
      const roleEl = $('#badgeRole');
      roleEl.className = 'badge-role ' + currentUser.role;
      roleEl.textContent = currentUser.role === 'superadmin' ? '🌟 최고 관리자' : currentUser.role === 'admin' ? '👑 관리자' : currentUser.role === 'user' ? '🎮 유저' : '👀 관전자';

      // Admin panel button
      if (currentUser.role !== 'admin' && currentUser.role !== 'superadmin') { 
        hide('#adminPanelBtn'); hide('#mailAdminInquiryBtn'); hide('#addNoticeBtn'); hide('#addPollBtn');
      } else { 
        show('#adminPanelBtn'); show('#mailAdminInquiryBtn'); show('#addNoticeBtn'); show('#addPollBtn');
      }

      // Add map button
      if (can('add')) show('#addMapBtn'); else hide('#addMapBtn');
    }

    // Update detail edit button visibility
    if (can('edit')) show('#detailEditBtn'); else hide('#detailEditBtn');
  }

  // ======== MAP LOADING ========

  async function loadMaps() {
    show('#loadingState'); hide('#emptyState'); hide('#mapList');
    try {
      const { data, error } = await sb.from('maps').select('*').order('rank', { ascending: true });
      if (error) throw error;
      maps = data || [];
      renderMaps();
    } catch (e) {
      toast('맵 불러오기 실패: ' + (e.message || ''), 'error');
    }
    hide('#loadingState');
  }

  // ======== REALTIME ========
  let realtimeChannel = null;

  function setupRealtime() {
    if (realtimeChannel) realtimeChannel.unsubscribe();
    realtimeChannel = sb.channel('maps-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'maps' }, () => {
        loadMaps();
      })
      .subscribe();
  }

  // ======== RENDER MAPS ========

  function renderMaps() {
    const listEl = $('#mapList');

    if (maps.length === 0) {
      show('#emptyState'); hide('#mapList');
      return;
    }
    hide('#emptyState'); show('#mapList');

    // Stats
    $('#totalMaps').textContent = maps.length;
    $('#totalCreators').textContent = new Set(maps.map(m => m.creator)).size;

    listEl.innerHTML = '';
    maps.forEach((map, index) => {
      const rank = map.rank;
      const card = document.createElement('div');
      card.className = 'map-card';
      card.setAttribute('data-rank', rank);

      let rankDisplay = rank <= 3 ? ['👑','🥈','🥉'][rank-1] : `#${rank}`;
      let thumbHtml = map.screenshot
        ? `<div class="map-thumbnail"><img src="${map.screenshot}" alt="${esc(map.name)}"></div>`
        : `<div class="map-thumbnail"><div class="no-image">🎮</div></div>`;
      let mapIdHtml = map.map_id ? `<span>🆔 ${esc(map.map_id)}</span>` : '';

      // Action buttons based on permissions
      let actionsHtml = `<button class="btn btn-icon view-btn" title="상세 보기" data-action="view" data-id="${map.id}">👁️</button>`;
      
      const hasVoted = myVotes.has(map.id);
      actionsHtml += `<button class="btn btn-icon vote-btn ${hasVoted ? 'voted' : ''}" title="좋아요" data-action="vote" data-id="${map.id}">❤️ <span class="vote-count">${map.vote_count || 0}</span></button>`;

      if (can('rank')) {
        actionsHtml += `<button class="btn btn-icon move-up" title="순위 올리기" data-action="up" data-id="${map.id}" ${index === 0 ? 'disabled' : ''}>⬆️</button>`;
        actionsHtml += `<button class="btn btn-icon move-down" title="순위 내리기" data-action="down" data-id="${map.id}" ${index === maps.length - 1 ? 'disabled' : ''}>⬇️</button>`;
      }
      if (can('delete')) {
        actionsHtml += `<button class="btn btn-icon delete" title="삭제" data-action="delete" data-id="${map.id}">🗑️</button>`;
      }

      card.innerHTML = `
        <div class="rank-badge">${rankDisplay}</div>
        ${thumbHtml}
        <div class="map-info">
          <div class="map-name">${esc(map.name)}</div>
          <div class="map-meta">
            <span class="creator">🎨 ${esc(map.creator)}</span>
            <span class="verifier">✅ ${esc(map.verifier)}</span>
            <span class="difficulty">${diffEmoji(map.difficulty)} ${esc(map.difficulty)}</span>
            ${mapIdHtml}
          </div>
        </div>
        <div class="map-actions">${actionsHtml}</div>
      `;

      card.style.opacity = '0'; card.style.transform = 'translateY(8px)';
      setTimeout(() => {
        card.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
        card.style.opacity = '1'; card.style.transform = 'translateY(0)';
      }, index * 40);

      listEl.appendChild(card);
    });
  }

  // ======== MAP CRUD ========

  let currentScreenshotData = null;

  function openAddModal() {
    editingMapId = null;
    $('#modalTitle').textContent = '🗺️ 새 맵 등록';
    $('#modalSave').textContent = '💾 저장하기';
    clearMapForm();
    openModal('addMapModal');
  }

  function openEditModal(mapId) {
    const map = maps.find(m => m.id === mapId);
    if (!map) return;
    editingMapId = mapId;
    $('#modalTitle').textContent = '✏️ 맵 수정';
    $('#modalSave').textContent = '💾 수정하기';

    $('#mapName').value = map.name || '';
    $('#mapCreator').value = map.creator || '';
    $('#mapVerifier').value = map.verifier || '';
    $('#mapDifficulty').value = map.difficulty || 'Hard Demon';
    $('#mapId').value = map.map_id || '';
    $('#mapDescription').value = map.description || '';
    $('#videoUrl').value = map.video_url || '';

    if (map.screenshot) {
      $('#screenshotPreview').src = map.screenshot;
      $('#screenshotPreview').classList.add('visible');
      $('#screenshotUpload').classList.add('has-file');
    }

    openModal('addMapModal');
  }

  function clearMapForm() {
    $('#mapName').value = '';
    $('#mapCreator').value = '';
    $('#mapVerifier').value = '';
    $('#mapDifficulty').value = 'Hard Demon';
    $('#mapId').value = '';
    $('#mapDescription').value = '';
    $('#videoUrl').value = '';
    $('#screenshotInput').value = '';
    $('#screenshotPreview').src = '';
    $('#screenshotPreview').classList.remove('visible');
    $('#screenshotUpload').classList.remove('has-file');
    $('#screenshotUpload').querySelector('.upload-text').textContent = '클릭해서 이미지 올리기';
    currentScreenshotData = null;
  }

  async function saveMap() {
    const name = $('#mapName').value.trim();
    const creator = $('#mapCreator').value.trim();
    const verifier = $('#mapVerifier').value.trim();

    if (!name) { toast('맵 이름을 입력해줘!', 'error'); return; }
    if (!creator) { toast('제작자를 입력해줘!', 'error'); return; }
    if (!verifier) { toast('베리파이어를 입력해줘!', 'error'); return; }

    let screenshot = currentScreenshotData || '';
    if (!screenshot && editingMapId) {
      const existing = maps.find(m => m.id === editingMapId);
      if (existing) screenshot = existing.screenshot || '';
    }

    const params = {
      p_token: currentUser.session_token,
      p_name: name,
      p_creator: creator,
      p_verifier: verifier,
      p_difficulty: $('#mapDifficulty').value,
      p_map_id: $('#mapId').value.trim(),
      p_description: $('#mapDescription').value.trim(),
      p_screenshot: screenshot,
      p_video_type: 'youtube',
      p_video_url: $('#videoUrl').value.trim()
    };

    try {
      if (editingMapId) {
        const { error } = await sb.rpc('update_map', { ...params, p_target_id: editingMapId });
        if (error) throw error;
        toast(`"${name}" 수정 완료!`);
      } else {
        const { error } = await sb.rpc('add_map', params);
        if (error) throw error;
        toast(`"${name}" 등록 완료! 🎉`);
      }
      closeModal('addMapModal');
      await loadMaps();
    } catch (e) {
      if ((e.message || '').includes('UNAUTHORIZED')) toast('권한이 없어!', 'error');
      else toast('저장 실패: ' + (e.message || ''), 'error');
    }
  }

  async function deleteMap(mapId) {
    const map = maps.find(m => m.id === mapId);
    if (!map || !confirm(`"${map.name}" 맵을 정말 삭제할까?`)) return;

    try {
      const { error } = await sb.rpc('delete_map', { p_token: currentUser.session_token, p_target_id: mapId });
      if (error) throw error;
      toast(`"${map.name}" 삭제 완료.`);
      await loadMaps();
    } catch (e) {
      if ((e.message || '').includes('UNAUTHORIZED')) toast('권한이 없어!', 'error');
      else toast('삭제 실패: ' + (e.message || ''), 'error');
    }
  }

  async function moveMap(mapId, direction) {
    const fn = direction === 'up' ? 'move_map_up' : 'move_map_down';
    try {
      const { error } = await sb.rpc(fn, { p_token: currentUser.session_token, p_target_id: mapId });
      if (error) throw error;
      await loadMaps();
    } catch (e) {
      if ((e.message || '').includes('UNAUTHORIZED')) toast('권한이 없어!', 'error');
      else toast('순위 변경 실패!', 'error');
    }
  }

  // ======== VOTING ========

  async function loadMyVotes() {
    myVotes.clear();
    if (!isLoggedIn()) return;
    try {
      const { data, error } = await sb.rpc('get_my_votes', { p_token: currentUser.session_token });
      if (!error && data) {
        data.forEach(id => myVotes.add(id));
      }
    } catch (e) { console.error('Failed to load votes', e); }
  }

  async function toggleVote(mapId) {
    if (!isLoggedIn()) {
      toast('투표하려면 먼저 로그인해줘!', 'error');
      return;
    }
    
    const btn = $(`button[data-action="vote"][data-id="${mapId}"]`);
    const countSpan = btn ? btn.querySelector('.vote-count') : null;
    let currentCount = countSpan ? parseInt(countSpan.textContent) || 0 : 0;
    
    const wasVoted = myVotes.has(mapId);
    if (wasVoted) {
      myVotes.delete(mapId);
      if (btn) { btn.classList.remove('voted'); countSpan.textContent = Math.max(0, currentCount - 1); }
    } else {
      myVotes.add(mapId);
      if (btn) { btn.classList.add('voted'); countSpan.textContent = currentCount + 1; }
    }

    try {
      const { data, error } = await sb.rpc('toggle_map_vote', {
        p_token: currentUser.session_token,
        p_map_id: mapId
      });
      if (error) throw error;
      
      if (data.voted) myVotes.add(mapId); else myVotes.delete(mapId);
      if (btn && countSpan) {
        if (data.voted) btn.classList.add('voted'); else btn.classList.remove('voted');
        countSpan.textContent = data.vote_count;
      }
    } catch (e) {
      toast('투표 처리 실패!', 'error');
      await loadMyVotes();
      renderMaps();
    }
  }

  // ======== DETAIL VIEW ========

  let currentDetailId = null;

  function showDetail(mapId) {
    const map = maps.find(m => m.id === mapId);
    if (!map) return;
    currentDetailId = mapId;

    $('#detailTitle').textContent = `#${map.rank} ${map.name}`;
    if (can('edit')) show('#detailEditBtn'); else hide('#detailEditBtn');

    let html = '';
    if (map.screenshot) html += `<img class="detail-thumbnail" src="${map.screenshot}" alt="${esc(map.name)}">`;

    html += `<div class="detail-info-grid">
      <div class="detail-info-item"><div class="label">순위</div><div class="value rank-val">#${map.rank}</div></div>
      <div class="detail-info-item"><div class="label">난이도</div><div class="value difficulty-val">${diffEmoji(map.difficulty)} ${esc(map.difficulty)}</div></div>
      <div class="detail-info-item"><div class="label">제작자</div><div class="value creator-val">${esc(map.creator)}</div></div>
      <div class="detail-info-item"><div class="label">베리파이어</div><div class="value verifier-val">${esc(map.verifier)}</div></div>
    </div>`;

    if (map.map_id) html += `<div class="detail-info-item"><div class="label">맵 ID</div><div class="value">${esc(map.map_id)}</div></div>`;
    if (map.description) html += `<div class="detail-description">${esc(map.description)}</div>`;

    if (map.video_url) {
      const vid = parseYT(map.video_url);
      if (vid) html += `<div class="detail-video-container"><iframe src="https://www.youtube.com/embed/${vid}" allowfullscreen></iframe></div>`;
    }

    $('#detailBody').innerHTML = html;
    openModal('detailModal');
    loadMapComments(mapId);
  }

  function parseYT(url) {
    if (!url) return null;
    const patterns = [/youtu\.be\/([a-zA-Z0-9_-]{11})/, /youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})/, /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/, /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/];
    for (const p of patterns) { const m = url.match(p); if (m) return m[1]; }
    return null;
  }

  // ======== COMMENTS ========

  async function loadMapComments(mapId) {
    $('#commentList').innerHTML = '<div style="text-align:center; padding:10px; color:var(--text-muted);">로딩 중...</div>';
    if (isLoggedIn()) {
      show('#commentInputArea');
      hide('#commentLoginHint');
    } else {
      hide('#commentInputArea');
      show('#commentLoginHint');
    }

    try {
      const { data, error } = await sb.rpc('get_map_comments', { p_map_id: mapId });
      if (error) throw error;
      renderComments(data || []);
    } catch (e) {
      $('#commentList').innerHTML = '<div style="color:var(--neon-pink);">댓글을 불러오지 못했어!</div>';
    }
  }

  function renderComments(comments) {
    const list = $('#commentList');
    list.innerHTML = '';
    if (comments.length === 0) {
      list.innerHTML = '<div style="text-align:center; padding:10px; color:var(--text-muted);">아직 댓글이 없어. 첫 댓글을 남겨봐!</div>';
      return;
    }
    
    comments.forEach(c => {
      const isMine = currentUser && c.author_id === currentUser.id;
      const canDel = isMine || can('edit'); // admin can delete
      const dateStr = new Date(c.created_at).toLocaleString('ko-KR');
      
      const card = document.createElement('div');
      card.className = 'comment-card';
      card.innerHTML = `
        <div class="comment-header">
          <span class="comment-author">${esc(c.author_name)}</span>
          <span class="comment-time">${dateStr}</span>
        </div>
        <div class="comment-content">${esc(c.content).replace(/\n/g, '<br>')}</div>
        ${canDel ? `<div class="comment-actions"><button class="btn-delete-comment" data-delete-comment="${c.id}">삭제</button></div>` : ''}
      `;
      list.appendChild(card);
    });
  }

  async function submitComment() {
    if (!currentDetailId) return;
    const content = $('#commentInput').value.trim();
    if (!content) { toast('내용을 입력해줘!', 'error'); return; }

    try {
      const { data, error } = await sb.rpc('add_map_comment', {
        p_token: currentUser.session_token,
        p_map_id: currentDetailId,
        p_content: content
      });
      if (error) throw error;
      $('#commentInput').value = '';
      loadMapComments(currentDetailId);
      toast('댓글을 남겼어! 💬');
    } catch (e) {
      toast('댓글 달기 실패: ' + (e.message || ''), 'error');
    }
  }

  async function deleteComment(commentId) {
    if (!confirm('정말 이 댓글을 삭제할까?')) return;
    try {
      const { error } = await sb.rpc('delete_map_comment', {
        p_token: currentUser.session_token,
        p_comment_id: commentId
      });
      if (error) throw error;
      toast('댓글이 삭제되었어.');
      if (currentDetailId) loadMapComments(currentDetailId);
    } catch (e) {
      toast('댓글 삭제 실패!', 'error');
    }
  }

  // ======== ADMIN PANEL ========

  async function openAdminPanel() {
    openModal('adminModal');
    show('#adminLoading'); $('#userList').innerHTML = '';

    try {
      const { data, error } = await sb.rpc('get_all_users', { p_token: currentUser.session_token });
      if (error) throw error;

      hide('#adminLoading');
      const users = data || [];
      $('#totalUsers').textContent = users.length;
      renderUserList(users);
    } catch (e) {
      hide('#adminLoading');
      toast('유저 불러오기 실패!', 'error');
    }
  }

  function renderUserList(users) {
    const listEl = $('#userList');
    listEl.innerHTML = '';

    users.forEach(user => {
      const isSelf = currentUser && user.id === currentUser.id;
      const isAdmin = user.role === 'admin';
      const isSuper = user.role === 'superadmin';
      const isMeSuper = currentUser && currentUser.role === 'superadmin';
      const card = document.createElement('div');
      card.className = 'user-card' + (isSelf ? ' is-self' : '') + (isSuper ? ' is-super' : isAdmin && !isSelf ? ' is-admin' : '');

      const roleClass = user.role;
      const roleLabel = user.role === 'superadmin' ? '🌟 최고 관리자' : user.role === 'admin' ? '👑 관리자' : user.role === 'user' ? '🎮 유저' : '👀 관전자';

      let permHtml = '';
      let actionsHtml = '';

      if (isSelf) {
        permHtml = '<span class="self-label">나 (수정 불가)</span>';
      } else if (isSuper) {
        permHtml = '<span class="self-label" style="color:var(--neon-yellow);">🌟 최고 관리자 (수정 불가)</span>';
      } else if (isAdmin && !isMeSuper) {
        permHtml = '<span class="self-label" style="color:var(--text-muted);">관리자 (수정 불가)</span>';
      } else {
        // Permission toggles
        const perms = [
          { key: 'can_add', label: '📝 등록', val: user.can_add },
          { key: 'can_edit', label: '✏️ 수정', val: user.can_edit },
          { key: 'can_delete', label: '🗑️ 삭제', val: user.can_delete },
          { key: 'can_rank', label: '↕️ 순위', val: user.can_rank }
        ];
        permHtml = '<div class="perm-grid">' + perms.map(p =>
          `<div class="perm-toggle ${p.val ? 'active' : ''}" data-user-id="${user.id}" data-perm="${p.key}">
            <span class="perm-check">${p.val ? '✅' : '⬜'}</span> ${p.label}
          </div>`
        ).join('') + '</div>';

        // Role toggle button
        if (isAdmin && isMeSuper) {
          actionsHtml += `<button class="btn btn-danger" data-demote="${user.id}" style="font-size:0.78rem;">🎮 유저로 강등</button>`;
        } else if (user.role === 'viewer') {
          actionsHtml += `<button class="btn btn-secondary" data-promote="${user.id}" style="font-size:0.78rem;">🎮 유저로 승격</button>`;
        } else if (user.role === 'user') {
          actionsHtml += `<button class="btn btn-danger" data-demote="${user.id}" style="font-size:0.78rem;">👀 관전자로 변경</button>`;
        }

        actionsHtml += `<button class="btn btn-danger" data-delete-user="${user.id}" title="계정 삭제" style="font-size:0.78rem; margin-left:5px;">🗑️</button>`;
      }

      const scoreControls = !isSelf && (isMeSuper || (currentUser.role === 'admin' && !isSuper)) 
        ? `<div style="display:flex; gap:5px; margin-top:5px;">
            <button class="btn btn-secondary" data-score-down="${user.id}" style="padding:2px 5px; font-size:0.8rem;">➖</button>
            <button class="btn btn-secondary" data-score-up="${user.id}" style="padding:2px 5px; font-size:0.8rem;">➕</button>
           </div>`
        : '';
        
      const bioControl = !isSelf && (isMeSuper || (currentUser.role === 'admin' && !isSuper)) && user.bio
        ? `<button class="btn btn-secondary" data-clear-bio="${user.id}" style="padding:2px 5px; font-size:0.8rem; margin-top:5px;">🗑️ 자기소개 삭제</button>`
        : '';

      card.innerHTML = `
        <div class="user-card-header">
          <div class="user-card-info">
            <span class="user-card-name">${esc(user.nickname)}</span>
            <span class="user-card-role ${roleClass}">${roleLabel}</span>
            <div style="font-size:0.9rem; margin-top:3px; color:var(--neon-pink);">⭐ 점수: ${user.score || 0} ${scoreControls}</div>
          </div>
          <div class="user-card-actions">${actionsHtml}</div>
        </div>
        ${user.bio ? `<div style="font-size:0.85rem; padding:8px; background:rgba(0,0,0,0.2); border-radius:4px; margin-bottom:8px;">${esc(user.bio)}${bioControl}</div>` : ''}
        ${permHtml}
      `;

      listEl.appendChild(card);
    });
  }

  async function togglePerm(userId, permKey, users) {
    const user = users.find(u => u.id === userId);
    if (!user) return;

    const newVal = !user[permKey];
    user[permKey] = newVal;

    // If granting any permission to a viewer, auto-promote to user
    let role = user.role;
    if (role === 'viewer' && newVal) role = 'user';

    try {
      const { error } = await sb.rpc('update_user_perms', {
        p_token: currentUser.session_token,
        p_target_id: userId,
        p_role: role,
        p_can_add: user.can_add,
        p_can_edit: user.can_edit,
        p_can_delete: user.can_delete,
        p_can_rank: user.can_rank
      });
      if (error) throw error;
      user.role = role;
      renderUserList(users);
      toast('권한 변경 완료!');
    } catch (e) {
      user[permKey] = !newVal; // rollback
      toast('권한 변경 실패!', 'error');
    }
  }

  async function promoteUser(userId, users) {
    const user = users.find(u => u.id === userId);
    if (!user) return;
    try {
      const { error } = await sb.rpc('update_user_perms', {
        p_token: currentUser.session_token, p_target_id: userId, p_role: 'user',
        p_can_add: true, p_can_edit: false, p_can_delete: false, p_can_rank: false
      });
      if (error) throw error;
      user.role = 'user'; user.can_add = true; user.can_edit = false; user.can_delete = false; user.can_rank = false;
      renderUserList(users);
      toast(`${user.nickname}을(를) 유저로 승격했어!`);
    } catch (e) { toast('승격 실패!', 'error'); }
  }

  async function demoteUser(userId, users) {
    const user = users.find(u => u.id === userId);
    if (!user) return;
    const isDemotingAdmin = user.role === 'admin';
    const newRole = isDemotingAdmin ? 'user' : 'viewer';
    try {
      const { error } = await sb.rpc('update_user_perms', {
        p_token: currentUser.session_token, p_target_id: userId, p_role: newRole,
        p_can_add: isDemotingAdmin, p_can_edit: false, p_can_delete: false, p_can_rank: false
      });
      if (error) throw error;
      user.role = newRole; user.can_add = isDemotingAdmin; user.can_edit = false; user.can_delete = false; user.can_rank = false;
      renderUserList(users);
      toast(`${user.nickname}을(를) ${newRole === 'user' ? '유저로 강등' : '관전자로 변경'}했어.`);
    } catch (e) { toast('변경 실패: ' + (e.message || ''), 'error'); }
  }

  async function promoteToAdmin(userId, users) {
    const user = users.find(u => u.id === userId);
    if (!user) return;
    try {
      const { error } = await sb.rpc('update_user_perms', {
        p_token: currentUser.session_token, p_target_id: userId, p_role: 'admin',
        p_can_add: true, p_can_edit: true, p_can_delete: true, p_can_rank: true
      });
      if (error) throw error;
      user.role = 'admin'; user.can_add = true; user.can_edit = true; user.can_delete = true; user.can_rank = true;
      renderUserList(users);
      toast(`${user.nickname}을(를) 관리자로 임명했어! 👑`);
    } catch (e) { toast('관리자 임명 실패: ' + (e.message || ''), 'error'); }
  }

  // Store users for admin panel event delegation
  let adminUsers = [];

  async function openAdminPanelWithUsers() {
    openModal('adminModal');
    show('#adminLoading'); $('#userList').innerHTML = '';
    try {
      const { data, error } = await sb.rpc('get_all_users', { p_token: currentUser.session_token });
      if (error) throw error;
      hide('#adminLoading');
      adminUsers = data || [];
      $('#totalUsers').textContent = adminUsers.length;
      renderUserList(adminUsers);
    } catch (e) {
      hide('#adminLoading');
      toast('유저 불러오기 실패!', 'error');
    }
  }

  // ======== INQUIRIES ========

  async function submitInquiry() {
    const content = $('#inquiryContent').value.trim();
    if (!content) { toast('내용을 입력해줘!', 'error'); return; }

    try {
      const { error } = await sb.rpc('add_inquiry', { p_token: currentUser.session_token, p_content: content });
      if (error) throw error;
      toast('문의가 성공적으로 접수되었어! 🚀');
      closeModal('addInquiryModal');
      $('#inquiryContent').value = '';
    } catch (e) {
      toast('문의 제출 실패: ' + (e.message || ''), 'error');
    }
  }

  async function openAdminInquiries() {
    openModal('adminInquiryModal');
    show('#adminInquiryLoading'); hide('#adminInquiryEmpty'); $('#inquiryList').innerHTML = '';

    try {
      const { data, error } = await sb.rpc('get_inquiries', { p_token: currentUser.session_token });
      if (error) throw error;

      hide('#adminInquiryLoading');
      const inquiries = data || [];
      if (inquiries.length === 0) {
        show('#adminInquiryEmpty');
      } else {
        renderInquiryList(inquiries);
      }
    } catch (e) {
      hide('#adminInquiryLoading');
      toast('문의함 불러오기 실패!', 'error');
    }
  }

  function renderInquiryList(inquiries) {
    const listEl = $('#inquiryList');
    listEl.innerHTML = '';

    inquiries.forEach(inq => {
      const isResolved = inq.status === 'resolved';
      const card = document.createElement('div');
      card.className = 'inquiry-card' + (isResolved ? ' resolved' : '');
      
      const dateStr = new Date(inq.created_at).toLocaleString('ko-KR');

      let btnHtml = '';
      if (!isResolved) {
        btnHtml = `<button class="btn btn-primary" data-resolve="${inq.id}" style="padding:4px 8px; font-size:0.8rem;">✅ 완료 처리</button>`;
      }

      card.innerHTML = `
        <div class="inquiry-header">
          <span class="inquiry-author">👤 ${esc(inq.author_name)}</span>
          <span>${dateStr}</span>
        </div>
        <div class="inquiry-content">${esc(inq.content).replace(/\n/g, '<br>')}</div>
        <div class="inquiry-footer">
          <span class="inquiry-status ${inq.status}">${isResolved ? '처리 완료' : '대기 중'}</span>
          ${btnHtml}
        </div>
      `;
      listEl.appendChild(card);
    });
  }

  async function resolveInquiry(id) {
    try {
      const { error } = await sb.rpc('resolve_inquiry', { p_token: currentUser.session_token, p_inquiry_id: id });
      if (error) throw error;
      toast('문의를 완료 처리했어!');
      openAdminInquiries(); // Refresh list
    } catch (e) {
      toast('처리 실패: ' + (e.message || ''), 'error');
    }
  }

  // ======== IMAGE PROCESSING ========

  function processImage(file, cb) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('이미지 5MB 초과!', 'error'); return; }
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let { width, height } = img;
        const maxW = 600, maxH = 400;
        if (width > maxW || height > maxH) { const r = Math.min(maxW/width, maxH/height); width *= r; height *= r; }
        canvas.width = width; canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        cb(canvas.toDataURL('image/jpeg', 0.6));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  // ======== MODAL HELPERS ========

  function openModal(id) { $('#' + id).classList.add('active'); }
  function closeModal(id) { $('#' + id).classList.remove('active'); }

  // ======== PARTICLES ========

  function createParticles() {
    const c = $('#particles');
    const colors = ['var(--neon-cyan)','var(--neon-pink)','var(--neon-green)','var(--neon-purple)','var(--neon-yellow)'];
    for (let i = 0; i < 25; i++) {
      const p = document.createElement('div');
      p.className = 'particle';
      p.style.left = Math.random() * 100 + '%';
      p.style.animationDuration = (8 + Math.random() * 12) + 's';
      p.style.animationDelay = Math.random() * 10 + 's';
      p.style.background = colors[Math.floor(Math.random() * colors.length)];
      const size = (2 + Math.random() * 3) + 'px';
      p.style.width = size; p.style.height = size;
      c.appendChild(p);
    }
  }

  // ======== EVENT LISTENERS ========

  function initEvents() {
    // Auth tabs
    $('#loginTab').addEventListener('click', () => {
      $('#loginTab').classList.add('active'); $('#signupTab').classList.remove('active');
      show('#loginForm'); hide('#signupForm');
    });
    $('#signupTab').addEventListener('click', () => {
      $('#signupTab').classList.add('active'); $('#loginTab').classList.remove('active');
      show('#signupForm'); hide('#loginForm');
    });

    // Auth actions
    $('#loginBtn').addEventListener('click', doLogin);
    $('#signupBtn').addEventListener('click', doSignup);
    $('#guestBtn').addEventListener('click', enterAsGuest);

    // Enter key for auth forms
    $('#loginPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
    $('#signupPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSignup(); });

    $('#headerLoginBtn').addEventListener('click', showAuthScreen);
    $('#logoutBtn').addEventListener('click', doLogout);
    $('#userBadge').addEventListener('click', openProfileModal);
    $('#adminPanelBtn').addEventListener('click', openAdminPanelWithUsers);
    $('#addMapBtn').addEventListener('click', openAddModal);
    
    // Mail system
    $('#mailBtn').addEventListener('click', () => openModal('mailModal'));
    $('#mailClose').addEventListener('click', () => closeModal('mailModal'));
    $('#mailNoticeBtn').addEventListener('click', () => { closeModal('mailModal'); openNotices(); });
    $('#mailInquiryBtn').addEventListener('click', () => { closeModal('mailModal'); $('#inquiryContent').value = ''; openModal('addInquiryModal'); });
    $('#mailAdminInquiryBtn').addEventListener('click', () => { closeModal('mailModal'); openAdminInquiries(); });

    // Polls system
    $('#pollsBtn').addEventListener('click', openPolls);

    $('#adminCodeBtn').addEventListener('click', () => { 
      closeModal('profileModal');
      $('#adminCodeInput').value = ''; 
      $('#adminCodeError').classList.remove('visible'); 
      openModal('adminCodeModal'); 
    });

    // Profile modal
    $('#profileClose').addEventListener('click', () => closeModal('profileModal'));
    $('#profileCloseBtn').addEventListener('click', () => closeModal('profileModal'));
    $('#profileSuperAdminBtn').addEventListener('click', activateSuperAdmin);

    // Admin code modal
    $('#adminCodeClose').addEventListener('click', () => closeModal('adminCodeModal'));
    $('#adminCodeCancel').addEventListener('click', () => closeModal('adminCodeModal'));
    $('#adminCodeSubmit').addEventListener('click', submitAdminCode);
    $('#adminCodeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAdminCode(); });

    // Admin panel modal
    $('#adminClose').addEventListener('click', () => closeModal('adminModal'));

    // Admin panel event delegation
    $('#userList').addEventListener('click', (e) => {
      // Perm toggle
      const toggle = e.target.closest('.perm-toggle');
      if (toggle) {
        const userId = toggle.dataset.userId;
        const permKey = toggle.dataset.perm;
        togglePerm(userId, permKey, adminUsers);
        return;
      }
      // Promote
      const promoteBtn = e.target.closest('[data-promote]');
      if (promoteBtn) { promoteUser(promoteBtn.dataset.promote, adminUsers); return; }
      
      const promoteAdminBtn = e.target.closest('[data-promote-admin]');
      if (promoteAdminBtn) { promoteToAdmin(promoteAdminBtn.dataset.promoteAdmin, adminUsers); return; }

      // Demote
      const demoteBtn = e.target.closest('[data-demote]');
      if (demoteBtn) { demoteUser(demoteBtn.dataset.demote, adminUsers); return; }

      // New Admin Actions
      const deleteUserBtn = e.target.closest('[data-delete-user]');
      if (deleteUserBtn) { deleteUser(deleteUserBtn.dataset.deleteUser, adminUsers); return; }

      const scoreUpBtn = e.target.closest('[data-score-up]');
      if (scoreUpBtn) { updateUserScore(scoreUpBtn.dataset.scoreUp, 10, adminUsers); return; }

      const scoreDownBtn = e.target.closest('[data-score-down]');
      if (scoreDownBtn) { updateUserScore(scoreDownBtn.dataset.scoreDown, -10, adminUsers); return; }

      const clearBioBtn = e.target.closest('[data-clear-bio]');
      if (clearBioBtn) { clearUserBio(clearBioBtn.dataset.clearBio, adminUsers); return; }
    });

    // Map modal
    $('#modalClose').addEventListener('click', () => closeModal('addMapModal'));
    $('#modalCancel').addEventListener('click', () => closeModal('addMapModal'));
    $('#modalSave').addEventListener('click', saveMap);

    // Detail modal
    $('#detailClose').addEventListener('click', () => closeModal('detailModal'));
    $('#detailCloseBtn').addEventListener('click', () => closeModal('detailModal'));
    $('#detailEditBtn').addEventListener('click', () => {
      closeModal('detailModal');
      if (currentDetailId) openEditModal(currentDetailId);
    });

    // Comments
    $('#commentSubmitBtn').addEventListener('click', submitComment);
    $('#commentInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitComment();
    });
    $('#commentList').addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-delete-comment]');
      if (delBtn) deleteComment(delBtn.dataset.deleteComment);
    });

    // Inquiry modals
    $('#inquiryClose').addEventListener('click', () => closeModal('addInquiryModal'));
    $('#inquiryCancel').addEventListener('click', () => closeModal('addInquiryModal'));
    $('#inquirySubmit').addEventListener('click', submitInquiry);

    $('#adminInquiryClose').addEventListener('click', () => closeModal('adminInquiryModal'));
    
    // Admin inquiry delegation
    $('#inquiryList').addEventListener('click', (e) => {
      const resolveBtn = e.target.closest('[data-resolve]');
      if (resolveBtn) {
        resolveInquiry(resolveBtn.dataset.resolve);
      }
    });

    // Screenshot upload
    $('#screenshotInput').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) processImage(file, (data) => {
        currentScreenshotData = data;
        $('#screenshotPreview').src = data;
        $('#screenshotPreview').classList.add('visible');
        $('#screenshotUpload').classList.add('has-file');
        $('#screenshotUpload').querySelector('.upload-text').textContent = '✅ 업로드 완료!';
      });
    });

    // Map list event delegation
    $('#mapList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      switch (action) {
        case 'view': showDetail(id); break;
        case 'up': moveMap(id, 'up'); break;
        case 'down': moveMap(id, 'down'); break;
        case 'delete': deleteMap(id); break;
        case 'vote': toggleVote(id); break;
      }
    });

    // Close modals on overlay click
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.classList.remove('active');
      });
    });

    // Escape closes modals
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
      }
    });

    // Profile Bio
    $('#editBioBtn').addEventListener('click', () => {
      hide('#profileModalBio'); hide('#editBioBtn');
      show('#profileModalBioEdit'); show('#saveBioBtn');
    });
    $('#saveBioBtn').addEventListener('click', async () => {
      const newBio = $('#profileModalBioEdit').value.trim();
      try {
        const { error } = await sb.rpc('update_bio', { p_token: currentUser.session_token, p_bio: newBio });
        if (error) throw error;
        currentUser.bio = newBio;
        $('#profileModalBio').textContent = newBio || '자기소개가 없습니다.';
        hide('#profileModalBioEdit'); hide('#saveBioBtn');
        show('#profileModalBio'); show('#editBioBtn');
        toast('자기소개를 수정했어! ✨');
      } catch (e) { toast('자기소개 수정 실패!', 'error'); }
    });

    // Notices
    $('#noticesClose').addEventListener('click', () => closeModal('noticesModal'));
    $('#addNoticeBtn').addEventListener('click', () => { $('#noticeContent').value = ''; $('#noticeImage').value = ''; openModal('createNoticeModal'); });
    $('#createNoticeClose').addEventListener('click', () => closeModal('createNoticeModal'));
    $('#createNoticeCancel').addEventListener('click', () => closeModal('createNoticeModal'));
    $('#createNoticeSubmit').addEventListener('click', submitNotice);

    // Polls
    $('#pollsClose').addEventListener('click', () => closeModal('pollsModal'));
    $('#addPollBtn').addEventListener('click', () => { $('#pollContent').value = ''; $('#pollImage').value = ''; openModal('createPollModal'); });
    $('#createPollClose').addEventListener('click', () => closeModal('createPollModal'));
    $('#createPollCancel').addEventListener('click', () => closeModal('createPollModal'));
    $('#createPollSubmit').addEventListener('click', submitPoll);
    $('#pollList').addEventListener('click', (e) => {
      const voteBtn = e.target.closest('[data-poll-vote]');
      if (voteBtn) {
        votePollBtn(voteBtn.dataset.pollId, voteBtn.dataset.pollVote);
      }
    });
  }

  // ======== ADMIN ACTIONS ========
  
  async function deleteUser(userId, users) {
    if (!confirm('정말 이 유저를 영구 삭제(강퇴)할까?')) return;
    try {
      const { error } = await sb.rpc('delete_user', { p_token: currentUser.session_token, p_target_id: userId });
      if (error) throw error;
      toast('유저를 삭제했어.');
      renderUserList(users.filter(u => u.id !== userId));
    } catch (e) { toast('유저 삭제 실패: ' + (e.message || ''), 'error'); }
  }

  async function updateUserScore(userId, amount, users) {
    const user = users.find(u => u.id === userId);
    if (!user) return;
    try {
      const { error } = await sb.rpc('update_user_score', { p_token: currentUser.session_token, p_target_id: userId, p_amount: amount });
      if (error) throw error;
      user.score = Math.max(-1000, Math.min(1000, (user.score || 0) + amount));
      renderUserList(users);
      toast(`점수를 ${amount > 0 ? '올렸어' : '내렸어'}.`);
    } catch (e) { toast('점수 변경 실패!', 'error'); }
  }

  async function clearUserBio(userId, users) {
    if (!confirm('이 유저의 자기소개를 지울까?')) return;
    const user = users.find(u => u.id === userId);
    if (!user) return;
    try {
      const { error } = await sb.rpc('clear_bio', { p_token: currentUser.session_token, p_target_id: userId });
      if (error) throw error;
      user.bio = '';
      renderUserList(users);
      toast('자기소개를 삭제했어.');
    } catch (e) { toast('자기소개 삭제 실패!', 'error'); }
  }

  // ======== NOTICES ========
  
  async function openNotices() {
    openModal('noticesModal');
    $('#noticeList').innerHTML = '<div style="text-align:center; padding:20px;">로딩 중...</div>';
    try {
      const { data, error } = await sb.rpc('get_notices');
      if (error) throw error;
      renderNotices(data || []);
    } catch (e) { $('#noticeList').innerHTML = '<div style="color:red; text-align:center;">공지를 불러오지 못했어!</div>'; }
  }

  function renderNotices(notices) {
    const list = $('#noticeList');
    list.innerHTML = '';
    if (notices.length === 0) { list.innerHTML = '<div style="text-align:center; padding:20px; color:var(--text-muted);">등록된 공지가 없어.</div>'; return; }
    
    notices.forEach(n => {
      const dateStr = new Date(n.created_at).toLocaleString('ko-KR');
      const imgHtml = n.image_url ? `<img src="${n.image_url}" style="max-width:100%; border-radius:8px; margin-top:10px;">` : '';
      list.innerHTML += `
        <div style="background:rgba(255,255,255,0.05); padding:15px; border-radius:8px;">
          <div style="font-size:0.8rem; color:var(--neon-yellow); margin-bottom:5px;">📢 ${esc(n.author_name)} | ${dateStr}</div>
          <div style="font-size:1rem; white-space:pre-wrap;">${esc(n.content)}</div>
          ${imgHtml}
        </div>
      `;
    });
  }

  async function submitNotice() {
    const content = $('#noticeContent').value.trim();
    if (!content) { toast('내용을 입력해줘!', 'error'); return; }
    const imgUrl = $('#noticeImage').value.trim();
    try {
      const { error } = await sb.rpc('add_notice', { p_token: currentUser.session_token, p_content: content, p_image_url: imgUrl });
      if (error) throw error;
      toast('공지를 성공적으로 등록했어! 📢');
      closeModal('createNoticeModal');
      openNotices();
    } catch (e) { toast('공지 등록 실패!', 'error'); }
  }

  // ======== POLLS ========
  
  async function openPolls() {
    openModal('pollsModal');
    $('#pollList').innerHTML = '<div style="text-align:center; padding:20px;">로딩 중...</div>';
    try {
      const { data, error } = await sb.rpc('get_polls', { p_token: currentUser ? currentUser.session_token : '' });
      if (error) throw error;
      renderPolls(data || []);
    } catch (e) { $('#pollList').innerHTML = '<div style="color:red; text-align:center;">투표를 불러오지 못했어!</div>'; }
  }

  function renderPolls(polls) {
    const list = $('#pollList');
    list.innerHTML = '';
    if (polls.length === 0) { list.innerHTML = '<div style="text-align:center; padding:20px; color:var(--text-muted);">진행 중인 투표가 없어.</div>'; return; }
    
    polls.forEach(p => {
      const dateStr = new Date(p.created_at).toLocaleString('ko-KR');
      const imgHtml = p.image_url ? `<img src="${p.image_url}" style="max-width:100%; border-radius:8px; margin-top:10px;">` : '';
      
      const vClass = p.my_vote === 'v' ? 'btn-primary' : 'btn-secondary';
      const xClass = p.my_vote === 'x' ? 'btn-primary' : 'btn-secondary';
      
      list.innerHTML += `
        <div style="background:rgba(255,255,255,0.05); padding:15px; border-radius:8px;">
          <div style="font-size:0.8rem; color:var(--neon-cyan); margin-bottom:5px;">📊 ${esc(p.author_name)} | ${dateStr}</div>
          
          <div style="font-size:0.85rem; color:var(--neon-pink); margin-bottom:5px; font-weight:bold;">
            현재 결과: ⭕ 찬성 ${p.vote_v}명 / ❌ 반대 ${p.vote_x}명
          </div>
          
          <div style="font-size:1rem; white-space:pre-wrap; margin-bottom:10px;">${esc(p.content)}</div>
          ${imgHtml}
          
          <div style="display:flex; gap:10px; margin-top:15px;">
            <button class="btn ${vClass}" data-poll-vote="v" data-poll-id="${p.id}" style="flex:1; justify-content:center; font-size:1.1rem;">⭕ 찬성</button>
            <button class="btn ${xClass}" data-poll-vote="x" data-poll-id="${p.id}" style="flex:1; justify-content:center; font-size:1.1rem;">❌ 반대</button>
          </div>
        </div>
      `;
    });
  }

  async function submitPoll() {
    const content = $('#pollContent').value.trim();
    if (!content) { toast('투표 주제를 입력해줘!', 'error'); return; }
    const imgUrl = $('#pollImage').value.trim();
    try {
      const { error } = await sb.rpc('add_poll', { p_token: currentUser.session_token, p_content: content, p_image_url: imgUrl });
      if (error) throw error;
      toast('투표를 성공적으로 개설했어! 📊');
      closeModal('createPollModal');
      openPolls();
    } catch (e) { toast('투표 개설 실패!', 'error'); }
  }

  async function votePollBtn(pollId, voteType) {
    if (!isLoggedIn()) { toast('로그인해야 투표할 수 있어!', 'error'); return; }
    try {
      const { error } = await sb.rpc('vote_poll', { p_token: currentUser.session_token, p_poll_id: pollId, p_vote_type: voteType });
      if (error) throw error;
      openPolls(); // Refresh list to get new counts and state
    } catch (e) { toast('투표 처리 실패!', 'error'); }
  }

  // ======== INIT ========

  async function init() {
    createParticles();
    initEvents();

    // Try to restore session
    const restored = await restoreSession();
    if (restored) {
      enterApp();
    } else {
      showAuthScreen();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
