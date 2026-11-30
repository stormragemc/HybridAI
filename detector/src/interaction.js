export const INTERACTION_VERSION = 2;
export const INTERACTION_WINDOW_MS = 8000;
export const INTERACTION_FIELDS = Object.freeze({
  keyboard: ['tabForward', 'tabBackward', 'widgetArrows', 'focusRevisits', 'dialogTabReturns'],
  keyIntent: ['enterNewline', 'enterSubmit', 'enterActivate', 'escape', 'escapeInWidget', 'widgetClosesAfterEscape', 'heldKeys', 'formSubmits'],
  edits: ['insertions', 'deletions', 'pastes', 'undo', 'redo', 'composing', 'compositionEnds', 'replacements',
    'autofills', 'unclassified', 'withoutRecentKey', 'afterValidation', 'submittedAfterCorrection', 'rejectedAfterCorrection'],
  navigation: ['routeChanges', 'sectionChanges', 'revisits', 'backtracks'],
  pointer: ['mousePresses', 'touchPresses', 'penPresses', 'drags', 'mouseDrags', 'touchDrags', 'penDrags', 'horizontalDrags', 'horizontalDragsWithScroll', 'horizontalDragsWithoutScroll', 'horizontalScrolls']
});

const INPUT_KINDS = Object.freeze({
  insertFromPaste: 'pastes',
  insertFromPasteAsQuotation: 'pastes',
  historyUndo: 'undo',
  historyRedo: 'redo',
  insertCompositionText: 'composing',
  deleteCompositionText: 'composing',
  insertFromComposition: 'composing',
  insertReplacementText: 'replacements'
});

export function classifyInput(inputType, composing) {
  if (composing) return 'composing';
  if (Object.hasOwn(INPUT_KINDS, inputType)) return INPUT_KINDS[inputType];
  if (typeof inputType !== 'string' || !inputType) return 'unclassified';
  if (inputType.startsWith('delete')) return 'deletions';
  if (inputType.startsWith('insert')) return 'insertions';
  return 'unclassified';
}

export function emptyInteraction() {
  return Object.fromEntries(Object.entries(INTERACTION_FIELDS).map(([group, keys]) =>
    [group, Object.fromEntries(keys.map((key) => [key, 0]))]));
}

export function sanitizeInteraction(input) {
  if (!input || typeof input !== 'object') return null;
  const clean = emptyInteraction();
  for (const [group, counters] of Object.entries(clean)) {
    for (const key of Object.keys(counters)) {
      const value = input[group]?.[key];
      counters[key] = Number.isInteger(value) && value >= 0 ? Math.min(value, 4096) : 0;
    }
  }
  return clean;
}

function navigationSignals(events, counters) {
  const previous = new Map();
  for (const event of events) {
    if (!['route', 'section', 'document'].includes(event.kind)) continue;
    const track = previous.get(event.kind) ?? { seen: new Set(), trail: [] };
    if (track.trail.at(-1) === event.id) continue;
    if (!event.initial) {
      if (event.kind === 'section') counters.sectionChanges++;
      else counters.routeChanges++;
      if (track.seen.has(event.id)) counters.revisits++;
      if (track.trail.at(-2) === event.id) counters.backtracks++;
    }
    track.seen.add(event.id);
    track.trail.push(event.id);
    previous.set(event.kind, track);
  }
}

function keyboardSignals(events, counters) {
  const seen = new Set();
  const dialogVisits = new Map();
  let direction;
  let previous;
  for (const event of events) {
    if (event.type === 'navigation') {
      seen.clear();
      dialogVisits.clear();
      previous = undefined;
      direction = undefined;
    }
    if (event.type !== 'focus' || !event.navigation || !event.id || previous === event.id) continue;
    if (seen.has(event.id)) counters.focusRevisits++;
    seen.add(event.id);
    previous = event.id;
    if (!event.dialogId || !event.navigation.startsWith('tab') || direction !== event.navigation) dialogVisits.clear();
    direction = event.navigation;
    if (event.dialogId && direction.startsWith('tab')) {
      const controls = dialogVisits.get(event.dialogId) ?? new Set();
      if (controls.has(event.id) && controls.size > 1) counters.dialogTabReturns++;
      controls.add(event.id);
      dialogVisits.set(event.dialogId, controls);
    }
  }
}

export function summarizeInteractions(history, now) {
  const summary = emptyInteraction();
  const events = history.filter((event) => event.t >= now - INTERACTION_WINDOW_MS && event.t <= now);
  const validation = new Map();
  const correctedForms = new Set();
  const lastScroll = new Map();
  const horizontal = [];
  for (const event of events) {
    if (event.type === 'key-action') {
      if (event.repeat) summary.keyIntent.heldKeys++;
      if (Object.hasOwn(summary.keyboard, event.kind)) summary.keyboard[event.kind]++;
      if (event.kind !== 'heldKeys' && Object.hasOwn(summary.keyIntent, event.kind)) summary.keyIntent[event.kind]++;
      if (event.kind === 'escape' && event.inWidget) summary.keyIntent.escapeInWidget++;
    } else if (event.type === 'form-submit') {
      summary.keyIntent.formSubmits++;
      if (correctedForms.delete(event.formId)) summary.edits.submittedAfterCorrection++;
    } else if (event.type === 'invalid') {
      validation.set(event.id, event.formId);
      if (correctedForms.delete(event.formId)) summary.edits.rejectedAfterCorrection++;
    } else if (event.type === 'input-edit') {
      if (Object.hasOwn(summary.edits, event.kind) && event.kind !== 'afterValidation') summary.edits[event.kind]++;
      if (event.withoutRecentKey) summary.edits.withoutRecentKey++;
      if (event.kind !== 'compositionEnds' && validation.has(event.id)) {
        summary.edits.afterValidation++;
        const formId = validation.get(event.id);
        if (formId) correctedForms.add(formId);
        validation.delete(event.id);
      }
    } else if (event.type === 'press') {
      const key = event.pointerType + 'Presses';
      if (Object.hasOwn(summary.pointer, key)) summary.pointer[key]++;
    } else if (event.type === 'scroll') {
      if (!Number.isFinite(event.x)) continue;
      const delta = Number.isFinite(event.dx) ? event.dx : event.x - (lastScroll.get(event.id) ?? event.x);
      lastScroll.set(event.id, event.x);
      if (Math.abs(delta) >= 1) {
        summary.pointer.horizontalScrolls++;
        horizontal.push(event);
      }
    } else if (event.type === 'drag') {
      summary.pointer.drags++;
      const key = event.pointerType + 'Drags';
      if (Object.hasOwn(summary.pointer, key)) summary.pointer[key]++;
      if (Math.abs(event.dx) > Math.abs(event.dy)) summary.pointer.horizontalDrags++;
    }
  }
  for (const drag of events) {
    if (drag.type !== 'drag' || Math.abs(drag.dx) <= Math.abs(drag.dy)) continue;
    const moved = drag.scrollDx >= 2 || horizontal.some((scroll) =>
      drag.scrollId && scroll.id === drag.scrollId && scroll.t >= drag.startedAt && scroll.t <= drag.t + 350);
    if (moved) summary.pointer.horizontalDragsWithScroll++;
    else if (drag.scrollId && !drag.cancelled && now >= drag.t + 350) summary.pointer.horizontalDragsWithoutScroll++;
  }
  keyboardSignals(events, summary.keyboard);
  navigationSignals(events.filter((event) => event.type === 'navigation'), summary.navigation);
  return summary;
}

export function waitingAfterCorrection(events, now) {
  const latest = events.findLast((event) => event.type === 'form-submit' && event.formId > 0 && event.t <= now);
  if (!latest || now - latest.t > 1500) return false;
  const relatedInvalid = events.findLast((event) =>
    event.type === 'invalid' && event.formId === latest.formId && event.t <= now);
  return Boolean(relatedInvalid && relatedInvalid.t <= latest.t && latest.t - relatedInvalid.t <= INTERACTION_WINDOW_MS
    && events.some((event) => event.type === 'input-edit' && event.id === relatedInvalid.id
      && event.kind !== 'compositionEnds' && event.t >= relatedInvalid.t && event.t <= latest.t));
}

export function summarizeDocumentVisits(markers) {
  const visits = markers.filter((marker) => marker.type === 'document' && Number.isInteger(marker.routeId));
  const counters = { routeChanges: 0, sectionChanges: 0, revisits: 0, backtracks: 0 };
  navigationSignals(visits.map((visit, index) => ({ kind: 'route', id: visit.routeId, initial: index === 0 })), counters);
  return counters;
}
