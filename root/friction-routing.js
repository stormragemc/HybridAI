export const CUE_WINDOW_MS = 12_000;
export const RECOVERY_WINDOW_MS = 9_000;
export const RECOVERY_OFFER_MS = 35_000;

export function createFrictionGate() {
  let since = null;
  let emitted = false;
  return ({ score, decisionPaused, mood }, now) => {
    if (decisionPaused || mood === 'away' || score < 0.65) {
      since = null;
      if (score < 0.35) emitted = false;
      return false;
    }
    since ??= now;
    if (emitted || now - since < 500) return false;
    emitted = true;
    return true;
  };
}

export function chooseFrictionRoute({ mode, sensitive, allowVisual }) {
  if (sensitive) return 'local';
  if (allowVisual) return 'visual';
  return mode === 'adaptive' ? 'cloud' : 'local';
}
