const css = `
  :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none }
  canvas { position: fixed; inset: 0; width: 100%; height: 100% }
  #trace { position: fixed; max-width: calc(100vw - 16px); font: 700 11px/1.45 ui-monospace,monospace; color: #f8fafc }
  #score,#blocked { display: table; padding: 4px 8px; background: #111827; border: 1px solid #64748b }
  #blocked { margin-top: 3px; background: #8a2620; border-color: #fb7166; max-width: 220px; overflow-wrap: anywhere }
  #trace[data-high] #score::before { background: #ff6b57; box-shadow: 0 0 8px #ff6b57 }
  #score::before { content: ''; display: inline-block; width: 7px; height: 7px; margin-right: 7px; background: #8c9ba9 }
  [hidden] { display: none !important }
`;

export function createFrictionOverlay() {
  const host = document.createElement('div');
  host.setAttribute('data-friction-ignore', '');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = css;
  const canvas = document.createElement('canvas');
  const trace = document.createElement('div');
  trace.id = 'trace';
  const score = document.createElement('span');
  score.id = 'score';
  const blocked = document.createElement('span');
  blocked.id = 'blocked';
  blocked.hidden = true;
  trace.append(score, blocked);
  shadow.append(style, canvas, trace);
  (document.body ?? document.documentElement).append(host);
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const events = new AbortController();
  const options = { capture: true, passive: true, signal: events.signal };
  const marks = [];
  const sparks = [];
  let point = { x: 24, y: 96 };
  let lastPress;
  let lastBurst = -Infinity;
  let previousHigh = false;
  let current = 0;
  let frame = 0;
  let scale = 1;

  function resize() {
    scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * scale);
    canvas.height = Math.round(innerHeight * scale);
    ctx?.setTransform(scale, 0, 0, scale, 0, 0);
    requestPaint();
  }

  function requestPaint() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(paint);
  }

  function paint(time) {
    frame = 0;
    trace.style.left = Math.max(8, Math.min(point.x + 22, innerWidth - trace.offsetWidth - 8)) + 'px';
    trace.style.top = Math.max(8, Math.min(point.y - trace.offsetHeight - 17, innerHeight - trace.offsetHeight - 8)) + 'px';
    if (!ctx) return;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (reduced.matches) { marks.length = 0; sparks.length = 0; return; }
    while (marks.length && time - marks[0].at > 450) marks.shift();
    while (sparks.length && time - sparks[0].at > 680) sparks.shift();
    ctx.lineWidth = 1;
    let prior = point;
    for (const mark of marks.slice().reverse()) {
      const opacity = Math.max(0, 1 - (time - mark.at) / 450);
      ctx.strokeStyle = `rgba(37,49,66,${0.6 * opacity})`;
      ctx.beginPath();
      ctx.moveTo(prior.x, prior.y);
      ctx.lineTo(mark.x, mark.y);
      ctx.stroke();
      ctx.strokeRect(mark.x - 3, mark.y - 3, 6, 6);
      prior = mark;
    }
    for (const spark of sparks) {
      const age = Math.max(0, time - spark.at) / 680;
      const travel = 1 - (1 - age) ** 2;
      const x = spark.x + spark.dx * travel;
      const y = spark.y + spark.dy * travel + age * age * 16;
      ctx.strokeStyle = ctx.fillStyle = `rgba(237,65,52,${1 - age})`;
      if (spark.hollow) ctx.strokeRect(x, y, spark.size, spark.size);
      else ctx.fillRect(x, y, spark.size, spark.size);
    }
    if (marks.length || sparks.length) requestPaint();
  }

  function move(event) {
    if (!event.isTrusted || event.composedPath().some((node) => node.hasAttribute?.('data-friction-ignore'))) return;
    if (!reduced.matches && Math.hypot(point.x - event.clientX, point.y - event.clientY) >= 14) {
      marks.push({ ...point, at: performance.now() });
      if (marks.length > 9) marks.shift();
    }
    point = { x: event.clientX, y: event.clientY };
    requestPaint();
  }

  function press(event) {
    if (!event.isTrusted || event.composedPath().some((node) => node.hasAttribute?.('data-friction-ignore'))) return;
    lastPress = { node: event.target.closest?.(':disabled,[aria-disabled=true]'), at: performance.now() };
  }

  function render(reading) {
    current = reading.score;
    const high = !reading.decisionPaused && reading.mood !== 'away' && current >= 0.65;
    const label = reading.decisionPaused ? 'WAITING FOR PAGE' : reading.mood === 'away' ? 'INACTIVE'
      : high ? 'FRICTION HIGH' : 'FRICTION LOW';
    score.textContent = label + ' · ' + current.toFixed(2);
    trace.toggleAttribute('data-high', high);
    const now = performance.now();
    const focused = now - (lastPress?.at ?? -Infinity) < 1900 ? lastPress.node : null;
    blocked.hidden = !(high && focused?.isConnected);
    if (!blocked.hidden) blocked.textContent = 'Disabled control';
    if (high && (!previousHigh || (focused && now - lastBurst > 900)) && !reduced.matches) {
      const rect = focused?.getBoundingClientRect();
      const x = rect ? rect.left + rect.width / 2 : point.x;
      const y = rect ? rect.top + rect.height / 2 : point.y;
      lastBurst = now;
      for (let i = 0; i < 24; i++) {
        const angle = i * 2.399963;
        const radius = 20 + (i * 29 % 64);
        sparks.push({ x, y, dx: Math.cos(angle) * radius, dy: Math.sin(angle) * radius,
          at: now, size: 2 + i % 6, hollow: i % 3 === 0 });
      }
    }
    previousHigh = high;
    requestPaint();
  }

  window.addEventListener('pointermove', move, options);
  window.addEventListener('pointerdown', press, options);
  window.addEventListener('resize', resize, options);
  window.addEventListener('pagehide', () => events.abort(), options);
  render({ score: 0 });
  resize();
  return { render, dispose() { events.abort(); cancelAnimationFrame(frame); host.remove(); } };
}
