import { CLASSES } from '../src/model.js';

function randomGenerator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function profile(seed) {
  const random = randomGenerator(seed);
  return {
    pace: 0.72 + 0.64 * random(),
    spread: 0.80 + 0.40 * random(),
    shake: 0.60 + 0.70 * random(),
    noise: 0.8 + 2.8 * random(),
    originX: 160 + 280 * random(),
    originY: 120 + 150 * random(),
    baseline: {
      speed: 320 + 550 * random(), presses: 1 + 3 * random(),
      activity: 0.14 + 0.28 * random(), turns: 2 + 6 * random()
    }
  };
}

export function scenario(label, person, seed, { variant = 'standard' } = {}) {
  if (!CLASSES.includes(label)) throw new RangeError('Unknown scenario');
  const random = randomGenerator(seed);
  const events = [{ type: 'step', t: 0 }];
  const now = 11_000 + Math.floor(random() * 6_000);
  const t = (offset) => Math.round(now + offset);
  const press = (offset, id, controls = {}) => events.push({
    type: 'press', t: t(offset), id,
    x: person.originX + id * 9 + random() * 6,
    y: person.originY + (id % 5) * 15 + random() * 6,
    interactive: true, disabled: false, field: false, pointerCursor: false,
    selectedText: false, near: 0, ...controls
  });
  const signal = (type, offset, data = {}) => events.push({ type, t: t(offset), ...data });
  const start = -2200 - random() * 900;
  const trace = (offset, duration, draw) => {
    const interval = Math.round(22 + random() * 15);
    for (let elapsed = 0; elapsed <= duration; elapsed += interval) {
      const [x, y] = draw(elapsed / duration);
      signal('move', offset + elapsed, {
        x: person.originX + x * person.spread + (random() - 0.5) * person.noise,
        y: person.originY + y * person.spread + (random() - 0.5) * person.noise,
        dragging: false
      });
    }
  };
  const transit = (offset, strength, from = 0, duration = 570) => {
    trace(offset, duration * person.pace, (u) => [from + strength * u, 25 * Math.sin(Math.PI * u)]);
  };
  const scroll = (offset, values) => values.forEach((y, i) => signal('scroll', offset + i * 140, { id: 0, y }));
  const attemptForm = (offset, repeat) => {
    for (let i = 0; i < repeat; i++) {
      const at = offset + i * 880;
      for (let k = 0; k < 5; k++) signal('edit', at + k * 45, { id: 30, kind: k < 2 ? 'delete' : 'insert' });
      press(at + 310, 7);
      signal('invalid', at + 365, { id: 30 });
    }
  };

  for (let i = 0; i < 2 + Math.floor(random() * 4); i++) {
    const at = -8900 + i * 850 + Math.floor(random() * 180);
    transit(at, 75 + 60 * random(), i * 15);
    if (random() > 0.35) {
      press(at + 290, i + 10);
      signal('focus', at + 310, { id: i + 10 });
      signal('progress', at + 390);
    }
  }

  switch (label) {
    case 'none': {
      const normal = Math.floor(random() * 4);
      if (normal === 0) {
        transit(start, 155);
        press(-1550, 4);
        signal('progress', -1370);
      } else if (normal === 1) {
        scroll(-2550, [0, 100, 370, 530, 415, 480, 750]);
        if (random() < 0.4) transit(-960, 135);
      } else if (normal === 2) {
        transit(-1750, 90);
        for (let i = 0; i < 3; i++) {
          press(-1000 + i * 220, i + 5);
          signal('response', -900 + i * 220);
        }
        signal('progress', -350);
      } else {
        transit(start, 130);
        signal('focus', -1480, { id: 30 });
        for (let i = 0; i < 8; i++) signal('edit', -1290 + i * 70, { id: 30, kind: i === 3 ? 'delete' : 'insert' });
        if (random() > 0.45) signal('progress', -650);
      }
      break;
    }
    case 'blocked': {
      transit(start, 100, 5, 890);
      if (random() < 0.48) {
        const count = 1 + Math.floor(random() * 4);
        for (let i = 0; i < count; i++) press(-1230 + i * 260, 5, { disabled: true });
      } else {
        attemptForm(-3000, 2 + Math.floor(random() * 2));
      }
      break;
    }
    case 'lost': {
      const indexes = [4, 8, 11, 6, 4];
      for (let i = 0; i < indexes.length; i++) {
        const at = -7200 + i * 1100 * person.pace;
        transit(at, (i % 2 ? -1 : 1) * (90 + random() * 120), i * 34);
        if (i < indexes.length - 1 && random() > 0.25) {
          press(at + 450, indexes[i]);
          signal('response', at + 550);
        }
      }
      const large = 390 + 120 * random();
      scroll(-3600, [0, large, large + 150, large - 60, 60, 0, 310, 500, 200, 0, 350]);
      break;
    }
    case 'confused': {
      transit(start - 750, 62, -80);
      const radius = 20 + random() * 50;
      const turns = 0.7 + random() * 1.6;
      const duration = 1050 + 760 * random();
      trace(-duration - 65, duration, (u) => {
        const angle = u * turns * Math.PI * 2;
        const wobble = radius * (0.92 + 0.08 * Math.cos(angle * 1.4));
        return [56 + wobble * Math.cos(angle), wobble * Math.sin(angle) * (0.8 + person.noise * 0.07)];
      });
      break;
    }
    case 'waiting': {
      const delay = 1600 + random() * 4100;
      transit(-delay - 750, 120);
      press(-delay, 6);
      if (random() > 0.5) trace(-500, 330, (u) => [90 + 6 * u, 12]);
      break;
    }
    case 'frustrated': {
      transit(start, 140);
      const count = 3 + Math.floor(random() * 4);
      const honestTarget = random() < 0.65;
      for (let i = 0; i < count; i++) {
        press(-1000 + i * 135, 6, { interactive: honestTarget, pointerCursor: !honestTarget, near: 12 });
      }
      if (random() > 0.25) trace(-670, 610, (u) => [55 + Math.sin(u * Math.PI * 8) * 72 * person.shake, 15 + 5 * u]);
      break;
    }
  }

  if (variant === 'challenge') {
    if (label === 'none') {
      press(-700, 74, { disabled: true });
      signal('progress', -300);
    } else if (label === 'blocked') {
      scroll(-3100, [0, 450, 180, 90, 350, 645]);
    } else if (label === 'waiting') {
      signal('move', -150, { x: person.originX + 4, y: person.originY - 8, dragging: false });
    }
  }
  return { events: events.sort((a, b) => a.t - b.t), now };
}
