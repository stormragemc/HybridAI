export const HISTORY_MS = 60_000;
export const WINDOW_MS = 8_000;
export const FEATURE_NAMES = Object.freeze([
  'pointerSpeed', 'peakSpeed', 'movingFraction', 'sharpTurns', 'directionChanges',
  'straightness', 'shortDetour', 'acceleration', 'idleFraction', 'longestPause',
  'presses', 'largestPressCluster', 'pressClusters', 'deadPresses', 'misleadingPresses',
  'disabledPresses', 'nearMisses', 'sameControlMax', 'waitingSeconds', 'secondsSincePress',
  'scrollSpeed', 'scrollReversals', 'upwardScrollFraction', 'editingKeys', 'deleteFraction',
  'deleteBurst', 'invalidEvents', 'invalidSameField', 'stepAge', 'uiResponses', 'focusChanges',
  'relativeSpeed', 'relativePresses', 'unproductiveControls', 'secondsSinceProgress',
  'relativeActivity', 'relativeTurns', 'shake', 'orbit', 'orbitShare', 'revisits',
  'distinctStops', 'repeatAttempts'
]);

export const DEFAULT_BASELINE = Object.freeze({ speed: 700, presses: 1.5, activity: 0.22, turns: 3 });

const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
export const clamp01 = (value) => Math.min(1, Math.max(0, value));
const scale = (value, low, high) => clamp01((value - low) / (high - low));
const select = (events, type) => events.filter((event) => event.type === type);
const age = (event, now, limit) => event ? Math.min(limit, (now - event.t) / 1000) : limit;
const sameSpot = (a, b) => a.id === b.id && distance(a, b) <= 36;

function windowOf(events, now, duration) {
  return events.filter((event) => event.t >= now - duration && event.t <= now);
}

function segments(points) {
  const result = [];
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1];
    const point = points[i];
    const dt = point.t - previous.t;
    if (dt > 0 && dt <= 180 && !point.dragging && !previous.dragging) {
      const length = distance(previous, point);
      result.push({
        t: point.t, dt, length, speed: length * 1000 / dt,
        angle: Math.atan2(point.y - previous.y, point.x - previous.x)
      });
    }
  }
  return result;
}

function angleDifference(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

function pathStats(points, duration) {
  const parts = segments(points);
  const speeds = parts.map(({ speed }) => speed).sort((a, b) => a - b);
  let sharp = 0;
  let turns = 0;
  let acceleration = 0;
  for (let i = 1; i < parts.length; i++) {
    const previous = parts[i - 1];
    const part = parts[i];
    if (part.t - previous.t > 180 || part.length < 2 || previous.length < 2) continue;
    const change = Math.abs(angleDifference(previous.angle, part.angle));
    if (change >= Math.PI / 2) turns++;
    if (change >= 2 * Math.PI / 3 && part.speed > 400) sharp++;
    acceleration += Math.abs(part.speed - previous.speed) / part.dt;
  }
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const active = parts.reduce((sum, part) => sum + part.dt, 0);
  const displacement = points.length >= 2 ? distance(points[0], points.at(-1)) : 0;
  return {
    speed: length * 1000 / duration,
    peak: speeds[Math.floor((speeds.length - 1) * 0.9)] ?? 0,
    activity: clamp01(active / duration),
    turns,
    sharp,
    straight: length ? clamp01(displacement / length) : 0,
    detour: length ? Math.min(20, length / Math.max(1, displacement)) : 0,
    acceleration: Math.log1p(acceleration / Math.max(1, parts.length))
  };
}

function orbitScore(points) {
  if (points.length < 8) return 0;
  const center = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
  center.x /= points.length;
  center.y /= points.length;
  const radii = points.map((point) => distance(point, center));
  const radius = radii.reduce((sum, value) => sum + value, 0) / radii.length;
  if (radius < 8 || radius > 100) return 0;
  let net = 0;
  let traveled = 0;
  for (let i = 1; i < points.length; i++) {
    const first = points[i - 1];
    const second = points[i];
    if (second.t - first.t > 180 || Math.min(radii[i], radii[i - 1]) < radius * 0.25) continue;
    const turn = angleDifference(Math.atan2(first.y - center.y, first.x - center.x),
      Math.atan2(second.y - center.y, second.x - center.x));
    if (Math.abs(turn) > Math.PI / 2) continue;
    net += turn;
    traveled += Math.abs(turn);
  }
  const consistency = traveled ? Math.abs(net) / traveled : 0;
  return scale(Math.abs(net) / (2 * Math.PI), 0.75, 1.6) * consistency;
}

function pressClusters(presses) {
  let largest = 0;
  let groups = 0;
  for (let i = 0; i < presses.length; i++) {
    const anchor = presses[i];
    let count = 1;
    for (let j = i + 1; j < presses.length && presses[j].t - anchor.t <= 1000; j++) {
      if (sameSpot(anchor, presses[j])) count++;
    }
    largest = Math.max(largest, count);
    if (count >= (anchor.selectedText ? 4 : 3)) groups++;
  }
  return { largest, groups };
}

function hasResponse(event) {
  return event.type === 'progress' || event.type === 'response' || event.type === 'invalid';
}

const LOADING_GRACE_MS = 8000;

function relevantTo(change, press) {
  if (!change.kind) return hasResponse(change);
  if (press.id > 0 && (change.id === press.id || press.interactive && change.ancestors?.includes(press.id))) return true;
  if (press.controlledIds?.some((id) => change.id === id || change.ancestors?.includes(id))) return true;
  if ((change.kind === 'loading-start' || change.kind === 'loading-end') && press.formId > 0 && press.formId === change.id) return true;
  return change.kind === 'validation' && press.submit && press.formId > 0 && press.formId === change.formId;
}

function acknowledges(change, press) {
  if (!change.kind) return true;
  if (change.kind === 'availability') return press.disabled && change.enabled && change.id === press.id;
  return ['ui-change', 'loading-end', 'field-change'].includes(change.kind);
}

function responseChanges(events) {
  return events.filter(hasResponse).flatMap((event) =>
    event.responses ? event.responses.map((response) => ({ ...response, t: event.t })) : [event]);
}

function loadingFor(changes, press, now) {
  const pending = new Set();
  for (const change of changes) {
    if ((change.kind !== 'loading-start' && change.kind !== 'loading-end') || !relevantTo(change, press)) continue;
    if (change.kind === 'loading-start' && now - change.t < LOADING_GRACE_MS) pending.add(change.id);
    if (change.kind === 'loading-end') pending.delete(change.id);
  }
  return pending.size > 0;
}

function responseSummary(changes, press, now) {
  const summary = { state: press ? 'no-response' : 'none', loadingStarts: 0, loadingEnds: 0, validation: 0, relatedChanges: 0, unrelatedChanges: 0 };
  if (!press) return summary;
  for (const change of changes) {
    if (!change.kind || change.t < press.t) continue;
    if (!relevantTo(change, press)) {
      summary.unrelatedChanges++;
      continue;
    }
    if (change.kind === 'loading-start') {
      summary.loadingStarts++;
    } else if (change.kind === 'loading-end') {
      summary.loadingEnds++;
      summary.state = 'loading-ended';
    } else if (change.kind === 'validation') {
      summary.validation++;
      summary.state = 'validation';
    } else if (acknowledges(change, press)) {
      summary.relatedChanges++;
      summary.state = 'changed';
    }
  }
  if (loadingFor(changes, press, now)) summary.state = 'loading';
  return summary;
}

export function fastSignals(events, now, baseline = DEFAULT_BASELINE) {
  const recent = windowOf(events, now, 2000);
  const points = select(recent, 'move').filter((point) => !point.dragging);
  const orbit = Math.max(...[800, 1200, 1600, 2000].map((ms) => orbitScore(windowOf(points, now, ms))));
  const shakePath = windowOf(points, now, 1000);
  const shakeMotion = pathStats(shakePath, 1000);
  const speedFloor = Math.min(550, Math.max(280, baseline.speed * 0.45));
  const shake = scale(shakeMotion.sharp, 2, 7) * scale(shakeMotion.speed, speedFloor, speedFloor + 400) * (1 - orbit);
  const presses = select(recent, 'press');
  const latest = presses.at(-1);
  const responseWindow = windowOf(events, now, WINDOW_MS);
  const changes = responseChanges(responseWindow);
  const pageResponse = responseSummary(changes, latest ?? responseWindow.findLast((event) => event.type === 'press'), now);
  const attempts = windowOf(presses, now, 1000);
  const unresponded = attempts.filter((attempt) => !loadingFor(changes, attempt, now)
    && !changes.some((change) => change.t >= attempt.t && relevantTo(change, attempt) && acknowledges(change, attempt)));
  const sameCount = latest ? unresponded.filter((event) => sameSpot(latest, event)).length : 0;
  const deadCount = unresponded.filter((event) => !event.interactive).length;
  const required = unresponded.some((event) => event.selectedText) ? 4 : 3;
  const count = Math.max(sameCount, deadCount);
  const rage = count < required ? 0 : Math.min(1, 0.55 + (count - required) * 0.23);
  const disabledCount = latest?.disabled && !loadingFor(changes, latest, now)
    && !changes.some((change) => change.t >= latest.t && relevantTo(change, latest)
      && (change.type === 'progress' || change.kind === 'availability' && acknowledges(change, latest)))
    ? windowOf(presses, now, 1500).filter((press) => press.disabled && sameSpot(press, latest)).length : 0;
  const disabled = disabledCount >= 2 ? 0.9 : disabledCount === 1 ? 0.6 : 0;
  const scores = { disabled, rage, shake, orbit };
  let score = 0;
  let kind = null;
  for (const [name, value] of Object.entries(scores)) {
    if (value > score) {
      score = value;
      kind = name;
    }
  }
  return { score, kind, scores, pageResponse };
}

function scrollStats(events) {
  const positions = new Map();
  const legs = new Map();
  let distanceTotal = 0;
  let upward = 0;
  let reversals = 0;
  for (const event of events) {
    const previous = positions.get(event.id);
    positions.set(event.id, event.y);
    if (previous === undefined || previous === event.y) continue;
    const delta = event.y - previous;
    const amount = Math.abs(delta);
    const direction = Math.sign(delta);
    distanceTotal += amount;
    if (direction < 0) upward += amount;
    const leg = legs.get(event.id) ?? { direction, distance: 0, lastLongDirection: 0 };
    if (leg.direction !== direction) {
      leg.direction = direction;
      leg.distance = 0;
    }
    leg.distance += amount;
    if (leg.distance >= 120 && leg.lastLongDirection !== direction) {
      if (leg.lastLongDirection) reversals++;
      leg.lastLongDirection = direction;
    }
    legs.set(event.id, leg);
  }
  return { distanceTotal, reversals, upwardShare: distanceTotal ? upward / distanceTotal : 0 };
}

function locationStats(events, now) {
  const points = select(windowOf(events, now, 15_000), 'move');
  const stops = [];
  let anchor = points[0];
  let notified = false;
  let revisits = 0;
  for (const point of points) {
    if (distance(anchor, point) > 18) {
      anchor = point;
      notified = false;
    }
    if (notified || point.t - anchor.t < 320) continue;
    notified = true;
    const existing = stops.find((stop) => distance(point, stop) < 55);
    if (!existing) {
      stops.push({ ...point });
    } else if (anchor.t - existing.t > 700) {
      const intervening = points.some((sample) => sample.t > existing.t && sample.t < anchor.t && distance(sample, point) > 100);
      const pressed = events.some((event) => event.type === 'press' && event.t > existing.t
        && event.t <= point.t && distance(event, point) <= 36);
      if (intervening && !pressed) revisits++;
      existing.t = point.t;
    }
  }
  return { revisits, stops: stops.length };
}

export function extractFeatures(events, now, baseline = DEFAULT_BASELINE, fast = fastSignals(events, now, baseline)) {
  const recent = windowOf(events, now, WINDOW_MS);
  const long = windowOf(events, now, 30_000);
  const points = select(recent, 'move');
  const motion = pathStats(points, WINDOW_MS);
  const presses = select(recent, 'press').filter((event) => !event.selectedText || event.interactive);
  const clusters = pressClusters(presses);
  const pressesPerControl = new Map();
  for (const press of presses) pressesPerControl.set(press.id, (pressesPerControl.get(press.id) ?? 0) + 1);
  const scroll = scrollStats(select(recent, 'scroll'));
  const keys = select(recent, 'edit');
  const invalid = select(long, 'invalid');
  const invalidCounts = new Map();
  for (const event of invalid) invalidCounts.set(event.id, (invalidCounts.get(event.id) ?? 0) + 1);
  const scopes = select(events, 'step');
  const step = scopes.at(-1);
  const progress = long.findLast((event) => event.type === 'progress' || event.type === 'step');
  const explored = new Set(select(windowOf(long, now, Math.min(30_000, (now - (progress?.t ?? -Infinity)))), 'press')
    .filter((event) => event.interactive && !event.disabled && !event.field).map((event) => event.id));
  const gaps = [now - WINDOW_MS, ...recent.filter((event) => ['move', 'press', 'edit', 'scroll', 'focus'].includes(event.type))
    .map((event) => event.t), now].slice(1).map((time, i, all) => time - (i ? all[i - 1] : now - WINDOW_MS));
  const dead = presses.filter((event) => !event.interactive && now - event.t >= 300
    && !recent.some((after) => after.t > event.t && after.t <= event.t + 300 && hasResponse(after)));
  const latest = presses.at(-1);
  const waiting = latest?.interactive && !latest.disabled && !latest.field
    && !long.some((after) => after.t > latest.t && hasResponse(after)) ? age(latest, now, 10) : 0;
  const short = windowOf(recent, now, 2000);
  const deleted = keys.filter((event) => event.kind === 'delete');
  const locations = locationStats(events, now);
  const retry = new Map();
  const edited = new Set();
  for (const event of windowOf(events, now, HISTORY_MS)) {
    if (event.type === 'step') {
      retry.clear();
      edited.clear();
    } else if (event.type === 'edit' && event.kind !== 'submit') {
      edited.add(event.id);
    } else if ((event.type === 'edit' && event.kind === 'submit') || (event.type === 'press' && event.interactive && !event.field)) {
      const submit = event.type === 'edit' ? 'enter' : event.id;
      for (const field of edited) {
        const pair = field + '/' + submit;
        retry.set(pair, (retry.get(pair) ?? 0) + 1);
      }
      edited.clear();
    }
  }
  const orbitHistory = [0, 1000, 2000, 3000, 4000, 5000, 6000]
    .filter((offset) => orbitScore(windowOf(points, now - offset, 2000)) >= 0.5).length / 7;
  const features = [
    motion.speed, motion.peak, motion.activity, motion.sharp, motion.turns,
    motion.straight, pathStats(select(short, 'move'), 2000).detour, motion.acceleration,
    clamp01(gaps.reduce((sum, ms) => sum + Math.max(0, ms - 1000), 0) / WINDOW_MS),
    Math.max(0, ...gaps) / 1000,
    presses.length, clusters.largest, clusters.groups, dead.length, dead.filter((event) => event.pointerCursor).length,
    presses.filter((event) => event.disabled).length, dead.filter((event) => event.near <= 18).length,
    Math.max(0, ...pressesPerControl.values()),
    waiting, age(latest, now, 30),
    scroll.distanceTotal / 8, scroll.reversals, scroll.upwardShare, keys.length,
    keys.length ? deleted.length / keys.length : 0, select(short, 'edit').filter((event) => event.kind === 'delete').length,
    invalid.length, Math.max(0, ...invalidCounts.values()), age(step, now, 600),
    recent.filter(hasResponse).length, select(recent, 'focus').length,
    motion.peak ? motion.peak / Math.max(1, baseline.speed) : 1,
    (presses.length + 1) / (baseline.presses + 1), explored.size, age(progress, now, 30),
    (motion.activity + 0.05) / (baseline.activity + 0.05), (motion.turns + 1) / (baseline.turns + 1),
    fast.scores.shake, fast.scores.orbit, orbitHistory, locations.revisits, locations.stops,
    Math.max(0, Math.max(0, ...retry.values()) - 1)
  ];
  return features;
}

export function updateBaseline(baseline, features) {
  if (features[8] > 0.55 || features[2] < 0.05) return;
  for (const [field, index] of [['speed', 1], ['presses', 10], ['activity', 2], ['turns', 4]]) {
    baseline[field] += (features[index] - baseline[field]) * 0.015;
  }
}
