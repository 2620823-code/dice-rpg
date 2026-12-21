// Small post-initialization cleanup for the skill drawer.
// The actual battle HUD refresh() is defined in online-config.js before the
// core engine starts, so beginBattle() can always proceed to renderSkills().
(function () {
  const cleanSkillDrawer = () => {
    const status = document.getElementById('skillModalStatus');
    if (status) {
      status.textContent = status.textContent
        .replace(/ · 기술을 선택한 뒤 사용 버튼을 누르세요\.?$/, '');
    }
    const list = document.getElementById('skillButtons');
    if (list && typeof active !== 'undefined' && !active) list.replaceChildren();
  };

  if (typeof renderSkills === 'function' && !renderSkills.__diceRpgCleaned) {
    const originalRenderSkills = renderSkills;
    const wrappedRenderSkills = function () {
      const result = originalRenderSkills.apply(this, arguments);
      cleanSkillDrawer();
      return result;
    };
    wrappedRenderSkills.__diceRpgCleaned = true;
    renderSkills = wrappedRenderSkills;
  }

  const reset = document.getElementById('reset');
  if (reset && !reset.__diceRpgCleaned) {
    const originalReset = reset.onclick;
    reset.onclick = function (event) {
      if (typeof originalReset === 'function') originalReset.call(this, event);
      cleanSkillDrawer();
    };
    reset.__diceRpgCleaned = true;
  }
  cleanSkillDrawer();
})();
