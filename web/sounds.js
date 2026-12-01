// ALERT SOUND LIBRARY (this file is used by the classroom app AND the admin web page).
// Keep receiver/sounds.js and web/sounds.js identical.
// You choose which sound each alert uses from the admin page (Alert sounds section).

const SOUND_LIST = [
  { id: 'siren',  label: 'Two-tone siren' },
  { id: 'beep',   label: 'Fast beeping' },
  { id: 'wail',   label: 'Slow wail' },
  { id: 'yelp',   label: 'Rapid yelp' },
  { id: 'triple', label: 'Three long beeps' },
  { id: 'pulse',  label: 'Slow pulse' },
  { id: 'chime',  label: 'Soft chime (quiet)' },
  { id: 'silent', label: 'No sound (screen only)' }
];

// Used when no sound has been chosen yet
const DEFAULT_SOUND = { general: 'siren', fire: 'beep', earthquake: 'wail', lockdown: 'triple', test: 'chime' };

// f = pitch (Hz), on = sound on/off at time t (ms), wave = tone shape, vol = loudness 0-1
const SOUNDS = {
  siren:  t => ({ f: Math.floor(t / 500) % 2 ? 640 : 960, on: true, wave: 'square', vol: 1 }),
  beep:   t => ({ f: 1200, on: (t % 300) < 150, wave: 'square', vol: 1 }),
  wail:   t => ({ f: 300 + 500 * Math.abs(Math.sin(Math.PI * t / 3000)), on: true, wave: 'sawtooth', vol: 1 }),
  yelp:   t => ({ f: 700 + 500 * ((t % 250) / 250), on: true, wave: 'square', vol: 1 }),
  triple: t => ({ f: 440, on: (t % 4000) < 3600 && (t % 1200) < 900, wave: 'square', vol: 0.8 }),
  pulse:  t => ({ f: 700, on: (t % 2000) < 1000, wave: 'square', vol: 0.9 }),
  chime:  t => { const m = t % 3000; return { f: 800, on: m < 150 || (m >= 300 && m < 450), wave: 'sine', vol: 0.5 }; },
  silent: t => ({ f: 440, on: false, wave: 'sine', vol: 0 })
};

// YOUR OWN SOUND FILES (mp3 or wav):
// 1. Copy the file into BOTH receiver/sounds/ and web/sounds/
// 2. Add a line below, e.g.  'School bell': 'sounds/bell.mp3',
// 3. Rebuild the Windows app and redeploy the web page. It then shows in the sound list.
const CUSTOM_FILES = {
  // 'School bell': 'sounds/bell.mp3',
};
for (const k in CUSTOM_FILES) SOUND_LIST.push({ id: k, label: '\u266A ' + k });

function createSiren() {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.connect(gain); gain.connect(ctx.destination); gain.gain.value = 0; osc.start();
  let type = 'siren', t0 = 0, muted = true, timer = null, file = null;
  function tick() {
    const s = (SOUNDS[type] || SOUNDS.siren)(performance.now() - t0);
    if (osc.type !== s.wave) osc.type = s.wave;
    osc.frequency.setTargetAtTime(s.f, ctx.currentTime, 0.01);
    gain.gain.setTargetAtTime(s.on && !muted ? s.vol : 0, ctx.currentTime, 0.01);
  }
  function killFile() { if (file) { file.pause(); file = null; } }
  return {
    play(id) {
      killFile(); t0 = performance.now(); muted = false;
      if (CUSTOM_FILES[id]) {
        type = 'silent';
        file = new Audio(CUSTOM_FILES[id]); file.loop = true; file.play().catch(() => {});
      } else {
        type = SOUNDS[id] ? id : 'siren';
      }
      ctx.resume();
      if (!timer) timer = setInterval(tick, 30);
    },
    mute() { muted = true; if (file) file.pause(); },
    stop() { muted = true; killFile(); tick(); clearInterval(timer); timer = null; }
  };
}
