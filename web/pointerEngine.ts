const INTERACTIVE_SELECTOR = [
  'button',
  'a',
  '[role="button"]',
  '[role="tab"]',
  '.web-btn',
  '.web-nav-pill',
  '.web-filter-pill',
  '.web-card-hover',
  '.web-magnetic',
  'input',
  'textarea',
].join(',');

/**
 * Pure web interactive mouse-pointer & motion engine (zero React / RN imports):
 * - Spring-lerped editorial cursor ring + warm ambient aura
 * - Click ink-ripple burst
 * - Live card spotlight sheen (--mx, --my on .web-spotlight)
 * - 3D perspective tilt (--rx, --ry on .web-tilt-card)
 * - Magnetic cursor pull (--mag-x, --mag-y on .web-magnetic)
 * - Depth mouse parallax (--px, --py on documentElement)
 *
 * Cleanly disabled on touchscreens & prefers-reduced-motion.
 */
export function mountPointerEffects(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const coarseQuery = window.matchMedia?.('(pointer: coarse)');
  const reducedQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (coarseQuery?.matches || reducedQuery?.matches) {
    return () => {};
  }

  const ring = document.createElement('div');
  ring.className = 'theia-cursor-ring';
  ring.setAttribute('aria-hidden', 'true');

  const aura = document.createElement('div');
  aura.className = 'theia-cursor-aura';
  aura.setAttribute('aria-hidden', 'true');

  document.body.appendChild(aura);
  document.body.appendChild(ring);

  let targetX = window.innerWidth / 2;
  let targetY = window.innerHeight / 2;
  let ringX = targetX;
  let ringY = targetY;
  let auraX = targetX;
  let auraY = targetY;
  let visible = false;
  let rafId = 0;

  let activeTilt: HTMLElement | null = null;
  let activeMagnet: HTMLElement | null = null;

  const resetTilt = (el: HTMLElement | null) => {
    if (!el) return;
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
    el.style.setProperty('--lift', '0px');
  };

  const resetMagnet = (el: HTMLElement | null) => {
    if (!el) return;
    el.style.setProperty('--mag-x', '0px');
    el.style.setProperty('--mag-y', '0px');
  };

  const onMove = (e: MouseEvent) => {
    targetX = e.clientX;
    targetY = e.clientY;

    if (!visible) {
      visible = true;
      ring.classList.add('is-visible');
      aura.classList.add('is-visible');
    }

    // Global normalized parallax (-1 .. 1)
    const px = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
    const py = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    document.documentElement.style.setProperty('--px', px.toFixed(3));
    document.documentElement.style.setProperty('--py', py.toFixed(3));

    const target = e.target as HTMLElement | null;

    // Hover state on cursor ring
    const interactive = target?.closest?.(INTERACTIVE_SELECTOR) as HTMLElement | null;
    if (interactive) {
      ring.classList.add('is-hovering');
    } else {
      ring.classList.remove('is-hovering');
    }

    // Spotlight sheen tracking
    const spot = target?.closest?.('.web-spotlight') as HTMLElement | null;
    if (spot) {
      const rect = spot.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      spot.style.setProperty('--mx', `${mx.toFixed(1)}px`);
      spot.style.setProperty('--my', `${my.toFixed(1)}px`);
    }

    // 3D perspective tilt tracking
    const tilt = target?.closest?.('.web-tilt-card') as HTMLElement | null;
    if (tilt !== activeTilt) {
      resetTilt(activeTilt);
      activeTilt = tilt;
    }
    if (tilt) {
      const rect = tilt.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
      const ny = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
      const rx = (-ny * 7.5).toFixed(2);
      const ry = (nx * 7.5).toFixed(2);
      tilt.style.setProperty('--rx', `${rx}deg`);
      tilt.style.setProperty('--ry', `${ry}deg`);
      tilt.style.setProperty('--lift', '-4px');
    }

    // Magnetic button pull tracking
    const magnet = target?.closest?.('.web-magnetic') as HTMLElement | null;
    if (magnet !== activeMagnet) {
      resetMagnet(activeMagnet);
      activeMagnet = magnet;
    }
    if (magnet) {
      const rect = magnet.getBoundingClientRect();
      const dx = (e.clientX - (rect.left + rect.width / 2)) / Math.max(1, rect.width);
      const dy = (e.clientY - (rect.top + rect.height / 2)) / Math.max(1, rect.height);
      magnet.style.setProperty('--mag-x', `${(dx * 10).toFixed(2)}px`);
      magnet.style.setProperty('--mag-y', `${(dy * 8).toFixed(2)}px`);
    }
  };

  const onDown = (e: MouseEvent) => {
    ring.classList.add('is-pressed');
    const ripple = document.createElement('div');
    ripple.className = 'web-click-ripple';
    ripple.style.left = `${e.clientX}px`;
    ripple.style.top = `${e.clientY}px`;
    ripple.setAttribute('aria-hidden', 'true');
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
    document.body.appendChild(ripple);
  };

  const onUp = () => {
    ring.classList.remove('is-pressed');
  };

  const onLeave = () => {
    visible = false;
    ring.classList.remove('is-visible', 'is-hovering', 'is-pressed');
    aura.classList.remove('is-visible');
    resetTilt(activeTilt);
    resetMagnet(activeMagnet);
    activeTilt = null;
    activeMagnet = null;
  };

  const tick = () => {
    ringX += (targetX - ringX) * 0.2;
    ringY += (targetY - ringY) * 0.2;
    auraX += (targetX - auraX) * 0.085;
    auraY += (targetY - auraY) * 0.085;
    ring.style.transform = `translate3d(${ringX.toFixed(1)}px, ${ringY.toFixed(1)}px, 0) translate(-50%, -50%)`;
    aura.style.transform = `translate3d(${auraX.toFixed(1)}px, ${auraY.toFixed(1)}px, 0) translate(-50%, -50%)`;
    rafId = window.requestAnimationFrame(tick);
  };

  window.addEventListener('mousemove', onMove, { passive: true });
  window.addEventListener('mousedown', onDown, { passive: true });
  window.addEventListener('mouseup', onUp, { passive: true });
  document.addEventListener('mouseleave', onLeave);
  rafId = window.requestAnimationFrame(tick);

  return () => {
    window.cancelAnimationFrame(rafId);
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mousedown', onDown);
    window.removeEventListener('mouseup', onUp);
    document.removeEventListener('mouseleave', onLeave);
    resetTilt(activeTilt);
    resetMagnet(activeMagnet);
    ring.remove();
    aura.remove();
  };
}
