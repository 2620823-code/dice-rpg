// Restores the shared battle HUD renderer used by the original battle flow.
// Keep this as a separate classic script so the page's existing top-level game
// state (P, E, turn, active, gameMode, friendCurrentSide) remains authoritative.
(function () {
  const byId = id => document.getElementById(id);
  const safeNumber = value => {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  };
  const format = value => {
    const number = safeNumber(value);
    return typeof window.fmt === 'function'
      ? window.fmt(number)
      : String(Number(number.toFixed(3)));
  };
  const setBar = (id, current, maximum) => {
    const element = byId(id);
    if (!element) return;
    const max = Math.max(0, safeNumber(maximum));
    const value = Math.max(0, Math.min(max, safeNumber(current)));
    element.style.width = max > 0 ? (value / max * 100) + '%' : '0%';
  };
  const renderStatuses = (id, actor) => {
    const root = byId(id);
    if (!root) return;
    root.replaceChildren();
    const statuses = [];
    if (safeNumber(actor.poison) > 0) statuses.push(['poison', '독 ' + actor.poison + '턴']);
    if (safeNumber(actor.turret) > 0) statuses.push(['turret', '설치 효과 ' + actor.turret + '턴']);
    if (actor.guard) statuses.push(['', '방어 준비']);
    if (actor.counter) statuses.push(['', '반격 준비']);
    if (actor.curse) statuses.push(['', '저주']);
    for (const [kind, label] of statuses) {
      const chip = document.createElement('span');
      chip.className = 'status-chip' + (kind ? ' ' + kind : '');
      chip.textContent = label;
      root.appendChild(chip);
    }
  };
  const renderCard = (id, actor) => {
    const root = byId(id);
    if (!root) return;
    root.textContent = [
      actor.name + ' · ' + actor.cls,
      'HP ' + format(actor.hp) + ' / ' + format(actor.maxHp),
      'SP ' + format(actor.sp) + ' / 20',
      '근력 ' + format(actor.str) + ' · 지능 ' + format(actor.int) + ' · 방어력 ' + format(actor.def)
    ].join('\n');
  };

  // Existing battle code calls refresh() after initialization and each action.
  // Expose it on the global object so those calls resolve without changing the
  // existing combat/action implementation.
  window.refresh = function refreshBattleHud() {
    if (typeof P === 'undefined' || typeof E === 'undefined') return;
    if (!P || !E) {
      for (const id of ['playerHpText', 'enemyHpText']) {
        const element = byId(id);
        if (element) element.textContent = '— / —';
      }
      for (const id of ['playerSpText', 'enemySpText']) {
        const element = byId(id);
        if (element) element.textContent = '— / 20';
      }
      setBar('playerHpFill', 0, 1);
      setBar('enemyHpFill', 0, 1);
      setBar('playerSpFill', 0, 20);
      setBar('enemySpFill', 0, 20);
      return;
    }

    const playerHp = Math.max(0, safeNumber(P.hp));
    const enemyHp = Math.max(0, safeNumber(E.hp));
    const playerMaxHp = Math.max(1, safeNumber(P.maxHp));
    const enemyMaxHp = Math.max(1, safeNumber(E.maxHp));
    const playerSp = Math.max(0, Math.min(20, safeNumber(P.sp)));
    const enemySp = Math.max(0, Math.min(20, safeNumber(E.sp)));

    if (byId('playerHpName')) byId('playerHpName').textContent = P.name || 'PLAYER';
    if (byId('enemyHpName')) byId('enemyHpName').textContent = E.name || 'RIVAL';
    if (byId('playerHpText')) byId('playerHpText').textContent = format(playerHp) + ' / ' + format(playerMaxHp);
    if (byId('enemyHpText')) byId('enemyHpText').textContent = format(enemyHp) + ' / ' + format(enemyMaxHp);
    if (byId('playerSpText')) byId('playerSpText').textContent = format(playerSp) + ' / 20';
    if (byId('enemySpText')) byId('enemySpText').textContent = format(enemySp) + ' / 20';

    setBar('playerHpFill', playerHp, playerMaxHp);
    setBar('enemyHpFill', enemyHp, enemyMaxHp);
    setBar('playerSpFill', playerSp, 20);
    setBar('enemySpFill', enemySp, 20);
    renderStatuses('playerStatus', P);
    renderStatuses('enemyStatus', E);
    renderCard('playerCard', P);
    renderCard('enemyCard', E);

    const turnLabel = byId('turnLabel');
    if (turnLabel) {
      if (!active) turnLabel.textContent = '전투 종료';
      else if (gameMode === 'friend') {
        turnLabel.textContent = turn + '턴 · ' +
          (friendCurrentSide === 'enemy' ? '플레이어 2' : '플레이어 1') + ' 선택 차례';
      } else turnLabel.textContent = turn + '턴 · 플레이어 차례';
    }
    const status = byId('status');
    if (status && active) status.textContent = '전투 진행 중';
    const skillButton = byId('openSkillModal');
    if (skillButton) skillButton.disabled = !active;
    const miniButton = byId('skillToggleMini');
    if (miniButton) miniButton.disabled = !active;
    const equipmentButton = byId('openEquipmentModal');
    if (equipmentButton) equipmentButton.disabled = !active;
  };
})();
