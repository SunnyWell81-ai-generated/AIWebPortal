import { validateSettings, VERSION, COLORS } from './settings.js';
import { generateDeck, isWild, cardLabel } from './cards.js';
import { canPlay, canPlayGroup, ruleContext, colorChoices } from './rules.js';
import { nextPlayer, needsHandoff, activeCount, isActive } from './turnManager.js';
export const PHASES = ['ACTION', 'COLOR', 'TARGET', 'HANDOFF', 'GAME_OVER'];
function log(s, text, kind = 'info', details = {}) {
  s.logs.push({ id: s.logSerial++, turn: s.turn, text, kind, ...details });
  if (s.logs.length > 240) s.logs.shift();
}
function trimDiscard(s) {
  if (s.discard.length > 500) s.discard.splice(0, s.discard.length - 500);
}
export function canCallUno(s, seat) {
  return s.phase === 'ACTION' && !!s.callWindow && Number.isInteger(seat)
    && !!s.players[seat] && isActive(s.players[seat]) && seat !== s.callWindow.offender
    && (s.players[seat].type === 'human' || seat === s.current);
}
function drawCards(s, player, count, random) {
  for (let i = 0; i < count; i++) {
    if (!s.deck.length) { s.batch++; s.deck = generateDeck(s.settings, s.batch, random); s.stats.refills++; }
    s.players[player].hand.push(s.deck.pop());
  }
  s.players[player].uno = false; s.players[player].unoCards = null;
  s.players[player].stats.drawn += count;
  if (s.callWindow?.offender === player) s.callWindow = null;
}
function beginTurn(s) {
  s.drawnId = null; s.pending = null; s.turn++; s.turnToken++;
  s.players[s.current].uno = false; s.players[s.current].unoCards = null;
  s.phase = needsHandoff(s) ? 'HANDOFF' : 'ACTION';
}
function advance(s, steps = 1) { s.players[s.current].uno = false; s.players[s.current].unoCards = null; s.current = nextPlayer(s, steps); beginTurn(s); }
function win(s, player) {
  s.winner = player; s.phase = 'GAME_OVER'; s.pending = null; s.callWindow = null; s.drawnId = null; s.penalty = 0;
  s.players.forEach(p => { p.uno = false; p.unoCards = null; });
  s.players[player].stats.wins++;
  log(s, `${s.players[player].name} の勝利！`, 'win');
}
export function createGame(input, random = Math.random) {
  const settings = validateSettings(input);
  const s = {
    version: VERSION, rulesVersion: 2, finishOrder: [], settings, players: settings.players.map(p => ({ ...p, hand: [], rank: null, uno: false, unoCards: null, stats: { played: 0, drawn: 0, specials: 0, unoCalls: 0, missedUno: 0, wins: 0 } })),
    deck: generateDeck(settings, 0, random), discard: [], batch: 0, current: 0, direction: 1,
    currentColor: null, penalty: 0, phase: 'ACTION', pending: null, drawnId: null, callWindow: null,
    winner: null, logs: [], logSerial: 0, turn: 0, turnToken: 0, revision: 0,
    stats: { refills: 0 }, startedAt: Date.now(),
  };
  for (let n = 0; n < settings.initialHand; n++) for (let i = 0; i < s.players.length; i++) drawCards(s, i, 1, random);
  // The initial face-up card is always a number. Its effects never run.
  if (!s.deck.some(c => c.type === 'number')) { s.batch++; s.deck.push(...generateDeck(settings, s.batch, random)); s.stats.refills++; }
  const index = s.deck.findIndex(c => c.type === 'number');
  const top = s.deck.splice(index, 1)[0]; s.discard.push(top); s.currentColor = top.color;
  // Dealing is not counted as voluntarily drawn cards.
  s.players.forEach(p => p.stats.drawn = 0);
  log(s, '新しいゲームを開始しました。'); beginTurn(s);
  return s;
}
function rankPlayer(s, seat) {
  s.finishOrder.push(seat);
  const player = s.players[seat];
  player.rank = s.finishOrder.length; player.uno = false; player.unoCards = null;
  if (s.callWindow?.offender === seat) s.callWindow = null;
  log(s, `${player.name} が ${player.rank}位`, 'rank', { seat });
}

function resolvePenalty(s, seat, random) {
  const count = s.penalty;
  drawCards(s, seat, count, random);
  s.penalty = 0;
  log(s, `${s.players[seat].name} がペナルティ ${count}枚を引き、ターン終了`, 'draw', { seat, count });
}

function finishPlay(s, random) {
  const { card, player, target } = s.pending;
  const p = s.players[player];
  let skip = false;
  if (card.type === 'swap') {
    const other = s.players[target];
    [p.hand, other.hand] = [other.hand, p.hand];
    p.uno = other.uno = false; p.unoCards = other.unoCards = null;
    s.callWindow = null;
    log(s, `${p.name} と ${other.name} が手札を入れ替え`, 'swap', { seat: player, target });
  } else if (card.type === 'redraw') {
    const other = s.players[target], count = other.hand.length;
    s.discard.splice(s.discard.length - 1, 0, ...other.hand);
    trimDiscard(s);
    other.hand = []; drawCards(s, target, count, random);
    log(s, `${other.name} の手札 ${count}枚を引き直し`, 'redraw', { seat: target });
  }
  const empty = s.players.findIndex(p => isActive(p) && p.hand.length === 0);
  if (s.rulesVersion === 1 && empty >= 0) { win(s, empty); return; }
  if (card.type === 'skip') skip = true;
  if (card.type === 'reverse') {
    s.direction *= -1;
    skip = activeCount(s) === 2 && s.settings.reverseTwo === 'skip';
    log(s, 'ターン方向が反転しました', 'reverse');
  }
  const hit = nextPlayer(s);
  if (skip) log(s, `${s.players[hit].name} をスキップ`, 'skip', { seat: hit });
  if (card.type === 'draw2' || card.type === 'draw4') {
    s.penalty += card.type === 'draw2' ? 2 : 4;
    log(s, `ドローペナルティ 合計 +${s.penalty}`, 'penalty', { seat: hit });
  }
  const singleEnd = empty >= 0 && s.settings.finishMode === 'single';
  const rankedEnd = empty >= 0 && s.settings.finishMode === 'ranked' && activeCount(s) === 2;
  if (s.penalty && (!s.settings.stacking || singleEnd || rankedEnd)) {
    resolvePenalty(s, hit, random);
    skip = true;
  }
  if (singleEnd) { rankPlayer(s, empty); win(s, empty); return; }
  if (empty >= 0) {
    rankPlayer(s, empty);
    if (rankedEnd) {
      rankPlayer(s, s.players.findIndex(isActive));
      win(s, s.finishOrder[0]); return;
    }
  }
  s.pending = null;
  advance(s, skip ? 2 : 1);
}
function afterColor(s, random) {
  if (['swap', 'redraw'].includes(s.pending.card.type)) {
    if (s.settings.targetMode === 'choose') { s.phase = 'TARGET'; return; }
    s.pending.target = nextPlayer(s);
  }
  finishPlay(s, random);
}
function endCallWindow(s) { s.callWindow = null; }
function commitPlay(s, cards, random) {
  const actor = s.current, p = s.players[actor];
  const ids = new Set(cards.map(c => c.id));
  const sample = cards.length > 12 ? [...cards.slice(0, 11), cards.at(-1)] : cards;
  endCallWindow(s);
  p.hand = p.hand.filter(c => !ids.has(c.id));
  const card = cards.at(-1);
  s.discard.push(...cards);
  trimDiscard(s);
  p.stats.played += cards.length;
  if (card.type !== 'number') p.stats.specials += cards.length;
  log(s, `${p.name} が ${cardLabel(card)} を${cards.length > 1 ? ` ${cards.length}枚まとめ出し` : 'プレイ'}`, 'play',
    { seat: actor, color: card.color, count: cards.length, visibleCards: sample.map(({ id, type, color, value }) => ({ id, type, color, value })) });
  const declared = p.uno && (!p.unoCards || (p.unoCards.length === ids.size && p.unoCards.every(id => ids.has(id))));
  if (p.hand.length === 1 && !declared && s.settings.unoPenalty > 0) {
    if (s.settings.unoMode === 'auto') {
      drawCards(s, actor, s.settings.unoPenalty, random); p.stats.missedUno++;
      log(s, `${p.name} の UNO 宣言忘れ：+${s.settings.unoPenalty}枚`, 'uno-penalty', { seat: actor, count: s.settings.unoPenalty });
    } else {
      s.callWindow = { offender: actor, openedTurn: s.turn };
      log(s, `${p.name} が UNO 未宣言。次のプレイ／ドローまで指摘できます`, 'uno');
    }
  }
  p.uno = false; p.unoCards = null; s.drawnId = null;
  s.pending = { card, player: actor, target: null };
  if (!isWild(card)) s.currentColor = card.color;
  if (s.rulesVersion === 1 && p.hand.length === 0 && card.type !== 'swap') win(s, actor);
  else if (isWild(card)) s.phase = 'COLOR';
  else finishPlay(s, random);
}

function selectColor(s, color, random) {
  if (s.pending.lastColors) {
    const byId = new Map(s.players[s.current].hand.map(c => [c.id, c]));
    const cards = s.pending.cardIds.map(id => byId.get(id));
    const last = cards.findLastIndex((c, i) => i > 0 && c.color === color);
    cards.push(cards.splice(last, 1)[0]);
    s.players[s.current].uno = s.pending.declared;
    commitPlay(s, cards, random);
  } else {
    s.currentColor = color;
    log(s, `現在の色：${COLORS.find(c => c.id === color).name}`, 'color');
    afterColor(s, random);
  }
}

export function transition(state, action, random = Math.random) {
  if (!state || !action || state.phase === 'GAME_OVER') return state;
  if (action.revision !== undefined && action.revision !== state.revision) return state;
  if (action.turnToken !== undefined && action.turnToken !== state.turnToken) return state;
  const actor = state.current, original = state.players[actor];
  if (!isActive(original) || (action.actor !== undefined && action.actor !== actor)) return state;
  if (!['REVEAL', 'CALL_UNO', 'UNO', 'CLEAR_UNO', 'PLAY', 'PLAY_MANY', 'COLOR', 'TARGET', 'DRAW', 'TIMEOUT', 'PASS'].includes(action.type)) return state;
  const s = structuredClone(state), p = s.players[actor];
  let changed = false;
  if (action.type === 'REVEAL' && s.phase === 'HANDOFF') { s.phase = 'ACTION'; changed = true; }
  else if (action.type === 'CALL_UNO' && canCallUno(s, action.player)) {
    const offender = s.callWindow.offender;
    drawCards(s, offender, s.settings.unoPenalty, random); s.players[offender].stats.missedUno++;
    log(s, `${s.players[action.player].name} が指摘！ ${s.players[offender].name} に +${s.settings.unoPenalty}枚`, 'uno-penalty', { seat: offender, count: s.settings.unoPenalty });
    changed = true;
  } else if (action.type === 'CLEAR_UNO' && s.phase === 'ACTION' && p.uno) {
    p.uno = false; p.unoCards = null; changed = true;
  } else if (action.type === 'UNO' && s.phase === 'ACTION' && !p.uno) {
    const ids = action.cardIds;
    if (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length !== p.hand.length - 1)) return state;
    const validGroup = Array.isArray(ids) && ids.length === p.hand.length - 1
      && canPlayGroup(ids.map(id => original.hand.find(c => c.id === id)), ruleContext(state));
    if (!validGroup && p.hand.length !== 2) return state;
    if (ids && !(validGroup || ids.length === 1 && canPlay(original.hand.find(c => c.id === ids[0]), ruleContext(state)))) return state;
    p.uno = true;
    p.unoCards = s.rulesVersion === 2 && ids ? [...ids] : null;
    p.stats.unoCalls++; log(s, `${p.name} が UNO を宣言`, 'uno', { seat: actor }); changed = true;
  } else if (['PLAY', 'PLAY_MANY'].includes(action.type) && s.phase === 'ACTION') {
    const ids = action.type === 'PLAY' ? [action.cardId] : action.cardIds;
    if (!Array.isArray(ids) || ids.length > original.hand.length) return state;
    const byId = new Map(p.hand.map(c => [c.id, c]));
    const cards = ids.map(id => byId.get(id));
    if (action.type === 'PLAY' ? !canPlay(cards[0], ruleContext(state)) : !canPlayGroup(cards, ruleContext(state))) return state;
    const lastColors = s.rulesVersion !== 1 && !isWild(cards[0]) ? [...new Set(cards.slice(1).map(c => c.color))] : [];
    if (lastColors.length > 1) {
      endCallWindow(s);
      s.pending = { player: actor, cardIds: [...ids], lastColors };
      p.uno = false;
      s.pending.declared = original.uno && (!p.unoCards || (p.unoCards.length === ids.length && p.unoCards.every(id => ids.includes(id))));
      p.unoCards = null;
      s.phase = 'COLOR';
    } else commitPlay(s, cards, random);
    changed = true;
  } else if (action.type === 'COLOR' && s.phase === 'COLOR') {
    if (!colorChoices(s).includes(action.color)) return state;
    selectColor(s, action.color, random); changed = true;
  } else if (action.type === 'TARGET' && s.phase === 'TARGET') {
    if (!Number.isInteger(action.target) || action.target === actor || !s.players[action.target] || !isActive(s.players[action.target])) return state;
    s.pending.target = action.target; finishPlay(s, random); changed = true;
  } else if ((action.type === 'DRAW' || action.type === 'TIMEOUT') && s.phase === 'ACTION') {
    endCallWindow(s);
    if (s.penalty) {
      resolvePenalty(s, actor, random); advance(s);
    } else if (s.drawnId) {
      if (action.type !== 'TIMEOUT') return state;
      log(s, `${p.name} が時間切れでパス`, 'pass'); advance(s);
    } else {
      drawCards(s, actor, 1, random); s.drawnId = p.hand.at(-1).id;
      log(s, `${p.name} が1枚ドロー`, 'draw', { seat: actor });
      if (action.type === 'TIMEOUT' || !canPlay(p.hand.at(-1), ruleContext(s))) advance(s);
    }
    changed = true;
  } else if (action.type === 'PASS' && s.phase === 'ACTION' && s.drawnId) {
    log(s, `${p.name} がパス`, 'pass'); advance(s); changed = true;
  }
  // Selection phases also expire safely. Defaults never reveal hidden hands.
  else if (action.type === 'TIMEOUT' && s.phase === 'COLOR') {
    const color = colorChoices(s)[0];
    log(s, `時間切れ：${COLORS.find(c => c.id === color).name} を選択`, 'timeout');
    selectColor(s, color, random); changed = true;
  } else if (action.type === 'TIMEOUT' && s.phase === 'TARGET') {
    s.pending.target = nextPlayer(s); log(s, '時間切れ：次のプレイヤーを選択'); finishPlay(s, random); changed = true;
  }
  if (!changed) return state;
  s.revision++; return s;
}
