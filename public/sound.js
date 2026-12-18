// Christmas sounds, all generated with Web Audio: no files to download, nothing to license.
// Off by default. The choice is remembered, but browsers only allow sound after a click or key press.
const KEY = 'santaSound';
let ctx = null, master, noise, bellTimer = 0, beat = 0;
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
// two bars of bells, then two bars of only wind
const ring = () => { if (beat % 16 < 8) jingle(ctx.currentTime + 0.02, beat % 2 ? 0.006 : 0.012); beat += 1; };

function apply() {
  if (on && !ctx) setup();
  if (!ctx) return;
  clearInterval(bellTimer);
  const play = on && !document.hidden;
  if (play) { ctx.resume(); beat = 0; bellTimer = setInterval(ring, 420); }
  master.gain.setTargetAtTime(play ? 1 : 0, ctx.currentTime, 0.08);
  if (!play) setTimeout(() => { if (!on || document.hidden) ctx.suspend(); }, 500);
}

// short effects for the games; silent while sound is off
const EFFECTS = {
  tear: (t) => { hiss(t, 0.16, 0.35, 3200); hiss(t + 0.12, 0.22, 0.28, 2300); },
  seal: (t) => { tone(95, t, 0.28, 0.5).frequency.exponentialRampToValueAtTime(45, t + 0.2); },
  post: (t) => { hiss(t, 0.35, 0.2, 900); jingle(t + 0.2, 0.02); },
  catch: (t) => { tone(880, t, 0.15, 0.1); tone(1320, t + 0.07, 0.2, 0.1); },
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
