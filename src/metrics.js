// Only the official deployment receives these counters. No search, location,
// preferences, identifier or URL is sent by this module.
export function countEvent(kind) {
  if (location.origin !== 'https://comfortearth.org' ||
      navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;
  if (!['ready', 'grid', 'xlsx', 'research', 'viewer'].includes(kind)) return;
  const lang = document.documentElement.lang;
  const key = kind === 'ready' && /^(zh-Hans|zh-Hant|en|es|ar|de|fr|ja|ko|pt|ru)$/.test(lang)
    ? 'ready-' + lang : kind;
  fetch('/_event/' + key, {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
    cache: 'no-store', keepalive: true, redirect: 'error'
  }).catch(() => {});
}
