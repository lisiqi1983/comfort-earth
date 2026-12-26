// Use the same language choice as the globe without fetching city or climate data.
import { LANGUAGES, LANG_META, preferredLanguage, saveLanguage } from './app/language.js';

const root = document.documentElement;
const select = document.getElementById('langSelect');
const description = document.querySelector('meta[name="description"]');
const fields = Array.from(document.querySelectorAll('[data-msg]'));
const english = {
  ...Object.fromEntries(fields.map(el => [el.dataset.msg, el.textContent])),
  description: description.content,
  language: select.getAttribute('aria-label'),
};
const messages = new Map([['en', english]]);
for (const { code, label, dir } of LANGUAGES) {
  const option = new Option(label, code);
  option.lang = code;
  option.dir = dir;
  select.add(option);
}

async function dictionary(lang) {
  if (messages.has(lang)) return messages.get(lang);
  const response = await fetch(`locales/credits/${lang}.json`, { signal: globalThis.AbortSignal?.timeout?.(6000) });
  if (!response.ok) throw new Error('Missing translation');
  const data = await response.json();
  if (Object.keys(english).some(key => typeof data[key] !== 'string' || !data[key].trim())) {
    throw new Error('Incomplete translation');
  }
  messages.set(lang, data);
  return data;
}

let generation = 0;
async function show(lang, persist = false) {
  const ticket = ++generation;
  let strings;
  try {
    strings = await dictionary(lang);
  } catch {
    // Never mix partially translated text with the fallback or overwrite a saved choice.
    strings = english;
    lang = 'en';
    persist = false;
  }
  if (ticket !== generation) return;
  if (persist) {
    saveLanguage(lang);
    const url = new URL(location.href);
    url.searchParams.set('lang', lang);
    history.replaceState(history.state, '', url);
  }
  root.lang = lang;
  root.dir = LANG_META[lang].dir;
  document.title = strings.title + ' · Comfort Earth';
  description.content = strings.description;
  for (const el of fields) el.textContent = strings[el.dataset.msg];
  for (const id of ['home', 'back']) document.getElementById(id).href = './?lang=' + lang;
  select.value = lang;
  select.setAttribute('aria-label', strings.language);
  select.hidden = false;
  root.classList.remove('pending');
}

select.addEventListener('change', () => show(select.value, true));
window.addEventListener('pageshow', event => {
  if (event.persisted) show(preferredLanguage());
});
show(preferredLanguage());
