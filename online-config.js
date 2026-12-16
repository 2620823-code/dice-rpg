// Public URL of the deployed Socket.IO server.
window.DICE_RPG_SERVER_URL = 'https://dice-rpg-online.onrender.com';

// Normalize non-JSON responses from the online API so the legacy auth client
// can display the actual HTTP status and a short server response preview.
(() => {
  const originalFetch = window.fetch.bind(window);
  const serverPrefix = window.DICE_RPG_SERVER_URL.replace(/\/+$/, '') + '/';

  window.fetch = async (input, init) => {
    const response = await originalFetch(input, init);
    let requestUrl = '';
    try {
      requestUrl = typeof input === 'string' ? input : input.url;
    } catch (_) {}

    if (!requestUrl.startsWith(serverPrefix)) return response;

    const contentType = response.headers.get('content-type') || '';
    const body = await response.clone().text().catch(() => '');

    if (contentType.toLowerCase().includes('application/json')) {
      try {
        const parsed = JSON.parse(body);
        if (parsed && typeof parsed === 'object') return response;
      } catch (_) {}
    }

    const preview = body.replace(/\s+/g, ' ').trim().slice(0, 180);
    const error = '온라인 서버가 JSON이 아닌 응답을 반환했습니다. HTTP ' +
      response.status + ', Content-Type: ' + (contentType || '없음') +
      (preview ? ', 응답: ' + preview : '') +
      '. Render 서비스 URL과 Deploy 로그를 확인해 주세요.';

    return new Response(JSON.stringify({ error }), {
      status: response.ok ? 502 : response.status,
      statusText: response.ok ? 'Bad Gateway' : response.statusText,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  };
})();

// Load online multiplayer fixes, then friend UI after the page scripts initialize.
document.addEventListener('DOMContentLoaded', () => {
  const fixes = document.createElement('script');
  fixes.src = './online-fixes.js';
  fixes.onload = () => {
    const friends = document.createElement('script');
    friends.src = './friend-system.js';
    document.body.appendChild(friends);
  };
  fixes.onerror = () => console.error('DICE RPG: online-fixes.js를 불러오지 못했습니다.');
  document.body.appendChild(fixes);
}, { once: true });
