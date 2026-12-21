// Render owns signup/login/session validation and Socket.IO multiplayer.
// Cloudflare Worker owns friend codes, friend lists, and persisted text chat.
window.DICE_RPG_SERVER_URL = 'https://dice-rpg-online.onrender.com';
window.DICE_RPG_API_URL = 'https://dice-rpg-api.2620823.workers.dev';

// Shared combat HUD renderer. The game state (P, E, turn, active, gameMode)
// is created by the main classic script and is read only when refresh runs.
function refresh() {
  const state = typeof window.DICE_RPG_GET_BATTLE_STATE === 'function'
    ? window.DICE_RPG_GET_BATTLE_STATE()
    : null;
  const player = state?.P || null;
  const enemy = state?.E || null;
  const byId = id => document.getElementById(id);
  const number = value => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const format = value => value === null ? '—' :
    (typeof fmt === 'function' ? fmt(value) : String(Number(value.toFixed(3))));
  const setText = (id, value) => {
    const node = byId(id);
    if (node) node.textContent = value;
  };
  const setBar = (id, current, maximum) => {
    const node = byId(id);
    if (!node) return;
    const max = number(maximum);
    const value = number(current);
    node.style.width = max !== null && max > 0 && value !== null
      ? Math.max(0, Math.min(max, value)) / max * 100 + '%'
      : '0%';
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

  if (!player || !enemy) {
    setText('playerHpName', 'PLAYER');
    setText('enemyHpName', 'RIVAL');
    setText('playerHpText', '— / —');
    setText('enemyHpText', '— / —');
    setText('playerSpText', '— / 20');
    setText('enemySpText', '— / 20');
    setText('playerCard', '');
    setText('enemyCard', '');
    for (const id of ['playerStatus', 'enemyStatus']) {
      const node = byId(id);
      if (node) node.replaceChildren();
    }
    setBar('playerHpFill', null, null);
    setBar('enemyHpFill', null, null);
    setBar('playerSpFill', null, 20);
    setBar('enemySpFill', null, 20);
    setText('turnLabel', '전투 대기');
    return;
  }

  const renderActor = (side, actor) => {
    const hp = number(actor.hp);
    const maxHp = number(actor.maxHp);
    const sp = number(actor.sp);
    const name = actor.name || actor.cls || (side === 'player' ? 'PLAYER' : 'RIVAL');
    setText(side + 'HpName', name);
    setText(side + 'HpText', format(hp) + ' / ' + format(maxHp));
    setText(side + 'SpText', format(sp) + ' / 20');
    setBar(side + 'HpFill', hp, maxHp);
    setBar(side + 'SpFill', sp, 20);
    renderStatuses(side + 'Status', actor);
    setText(side + 'Card', [
      name + ' · ' + (actor.cls || '직업 미상'),
      'HP ' + format(hp) + ' / ' + format(maxHp),
      'SP ' + format(sp) + ' / 20',
      '근력 ' + format(number(actor.str)) + ' · 지능 ' + format(number(actor.int)) +
        ' · 방어력 ' + format(number(actor.def))
    ].join('\n'));
  };
  renderActor('player', player);
  renderActor('enemy', enemy);

  const turn = state.turn;
  const side = state.friendCurrentSide || 'player';
  const mode = state.gameMode || 'ai';
  setText('turnLabel', !state.active ? '전투 종료' :
    mode === 'friend'
      ? turn + '턴 · ' + (side === 'enemy' ? '플레이어 2' : '플레이어 1') + ' 선택 차례'
      : turn + '턴 · 플레이어 차례');

  const skillButton = byId('openSkillModal');
  if (skillButton) skillButton.disabled = !state.active;
  const miniButton = byId('skillToggleMini');
  if (miniButton) miniButton.disabled = !state.active;
  const equipmentButton = byId('openEquipmentModal');
  if (equipmentButton) equipmentButton.disabled = !state.active;
}

// Load multiplayer and friend controllers after the core battle engine is ready.
// Skill execution and HUD state are handled by the core page through an explicit state bridge.
document.addEventListener('DOMContentLoaded', loadOnlineFixes, { once: true });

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
