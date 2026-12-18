// The opening. The teaser fills the screen; scrolling draws it back to its place
// above the name, and the name and credits come in. Without this script, or for
// visitors who ask for less motion, the page shows the finished layout.
(() => {
  const track = document.querySelector('.hero-track');
  const pin = track.querySelector('.hero-pin');
  const hero = pin.querySelector('.hero');
  const frame = pin.querySelector('.hero-frame');
  const copy = pin.querySelector('.hero-copy');
  const video = document.getElementById('teaser');

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    video.removeAttribute('autoplay');
    video.pause();
    video.controls = true;
    return;
  }

  const clamp = (x) => Math.min(1, Math.max(0, x));
  const ease = (x) => x * x * (3 - 2 * x);
  let active = false;
  let queued = false;

  // Where the frame must move and how much it must grow to fill the screen.
  function measure() {
    track.classList.add('scrolly');
    const vw = pin.clientWidth;
    const vh = pin.clientHeight;
    // On a screen too short for the finished layout, leave the page as it is.
    active = copy.offsetTop + copy.offsetHeight <= vh;
    track.classList.toggle('scrolly', active);
    if (!active) return;
    const w = frame.offsetWidth;
    const h = frame.offsetHeight;
    // Wide screens are covered; tall ones show the whole picture across their width.
    const scale = vw >= vh ? Math.max(vw / w, vh / h) : vw / w;
    pin.style.setProperty('--dx', `${vw / 2 - (frame.offsetLeft + w / 2)}px`);
    pin.style.setProperty('--dy', `${vh / 2 - (frame.offsetTop + h / 2)}px`);
    pin.style.setProperty('--s', scale);
    update();
  }

  function update() {
    queued = false;
    if (!active) return;
    const span = track.offsetHeight - innerHeight;
    const p = clamp(-track.getBoundingClientRect().top / span);
    pin.style.setProperty('--open', 1 - ease(clamp((p - 0.04) / 0.72)));
    pin.style.setProperty('--copy', ease(clamp((p - 0.62) / 0.3)));
    pin.style.setProperty('--cue', 1 - clamp(p / 0.12));
  }

  function onScroll() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  }

  // A link reached by keyboard while it is still hidden brings the credits in.
  copy.addEventListener('focusin', () => {
    if (!active) return;
    const end = track.offsetTop + track.offsetHeight - innerHeight;
    if (scrollY < end) scrollTo({ top: end });
  });

  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', measure);
  addEventListener('load', measure);
  measure();
})();
