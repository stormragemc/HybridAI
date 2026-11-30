// The overlay is built from static nodes so pages that require TrustedHTML still work.
const stylesheet = `
        :host {
          all: initial;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        * {
          box-sizing: border-box;
        }
        .layer {
          position: fixed;
          inset: 0;
          pointer-events: none;
        }
        .highlight-box {
          position: fixed;
          display: none;
          border: 3px solid #6ee7c2;
          border-radius: 12px;
          background: rgba(96, 165, 250, 0.06);
          box-shadow:
            0 0 0 9999px rgba(2, 6, 23, 0.50),
            0 0 0 4px rgba(71, 217, 170, 0.32),
            0 0 26px rgba(71, 217, 170, 0.55);
          pointer-events: none;
        }
        .highlight-box::after {
          content: "";
          position: absolute;
          inset: -9px;
          border: 2px solid rgba(110, 231, 194, 0.62);
          border-radius: 16px;

          pointer-events: none;
        }
        @keyframes gemini-ring {
          0% {
            transform: scale(0.96);
            opacity: 0.95;
          }
          100% {
            transform: scale(1.12);
            opacity: 0;
          }
        }
        .pointer-arrow {
          position: fixed;
          display: none;
          flex-direction: column;
          align-items: center;
          gap: 4px;
          pointer-events: none;
          transform: translateX(-50%);
          z-index: 2;
        }
        .pointer-arrow.below {
          flex-direction: column-reverse;

        }
        .pointer-arrow.below svg {
          transform: rotate(180deg);
        }
        @keyframes gemini-point-down {
          0%, 100% { transform: translate(-50%, 0); }
          50% { transform: translate(-50%, 6px); }
        }
        @keyframes gemini-point-up {
          0%, 100% { transform: translate(-50%, 0); }
          50% { transform: translate(-50%, -6px); }
        }
        .pointer-tag {
          background: #f8fafc;
          color: #11253a;
          font-size: 12px;
          font-weight: 700;
          line-height: 1;
          padding: 6px 11px;
          border-radius: 999px;
          white-space: nowrap;
          box-shadow: 0 6px 18px rgba(37, 99, 235, 0.5);
          border: 1px solid rgba(255, 255, 255, 0.25);
        }
        .field-bubble {
          position: fixed;
          z-index: 3;
          width: max-content;
          max-width: min(290px, calc(100vw - 20px));
          padding: 11px 14px;
          border-radius: 12px;
          border: 1px solid #d5e3f4;
          background: #f6fbff;
          color: #132a41;
          font: 600 14px/1.4 system-ui, sans-serif;
          box-shadow: 0 10px 30px #0f304042;
          pointer-events: none;
          overflow-wrap: anywhere;
        }
        .field-bubble[hidden] { display: none }
        .field-bubble::after {
          content: '';
          position: absolute;
          left: var(--tail);
          bottom: -6px;
          width: 11px;
          height: 11px;
          background: inherit;
          border: solid #d5e3f4;
          border-width: 0 1px 1px 0;
          transform: translateX(-50%) rotate(45deg);
        }
        .field-bubble[data-below]::after {
          top: -6px;
          bottom: auto;
          transform: translateX(-50%) rotate(225deg);
        }
        .field-bubble-label { display: block; color: #31598c; margin-bottom: 3px; font-size: 11px }
        .scroll-edge-glow {
          position: fixed;
          left: 0;
          right: 0;
          height: 92px;
          display: none;
          pointer-events: none;
        }
        .scroll-edge-glow.up {
          top: 0;
          background: linear-gradient(to bottom, rgba(59, 130, 246, 0.34), transparent);
        }
        .scroll-edge-glow.down {
          bottom: 0;
          background: linear-gradient(to top, rgba(124, 58, 237, 0.34), transparent);
        }
        .scroll-indicator {
          position: fixed;
          left: 50%;
          transform: translateX(-50%);
          display: none;
          flex-direction: column;
          align-items: center;
          gap: 4px;
          pointer-events: none;
        }
        .scroll-indicator.up {
          top: 16px;
        }
        .scroll-indicator.down {
          bottom: 18px;
          flex-direction: column-reverse;
        }
        .chevrons {
          display: flex;
          flex-direction: column;
          align-items: center;
          line-height: 0;
        }
        .scroll-indicator.down .chevrons {
          transform: rotate(180deg);
        }
        .chevrons svg {
          width: 28px;
          height: 14px;
          margin: -2px 0;
          animation: gemini-chevron 1.1s ease-in-out infinite;
        }
        .chevrons svg:nth-child(2) {
          animation-delay: 0.16s;
        }
        .chevrons svg:nth-child(3) {
          animation-delay: 0.32s;
        }
        @keyframes gemini-chevron {
          0%, 100% { opacity: 0.25; }
          50% { opacity: 1; }
        }
        .scroll-tag {
          background: rgba(15, 23, 42, 0.88);
          color: #f8fafc;
          border: 1px solid rgba(96, 165, 250, 0.45);
          padding: 5px 12px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 700;
          white-space: nowrap;
          box-shadow: 0 8px 20px rgba(0, 0, 0, 0.4);
          backdrop-filter: blur(8px);
        }
        .done-badge {
          position: fixed;
          top: 20px;
          left: 50%;
          transform: translateX(-50%);
          display: none;
          align-items: center;
          gap: 7px;
          background: rgba(6, 78, 59, 0.92);
          color: #ecfdf5;
          border: 1px solid rgba(52, 211, 153, 0.65);
          padding: 8px 16px;
          border-radius: 999px;
          font-size: 13px;
          font-weight: 700;
          box-shadow: 0 10px 28px rgba(16, 185, 129, 0.35);
          backdrop-filter: blur(10px);
          pointer-events: none;
        }
        .hud {
          position: fixed;
          right: 18px;
          bottom: 18px;
          max-width: min(360px, calc(100vw - 36px));
          background: rgba(15, 23, 42, 0.9);
          color: #f1f5f9;
          border: 1px solid rgba(148, 163, 184, 0.28);
          border-radius: 14px;
          padding: 8px 10px;
          box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
          backdrop-filter: blur(12px);
          pointer-events: auto;
          display: none;
        }
        .hud-row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px 10px;
        }
        .hud-message {
          display: flex;
          flex: 1 1 auto;
          align-items: center;
          gap: 8px;
          min-width: 0;
        }
        .dot {
          width: 9px;
          height: 9px;
          border-radius: 50%;
          background: #60a5fa;
          flex-shrink: 0;
        }
        .dot.loading {
          background: #a78bfa;
          animation: gemini-blink 0.9s ease-in-out infinite;
        }
        .dot.done {
          background: #34d399;
        }
        .dot.error {
          background: #f87171;
        }
        @keyframes gemini-blink {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.3; }
        }
        .hud-status {
          font-size: 12px;
          font-weight: 600;
          color: #e2e8f0;
          line-height: 1.35;
          overflow-wrap: anywhere;
          max-width: 210px;
        }
        .hud-actions {
          display: flex;
          flex-wrap: wrap;
          justify-content: flex-end;
          align-items: center;
          gap: 5px;
          min-width: 0;
          margin-left: auto;
        }
        .icon-btn {
          border: none;
          border-radius: 8px;
          width: 26px;
          min-height: 28px;
          display: inline-flex;
          flex: 0 0 auto;
          align-items: center;
          justify-content: center;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          background: rgba(51, 65, 85, 0.85);
          color: #e2e8f0;
          transition: background 120ms ease, opacity 120ms ease;
        }
        .icon-btn.text-btn {
          width: auto;
          padding: 0 8px;
          white-space: nowrap;
          font-size: 11px;
        }
        .icon-btn:focus-visible {
          outline: 2px solid #93c5fd;
          outline-offset: 1px;
        }
        .icon-btn:hover {
          background: rgba(71, 85, 105, 0.95);
        }
        .icon-btn.stop {
          background: rgba(239, 68, 68, 0.2);
          color: #fca5a5;
        }
        .icon-btn.stop:hover {
          background: rgba(239, 68, 68, 0.35);
        }
        .hud-reason {
          font-size: 11.5px;
          line-height: 1.4;
          color: #cbd5e1;
          background: rgba(30, 41, 59, 0.8);
          border-radius: 8px;
          padding: 7px 9px;
          margin-top: 8px;
          display: none;
        }
        [hidden] { display: none !important; }
        .help-offer {
          position: fixed; right: 24px; bottom: 24px; width: 296px;
          max-width: calc(100vw - 32px); background: #f8fafc; color: #14263a;
          pointer-events: auto; border: 1px solid #d6e2ec; border-radius: 18px;
          padding: 16px; box-shadow: 0 12px 35px #10213533; font-size: 13px;
        }
        .help-offer:focus-within { outline: 2px solid #63b6ff; outline-offset: 2px; }
        .offer-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .offer-title { color: #14263a; font-size: 16px; font-weight: 750; }
        .offer-text { margin: 8px 0 14px; line-height: 1.4; color: #425770; }
        .offer-actions { display: flex; gap: 8px; }
        .offer-button, .offer-close {
          border: 0; cursor: pointer; font: inherit; font-weight: 650; border-radius: 10px;
          padding: 8px 12px; background: #e6eef7; color: #18314d;
        }
        .offer-button.primary { background: #165fd5; color: #fff; }
        .offer-close { padding: 3px 7px; }
        @media (prefers-reduced-motion: reduce) {
          *, *::before, *::after { animation: none !important; transition: none !important; }
        }
      `;

function node(tag, attrs = {}, ...children) {
  const element = ['svg', 'path'].includes(tag)
    ? document.createElementNS('http://www.w3.org/2000/svg', tag)
    : document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  element.append(...children);
  return element;
}

const div = (id, classes, ...children) => node('div', { ...(id && { id }), class: classes }, ...children);
const button = (id, label, title, className = 'icon-btn') =>
  node('button', { id, type: 'button', class: className, ...(title && { title }) }, label);

export function overlayNodes() {
  const arrow = node('svg', { width: 26, height: 22, viewBox: '0 0 26 22' },
    node('path', { d: 'M13 20L3 7H9.5V2H16.5V7H23L13 20Z', fill: '#60A5FA', stroke: '#FFFFFF', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  const chevrons = ['#93C5FD', '#60A5FA', '#A78BFA'].map((stroke) => node('svg', { viewBox: '0 0 28 14', fill: 'none' },
    node('path', { d: 'M4 11L14 3L24 11', stroke, 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })));
  const tick = node('svg', { width: 16, height: 16, viewBox: '0 0 20 20', fill: 'none' },
    node('path', { d: 'M4 10.5L8 14.5L16 6', stroke: '#34D399', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  const wrong = button('wrongBtn', 'Wrong target', null, 'icon-btn text-btn');
  const confirm = button('confirmBtn', 'Confirm done', null, 'icon-btn text-btn');
  wrong.hidden = true;
  confirm.hidden = true;
  return [node('style', {}, stylesheet), div(null, 'layer',
    node('section', { id: 'helpOffer', class: 'help-offer', hidden: '', 'aria-labelledby': 'offerTitle' },
      div(null, 'offer-top', div('offerTitle', 'offer-title', 'Need help?'), button('closeOffer', '×', 'Dismiss help offer', 'offer-close')),
      node('div', { id: 'offerText', class: 'offer-text', role: 'status' }),
      div(null, 'offer-actions', button('acceptOffer', 'Show me', null, 'offer-button primary'),
        button('dismissOffer', 'Not now', null, 'offer-button'))),
    div('highlightBox', 'highlight-box'),
    node('aside', { id: 'fieldBubble', class: 'field-bubble', hidden: '', 'aria-live': 'polite' },
      node('span', { class: 'field-bubble-label' }, '✦ Firelens'), div('fieldBubbleText', 'field-bubble-text')),
    div('pointerArrow', 'pointer-arrow', div('pointerTag', 'pointer-tag'), arrow),
    div('scrollEdgeGlow', 'scroll-edge-glow'),
    div('scrollIndicator', 'scroll-indicator', div(null, 'chevrons', ...chevrons), div('scrollTag', 'scroll-tag')),
    div('doneBadge', 'done-badge', tick, node('span', {}, 'Done')),
    div('hud', 'hud',
      div(null, 'hud-row',
        div(null, 'hud-message', node('span', { class: 'dot', id: 'statusDot', 'aria-hidden': 'true' }),
          node('span', { class: 'hud-status', id: 'hudStatus' }, 'Ready')),
        div(null, 'hud-actions', button('infoBtn', '?', 'Toggle details'), wrong, confirm,
          button('reanalyzeBtn', '↻', 'Re-analyze'), button('stopBtn', '✕', 'Stop', 'icon-btn stop'))),
      div('hudReason', 'hud-reason'))
  )];
}
