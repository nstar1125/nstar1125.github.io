// The bar at the top: it comes in at the first section after the opening, and marks
// the link of the section that is on screen.
(() => {
  const mast = document.querySelector('.masthead');
  const links = [...document.querySelectorAll('#section-nav a')];
  const sections = links.map((a) => document.getElementById(a.hash.slice(1)));
  let queued = false;

  function update() {
    queued = false;
    // The section on screen is the last one whose top has passed the upper third.
    const line = innerHeight * 0.35;
    // Before the first of them, none is marked and the bar stays away.
    let current = -1;
    sections.forEach((el, i) => {
      if (el.getBoundingClientRect().top <= line) current = i;
    });
    // At the very end of the page the last section is the one being read.
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) {
      current = sections.length - 1;
    }
    mast.classList.toggle('shown', current >= 0);
    links.forEach((a, i) => {
      if (i === current) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
    if (current >= 0) links[current].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function onScroll() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  }

  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  addEventListener('load', update);
  update();
})();
