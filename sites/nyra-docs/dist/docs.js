const target = () => {
  const item = document.getElementById(location.hash.slice(1));
  if (item?.matches('details')) {
    item.open = true;
    item.scrollIntoView();
  }
};
window.addEventListener('hashchange', target);
target();

const filter = document.querySelector('.filter');
if (filter) {
  const input = filter.querySelector('input');
  const status = filter.querySelector('output');
  const entries = [...document.querySelectorAll('article details[id]')];
  filter.hidden = false;
  input.addEventListener('input', () => {
    const terms = input.value.trim().toLowerCase().split(/\s+/);
    let count = 0;
    for (const entry of entries) {
      const text = entry.textContent.toLowerCase();
      entry.hidden = !terms.every(term => text.includes(term));
      if (!entry.hidden) count++;
    }
    status.textContent = input.value.trim() ? (count ? count + ' matches' : 'No matches. Try a shorter search.') : '';
  });
}
