'use strict';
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

test('character sprite renderer accepts all eight authored frames', () => {
  const start = html.indexOf('function drawBattleFrame(battler,frame){');
  const end = html.indexOf('\nconst skillBodySequences=', start);
  assert.ok(start >= 0 && end > start, 'drawBattleFrame source must exist');
  const renderer = html.slice(start, end);
  assert.match(renderer, /Math\.min\(7,Number\(frame\)\|\|0\)/);
  assert.match(renderer, /f1=Math\.min\(7,f0\+1\)/);
});
