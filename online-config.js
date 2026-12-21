// Render owns signup/login/session validation and Socket.IO multiplayer.
// Cloudflare Worker owns friend codes, friend lists, and persisted text chat.
window.DICE_RPG_SERVER_URL = 'https://dice-rpg-online.onrender.com';
window.DICE_RPG_API_URL = 'https://dice-rpg-api.2620823.workers.dev';

// Shared combat HUD renderer. The game state (P, E, turn, active, gameMode)
// is created by the main classic script and is read only when refresh runs.
function refresh() {
  const byId = id => document.getElementById(id);
  const number = value => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const format = value => typeof fmt === 'function'
    ? fmt(number(value))
    : String(Number(number(value).toFixed(3)));
  const setText = (id, value) => {
    const node = byId(id);
    if (node) node.textContent = value;
  };
  const setBar = (id, current, maximum) => {
    const node = byId(id);
    if (!node) return;
    const max = Math.max(0, number(maximum));
    const value = Math.max(0, Math.min(max, number(current)));
    node.style.width = (max > 0 ? value / max * 100 : 0) + '%';
  };
  const renderStatuses = (id, actor) => {
    const root = byId(id);
    if (!root) return;
    root.replaceChildren();
    const entries = [];
    if (number(actor.poison) > 0) entries.push(['poison', '독 ' + actor.poison + '턴']);
    if (number(actor.turret) > 0) entries.push(['turret', '터렛 ' + actor.turret + '턴']);
    if (actor.guard) entries.push(['', '방어 준비']);
    if (actor.counter) entries.push(['', '반격 준비']);
    if (actor.curse) entries.push(['', '저주']);
    for (const [kind, label] of entries) {
      const chip = document.createElement('span');
      chip.className = 'status-chip' + (kind ? ' ' + kind : '');
      chip.textContent = label;
      root.appendChild(chip);
    }
  };

  if (typeof P === 'undefined' || typeof E === 'undefined' || !P || !E) {
    setText('playerHpName', 'PLAYER');
    setText('enemyHpName', 'RIVAL');
    setText('playerHpText', '— / —');
    setText('enemyHpText', '— / —');
    setText('playerSpText', '— / 20');
    setText('enemySpText', '— / 20');
    setText('playerCard', '캐릭터 정보 대기 중');
    setText('enemyCard', '캐릭터 정보 대기 중');
    for (const id of ['playerStatus', 'enemyStatus']) {
      const node = byId(id);
      if (node) node.replaceChildren();
    }
    setBar('playerHpFill', 0, 1);
    setBar('enemyHpFill', 0, 1);
    setBar('playerSpFill', 0, 20);
    setBar('enemySpFill', 0, 20);
    return;
  }

  const playerMaxHp = Math.max(1, number(P.maxHp ?? P.hp));
  const enemyMaxHp = Math.max(1, number(E.maxHp ?? E.hp));
  const playerHp = Math.max(0, Math.min(playerMaxHp, number(P.hp)));
  const enemyHp = Math.max(0, Math.min(enemyMaxHp, number(E.hp)));
  const playerSp = Math.max(0, Math.min(20, number(P.sp)));
  const enemySp = Math.max(0, Math.min(20, number(E.sp)));

  setText('playerHpName', P.name || P.cls || 'PLAYER');
  setText('enemyHpName', E.name || E.cls || 'RIVAL');
  setText('playerHpText', format(playerHp) + ' / ' + format(playerMaxHp));
  setText('enemyHpText', format(enemyHp) + ' / ' + format(enemyMaxHp));
  setText('playerSpText', format(playerSp) + ' / 20');
  setText('enemySpText', format(enemySp) + ' / 20');
  setBar('playerHpFill', playerHp, playerMaxHp);
  setBar('enemyHpFill', enemyHp, enemyMaxHp);
  setBar('playerSpFill', playerSp, 20);
  setBar('enemySpFill', enemySp, 20);
  renderStatuses('playerStatus', P);
  renderStatuses('enemyStatus', E);

  const cardText = actor => [
    (actor.name || '전투원') + ' · ' + (actor.cls || '직업 미상'),
    'HP ' + format(actor.hp) + ' / ' + format(actor.maxHp ?? actor.hp),
    'SP ' + format(actor.sp) + ' / 20',
    '근력 ' + format(actor.str) + ' · 지능 ' + format(actor.int) +
      ' · 방어력 ' + format(actor.def)
  ].join('\n');
  setText('playerCard', cardText(P));
  setText('enemyCard', cardText(E));

  if (typeof turn !== 'undefined') {
    const side = typeof friendCurrentSide !== 'undefined' ? friendCurrentSide : 'player';
    const mode = typeof gameMode !== 'undefined' ? gameMode : 'ai';
    setText('turnLabel', !active ? '전투 종료' :
      mode === 'friend'
        ? turn + '턴 · ' + (side === 'enemy' ? '플레이어 2' : '플레이어 1') + ' 선택 차례'
        : turn + '턴 · 플레이어 차례');
  }

  const skillButton = byId('openSkillModal');
  if (skillButton) skillButton.disabled = !active;
  const miniButton = byId('skillToggleMini');
  if (miniButton) miniButton.disabled = !active;
  const equipmentButton = byId('openEquipmentModal');
  if (equipmentButton) equipmentButton.disabled = !active;
}

// Load the compatibility layer before the multiplayer and friend controllers.
document.addEventListener('DOMContentLoaded', () => {
  const battleUi = document.createElement('script');
  battleUi.src = './battle-ui-fix.js?v=20261221-battle-fix-2';
  battleUi.onload = loadOnlineFixes;
  battleUi.onerror = () => {
    console.error('DICE RPG: battle-ui-fix.js를 불러오지 못했습니다.');
    loadOnlineFixes();
  };
  document.body.appendChild(battleUi);
});

function loadOnlineFixes() {
  const fixes = document.createElement('script');
  fixes.src = './online-fixes.js?v=20261221-battle-fix-2';
  fixes.onload = () => {
    const friends = document.createElement('script');
    friends.src = './friend-system.js?v=20261221-battle-fix-2';
    document.body.appendChild(friends);
  };
  fixes.onerror = () => console.error('DICE RPG: online-fixes.js를 불러오지 못했습니다.');
  document.body.appendChild(fixes);
}
