import { VERSION, migrateSettings, validateSettings, COLORS, SPECIALS } from './settings.js';
import { PHASES } from './gameEngine.js';
import { canPlay, canPlayGroup, ruleContext } from './rules.js';
import { isActive } from './turnManager.js';
import { ownsGameLock } from './tabLock.js';
export const KEYS = { settings: 'chromix.settings.v2', game: 'chromix.game.v2' };
const OLD_KEYS = { settings: 'chromix.settings.v1', game: 'chromix.game.v1' };
const invalid = () => { throw new Error('セーブデータが破損しているか、対応していない形式です。'); };
const integer = (x, min, max) => Number.isSafeInteger(x) && x >= min && x <= max;
export function validateState(input, copy = true) {
  if (!input || ![1, VERSION].includes(input.version)) invalid();
  const s = copy || input.version === 1 ? structuredClone(input) : { ...input };
  if (s.version === 1) {
    s.version = VERSION;
    s.rulesVersion = 1;
    s.settings = migrateSettings(s.settings, true);
    s.finishOrder = [];
    if (!Array.isArray(s.players)) invalid();
    s.players.forEach(p => { p.rank = null; p.unoCards = null; });
    if (Array.isArray(s.discard) && s.discard.length > 500) s.discard = s.discard.slice(-500);
  } else s.settings = validateSettings(s.settings);
  if (![1, 2].includes(s.rulesVersion)) invalid();
  if (s.rulesVersion === 1 && (s.settings.finishMode !== 'single' || !s.settings.batchPlay || !s.settings.stacking || s.settings.unoPenalty !== 5)) invalid();
  const n = s.settings.players.length;
  if (!Array.isArray(s.players) || s.players.length !== n || !PHASES.includes(s.phase) || !integer(s.current, 0, n - 1) || ![1, -1].includes(s.direction) || !integer(s.penalty, 0, 100000) || !integer(s.batch, 0, 1e8)) invalid();
  for (const key of ['turn', 'turnToken', 'revision', 'logSerial']) if (!integer(s[key], 0, Number.MAX_SAFE_INTEGER)) invalid();
  if (!integer(s.startedAt, 0, Number.MAX_SAFE_INTEGER) || !s.stats || !integer(s.stats.refills, 0, 1e8)) invalid();
  const colors = COLORS.slice(0, s.settings.colorCount).map(c => c.id), ids = new Set();
  function card(c, unique = true) {
    if (!c || typeof c.id !== 'string' || !/^(?:0|[1-9]\d*):(?:0|[1-9]\d*)$/.test(c.id) || c.id.length > 40) invalid();
    if (Number(c.id.split(':')[0]) > s.batch) invalid();
    if (unique && ids.has(c.id)) invalid();
    if (unique) ids.add(c.id);
    if (c.type === 'number') {
      if (!colors.includes(c.color) || !integer(c.value, 0, s.settings.maxNumber)) invalid();
    } else {
      if (typeof c.type !== 'string' || !Object.hasOwn(SPECIALS, c.type) || !s.settings.specials[c.type] || c.value !== null) invalid();
      if (['skip', 'reverse', 'draw2'].includes(c.type) ? !colors.includes(c.color) : c.color !== null) invalid();
    }
  }
  function cards(list) {
    if (!Array.isArray(list) || list.length > 30000) invalid();
    list.forEach(c => card(c));
  }
  cards(s.deck); cards(s.discard);
  if (!s.discard.length || s.discard.length > 500 || !colors.includes(s.currentColor)) invalid();
  const staged = s.phase === 'COLOR' && !!s.pending?.lastColors;
  const top = s.discard.at(-1);
  if (top.color !== null && s.currentColor !== top.color) invalid();
  s.players.forEach((p, i) => {
    cards(p.hand);
    if (typeof p.uno !== 'boolean' || typeof p.name !== 'string' || p.name !== s.settings.players[i].name || p.type !== s.settings.players[i].type || p.difficulty !== s.settings.players[i].difficulty || !p.stats) invalid();
    if (p.rank !== null && !integer(p.rank, 1, n)) invalid();
    if (p.uno && (p.hand.length < 2 || i !== s.current || s.phase !== 'ACTION' || !isActive(p))) invalid();
    if (p.unoCards !== null) {
      if (s.rulesVersion !== 2 || !p.uno || !Array.isArray(p.unoCards) || p.unoCards.length !== p.hand.length - 1) invalid();
      const hand = new Map(p.hand.map(c => [c.id, c]));
      const selected = p.unoCards.map(id => hand.get(id));
      const context = ruleContext(s);
      if (!(selected.length === 1 ? canPlay(selected[0], context) : canPlayGroup(selected, context))) invalid();
    } else if (p.uno && p.hand.length !== 2 && s.rulesVersion === 2) invalid();
    for (const key of ['played', 'drawn', 'specials', 'unoCalls', 'missedUno', 'wins']) if (!integer(p.stats[key], 0, Number.MAX_SAFE_INTEGER)) invalid();
  });
  if (!Array.isArray(s.finishOrder) || s.finishOrder.length > n || new Set(s.finishOrder).size !== s.finishOrder.length
    || s.finishOrder.some((seat, i) => !integer(seat, 0, n - 1) || s.players[seat].rank !== i + 1)
    || s.players.some((p, i) => !isActive(p) && s.finishOrder[p.rank - 1] !== i)) invalid();
  if (s.rulesVersion === 1 && s.finishOrder.length) invalid();
  if (s.settings.finishMode === 'single' && s.finishOrder.length > 1) invalid();
  if (s.phase !== 'GAME_OVER' && (!isActive(s.players[s.current]) || s.finishOrder.length > n - 2
    || (s.settings.finishMode === 'single' && s.finishOrder.length))) invalid();
  if (staged) {
    const { player, cardIds, lastColors, declared } = s.pending;
    if (s.rulesVersion !== 2 || player !== s.current || !Array.isArray(cardIds) || typeof declared !== 'boolean' || s.callWindow !== null) invalid();
    const hand = new Map(s.players[player].hand.map(c => [c.id, c]));
    const cards = cardIds.map(id => hand.get(id));
    if (!canPlayGroup(cards, ruleContext(s)) || !cards[0].color || (declared && cards.length !== hand.size - 1)) invalid();
    const expected = [...new Set(cards.slice(1).map(c => c.color))];
    if (!Array.isArray(lastColors) || expected.length < 2 || JSON.stringify(lastColors) !== JSON.stringify(expected)) invalid();
  } else if (['COLOR', 'TARGET'].includes(s.phase)) {
    if (!s.pending || s.pending.player !== s.current || s.pending.card?.id !== s.discard.at(-1).id || !['wild', 'draw4', 'swap', 'redraw'].includes(s.pending.card.type)) invalid();
    card(s.pending.card, false);
    if (JSON.stringify(s.pending.card) !== JSON.stringify(s.discard.at(-1))) invalid();
    if (s.pending.target !== null || (s.phase === 'TARGET' && (s.settings.targetMode !== 'choose' || !['swap', 'redraw'].includes(s.pending.card.type)))) invalid();
  } else if (s.pending !== null) invalid();
  if (s.drawnId !== null && ((!staged && s.phase !== 'ACTION') || s.penalty || s.callWindow !== null
    || s.players[s.current].hand.at(-1)?.id !== s.drawnId
    || !canPlay(s.players[s.current].hand.at(-1), ruleContext(s)))) invalid();
  if (!s.settings.stacking && s.penalty) invalid();
  if (s.phase === 'GAME_OVER') {
    if (!integer(s.winner, 0, n - 1) || s.players[s.winner].hand.length !== 0 || s.penalty || s.callWindow !== null) invalid();
    if (s.rulesVersion === 2 && (s.finishOrder[0] !== s.winner
      || s.finishOrder.length !== (s.settings.finishMode === 'ranked' ? n : 1))) invalid();
    if (s.finishOrder.slice(0, -1).some(seat => s.players[seat].hand.length)) invalid();
    if (s.settings.finishMode === 'single' && s.players.some((p, i) => i !== s.winner && !p.hand.length)) invalid();
  } else if (s.winner !== null || s.players.some(p => isActive(p) && p.hand.length === 0 && !(s.pending?.card && (s.rulesVersion === 2 || s.pending.card.type === 'swap') && s.pending.player === s.players.indexOf(p)))) invalid();
  if (s.phase === 'HANDOFF' && (s.players[s.current].type !== 'human' || s.players.filter(p => p.type === 'human').length < 2)) invalid();
  if (s.finishOrder.some(seat => s.phase !== 'GAME_OVER' && s.players[seat].hand.length)) invalid();
  if (s.callWindow !== null && (s.settings.unoMode !== 'call' || !s.settings.unoPenalty || !integer(s.callWindow?.offender, 0, n - 1) || !integer(s.callWindow.openedTurn, 0, s.turn) || !isActive(s.players[s.callWindow.offender]) || s.players[s.callWindow.offender].hand.length !== 1)) invalid();
  if (!Array.isArray(s.logs) || s.logs.length > 240) invalid();
  let previousLog = -1;
  for (const entry of s.logs) {
    if (!entry || !integer(entry.id, previousLog + 1, s.logSerial - 1) || !integer(entry.turn, 0, s.turn)
      || typeof entry.text !== 'string' || entry.text.length > 500 || typeof entry.kind !== 'string' || entry.kind.length > 30
      || (entry.seat !== undefined && !integer(entry.seat, 0, n - 1))
      || (entry.target !== undefined && !integer(entry.target, 0, n - 1))
      || (entry.color != null && !colors.includes(entry.color))) invalid();
    if (entry.visibleCards !== undefined) {
      if (!Array.isArray(entry.visibleCards) || entry.visibleCards.length > 12) invalid();
      entry.visibleCards.forEach(c => card(c, false));
    }
    previousLog = entry.id;
  }
  return s;
}
export function serializeState(state) { return JSON.stringify({ game: 'CHROMIX', version: VERSION, state: validateState(state, false) }); }
export function deserializeState(text) {
  if (typeof text !== 'string' || text.length > 8000000) invalid();
  const data = JSON.parse(text);
  if (data?.game !== 'CHROMIX' || ![1, VERSION].includes(data.version) || data.state?.version !== data.version) invalid();
  return validateState(data.state);
}
export function saveGame(state, store) {
  try { if (!store && !ownsGameLock()) return false; store ??= globalThis.localStorage; store.setItem(KEYS.game, serializeState(state)); return true; } catch { return false; }
}
export function loadGame(store) {
  try { store ??= globalThis.localStorage; const raw = store.getItem(KEYS.game) ?? store.getItem(OLD_KEYS.game); return { state: raw === null ? null : deserializeState(raw), error: null }; }
  catch { return { state: null, error: '保存された対戦を読み込めませんでした。新しいゲームを開始できます。' }; }
}
export function saveSettings(settings, store) {
  try { store ??= globalThis.localStorage; store.setItem(KEYS.settings, JSON.stringify({ version: VERSION, settings: validateSettings(settings) })); return true; } catch { return false; }
}
export function loadSettings(store) {
  try { store ??= globalThis.localStorage; const data = JSON.parse(store.getItem(KEYS.settings) ?? store.getItem(OLD_KEYS.settings)); return data?.version === VERSION ? validateSettings(data.settings) : data?.version === 1 ? migrateSettings(data.settings) : null; } catch { return null; }
}
