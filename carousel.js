const interval = 15000;
const stride = 1.05;

export function wrap(index, count) {
  return ((index % count) + count) % count;
}

export function startCarousel(view, rows, appendCard) {
  const single = rows.length === 1;
  const reduced = single ? null : matchMedia('(prefers-reduced-motion: reduce)');
  const slots = new Map();
  let position = 0;
  let frame, lastTime, drag;
  let hovered = false;
  let dragged = false;

  function paint() {
    const center = Math.round(position);
    for (const [index, card] of slots) {
      if (Math.abs(index - center) > 1) {
        card.remove();
        slots.delete(index);
      }
    }
    for (let index = center - 1; index <= center + 1; index++) {
      if (!slots.has(index)) slots.set(index, appendCard(view, rows[wrap(index, rows.length)]));
      const card = slots.get(index);
      const distance = index - position;
      card.tabIndex = index === center ? 0 : -1;
      card.style.transform = `translateX(${distance * stride * 100 - 50}%) rotateY(${-distance * 12}deg) scale(${1 - Math.abs(distance) * .06})`;
    }
  }

  function tick(time) {
    if (lastTime !== undefined) position += Math.min(time - lastTime, 100) / interval;
    lastTime = time;
    paint();
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    if (single) return;
    cancelAnimationFrame(frame);
    lastTime = undefined;
    if (!drag && !hovered && !reduced.matches && !view.querySelector(':focus-visible')) frame = requestAnimationFrame(tick);
  }

  view.onpointerenter = event => {
    hovered = event.pointerType === 'mouse';
    sync();
  };
  view.onpointerleave = () => { hovered = false; sync(); };
  view.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    dragged = false;
    drag = { id: event.pointerId, x: event.clientX, start: position, width: view.querySelector('.card').offsetWidth * stride };
    (event.target.closest('a') ?? view).setPointerCapture(event.pointerId);
    sync();
  };
  view.onpointermove = event => {
    if (event.pointerId !== drag?.id) return;
    const dx = event.clientX - drag.x;
    if (!dragged && Math.abs(dx) <= 8) return;
    if (!dragged && !view.hasPointerCapture(event.pointerId)) view.setPointerCapture(event.pointerId);
    dragged = true;
    if (single) return;
    position = drag.start - dx / drag.width;
    paint();
  };
  view.onpointerup = view.onpointercancel = event => {
    if (event.pointerId !== drag?.id) return;
    drag = undefined;
    sync();
  };
  view.onclick = event => {
    if (dragged && event.detail !== 0) event.preventDefault();
  };
  if (single) {
    appendCard(view, rows[0]);
    return;
  }
  view.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    position = Math.round(position) + (event.key === 'ArrowRight' ? 1 : -1);
    paint();
    slots.get(position).focus({ preventScroll: true });
  };
  view.addEventListener('focusin', sync);
  view.addEventListener('focusout', sync);
  reduced.addEventListener('change', sync);
  paint();
  sync();
  return () => {
    view.removeEventListener('focusin', sync);
    view.removeEventListener('focusout', sync);
    cancelAnimationFrame(frame);
    reduced.removeEventListener('change', sync);
  };
}
