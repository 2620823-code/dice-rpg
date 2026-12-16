(() => {
  'use strict';
  if (window.__diceFriendUiLoaded) return;
  window.__diceFriendUiLoaded = true;
  const style = document.createElement('style');
  style.textContent = \`
    #diceFriendLauncher{position:fixed;right:18px;bottom:18px;z-index:99990;border:1px solid #6685ad;border-radius:999px;background:#29466e;color:#fff;padding:12px 18px;font:700 14px system-ui;box-shadow:0 5px 22px #0008}
    #diceFriendPanel{position:fixed;right:18px;bottom:76px;z-index:99991;width:min(360px,calc(100vw - 24px));height:min(520px,calc(100vh - 110px));display:flex;flex-direction:column;background:#172131;color:#f3f6fb;border:1px solid #40536b;border-radius:14px;box-shadow:0 12px 40px #000b;overflow:hidden;font:14px/1.45 system-ui}
    #diceFriendPanel[hidden],#diceFriendLauncher[hidden]{display:none}
    #diceFriendPanel button{cursor:pointer;border:1px solid #526b8a;border-radius:8px;background:#29466e;color:#fff;padding:7px 10px;font:inherit}
    #diceFriendPanel input{min-width:0;background:#0c1420;color:#fff;border:1px solid #526079;border-radius:8px;padding:9px;font:inherit}
    .df-head{display:flex;align-items:center;justify-content:space-between;padding:12px;background:#101925;border-bottom:1px solid #34445a;font-weight:800}
    .df-body{padding:12px;overflow:auto;flex:1;min-height:0}
    .df-code{background:#0c1420;border:1px solid #34445a;border-radius:9px;padding:10px;margin-bottom:12px}
    .df-code strong{font-size:18px;letter-spacing:1px}
    .df-add{display:flex;gap:6px;margin-top:8px}.df-add input{flex:1}
    .df-friend{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 0;border-bottom:1px solid #34445a}
    .df-friend .df-open{flex:1;text-align:left;background:transparent;border:0;padding:5px}
    .df-muted{color:#a9b5c7;font-size:12px}
    .df-msgs{display:flex;flex-direction:column;gap:8px;padding:10px 0}
    .df-bubble{max-width:85%;padding:8px 10px;border-radius:12px;background:#26384f;white-space:pre-wrap;overflow-wrap:anywhere}
    .df-bubble.mine{align-self:flex-end;background:#315d91}
    .df-time{font-size:10px;color:#c2cfdf;margin-top:3px}
    .df-send{display:flex;gap:6px;padding:10px;border-top:1px solid #34445a}
    .df-send input{flex:1}
    .df-empty{color:#a9b5c7;text-align:center;padding:22px 8px}
  \`;
  document.head.appendChild(style);
  const launcher = document.createElement('button');
  launcher.id = 'diceFriendLauncher';
  launcher.textContent = '친구';
  launcher.hidden = true;
  document.body.appendChild(launcher);
  const panel = document.createElement('section');
  panel.id = 'diceFriendPanel';
  panel.hidden = true;
  document.body.appendChild(panel);
  let socket = null, friends = [], activeFriend = null, messages = [], unread = {};
  const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
  const emit = (event, data) => new Promise(resolve => {
    if (!socket?.connected) return resolve({ok:false,error:'온라인 서버에 연결되어 있지 않습니다.'});
    socket.emit(event, data || {}, result => resolve(result || {ok:false,error:'서버 응답이 없습니다.'}));
  });
  function render() {
    panel.replaceChildren();
    const head = el('div','df-head');
    const left = el('div','');
    if (activeFriend) {
      const back = el('button','','←');
      back.addEventListener('click', () => { activeFriend = null; messages = []; render(); });
      head.append(back);
      left.textContent = activeFriend.name;
    } else left.textContent = '친구';
    head.append(left);
    const close = el('button','','닫기');
    close.addEventListener('click', () => { panel.hidden = true; });
    head.append(close); panel.append(head);
    const body = el('div','df-body');
    if (!activeFriend) {
      const code = el('div','df-code');
      code.append(el('div','df-muted','내 친구 코드'));
      const codeText = el('strong','',window.__diceFriendCode || '연결 중');
      code.append(codeText);
      const add = el('div','df-add');
      const input = el('input'); input.placeholder = '친구 코드 입력 (DR-XXXXXXXX)'; input.maxLength = 11; input.autocomplete = 'off';
      const addBtn = el('button','','추가');
      addBtn.addEventListener('click', async () => {
        const result = await emit('friends:add',{code:input.value});
        if (!result.ok) return alert(result.error || '친구 추가에 실패했습니다.');
        input.value = ''; await loadFriends(); alert(result.friend.name + '님을 친구로 추가했습니다.');
      });
      add.append(input,addBtn); code.append(add); body.append(code);
      body.append(el('div','df-muted','친구 목록'));
      if (!friends.length) body.append(el('div','df-empty','아직 친구가 없습니다. 친구 코드를 입력해 추가하세요.'));
      friends.forEach(friend => {
        const row = el('div','df-friend');
        const open = el('button','df-open',friend.name + (unread[friend.id] ? '  · 새 메시지' : ''));
        open.addEventListener('click', () => openChat(friend));
        const remove = el('button','','삭제');
        remove.addEventListener('click', async () => {
          if (!confirm(friend.name + '님을 친구 목록에서 삭제할까요?')) return;
          const result = await emit('friends:remove',{friendId:friend.id});
          if (!result.ok) return alert(result.error || '삭제하지 못했습니다.');
          friends = friends.filter(item => item.id !== friend.id); render();
        });
        row.append(open,remove); body.append(row);
      });
    } else {
      const backNote = el('div','df-muted','친구와 주고받은 문자 메시지입니다. 메시지는 최대 500자까지 보낼 수 있습니다.');
      body.append(backNote);
      const list = el('div','df-msgs');
      messages.forEach(message => {
        const bubble = el('div','df-bubble' + (message.senderId === window.__diceFriendUserId ? ' mine' : ''),message.text);
        bubble.append(el('div','df-time',message.createdAt || ''));
        list.append(bubble);
      });
      body.append(list);
      unread[activeFriend.id] = 0;
      requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
    }
    panel.append(body);
    if (activeFriend) {
      const form = el('form','df-send');
      const input = el('input'); input.placeholder = '메시지를 입력하세요'; input.maxLength = 500; input.autocomplete = 'off';
      const send = el('button','','전송');
      form.append(input,send);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const text = input.value.trim(); if (!text) return;
        send.disabled = true;
        const result = await emit('chat:send',{friendId:activeFriend.id,text});
        send.disabled = false;
        if (!result.ok) return alert(result.error || '메시지를 보내지 못했습니다.');
        messages.push(result.message); input.value = ''; render();
      });
      panel.append(form);
    }
  }
  async function loadFriends() {
    const result = await emit('friends:list',{});
    if (!result.ok) return;
    friends = result.friends || [];
    window.__diceFriendCode = result.friendCode;
    render();
  }
  async function openChat(friend) {
    activeFriend = friend; unread[friend.id] = 0;
    const result = await emit('chat:history',{friendId:friend.id});
    messages = result.ok ? (result.messages || []) : [];
    render();
  }
  function attach(candidate) {
    if (!candidate || candidate === socket) return;
    socket = candidate;
    window.__diceFriendUserId = window.DICE_RPG_ONLINE_STATE?.user?.id || window.__diceOnlineUserId || '';
    socket.on('connect', () => { launcher.hidden = false; loadFriends(); });
    socket.on('disconnect', () => { launcher.hidden = true; });
    socket.on('friends:added', () => loadFriends());
    socket.on('friends:removed', data => {
      friends = friends.filter(friend => friend.id !== data?.id);
      if (activeFriend?.id === data?.id) { activeFriend = null; messages = []; }
      render();
    });
    socket.on('chat:message', message => {
      if (activeFriend?.id === message.senderId) { messages.push(message); render(); }
      else { unread[message.senderId] = (unread[message.senderId] || 0) + 1; if (!panel.hidden) render(); }
    });
    if (socket.connected) { launcher.hidden = false; loadFriends(); }
  }
  launcher.addEventListener('click', () => { panel.hidden = !panel.hidden; if (!panel.hidden) loadFriends(); });
  window.addEventListener('dice-online-socket-ready', () => attach(window.__diceOnlineSocket));
  if (window.__diceOnlineSocket) attach(window.__diceOnlineSocket);
})();