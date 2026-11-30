import { profile, scenario } from './scenarios.js';

const devices = ['mouse', 'touch', 'pen'];

function generator(seed) {
  let number = seed >>> 0;
  return () => {
    number = (Math.imul(number, 1664525) + 1013904223) >>> 0;
    return number / 4294967296;
  };
}

export const PATTERNS = Object.freeze([
  ['keyboard', 'none', 'confused'], ['intent', 'none', 'blocked'],
  ['edits', 'none', 'blocked'], ['navigation', 'none', 'lost'],
  ['pointer', 'none', 'frustrated'], ['response', 'waiting', 'frustrated']
]);

export function pairedScenario(family, friction, personId, run, layout) {
  const random = generator(personId * 31_337 + run * 197 + (friction ? 75013 : 0));
  const person = profile(personId * 173);
  const device = devices[Math.floor(random() * devices.length)];
  const events = [];
  const variation = Math.floor(random() * 300);
  const now = 8100 + variation;
  const offset = layout === 'alternate' ? 270 : 0;
  const idShift = layout === 'alternate' ? 100 : 0;
  const record = (t, type, data = {}) => events.push({ t: t + offset + variation, type, ...data });
  const press = (t, id, extra = {}) => record(t, 'press', {
    id: id + idShift, x: person.originX + id % 3, y: person.originY,
    pointerType: device, interactive: true, disabled: false, near: 0, ...extra
  });
  const focus = (t, id, navigation, dialogId) => record(t, 'focus', { id: id + idShift, navigation, dialogId });
  const key = (t, kind, extra = {}) => record(t, 'key-action', { kind, ...extra });
  const response = (t, kind, id, extra = {}) => record(t, 'response', { responses: [{ kind, id: id + idShift, ...extra }] });
  const edit = (t, id, kind) => record(t, 'input-edit', { id: id + idShift, kind, withoutRecentKey: random() > 0.45 });
  const invalid = (t, id, formId) => record(t, 'invalid', { id: id + idShift, formId, kind: 'validation' });

  for (let i = 0; i < (run % 3 === 0 ? 0 : 16); i++) {
    record(3350 + i * 55, 'move', { x: person.originX + i * person.pace * 7, y: person.originY + Math.sin(i) * person.noise });
  }
  if (run % 3 !== 0 && random() > 0.35) press(4710, 13);
  if (random() > 0.5) edit(5000, 75, 'insertions');
  const turns = 2 + Math.floor(random() * 3);
  const jitter = () => Math.floor(random() * 82);
  const timing = Math.round(person.pace * 320);

  switch (family) {
    case 'keyboard': {
      press(5300, 3);
      for (let i = 0; i < turns + (friction ? 3 : 1); i++) {
        const t = 5530 + i * timing + jitter();
        const loop = friction || (i < 3 && random() > 0.45);
        const kind = !friction && i % 3 === 1 ? 'tabBackward' : 'tabForward';
        key(t, kind);
        focus(t + 25, loop ? i % 2 + 20 : 23 + i, kind, 9 + idShift);
      }
      if (!friction && random() > 0.25) {
        key(7900 - offset, 'escape', { inWidget: true });
        key(7950 - offset, 'widgetClosesAfterEscape');
      }
      break;
    }
    case 'intent': {
      for (let i = 0; i < turns; i++) {
        const t = 6100 + i * timing + jitter();
        key(t, friction ? 'enterSubmit' : 'enterNewline', { repeat: i > 0 && random() < 0.2 });
        if (friction) invalid(t + 35, 41, 12);
        else edit(t + 35, 41, 'insertions');
      }
      if (!friction && random() > 0.4) {
        key(7700, 'enterSubmit');
        record(7760, 'form-submit');
      }
      break;
    }
    case 'edits': {
      if (run % 3 === 0 && !friction) {
        press(5400, 19, { formId: 12, submit: true });
        press(5670, 38, { formId: 12, field: true });
      }
      invalid(5600, 38, 12);
      for (let i = 0; i < turns + 1; i++) {
        const t = 5720 + i * (timing + 35) + jitter();
        edit(t, 38, ['pastes', 'undo', 'redo', 'composing', 'replacements', 'autofills'][(personId + run + i) % 6]);
        if (random() > 0.6) edit(t + 75, 38, 'compositionEnds');
        if (friction) invalid(t + 140, 38, 12);
      }
      press(7700, 19, { formId: 12, submit: true });
      if (friction) invalid(7800, 38, 12);
      else {
        record(7780, 'form-submit', { formId: 12 });
        response(7840, 'ui-change', run % 3 === 0 ? 87 : 19);
      }
      break;
    }
    case 'navigation': {
      const kind = run % 4 === 0 ? 'document' : run % 2 ? 'route' : 'section';
      record(5200, 'navigation', { kind, id: 1, initial: true });
      const count = 2 + (friction ? 4 : 0) + (random() > 0.45 ? 1 : 0);
      for (let i = 0; i < count; i++) {
        const t = 5430 + i * timing + jitter();
        const destination = i % 2 === 0 ? 2 : 1;
        if (kind !== 'document' || i === count - 1) press(t, 14 + destination, { controlledIds: [20 + idShift] });
        record(t + 52, 'navigation', { kind, id: destination });
        if (!friction && run % 3 !== 0 && (i === count - 1 || random() > 0.55)) response(t + 96, 'ui-change', 20);
      }
      if (!friction && run % 3 !== 0 && random() > 0.45) record(7740, 'progress', { kind: 'field-change', id: 58 });
      if (!friction && run % 3 === 0 && kind !== 'document') {
        press(7670, 16);
        record(7720, 'navigation', { kind, id: 1 });
      }
      break;
    }
    case 'pointer': {
      for (let i = 0; i < turns; i++) {
        const t = 5880 + i * timing + jitter();
        const dx = -40 - Math.floor(random() * 60);
        const moved = !friction && (i !== 0 || random() > 0.4);
        record(t, 'drag', { startedAt: t + offset + variation - 110, dx, dy: 4 + random() * 12, pointerType: device,
          cancelled: moved && device === 'touch' && random() > 0.5, scrollId: 28, scrollDx: moved ? Math.abs(dx) : 0 });
        if (moved) record(t + 28, 'scroll', { id: 28, x: (i + 1) * 80, y: 0, dx: 80 });
      }
      if (random() > 0.5) press(7640, 11);
      break;
    }
    case 'response': {
      for (let i = 0; i < turns; i++) press(6460 + i * timing + jitter(), 16, { controlledIds: [83 + idShift] });
      response(6830, 'loading-start', friction ? 90 : 83);
      if (random() > 0.5) response(7510, 'ui-change', 92);
      if (friction && random() > 0.35) response(7800, 'loading-end', 90);
      break;
    }
    case 'ordinary': {
      if (run % 3 === 0) {
        key(7010, 'widgetArrows');
        key(7360, 'widgetArrows', { repeat: true });
        press(7470, 18);
      }
      if (run % 3 !== 2) {
        edit(7580, 75, 'composing');
        edit(7760, 75, 'composing');
        edit(7860, 75, 'compositionEnds');
        edit(7900 - offset, 75, 'unclassified');
      } else {
        for (let i = 0; i < turns; i++) {
          press(5860 + i * timing, 18 + i);
          edit(7210 + i * 100, 75, i % 2 ? 'replacements' : 'autofills');
        }
      }
      if (random() > 0.35) press(8000 - offset, 44, { pointerType: devices[(devices.indexOf(device) + 1) % devices.length] });
      break;
    }
    default: throw new Error('Unknown interaction family ' + family);
  }

  const observation = now + 90 * Math.floor(random() * 4);
  return { events: events.filter((event) => event.t <= observation).sort((a, b) => a.t - b.t), now: observation, baseline: person.baseline };
}

export function legacyScenario(label, personId, seed) {
  const person = profile(personId * 173);
  return { ...scenario(label, person, seed, { variant: seed % 4 === 0 ? 'challenge' : 'standard' }), baseline: person.baseline };
}
