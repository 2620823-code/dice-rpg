/* DICE RPG friend codes, friend list, and text-only chat UI. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  // Friend/account REST requests go directly to Cloudflare D1. Render is only the Socket.IO transport.
  const apiServer = String(window.DICE_RPG_API_URL || window.DICE_RPG_SERVER_URL || '').replace(/\/+$/, '');
  const state = { friends: [], selectedFriend: null, lastMessageId: 0, pollTimer: null, code: '', chatManuallyOpen: false };
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const token = () => localStorage.getItem('diceRpgOnlineToken') || '';
  async function api(path, options = {}) {
    let response;
    try {
      response = await fetch(apiServer + path, {
        method: options.method || 'GET',
        headers: { ...(options.body ? {'Content-Type':'application/json'} : {}), ...(token() ? {Authorization:'Bearer ' + token()} : {}) },
        ...(options.body ? {body: JSON.stringify(options.body)} : {})
      });
    } catch (error) {
      throw new Error('온라인 서버에 연결할 수 없습니다. 서버 주소와 Cloudflare API 서버 상태를 확인해 주세요. (' + (error?.message || '네트워크 오류') + ')');
    }
    const contentType = response.headers.get('content-type') || '';
    const raw = await response.text();
    let data = null;
    if (raw && contentType.toLowerCase().includes('application/json')) {
      try { data = JSON.parse(raw); } catch (_) {}
    }
    if (!data || typeof data !== 'object') {
      const preview = raw.replace(/\\s+/g, ' ').trim().slice(0, 140);
      throw new Error('서버가 JSON이 아닌 응답을 반환했습니다. HTTP ' + response.status + ', Content-Type: ' + (contentType || '없음') + (preview ? ', 응답: ' + preview : '') + '. Cloudflare API 서버 로그를 확인해 주세요.');
    }
    if (!response.ok) throw new Error(data.error || ('서버 요청 실패 (HTTP ' + response.status + ')'));
    return data;
  }
  function ensureStyles() {
    if ($('diceFriendStyles')) return;
    const style = document.createElement('style');
    style.id = 'diceFriendStyles';
    style.textContent = `
      .df-panel{margin-top:18px;padding:14px;border:1px solid #49617e;border-radius:12px;background:#101d2d}
      .df-panel h3{margin:0 0 10px;font-size:17px}.df-row{display:flex;gap:8px;flex-wrap:wrap;margin:9px 0}
      .df-row input{min-width:0;flex:1;padding:10px;border:1px solid #526b88;border-radius:8px;background:#0b1420;color:#fff;font:inherit}
      .df-btn{padding:9px 12px;border:1px solid #7294bd;border-radius:8px;background:#31547b;color:#fff;font:inherit;font-weight:700;cursor:pointer}
      .df-code{padding:12px;text-align:center;font-size:25px;font-weight:900;letter-spacing:.15em;color:#b8d8ff;border:1px dashed #7294bd;border-radius:9px;user-select:all}
      .df-list{display:grid;gap:7px;margin-top:10px}.df-friend{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 10px;background:#17283b;border:1px solid #405873;border-radius:8px}
      .df-muted{font-size:12px;color:#a9b5c7}.df-error{color:#ffaaaa;font-size:12px;min-height:18px}
      #diceFriendChat{position:fixed;z-index:10000;right:18px;bottom:18px;width:min(390px,calc(100vw - 28px));font-size:14px}
      #diceFriendChatToggle{width:100%;padding:11px 14px;border:1px solid #8aadd8;border-radius:10px;background:#29466e;color:#fff;font-weight:800;cursor:pointer}
      #diceFriendChatBody{margin-top:7px;padding:12px;border:1px solid #7897bb;border-radius:12px;background:#101a29;box-shadow:0 12px 35px #000b;max-height:min(70vh,560px);display:flex;flex-direction:column;gap:8px}
      #diceFriendChatMessagesWrap{min-height:0}
      #diceFriendMessages{height:min(300px,42vh);min-height:160px;overflow:auto;display:flex;flex-direction:column;gap:7px;padding:9px;background:#0a1320;border-radius:8px}
      .df-msg{max-width:88%;padding:7px 9px;border-radius:9px;background:#24364c;overflow-wrap:anywhere}
      .df-msg.mine{align-self:flex-end;background:#31547b}.df-msg small{display:block;color:#c2d1e3;font-size:10px;margin-bottom:2px}
      #diceFriendChatForm{display:flex;gap:6px;margin-top:8px}#diceFriendChatInput{min-width:0;flex:1;padding:9px;border:1px solid #526b88;border-radius:8px;background:#0b1420;color:#fff;font:inherit}
      #diceFriendChat[hidden],#diceFriendChatBody[hidden]{display:none!important}
      @media(max-width:600px){#diceFriendChat{right:8px;bottom:8px;width:calc(100vw - 16px)}#diceFriendChatBody{max-height:72vh}#diceFriendMessages{height:38vh;min-height:140px}}
    `;
    document.head.appendChild(style);
  }
  function ensureLobbyUI() {
    const lobby = $('onlineLobbyView');
    if (!lobby || $('diceFriendPanel')) return;
    const panel = document.createElement('section');
    panel.id = 'diceFriendPanel';
    panel.className = 'df-panel';
    panel.innerHTML = `
      <h3>친구</h3>
      <p class="df-muted">친구 코드를 발급해 전달하거나, 받은 코드를 입력해 친구를 추가하세요. 코드는 15분 동안 유효합니다.</p>
      <div class="df-row"><button type="button" class="df-btn" id="dfCreateCode">내 친구 코드 발급</button></div>
      <div id="dfMyCode" class="df-code" hidden></div>
      <div class="df-row"><input id="dfFriendCode" maxlength="7" autocomplete="off" placeholder="친구 코드 7자리" aria-label="친구 코드"><button type="button" class="df-btn" id="dfAddFriend">친구 추가</button></div>
      <div id="dfStatus" class="df-error" role="status" aria-live="polite"></div>
      <div id="dfFriendList" class="df-list"><span class="df-muted">친구 목록을 불러오는 중...</span></div>`;
    lobby.appendChild(panel);
    $('dfCreateCode').addEventListener('click', async () => {
      try {
        const data = await api('/api/friends/code', {method:'POST', body:{}});
        $('dfMyCode').hidden = false;
        $('dfMyCode').textContent = data.code;
        $('dfStatus').textContent = '친구에게 이 코드를 전달하세요.';
      } catch (error) { $('dfStatus').textContent = error.message; }
    });
    $('dfAddFriend').addEventListener('click', async () => {
      const code = $('dfFriendCode').value.trim().toUpperCase();
      try {
        const data = await api('/api/friends/add', {method:'POST', body:{code}});
        $('dfFriendCode').value = '';
        $('dfStatus').textContent = data.friend.name + '님을 친구로 추가했습니다.';
        await loadFriends();
      } catch (error) { $('dfStatus').textContent = error.message; }
    });
  }
  async function loadFriends() {
    if (!$('onlineLobbyView') || $('onlineLobbyView').hidden || !token()) return;
    ensureLobbyUI();
    try {
      const data = await api('/api/friends');
      state.friends = data.friends || [];
      const list = $('dfFriendList');
      if (!list) return;
      list.innerHTML = state.friends.length ? state.friends.map(friend => `
        <div class="df-friend"><span>${escapeHtml(friend.name)} <span class="df-muted">(${escapeHtml(friend.id)})</span></span>
        <button type="button" class="df-btn" data-df-friend="${escapeHtml(friend.id)}">대화</button></div>`).join('') : '<span class="df-muted">아직 등록된 친구가 없습니다.</span>';
      // The list is re-rendered after every refresh; click handling is delegated once in init().
    } catch (error) {
      const status = $('dfStatus'); if (status) status.textContent = error.message;
    }
  }
  function ensureChatUI() {
    if ($('diceFriendChat')) return;
    const chat = document.createElement('aside');
    chat.id = 'diceFriendChat';
    chat.hidden = true;
    chat.innerHTML = `
      <button type="button" id="diceFriendChatToggle">친구와 대화</button>
      <div id="diceFriendChatBody" hidden>
        <div class="df-row" style="justify-content:space-between;align-items:center;margin-top:0"><strong id="diceFriendChatTitle">대화</strong><button type="button" class="df-btn" id="diceFriendChatClose">닫기</button></div>
        <div id="diceFriendMessages" aria-live="polite"></div>
        <form id="diceFriendChatForm"><input id="diceFriendChatInput" maxlength="1000" placeholder="메시지 입력" autocomplete="off" required><button class="df-btn" type="submit">전송</button></form>
        <div class="df-muted">문자 메시지만 보낼 수 있습니다. 최대 1,000자.</div>
      </div>`;
    document.body.appendChild(chat);
    $('diceFriendChatToggle').onclick = () => { const body = $('diceFriendChatBody'); body.hidden = !body.hidden; if (!body.hidden) pollMessages(false); };
    $('diceFriendChatClose').onclick = () => { state.chatManuallyOpen = false; $('diceFriendChatBody').hidden = true; $('diceFriendChat').hidden = true; };
    $('diceFriendChatForm').addEventListener('submit', async event => {
      event.preventDefault();
      const friendId = state.selectedFriend;
      const input = $('diceFriendChatInput');
      const body = input.value.trim();
      if (!friendId || !body) return;
      try {
        const data = await api('/api/friends/' + encodeURIComponent(friendId) + '/messages', {method:'POST', body:{body}});
        appendMessage(data.message, true);
        input.value = '';
      } catch (error) { $('diceFriendChatTitle').textContent = error.message; }
    });
  }
  function appendMessage(message, mine) {
    const box = $('diceFriendMessages');
    if (!box || !message) return;
    if (box.querySelector('[data-message-id="' + message.id + '"]')) return;
    const item = document.createElement('div');
    item.className = 'df-msg' + (mine ? ' mine' : '');
    item.dataset.messageId = String(message.id);
    const sender = document.createElement('small');
    sender.textContent = mine ? '나' : '친구';
    const body = document.createElement('div');
    body.textContent = message.body;
    item.append(sender, body);
    box.appendChild(item);
    box.scrollTop = box.scrollHeight;
    state.lastMessageId = Math.max(state.lastMessageId, Number(message.id) || 0);
  }
  async function openChat(friendId) {
    const friend = state.friends.find(item => item.id === friendId);
    if (!friend) return;
    state.selectedFriend = friendId;
    state.chatManuallyOpen = true;
    state.lastMessageId = 0;
    ensureChatUI();
    $('diceFriendChat').hidden = false;
    $('diceFriendChatBody').hidden = false;
    $('diceFriendChatTitle').textContent = friend.name + ' 님과의 대화';
    $('diceFriendMessages').innerHTML = '<div class="df-muted">대화 내용을 불러오는 중...</div>';
    $('diceFriendChatInput').focus();
    await pollMessages(true);
  }
  async function pollMessages(initial = false) {
    if (!state.selectedFriend || !token()) return;
    try {
      const query = initial ? '' : '?after=' + state.lastMessageId;
      const data = await api('/api/friends/' + encodeURIComponent(state.selectedFriend) + '/messages' + query);
      if (initial) $('diceFriendMessages').innerHTML = '';
      const messages = data.messages || [];
      messages.forEach(message => appendMessage(message, message.senderId === currentUserId()));
      if (initial && messages.length === 0) $('diceFriendMessages').innerHTML = '<div class="df-muted">아직 대화가 없습니다. 첫 메시지를 보내 보세요.</div>';
    } catch (error) {
      const title = $('diceFriendChatTitle'); if (title) title.textContent = error.message;
    }
  }
  function currentUserId() {
    const online = window.DICE_RPG_ONLINE_STATE;
    if (online?.user?.id) return online.user.id;
    try {
      const payload = token().split('.')[1];
      if (payload) return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).sub || '';
    } catch (_) {}
    return '';
  }
  function updateBattleChat() {
    const online = window.DICE_RPG_ONLINE_STATE;
    const app = $('gameApp');
    const inBattle = !!(online?.room && app?.classList.contains('active'));
    ensureChatUI();
    // A chat opened from the friend list stays visible until the user closes it.
    if (state.chatManuallyOpen) return;
    if (!inBattle) {
      if ($('diceFriendChat')) $('diceFriendChat').hidden = true;
      return;
    }
    const me = currentUserId();
    const opponent = online.room.players?.find(player => player.id !== me);
    if (!opponent) return;
    const isFriend = state.friends.some(friend => friend.id === opponent.id);
    $('diceFriendChat').hidden = false;
    $('diceFriendChatToggle').textContent = isFriend ? '대전 채팅 · ' + opponent.name : '대전 채팅 · 친구 추가 필요';
    $('diceFriendChatToggle').disabled = !isFriend;
    if (isFriend && state.selectedFriend !== opponent.id) {
      state.selectedFriend = opponent.id;
      state.lastMessageId = 0;
      $('diceFriendChatTitle').textContent = opponent.name;
      $('diceFriendMessages').innerHTML = '';
      $('diceFriendChatBody').hidden = true;
      pollMessages(true);
    }
  }
  function startPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (state.selectedFriend && !$('diceFriendChat')?.hidden && !$('diceFriendChatBody')?.hidden) pollMessages(false);
      loadFriendsIfVisible();
      updateBattleChat();
    }, 2000);
  }
  let lastFriendsRefresh = 0;
  let friendsRefreshInFlight = false;
  async function loadFriendsIfVisible() {
    const lobby = $('onlineLobbyView');
    if (!lobby || lobby.hidden || !$('diceFriendPanel') || !token()) return;
    const now = Date.now();
    if (friendsRefreshInFlight || now - lastFriendsRefresh < 8000) return;
    friendsRefreshInFlight = true;
    lastFriendsRefresh = now;
    try {
      await loadFriends();
    } finally {
      friendsRefreshInFlight = false;
    }
  }
  function init() {
    ensureStyles();
    ensureLobbyUI();
    ensureChatUI();
    ensureLobbyUI();
    document.addEventListener('click', event => {
      const button = event.target?.closest?.('[data-df-friend]');
      if (button) openChat(button.dataset.dfFriend);
    });
    loadFriends();
    const originalOpen = $('chooseOnlineMode');
    originalOpen?.addEventListener('click', () => setTimeout(loadFriends, 300));
    $('onlineLoginTab')?.addEventListener('click', () => setTimeout(() => { if (token()) loadFriends(); }, 300));
    $('onlineAuthForm')?.addEventListener('submit', () => setTimeout(loadFriends, 700));
    $('onlineLogout')?.addEventListener('click', () => {
      state.friends = []; state.selectedFriend = null;
      if ($('diceFriendChat')) $('diceFriendChat').hidden = true;
      if ($('diceFriendPanel')) $('diceFriendPanel').remove();
    });
    const lobbyObserver = new MutationObserver(() => {
      if ($('onlineLobbyView') && !$('onlineLobbyView').hidden) loadFriends();
      updateBattleChat();
    });
    const lobby = $('onlineLobbyView');
    if (lobby) lobbyObserver.observe(lobby, {attributes:true, attributeFilter:['hidden']});
    startPolling();
    setInterval(updateBattleChat, 1000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true});
  else init();
})();