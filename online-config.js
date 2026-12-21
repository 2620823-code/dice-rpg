// Render owns signup/login/session validation and Socket.IO multiplayer.
// Cloudflare Worker owns friend codes, friend lists, and persisted text chat.
window.DICE_RPG_SERVER_URL = 'https://dice-rpg-online.onrender.com';
window.DICE_RPG_API_URL = 'https://dice-rpg-api.2620823.workers.dev';

// Define the core battle HUD renderer in the same global script scope as the
// battle engine. beginBattle() calls refresh() before renderSkills(); keeping
// this function available before that call prevents initialization from aborting.
function refresh() {
  if (typeof P === 'undefined' || typeof E === 'undefined' || !P || !E) return;
  const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const setText = (id, value) => {
    const node = document.getElementById(id);
    if (node) node.textContent = value;
  };
  const setBar = (id, current, maximum) => {
    const node = document.getElementById(id);
    if (!node) return;
    const max = Math.max(0, number(maximum));
    const value = Math.max(0, Math.min(max, number(current)));
    node.style.width = (max ? value / max * 100 : 0) + '%';
  };
  const renderStatuses = (id, actor) => {
    const root = document.getElementById(id);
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
  const cardText = actor => [
    actor.name + ' · ' + actor.cls,
    'HP ' + fmt(number(actor.hp)) + ' / ' + fmt(number(actor.maxHp)),
    'SP ' + fmt(number(actor.sp)) + ' / 20',
    '근력 ' + fmt(number(actor.str)) + ' · 지능 ' + fmt(number(actor.int)) +
      ' · 방어력 ' + fmt(number(actor.def))
  ].join('\\n');

  setText('playerHpName', P.name || 'PLAYER');
  setText('enemyHpName', E.name || 'RIVAL');
  setText('playerHpText', fmt(number(P.hp)) + ' / ' + fmt(number(P.maxHp)));
  setText('enemyHpText', fmt(number(E.hp)) + ' / ' + fmt(number(E.maxHp)));
  setText('playerSpText', fmt(number(P.sp)) + ' / 20');
  setText('enemySpText', fmt(number(E.sp)) + ' / 20');
  setBar('playerHpFill', P.hp, P.maxHp);
  setBar('enemyHpFill', E.hp, E.maxHp);
  setBar('playerSpFill', P.sp, 20);
  setBar('enemySpFill', E.sp, 20);
  renderStatuses('playerStatus', P);
  renderStatuses('enemyStatus', E);
  setText('playerCard', cardText(P));
  setText('enemyCard', cardText(E));
  if (typeof turn !== 'undefined') {
    const side = typeof friendCurrentSide !== 'undefined' ? friendCurrentSide : 'player';
    const mode = typeof gameMode !== 'undefined' ? gameMode : 'ai';
    setText('turnLabel', !active ? '전투 종료' :
      mode === 'friend' ? turn + '턴 · ' + (side === 'enemy' ? '플레이어 2' : '플레이어 1') + ' 선택 차례' :
      turn + '턴 · 플레이어 차례');
  }
}

// Load multiplayer fixes and friend UI after the page scripts initialize.
document.addEventListener('DOMContentLoaded', () => {
  const battleUi = document.createElement('script');
  battleUi.src = './battle-ui-fix.js';
  battleUi.onload = loadOnlineFixes;
  battleUi.onerror = () => {
    console.error('DICE RPG: battle-ui-fix.js를 불러오지 못했습니다.');
    loadOnlineFixes();
  };
  document.body.appendChild(battleUi);
});

function loadOnlineFixes() {
  const fixes = document.createElement('script');
  fixes.src = './online-fixes.js';
  fixes.onload = () => {
    const friends = document.createElement('script');
    friends.src = './friend-system.js';
    document.body.appendChild(friends);
  };
  fixes.onerror = () => console.error('DICE RPG: online-fixes.js를 불러오지 못했습니다.');
  document.body.appendChild(fixes);
}
