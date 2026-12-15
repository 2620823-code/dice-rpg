// Public URL of the deployed Socket.IO server.
window.DICE_RPG_SERVER_URL = 'https://dice-rpg-online.onrender.com';

/* Load online multiplayer fixes after all main-page scripts have initialized. */
document.addEventListener('DOMContentLoaded', () => {
  const script = document.createElement('script');
  script.src = './online-fixes.js';
  document.body.appendChild(script);
}, { once: true });
