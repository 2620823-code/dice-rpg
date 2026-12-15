/* Online multiplayer hotfixes for DICE RPG. Loaded after the main page scripts. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const applyStage = stage => {
    if (!['castle', 'desert', 'forest', 'coast'].includes(stage)) return;
    selectedStage = stage;
    document.querySelectorAll('.stage-card').forEach(card => {
      const selected = card.dataset.stage === stage;
      card.classList.toggle('selected', selected);
      card.setAttribute('aria-pressed', String(selected));
    });
    applySelectedStage();
  };

  // The online setup reuses the AI setup screen visually, but rolls only this human player.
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

  // The original button captured the old rollSetup function before this hotfix loaded.
  // Rebind its onclick so online mode actually uses the player-only roll implementation.
  const rollButton = $('rollDice');
  if (rollButton) rollButton.onclick = rollSetup;

  // Expose the Socket.IO connection without changing the existing controller.
  const originalIo = window.io;
  if (typeof originalIo === 'function') {
    window.io = function (...args) {
      const socket = originalIo(...args);
      window.__diceOnlineSocket = socket;
      socket.on('stage:update', data => {
        if (data?.stage) applyStage(data.stage);
      });
      socket.on('setup:start', data => {
        if (data?.stage) applyStage(data.stage);
      });
      socket.on('battle:waiting:clear', () => {
        const wait = $('onlineWait');
        if (wait) wait.hidden = true;
      });
      return socket;
    };
  }

  // The existing local click handler updates the local preview; this one broadcasts it.
  document.querySelectorAll('.stage-card').forEach(card => {
    card.addEventListener('click', () => {
      const socket = window.__diceOnlineSocket;
      const onlineSetup = $('enterBattle')?.textContent.includes('준비 완료')
        && $('pickEnemyTab')?.hidden
        && $('onlineOverlay')?.hidden;
      if (onlineSetup && socket?.connected) {
        socket.emit('stage:select', { stage: card.dataset.stage }, result => {
          if (!result?.ok) {
            const status = $('status');
            if (status) status.textContent = result?.error || '전장 선택을 동기화하지 못했습니다.';
          }
        });
      }
    });
  });
})();
