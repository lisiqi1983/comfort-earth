// Keep the complete directory visible to visitors with JavaScript disabled.
const input = document.querySelector('#cities input');
const rows = [...document.querySelectorAll('#cities li')];
const empty = document.getElementById('empty');
const scope = document.getElementById('scope');
const region = document.getElementById('region');
const country = document.getElementById('country');
const reset = document.getElementById('reset');
const boardLinks = [document.getElementById('board'), document.querySelector('.main')];
const options = [...country.options];
const lang = document.documentElement.lang;
const normal = str => str.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
document.getElementById('filters').hidden = reset.hidden = false;

function filter() {
  const query = normal(input.value.trim());
  const min = Number(scope.selectedOptions[0].dataset.min);
  let matches = 0;
  for (const row of rows) {
    const data = row.dataset;
    row.hidden = data.pop < min || (region.value !== 'all' && data.region !== region.value)
      || (country.value !== 'all' && data.country !== country.value)
      || !normal(data.city).includes(query);
    if (!row.hidden) matches++;
  }
  document.getElementById('matches').textContent = matches;
  document.querySelector('#cities .titles').hidden = !matches;
  empty.hidden = matches > 0;
  reset.disabled = !query && [scope, region, country].every(el => el.value === 'all');
  // Change only the hash so the current language and incoming channel survive.
  for (const a of boardLinks) {
    a.hash = 'v=1&board=1&scope=' + scope.value + '&region=' + region.value + '&country=' + country.value;
  }
}

function chooseRegion() {
  const current = country.value;
  const available = options.slice(1).filter(o => region.value === 'all' || o.dataset.region === region.value);
  available.sort((a, b) => a.text.localeCompare(b.text, lang));
  country.replaceChildren(options[0], ...available);
  country.value = available.some(o => o.value === current) ? current : 'all';
  filter();
}
input.addEventListener('input', filter);
scope.addEventListener('change', filter);
region.addEventListener('change', chooseRegion);
country.addEventListener('change', filter);
reset.addEventListener('click', () => {
  input.value = '';
  scope.value = region.value = country.value = 'all';
  chooseRegion();
});
window.addEventListener('pageshow', chooseRegion);
chooseRegion();
