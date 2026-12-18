// Render owns signup/login/session validation and Socket.IO multiplayer.
// Cloudflare Worker owns friend codes, friend lists, and persisted text chat.
window.DICE_RPG_SERVER_URL = 'https://dice-rpg-online.onrender.com';
window.DICE_RPG_API_URL = 'https://dice-rpg-api.2620823.workers.dev';

(() => {
  const originalFetch = window.fetch.bind(window);
  const serverOrigin = new URL(window.DICE_RPG_SERVER_URL).origin;
  const apiBase = new URL(window.DICE_RPG_API_URL);

  // Keep signup, login, and session validation on Render. Only legacy
  // friend REST routes are redirected; the friend UI normally calls Worker directly.
  window.fetch = async (input, init) => {
    let requestUrl = '';
    try {
      requestUrl = typeof Request !== 'undefined' && input instanceof Request
        ? input.url
        : String(input);
    } catch (_) {}

    let targetUrl = requestUrl;
    let targetInput = input;
    try {
      const parsed = new URL(requestUrl, window.location.href);
      const isFriendApi = parsed.pathname === '/api/friends' || parsed.pathname.startsWith('/api/friends/');
      if (parsed.origin === serverOrigin && isFriendApi) {
        const workerUrl = new URL(parsed.pathname + parsed.search, apiBase);
        targetUrl = workerUrl.toString();
        targetInput = typeof Request !== 'undefined' && input instanceof Request
          ? new Request(targetUrl, input)
          : targetUrl;
      }
    } catch (_) {}

    const response = await originalFetch(targetInput || input, init);
    const isApiRequest = (() => {
      try { return new URL(targetUrl, window.location.href).origin === apiBase.origin; }
      catch (_) { return false; }
    })();
    if (!isApiRequest) return response;

    const contentType = response.headers.get('content-type') || '';
    const body = await response.clone().text().catch(() => '');
    if (contentType.toLowerCase().includes('application/json')) {
      try {
        const parsed = JSON.parse(body);
        if (parsed && typeof parsed === 'object') return response;
      } catch (_) {}
    }

    const preview = body.replace(/\\s+/g, ' ').trim().slice(0, 180);
    const error = 'Cloudflare API가 JSON이 아닌 응답을 반환했습니다. HTTP ' +
      response.status + ', Content-Type: ' + (contentType || '없음') +
      (preview ? ', 응답: ' + preview : '') +
      '. Worker의 /api 경로와 배포 상태를 확인해 주세요.';
    return new Response(JSON.stringify({ error }), {
      status: response.ok ? 502 : response.status,
      statusText: response.ok ? 'Bad Gateway' : response.statusText,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  };
})();

// Load multiplayer fixes and friend UI after the page scripts initialize.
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
