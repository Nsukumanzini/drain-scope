const preferenceKey = 'drainscope-sound-muted';
const alerts = {
  finding: [{ pitch: 705, at: 0, length: .16, level: .069 }],
  maintenance: [
    { pitch: 484, at: 0, length: .16, level: .10 },
    { pitch: 405, at: .17, length: .20, level: .081 }
  ],
  blocked: [
    { pitch: 326, at: 0, length: .15, level: .142 },
    { pitch: 326, at: .22, length: .19, level: .110 }
  ],
  cleared: [
    { pitch: 508, at: 0, length: .145, level: .070 },
    { pitch: 679, at: .115, length: .19, level: .063 }
  ]
};

function noiseSample(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
}

export function createSound() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  let muted = false;
  try { muted = localStorage.getItem(preferenceKey) === '1'; } catch {}
  let active = true;
  let context, master, pipe, noiseBuffer;
  let flow, tread, splash, brush, drive, gearing, servo;
  let nextDrip = 0, lastUpdate = -Infinity, toolProgress = 0, dripSide = 1;
  const lastCue = new Map();
  const variation = noiseSample(31245);

  const smooth = (param, value, seconds = .06) => {
    param.setTargetAtTime(value, context.currentTime, seconds);
  };

  function gainTo(target, level = 0) {
    const gain = context.createGain();
    gain.gain.value = level;
    gain.connect(target);
    return gain;
  }

  function filterTo(target, type, frequency, q = .707) {
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    filter.connect(target);
    return filter;
  }

  function makeNoise() {
    const sampleRate = context.sampleRate;
    const frames = Math.round(sampleRate * 2.8);
    const fade = Math.round(sampleRate * .027);
    const sample = noiseSample(22301);
    const buffer = context.createBuffer(1, frames, sampleRate);
    const data = buffer.getChannelData(0);
    const tail = Float32Array.from({ length: fade }, sample);
    for (let i = fade; i < frames; i++) data[i] = sample();
    for (let i = 0; i < fade; i++) {
      const blend = i / fade;
      data[i] = tail[i] * (1 - blend) + sample() * blend;
      data[frames - fade + i] = data[frames - fade + i] * (1 - blend) + tail[i] * blend;
    }
    return buffer;
  }

  function pipeReverb(bus) {
    const rate = context.sampleRate;
    const impulse = context.createBuffer(2, Math.round(rate * .44), rate);
    for (let channel = 0; channel < 2; channel++) {
      const samples = impulse.getChannelData(channel);
      const random = noiseSample(82 + channel * 17);
      let damped = 0;
      for (let i = Math.round(rate * .026); i < samples.length; i++) {
        damped += .19 * (random() - damped);
        samples[i] = damped * .024 * Math.exp(-i / (rate * .094));
      }
      const reflections = channel === 0 ? [.014, .031, .049, .084] : [.019, .035, .057, .092];
      reflections.forEach((time, i) => { samples[Math.round(time * rate)] += .39 / (i + 1); });
    }
    const reverb = context.createConvolver();
    reverb.normalize = false;
    reverb.buffer = impulse;
    reverb.connect(gainTo(bus, .27));
    return reverb;
  }

  function noiseBand(source, type, frequency, q) {
    const gain = gainTo(pipe);
    source.connect(filterTo(gain, type, frequency, q));
    return gain.gain;
  }

  function motorVoice(type, frequency, cutoff, wave) {
    const gain = gainTo(pipe);
    const toneFilter = filterTo(gain, 'lowpass', cutoff);
    const oscillator = context.createOscillator();
    if (wave) oscillator.setPeriodicWave(wave);
    else oscillator.type = type;
    oscillator.frequency.value = frequency;
    oscillator.connect(toneFilter);
    oscillator.start();
    return { gain: gain.gain, frequency: oscillator.frequency, cutoff: toneFilter.frequency };
  }

  function initialize() {
    context = new Audio({ latencyHint: 'interactive' });
    master = gainTo(context.destination);
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -15;
    limiter.knee.value = 12;
    limiter.ratio.value = 5;
    limiter.attack.value = .004;
    limiter.release.value = .16;
    limiter.connect(master);
    pipe = gainTo(limiter, 1);
    pipe.connect(pipeReverb(limiter));
    const source = context.createBufferSource();
    noiseBuffer = makeNoise();
    source.buffer = noiseBuffer;
    source.loop = true;
    flow = noiseBand(source, 'bandpass', 740, .62);
    tread = noiseBand(source, 'bandpass', 280, .72);
    splash = noiseBand(source, 'bandpass', 1450, .71);
    brush = noiseBand(source, 'bandpass', 1960, .84);
    source.start();

    const harmonics = new Float32Array([0, 1, .26, .14, .067, .042, .021]);
    const motorWave = context.createPeriodicWave(new Float32Array(harmonics.length), harmonics);
    drive = motorVoice('sine', 70, 750, motorWave);
    gearing = motorVoice('sine', 236, 630);
    servo = motorVoice('triangle', 190, 720);
    nextDrip = context.currentTime + 1.15;
  }

  function ready() {
    return context?.state === 'running' && active && !muted;
  }

  function applyMix() {
    if (master) smooth(master.gain, active && !muted ? .77 : 0, .06);
  }

  function unlock() {
    if (!Audio || muted || !active || context?.state === 'running') return;
    try {
      if (!context) {
        initialize();
        applyMix();
      }
      if (context.state !== 'running') context.resume().catch(() => {});
    } catch {
      // Audio availability never blocks rover controls.
    }
  }

  function partial(target, pitch, at, length, level, attack = .014, endPitch = pitch) {
    const oscillator = context.createOscillator();
    const gain = gainTo(target);
    oscillator.frequency.setValueAtTime(pitch, at);
    if (endPitch !== pitch) oscillator.frequency.exponentialRampToValueAtTime(endPitch, at + length);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + attack);
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    oscillator.connect(gain);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(at);
    oscillator.stop(at + length + .01);
  }

  function impact(target, at, frequency, length, level) {
    const source = context.createBufferSource();
    source.buffer = noiseBuffer;
    const gain = gainTo(target);
    const filter = filterTo(gain, 'bandpass', frequency, 1.2);
    source.connect(filter);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + .003);
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
    source.start(at, .19 + (variation() + 1) * .8, length + .009);
  }

  function drip(now) {
    const pitch = 1090 + variation() * 350;
    const pan = context.createStereoPanner?.();
    if (pan) {
      dripSide *= -1;
      pan.pan.value = dripSide * (.27 + variation() * .19);
      pan.connect(pipe);
      setTimeout(() => pan.disconnect(), 350);
    }
    const target = pan ?? pipe;
    impact(target, now, 2750, .049, .115);
    partial(target, pitch, now, .084, .027, .004, pitch * .62);
    partial(target, pitch * 1.56, now + .013, .058, .011, .004, pitch * .91);
  }

  function cue(name) {
    if (!ready()) return;
    const now = context.currentTime;
    if (now - (lastCue.get(name) ?? -Infinity) < (name === 'blocked' ? 1.45 : .22)) return;
    lastCue.set(name, now);
    if (name === 'start') {
      impact(pipe, now, 1260, .098, .12);
      return;
    }
    for (const note of alerts[name]) {
      const at = now + note.at;
      partial(pipe, note.pitch, at, note.length, note.level);
      partial(pipe, note.pitch * 2.005, at, note.length * .55, note.level * .16, .01);
    }
  }

  function update({speed, wet, operation, onboard, wall}) {
    if (!ready()) return;
    const now = context.currentTime;
    if (now - lastUpdate < .032) return;
    lastUpdate = now;
    const motion = Math.min(1, Math.abs(speed) / 1.18);
    const load = wall ? 1.12 : wet ? 1.06 : 1;
    const reverse = speed < 0;
    const cadence = .82 + .18 * Math.sin(now * (16 + motion * 23));
    const progress = operation?.progress ?? 0;
    const brushing = operation?.method === 'brush' && progress > .23 && progress < .79;
    const gripping = operation?.method === 'gripper';

    smooth(flow, wet ? .19 : .10, .16);
    smooth(drive.frequency, (72 + motion * (reverse ? 62 : 79)) * load);
    smooth(drive.cutoff, onboard ? 650 : 930, .15);
    smooth(drive.gain, motion * (onboard ? .105 : .09) * load);
    smooth(gearing.frequency, 230 + motion * (reverse ? 255 : 315));
    smooth(gearing.gain, motion * .022);
    smooth(tread, motion * cadence * (wet ? .065 : .15));
    smooth(splash, wet ? motion * cadence * .23 : 0);
    smooth(brush, brushing ? .30 * (.42 + .58 * Math.abs(Math.sin(progress * 32))) : 0, .035);
    smooth(servo.frequency, 175 + 90 * Math.sin(progress * Math.PI));
    smooth(servo.gain, gripping && progress < .92 ? .045 : 0);
    if (gripping && ((toolProgress < .43 && progress >= .43) || (toolProgress < .9 && progress >= .9))) {
      impact(pipe, now, 1130, .093, .18);
    }
    toolProgress = progress;
    if (now >= nextDrip) {
      drip(now);
      nextDrip = now + 2.3 + (variation() + 1) * 1.65;
    }
  }

  return {
    available: Boolean(Audio),
    get muted() { return muted; },
    unlock, cue, update,
    setActive(value) {
      active = value;
      applyMix();
      if (active) unlock();
    },
    toggle() {
      if (!Audio) return;
      muted = !muted;
      try { localStorage.setItem(preferenceKey, muted ? '1' : '0'); } catch {}
      if (!muted) unlock();
      applyMix();
    }
  };
}
