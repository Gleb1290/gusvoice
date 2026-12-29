'use strict';

const platforms = Object.fromEntries(
  [...document.querySelectorAll('[data-os]')].map(link => [link.dataset.os, link]),
);
const languageButton = document.querySelector('.language');
const heroLink = document.querySelector('#hero-download');
const heroText = heroLink.querySelector('[data-en]');
const player = document.querySelector('video');
const scenes = [...document.querySelectorAll('[data-scene]')];
const platform = /Android/i.test(navigator.userAgent) ? 'android'
  : /Windows/i.test(navigator.userAgent) ? 'windows' : 'web';
const guestPage = /^\/g(?:\/|$)/.test(location.pathname);
const inviteCode = guestPage ? null : /^#invite=([A-Za-z0-9]{4,64})$/.exec(location.hash)?.[1];
const inviteLink = inviteCode ? `https://${location.host}/i/${inviteCode}` : null;
const inviteStatus = document.querySelector('#invite-status');
let inviteState = null;
let english = new URLSearchParams(location.search).get('lang') === 'en';

function setupInvite() {
  const address = new URL(location.href);
  address.pathname = '/i/' + inviteCode;
  address.hash = '';
  history.replaceState(history.state, '', address);

  document.querySelector('#download-intro').hidden = true;
  document.querySelector('#invite-intro').hidden = false;
  document.querySelector('#invite-host').textContent = location.host;
  const appLink = document.querySelector('#invite-app');
  appLink.href = 'gusvoice://join?invite=' + encodeURIComponent(inviteLink);
  if (platform !== 'web') {
    appLink.classList.replace('text-link', 'primary');
    document.querySelector('#invite-web').classList.replace('primary', 'text-link');
    appLink.parentElement.prepend(appLink);
  }

  for (const link of document.querySelectorAll('[data-web-cta]')) {
    link.href = '/join?invite=' + encodeURIComponent(inviteCode);
  }
  document.querySelector('.nav-app span').textContent = 'Войти в браузере';
  document.querySelector('.nav-app span').dataset.en = 'Join in your browser';
  const webLabel = platforms.web.querySelector('span');
  webLabel.textContent = 'Войти в браузере';
  webLabel.dataset.en = 'Join in your browser';

  // Launch the custom protocol only from the user's click. Starting it here can
  // consume the first click on “Join in your browser” in a fresh browser session.
}

function renderInviteStatus() {
  const messages = {
    unknown: ['Приглашение недоступно. Если ты уже на сервере, открой ссылку в приложении.',
      'Invitation unavailable. If you already belong to this server, open the link in the app.'],
    unavailable: ['Не удалось проверить приглашение. Можно попробовать открыть его в приложении или браузере.',
      'Could not verify the invitation. You can try opening it in the app or browser.'],
  };
  inviteStatus.hidden = !inviteState;
  inviteStatus.textContent = inviteState ? messages[inviteState][Number(english)] : '';
}

function updateHero() {
  heroLink.href = platforms[platform].href;
  heroText.textContent = platform === 'web'
    ? (inviteCode ? (english ? 'Join in your browser' : 'Войти в браузере')
      : (english ? 'Open in browser' : 'Открыть в браузере'))
    : (english ? 'Download for ' : 'Скачать для ') + (platform === 'android' ? 'Android' : 'Windows');
  heroLink.querySelector('.down').textContent = platform === 'web' ? '↗' : '↓';
}

function setLanguage() {
  document.documentElement.lang = english ? 'en' : 'ru';
  document.title = english ? 'GusVoice — voice, chat and screen sharing' : 'GusVoice — голос, чаты и показ экрана';
  for (const element of document.querySelectorAll('[data-en]')) {
    element.dataset.ru ??= element.textContent;
    element.textContent = english ? element.dataset.en : element.dataset.ru;
  }
  const group = document.querySelector('.feature-menu');
  group.setAttribute('aria-label', english ? 'Demos' : 'Демонстрации');
  player.setAttribute('aria-label', scenes.find(button => button.getAttribute('aria-pressed') === 'true').querySelector('strong').textContent);
  languageButton.textContent = english ? 'RU' : 'EN';
  languageButton.setAttribute('aria-label', english ? 'Русский' : 'English');
  renderInviteStatus();
  updateHero();
}

function startDownloadLanding() {
  if (inviteCode) setupInvite();
  languageButton.hidden = false;
  languageButton.addEventListener('click', () => {
    english = !english;
    const url = new URL(location.href);
    if (english) url.searchParams.set('lang', 'en');
    else url.searchParams.delete('lang');
    history.replaceState(null, '', url);
    setLanguage();
  });
  setLanguage();

  for (const button of scenes) {
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-pressed') === 'true') return;
      player.pause();
      const name = button.dataset.scene;
      player.poster = '/download/media/' + name + '.png';
      player.src = '/download/media/' + name + '.mp4';
      player.setAttribute('aria-label', button.querySelector('strong').textContent);
      for (const item of scenes) item.setAttribute('aria-pressed', String(item === button));
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) player.play().catch(() => {});
    });
  }

  const art = document.querySelector('.on-air');
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.target === art) art.classList.toggle('paused', !entry.isIntersecting);
        else if (!entry.isIntersecting) player.pause();
      }
    });
    observer.observe(art);
    observer.observe(player);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) player.pause();
  });

  const apiBase = instanceApi();
  void publicRelease().catch(() => {});
  void apiBase.then(windowsForInstance).catch(() => {});
  if (inviteCode) {
    void apiBase.then(loadInvite).catch(() => {
      inviteState = 'unavailable';
      renderInviteStatus();
    });
  }
}

async function getJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000), ...options,
  });
  if (!response.ok) throw Error('Unavailable');
  return response.json();
}

// Both links already point to a verified signed release when offline or rate-limited.
async function publicRelease() {
  const release = await getJson('https://api.github.com/repos/Gleb1290/gusvoice/releases/latest');
  if (!/^v\d+\.\d+\.\d+$/.test(release.tag_name) || release.draft || release.prerelease) return;
  const version = release.tag_name.slice(1);
  const fallbackTag = new URL(platforms.android.href).pathname.split('/').at(-2);
  if (release.tag_name.localeCompare(fallbackTag, 'en', { numeric: true }) < 0) return;
  const prefix = 'https://github.com/Gleb1290/gusvoice/releases/download/' + release.tag_name + '/';
  const filenames = {
    android: 'GusVoice-' + release.tag_name + '-android-aarch64.apk',
    windows: 'GusVoice_' + version + '_x64-setup.exe',
  };
  for (const [os, filename] of Object.entries(filenames)) {
    if (release.assets?.some(asset => asset.browser_download_url === prefix + filename)) {
      if (os === 'windows' && platforms.windows.dataset.instance) continue;
      platforms[os].href = prefix + filename;
    }
  }
  updateHero();
}

async function instanceApi() {
  const config = await getJson('/config.json');
  const api = new URL(config.apiUrl, location.origin);
  if (!config.apiUrl || api.protocol !== 'https:' || api.username || api.password || api.search || api.hash) {
    throw Error('Unavailable');
  }
  return api.href.replace(/\/+$/, '');
}

async function windowsForInstance(api) {
  const base = api + '/api/download/';
  const latest = await getJson(base + 'latest');
  if (!latest.windows || !latest.version) return;
  platforms.windows.dataset.instance = 'true';
  platforms.windows.href = base + 'windows';
  updateHero();
}

function renderPeers(peers) {
  const section = document.querySelector('#invite-peers');
  const list = section.querySelector('ul');
  const seen = new Set([inviteLink ? new URL(inviteLink).origin : location.origin]);
  for (const peer of peers) {
    if (typeof peer?.name !== 'string' || !peer.name.trim() || typeof peer.clientOrigin !== 'string') continue;
    let origin;
    try {
      const url = new URL(peer.clientOrigin);
      if (url.protocol !== 'https:' || url.username || url.password) continue;
      origin = url.origin;
    } catch {
      continue;
    }
    if (seen.has(origin)) continue;
    seen.add(origin);
    const link = document.createElement('a');
    link.href = origin + '/join?invite=' + encodeURIComponent(inviteLink);
    link.rel = 'noreferrer';
    const host = new URL(origin).host;
    const name = document.createElement('bdi');
    name.textContent = peer.name.trim();
    const address = document.createElement('bdi');
    address.dir = 'ltr';
    address.textContent = host;
    if (name.textContent !== host) link.append(name, ' · ');
    link.append(address);
    const item = document.createElement('li');
    item.append(link);
    list.append(item);
  }
  section.hidden = !list.children.length;
}

async function loadInvite(api) {
  const result = await getJson(api + '/api/invites/' + inviteCode + '/open', { redirect: 'error' });
  if (result.known === false) {
    inviteState = 'unknown';
    renderInviteStatus();
    return;
  }
  if (result.known !== true || !Array.isArray(result.peers)) throw Error('Unavailable');
  renderPeers(result.peers);
}

startDownloadLanding();
if (guestPage) {
  languageButton.hidden = true;
  document.documentElement.classList.add('guest-route');
  document.documentElement.lang = 'ru';
  document.title = 'Гостевой голос · GusVoice';
  document.querySelector('.top .brand').href = '#voice-guest';
  document.querySelector('#voice-guest').hidden = false;
  import('/voice-guest.js').catch(() => {
    document.querySelector('#guest-status').textContent = 'Не удалось загрузить вход. Обнови страницу и попробуй ещё раз.';
  });
}
