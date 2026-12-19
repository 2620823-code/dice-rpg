/* Online multiplayer fixes for DICE RPG. Loaded after the main page scripts. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  let socketRef = null;
  let waitingForPeer = false;
  let captureRoundVisuals = false;
  let insideAttackAnimation = false;
  let roundAttackVisuals = [];
  let roundVfxVisuals = [];
  let originalAnimateAttack = null;
  let originalPlayBattleVfx = null;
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
    if (!el) return;
    const label = el.firstElementChild;
    if (label) label.textContent = '조금만 기다려주세요';
    el.hidden = !show;
  }

  // The host resolves each round locally. Capture its visual events and send
  // only those small event descriptors to the guest with the state snapshot.
  if (typeof animateAttack === 'function' && typeof playBattleVfx === 'function'
      && typeof resolveFriendRound === 'function') {
    originalAnimateAttack = animateAttack;
    originalPlayBattleVfx = playBattleVfx;
    animateAttack = function (...args) {
      if (captureRoundVisuals) roundAttackVisuals.push(args.slice(0, 8));
      insideAttackAnimation = true;
      try { return originalAnimateAttack.apply(this, args); }
      finally { insideAttackAnimation = false; }
    };
    playBattleVfx = function (key, attackerSide, defenderSide, opts = {}) {
      if (captureRoundVisuals && !insideAttackAnimation) {
        roundVfxVisuals.push({ key, attackerSide, defenderSide, opts: { ...opts } });
      }
      return originalPlayBattleVfx.call(this, key, attackerSide, defenderSide, opts);
    };
    const originalResolveFriendRound = resolveFriendRound;
    resolveFriendRound = function (...args) {
      captureRoundVisuals = true;
      roundAttackVisuals = [];
      roundVfxVisuals = [];
      try { return originalResolveFriendRound.apply(this, args); }
      finally { captureRoundVisuals = false; }
    };
  }

  // Forward host battlefield changes to the room server. The server then
  // broadcasts stage:update, which applyStage() handles above.
  document.addEventListener('click', event => {
    const card = event.target?.closest?.('.stage-card');
    if (!card) return;
    const state = window.DICE_RPG_ONLINE_STATE;
    if (!state?.room || !state.isHost || !state.socket?.connected) return;
    const stage = card.dataset.stage;
    if (validStages.has(stage)) state.socket.emit('stage:select', { stage }, result => {
      if (!result?.ok) {
        const status = $('status');
        if (status) status.textContent = result?.error || '전장 선택을 동기화하지 못했습니다.';
      }
    });
  }, true);

  // The online controller owns room/host state. Do not infer the host from
  // Socket.IO internals: its auth object can differ across client versions.
  function setStagePermission() {
    const state = window.DICE_RPG_ONLINE_STATE;
    if (!state) return;
    const locked = !!state.room && !state.isHost;
    document.querySelectorAll('.stage-card').forEach(card => {
      card.disabled = locked;
      card.setAttribute('aria-disabled', String(locked));
      card.tabIndex = locked ? -1 : 0;
      // Native button disabled state is authoritative; never leave a stale
      // pointer-events:none value behind after the host state changes.
      card.style.pointerEvents = '';
      card.style.opacity = locked ? '0.55' : '';
      card.title = locked ? '전장 선택은 방장만 할 수 있습니다.' : '방장이 전장을 선택합니다.';
    });
  }

  // The battle sprite sheets contain eight 384px poses (3072px wide),
  // while the original renderer clamps to four. That truncates every
  // skill sequence at frame 3, making most of the authored motion invisible.
  if (typeof drawBattleFrame === 'function' && typeof battleAnimImageCache !== 'undefined') {
    drawBattleFrame = function drawBattleFrameWithEightPoses(battler, frame) {
      if (!battler) return false;
      const canvas = battler.querySelector('.fullbody-canvas');
      const key = battler.dataset.spriteClass;
      const img = key && battleAnimImageCache[key];
      if (!canvas || !img || !img.complete || !img.naturalWidth) return false;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      const frameWidth = canvas.width || 384;
      const frameHeight = canvas.height || 204;
      const frameCount = Math.max(1, Math.floor(img.naturalWidth / frameWidth));
      const maxFrame = frameCount - 1;
      const value = Math.max(0, Math.min(maxFrame, Number(frame) || 0));
      const f0 = Math.floor(value);
      const f1 = Math.min(maxFrame, f0 + 1);
      const blend = value - f0;
      ctx.clearRect(0, 0, frameWidth, frameHeight);
      ctx.imageSmoothingEnabled = false;
      ctx.save();
      if (battler.classList.contains('enemy')) {
        ctx.translate(frameWidth, 0);
        ctx.scale(-1, 1);
      }
      ctx.globalAlpha = 1 - blend;
      ctx.drawImage(img, f0 * frameWidth, 0, frameWidth, frameHeight, 0, 0, frameWidth, frameHeight);
      if (blend > 0.001) {
        ctx.globalAlpha = blend;
        ctx.drawImage(img, f1 * frameWidth, 0, frameWidth, frameHeight, 0, 0, frameWidth, frameHeight);
      }
      ctx.restore();
      battler.classList.add('canvas-ready');
      battler.dataset.frame = value.toFixed(3);
      return true;
    };
    document.querySelectorAll('.battler[data-sprite-class]').forEach(battler => {
      drawBattleFrame(battler, 0);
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
      let battleStateListenerCount = 0;
      socketRef = socket;
      window.__diceOnlineSocket = socket;

      const originalOn = socket.on.bind(socket);
      socket.on = function (eventName, listener) {
        if (eventName === 'battle:waiting') {
          return originalOn(eventName, function (...eventArgs) {
            const state = window.DICE_RPG_ONLINE_STATE;
            // A waiting notice is valid only while this client has not submitted
            // its current readiness/action. This also protects legacy listeners.
            const inBattle = window.__diceOnlineBattleStarted === true;
            const localSubmitted = inBattle
              ? (window.__diceOnlineActionSubmitted === true || state?.actionSent === true)
              : (window.__diceOnlineSetupSubmitted === true || state?.ready === true);
            if (localSubmitted) {
              setWaiting(false);
              return;
            }
            return listener.apply(this, eventArgs);
          });
        }
        if (eventName === 'battle:state' && ++battleStateListenerCount === 2) {
          return originalOn(eventName, function (data, ...eventArgs) {
            const result = listener.call(this, data, ...eventArgs);
            const visuals = data?.snapshot?.visuals;
            if (visuals) requestAnimationFrame(() => {
              (visuals.attacks || []).forEach(args => originalAnimateAttack?.(...args));
              (visuals.vfx || []).forEach(v => originalPlayBattleVfx?.(v.key, v.attackerSide, v.defenderSide, v.opts || {}));
            });
            return result;
          });
        }
        return originalOn(eventName, listener);
      };

      const originalEmit = socket.emit.bind(socket);
      socket.emit = function (eventName, ...eventArgs) {
        if (eventName === 'setup:ready' || eventName === 'battle:action') {
          if (eventName === 'setup:ready') window.__diceOnlineSetupSubmitted = true;
          if (eventName === 'battle:action') window.__diceOnlineActionSubmitted = true;
          waitingForPeer = true;
          // Submitting means this player is ready; clear any stale waiting overlay immediately.
          setWaiting(false);
          // The server notifies only the peer who has not submitted yet.
          // Never show the waiting overlay on the player who just submitted.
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
          // This tab is intentionally leaving; do not treat its own room closure
          // as an opponent-forfeit notification.
          window.__diceOnlineBattleStarted = false;
          window.__diceOnlineSetupSubmitted = false;
          window.__diceOnlineActionSubmitted = false;
          const state = window.DICE_RPG_ONLINE_STATE;
          if (state) { state.ready = false; state.actionSent = false; state.setupStarted = false; }
        }
        if (eventName === 'battle:state' && eventArgs[0]?.snapshot) {
          eventArgs[0].snapshot.visuals = {
            attacks: roundAttackVisuals.slice(0, 16),
            vfx: roundVfxVisuals.slice(0, 24)
          };
          roundAttackVisuals = [];
          roundVfxVisuals = [];
        }
        return originalEmit(eventName, ...eventArgs);
      };

      socket.on('stage:update', data => {
        if (data?.stage) applyStage(data.stage);
      });
      socket.on('setup:start', data => {
        window.__diceOnlineSetupSubmitted = false;
        window.__diceOnlineActionSubmitted = false;
        waitingForPeer = false;
        if (window.DICE_RPG_ONLINE_STATE) { window.DICE_RPG_ONLINE_STATE.ready = false; window.DICE_RPG_ONLINE_STATE.actionSent = false; }
        setWaiting(false);
        const onlineState = window.DICE_RPG_ONLINE_STATE;
        // A host may choose a stage before pressing "start setup". Re-send
        // that choice now that the server has moved the room into setup.
        if (onlineState?.isHost && socketRef?.connected) {
          socketRef.emit('stage:select', { stage: selectedStage }, result => {
            if (!result?.ok) {
              const status = $('status');
              if (status) status.textContent = result?.error || '전장 선택을 동기화하지 못했습니다.';
            }
          });
        } else if (data?.stage) {
          applyStage(data.stage);
        }
        setStagePermission();
      });
      socket.on('battle:waiting', () => {
        const state = window.DICE_RPG_ONLINE_STATE;
        const inBattle = window.__diceOnlineBattleStarted === true;
        if ((!inBattle && state?.ready) || (inBattle && state?.actionSent)) {
          setWaiting(false);
          return;
        }
        setWaiting(true);
      });
      socket.on('battle:waiting:clear', () => {
        waitingForPeer = false;
        setWaiting(false);
      });
      socket.on('battle:start', data => {
        window.__diceOnlineSetupSubmitted = false;
        window.__diceOnlineActionSubmitted = false;
        waitingForPeer = false;
        setWaiting(false);
        if (data?.stage) applyStage(data.stage);
      });
      socket.on('battle:round', () => {
        window.__diceOnlineActionSubmitted = false;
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
      socket.on('room:closed', message => {
        waitingForPeer = false;
        setWaiting(false);
        const state = window.DICE_RPG_ONLINE_STATE;
        if (state) { state.ready = false; state.actionSent = false; state.setupStarted = false; state.room = null; state.role = null; state.isHost = false; }
        // The local reset flow can set the legacy `active` flag to false
        // before the peer's room:closed packet arrives. Keep an independent
        // battle-start marker so a peer reset/disconnect still prompts reliably.
        const inBattle = window.__diceOnlineBattleStarted === true
          || (typeof active !== 'undefined' && active);
        window.__diceOnlineBattleStarted = false;
        if (!inBattle) return;
        const returnHome = window.confirm('상대가 나갔습니다, 메인화면으로 이동하시겠습니까?');
        if (returnHome) {
          $('reset')?.click();
          if ($('onlineOverlay')) $('onlineOverlay').hidden = true;
          if ($('modeScreen')) $('modeScreen').hidden = true;
          if ($('rollScreen')) $('rollScreen').hidden = true;
          if ($('homeScreen')) $('homeScreen').hidden = false;
          $('gameApp')?.classList.remove('active');
        } else {
          window.__diceOpponentLeft = true;
          active = false;
          if (typeof closeSkillDrawer === 'function') closeSkillDrawer(true);
          const status = $('status');
          if (status) status.textContent = message || '상대가 나갔습니다. 전투가 종료되었습니다.';
        }
      });
      socket.on('battle:start', () => {
        window.__diceOpponentLeft = false;
        window.__diceOnlineBattleStarted = true;
      });
      $('reset')?.addEventListener('click', () => { window.__diceOpponentLeft = false; }, true);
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
