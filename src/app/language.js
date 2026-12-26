// Language preferences shared by the globe and standalone pages.
const STORAGE_KEY = 'earthv2.lang';
export const LANGUAGES = [
  { code: 'zh-Hans', label: '简体中文', dir: 'ltr' },
  { code: 'zh-Hant', label: '繁體中文', dir: 'ltr' },
  { code: 'en', label: 'English', dir: 'ltr' },
  { code: 'es', label: 'Español', dir: 'ltr' },
  { code: 'fr', label: 'Français', dir: 'ltr' },
  { code: 'de', label: 'Deutsch', dir: 'ltr' },
  { code: 'ja', label: '日本語', dir: 'ltr' },
  { code: 'ko', label: '한국어', dir: 'ltr' },
  { code: 'ar', label: 'العربية', dir: 'rtl' },
  { code: 'pt', label: 'Português', dir: 'ltr' },
  { code: 'ru', label: 'Русский', dir: 'ltr' },
];
export const SUPPORTED = LANGUAGES.map((l) => l.code);
export const LANG_META = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]));

export function normalizeLang(raw) {
  if (!raw) return null;
  const s = String(raw).trim().toLowerCase().replaceAll('_', '-');
  if (/^zh(?:-|$)/.test(s)) {
    const tags = s.split('-');
    if (tags.includes('hans')) return 'zh-Hans';
    return tags.some(tag => ['hant','tw','hk','mo'].includes(tag)) ? 'zh-Hant' : 'zh-Hans';
  }
  for (const code of SUPPORTED) {
    if (s === code.toLowerCase() || s.startsWith(code.toLowerCase() + '-')) return code;
  }
  return null;
}

export function preferredLanguage() {
  let pick = null;
  try {
    const qs = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('lang') : null;
    pick = normalizeLang(qs) || normalizeLang(globalThis.localStorage?.getItem(STORAGE_KEY));
  } catch {}
  if (!pick && typeof navigator !== 'undefined') {
    const langs = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language];
    for (const raw of langs) {
      pick = normalizeLang(raw);
      if (pick) break;
    }
  }
  return pick || 'en';
}

export function saveLanguage(lang) {
  try { globalThis.localStorage?.setItem(STORAGE_KEY, lang); } catch {}
}
