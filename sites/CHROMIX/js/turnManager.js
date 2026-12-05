export const isActive = player => player.rank == null;
export const activeCount = state => state.players.filter(isActive).length;

export function nextPlayer(state, steps = 1) {
  if (!activeCount(state)) return state.current;
  let seat = state.current;
  while (steps > 0) {
    seat = (seat + state.direction + state.players.length) % state.players.length;
    if (isActive(state.players[seat])) steps--;
  }
  return seat;
}
export function needsHandoff(state) {
  return state.players[state.current].type === 'human'
    && state.players.filter(p => p.type === 'human').length > 1;
}
