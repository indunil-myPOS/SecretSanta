// Christmas sounds, all generated with Web Audio: no files to download, nothing to license.
// Off by default. The choice is remembered, but browsers only allow sound after a click or key press.
const KEY = 'santaSound';
let ctx = null, master, noise, timer = 0, step = 0, nextAt = 0;
let on = localStorage.getItem(KEY) === '1';

function setup() {
  ctx = new AudioContext();
  master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

  // winter wind: low filtered noise that slowly swells
  const wind = ctx.createBufferSource(), low = ctx.createBiquadFilter(), level = ctx.createGain();
  const swell = ctx.createOscillator(), depth = ctx.createGain();
  wind.buffer = noise; wind.loop = true;
  low.type = 'lowpass'; low.frequency.value = 420;
  level.gain.value = 0.05; swell.frequency.value = 0.09; depth.gain.value = 0.025;
  swell.connect(depth).connect(level.gain);
  wind.connect(low).connect(level).connect(master);
  wind.start(); swell.start();
}

function tone(freq, at, length, volume, type = 'sine') {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(volume, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  o.connect(g).connect(master); o.start(at); o.stop(at + length + 0.02);
  return o;
}
function hiss(at, length, volume, freq) {
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noise; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
  g.gain.setValueAtTime(volume, at); g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  s.connect(f).connect(g).connect(master); s.start(at, Math.random() * 3, length);
}
// a sleigh bell shake: a few high, slightly clashing tones
const jingle = (at, volume) => [3150, 4230, 5370, 6480].forEach((f) => tone(f * (0.99 + Math.random() * 0.02), at, 0.22, volume));

// "Jingle Bells" chorus (James Pierpont, 1857, public domain) as a music box: note and length in beats
const FIRST = 'E1 E1 E2 E1 E1 E2 E1 G1 C1.5 D.5 E4 F1 F1 F1.5 F.5 F1 E1 E1 E.5 E.5 ';
const TUNE = FIRST + 'E1 D1 D1 E1 D2 G2 ' + FIRST + 'G1 G1 F1 D1 C4';
const HZ = { C: 1046.5, D: 1174.66, E: 1318.51, F: 1396.91, G: 1567.98 };
const CHORDS = { C: [261.63, 329.63, 392], F: [261.63, 349.23, 440], G: [246.94, 293.66, 392] };
const BARS = 'CCCCFCGGCCCCFCGC';
const HALF_BEAT = 0.16, STEPS = 128, REST = 32; // 16 bars, then 4 bars of only bells and wind
const notes = new Map();
TUNE.split(' ').reduce((at, n) => { notes.set(at, HZ[n[0]]); return at + Number(n.slice(1)) * 2; }, 0);

function playStep(i, at) {
  if (i % 2 === 0) jingle(at, i % 4 ? 0.012 : 0.022);
  if (i >= STEPS) return;
  const f = notes.get(i);
  if (f) { tone(f, at, 1.1, 0.16); tone(f * 2, at, 0.5, 0.045); tone(f * 4, at, 0.15, 0.015); }
  if (i % 2 === 0) tone(CHORDS[BARS[i >> 3]][[0, 2, 1, 2][(i >> 1) % 4]], at, 0.7, 0.06, 'triangle');
}
// timers are not exact, so notes are booked slightly ahead on the audio clock
function book() {
  while (nextAt < ctx.currentTime + 0.35) { playStep(step, nextAt); step = (step + 1) % (STEPS + REST); nextAt += HALF_BEAT; }
}

function apply() {
  if (on && !ctx) setup();
  if (!ctx) return;
  clearInterval(timer);
  const play = on && !document.hidden;
  if (play) { ctx.resume(); step = 0; nextAt = ctx.currentTime + 0.15; timer = setInterval(book, 100); }
  master.gain.setTargetAtTime(play ? 1 : 0, ctx.currentTime, 0.08);
  if (!play) setTimeout(() => { if (!on || document.hidden) ctx.suspend(); }, 500);
}

// short effects for the games; silent while sound is off
const EFFECTS = {
  tear: (t) => { hiss(t, 0.16, 0.35, 3200); hiss(t + 0.12, 0.22, 0.28, 2300); },
  seal: (t) => { tone(95, t, 0.28, 0.5).frequency.exponentialRampToValueAtTime(45, t + 0.2); },
  post: (t) => { hiss(t, 0.35, 0.2, 900); jingle(t + 0.2, 0.02); },
  catch: (t) => { tone(880, t, 0.15, 0.1); tone(1320, t + 0.07, 0.2, 0.1); },
  snow: (t) => { hiss(t, 0.2, 0.22, 1500); hiss(t + 0.03, 0.12, 0.16, 600); },
  throw: (t) => hiss(t, 0.3, 0.07, 1100),
  bell: (t) => { tone(1568, t, 0.9, 0.09); tone(2350, t, 0.5, 0.04); tone(1319, t + 0.18, 1, 0.08); },
  boing: (t) => { const o = tone(190, t, 0.38, 0.2, 'triangle'); o.frequency.exponentialRampToValueAtTime(520, t + 0.16); o.frequency.exponentialRampToValueAtTime(260, t + 0.36); },
  hoho: (t) => [0, 0.27, 0.54].forEach((d, i) => { const o = tone([150, 138, 118][i], t + d, 0.24, 0.26, 'triangle'); o.frequency.exponentialRampToValueAtTime([120, 110, 88][i], t + d + 0.2); }),
  hoot: (t) => [[0, 0.22], [0.32, 0.6]].forEach(([d, l]) => tone(392, t + d, l, 0.14).frequency.linearRampToValueAtTime(349, t + d + l)),
  whistle: (t) => [740, 932, 1109].forEach((f) => { tone(f, t, 0.35, 0.05, 'triangle'); tone(f, t + 0.45, 0.8, 0.05, 'triangle'); }),
  fizz: (t) => { hiss(t, 0.5, 0.05, 4200); tone(420, t, 0.55, 0.03).frequency.exponentialRampToValueAtTime(1500, t + 0.5); },
  boom: (t) => { hiss(t, 0.9, 0.3, 240); tone(70, t, 0.5, 0.4).frequency.exponentialRampToValueAtTime(36, t + 0.4); hiss(t + 0.15, 0.7, 0.05, 5200); },
  reveal: (t) => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, t + i * 0.11, 1.1, 0.12, 'triangle')),
};
export function effect(name) {
  if (on && ctx && ctx.state === 'running') EFFECTS[name](ctx.currentTime + 0.01);
}

export function soundButton(button) {
  const show = () => {
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'Turn Christmas sounds off' : 'Play Christmas sounds';
  };
  button.addEventListener('click', () => { on = !on; localStorage.setItem(KEY, on ? '1' : '0'); show(); apply(); });
  // a returning visitor who left it on: start at their first click or key press
  const wake = (e) => { if (on && !ctx && !button.contains(e.target)) apply(); };
  addEventListener('click', wake, { once: true, capture: true });
  addEventListener('keydown', wake, { once: true, capture: true });
  document.addEventListener('visibilitychange', apply);
  show();
}
