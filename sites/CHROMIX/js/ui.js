import { COLORS, SPECIALS, defaultSettings, validateSettings, applyPreset, exportSettings, importSettings } from './settings.js';
import { createGame, transition, canCallUno } from './gameEngine.js';
import { canPlay, canPlayGroup, ruleContext, colorChoices } from './rules.js';
import { cardLabel, deckSize, sortHand } from './cards.js';
import { createCpuView, chooseMove } from './cpu.js';
import { loadSettings, saveSettings, loadGame, saveGame } from './storage.js';
import { playSound, stopSound, setSoundVolume } from './audio.js';
import { animateAction, stopAnimations, motionMultiplier, MOTION_SCALE } from './animations.js';
import { claimGameLock, ownsGameLock, releaseGameLock } from './tabLock.js';
import { isActive } from './turnManager.js';
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const cpuDelay = { normal: [550, 650], fast: [150, 150], instant: [0, 0] };
let lockStatus = 'waiting', spectator = 'normal', skipActions = 0;
let lastHandFocus = null;
let handOffset = 0, handSeat = null, handTurn = null;
const handPageSize = 100;
let inspectedSeat = null, inspectedOffset = 0;
const app = document.querySelector('#app');

let settings = loadSettings() ?? defaultSettings();
let game = null;
let screen = 'setup', tab = 'players', modal = null, paused = false, privacyGate = false;
let cpuTimer = null, turnTimer = null, countdownTimer = null, toastTimer = null, deadline = null, deadlineKey = null;
let saveErrorShown = false, lastSaved = null;
let lastFocus = null;
let inputBlockedUntil = 0;
let batchSelection = null, batchTurn = null;
const scrollTop = () => window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
function timerHTML() { return `<span class="timer" role="timer" aria-label="残り時間">${icon('clock')} <b id="timer-value"></b>s</span>`; }
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icons = {
  cards: '<rect x="4" y="5" width="12" height="16" rx="2" transform="rotate(-12 10 13)"/><rect x="9" y="3" width="12" height="16" rx="2" transform="rotate(10 15 11)"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M20 15A8.5 8.5 0 0 1 9 4a8.5 8.5 0 1 0 11 11Z"/>',
  volume: '<path d="m11 4-6 5H2v6h3l6 5V4Zm4 4a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  mute: '<path d="m11 4-6 5H2v6h3l6 5V4Zm5 5 6 6m0-6-6 6"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="m9 5 11 7-11 7V5Z"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3m1-16a3 3 0 0 1 0 6m3 10v-3a6 6 0 0 0-3-5"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5m0 3h.01"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  back: '<path d="M19 12H5m5-5-5 5 5 5"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] ?? icons.cards}</svg>`;
const difficultyName = { easy: '弱い', normal: '普通', hard: '強い' };
function toast(message) {
  const node = document.querySelector('#toast'); node.textContent = message; node.classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('visible'), 4000);
}
function persist() {
  if (!game || game === lastSaved || !ownsGameLock()) return;
  if (saveGame(game)) lastSaved = game;
  else if (!saveErrorShown) {
    saveErrorShown = true;
    toast('対戦を保存できません。ブラウザの保存容量・プライバシー設定をご確認ください。');
  }
}
function saveConfig() {
  if (!saveSettings(settings) && !saveErrorShown) { saveErrorShown = true; toast('設定を保存できません。この画面では引き続き遊べます。'); }
}
function setAppearance() {
  const theme = settings.appearance.theme === 'system' ? (systemTheme.matches ? 'dark' : 'light') : settings.appearance.theme;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.motion = settings.appearance.motion === 'off' ? 'off' : 'on';
  document.documentElement.style.setProperty('--motion-scale', MOTION_SCALE[settings.appearance.motion] * (spectator === 'fast' ? .5 : 1));
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#191d22' : '#f6f5f1';
}
function header() {
  return `<header class="header"><a class="brand" href="#" data-action="home" aria-label="CHROMIX ホーム"><span class="brand-icon">${icon('cards')}</span><span>CHROMIX<span class="brand-dot">.</span></span></a>
    <nav class="header-nav" aria-label="メイン"><button class="nav-link ${screen === 'setup' ? 'active' : ''}" data-action="home">${icon('cards')}<span>プレイ</span></button><button class="nav-link" data-action="help">${icon('help')}<span>遊び方</span></button></nav>
    <div class="header-actions"><span class="local-badge"><i></i> LOCAL PLAY</span><button class="icon-button" data-action="sound" aria-label="効果音を${settings.appearance.sound ? 'オフ' : 'オン'}" aria-pressed="${settings.appearance.sound}">${icon(settings.appearance.sound ? 'volume' : 'mute')}</button><button class="icon-button" data-action="theme" aria-label="${settings.appearance.theme === 'light' ? 'ダーク' : settings.appearance.theme === 'dark' ? 'システム' : 'ライト'}テーマに切り替え">${icon(settings.appearance.theme === 'dark' ? 'sun' : 'moon')}</button></div></header>`;
}
function cardHTML(card, extra = '') {
  const color = COLORS.find(c => c.id === card.color);
  const symbol = card.type === 'number' ? card.value : SPECIALS[card.type].symbol;
  return `<span class="card-face ${color ? `color-${color.id}` : 'color-wild'} ${extra}"><span class="card-corner"><b>${symbol}</b><small>${color?.mark ?? '✳'}</small></span><span class="card-orbit"></span><span class="card-symbol ${String(symbol).length > 1 ? 'wide' : ''}">${symbol}</span><span class="card-bottom-label">${color?.name ?? 'WILD'}</span><span class="card-corner lower"><b>${symbol}</b><small>${color?.mark ?? '✳'}</small></span></span>`;
}
const fakeCard = (value, color, type = 'number') => ({ id: '', type, color, value });
function presetsHTML() {
  return `<div class="preset-row" role="group" aria-label="ルールプリセット">${[['classic', '◈', 'クラシック', 'おなじみの、心地よさ。'], ['chaos', '✳', 'カオス', '予測できない面白さ。'], ['custom', '⌘', 'カスタム', 'ルールは、あなた次第。']].map(([v, sym, name, desc]) => `<button class="preset ${settings.preset === v ? 'selected' : ''}" data-action="preset" data-value="${v}" aria-pressed="${settings.preset === v}"><span class="preset-symbol">${sym}</span><strong>${name}</strong><small>${desc}</small>${settings.preset === v ? `<span class="preset-check">${icon('check')}</span>` : ''}</button>`).join('')}</div>`;
}
function summaryHTML() {
  return `<div class="game-summary"><span><i class="color-dots">${COLORS.slice(0, settings.colorCount).map(c => `<i style="background:${c.hex}"></i>`).join('')}</i> ${settings.colorCount}色</span><span>0–${settings.maxNumber}</span><span>${deckSize(settings)}枚 / セット</span><span>手札 ${settings.initialHand}枚</span><span>${settings.finishMode === 'ranked' ? '順位制' : '単独勝利'}・${settings.stacking ? '累積あり' : '累積なし'}</span></div>`;
}
function setupHTML() {
  return `<main id="main" class="lobby"><section class="intro"><div class="eyebrow"><span></span> A LITTLE COLOR. A LOT OF STRATEGY.</div><h1>色をつなぐ。<br>駆け引きが、<br class="mobile-break">はじまる<span class="accent">。</span></h1><p class="intro-copy">いつものテーブルに、新しい遊びを。<br>ルールも、仲間も、あなたらしい組み合わせで。</p>
    <div class="hero-art" aria-hidden="true"><span class="art-orbit one"></span><span class="art-orbit two"></span><span class="spark s1">✦</span><span class="spark s2">✧</span><div class="hero-card hero-blue">${cardHTML(fakeCard(4, 'blue'))}</div><div class="hero-card hero-yellow">${cardHTML(fakeCard(2, 'yellow'))}</div><div class="hero-card hero-red">${cardHTML(fakeCard(7, 'red'))}</div><span class="art-tag">YOUR RULES. YOUR GAME.</span></div>
    <div class="feature-row"><span>${icon('users')} 2–4人で対戦</span><span>${icon('shield')} 登録不要・端末内で完結</span></div>
  </section>
  <section class="setup-panel" aria-label="新しいゲームの設定"><div class="panel-heading"><div><div class="eyebrow">LET'S PLAY</div><h2>テーブルをつくろう</h2></div><span class="number-chip">01 / SETUP</span></div>
    ${presetsHTML()}
    <div class="settings-tabs" role="tablist" aria-label="設定カテゴリー">${[['players', 'プレイヤー'], ['cards', 'カード'], ['rules', 'ルール'], ['display', '表示・音']].map(([v, name]) => `<button id="tab-${v}" role="tab" aria-selected="${tab === v}" aria-controls="settings-content" tabindex="${tab === v ? 0 : -1}" data-action="tab" data-value="${v}">${name}</button>`).join('')}</div>
    <div id="settings-content" class="settings-content" role="tabpanel" aria-labelledby="tab-${tab}">${settingsContent()}</div>
    <div class="setup-footer">${summaryHTML()}<button class="primary start-button" data-action="start" ${ownsGameLock() ? '' : 'disabled'}><span>ゲームをはじめる</span>${icon('arrow')}</button>${!ownsGameLock() ? `<p class="save-note" role="status">${lockStatus === 'unsupported' ? 'このブラウザまたは接続では対戦の排他制御を利用できません。HTTPSまたはlocalhostで対応ブラウザをお使いください。' : '他のタブが対戦の操作権を持っている間はここから対戦できません。先に開いたタブを閉じると最新の保存を読み込みます。'}</p>` : game ? `<button class="resume-link" data-action="resume">${icon('play')} 保存した${game.phase === 'GAME_OVER' ? '結果を見る' : 'ゲームを再開'} <span>ターン ${game.turn}</span></button>` : '<p class="save-note">設定と対戦は、このブラウザに自動保存されます。</p>'}</div>
  </section></main><footer class="site-footer"><span>MAKE EVERY CARD COUNT.</span><span>CHROMIX / ORIGINAL CARD GAME <b>© 2026</b></span></footer>`;
}
function options(values, value) { return values.map(([v, text]) => `<option value="${v}" ${value === v ? 'selected' : ''}>${text}</option>`).join(''); }
function selectField(name, label, values, current, desc = '') {
  return `<label class="setting-field"><span><strong>${label}</strong>${desc ? `<small>${desc}</small>` : ''}</span><select data-setting="${name}">${options(values, current)}</select></label>`;
}
function numberField(name, label, min, max, current, unit = '', desc = '') {
  return `<label class="setting-field"><span><strong>${label}</strong>${desc ? `<small>${desc}</small>` : ''}</span><span class="number-input"><input type="number" inputmode="numeric" min="${min}" max="${max}" value="${current}" data-setting="${name}" aria-label="${label}">${unit ? `<span>${unit}</span>` : ''}</span></label>`;
}
function toggle(name, label, current, desc = '') {
  return `<label class="setting-field"><span><strong>${label}</strong>${desc ? `<small>${desc}</small>` : ''}</span><span class="switch"><input type="checkbox" data-setting="${name}" ${current ? 'checked' : ''}><span></span></span></label>`;
}
function settingsContent() {
  if (tab === 'players') return `<div class="section-label"><span>プレイヤー <b>${settings.players.length}</b></span><div class="stepper"><button data-action="count" data-delta="-1" aria-label="人数を減らす" ${settings.players.length <= 2 ? 'disabled' : ''}>−</button><span>${settings.players.length}人</span><button data-action="count" data-delta="1" aria-label="人数を増やす" ${settings.players.length >= 4 ? 'disabled' : ''}>＋</button></div></div><div class="player-list">${settings.players.map((p, i) => `<div class="player-row"><span class="avatar avatar-${i}">${String(i + 1).padStart(2, '0')}</span><div class="player-name"><label for="name-${i}">PLAYER ${String(i + 1).padStart(2, '0')}</label><input id="name-${i}" maxlength="24" value="${esc(p.name)}" placeholder="プレイヤー${i + 1}" data-player="${i}" data-key="name" aria-label="プレイヤー${i + 1}の名前"></div><div class="player-options"><select data-player="${i}" data-key="type" aria-label="プレイヤー${i + 1}の種別">${options([['human', '人間'], ['cpu', 'CPU']], p.type)}</select>${p.type === 'cpu' ? `<select class="difficulty-select" data-player="${i}" data-key="difficulty" aria-label="プレイヤー${i + 1}の難易度">${options([['easy', '弱い'], ['normal', '普通'], ['hard', '強い']], p.difficulty)}</select>` : '<span class="human-label">YOU / LOCAL</span>'}</div><div class="seat-move"><button data-action="seat" data-index="${i}" data-delta="-1" ${i === 0 ? 'disabled' : ''} aria-label="${esc(p.name)}の席を前へ">↑</button><button data-action="seat" data-index="${i}" data-delta="1" ${i === settings.players.length - 1 ? 'disabled' : ''} aria-label="${esc(p.name)}の席を後ろへ">↓</button></div></div>`).join('')}</div><div class="hint">${icon('users')} 上から順に着席します。人間同士は端末を渡して対戦。</div>`;
  if (tab === 'cards') return `<div class="settings-group">${numberField('colorCount', 'カードの色数', 2, 8, settings.colorCount, '色')}${numberField('maxNumber', '数字の最大値', 0, 20, settings.maxNumber, '', '0から指定した数字まで')}${numberField('initialHand', '最初の手札', 1, 20, settings.initialHand, '枚')}</div><div class="section-label small">特殊カード <span>OFFにすると山札から除外</span></div><div class="special-grid">${Object.entries(SPECIALS).map(([k, v]) => `<label class="special-toggle"><span class="special-symbol ${settings.specials[k] ? 'enabled' : ''}">${v.symbol}</span><span><strong>${v.name}</strong><small>${v.description}</small></span><input type="checkbox" data-setting="specials.${k}" ${settings.specials[k] ? 'checked' : ''} aria-label="${v.name}を有効にする"></label>`).join('')}</div>`;
  if (tab === 'rules') return `<div class="settings-group">${selectField('finishMode', '対戦終了', [['ranked', '順位制'], ['single', '単独勝利']], settings.finishMode)}${toggle('batchPlay', 'まとめ出し', settings.batchPlay)}${toggle('stacking', '累積ドロー', settings.stacking, '+2 / +4を重ねて次の席へ送る')}${numberField('unoPenalty', 'UNOペナルティ', 0, 20, settings.unoPenalty, '枚', '0でペナルティ無効')}${selectField('reverseTwo', '2人対戦のリバース', [['skip', '相手をスキップ'], ['normal', '方向反転のみ']], settings.reverseTwo)}${toggle('specialFinish', '特殊カードでの上がり', settings.specialFinish)}${selectField('unoMode', 'UNOの宣言忘れ', [['auto', '自動'], ['call', '指摘された場合']], settings.unoMode)}${selectField('targetMode', '入れ替え・引き直しの相手', [['next', '次のプレイヤー'], ['choose', '対戦相手から選択']], settings.targetMode)}${toggle('timerEnabled', '人間の制限時間', settings.timerEnabled, '時間切れはドローして終了。選択中は自動選択。')}${settings.timerEnabled ? numberField('turnSeconds', '制限時間', 5, 180, settings.turnSeconds, '秒') : ''}</div><p class="hint">${icon('cards')} +4のチャレンジルールはありません。</p>`;
  return `<div class="settings-group">${liveSettingsHTML()}</div><div class="sharing"><div><strong>ルール設定の共有</strong><p>設定をJSONファイルで保存・共有できます。</p></div><div><button class="secondary" data-action="export">${icon('download')} 書き出す</button><button class="secondary" data-action="import">${icon('upload')} 読み込む</button></div></div>`;
}
function sortField() {
  return selectField('appearance.sort', '手札の順番', [['color', '色順'], ['value', '数字・能力順'], ['acquired', '取得順']], settings.appearance.sort);
}
function liveSettingsHTML() {
  const a = settings.appearance;
  return `${selectField('appearance.theme', 'テーマ', [['system', 'システム'], ['light', 'ライト'], ['dark', 'ダーク']], a.theme)}
    ${selectField('appearance.motion', 'アニメーション速度', [['off', 'OFF'], ['fast', '高速'], ['normal', '標準'], ['slow', '低速']], a.motion)}
    ${selectField('appearance.cpuSpeed', 'CPU思考時間', [['normal', '通常'], ['fast', '高速'], ['instant', '即時']], a.cpuSpeed)}
    ${sortField()}${toggle('appearance.sound', '効果音', a.sound)}
    <label class="setting-field"><strong>音量</strong><span class="volume-control"><input type="range" min="0" max="100" step="1" value="${a.volume}" data-setting="appearance.volume" aria-label="音量"><output>${a.volume}%</output></span></label>`;

}
function seatHTML(p, i) {
  const current = game.current === i && isActive(p) && game.phase !== 'GAME_OVER';
  const inspectable = canInspectSeat(i);
  const inspected = inspectable && inspectedSeat === i;
  const heading = `<span class="avatar avatar-${i}">${String(i + 1).padStart(2, '0')}</span><span class="seat-name"><strong>${esc(p.name)}</strong><small>${p.type === 'cpu' ? `CPU · ${difficultyName[p.difficulty]}` : 'HUMAN'}</small></span><span class="seat-count">${p.rank ? `<b class="rank-badge">${p.rank}位</b>` : `${p.hand.length}<small>枚</small>`}</span>`;
  const info = inspectable
    ? `<button type="button" class="seat-heading seat-inspect" data-action="inspect-seat" data-index="${i}" aria-pressed="${inspected}" aria-controls="table-hand" aria-label="${esc(p.name)}の手札を閲覧">${heading}</button>`
    : `<div class="seat-heading">${heading}</div>`;
  return `<div class="seat ${inspected ? 'is-inspected' : ''} ${p.rank ? 'is-ranked' : ''} ${current ? 'is-current' : ''}" ${current ? 'aria-current="true"' : ''} data-seat="${i}">${info}<div class="seat-backs" aria-hidden="true">${Array.from({ length: p.rank ? 0 : Math.min(7, p.hand.length) }, (_, j) => `<i style="--i:${j}"><span>c.</span></i>`).join('')}</div>${!p.rank && p.hand.length === 1 ? '<span class="uno-badge">LAST CARD</span>' : ''}${current ? '<span class="turn-dot">● TURN</span>' : ''}</div>`;
}
function isPrivate() {
  return paused || privacyGate || game.phase === 'HANDOFF' || game.players[game.current].type === 'cpu' || game.phase === 'GAME_OVER';
}
function selectedBatch() {
  const hand = game.players[game.current].hand;
  if (!batchSelection) return [];
  const byId = new Map(hand.map(c => [c.id, c]));
  return batchSelection.map(id => byId.get(id)).filter(Boolean);
}
function batchCardHTML(c, i, humanCanAct, selected, context) {
  const selecting = batchSelection !== null;
  const order = batchSelection?.indexOf(c.id) ?? -1;
  const additional = selecting && order < 0 && canPlayGroup([...selected, c], context);
  const legal = humanCanAct && (selecting ? order >= 0 || additional : canPlay(c, context));
  return `<button class="hand-card ${legal ? 'playable' : 'unplayable'} ${additional ? 'batch-eligible' : ''} ${c.id === game.drawnId ? 'just-drawn' : ''} ${order >= 0 ? 'batch-selected' : ''}" style="--card-index:${i}" data-action="play" data-id="${c.id}" ${selecting ? `aria-pressed="${order >= 0}"` : ''} aria-label="${esc(cardLabel(c))}：${order >= 0 ? `選択${order + 1}枚目` : legal ? selecting ? '追加可能' : 'プレイ可能' : 'プレイ不可'}" ${legal ? '' : 'disabled'}>${cardHTML(c)}${order >= 0 ? `<span class="batch-order">${order + 1}</span>` : legal ? '<span class="playable-dot"></span>' : ''}</button>`;
}
function batchControlsHTML(selected) {
  if (!selected.length) return '';
  return `<div class="batch-toolbar selecting"><div class="batch-summary" role="status"><strong>${selected.length}枚を選択</strong><small>先頭を再選択するとすべて解除します。</small></div><div class="batch-actions"><button class="secondary" data-action="batch-cancel">取消</button><button class="primary" data-action="batch-play">${selected.length}枚を出す</button></div></div>`;
}
function canSpectate() {
  return game?.phase !== 'GAME_OVER' && game?.players.some(p => p.type === 'human' && p.rank !== null);
}
function onlyCpuRemaining() {
  return game.players.filter(isActive).every(p => p.type === 'cpu');
}
function canInspectSeat(seat) {
  if (seat === null || screen !== 'game' || spectator === 'skip' || !ownsGameLock()
    || game?.settings.finishMode !== 'ranked' || !canSpectate() || !onlyCpuRemaining()) return false;
  const player = game.players[seat];
  return player?.type === 'cpu' && isActive(player);
}
function visibleInspectedSeat() {
  return !paused && !privacyGate && !modal && !document.hidden && canInspectSeat(inspectedSeat) ? inspectedSeat : null;
}
function handPageHTML(count, offset) {
  if (count <= handPageSize) return '';
  return `<div class="hand-pages"><button data-action="hand-page" data-delta="-1" ${offset ? '' : 'disabled'}>前のカード</button><span>${offset + 1}–${Math.min(offset + handPageSize, count)} / ${count}</span><button data-action="hand-page" data-delta="1" ${offset + handPageSize < count ? '' : 'disabled'}>次のカード</button></div>`;
}
function spectatorHTML() {
  if (!canSpectate()) return '';
  const ready = onlyCpuRemaining();
  return `<div class="spectator-controls"><span>${game.players.filter(p => p.type === 'human' && p.rank !== null).map(p => `${esc(p.name)} ${p.rank}位`).join('・')}</span><div role="group" aria-label="観戦の進行速度">${[['normal','通常'], ['fast','高速'], ['skip','結果までスキップ']].map(([mode, label]) => `<button class="secondary" data-action="spectate" data-value="${mode}" aria-pressed="${mode === spectator}" ${mode === 'skip' && !ready ? 'disabled' : ''}>${label}</button>`).join('')}</div>${ready ? spectator === 'skip' ? '' : '<small>CPUの席を選ぶと手札を閲覧できます。</small>' : '<small>人間の対戦が続いているため結果までのスキップは利用できません。</small>'}</div>`;
}
function gameHTML() {
  const p = game.players[game.current], privateHand = isPrivate();
  const top = game.discard.at(-1), color = COLORS.find(c => c.id === game.currentColor);
  const latest = game.logs.at(-1);
  const tableNote = ['skip', 'reverse', 'swap', 'redraw', 'uno', 'uno-penalty', 'draw', 'rank'].includes(latest?.kind) ? latest.text : '色・数字・記号をつなげよう';
  const humanCanAct = !privateHand && game.phase === 'ACTION';
  const context = ruleContext(game);
  const selected = humanCanAct ? selectedBatch() : [];
  const selecting = selected.length > 0;
  const unoNeeded = humanCanAct && !p.uno && (selecting ? p.hand.length - selected.length === 1 : p.hand.length === 2);
  const viewedSeat = visibleInspectedSeat();
  const viewed = viewedSeat === null ? null : game.players[viewedSeat];
  const hand = viewed?.hand ?? p.hand;
  const offset = viewed ? inspectedOffset : handOffset;
  const handCards = !privateHand || viewed ? sortHand(hand, settings.appearance.sort).slice(offset, offset + handPageSize) : [];
  return `<main id="main" class="game-layout"><section class="play-area"><div class="game-topline"><div><span class="eyebrow">THE TABLE</span><h1>${game.phase === 'GAME_OVER' ? 'ゲーム終了' : `${esc(p.name)}のターン`} ${p.type === 'cpu' && game.phase !== 'GAME_OVER' ? '<span class="thinking"><i></i><i></i><i></i></span>' : ''}</h1></div><div class="game-top-actions"><span class="turn-number">TURN ${String(game.turn).padStart(2, '0')}</span><button class="icon-button" data-action="pause" aria-label="ゲームを一時停止">${icon('pause')}</button></div></div>
  ${spectatorHTML()}<div class="card-table"><div class="table-ellipse"></div><div class="seats">${game.players.map(seatHTML).join('')}</div><div class="table-center"><div class="direction-label"><span>${game.direction === 1 ? '↻' : '↺'}</span> ${game.direction === 1 ? '時計回り' : '反時計回り'}</div><div class="piles"><div class="pile-wrap"><button class="draw-pile" data-action="draw" ${humanCanAct && !selecting && !game.drawnId ? '' : 'disabled'} aria-label="${game.penalty ? `${game.penalty}枚のペナルティを引く` : 'カードを1枚引く'}"><span class="deck-shadow"></span><span class="deck-back"><span class="back-logo">c<span>.</span></span><small>CHROMIX</small></span></button><span class="pile-label">DRAW PILE <span>∞</span></span></div><div class="table-flow">${icon('arrow')}</div><div class="pile-wrap"><div class="discard-card" role="img" aria-label="場札：${esc(cardLabel(top))}">${cardHTML(top)}</div><span class="pile-label">DISCARD</span></div></div><div class="table-status"><span class="current-color" style="--active-color:${color.hex}"><i>${color.mark}</i> ${color.name}</span>${game.penalty ? `<span class="penalty-badge">連鎖中 +${game.penalty}</span>` : `<span class="match-note" role="status">${esc(tableNote)}</span>`}</div></div><span class="table-watermark">CHROMIX</span></div>
  <section id="table-hand" class="hand-section${viewed ? ' inspected-hand' : ''}" aria-labelledby="hand-title"><div class="hand-top"><div class="hand-title"><span class="tiny-line"></span><h2 id="hand-title">${viewed ? `${esc(viewed.name)}の手札を閲覧中` : privateHand ? 'PRIVATE HAND' : `${esc(p.name)}の手札`}</h2><span class="hand-count">${viewed ? `${hand.length} 枚` : `${p.hand.length} CARDS`}</span></div><div class="hand-tools">${humanCanAct || viewed ? sortField() : ''}${viewed ? '<button type="button" class="secondary close-inspected-hand" data-action="close-inspection">閲覧を終了</button>' : ''}${game.settings.timerEnabled && p.type === 'human' && game.phase === 'ACTION' && !privateHand ? timerHTML() : ''}<span class="hand-help">${viewed ? '閲覧専用' : privateHand ? '非公開のカードは表示しません' : game.drawnId ? '引いたカードを出すか、パス' : '明るいカードをタップしてプレイ'}</span></div></div>
  <div class="hand-scroll" ${viewed ? `data-inspected-seat="${viewedSeat}" role="group" aria-label="閲覧中のカード"` : privateHand ? '' : 'role="group" aria-label="手札のカード"'}>${viewed
    ? handCards.map(c => `<span class="hand-card" role="img" aria-label="${esc(cardLabel(c))}">${cardHTML(c)}</span>`).join('')
    : privateHand ? `<div class="hidden-hand">${icon('shield')}<span>${game.phase === 'GAME_OVER' ? '対戦終了' : p.type === 'cpu' ? 'CPU が考えています' : '手札は保護されています'}</span><small>${p.type === 'cpu' ? '公開情報だけで、次の一手を。' : '準備ができたら、手札を表示してください。'}</small></div>` : handCards.map((c, i) => batchCardHTML(c, i, humanCanAct, selected, context)).join('')}</div>
  ${humanCanAct || viewed ? handPageHTML(hand.length, offset) : ''}
  ${batchControlsHTML(selected)}
  <div class="game-controls"><div class="control-note">${icon('shield')} この端末だけの、プライベートな対戦。</div><div class="action-buttons"><button class="uno-button ${unoNeeded ? 'uno-needed' : ''} ${p.uno ? 'declared' : ''}" data-action="uno" ${unoNeeded ? '' : 'disabled'}>${p.uno ? '✓ UNO 宣言済み' : 'UNO !'}</button><button class="secondary" data-action="pass" ${humanCanAct && !selecting && game.drawnId ? '' : 'disabled'}>パス</button><button class="primary" data-action="draw" ${humanCanAct && !selecting && !game.drawnId ? '' : 'disabled'}>${icon('cards')}${game.penalty ? `+${game.penalty}枚を引く` : '1枚引く'}</button></div></div></section></section>
  <aside class="game-sidebar"><div class="sidebar-heading"><h2>テーブルの記録</h2><span class="live-dot">LIVE</span></div><div class="match-facts"><div><span>RULE SET</span><strong>${{ classic: 'クラシック', chaos: 'カオス', custom: 'カスタム' }[game.settings.preset]}</strong></div><div><span>PLAYERS</span><strong>${game.players.filter(isActive).length} / ${game.players.length}席</strong></div><div><span>ドロー</span><strong>${game.settings.stacking ? '累積あり' : '累積なし'}</strong></div></div>${game.callWindow ? `<div class="call-alert"><strong>UNO 未宣言！</strong><p>${esc(game.players[game.callWindow.offender].name)}への指摘は、次のプレイ／ドローまで。</p><button class="secondary" data-action="call" ${!paused && !privacyGate && game.players.some((other, i) => other.type === 'human' && canCallUno(game, i)) ? '' : 'disabled'}>指摘する · +${game.settings.unoPenalty}枚</button></div>` : ''}<div class="game-log" role="log" aria-label="対戦ログ" aria-live="polite" aria-relevant="additions">${game.logs.slice().reverse().map((l, i) => `<div class="log-entry ${i === 0 ? 'latest' : ''} log-${esc(l.kind)}"><span class="log-marker"></span><div><small>TURN ${String(l.turn).padStart(2, '0')}</small><p>${esc(l.text)}</p></div></div>`).join('')}</div><div class="sidebar-bottom">${icon('check')}<span>進行は自動保存されます</span></div></aside></main>`;
}
function dialogHTML(title, content, cls = '', dismissible = false) {
  return `<div class="overlay ${cls}"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">${dismissible ? `<button class="icon-button dialog-close" data-action="close" aria-label="閉じる">${icon('close')}</button>` : ''}<h2 id="dialog-title">${title}</h2>${content}</section></div>`;
}
function overlaysHTML() {
  if (modal === 'help') return dialogHTML('遊び方', `<div class="help-content"><p>場札と同じ色・数字・能力、または無色のカードを出し、手札を0枚にします。順位制では最後の1人が残るまで対戦します。</p><ol><li>手札を選ぶか、山札から1枚引きます。引いた札が使える場合は、その札から出すかパスします。</li><li>まとめ出しが可能なときはカードを追加し、「出す」で確定します。先頭は固定で、最後の色を選べる場合があります。同能力の効果は1回です。</li><li>出して手札が1枚になる前にUNOを宣言。未宣言の罰と累積ドローは対戦の設定に従います。</li><li>人間が複数いる場合は受け渡し画面で端末を渡します。旧保存対戦は旧ルールで続行します。</li></ol><div class="help-specials">${Object.values(SPECIALS).map(s => `<div><b>${s.symbol}</b><span><strong>${s.name}</strong><small>${s.description}</small></span></div>`).join('')}</div><p class="muted">Tabで移動、Enter / Spaceで選択。Dでドロー、Uで宣言、Pでパス、Escで一時停止。対戦中も停止画面で表示・音・CPU速度・手札順を変更できます。</p></div><button class="primary full" data-action="close">閉じる</button>`, 'help-overlay', true);
  if (modal === 'replace') return dialogHTML('新しいゲームをはじめますか？', `<p>現在の対戦の自動保存を、新しいゲームで置き換えます。</p><div class="dialog-actions"><button class="secondary" data-action="close">戻る</button><button class="primary" data-action="confirm-start">はじめる ${icon('arrow')}</button></div>`, '', true);
  if (screen !== 'game' || !game) return '';
  const p = game.players[game.current];
  if (paused) return dialogHTML('ひと休み、しよう。', `<div class="pause-illustration">Ⅱ</div><p>対戦は保存されています。<br>準備ができたら、続きをどうぞ。</p><button class="primary full" data-action="unpause">${icon('play')} ゲームに戻る</button><div class="pause-settings">${liveSettingsHTML()}</div><button class="text-button" data-action="to-setup">設定画面へ戻る</button>`, 'pause-overlay');
  if (game.phase === 'GAME_OVER') return resultHTML();
  if (modal === 'call') return dialogHTML('誰が指摘しますか？', `<p>UNOを忘れた人以外のプレイヤーが指摘できます。</p><div class="target-choices">${game.players.map((other, i) => !canCallUno(game, i) || other.type !== 'human' ? '' : `<button class="target-choice" data-action="confirm-call" data-index="${i}"><strong>${esc(other.name)}</strong>${icon('arrow')}</button>`).join('')}</div>`, '', true);
  if (game.phase === 'HANDOFF' || privacyGate) return dialogHTML(`${esc(p.name)}の番です`, `<div class="privacy-icon">${icon('shield')}</div><div class="eyebrow">PASS THE DEVICE</div><p>端末を${esc(p.name)}に渡してください。<br>確認するまで、手札は表示されません。</p><button class="primary full" data-action="reveal">OK・手札を表示 ${icon('arrow')}</button><button class="text-button" data-action="pause">一時停止</button>`, 'privacy-overlay');
  if (p.type !== 'human') return '';
  if (game.phase === 'COLOR') return dialogHTML(game.pending.lastColors ? '最後に置く色を選ぶ' : '次の色を選ぶ', `<p>この色が、次の一手のカギになる。</p><div class="color-choices">${COLORS.filter(c => colorChoices(game).includes(c.id)).map(c => `<button style="--choice:${c.hex}" data-action="color" data-value="${c.id}"><span>${c.mark}</span><strong>${c.name}</strong></button>`).join('')}</div>${game.settings.timerEnabled ? `${timerHTML()}<p class="muted">時間切れ時は有効な色から自動選択します。</p>` : ''}<button class="text-button" data-action="pause">一時停止</button>`, 'selection-overlay');
  if (game.phase === 'TARGET') return dialogHTML('相手を選ぼう。', `<p>${SPECIALS[game.pending.card.type].description}</p><div class="target-choices">${game.players.map((other, i) => i === game.current || !isActive(other) ? '' : `<button class="target-choice" data-action="target" data-index="${i}"><span class="avatar avatar-${i}">${i + 1}</span><strong>${esc(other.name)}</strong><span>${other.hand.length}枚</span>${icon('arrow')}</button>`).join('')}</div>${game.settings.timerEnabled ? timerHTML() : ''}<button class="text-button" data-action="pause">一時停止</button>`, 'selection-overlay');
  return '';
}
function resultHTML() {
  const winner = game.players[game.winner];
  const rows = game.players.map((p, seat) => ({ ...p, seat }))
    .sort((a, b) => (a.rank ?? (a.seat === game.winner ? 1 : Infinity)) - (b.rank ?? (b.seat === game.winner ? 1 : Infinity)));
  const fields = [['残り', p => p.hand.length], ['プレイ', p => p.stats.played], ['ドロー', p => p.stats.drawn], ['特殊', p => p.stats.specials], ['UNO', p => p.stats.unoCalls], ['宣言忘れ', p => p.stats.missedUno]];
  return dialogHTML(`${esc(winner.name)} の勝利！`, `<p>総ターン数 ${game.turn}・山札補充 ${game.stats.refills}回</p>
    <div class="results-table results-detail" tabindex="0" aria-label="対戦統計"><table><thead><tr><th scope="col">順位</th><th scope="col">プレイヤー</th>${fields.map(([name]) => `<th scope="col">${name}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(p => `<tr class="${p.seat === game.winner ? 'winner-row' : ''}"><td>${p.rank ?? (p.seat === game.winner ? 1 : '—')}</td><th scope="row">${esc(p.name)} <small>${p.type === 'human' ? '人間' : 'CPU'}</small></th>${fields.map(([, value]) => `<td>${value(p)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <button class="primary full" data-action="rematch">同じ設定でもう一度 ${icon('arrow')}</button><button class="text-button" data-action="to-setup">設定画面へ戻る</button>`, 'result-overlay');
}
function render({ keepTimers = false } = {}) {
  setAppearance();
  stopAnimations();
  if (screen !== 'game' || !game || batchTurn !== game.turnToken || privacyGate || game.phase !== 'ACTION') batchSelection = null;
  if (game && (game.turnToken !== handTurn || game.current !== handSeat)) {
    handOffset = 0; lastHandFocus = null; handTurn = game.turnToken; handSeat = game.current;
  }
  if (game && handOffset >= game.players[game.current].hand.length) handOffset = 0;
  if (!canInspectSeat(inspectedSeat)) { inspectedSeat = null; inspectedOffset = 0; }
  if (inspectedSeat !== null && inspectedOffset >= game.players[inspectedSeat].hand.length) {
    inspectedOffset = Math.max(0, Math.floor((game.players[inspectedSeat].hand.length - 1) / handPageSize) * handPageSize);
  }
  const focused = document.activeElement;
  const focusInfo = focused && app.contains(focused) ? { id: focused.id, cardId: focused.dataset.id, action: focused.dataset.action, value: focused.dataset.value, index: focused.dataset.index, setting: focused.dataset.setting, player: focused.dataset.player, key: focused.dataset.key } : null;
  const oldHand = app.querySelector('.hand-scroll');
  const oldScroll = oldHand?.scrollLeft ?? 0;
  const settingsNode = app.querySelector('.settings-content');
  const settingsScroll = settingsNode?.getAttribute('aria-labelledby') === `tab-${tab}` ? settingsNode.scrollTop : 0;
  app.innerHTML = header() + (screen === 'setup' ? setupHTML() : gameHTML()) + overlaysHTML();
  const hand = app.querySelector('.hand-scroll');
  if (hand && oldHand && hand.dataset.inspectedSeat === oldHand.dataset.inspectedSeat) hand.scrollLeft = oldScroll;
  const content = app.querySelector('.settings-content'); if (content) content.scrollTop = settingsScroll;
  const overlay = app.querySelector('.overlay');
  app.querySelector('.header').inert = !!overlay;
  app.querySelector('main').inert = !!overlay;
  if (overlay) {
    requestAnimationFrame(() => {
      const focusedControl = focusInfo?.setting && [...overlay.querySelectorAll('[data-setting]')].find(node => node.dataset.setting === focusInfo.setting);
      const target = focusedControl || overlay.querySelector('button:not(:disabled),select,input');
      if (overlay.isConnected && !overlay.contains(document.activeElement)) target?.focus({ preventScroll: true });
    });
  } else if (focusInfo) {
    const candidates = [...app.querySelectorAll('button,a,input,select')];
    const match = candidates.find(el => !el.disabled && (focusInfo.id ? el.id === focusInfo.id : focusInfo.cardId ? el.dataset.id === focusInfo.cardId : focusInfo.setting ? el.dataset.setting === focusInfo.setting : focusInfo.player !== undefined ? el.dataset.player === focusInfo.player && el.dataset.key === focusInfo.key : focusInfo.action && el.dataset.action === focusInfo.action && el.dataset.value === focusInfo.value && el.dataset.index === focusInfo.index));
    match?.focus({ preventScroll: true });
  }
  if (!keepTimers) syncTimers();
  updateCountdown();
}
function stopTimers() { clearTimeout(cpuTimer); clearTimeout(turnTimer); clearInterval(countdownTimer); cpuTimer = turnTimer = countdownTimer = null; }
function timerEligible() { return ownsGameLock() && screen === 'game' && game && !paused && !privacyGate && !modal && !document.hidden && !['HANDOFF', 'GAME_OVER'].includes(game.phase); }
function syncTimers() {
  stopTimers();
  if (!timerEligible()) { deadline = null; deadlineKey = null; return; }
  const p = game.players[game.current], token = game.turnToken, revision = game.revision;
  if (p.type === 'cpu') {
    deadline = null; deadlineKey = null;
    if (spectator === 'skip' && onlyCpuRemaining()) {
      cpuTimer = setTimeout(runSpectatorChunk, 0);
      return;
    }
    const [base, range] = cpuDelay[spectator === 'fast' ? 'fast' : settings.appearance.cpuSpeed];
    cpuTimer = setTimeout(() => {
      if (!timerEligible() || game.turnToken !== token || game.revision !== revision) return;
      const move = chooseMove(createCpuView(game));
      if (move) act({ ...move, revision, turnToken: token });
    }, base + Math.random() * range);
  } else if (game.settings.timerEnabled) {
    const key = `${token}:${game.phase}`;
    if (deadlineKey !== key || !deadline) { deadlineKey = key; deadline = Date.now() + game.settings.turnSeconds * 1000; }
    turnTimer = setTimeout(() => { if (timerEligible() && game.turnToken === token) act({ type: 'TIMEOUT', turnToken: token }); }, Math.max(0, deadline - Date.now()));
    countdownTimer = setInterval(updateCountdown, 250);
  } else { deadline = null; deadlineKey = null; }
}
function updateCountdown() {
  const el = document.querySelector('#timer-value');
  if (el && deadline) { const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000)); el.textContent = left; el.parentElement.classList.toggle('urgent', left <= 5); }
}
function runSpectatorChunk() {
  if (!timerEligible() || spectator !== 'skip' || !onlyCpuRemaining()) return;
  const until = performance.now() + 8;
  let progressed = false;
  try {
    for (let i = 0; i < 16 && game.phase !== 'GAME_OVER'; i++) {
      const move = chooseMove(createCpuView(game));
      const next = move ? transition(game, move) : game;
      if (next === game || ++skipActions > 12000) throw new Error('spectator progress limit');
      game = next; progressed = true;
      if (performance.now() >= until) break;
    }
  } catch {
    spectator = 'normal'; paused = true;
    toast('高速進行を停止しました。ここまでの対戦から続行できます。');
  }
  if (progressed) persist();
  if (game.phase === 'GAME_OVER' || paused) {
    render();
    if (game.phase === 'GAME_OVER') {
      const events = [{kind: 'win'}];
      animateAction(app, events, game, settings.appearance.motion, .5);
      playSound(events, settings.appearance);
    }
  }
  else cpuTimer = setTimeout(runSpectatorChunk, 0);
}
function act(action) {
  if (!ownsGameLock() || !game || screen !== 'game' || paused || modal || privacyGate) return false;
  const old = game, next = transition(game, { revision: game.revision, ...action });
  if (next === old) return false;
  const origins = new Map();
  if (motionMultiplier(settings.appearance.motion) && ['PLAY', 'PLAY_MANY', 'COLOR', 'TIMEOUT'].includes(action.type)) {
    const playedIds = new Set(next.logs.filter(log => log.id >= old.logSerial && log.kind === 'play').flatMap(log => log.visibleCards?.map(c => c.id) ?? []));
    for (const el of app.querySelectorAll('.hand-card[data-id]')) if (playedIds.has(el.dataset.id)) origins.set(el.dataset.id, el.getBoundingClientRect());
  }
  game = next;
  if (!['UNO', 'CALL_UNO', 'CLEAR_UNO'].includes(action.type)) batchSelection = null;
  persist();
  const events = game.logs.filter(log => log.id >= old.logSerial).map(log => log.kind === 'play' ? { ...log, origins } : log);
  if (action.type === 'TIMEOUT' && !events.some(event => event.kind === 'timeout')) events.unshift({kind: 'timeout', seat: old.current});
  if (game.stats.refills > old.stats.refills) events.unshift({kind: 'refill'});
  if (game.drawnId && game.drawnId !== old.drawnId && game.players[game.current].type === 'human') {
    const index = sortHand(game.players[game.current].hand, settings.appearance.sort).findIndex(c => c.id === game.drawnId);
    handOffset = Math.floor(index / handPageSize) * handPageSize;
  }
  render();
  if (game.drawnId && game.drawnId !== old.drawnId) app.querySelector('.just-drawn')?.scrollIntoView({
    block: 'nearest', inline: 'center', behavior: motionMultiplier(settings.appearance.motion) ? 'smooth' : 'instant',
  });
  animateAction(app, events, game, settings.appearance.motion, spectator === 'fast' ? .5 : 1);
  playSound(events, settings.appearance, spectator === 'fast' || settings.appearance.cpuSpeed === 'instant' && old.players[old.current].type === 'cpu');
  return true;
}
function startGame(config = settings) {
  if (!ownsGameLock()) return;
  if (!config.players.some(p => p.type === 'human')) { toast('人間のプレイヤーを1人以上設定してください。'); return; }
  try {
    game = createGame(config);
    modal = null; screen = 'game'; paused = false; privacyGate = false;
    deadline = null; deadlineKey = null; batchSelection = null; handTurn = null; spectator = 'normal'; inspectedSeat = null;
    persist(); render(); scrollTop();
    const events = [{kind: 'deal'}];
    animateAction(app, events, game, settings.appearance.motion);
    playSound(events, settings.appearance);
  } catch (e) { toast(e.message); }
}
function openModal(name) { lastFocus = document.activeElement; modal = name; render(); }
function closeModal() {
  const previous = lastFocus; modal = null; render();
  const target = previous?.id ? document.getElementById(previous.id) : [...app.querySelectorAll('[data-action]')].find(el => el.dataset.action === previous?.dataset.action && el.dataset.value === previous?.dataset.value && el.dataset.index === previous?.dataset.index);
  target?.focus({ preventScroll: true });
}
app.addEventListener('click', event => {
  const button = event.target.closest('[data-action]'); if (!button || button.disabled) return;
  const action = button.dataset.action;
  if (button.tagName === 'A') event.preventDefault();
  if (action === 'theme' || action === 'sound') {
    if (action === 'theme') settings.appearance.theme = { system: 'light', light: 'dark', dark: 'system' }[settings.appearance.theme];
    else { settings.appearance.sound = !settings.appearance.sound; if (!settings.appearance.sound) stopSound(); }
    saveConfig(); render(); return;
  }
  if (action === 'help') { openModal('help'); return; }
  if (action === 'close') { closeModal(); return; }
  if (action === 'home' || action === 'to-setup') { if (batchSelection && game?.players[game.current].uno) game = transition(game, {type: 'CLEAR_UNO'}); stopSound(); persist(); modal = null; paused = false; screen = 'setup'; deadline = null; render(); scrollTop(); return; }
  if (action === 'tab') { tab = button.dataset.value; render(); document.getElementById(`tab-${tab}`)?.focus(); return; }
  if (action === 'count') {
    const n = settings.players.length + Number(button.dataset.delta);
    if (n < 2 || n > 4) return;
    if (n < settings.players.length) settings.players.pop();
    else settings.players.push({ name: `プレイヤー${n}`, type: 'cpu', difficulty: 'normal' });
    saveConfig(); render(); return;
  }
  if (action === 'seat') {
    const i = Number(button.dataset.index), j = i + Number(button.dataset.delta);
    if (j < 0 || j >= settings.players.length) return;
    [settings.players[i], settings.players[j]] = [settings.players[j], settings.players[i]]; saveConfig(); render(); return;
  }
  if (action === 'preset') {
    settings = applyPreset(settings, button.dataset.value); saveConfig(); render();
    toast(button.dataset.value === 'chaos' ? 'カオス：6色・0〜12・手札9枚・全特殊カードON・対象を自由選択。' : button.dataset.value === 'classic' ? 'クラシック：4色・0〜9・手札7枚。入れ替え／引き直しOFF。ルールを標準に戻しました。' : 'カスタム：いまの設定をベースに自由に変更できます。'); return;
  }
  if (action === 'start') { if (game && game.phase !== 'GAME_OVER') openModal('replace'); else startGame(); return; }
  if (action === 'confirm-start') { startGame(); return; }
  if (action === 'resume' && ownsGameLock() && game) {
    spectator = 'normal';
    screen = 'game'; paused = false; modal = null;
    privacyGate = game.phase !== 'GAME_OVER' && game.phase !== 'HANDOFF' && game.players[game.current].type === 'human' && game.players.filter(p => p.type === 'human').length > 1;
    render(); scrollTop(); return;
  }
  if (action === 'pause') { paused = true; stopSound(); render(); return; }
  if (action === 'unpause') { paused = false; render(); return; }
  if (action === 'reveal') {
    if (privacyGate) { privacyGate = false; render(); }
    else act({ type: 'REVEAL' });
    return;
  }
  if (action === 'rematch') {
    const config = { ...game.settings, appearance: settings.appearance };
    if (game.rulesVersion === 1) {
      const { finishMode, batchPlay, stacking, unoPenalty } = defaultSettings();
      Object.assign(config, { finishMode, batchPlay, stacking, unoPenalty });
    }
    startGame(config); return;
  }
  if (action === 'spectate' && canSpectate()) {
    const mode = button.dataset.value;
    if (mode === 'skip' && !onlyCpuRemaining()) return;
    spectator = mode; skipActions = 0; stopSound(); render(); return;
  }
  if (action === 'export') {
    const blob = new Blob([exportSettings(settings)], { type: 'application/json' }), url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'chromix-rules.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast('ルール設定を書き出しました。'); return;
  }
  if (action === 'import') {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.json,application/json';
    input.addEventListener('change', async () => {
      const file = input.files[0]; if (!file) return;
      try { if (file.size > 100000) throw new Error('100KB以下の設定ファイルを選んでください。'); const imported = importSettings(await file.text()); settings = imported; saveConfig(); render(); toast('ルール設定を読み込みました。次のゲームに適用します。'); }
      catch (e) { toast(`読み込めませんでした：${e.message}`); }
    }); input.click(); return;
  }
  if (screen !== 'game' || !ownsGameLock() || !game) return;
  if (action === 'call' && !paused && !privacyGate && game.phase === 'ACTION') { openModal('call'); return; }
  if (action === 'confirm-call') { modal = null; if (!act({ type: 'CALL_UNO', player: Number(button.dataset.index) })) render(); return; }
  if (action === 'inspect-seat' || action === 'close-inspection') {
    const seat = Number(button.dataset.index);
    if (paused || modal || privacyGate || document.hidden) return;
    if (action === 'inspect-seat' && !canInspectSeat(seat)) return;
    const previous = inspectedSeat;
    inspectedSeat = action === 'inspect-seat' ? seat : null;
    if (previous === inspectedSeat) return;
    inspectedOffset = 0;
    render({ keepTimers: true });
    if (inspectedSeat === null) {
      app.querySelector(`[data-action="inspect-seat"][data-index="${previous}"]`)?.focus({ preventScroll: true });
    } else {
      const scale = motionMultiplier(settings.appearance.motion, spectator === 'fast' ? .5 : 1);
      if (scale) app.querySelector('.inspected-hand .hand-scroll')?.animate?.(
        [{ opacity: .55 }, { opacity: 1 }], { duration: 150 * scale, easing: 'ease-out' },
      );
    }
    return;
  }
  if (action === 'hand-page') {
    const viewed = visibleInspectedSeat();
    const delta = Number(button.dataset.delta) * handPageSize;
    if (viewed !== null) {
      inspectedOffset += delta;
      render({ keepTimers: true });
      app.querySelector('.hand-scroll').scrollLeft = 0;
      return;
    }
    if (isPrivate() || game.phase !== 'ACTION') return;
    handOffset += delta;
    render(); return;
  }
  if (game.players[game.current].type !== 'human') return;
  if (['play', 'batch-cancel', 'batch-play', 'draw', 'pass', 'uno', 'color', 'target'].includes(action)) {
    if (performance.now() < inputBlockedUntil) return;
    inputBlockedUntil = performance.now() + 200;
  }
  function changeSelection(ids, changedId) {
    const card = game.players[game.current].hand.find(c => c.id === changedId);
    const origins = app.querySelector(`[data-id="${changedId}"]`)?.getBoundingClientRect();
    batchSelection = ids?.length ? ids : null;
    batchTurn = game.turnToken;
    const current = game.players[game.current];
    const stillValid = ids?.length === current.hand.length - 1
      && (!current.unoCards || ids.every(id => current.unoCards.includes(id)));
    if (stillValid || !act({ type: 'CLEAR_UNO' })) render();
    animateAction(app, [{kind: 'select', cardId: card?.id, previous: origins}], game, settings.appearance.motion);
    playSound([{kind: 'select'}], settings.appearance);
  }
  if (action === 'batch-cancel') { changeSelection(null); return; }
  if (action === 'play' && game.phase === 'ACTION' && !isPrivate()) {
    const id = button.dataset.id, p = game.players[game.current];
    const card = p.hand.find(c => c.id === id), context = ruleContext(game);
    if (batchSelection) {
      const index = batchSelection.indexOf(id);
      if (index === 0) changeSelection(null, id);
      else if (index > 0) changeSelection(batchSelection.filter(other => other !== id), id);
      else if (canPlayGroup([...selectedBatch(), card], context)) changeSelection([...batchSelection, id], id);
      return;
    }
    if (p.hand.some(other => other.id !== id && canPlayGroup([card, other], context))) {
      changeSelection([id], id); return;
    }
    act({ type: 'PLAY', cardId: id }); return;
  }
  const actions = { draw: { type: 'DRAW' }, pass: { type: 'PASS' }, uno: { type: 'UNO', cardIds: batchSelection ?? undefined },
    'batch-play': batchSelection?.length === 1 ? {type: 'PLAY', cardId: batchSelection[0]} : { type: 'PLAY_MANY', cardIds: batchSelection },
    color: { type: 'COLOR', color: button.dataset.value }, target: { type: 'TARGET', target: Number(button.dataset.index) } };
  if (actions[action]) act(actions[action]);
});
app.addEventListener('focusin', event => { if (event.target.dataset.id) lastHandFocus = event.target.dataset.id; });
app.addEventListener('change', event => {
  const input = event.target;
  try {
    const next = structuredClone(settings);
    if (input.dataset.player !== undefined) next.players[Number(input.dataset.player)][input.dataset.key] = input.value;
    else if (input.dataset.setting) {
      const parts = input.dataset.setting.split('.'); let node = next;
      for (const key of parts.slice(0, -1)) node = node[key];
      node[parts.at(-1)] = input.type === 'checkbox' ? input.checked : ['number', 'range'].includes(input.type) ? Number(input.value) : input.value;
      if (!input.dataset.setting.startsWith('appearance.')) next.preset = 'custom';
    } else return;
    settings = validateSettings(next);
    const sortingInspection = input.dataset.setting === 'appearance.sort' && visibleInspectedSeat() !== null;
    if (sortingInspection) inspectedOffset = 0;
    else if (input.dataset.setting === 'appearance.sort' && screen === 'game') {
      const anchor = sortHand(game.players[game.current].hand, settings.appearance.sort);
      const id = lastHandFocus;
      const index = id ? anchor.findIndex(card => card.id === id) : -1;
      if (index >= 0) handOffset = Math.floor(index / handPageSize) * handPageSize;
    }
    if (!settings.appearance.sound || !settings.appearance.volume) stopSound();
    saveConfig(); render({ keepTimers: sortingInspection });
  } catch (e) { toast(e.message); render(); }
});
app.addEventListener('input', event => {
  const el = event.target;
  if (el.type === 'number' && el.dataset.setting && el.value !== '' && el.validity.valid) {
    const value = Number(el.value);
    if (Number.isInteger(value)) {
      try {
        settings = validateSettings({ ...structuredClone(settings), [el.dataset.setting]: value, preset: 'custom' });
        saveConfig();
        app.querySelector('.game-summary').outerHTML = summaryHTML();
        app.querySelector('.preset-row').outerHTML = presetsHTML();
      } catch { /* Intermediate input is validated on blur. */ }
    }
  }
  if (el.dataset.setting === 'appearance.volume') {
    settings.appearance.volume = Number(el.value); setSoundVolume(settings.appearance.volume); el.nextElementSibling.textContent = `${el.value}%`; saveConfig();
  }
  if (el.dataset.key === 'name') { settings.players[Number(el.dataset.player)].name = el.value; saveConfig(); }
});
document.addEventListener('keydown', event => {
  const overlay = app.querySelector('.overlay');
  if (event.key === 'Tab' && overlay) {
    const focusable = [...overlay.querySelectorAll('button:not(:disabled),a[href],input,select,[tabindex="0"]')];
    const first = focusable[0], last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
  if (event.key === 'Escape') {
    if (event.repeat) return;
    if (modal) closeModal();
    else if (screen === 'game' && game.phase !== 'GAME_OVER') { paused = !paused; if (paused) stopSound(); render(); }
    return;
  }
  const target = event.target;
  if (target.matches('[role="tab"]') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
    event.preventDefault(); const tabs = ['players', 'cards', 'rules', 'display'];
    tab = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : tabs[(tabs.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : 3)) % 4]; render(); document.getElementById(`tab-${tab}`).focus(); return;
  }
  if (target.matches('input,select,textarea,button') || event.ctrlKey || event.metaKey || event.altKey || overlay) return;
  if (screen === 'game' && game.players[game.current].type === 'human') {
    const type = { d: 'DRAW', u: 'UNO', p: 'PASS' }[event.key.toLowerCase()];
    if (type && (!batchSelection || type === 'UNO') && !event.repeat && performance.now() >= inputBlockedUntil) { event.preventDefault(); inputBlockedUntil = performance.now() + 200; act({ type, ...(type === 'UNO' && batchSelection ? { cardIds: batchSelection } : {}) }); }
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && screen === 'game' && game.phase !== 'GAME_OVER') { paused = true; stopSound(); persist(); render(); }
});
function acquire() {
  claimGameLock(status => {
    lockStatus = status;
    if (status === 'owned') {
      const loaded = loadGame();
      game = loaded.state;
      lastSaved = game;
      if (game?.phase === 'ACTION' && game.players[game.current].unoCards) game = transition(game, {type: 'CLEAR_UNO'});
      screen = 'setup'; modal = null; paused = false; privacyGate = false; batchSelection = null;
      if (loaded.error) toast(loaded.error);
    }
    render();
  });
}
window.addEventListener('pagehide', () => {
  app.querySelector('.inspected-hand .hand-scroll')?.replaceChildren();
  inspectedSeat = null;
  persist(); stopTimers(); stopSound(); stopAnimations(); releaseGameLock();
});
window.addEventListener('pageshow', acquire);
systemTheme.addEventListener('change', setAppearance);
acquire();
