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

const chapters = document.querySelector('.bar button');
if (chapters) {
  chapters.hidden = false;
  chapters.addEventListener('click', () => {
    chapters.setAttribute('aria-expanded', chapters.getAttribute('aria-expanded') !== 'true');
  });
  document.querySelector('.bar').addEventListener('keydown', event => {
    if (event.key === 'Escape' && chapters.getAttribute('aria-expanded') === 'true') {
      chapters.setAttribute('aria-expanded', 'false');
      chapters.focus();
    }
  });
}

const links = [...document.querySelectorAll('.rail a')];
const sections = links.map(link => document.getElementById(link.hash.slice(1)));
function markSection() {
  const atEnd = window.scrollY > 0 && window.scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
  const index = atEnd ? links.length - 1 : sections.findLastIndex(section => section.getBoundingClientRect().top <= 48);
  const current = links[Math.max(0, index)];
  if (!current || current.hasAttribute('aria-current')) return;
  document.querySelector('.rail [aria-current]')?.removeAttribute('aria-current');
  current.setAttribute('aria-current', 'location');
  const rail = document.querySelector('.rail');
  if (rail.scrollHeight > rail.clientHeight) {
    rail.scrollTop = current.offsetTop - rail.clientHeight / 2;
  }
}
window.addEventListener('scroll', markSection, { passive: true });
window.addEventListener('resize', markSection);
window.addEventListener('load', markSection);
markSection();
