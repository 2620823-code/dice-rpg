// Public URL of the deployed Socket.IO server.
window.DICE_RPG_SERVER_URL = 'https://dice-rpg-online.onrender.com';

/* Load online multiplayer fixes, then friend UI after the page scripts initialize. */
document.addEventListener('DOMContentLoaded', () => {
  const fixes = document.createElement('script');
  fixes.src = './online-fixes.js';
  fixes.onload = () => {
    const friends = document.createElement('script');
    friends.src = './friend-system.js';
    document.body.appendChild(friends);
  };
  document.body.appendChild(fixes);
}, { once: true });
