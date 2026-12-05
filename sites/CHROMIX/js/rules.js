import { isWild, isDraw } from './cards.js';
import { COLORS } from './settings.js';

export function canPlay(card, context) {
  const { topCard, currentColor, penalty, settings, handSize, drawnId } = context;
  if (!card || (drawnId && card.id !== drawnId)) return false;
  if (handSize === 1 && card.type !== 'number' && !settings.specialFinish) return false;
  if (penalty > 0) return settings.stacking !== false && isDraw(card);
  if (isWild(card)) return true;
  return card.color === currentColor || (card.type === 'number' && topCard.type === 'number' && card.value === topCard.value)
    || (card.type !== 'number' && card.type === topCard.type);
}
export function ruleContext(state, player = state.current) {
  return { topCard: state.discard.at(-1), currentColor: state.currentColor, penalty: state.penalty,
    settings: state.settings, handSize: state.players[player].hand.length, drawnId: state.drawnId, legacy: state.rulesVersion === 1 };
}

export function canPlayGroup(cards, context) {
  if (!Array.isArray(cards) || cards.length < 2 || cards.length > context.handSize || !context.settings.batchPlay) return false;
  const first = cards[0];
  if (!canPlay(first, context) || ['swap', 'redraw'].includes(first.type)) return false;
  if (context.legacy && (first.type !== 'number' || context.penalty || context.drawnId)) return false;
  if (first.type !== 'number' && cards.length === context.handSize && !context.settings.specialFinish) return false;
  return cards.every(c => c?.type === first.type && c.value === first.value)
    && new Set(cards.map(c => c.id)).size === cards.length;
}

export function colorChoices(state) {
  if (state.pending?.lastColors) return state.pending.lastColors;
  return COLORS.slice(0, state.settings.colorCount).map(c => c.id);
}
