// One sound per alert type. Edit the numbers to change a sound.
// f = pitch (Hz), on = sound on/off at time t (ms), wave = tone shape, vol = loudness 0-1
const SOUNDS = {
  // EMERGENCY: classic two-tone siren (high-low)
  general:    t => ({ f: Math.floor(t / 500) % 2 ? 640 : 960, on: true, wave: 'square', vol: 1 }),
  // FIRE: fast, sharp beeping
  fire:       t => ({ f: 1200, on: (t % 300) < 150, wave: 'square', vol: 1 }),
  // EARTHQUAKE: slow rising and falling wail
  earthquake: t => ({ f: 300 + 500 * Math.abs(Math.sin(Math.PI * t / 3000)), on: true, wave: 'sawtooth', vol: 1 }),
  // LOCKDOWN: three long low beeps, short pause, repeat
  lockdown:   t => ({ f: 440, on: (t % 4000) < 3600 && (t % 1200) < 900, wave: 'square', vol: 0.8 }),
  // TEST / DRILL: two soft chimes every 3 seconds
  test:       t => { const m = t % 3000; return { f: 800, on: m < 150 || (m >= 300 && m < 450), wave: 'sine', vol: 0.5 }; }
};

function createSiren() {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.connect(gain); gain.connect(ctx.destination); gain.gain.value = 0; osc.start();
  let type = 'general', t0 = 0, muted = true, timer = null;
  function tick() {
    const s = (SOUNDS[type] || SOUNDS.general)(performance.now() - t0);
    if (osc.type !== s.wave) osc.type = s.wave;
    osc.frequency.setTargetAtTime(s.f, ctx.currentTime, 0.01);
    gain.gain.setTargetAtTime(s.on && !muted ? s.vol : 0, ctx.currentTime, 0.01);
  }
  return {
    play(t) { type = t; t0 = performance.now(); muted = false; ctx.resume(); if (!timer) timer = setInterval(tick, 30); },
    mute() { muted = true; },
    stop() { muted = true; tick(); clearInterval(timer); timer = null; }
  };
}
