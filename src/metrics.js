// One coarse channel per document. Never forward a query, referrer or visitor ID.
const channels = new Set('wechat xhs zhihu reddit hn v2ex youtube douyin bilibili github search media weibo x newsletter direct'.split(' '));
const pageEvents = new Set('landing explore ready city compare adjust copy poster share'.split(' '));
const downloads = new Set(['grid', 'xlsx', 'research', 'viewer']);
const sent = new Set();

function enabled() {
  return location.origin === 'https://comfortearth.org' &&
    !navigator.globalPrivacyControl && navigator.doNotTrack !== '1';
}

function readSource() {
  const params = new URLSearchParams(location.search);
  const tags = [...params.getAll('src'), ...params.getAll('utm_source')];
  return tags.length === 1 && channels.has(tags[0]) ? tags[0] : 'direct';
}

const source = typeof location !== 'undefined' && enabled() ? readSource() : 'direct';
export function countEvent(kind) {
  if (!enabled() || sent.has(kind)) return;
  if (pageEvents.has(kind)) sent.add(kind);
  else if (!downloads.has(kind)) return;
  const lang = document.documentElement.lang;
  const key = kind === 'ready' && /^(zh-Hans|zh-Hant|en|es|ar|de|fr|ja|ko|pt|ru)$/.test(lang)
    ? 'ready-' + lang : kind;
  fetch('/_event/' + key, {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
    headers: {'X-CE-Source': source},
    cache: 'no-store', keepalive: true, redirect: 'error'
  }).catch(() => {});
}

// Static directories, city pages and comparisons share the same counters.
export function trackLanding() {
  if (!enabled() || sent.has('landing')) return;
  countEvent('landing');
  for (const link of document.querySelectorAll('a[href]:not([href^="#"]):not([download])')) {
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin) continue;
    const globe = url.pathname === '/' || url.pathname === '/index.html';
    if (!globe && !/^\/(zh|en)\//.test(url.pathname)) continue;
    if (source !== 'direct') {
      url.searchParams.delete('utm_source');
      url.searchParams.set('src', source);
      link.href = url.href;
    }
    if (globe) {
      link.addEventListener('click', () => countEvent('explore'));
      link.addEventListener('auxclick', event => {
        if (event.button === 1) countEvent('explore');
      });
    }
  }
}
