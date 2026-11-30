import { overlayNodes } from './overlay.js';
import { controlKey, coveringElement, createPageContext, stateOf, visibleRect } from './page-context.js';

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
  const documentId = crypto.randomUUID();
  let revision = 0;
  let currentRoute = location.href;
  let paintPending = false;
  let checkedScrollY = 0;
  let observer;
  const pageContext = createPageContext(
    (node) => host?.contains(node),
    (node) => getListItemMeta(node)?.index ?? null
  );

  let clickTimer = null;
  let scrollTimer = null;

  function ensureOverlay() {
    if (host && document.documentElement.contains(host)) {
      return;
    }

    host = document.createElement('div');
    host.id = HOST_ID;
    host.dataset.frictionIgnore = '';
    host.style.cssText =
      'position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 2147483647;';

    shadow = host.attachShadow({ mode: 'open' });
    shadow.append(...overlayNodes());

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
      wrongBtn: shadow.getElementById('wrongBtn'),
      confirmBtn: shadow.getElementById('confirmBtn'),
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

    elements.wrongBtn.addEventListener('click', () => {
      if (!currentGuidance?.target) return;
      const rejected = controlKey(currentGuidance.target);
      requestAnalysis('wrong-target', { rejected, feedback: 'The user rejected the previous control.' });
    });

    elements.confirmBtn.addEventListener('click', () => complete());

    elements.stopBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'STOP_GUIDANCE' });
      clearOverlay();
    });
  }

  function clearTimers() {
    clearTimeout(clickTimer);
    clearTimeout(scrollTimer);
    clickTimer = null;
    scrollTimer = null;
  }

  function clearOverlay() {
    isActive = false;
    isCompleted = false;
    currentGuidance = null;
    revision++;
    observer?.disconnect();
    observer = undefined;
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

  function requestAnalysis(trigger, details = {}) {
    if (!isActive || isCompleted) return;
    revision++;
    showLoading();
    void chrome.runtime.sendMessage({ type: 'REQUEST_ANALYSIS', trigger, ...details }).catch(() => {});
  }

  function observe() {
    if (observer) return;
    observer = new MutationObserver((records) => {
      if (records.some(({ target }) => target !== host && !host?.contains(target))) schedulePaint();
    });
    observer.observe(document.body ?? document.documentElement, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ['aria-expanded', 'aria-selected', 'aria-pressed', 'aria-hidden', 'hidden', 'open', 'is-expanded', 'disabled', 'class', 'style']
    });
  }

  function schedulePaint() {
    if (!isActive || paintPending || isCompleted) return;
    paintPending = true;
    requestAnimationFrame(() => {
      paintPending = false;
      if (!isActive || isCompleted) return;
      if (location.href !== currentRoute) {
        currentRoute = location.href;
        requestAnalysis('navigation', { feedback: 'The page changed.' });
        return;
      }
      paintCue();
    });
  }

  function paintCue() {
    if (!currentGuidance) return;
    const { target, action, scroll_direction } = currentGuidance;
    if (!target) {
      if (action === 'scroll') showScrollVisual(scroll_direction, '');
      return;
    }
    const node = pageContext.locate(target);
    const rect = visibleRect(node, false);
    if (!rect || stateOf(node).disabled) {
      hideTargetBox();
      hideScrollVisual();
      elements.hudStatus.textContent = 'Target moved or is no longer available · Re-analyze';
      return;
    }
    const onscreenHeight = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
    if (!visibleRect(node) || onscreenHeight < rect.height * 0.8) {
      hideTargetBox();
      showScrollVisual(rect.top < 0 ? 'up' : 'down', target.label);
      elements.hudStatus.textContent = 'Scroll to find "' + target.label + '"';
      return;
    }
    hideScrollVisual();
    const covering = coveringElement(node, rect);
    if (covering) {
      hideTargetBox();
      const direction = scrollAroundChrome(covering);
      if (direction) {
        showScrollVisual(direction, target.label);
        elements.hudStatus.textContent = 'Scroll to uncover "' + target.label + '"';
        return;
      }
      elements.hudStatus.textContent = 'Target is covered · Close the overlay or re-analyze';
      return;
    }
    showTargetBox(rect.top, rect.left, rect.width, rect.height, target.label);
    elements.hudStatus.textContent = currentGuidance.instruction || `Click "${target.label}"`;
  }

  function scrollAroundChrome(covering) {
    for (let node = covering; node && node !== document.body; node = node.parentElement) {
      if (!['fixed', 'sticky'].includes(getComputedStyle(node).position)) continue;
      const bounds = node.getBoundingClientRect();
      if (bounds.width < innerWidth * 0.4 || bounds.height > innerHeight * 0.25) return null;
      if (bounds.top <= 2) return window.scrollY > 0 ? 'up' : null;
      if (bounds.bottom >= innerHeight - 2) return 'down';
    }
    return null;
  }

  function showLoading(stepCount = 0) {
    ensureOverlay();
    isActive = true;
    isCompleted = false;
    currentGuidance = null;
    host.style.visibility = 'visible';
    elements.hud.style.display = 'block';
    elements.statusDot.className = 'dot loading';
    elements.hudStatus.textContent = stepCount ? `Step ${stepCount + 1} · Checking page…` : 'Checking page…';
    elements.hudReason.style.display = 'none';
    elements.doneBadge.style.display = 'none';
    elements.wrongBtn.hidden = true;
    elements.confirmBtn.hidden = true;
    hideTargetBox();
    hideScrollVisual();
    observe();
  }

  function complete() {
    isCompleted = true;
    currentGuidance = null;
    elements.statusDot.className = 'dot done';
    elements.hudStatus.textContent = 'Goal complete';
    elements.doneBadge.style.display = 'flex';
    elements.confirmBtn.hidden = true;
    elements.wrongBtn.hidden = true;
    hideTargetBox();
    hideScrollVisual();
    observer?.disconnect();
    observer = undefined;
  }

  function renderGuidance(guidance) {
    ensureOverlay();
    isActive = true;
    currentGuidance = guidance;
    host.style.visibility = 'visible';
    elements.hud.style.display = 'block';
    elements.statusDot.className = 'dot';
    elements.hudReason.textContent = guidance.reason;
    elements.hudReason.style.display = 'none';
    elements.doneBadge.style.display = 'none';
    elements.wrongBtn.hidden = !guidance.target;
    elements.confirmBtn.hidden = true;
    elements.hudStatus.textContent = guidance.instruction || 'Waiting for the page.';
    checkedScrollY = window.scrollY;
    hideTargetBox();
    hideScrollVisual();
    if (guidance.action === 'done') {
      if (pageContext.hasVisibleLabel(guidance.expected.label)) complete();
      else {
        elements.hudStatus.textContent = 'Does this complete your goal?';
        elements.confirmBtn.hidden = false;
      }
      return;
    }
    observe();
    paintCue();
  }

  function expectedChange(cue, previous, node) {
    const state = stateOf(pageContext.locate(cue.target) ?? node);
    switch (cue.expected.kind) {
      case 'expanded': return state.expanded === 'true' && previous.state.expanded !== 'true';
      case 'activated': return (state.selected === 'true' && previous.state.selected !== 'true')
        || (state.checked === 'true' && previous.state.checked !== 'true');
      case 'appears': return !previous.outcomeVisible && pageContext.hasVisibleLabel(cue.expected.label);
      case 'navigated': return location.href !== previous.url;
      default: return false;
    }
  }

  function verifyClick(cue, node, previous) {
    const stepRevision = ++revision;
    const start = performance.now();
    const verify = () => {
      if (!isActive || revision !== stepRevision) return;
      const opened = pageContext.visibleDialogs().find((title) => {
        const phrase = title.toLowerCase();
        const label = cue.target.label.toLowerCase();
        return !previous.dialogs.includes(title) && (phrase.includes(label) || label.includes(phrase));
      });
      const expanded = stateOf(node).expanded === 'true' && previous.state.expanded !== 'true';
      const focused = node === document.activeElement && node.matches('input,textarea,[contenteditable=true]');
      const verified = Boolean(opened || expanded || focused || expectedChange(cue, previous, node));
      if (!verified && cue.expected.kind !== 'none' && performance.now() - start < 1150) {
        clickTimer = setTimeout(verify, 140);
        return;
      }
      requestAnalysis('result', {
        verified,
        feedback: verified
          ? (opened ? `The dialog "${opened}" opened.` : expanded ? `"${cue.target.label}" expanded.`
            : focused ? `The "${cue.target.label}" field received focus.`
              : `Clicked "${cue.target.label}"; observed ${cue.expected.kind}${cue.expected.label ? ': ' + cue.expected.label : ''}.`)
          : `Clicked "${cue.target.label}"; the expected change was not verified. Check the current page before advancing.`
      });
    };
    clearTimeout(clickTimer);
    clickTimer = setTimeout(verify, 100);
  }

  function showError(message) {
    showLoading();
    elements.statusDot.className = 'dot error';
    elements.hudStatus.textContent = 'Guidance paused';
    elements.hudReason.textContent = message;
    elements.hudReason.style.display = 'block';
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    switch (message?.type) {
      case 'PING': respond({ ok: true }); return false;
      case 'COLLECT_CONTEXT': {
        const context = pageContext.collect(message.includeOrdinals);
        respond({ ...context, documentId, revision, url: location.href, site: location.hostname });
        return false;
      }
      case 'PREPARE_SCREENSHOT':
        if (host) host.style.visibility = 'hidden';
        requestAnimationFrame(() => requestAnimationFrame(() => respond({ ok: true })));
        return true;
      case 'SHOW_LOADING': showLoading(message.stepCount); break;
      case 'SHOW_ERROR': showError(message.message || 'Analysis failed.'); break;
      case 'RENDER_GUIDANCE':
        if (message.documentId !== documentId || message.revision !== revision) {
          respond({ ok: false });
          return false;
        }
        renderGuidance(message.guidance);
        break;
      case 'CLEAR_OVERLAY': clearOverlay(); break;
      default: return false;
    }
    respond({ ok: true });
    return false;
  });

  window.addEventListener('click', (event) => {
    if (!isActive || isCompleted || event.composedPath().includes(host)) return;
    const cue = currentGuidance;
    const node = pageContext.locate(cue?.target);
    if (node && (event.composedPath().includes(node) || node.contains(event.target))) {
      verifyClick(cue, node, {
        url: location.href, state: stateOf(node), outcomeVisible: pageContext.hasVisibleLabel(cue.expected.label),
        dialogs: pageContext.visibleDialogs()
      });
    } else if (!cue && event.target.closest?.('button,a[href],summary,[role=button],[role=tab]')) {
      requestAnalysis('interaction', { feedback: 'The user took a page action while the answer was pending.' });
    }
  }, true);
  document.addEventListener('scroll', (event) => {
    if (!isActive || isCompleted || (event.target instanceof Node && host?.contains(event.target))) return;
    schedulePaint();
    // A known target is tracked locally. Search again only after meaningful scrolling without a handle.
    if (currentGuidance?.action !== 'scroll' || currentGuidance.target || Math.abs(window.scrollY - checkedScrollY) < 260) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => requestAnalysis('scroll'), 230);
  }, { passive: true, capture: true });
  window.addEventListener('resize', schedulePaint);
  document.addEventListener('transitionend', schedulePaint, true);
  window.addEventListener('popstate', schedulePaint);
  window.addEventListener('yt-navigate-finish', schedulePaint);
})();
