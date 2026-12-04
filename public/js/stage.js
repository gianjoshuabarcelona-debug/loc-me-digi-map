// Phone <-> full-screen stage. CSS transitions on .phone do the motion;
// this file sets the start/target boxes and the classes, then tracks the state.
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const duration = () => (reduceMotion.matches ? 0 : 850); // CSS transition is .8s

export function initStage({ onOpenStart, onOpenEnd, onCloseStart, onCloseEnd } = {}) {
  const phone = document.getElementById('phone');
  const slot = document.getElementById('phoneSlot');
  const screen = document.getElementById('screen');
  const closeBtn = document.getElementById('closeBtn');
  const root = document.documentElement;
  let isOpen = false;
  let busy = false;

  screen.inert = true;
  // The closed phone is one big button; open, it holds real controls, so drop the role.
  const asButton = on => {
    if (on) { phone.setAttribute('role', 'button'); phone.tabIndex = 0; phone.setAttribute('aria-label', 'Open the Loc Me Digi-Map map'); }
    else { phone.removeAttribute('role'); phone.removeAttribute('tabindex'); phone.removeAttribute('aria-label'); }
  };

  // Show the back first; the first tap turns the phone to its interactive screen.
  const hint = document.getElementById('hint');
  const setHint = t => { if (hint && !hint.textContent.startsWith('Could not')) hint.textContent = t; };
  const flipDuration = () => (reduceMotion.matches ? 0 : 1100); // CSS transition is 1.1s
  const clearSlotButton = () => ['role', 'tabindex', 'aria-label'].forEach(a => slot.removeAttribute(a));
  function turnOver() {
    if (busy || !slot.classList.contains('is-back')) return;
    busy = true;
    slot.classList.remove('is-back');
    phone.inert = false;
    clearSlotButton();
    setHint('Tap the phone to open the map');
    setTimeout(() => { slot.classList.add('is-settled'); busy = false; phone.focus(); }, flipDuration());
  }
  phone.inert = true;
  slot.setAttribute('role', 'button');
  slot.tabIndex = 0;
  slot.setAttribute('aria-label', 'Turn the phone over');
  setHint('Tap the phone to turn it over');
  slot.addEventListener('click', turnOver);
  slot.addEventListener('keydown', e => {
    if (e.target === slot && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); turnOver(); }
  });

  function place(r) {
    phone.style.top = r.top + 'px';
    phone.style.left = r.left + 'px';
    phone.style.width = r.width + 'px';
    phone.style.height = r.height + 'px';
  }

  function open() {
    if (isOpen || busy) return;
    busy = true;
    const rect = phone.getBoundingClientRect();
    // 1) pin the phone exactly where it is, without transition
    phone.classList.add('is-opening');
    phone.style.transition = 'none';
    place(rect);
    void phone.offsetWidth; // reflow so the start box is applied
    // 2) clear the inline box and grow to full screen; CSS transitions run from rect to full
    phone.style.cssText = '';
    phone.classList.add('is-full');
    // 3) map and app
    root.classList.add('map-open');
    screen.inert = false;
    asButton(false);
    onOpenStart?.();
    setTimeout(() => {
      isOpen = true;
      busy = false;
      onOpenEnd?.();
      closeBtn.focus();
    }, duration());
  }

  function close() {
    if (!isOpen || busy) return;
    busy = true;
    onCloseStart?.();
    const target = slot.getBoundingClientRect();
    phone.classList.remove('is-full');
    place(target);
    setTimeout(() => {
      phone.classList.remove('is-opening');
      phone.style.cssText = '';
      root.classList.remove('map-open');
      screen.inert = true;
      asButton(true);
      isOpen = false;
      busy = false;
      onCloseEnd?.();
      phone.focus();
    }, duration());
  }

  phone.addEventListener('click', () => { if (!isOpen) open(); });
  phone.addEventListener('keydown', e => {
    if (e.target === phone && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      open();
    }
  });
  closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
}
