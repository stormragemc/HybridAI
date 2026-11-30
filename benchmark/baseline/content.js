(() => {
  if (window.__geminiVisualGuideLoaded) return;
  window.__geminiVisualGuideLoaded = true;

  const HOST_ID = 'gemini-visual-guide-host';

  let host = null;
  let shadow = null;
  let elements = null;

  let isActive = false;
  let isCompleted = false;
  let currentGuidance = null;
  let captureScrollY = 0;

  let clickTimer = null;
  let scrollTimer = null;
  let navTimer = null;

  function ensureOverlay() {
    if (host && document.documentElement.contains(host)) {
      return;
    }

    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText =
      'position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 2147483647;';

    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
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
          border: 3px solid #60a5fa;
          border-radius: 12px;
          background: rgba(96, 165, 250, 0.06);
          box-shadow:
            0 0 0 9999px rgba(2, 6, 23, 0.50),
            0 0 0 4px rgba(96, 165, 250, 0.35),
            0 0 26px rgba(96, 165, 250, 0.75);
          pointer-events: none;
          transition: top 100ms ease, left 100ms ease, width 100ms ease, height 100ms ease;
        }
        .highlight-box::after {
          content: "";
          position: absolute;
          inset: -9px;
          border: 2px solid rgba(167, 139, 250, 0.85);
          border-radius: 16px;
          animation: gemini-ring 1.5s ease-out infinite;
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
        .pointer-arrow.above {
          animation: gemini-point-down 1s ease-in-out infinite;
        }
        .pointer-arrow.below {
          flex-direction: column-reverse;
          animation: gemini-point-up 1s ease-in-out infinite;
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
          background: linear-gradient(135deg, #2563eb, #7c3aed);
          color: #ffffff;
          font-size: 12px;
          font-weight: 700;
          line-height: 1;
          padding: 6px 11px;
          border-radius: 999px;
          white-space: nowrap;
          box-shadow: 0 6px 18px rgba(37, 99, 235, 0.5);
          border: 1px solid rgba(255, 255, 255, 0.25);
        }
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
          align-items: center;
          gap: 8px;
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
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 210px;
        }
        .hud-actions {
          display: flex;
          align-items: center;
          gap: 5px;
          margin-left: auto;
        }
        .icon-btn {
          border: none;
          border-radius: 8px;
          width: 26px;
          height: 26px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          background: rgba(51, 65, 85, 0.85);
          color: #e2e8f0;
          transition: background 120ms ease, opacity 120ms ease;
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
      </style>
      <div class="layer">
        <div class="highlight-box" id="highlightBox"></div>
        <div class="pointer-arrow" id="pointerArrow">
          <div class="pointer-tag" id="pointerTag"></div>
          <svg width="26" height="22" viewBox="0 0 26 22" fill="none">
            <path d="M13 20L3 7H9.5V2H16.5V7H23L13 20Z" fill="#60A5FA" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>
          </svg>
        </div>
        <div class="scroll-edge-glow" id="scrollEdgeGlow"></div>
        <div class="scroll-indicator" id="scrollIndicator">
          <div class="chevrons">
            <svg viewBox="0 0 28 14" fill="none"><path d="M4 11L14 3L24 11" stroke="#93C5FD" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <svg viewBox="0 0 28 14" fill="none"><path d="M4 11L14 3L24 11" stroke="#60A5FA" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <svg viewBox="0 0 28 14" fill="none"><path d="M4 11L14 3L24 11" stroke="#A78BFA" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </div>
          <div class="scroll-tag" id="scrollTag"></div>
        </div>
        <div class="done-badge" id="doneBadge">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none">
            <path d="M4 10.5L8 14.5L16 6" stroke="#34D399" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>Done</span>
        </div>
        <div class="hud" id="hud">
          <div class="hud-row">
            <span class="dot" id="statusDot"></span>
            <span class="hud-status" id="hudStatus">Ready</span>
            <div class="hud-actions">
              <button class="icon-btn" id="infoBtn" type="button" title="Toggle details">?</button>
              <button class="icon-btn" id="reanalyzeBtn" type="button" title="Re-analyze">↻</button>
              <button class="icon-btn stop" id="stopBtn" type="button" title="Stop">✕</button>
            </div>
          </div>
          <div class="hud-reason" id="hudReason"></div>
        </div>
      </div>
    `;

    document.documentElement.appendChild(host);

    elements = {
      highlightBox: shadow.getElementById('highlightBox'),
      pointerArrow: shadow.getElementById('pointerArrow'),
      pointerTag: shadow.getElementById('pointerTag'),
      scrollEdgeGlow: shadow.getElementById('scrollEdgeGlow'),
      scrollIndicator: shadow.getElementById('scrollIndicator'),
      scrollTag: shadow.getElementById('scrollTag'),
      doneBadge: shadow.getElementById('doneBadge'),
      hud: shadow.getElementById('hud'),
      statusDot: shadow.getElementById('statusDot'),
      hudStatus: shadow.getElementById('hudStatus'),
      hudReason: shadow.getElementById('hudReason'),
      infoBtn: shadow.getElementById('infoBtn'),
      reanalyzeBtn: shadow.getElementById('reanalyzeBtn'),
      stopBtn: shadow.getElementById('stopBtn')
    };

    elements.infoBtn.addEventListener('click', () => {
      if (!elements.hudReason.textContent) return;
      const isShown = elements.hudReason.style.display === 'block';
      elements.hudReason.style.display = isShown ? 'none' : 'block';
    });

    elements.reanalyzeBtn.addEventListener('click', () => {
      if (!isActive) return;
      isCompleted = false;
      requestAnalysis('manual');
    });

    elements.stopBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'STOP_GUIDANCE' });
      clearOverlay();
    });
  }

  function clearTimers() {
    clearTimeout(clickTimer);
    clearTimeout(scrollTimer);
    clearTimeout(navTimer);
    clickTimer = null;
    scrollTimer = null;
    navTimer = null;
  }

  function clearOverlay() {
    isActive = false;
    isCompleted = false;
    currentGuidance = null;
    clearTimers();
    if (host && host.parentNode) {
      host.parentNode.removeChild(host);
    }
    host = null;
    shadow = null;
    elements = null;
  }

  function isListCandidate(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName;
    return (
      tag.includes('-') ||
      tag === 'LI' ||
      tag === 'TR' ||
      tag === 'ARTICLE' ||
      el.getAttribute('role') === 'listitem'
    );
  }

  function getListItemMeta(el) {
    let cur = el;
    for (let depth = 0; depth < 12 && cur; depth++) {
      const parent = cur.parentElement;
      if (parent && isListCandidate(cur)) {
        const tag = cur.tagName;
        let sameTagCount = 0;
        let index = 0;
        for (const child of parent.children) {
          if (child.tagName === tag) {
            sameTagCount += 1;
            if (child === cur) {
              index = sameTagCount;
            }
          }
        }
        if (sameTagCount >= 5 && index > 0) {
          return {
            listName: tag.toLowerCase(),
            index,
            total: sameTagCount
          };
        }
      }
      cur = parent;
    }
    return null;
  }

  function collectListSummaries() {
    const vh = window.innerHeight || 720;
    const seenParents = new Set();
    const summaries = [];

    const candidates = document.querySelectorAll('li, tr, article, [role="listitem"], [id], ytd-comment-thread-renderer');
    // Generic scan: also check any element whose parent has >=5 same-tag children via visible items
    const allItems = new Set(candidates);
    for (const el of document.querySelectorAll('button, a, [role="button"]')) {
      if (host && host.contains(el)) continue;
      let cur = el;
      for (let d = 0; d < 10 && cur; d++) {
        if (isListCandidate(cur)) {
          allItems.add(cur);
          break;
        }
        cur = cur.parentElement;
      }
    }

    for (const item of allItems) {
      const parent = item.parentElement;
      if (!parent || (host && host.contains(parent))) continue;
      const keyTag = item.tagName;
      if (seenParents.has(parent)) continue;
      if (!isListCandidate(item)) continue;

      const siblings = [];
      for (const child of parent.children) {
        if (child.tagName === keyTag) siblings.push(child);
      }
      if (siblings.length < 5) continue;
      seenParents.add(parent);

      let visibleFrom = null;
      let visibleTo = null;
      for (let i = 0; i < siblings.length; i++) {
        const rect = siblings[i].getBoundingClientRect();
        if (rect.height <= 0 || rect.width <= 0) continue;
        if (rect.bottom > 0 && rect.top < vh) {
          if (visibleFrom === null) visibleFrom = i + 1;
          visibleTo = i + 1;
        }
      }

      const firstRect = siblings[0].getBoundingClientRect();
      const lastRect = siblings[siblings.length - 1].getBoundingClientRect();
      let position = 'IN_VIEW';
      if (visibleFrom === null) {
        if (lastRect.bottom <= 0) position = 'ABOVE';
        else if (firstRect.top >= vh) position = 'BELOW';
        else position = 'OFFSCREEN';
      }

      summaries.push({
        listName: keyTag.toLowerCase(),
        total: siblings.length,
        visibleFrom,
        visibleTo,
        position
      });
    }

    summaries.sort((a, b) => {
      if (a.position === 'IN_VIEW' && b.position !== 'IN_VIEW') return -1;
      if (b.position === 'IN_VIEW' && a.position !== 'IN_VIEW') return 1;
      return b.total - a.total;
    });

    return summaries.slice(0, 4);
  }

  function collectVisibleElements() {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const candidates = document.querySelectorAll(
      'button, a, [role="button"], tp-yt-paper-button, input[type="button"], input[type="submit"], summary, [tabindex="0"]'
    );

    const items = [];
    const seen = [];

    for (const el of candidates) {
      if (host && host.contains(el)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 16 || rect.height < 14) continue;
      if (rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw) continue;

      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity) <= 0.05
      ) {
        continue;
      }

      const label = (
        el.innerText ||
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60);

      if (!label) continue;

      const listMeta = getListItemMeta(el);
      const dedupeLabel = listMeta ? `${label}#${listMeta.index}` : label;

      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const isDuplicate = seen.some(
        (s) => s.label === dedupeLabel && Math.abs(s.cx - cx) < 12 && Math.abs(s.cy - cy) < 12
      );
      if (isDuplicate) continue;

      seen.push({ label: dedupeLabel, cx, cy });

      const clamp = (v) => Math.max(0, Math.min(1000, Math.round(v)));
      const ymin = clamp((rect.top / vh) * 1000);
      const xmin = clamp((rect.left / vw) * 1000);
      const ymax = clamp((rect.bottom / vh) * 1000);
      const xmax = clamp((rect.right / vw) * 1000);
      if (ymax <= ymin || xmax <= xmin) continue;

      items.push({
        label,
        itemIndex: listMeta ? listMeta.index : null,
        box: [ymin, xmin, ymax, xmax]
      });
    }

    items.sort((a, b) => a.box[0] - b.box[0] || a.box[1] - b.box[1]);

    return items.slice(0, 90).map((item, idx) => ({
      id: idx + 1,
      label: item.label,
      itemIndex: item.itemIndex,
      box: item.box
    }));
  }

  function collectOffscreenButtons() {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const candidates = document.querySelectorAll(
      'button, [role="button"], tp-yt-paper-button, summary, input[type="button"], input[type="submit"]'
    );

    const above = [];
    const below = [];
    const seen = new Set();

    for (const el of candidates) {
      if (host && host.contains(el)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 16 || rect.height < 14) continue;
      if (rect.right <= 0 || rect.left >= vw) continue;
      if (rect.bottom > 0 && rect.top < vh) continue;

      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity) <= 0.05
      ) {
        continue;
      }

      const label = (
        el.innerText ||
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60);

      if (!label) continue;

      const direction = rect.bottom <= 0 ? 'ABOVE' : 'BELOW';
      const key = `${direction}:${label}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const distance =
        direction === 'ABOVE' ? Math.round(-rect.bottom) : Math.round(rect.top - vh);

      if (direction === 'ABOVE') {
        above.push({ direction, distance, label });
      } else {
        below.push({ direction, distance, label });
      }
    }

    above.sort((a, b) => a.distance - b.distance);
    below.sort((a, b) => a.distance - b.distance);
    return [...above.slice(0, 12), ...below.slice(0, 12)];
  }

  function findLargestListSiblings() {
    const vh = window.innerHeight || 720;
    const seenParents = new Set();
    let best = null;

    for (const el of document.querySelectorAll('button, a, [role="button"], li, tr, article, [role="listitem"]')) {
      if (host && host.contains(el)) continue;
      let cur = el;
      for (let d = 0; d < 10 && cur; d++) {
        const parent = cur.parentElement;
        if (parent && isListCandidate(cur) && !seenParents.has(parent)) {
          seenParents.add(parent);
          const tag = cur.tagName;
          const siblings = [];
          for (const child of parent.children) {
            if (child.tagName === tag) siblings.push(child);
          }
          if (siblings.length >= 5) {
            const inView = siblings.some((s) => {
              const r = s.getBoundingClientRect();
              return r.height > 0 && r.bottom > 0 && r.top < vh;
            });
            const score = (inView ? 100000 : 0) + siblings.length;
            if (!best || score > best.score) {
              best = { siblings, score };
            }
          }
          break;
        }
        cur = cur.parentElement;
      }
    }
    return best ? best.siblings : [];
  }

  function findLiveScrollTarget(targetLabel, targetItemIndex) {
    const needle = (targetLabel || '').trim().toLowerCase();

    if (targetItemIndex > 0) {
      const siblings = findLargestListSiblings();
      if (!siblings.length) return null;
      if (siblings.length < targetItemIndex) {
        return { kind: 'need_more', loaded: siblings.length, el: null, rect: null };
      }

      const itemEl = siblings[targetItemIndex - 1];
      let targetEl = itemEl;
      if (needle.length >= 2) {
        const buttons = itemEl.querySelectorAll('button, a, [role="button"], tp-yt-paper-button');
        for (const btn of buttons) {
          const r = btn.getBoundingClientRect();
          if (r.width < 12 || r.height < 12) continue;
          const t = (
            btn.innerText ||
            btn.getAttribute('aria-label') ||
            btn.getAttribute('title') ||
            ''
          )
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
          if (t === needle || t.includes(needle)) {
            targetEl = btn;
            break;
          }
        }
      }
      return { kind: 'exact', loaded: siblings.length, el: targetEl, rect: targetEl.getBoundingClientRect() };
    }

    if (needle.length < 3) return null;
    const candidates = document.querySelectorAll(
      'button, a, [role="button"], tp-yt-paper-button, summary'
    );

    let bestMatch = null;
    for (const el of candidates) {
      if (host && host.contains(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 16 || rect.height < 14 || rect.height > 140 || rect.width > 500) continue;

      const style = window.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity) <= 0.05
      ) {
        continue;
      }

      const text = (
        el.innerText ||
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

      if (!text) continue;
      if (text === needle) {
        return { kind: 'exact', el, rect };
      }
      if (!bestMatch && text.includes(needle)) {
        bestMatch = { kind: 'exact', el, rect };
      }
    }
    return bestMatch;
  }

  function showTargetBox(top, left, width, height, label) {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;

    elements.highlightBox.style.display = 'block';
    elements.highlightBox.style.top = `${top}px`;
    elements.highlightBox.style.left = `${left}px`;
    elements.highlightBox.style.width = `${width}px`;
    elements.highlightBox.style.height = `${height}px`;

    elements.pointerTag.textContent = label ? `Click "${label}"` : 'Click here';
    elements.pointerArrow.style.display = 'flex';

    const centerX = Math.min(Math.max(70, left + width / 2), vw - 70);
    elements.pointerArrow.style.left = `${centerX}px`;

    if (top > 66) {
      elements.pointerArrow.className = 'pointer-arrow above';
      elements.pointerArrow.style.top = `${top - 58}px`;
    } else {
      elements.pointerArrow.className = 'pointer-arrow below';
      elements.pointerArrow.style.top = `${top + height + 10}px`;
    }
  }

  function hideTargetBox() {
    if (!elements) return;
    elements.highlightBox.style.display = 'none';
    elements.pointerArrow.style.display = 'none';
  }

  function showScrollVisual(direction, label) {
    const dir = direction === 'up' ? 'up' : 'down';
    elements.scrollEdgeGlow.style.display = 'block';
    elements.scrollEdgeGlow.className = `scroll-edge-glow ${dir}`;
    elements.scrollIndicator.style.display = 'flex';
    elements.scrollIndicator.className = `scroll-indicator ${dir}`;
    const base = dir === 'up' ? 'Scroll up' : 'Scroll down';
    elements.scrollTag.textContent = label ? `${base} · ${label}` : base;
  }

  function hideScrollVisual() {
    if (!elements) return;
    elements.scrollEdgeGlow.style.display = 'none';
    elements.scrollIndicator.style.display = 'none';
  }

  function updateLiveScrollTarget() {
    if (!elements || !currentGuidance || currentGuidance.action !== 'scroll') return;
    const targetLabel = currentGuidance.target_label?.trim() || '';
    const targetItemIndex = currentGuidance.target_item_index || -1;
    if (targetItemIndex <= 0 && targetLabel.length < 3) return;

    const match = findLiveScrollTarget(targetLabel, targetItemIndex);
    if (!match) return;

    if (match.kind === 'need_more') {
      hideTargetBox();
      showScrollVisual('down', `${match.loaded} / ${targetItemIndex} loaded`);
      elements.hudStatus.textContent = `Scrolling · ${match.loaded}/${targetItemIndex}`;
      return;
    }

    const vh = window.innerHeight || 720;
    const { rect } = match;
    const displayLabel =
      targetItemIndex > 0
        ? `#${targetItemIndex}${targetLabel ? ` ${targetLabel}` : ''}`
        : targetLabel;

    if (rect.bottom > 10 && rect.top < vh - 10) {
      hideScrollVisual();
      showTargetBox(
        rect.top,
        rect.left,
        Math.max(20, rect.width),
        Math.max(20, rect.height),
        displayLabel
      );
      elements.hudStatus.textContent = `Click "${displayLabel}"`;
    } else if (rect.bottom <= 10) {
      hideTargetBox();
      showScrollVisual('up', displayLabel);
    } else {
      hideTargetBox();
      showScrollVisual('down', displayLabel);
    }
  }

  function getPageContext() {
    const scrollHeight = document.documentElement.scrollHeight;
    return {
      url: location.href,
      title: document.title,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollY: window.scrollY,
      scrollHeight,
      maxScrollY: Math.max(0, scrollHeight - window.innerHeight),
      elements: collectVisibleElements(),
      offscreenButtons: collectOffscreenButtons(),
      lists: collectListSummaries()
    };
  }

  function requestAnalysis(trigger) {
    if (!isActive || isCompleted) return;
    chrome.runtime.sendMessage({
      type: 'REQUEST_ANALYSIS',
      trigger,
      context: getPageContext()
    });
  }

  function positionHighlight() {
    if (!elements || !currentGuidance || currentGuidance.action !== 'click' || !currentGuidance.box_2d) {
      hideTargetBox();
      return;
    }

    const [ymin, xmin, ymax, xmax] = currentGuidance.box_2d;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const scrollOffset = captureScrollY - window.scrollY;

    const top = (ymin / 1000) * vh + scrollOffset;
    const left = (xmin / 1000) * vw;
    const width = Math.max(20, ((xmax - xmin) / 1000) * vw);
    const height = Math.max(20, ((ymax - ymin) / 1000) * vh);

    showTargetBox(top, left, width, height, currentGuidance.target_label || '');
  }

  function showLoading(_trigger, stepCount) {
    ensureOverlay();
    isActive = true;
    host.style.visibility = 'visible';
    elements.hud.style.display = 'block';
    elements.statusDot.className = 'dot loading';
    elements.hudStatus.textContent = `Step ${stepCount + 1} · Scanning...`;
    elements.hudReason.style.display = 'none';
  }

  function renderGuidance(guidance, newCaptureScrollY, stepCount) {
    ensureOverlay();
    isActive = true;
    currentGuidance = guidance;
    captureScrollY = newCaptureScrollY;
    isCompleted = guidance.action === 'done' || guidance.status === 'completed';

    host.style.visibility = 'visible';
    elements.hud.style.display = 'block';
    elements.hudReason.textContent = guidance.reason
      ? `${guidance.instruction} (${guidance.reason})`
      : guidance.instruction;
    elements.hudReason.style.display = 'none';

    if (isCompleted) {
      elements.statusDot.className = 'dot done';
      elements.hudStatus.textContent = 'Goal complete';
      elements.doneBadge.style.display = 'flex';
      hideTargetBox();
      hideScrollVisual();
      return;
    }

    elements.doneBadge.style.display = 'none';
    elements.statusDot.className = 'dot';

    if (guidance.action === 'scroll') {
      hideTargetBox();
      showScrollVisual(guidance.scroll_direction, guidance.target_label || '');
      elements.hudStatus.textContent = `Step ${stepCount} · Scroll ${guidance.scroll_direction || 'page'}`;
      updateLiveScrollTarget();
    } else if (guidance.action === 'click') {
      hideScrollVisual();
      elements.hudStatus.textContent = guidance.target_label
        ? `Step ${stepCount} · ${guidance.target_label}`
        : `Step ${stepCount}`;
      positionHighlight();
    } else {
      hideTargetBox();
      hideScrollVisual();
      elements.hudStatus.textContent = guidance.instruction;
      elements.hudReason.style.display = 'block';
    }
  }

  function showError(message) {
    ensureOverlay();
    isActive = true;
    host.style.visibility = 'visible';
    elements.hud.style.display = 'block';
    elements.statusDot.className = 'dot error';
    elements.hudStatus.textContent = 'Error';
    elements.hudReason.textContent = message;
    elements.hudReason.style.display = 'block';
    elements.doneBadge.style.display = 'none';
    hideTargetBox();
    hideScrollVisual();
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const type = message?.type;

    if (type === 'PING') {
      sendResponse({ ok: true });
      return false;
    }

    if (type === 'PREPARE_CAPTURE') {
      ensureOverlay();
      host.style.visibility = 'hidden';
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          sendResponse(getPageContext());
        });
      });
      return true;
    }

    if (type === 'SHOW_LOADING') {
      showLoading(message.trigger || 'update', message.stepCount || 0);
      sendResponse({ ok: true });
      return false;
    }

    if (type === 'RENDER_GUIDANCE') {
      renderGuidance(message.guidance, message.captureScrollY || 0, message.stepCount || 1);
      sendResponse({ ok: true });
      return false;
    }

    if (type === 'SHOW_ERROR') {
      showError(message.message || 'Analysis failed.');
      sendResponse({ ok: true });
      return false;
    }

    if (type === 'CLEAR_OVERLAY') {
      clearOverlay();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  window.addEventListener(
    'click',
    (event) => {
      if (!isActive || isCompleted) return;
      if (host && (event.target === host || event.composedPath().includes(host))) {
        return;
      }
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => {
        requestAnalysis('click');
      }, 180);
    },
    true
  );

  let scrollRafPending = false;
  let lastScrollRequestAt = 0;
  document.addEventListener(
    'scroll',
    (event) => {
      if (!isActive) return;
      if (host && (event.target === host || (event.target instanceof Node && host.contains(event.target)))) {
        return;
      }
      if (currentGuidance?.action === 'click') {
        positionHighlight();
      } else if (currentGuidance?.action === 'scroll' && !scrollRafPending) {
        scrollRafPending = true;
        requestAnimationFrame(() => {
          scrollRafPending = false;
          updateLiveScrollTarget();
        });
      }
      if (isCompleted) return;

      const isNestedScroll = event.target !== document && event.target !== document.documentElement;
      const movedEnough = isNestedScroll || Math.abs(window.scrollY - captureScrollY) > 100;
      const now = Date.now();
      if (movedEnough && now - lastScrollRequestAt >= 800) {
        lastScrollRequestAt = now;
        requestAnalysis('scroll');
      }

      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        if (isNestedScroll || Math.abs(window.scrollY - captureScrollY) > 100) {
          lastScrollRequestAt = Date.now();
          requestAnalysis('scroll');
        }
      }, 250);
    },
    { passive: true, capture: true }
  );

  window.addEventListener('yt-navigate-finish', () => {
    if (!isActive || isCompleted) return;
    clearTimeout(navTimer);
    navTimer = setTimeout(() => {
      requestAnalysis('navigation');
    }, 450);
  });

  window.addEventListener('resize', () => {
    if (!isActive) return;
    positionHighlight();
  });
})();
