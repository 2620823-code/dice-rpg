// DICE RPG battle UI compatibility patch.
// Keep the core combat engine authoritative; adapt only the skill controls and HUD refresh.
(function () {
  'use strict';

  const cleanSkillDrawer = () => {
    const status = document.getElementById('skillModalStatus');
    if (status) {
      status.textContent = status.textContent
        .replace(/ · 기술을 선택한 뒤 사용 버튼을 누르세요\.?$/, '');
    }

    const list = document.getElementById('skillButtons');
    if (!list) return;

    list.querySelectorAll('.skill-item').forEach(item => {
      const select = item.querySelector('button.skill');
      const use = item.querySelector('button.skill-use');
      if (use) use.textContent = use.disabled ? '사용 불가' : '사용';
      if (!select || !use || select.__diceRpgOneTap) return;

      // The legacy handler selects and redraws the list. After that redraw,
      // invoke the existing use handler from the detached button: its closure
      // still owns the correct action and cost, so no combat rules are copied.
      const selectHandler = select.onclick;
      if (typeof selectHandler !== 'function') return;
      select.onclick = function (event) {
        const unavailable = use.disabled;
        const result = selectHandler.call(this, event);
        if (!unavailable) use.click();
        return result;
      };
      select.__diceRpgOneTap = true;
    });
  };

  if (typeof renderSkills === 'function' && !renderSkills.__diceRpgBattlePatched) {
    const originalRenderSkills = renderSkills;
    const patchedRenderSkills = function () {
      const result = originalRenderSkills.apply(this, arguments);
      cleanSkillDrawer();
      // Refresh both combatants whenever the skill panel is rebuilt. This
      // also covers the first online snapshot after the room initializes.
      if (typeof refresh === 'function') refresh();
      return result;
    };
    patchedRenderSkills.__diceRpgBattlePatched = true;
    renderSkills = patchedRenderSkills;
  }

  const reset = document.getElementById('reset');
  if (reset && !reset.__diceRpgBattlePatched) {
    const originalReset = reset.onclick;
    reset.onclick = function (event) {
      if (typeof originalReset === 'function') originalReset.call(this, event);
      cleanSkillDrawer();
    };
    reset.__diceRpgBattlePatched = true;
  }

  cleanSkillDrawer();
})();
