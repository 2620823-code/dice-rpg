// Render owns signup/login/session validation and Socket.IO multiplayer.
// Cloudflare Worker owns friend codes, friend lists, and persisted text chat.
window.DICE_RPG_SERVER_URL = 'https://dice-rpg-online.onrender.com';
window.DICE_RPG_API_URL = 'https://dice-rpg-api.2620823.workers.dev';

// Load multiplayer fixes and friend UI after the page scripts initialize.
document.addEventListener('DOMContentLoaded', () => {
  const loadOnlineFixes = () => {
    const fixes = document.createElement('script');
    fixes.src = './online-fixes.js';
    fixes.onload = () => {
      const friends = document.createElement('script');
      friends.src = './friend-system.js';
      document.body.appendChild(friends);
    };
    fixes.onerror = () => console.error('DICE RPG: online-fixes.js를 불러오지 못했습니다.');
    document.body.appendChild(fixes);
  };

  // The battle page calls refresh() from beginBattle() and after each action.
  // Load its missing renderer after the main inline game script has initialized.
  const battleUi = document.createElement('script');
  battleUi.src = './battle-ui-fix.js';
  battleUi.onload = loadOnlineFixes;
  battleUi.onerror = () => {
    console.error('DICE RPG: battle-ui-fix.js를 불러오지 못했습니다.');
    loadOnlineFixes();
  };
  document.body.appendChild(battleUi);
}, { once: true });
