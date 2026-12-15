/* Online multiplayer fixes for DICE RPG. Loaded after the main page scripts. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  let socketRef = null;
  let waitingForPeer = false;
  let localIsHost = false;
  const validStages = new Set(['castle', 'desert', 'forest', 'coast']);

  function applyStage(stage) {
    if (!validStages.has(stage)) return;
    try { selectedStage = stage; } catch (_) {}
    document.querySelectorAll('.stage-card').forEach(card => {
      const selected = card.dataset.stage === stage;
      card.classList.toggle('selected', selected);
      card.setAttribute('aria-pressed', String(selected));
    });
    if (typeof applySelectedStage === 'function') applySelectedStage();
  }

  function setWaiting(show) {
    const el = $('onlineWait');
    if (el) el.hidden = !show;
  }

  function isOnlineHost(room) {
    try {
      const token = socketRef?.auth?.token;
      const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload.sub === room?.hostId;
    } catch (_) { return false; }
  }

  function setStagePermission(isHost) {
    document.querySelectorAll('.stage-card').forEach(card => {
      card.setAttribute('aria-disabled', String(!isHost));
      card.tabIndex = isHost ? 0 : -1;
      card.style.pointerEvents = isHost ? '' : 'none';
      card.style.opacity = isHost ? '' : '0.55';
      card.title = isHost ? '방장이 전장을 선택합니다.' : '전장 선택은 방장만 할 수 있습니다.';
    });
  }

  // Online character setup rolls only the local human character.
  if (typeof rollSetup === 'function') {
    const originalRollSetup = rollSetup;
    rollSetup = function onlineRollSetup() {
      const onlineSetup = $('enterBattle')?.textContent.includes('준비 완료')
        && $('pickEnemyTab')?.hidden
        && $('onlineOverlay')?.hidden;
      if (!onlineSetup) return originalRollSetup();
      if (diceRollCount >= 3) {
        updateRollLimit();
        return;
      }
      const cls = $('rollPlayerClass').value;
      $('playerClass').value = cls;
      P = makeChar(window.__diceOnlineDisplayName || '플레이어', cls, 'player');
      E = null;
      diceRollCount++;
      $('rollResults').innerHTML = showRollResult(P);
      $('enterBattle').disabled = false;
      updateRollLimit();
      refreshClassPreviews();
      setupArena();
    };
    const rollButton = $('rollDice');
    if (rollButton) rollButton.onclick = rollSetup;
  }

  // Track this tab's own submissions. Filter the legacy controller's
  // unconditional battle:waiting listener as well as this fix's listener.
  const originalIo = window.io;
  if (typeof originalIo === 'function') {
    window.io = function (...args) {
      const socket = originalIo(...args);
      socketRef = socket;
      window.__diceOnlineSocket = socket;

      const originalOn = socket.on.bind(socket);
      socket.on = function (eventName, listener) {
        if (eventName === 'battle:waiting') {
          return originalOn(eventName, function (...eventArgs) {
            if (waitingForPeer) listener.apply(this, eventArgs);
          });
        }
        return originalOn(eventName, listener);
      };

      const originalEmit = socket.emit.bind(socket);
      socket.emit = function (eventName, ...eventArgs) {
        if (eventName === 'setup:ready' || eventName === 'battle:action') {
          waitingForPeer = true;
          const last = eventArgs[eventArgs.length - 1];
          if (typeof last === 'function') {
            eventArgs[eventArgs.length - 1] = (...ackArgs) => {
              if (ackArgs[0]?.ok === false) {
                waitingForPeer = false;
                setWaiting(false);
              }
              return last(...ackArgs);
            };
          }
        }
        if (eventName === 'room:leave') {
          waitingForPeer = false;
          setWaiting(false);
        }
        return originalEmit(eventName, ...eventArgs);
      };

      socket.on('room:update', room => {
        if (room) {
          localIsHost = isOnlineHost(room);
          if (room.status === 'setup') setStagePermission(localIsHost);
        }
      });
      socket.on('stage:update', data => {
        if (data?.stage) applyStage(data.stage);
      });
      socket.on('setup:start', data => {
        waitingForPeer = false;
        setWaiting(false);
        if (data?.stage) applyStage(data.stage);
        setStagePermission(localIsHost);
      });
      socket.on('battle:waiting', () => {
        if (waitingForPeer) setWaiting(true);
      });
      socket.on('battle:waiting:clear', () => {
        waitingForPeer = false;
        setWaiting(false);
      });
      socket.on('battle:start', data => {
        waitingForPeer = false;
        setWaiting(false);
        if (data?.stage) applyStage(data.stage);
      });
      socket.on('battle:round', () => {
        waitingForPeer = false;
        setWaiting(false);
      });
      socket.on('battle:state', data => {
        waitingForPeer = false;
        setWaiting(false);
        if (data?.snapshot?.stage) applyStage(data.snapshot.stage);
      });
      socket.on('battle:forfeit', message => {
        waitingForPeer = false;
        setWaiting(false);
        const status = $('status');
        if (status) status.textContent = message || '어리석은 자가 전투를 이탈했습니다';
      });
      socket.on('room:closed', () => {
        waitingForPeer = false;
        setWaiting(false);
      });
      socket.on('disconnect', () => {
        waitingForPeer = false;
        setWaiting(false);
      });
      return socket;
    };
  }

  // Synchronize stage selection from either player, including dynamically
  // rendered stage cards.
  document.addEventListener('click', event => {
    const card = event.target.closest?.('.stage-card');
    if (!card || !validStages.has(card.dataset.stage)) return;
    const stage = card.dataset.stage;
    const onlineSetup = $('enterBattle')?.textContent.includes('준비 완료')
      && $('pickEnemyTab')?.hidden
      && $('onlineOverlay')?.hidden;
    if (!onlineSetup || !socketRef?.connected) return;
    socketRef.emit('stage:select', { stage }, result => {
      if (!result?.ok) {
        const status = $('status');
        if (status) status.textContent = result?.error || '전장 선택을 동기화하지 못했습니다.';
      }
    });
  }, true);
})();
