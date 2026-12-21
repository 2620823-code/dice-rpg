from pathlib import Path

root = Path(".")
html_path = root / "index.html"
config_path = root / "online-config.js"
server_path = root / "server.js"

html = html_path.read_text(encoding="utf-8")
decl = "let gameMode='ai',friendCurrentSide='player',friendPendingActions={player:null,enemy:null};"
bridge = "window.DICE_RPG_GET_BATTLE_STATE=()=>({P,E,turn,active,gameMode,friendCurrentSide});"
if bridge not in html:
    if decl not in html:
        raise SystemExit("Could not locate core combat-state declaration.")
    html = html.replace(decl, decl + "\n" + bridge, 1)

old_select = """  select.onclick=()=>{selectedSkillKey=key;renderSkills()};
  use.onclick=()=>{if(!disabled){closeSkillDrawer();handler()}};"""
new_select = """  select.onclick=()=>{
   if(disabled){selectedSkillKey=key;renderSkills();return;}
   selectedSkillKey=key;
   closeSkillDrawer(true);
   handler();
  };
  use.onclick=()=>{if(!disabled){closeSkillDrawer(true);handler()}};"""
if old_select in html:
    html = html.replace(old_select, new_select, 1)
elif new_select not in html:
    raise SystemExit("Could not locate the skill selection handlers.")

html = html.replace(
    "use.textContent=disabled?'사용 불가':'선택 후 사용';",
    "use.textContent=disabled?'사용 불가':'사용';",
    1
)
html = html.replace(
    ":'전투가 시작되면 기술창을 열 수 있습니다.';",
    ":'';",
    1
)
tick = chr(96)
old_status = (
    "$('skillModalStatus').textContent=" + tick + chr(36) + "{actor.name} · " +
    chr(36) + "{actor.cls} · 현재 SP " + chr(36) +
    "{fmt(actor.sp)} / 20 · 기술을 선택한 뒤 사용 버튼을 누르세요." + tick + ";"
)
new_status = (
    "$('skillModalStatus').textContent=" + tick + chr(36) + "{actor.name} · " +
    chr(36) + "{actor.cls} · 현재 SP " + chr(36) + "{fmt(actor.sp)} / 20" + tick + ";\n"
    "  if(typeof refresh==='function')refresh();"
)
if old_status in html:
    html = html.replace(old_status, new_status, 1)
# The same wording is retained in locale dictionaries; only the active status node above is rewritten.
html = html.replace(
    '<span class="muted" id="skillTurnHint">전투가 시작되면 기술창을 열 수 있습니다.</span>',
    '<span class="muted" id="skillTurnHint"></span>',
    1
)
html = html.replace(
    '<div class="notice" style="margin-top:10px">기술을 선택하면 설명과 사용 조건을 확인할 수 있습니다. 사용 버튼을 눌러야 기술이 실행됩니다.</div>',
    '',
    1
)
if "· 기술을 선택한 뒤 사용 버튼을 누르세요." in html:
    raise SystemExit("Obsolete active skill instruction remains in index.html.")
if ":'전투가 시작되면 기술창을 열 수 있습니다.';" in html:
    raise SystemExit("Obsolete active skill hint remains in index.html.")
old_frame = """const value=Math.max(0,Math.min(3,Number(frame)||0));
 const f0=Math.floor(value),f1=Math.min(3,f0+1),blend=value-f0;"""
new_frame = """const value=Math.max(0,Math.min(7,Number(frame)||0));
 const f0=Math.floor(value),f1=Math.min(7,f0+1),blend=value-f0;"""
if old_frame in html:
    html = html.replace(old_frame, new_frame, 1)
elif new_frame not in html:
    raise SystemExit("Could not locate the expected eight-frame sprite renderer.")

html_path.write_text(html, encoding="utf-8")

config = config_path.read_text(encoding="utf-8")
start = config.find("function refresh() {")
end = config.find("\n\n// Load the compatibility layer", start)
if end < 0:
    end = config.find("\n\n// Load multiplayer and friend controllers", start)
if start < 0 or end < 0:
    raise SystemExit("Could not locate the HUD refresh function boundaries.")
new_refresh = r"""function refresh() {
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
}"""
config = config[:start] + new_refresh + config[end:]

old_loader = """// Load the compatibility layer before the multiplayer and friend controllers.
document.addEventListener('DOMContentLoaded', () => {
  const battleUi = document.createElement('script');
  battleUi.src = './battle-ui-fix.js?v=20261221-battle-fix-2';
  battleUi.onload = loadOnlineFixes;
  battleUi.onerror = () => {
    console.error('DICE RPG: battle-ui-fix.js를 불러오지 못했습니다.');
    loadOnlineFixes();
  };
  document.body.appendChild(battleUi);
});"""
new_loader = """// Load multiplayer and friend controllers after the core battle engine is ready.
// Skill execution and HUD state are handled by the core page through an explicit state bridge.
document.addEventListener('DOMContentLoaded', loadOnlineFixes, { once: true });"""
if old_loader in config:
    config = config.replace(old_loader, new_loader, 1)
elif "battle-ui-fix.js" in config:
    raise SystemExit("Unexpected battle-ui loader variant; refusing partial cleanup.")
if "battle-ui-fix.js" in config:
    raise SystemExit("Obsolete detached-button patch is still being loaded.")
config_path.write_text(config, encoding="utf-8")

server = server_path.read_text(encoding="utf-8")
old_validator = """function validCharacter(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Number.isFinite(Number(value.hp)) && Number.isFinite(Number(value.maxHp))
    && Number.isFinite(Number(value.str)) && Number.isFinite(Number(value.int))
    && typeof value.cls === 'string';
}"""
new_validator = """function validCharacter(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const hp = Number(value.hp);
  const maxHp = Number(value.maxHp);
  const sp = Number(value.sp);
  const str = Number(value.str);
  const int = Number(value.int);
  const def = Number(value.def);
  return Number.isFinite(hp) && hp >= 0
    && Number.isFinite(maxHp) && maxHp > 0 && hp <= maxHp
    && Number.isFinite(sp) && sp >= 0 && sp <= 20
    && Number.isFinite(str) && Number.isFinite(int) && Number.isFinite(def)
    && typeof value.cls === 'string' && value.cls.length > 0;
}"""
if old_validator in server:
    server = server.replace(old_validator, new_validator, 1)
elif "Number.isFinite(sp) && sp >= 0 && sp <= 20" not in server:
    raise SystemExit("Could not locate online character validator.")
server_path.write_text(server, encoding="utf-8")

tests = r"""'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('index.html', 'utf8');
const config = fs.readFileSync('online-config.js', 'utf8');
const server = fs.readFileSync('server.js', 'utf8');

function fakeElement() {
  return {
    children: [], dataset: {}, hidden: false, disabled: false, textContent: '',
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {},
    append(...items) { this.children.push(...items); },
    click() { if (!this.disabled && typeof this.onclick === 'function') this.onclick(); }
  };
}

function loadSkillFactory() {
  const start = html.indexOf('function addSkillItem(');
  const end = html.indexOf('\n function renderSkills()', start);
  assert.ok(start >= 0 && end > start, 'addSkillItem source must exist');
  const counters = { closed: 0, rerendered: 0 };
  const context = {
    document: { createElement: fakeElement },
    window: { __diceRpgLang: 'ko' },
    SKILL_KIND: { fire: 'normal' },
    SKILL_KIND_LABEL: { ko: { normal: '일반' } },
    skillInfo: { fire: 'Fireball details' },
    selectedSkillKey: null,
    counters,
    renderSkills() { counters.rerendered++; },
    closeSkillDrawer() { counters.closed++; }
  };
  vm.createContext(context);
  vm.runInContext(html.slice(start, end) + '\nthis.addSkillItem = addSkillItem;', context);
  return context;
}

test('selecting an available skill invokes its combat handler exactly once', () => {
  const context = loadSkillFactory();
  let executed = 0;
  const wrap = { children: [], append(item) { this.children.push(item); } };
  context.addSkillItem(wrap, '파이어볼', 3, 'fire', () => { executed++; }, false);
  wrap.children[0].children[0].click();
  assert.equal(executed, 1);
  assert.equal(context.counters.closed, 1);
  assert.equal(context.counters.rerendered, 0);
});

test('explicit Use control remains functional when the skill is selected', () => {
  const context = loadSkillFactory();
  let executed = 0;
  context.selectedSkillKey = 'fire';
  const wrap = { children: [], append(item) { this.children.push(item); } };
  context.addSkillItem(wrap, '파이어볼', 3, 'fire', () => { executed++; }, false);
  wrap.children[0].children[2].click();
  assert.equal(executed, 1);
  assert.equal(context.counters.closed, 1);
});

test('unavailable skills show details but cannot execute', () => {
  const context = loadSkillFactory();
  let executed = 0;
  const wrap = { children: [], append(item) { this.children.push(item); } };
  context.addSkillItem(wrap, '파이어볼', 3, 'fire', () => { executed++; }, true);
  wrap.children[0].children[0].click();
  assert.equal(executed, 0);
  assert.equal(context.counters.rerendered, 1);
  assert.equal(wrap.children[0].children[2].disabled, true);
});

test('HUD reads the explicit in-game state bridge', () => {
  assert.match(html, /DICE_RPG_GET_BATTLE_STATE\s*=\s*\(\)\s*=>/);
  assert.match(config, /window\.DICE_RPG_GET_BATTLE_STATE\(\)/);
  assert.match(config, /format\(hp\)\s*\+\s*' \/ '\s*\+\s*format\(maxHp\)/);
});

test('live skill hints and detached-button patch are removed', () => {
  assert.doesNotMatch(html, /skillModalStatus.*기술을 선택한 뒤 사용 버튼을 누르세요/);
  assert.doesNotMatch(html, /skillTurnHint.*전투가 시작되면 기술창을 열 수 있습니다/);
  assert.doesNotMatch(html, /<span class="muted" id="skillTurnHint">전투가 시작되면 기술창을 열 수 있습니다/);
  assert.doesNotMatch(html, /<div class="notice" style="margin-top:10px">기술을 선택하면 설명과 사용 조건을 확인할 수 있습니다/);
  assert.doesNotMatch(config, /battle-ui-fix\.js/);
});

test('online server rejects characters without valid SP and defense values', () => {
  assert.match(server, /Number\.isFinite\(sp\) && sp >= 0 && sp <= 20/);
  assert.match(server, /Number\.isFinite\(def\)/);
});
"""
tests_path = root / "tests"
tests_path.mkdir(exist_ok=True)
(tests_path / "combat-ui-regression.test.cjs").write_text(tests, encoding="utf-8")
print("Patched index.html, online-config.js, server.js and wrote regression tests.")
