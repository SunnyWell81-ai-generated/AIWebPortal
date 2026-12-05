import { canPlay, canPlayGroup, colorChoices } from './rules.js';
import { isDraw } from './cards.js';
import { COLORS } from './settings.js';
import { nextPlayer, isActive } from './turnManager.js';
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
/** Capability boundary. Never pass engine state to chooseMove. No deck or opponent hands. */
export function createCpuView(state) {
  const own = state.players[state.current];
  return freeze(structuredClone({
    self: state.current, difficulty: own.difficulty, phase: state.phase,
    hand: own.hand, topCard: state.discard.at(-1), currentColor: state.currentColor,
    players: state.players.map(p => ({ name: p.name, count: p.hand.length, rank: p.rank ?? null })),
    colors: state.phase === 'COLOR' ? colorChoices(state) : null, outgoing: state.pending?.cardIds ?? [], legacy: state.rulesVersion === 1,
    direction: state.direction, next: nextPlayer(state), penalty: state.penalty,
    drawnId: state.drawnId, uno: own.uno,
    callWindow: state.callWindow,
    history: state.logs.slice(-18).map(({ kind, seat, color }) => ({ kind, seat, color })),
    rules: {
      colorCount: state.settings.colorCount, specialFinish: state.settings.specialFinish,
      reverseTwo: state.settings.reverseTwo, targetMode: state.settings.targetMode,
      unoMode: state.settings.unoMode, batchPlay: state.settings.batchPlay, stacking: state.settings.stacking,
    },
  }));
}
const pick = (list, random) => list[Math.floor(random() * list.length)];
export function chooseColor(view, random = Math.random) {
  const colors = COLORS.filter(c => view.colors ? view.colors.includes(c.id) : COLORS.indexOf(c) < view.rules.colorCount);
  if (view.difficulty === 'easy') return pick(colors, random).id;
  const scores = Object.fromEntries(colors.map(c => [c.id, 0]));
  const outgoing = new Set(view.outgoing);
  view.hand.forEach(c => { if (c.color && !outgoing.has(c.id) && Object.hasOwn(scores, c.color)) scores[c.color] += c.type === 'number' ? 1 : 1.2; });
  return colors.reduce((best, c) => scores[c.id] > scores[best.id] ? c : best).id;
}
export function chooseTarget(view) {
  if (view.rules.targetMode === 'next') return view.next;
  const others = view.players.map((p, id) => ({ ...p, id })).filter(p => p.id !== view.self && isActive(p));
  // Both targeted effects use the smallest active hand.
  return others.reduce((a, b) => b.count < a.count ? b : a).id;
}
function context(view) {
  return { topCard: view.topCard, currentColor: view.currentColor, penalty: view.penalty, settings: view.rules, handSize: view.hand.length, drawnId: view.drawnId, legacy: view.legacy };
}
export function legalCards(view) {
  const ctx = context(view);
  return view.hand.filter(c => canPlay(c, ctx));
}
export function chooseMove(view, random = Math.random) {
  if (view.phase === 'HANDOFF') return { type: 'REVEAL' };
  if (view.phase === 'COLOR') return { type: 'COLOR', color: chooseColor(view, random) };
  if (view.phase === 'TARGET') return { type: 'TARGET', target: chooseTarget(view) };
  if (view.phase !== 'ACTION') return null;
  if (view.callWindow && view.callWindow.offender !== view.self && (view.difficulty !== 'easy' || random() > 0.4)) return { type: 'CALL_UNO', player: view.self };
  let legal = legalCards(view);
  if (!legal.length) return { type: view.drawnId ? 'PASS' : 'DRAW' };
  // In long hands the next seat is more likely to counter. Taking a small
  // penalty now can cost less than keeping the chain alive.
  if (!view.legacy && view.hand.length >= 12 && view.players[view.next].count >= 8) {
    if (view.penalty && view.penalty <= 8) {
      const canShedGroup = view.rules.batchPlay
        && ['draw2', 'draw4'].some(type => legal.filter(c => c.type === type).length >= 3);
      if (!canShedGroup) return { type: 'DRAW' };
    } else if (!view.penalty) {
      const other = legal.filter(c => !isDraw(c));
      if (other.length) legal = other;
    }
  }
  const groups = new Map();
  const key = c => c.type === 'number' ? c.value : c.type;
  for (const c of view.hand) {
    const k = key(c);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const ctx = context(view);
  function groupFor(first) {
    const group = [first, ...groups.get(key(first)).filter(c => c.id !== first.id)];
    if (first.type !== 'number' && !view.rules.specialFinish && group.length === view.hand.length) group.pop();
    return canPlayGroup(group, ctx) ? group : [first];
  }
  let card;
  if (view.difficulty === 'easy') card = pick(legal, random);
  else {
    const counts = Object.fromEntries(COLORS.map(c => [c.id, view.hand.filter(h => h.color === c.id).length]));
    const threat = view.players[view.next].count <= 2;
    const target = chooseTarget(view);
    const score = c => {
      let value = c.color ? counts[c.color] * 2 + 3 : -2;
      if (c.type === 'number') value += c.value / 30 + (!view.penalty && !view.drawnId ? (view.rules.batchPlay ? groups.get(key(c)).length * 4 : 0) : 0);
      if (c.type === 'skip' || c.type === 'reverse') value += threat ? 9 : 1;
      if (c.type === 'draw2' || c.type === 'draw4') value += view.penalty ? 25 : threat ? 14 : -1;
      if (c.type === 'swap') value += view.hand.length - 1 - view.players[target].count > 0 ? 18 : -18;
      if (c.type === 'redraw') value += threat ? 5 : -3;
      if (view.difficulty === 'hard') {
        if (c.color) value += counts[c.color] ** 1.5;
        if (view.hand.length <= 3 && !view.rules.specialFinish && c.type !== 'number') value += 18;
        // All evidence below is public. Infer a next player's preferred color from played cards.
        if (c.color && view.history.some(h => h.kind === 'play' && h.seat === view.next && h.color === c.color)) value -= 3;
      }
      return value;
    };
    card = legal.map(c => ({ c, score: score(c) })).reduce((best, move) => move.score > best.score ? move : best).c;
  }
  const group = groupFor(card);
  if (view.hand.length - group.length === 1 && !view.uno && (view.difficulty !== 'easy' || random() > 0.22)) {
    return { type: 'UNO', ...(group.length > 1 ? { cardIds: group.map(c => c.id) } : {}) };
  }
  return group.length > 1 ? { type: 'PLAY_MANY', cardIds: group.map(c => c.id) } : { type: 'PLAY', cardId: card.id };
}
