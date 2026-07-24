// Vanilla JS port of the OptionWheel component (originally React).
// Ported instead of imported directly because this project has no
// bundler/JSX transpilation step -- pulling in React here would mean
// standing up a whole build pipeline for one widget. This keeps the
// same easing math, gesture handling (wheel/drag/keyboard), and CSS
// custom-property-driven styling as the source, just expressed as
// plain DOM manipulation instead of React refs/state.
//
// Usage:
//   const wheel = createOptionWheel(containerEl, {
//     items: ['Home', 'Workspace', 'Blockchain History'],
//     defaultSelected: 0,
//     onChange: (index, item) => { ... },
//     side: 'left',
//     ...
//   });
//   wheel.setSelected(1);   // sync externally (e.g. from a router)
//   wheel.destroy();        // clean up rAF/listeners

export function createOptionWheel(container, options = {}) {
  const cfg = {
    items: options.items || ['Ambient', 'House', 'Techno'],
    defaultSelected: options.defaultSelected ?? 0,
    onChange: options.onChange || null,
    textColor: options.textColor || '#a6a6a6',
    activeColor: options.activeColor || '#ffffff',
    side: options.side || 'left',
    fontSize: options.fontSize ?? 3,
    spacing: options.spacing ?? 1.4,
    curve: options.curve ?? 1,
    tilt: options.tilt ?? 6,
    blur: options.blur ?? 2,
    fade: options.fade ?? 0.25,
    minOpacity: options.minOpacity ?? 0.05,
    smoothing: options.smoothing ?? 200,
    inset: options.inset ?? 80,
    loop: options.loop ?? false,
    draggable: options.draggable ?? true,
    soundUrl: options.soundUrl || '',
    soundVolume: options.soundVolume ?? 0.5,
    className: options.className || '',
  };

  const remPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const rowH = Math.max(cfg.fontSize * cfg.spacing * remPx, 1);

  let pos = cfg.defaultSelected;
  let target = cfg.defaultSelected;
  let rafId = null;
  let last = 0;
  let selected = cfg.defaultSelected;
  let wheelTimer = null;
  let drag = null;
  let dragMoved = false;
  let audio = null;
  let audioUrl = '';
  let lastTick = 0;
  let destroyed = false;

  // --- Build DOM ---
  const root = document.createElement('div');
  root.setAttribute('role', 'listbox');
  root.setAttribute('tabindex', '0');
  root.setAttribute('aria-label', 'Option wheel');
  root.className = `option-wheel${cfg.side === 'right' ? ' option-wheel--right' : ''}${cfg.className ? ` ${cfg.className}` : ''}`;
  root.style.setProperty('--ow-text-color', cfg.textColor);
  root.style.setProperty('--ow-active-color', cfg.activeColor);
  root.style.setProperty('--ow-font-size', `${cfg.fontSize}rem`);
  root.style.setProperty('--ow-inset', `${cfg.inset}px`);

  const itemEls = cfg.items.map((label, index) => {
    const el = document.createElement('div');
    el.setAttribute('role', 'option');
    el.setAttribute('aria-selected', String(index === selected));
    el.className = `option-wheel__item${index === selected ? ' option-wheel__item--selected' : ''}`;
    el.textContent = label;
    el.addEventListener('click', () => handleItemClick(index));
    root.appendChild(el);
    return el;
  });

  container.appendChild(root);

  // --- Easing + layout (same math as the React version's runFrame) ---
  function runFrame(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    const tau = Math.max(cfg.smoothing, 1) / 1000;
    const k = 1 - Math.exp(-dt / tau);

    let next = pos + (target - pos) * k;
    const settled = Math.abs(target - next) < 0.001;
    if (settled) next = target;
    pos = next;

    const n = cfg.items.length;
    const mirror = cfg.side === 'right' ? -1 : 1;
    const tiltRad = (cfg.tilt * Math.PI) / 180;
    const R = tiltRad > 0.0005 ? rowH / tiltRad : 0;

    for (let i = 0; i < n; i++) {
      const el = itemEls[i];
      if (!el) continue;
      let d = i - next;
      if (cfg.loop && n > 1) {
        d = ((d % n) + n) % n;
        if (d > n / 2) d -= n;
      }
      const dist = Math.abs(d);
      let x = 0;
      let y = d * rowH;
      let rot = 0;
      if (R > 0) {
        const ang = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, d * tiltRad));
        y = R * Math.sin(ang);
        x = -mirror * R * (1 - Math.cos(ang)) * cfg.curve;
        rot = (mirror * ang * 180) / Math.PI;
      }
      el.style.transform = `translate(${x.toFixed(2)}px, calc(${y.toFixed(2)}px - 50%)) rotate(${rot.toFixed(3)}deg)`;
      el.style.opacity = String(Math.max(cfg.minOpacity, 1 - dist * cfg.fade));
      el.style.filter = cfg.blur > 0 ? `blur(${(dist * cfg.blur).toFixed(2)}px)` : 'none';
      el.style.setProperty('--ow-p', Math.max(0, 1 - Math.min(dist, 1)).toFixed(4));
    }

    rafId = settled ? null : requestAnimationFrame(runFrame);
  }

  function startLoop() {
    if (rafId != null) return;
    last = performance.now();
    rafId = requestAnimationFrame(runFrame);
  }

  function playTick() {
    if (!cfg.soundUrl) return;
    const now = performance.now();
    if (now - lastTick < 70) return;
    lastTick = now;
    if (!audio || audioUrl !== cfg.soundUrl) {
      audio = new Audio(cfg.soundUrl);
      audio.preload = 'auto';
      audioUrl = cfg.soundUrl;
    }
    audio.volume = Math.min(Math.max(cfg.soundVolume, 0), 1);
    audio.currentTime = 0;
    audio.play()?.catch(() => {});
  }

  function applyTarget(value, snap) {
    let v = value;
    if (!cfg.loop) v = Math.min(Math.max(v, 0), Math.max(cfg.items.length - 1, 0));
    if (snap) v = Math.round(v);
    target = v;
    const idx = ((Math.round(v) % cfg.items.length) + cfg.items.length) % cfg.items.length;
    if (idx !== selected) {
      itemEls[selected]?.classList.remove('option-wheel__item--selected');
      itemEls[selected]?.setAttribute('aria-selected', 'false');
      selected = idx;
      itemEls[selected]?.classList.add('option-wheel__item--selected');
      itemEls[selected]?.setAttribute('aria-selected', 'true');
      cfg.onChange?.(idx, cfg.items[idx]);
      playTick();
    }
    startLoop();
  }

  // --- Gestures ---
  function onWheel(e) {
    e.preventDefault();
    const delta = e.deltaMode === 1 ? e.deltaY * 24 : e.deltaY;
    const step = Math.max(-1, Math.min(1, delta / rowH));
    applyTarget(target + step, false);
    if (wheelTimer) clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => applyTarget(target, true), 140);
  }
  root.addEventListener('wheel', onWheel, { passive: false });

  function handlePointerDown(e) {
    if (!cfg.draggable) return;
    drag = { y: e.clientY, start: target, id: e.pointerId };
    dragMoved = false;
    root.classList.add('option-wheel--dragging');
  }
  function handlePointerMove(e) {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (!dragMoved && Math.abs(dy) > 4) {
      dragMoved = true;
      root.setPointerCapture(drag.id);
    }
    if (dragMoved) applyTarget(drag.start - dy / rowH, false);
  }
  function handlePointerEnd() {
    if (!drag) return;
    drag = null;
    root.classList.remove('option-wheel--dragging');
    if (dragMoved) applyTarget(target, true);
  }
  root.addEventListener('pointerdown', handlePointerDown);
  root.addEventListener('pointermove', handlePointerMove);
  root.addEventListener('pointerup', handlePointerEnd);
  root.addEventListener('pointercancel', handlePointerEnd);

  function handleItemClick(index) {
    if (dragMoved) return;
    const cur = target;
    let d = index - (((cur % cfg.items.length) + cfg.items.length) % cfg.items.length);
    if (cfg.loop && cfg.items.length > 1) {
      if (d > cfg.items.length / 2) d -= cfg.items.length;
      else if (d < -cfg.items.length / 2) d += cfg.items.length;
    }
    applyTarget(cur + d, true);
  }

  function handleKeyDown(e) {
    let delta = null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') delta = -1;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') delta = 1;
    if (delta == null) return;
    e.preventDefault();
    applyTarget(Math.round(target) + delta, true);
  }
  root.addEventListener('keydown', handleKeyDown);

  // Initial layout pass.
  applyTarget(target, false);

  return {
    // Sets the selection WITHOUT firing onChange -- for syncing the
    // wheel to external state (e.g. the URL hash) without creating a
    // feedback loop back into the router.
    setSelected(index, snap = true) {
      const clamped = Math.min(Math.max(index, 0), cfg.items.length - 1);
      target = clamped;
      selected = clamped;
      itemEls.forEach((el, i) => {
        el.classList.toggle('option-wheel__item--selected', i === clamped);
        el.setAttribute('aria-selected', String(i === clamped));
      });
      startLoop();
    },
    getSelected() {
      return selected;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (rafId != null) cancelAnimationFrame(rafId);
      if (wheelTimer) clearTimeout(wheelTimer);
      audio?.pause();
      root.remove();
    },
  };
}