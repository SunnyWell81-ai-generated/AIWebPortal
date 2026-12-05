import { cardLabel } from './cards.js';

export const MOTION_SCALE = { off: 0, fast: .5, normal: 1, slow: 1.5 };
const TIMING = { card: 300, stagger: 55, notice: 420 };
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const running = new Set();

export function motionMultiplier(speed, factor = 1) {
  return motionPreference.matches ? 0 : (MOTION_SCALE[speed] ?? 1) * factor;
}
export function stopAnimations() {
  for (const { animation, cleanup } of running) {
    animation.cancel();
    cleanup();
  }
  running.clear();
}
motionPreference.addEventListener('change', stopAnimations);

export function animateAction(root, events, game, speed, factor = 1) {
  const scale = motionMultiplier(speed, factor);
  if (!scale || document.hidden || !Element.prototype.animate) return;
  const at = selector => root.querySelector(selector);
  const seat = index => at(`[data-seat="${index}"]`);
  function animate(el, frames, duration, delay = 0, cleanup = () => {}) {
    if (!el) return cleanup();
    const animation = el.animate(frames, { duration: duration * scale, delay: delay * scale, easing: 'ease-out', fill: 'backwards' });
    const entry = { animation, cleanup };
    const done = () => { if (running.delete(entry)) cleanup(); };
    running.add(entry);
    animation.onfinish = done;
    animation.oncancel = done;
  }
  function fly(from, to, delay, card) {
    if (!from || !to) return;
    const a = from.getBoundingClientRect?.() ?? from, b = to.getBoundingClientRect();
    const ghost = document.createElement('span');
    ghost.className = `flight-card ${card?.color ? `color-${card.color}` : ''}`;
    ghost.setAttribute('aria-hidden', 'true');
    ghost.textContent = card ? cardLabel(card) : 'c.';
    ghost.style.left = `${a.left + a.width / 2}px`;
    ghost.style.top = `${a.top + a.height / 2}px`;
    root.append(ghost);
    const dx = b.left + b.width / 2 - a.left - a.width / 2;
    const dy = b.top + b.height / 2 - a.top - a.height / 2;
    animate(ghost, [{ opacity: 0, transform: 'translate(-50%,-50%) scale(.8)' },
      { offset: .12, opacity: 1 }, { opacity: .8, transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) rotate(8deg)` }],
    TIMING.card, delay, () => ghost.remove());
  }
  function pulse(el, frames = [{ opacity: .45, transform: 'scale(.94)' }, { opacity: 1, transform: 'scale(1)' }]) {
    animate(el, frames, TIMING.notice);
  }
  const deck = at('.draw-pile'), discard = at('.discard-card');
  for (const event of events) {
    const player = seat(event.seat);
    switch (event.kind) {
      case 'deal': {
        const rounds = Math.min(3, game.settings.initialHand);
        for (let round = 0; round < rounds; round++) game.players.forEach((_, i) => fly(deck, seat(i), (round * game.players.length + i) * TIMING.stagger));
        break;
      }
      case 'select': {
        const tile = event.cardId && at(`[data-id="${event.cardId}"]`);
        if (tile && event.previous) {
          const dy = event.previous.top - tile.getBoundingClientRect().top;
          animate(tile, [{translate: `0 ${dy}px`}, {translate: '0 0'}], 160);
        }
        break;
      }
      case 'play': {
        (event.visibleCards ?? []).forEach((card, i) => fly(event.origins?.get(card.id) ?? player, discard, i * TIMING.stagger, card));
        break;
      }
      case 'draw':
      case 'uno-penalty': {
        const hand = event.seat === game.current && at('.just-drawn') || player;
        for (let i = 0; i < Math.min(3, event.count ?? 1); i++) fly(deck, hand, i * TIMING.stagger);
        break;
      }
      case 'refill':
        pulse(deck, [{transform: 'rotate(-9deg)'}, {transform: 'rotate(8deg)'}, {transform: 'rotate(0)'}]); break;
      case 'swap':
        fly(player, seat(event.target), 0); fly(seat(event.target), player, TIMING.stagger); break;
      case 'redraw':
        fly(player, discard, 0); fly(deck, player, TIMING.stagger * 3); break;
      case 'skip': pulse(player); break;
      case 'reverse':
        pulse(at('.direction-label span'), [{transform: 'scaleX(-1)'}, {transform: 'scaleX(1)'}]); break;
      case 'penalty': pulse(at('.table-status')); break;
      case 'uno': {
        if (!player || event.seat === undefined) break;
        const badge = document.createElement('span');
        badge.className = 'uno-effect';
        badge.textContent = 'UNO!';
        badge.setAttribute('aria-hidden', 'true');
        player.append(badge);
        animate(badge, [{opacity: 0, translate: '0 6px'}, {opacity: 1}, {opacity: 0, translate: '0 -18px'}], 680, 0, () => badge.remove());
        break;
      }
      case 'rank': pulse(player?.querySelector('.rank-badge')); break;
      case 'win': pulse(at('.result-overlay .dialog')); break;
    }
  }
}
