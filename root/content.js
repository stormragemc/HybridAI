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
  let preparedTimer;
  let securityTimer;
  let waitingTimer;
  let waitingScope;
  let checkedProgress = false;
  let offerId;
  let offerKind;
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
      fieldBubble: shadow.getElementById('fieldBubble'),
      fieldBubbleText: shadow.getElementById('fieldBubbleText'),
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
      stopBtn: shadow.getElementById('stopBtn'),
      helpOffer: shadow.getElementById('helpOffer'),
      offerTitle: shadow.getElementById('offerTitle'),
      offerText: shadow.getElementById('offerText'),
      acceptOffer: shadow.getElementById('acceptOffer'),
      dismissOffer: shadow.getElementById('dismissOffer')
    };

    for (const [id, type] of [['acceptOffer', 'ACCEPT_OFFER'], ['dismissOffer', 'DISMISS_OFFER'], ['closeOffer', 'DISMISS_OFFER']]) {
      shadow.getElementById(id).addEventListener('click', (event) => {
        if (!event.isTrusted) return;
        if (type === 'DISMISS_OFFER' || offerKind === 'recovery') {
          if (offerId) void chrome.runtime.sendMessage({ type, offerId }).catch(() => {});
          elements.helpOffer.hidden = true;
          return;
        }
        if (!offerId) return;
        const id = offerId;
        elements.acceptOffer.disabled = true;
        void chrome.runtime.sendMessage({ type, offerId: id }).catch(() => null).then((result) => {
          if (offerId !== id || !elements) return;
          offerId = undefined;
          elements.offerTitle.textContent = 'Continue in Firelens';
          elements.offerText.textContent = result?.panelOpened
            ? 'Enter your goal in the sidebar, then select Start guidance.'
            : 'Click Firelens in the Chrome toolbar, then enter your goal and select Start guidance.';
          elements.acceptOffer.hidden = true;
          elements.dismissOffer.hidden = true;
          shadow.getElementById('closeOffer').focus();
        });
      });
    }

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
    clearTimeout(securityTimer);
    clearTimeout(waitingTimer);
    clearTimeout(preparedTimer);
    waitingScope = null;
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
    checkedProgress = false;
    offerId = undefined;
    pageContext.clear();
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
    elements.fieldBubble.hidden = true;
  }

  function paintFieldBubble(rect, explanation) {
    const { fieldBubble: bubble, fieldBubbleText: copy, pointerArrow } = elements;
    bubble.hidden = false;
    if (copy.textContent !== explanation) copy.textContent = explanation;
    const width = bubble.offsetWidth;
    const height = bubble.offsetHeight;
    const center = Math.min(innerWidth - 8, Math.max(8, rect.left + rect.width / 2));
    const left = Math.max(10, Math.min(center - width / 2, innerWidth - width - 10));
    const top = rect.top - height - 16;
    const below = top < 10;
    if (below && rect.bottom + height + 26 > innerHeight) {
      bubble.hidden = true;
      return;
    }
    pointerArrow.style.display = 'none';
    bubble.toggleAttribute('data-below', below);
    bubble.style.left = left + 'px';
    bubble.style.top = (below ? rect.bottom + 16 : top) + 'px';
    bubble.style.setProperty('--tail', Math.min(width - 10, Math.max(10, center - left)) + 'px');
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
    void chrome.runtime.sendMessage({ type: 'REQUEST_ANALYSIS', trigger, ...details }).catch(() => {});
  }

  function touchesScope(record, scope) {
    return scope && (scope.contains(record.target) || [...record.removedNodes].some((node) => node.contains?.(scope)));
  }

  function observe() {
    if (observer) return;
    observer = new MutationObserver((records) => {
      const changed = records.filter(({ target }) => !host?.contains(target) && target !== host);
      if (!changed.length) return;
      const node = currentGuidance?.target ? pageContext.locate(currentGuidance.target, false) : null;
      const scope = pageContext.region(node);
      const structural = changed.filter(({ type, attributeName }) => type !== 'attributes'
        || !['class', 'style'].includes(attributeName));
      // A bounded queue of dirty regions is refreshed only when the scheduler asks for context.
      for (const record of structural.slice(0, 12)) pageContext.invalidate(record.target);
      if (!isActive || isCompleted) return;
      schedulePaint();
      if (structural.length && !securityTimer) {
        securityTimer = setTimeout(() => {
          securityTimer = null;
          if (isActive && pageContext.security().challenge) {
            requestAnalysis('security');
            clearOverlay();
          }
        }, 100);
      }
      if (waitingScope && structural.some((record) => touchesScope(record, waitingScope))) {
        clearTimeout(waitingTimer);
        waitingTimer = setTimeout(() => {
          waitingTimer = null;
          if (!waitingScope || !isActive) return;
          waitingScope = null;
          requestAnalysis('settled', { feedback: 'The related region changed after a wait.' });
        }, 160);
      } else if (currentGuidance?.target && !node && structural.length && !waitingTimer) {
        waitingTimer = setTimeout(() => {
          waitingTimer = null;
          if (currentGuidance?.target && !pageContext.locate(currentGuidance.target)) requestAnalysis('target-lost');
        }, 160);
      } else if (node && structural.some((record) => touchesScope(record, scope)
        && record.type === 'attributes' && /^(disabled|aria-disabled|aria-invalid|aria-busy)$/.test(record.attributeName))) {
        // Known targets normally update the overlay with no model request.
        paintCue();
      }
    });
    observer.observe(document.body ?? document.documentElement, {
      childList: true, subtree: true, attributes: true, characterData: true,
      attributeFilter: ['aria-expanded', 'aria-selected', 'aria-pressed', 'aria-hidden', 'aria-busy',
        'aria-disabled', 'aria-invalid', 'aria-label', 'aria-labelledby', 'hidden', 'open',
        'is-expanded', 'disabled', 'href', 'src', 'class', 'style']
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
        if (host) host.style.visibility = 'hidden';
        currentGuidance = null;
        checkedProgress = false;
        pageContext.clear();
        requestAnalysis('navigation', { feedback: 'The page changed.' });
        return;
      }
      paintCue();
    });
  }

  function paintCue() {
    if (!currentGuidance || currentGuidance.action === 'wait') return;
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
    if (currentGuidance.fieldHelp && node.matches('input,textarea,select')) paintFieldBubble(rect, currentGuidance.fieldHelp);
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
    clearTimeout(preparedTimer);
    ensureOverlay();
    offerId = undefined;
    elements.helpOffer.hidden = true;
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
    clearTimers();
    pageContext.clear();
    void chrome.runtime.sendMessage({ type: 'GUIDANCE_DONE' }).catch(() => {});
  }

  function renderGuidance(guidance) {
    clearTimeout(preparedTimer);
    ensureOverlay();
    offerId = undefined;
    elements.helpOffer.hidden = true;
    isActive = true;
    isCompleted = false;
    waitingScope = guidance.action === 'wait' ? pageContext.region(pageContext.locate(guidance.target)) : null;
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
      if (checkedProgress && pageContext.hasVisibleLabel(guidance.expected.label)) complete();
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
    const current = pageContext.locate(cue.target) ?? node;
    const state = stateOf(current);
    switch (cue.expected.kind) {
      case 'expanded': return state.expanded === 'true' && previous.state.expanded !== 'true';
      case 'activated': return (state.selected === 'true' && previous.state.selected !== 'true')
        || (state.checked === 'true' && previous.state.checked !== 'true');
      case 'appears': return !previous.outcomeVisible && (pageContext.hasVisibleLabel(cue.expected.label, pageContext.region(current))
        || pageContext.hasVisibleLabel(cue.expected.label));
      case 'navigated': return location.href !== previous.url && pageContext.hasVisibleLabel(cue.expected.label);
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
      const outcome = expectedChange(cue, previous, node);
      const scope = pageContext.region(node);
      const state = stateOf(node);
      const blocked = state.invalid || scope?.getAttribute('aria-invalid') === 'true'
        || pageContext.currentAlerts(scope).some((alert) => !previous.alerts.includes(alert));
      const verified = !blocked && Boolean(focused || opened || outcome || (cue.expected.kind === 'none' && expanded));
      const busy = state.busy || scope?.getAttribute('aria-busy') === 'true';
      if (!verified && !blocked && busy && performance.now() - start < 2400) {
        clickTimer = setTimeout(verify, 200);
        return;
      }
      if (!verified && !blocked && !busy && cue.expected.kind !== 'none' && performance.now() - start < 1150) {
        clickTimer = setTimeout(verify, 140);
        return;
      }
      if (busy && !verified) {
        elements.hudStatus.textContent = 'Waiting for the page…';
        waitingScope = scope;
        return;
      }
      checkedProgress ||= verified;
      if (verified) {
        if (expanded || opened || cue.expected.kind === 'appears') pageContext.invalidate(node, { priority: true });
        currentGuidance = null;
        hideTargetBox();
      }
      if (blocked && !verified) {
        elements.hudStatus.textContent = 'The form needs a correction.';
        pageContext.invalidate(scope);
      }
      requestAnalysis('result', {
        verified,
        feedback: verified
          ? (opened ? `The dialog "${opened}" opened.` : expanded ? `"${cue.target.label}" expanded.`
            : focused ? `The "${cue.target.label}" field received focus.`
              : `Clicked "${cue.target.label}"; observed ${cue.expected.kind}${cue.expected.label ? ': ' + cue.expected.label : ''}.`)
          : blocked ? 'The related control reports a validation error.'
            : 'The expected change was not verified.'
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
      case 'ACTIVATE_SCAN': {
        const context = pageContext.collect(false, { activate: true });
        if (!context.security.challenge) {
          observe();
          if (!isActive) {
            clearTimeout(preparedTimer);
            preparedTimer = setTimeout(() => {
              if (!isActive) clearOverlay();
            }, 120_000);
          }
        }
        respond({ ...context, documentId, url: location.href });
        return false;
      }
      case 'COLLECT_CONTEXT': {
        const context = pageContext.collect(message.includeOrdinals, { reveal: message.reveal });
        respond({ ...context, documentId, revision, url: location.href });
        return false;
      }
      case 'CHECK_SCAN':
        respond({ ok: message.documentId === documentId && message.revision === revision, security: pageContext.security() });
        return false;
      case 'SHOW_OFFER':
        if (pageContext.security().challenge) { respond({ ok: false }); return false; }
        ensureOverlay();
        offerId = message.id;
        offerKind = message.kind;
        elements.offerTitle.textContent = message.kind === 'recovery' ? 'Still need help?' : 'Need help?';
        elements.offerText.textContent = message.kind === 'recovery'
          ? 'Pick up where you left off.' : 'Firelens can guide you to the next step.';
        elements.acceptOffer.textContent = message.kind === 'recovery' ? 'Resume guidance' : 'Show me';
        elements.acceptOffer.hidden = false;
        elements.acceptOffer.disabled = false;
        elements.dismissOffer.hidden = false;
        elements.helpOffer.hidden = false;
        break;
      case 'HIDE_OFFER':
        offerId = undefined;
        if (elements) elements.helpOffer.hidden = true;
        break;
      case 'PREPARE_VISUAL': {
        const security = pageContext.security();
        if (message.documentId !== documentId || message.revision !== revision || security.sensitive || security.challenge) {
          respond({ ok: false });
          return false;
        }
        if (host) host.style.visibility = 'hidden';
        const deadline = setTimeout(() => {
          if (host && isActive) host.style.visibility = 'visible';
          respond({ ok: false });
        }, 180);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          clearTimeout(deadline);
          respond({ ok: true });
        }));
        return true;
      }
      case 'RESTORE_VISUAL':
        if (message.documentId === documentId && host && isActive) host.style.visibility = 'visible';
        break;
      case 'SHOW_LOADING': showLoading(message.stepCount); break;
      case 'SHOW_ERROR': showError(message.message || 'Analysis failed.'); break;
      case 'RENDER_GUIDANCE':
        if (message.documentId !== documentId || message.revision !== revision || pageContext.security().challenge) {
          respond({ ok: false });
          return false;
        }
        if (message.guidance.target && !pageContext.locate(message.guidance.target)) {
          respond({ ok: false, targetLost: true });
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
    if (!isActive || isCompleted || !event.isTrusted || event.composedPath().includes(host)) return;
    const cue = currentGuidance;
    const node = pageContext.locate(cue?.target);
    if (node && (event.composedPath().includes(node) || node.contains(event.target))) {
      // A typing cue stays visible even when an empty required field is invalid.
      if (cue.fieldHelp && node.matches('input,textarea,select')) return;
      verifyClick(cue, node, {
        url: location.href, state: stateOf(node), outcomeVisible: pageContext.hasVisibleLabel(cue.expected.label),
        dialogs: pageContext.visibleDialogs(), alerts: pageContext.currentAlerts(pageContext.region(node))
      });
    }
  }, true);
  window.addEventListener('change', (event) => {
    const cue = currentGuidance;
    if (!isActive || isCompleted || !event.isTrusted || !(cue?.fieldHelp || cue?.target?.role === 'textbox')) return;
    const node = pageContext.locate(cue.target);
    if (event.target !== node || stateOf(node).invalid) return;
    checkedProgress = true;
    currentGuidance = null;
    hideTargetBox();
    pageContext.invalidate(node);
    requestAnalysis('result', { verified: true, editedField: cue.target.id,
      feedback: `The "${cue.target.label}" field was changed and is valid.` });
  }, true);
  document.addEventListener('scroll', (event) => {
    if (!isActive || isCompleted || (event.target instanceof Node && host?.contains(event.target))) return;
    schedulePaint();
    // A known target is tracked locally. Search again only after meaningful scrolling without a handle.
    if (currentGuidance?.action !== 'scroll' || currentGuidance.target || Math.abs(window.scrollY - checkedScrollY) < 260) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => requestAnalysis('reveal'), 230);
  }, { passive: true, capture: true });
  window.addEventListener('resize', schedulePaint);
  document.addEventListener('transitionend', schedulePaint, true);
  window.addEventListener('popstate', schedulePaint);
  window.addEventListener('yt-navigate-finish', schedulePaint);
})();
