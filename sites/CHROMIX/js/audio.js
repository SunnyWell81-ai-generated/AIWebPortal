let context;
let master;
let noise;
let lastPlayed = -Infinity;
const sources = new Set();
const profiles = {
  select: { paper: [2300], duration: .028 },
  play: { paper: [760, 1250], duration: .055 },
  draw: { paper: [1850], duration: .105 },
  deal: { paper: [1480, 1320, 1550, 1180], duration: .06 },
  refill: { paper: [1800, 2250, 1450, 2050], duration: .085 },
  swap: { paper: [1600, 920], duration: .09 },
  redraw: { paper: [920, 1400, 1850], duration: .072 },
  skip: { notes: [440, 330] },
  reverse: { notes: [310, 575], sweep: true },
  penalty: { notes: [310, 250], paper: [1350] },
  uno: { notes: [660, 880, 1047] },
  'uno-penalty': { notes: [350, 235] },
  timeout: { notes: [294, 294] },
  rank: { notes: [523, 680, 831] },
  win: { notes: [523, 659, 784, 1047] },
};

export function stopSound() {
  for (const source of sources) {
    try { source.stop(); } catch { /* Already stopped. */ }
  }
}
export function setSoundVolume(volume) {
  if (!volume) stopSound();
  try { master?.gain.setValueAtTime(volume / 100 * .38, context.currentTime); }
  catch { /* Audio settings never control play. */ }
}
function initialize() {
  if (context) return;
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  context = new Audio();
  master = context.createGain();
  master.connect(context.destination);
  noise = context.createBuffer(1, Math.ceil(context.sampleRate * .12), context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
}
function emit(source, time, duration, amplitude, destination, extra) {
  const gain = context.createGain();
  gain.gain.setValueAtTime(.001, time);
  gain.gain.linearRampToValueAtTime(amplitude, time + .006);
  gain.gain.exponentialRampToValueAtTime(.001, time + duration);
  source.connect(extra ?? gain);
  if (extra) extra.connect(gain);
  gain.connect(destination);
  source.onended = () => { sources.delete(source); source.disconnect(); gain.disconnect(); extra?.disconnect(); };
  source.start(time);
  sources.add(source);
  source.stop(time + duration + .006);
}
export function playSound(events, appearance, rapid = false) {
  if (typeof events === 'string') events = [{kind: events}];
  if (!appearance.sound || !appearance.volume || (typeof document !== 'undefined' && document.hidden)) return;
  const playable = events.filter(event => profiles[event.kind]);
  if (!playable.length) return;
  try {
    initialize();
    if (!context) return;
    if (context.state === 'suspended') context.resume().catch(() => {});
    if (context.currentTime - lastPlayed < (rapid ? .24 : .035)) return;
    lastPlayed = context.currentTime;
    master.gain.setValueAtTime(appearance.volume / 100 * .38, lastPlayed);
    const limited = rapid ? playable.slice(-1) : playable.length > 3 ? [...playable.slice(0, 2), playable.at(-1)] : playable;
    let offset = 0;
    for (const {kind, count} of limited) {
      const { paper, duration, notes, sweep } = profiles[kind];
      const start = lastPlayed + offset;
      if (paper) {
        const bands = kind === 'play' && count > 1 ? Array.from({length: Math.min(5, count)}, (_, i) => paper[i % paper.length]) : paper;
        bands.forEach((frequency, i) => {
          const source = context.createBufferSource(), filter = context.createBiquadFilter();
          source.buffer = noise;
          filter.type = 'bandpass';
          filter.frequency.value = frequency;
          filter.Q.value = .9;
          emit(source, start + i * .045, duration, .48, master, filter);
        });
      }
      notes?.forEach((frequency, i) => {
        const time = start + i * .055, oscillator = context.createOscillator();
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(frequency, time);
        if (sweep) oscillator.frequency.exponentialRampToValueAtTime(frequency * 1.3, time + .08);
        emit(oscillator, time, .1, .28, master);
      });
      offset += .08;
    }
  } catch { /* Audio availability never controls play. */ }
}
