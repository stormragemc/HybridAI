# How the confusion detector works

This guide explains the original 43-input architecture. The [v2 guide](model-v2.md) describes the six additional signal groups, the current trained model, and how to integrate it.

The browser looks for clues that a person may be stuck. Repeated presses on an unavailable control are a strong clue. A pointer moving in circles is weaker. The detector combines those clues into a reading. The app decides whether to offer help.

[Run the demo](../README.md#run-it), try the blocked export, then follow that interaction below.

## 1. Follow one interaction end to end

```mermaid
flowchart TD
    E["Browser interaction"] --> R["Record a small event"]
    R --> H["Recent event history"]
    H --> F["Fast rules"]
    H --> X["43 interaction measurements"]
    X --> M["360 decision trees"]
    F --> S["Combine and smooth"]
    M --> S
    S --> A["App decides whether to offer help"]
```

| What happens when you try Export report | Where it happens |
| --- | --- |
| The second attempt arrives within 1.5 seconds. The recorder sees the same target and its disabled state. | [events.js](../src/events.js) |
| The disabled-control rule reaches 0.90. A single press yields 0.60. The model separately evaluates the larger sequence. | [signals.js](../src/signals.js) |
| The reader groups model evidence and takes the stronger of the fast and model scores. A reaction meter eases toward that strength. | [reader.js](../src/reader.js) |
| The demo confirms Export is still locked and Preview is idle. It offers to point at the destination field, a prerequisite known to the app. | [app.js](../demo/app.js) |
| Choosing a destination clears the hint, unlocks Export, and gives the next step a fresh history. | [app.js](../demo/app.js) and [reader.js](../src/reader.js) |

The original product's checkout preview uses a scripted cursor and score timeline. The lab runs actual input through its detector and also supports generated replays. [Original preview code](https://github.com/Jakubantalik/Libraries.dev/blob/4604afe95443d6f0e4bd7c513f99829328a8cc1e/sites/home/src/mood-recognition.tsx#L35-L92)

## 2. How the browser records behavior

[events.js](../src/events.js) attaches capture-phase listeners to the document and can scope them to a chosen root. `installEventRecorder(root, record, now)` returns a cleanup function that removes the listeners and disconnects the mutation observer.

| Event | What it keeps |
| --- | --- |
| `move` | Timestamp, x/y pointer position, and whether it was dragging. Movement sampling is at least 24 ms apart. |
| `press` | Time, position, a temporary target ID, disabled and interactive states, distance to a control, and whether text selection occurred. |
| `scroll` | The scroll container ID and the vertical position. Containers are tracked separately. |
| `edit` | Field ID and one of three categories, insert, delete, or submit. Characters and values stay out of the event. |
| `focus`, `invalid`, `progress` | Changes in focus, validation, and task progress. The app can explicitly signal progress too. |
| `response` | Selected DOM changes such as a dialog appearing, an expanded control, or a busy state changing. |
| `visibility`, `pointerPresence`, `step` | Whether the tab is visible, the pointer is inside, and whether a new step started. |

`controlAt()` resolves an interactive ancestor and uses hit testing to see what's under the pointer. A WeakMap gives every live element a session-local ID. A rerender that replaces the element gives it a new ID.

The recorder reads the control's state on pointer-down, then counts an attempt on pointer-up if it stayed in roughly the same place. This helps exclude swipes and drags. A separate path handles keyboard-activated clicks. Native disabled controls may suppress events in some browsers. The demo uses an `aria-disabled` button and blocks its action in the form handler, so attempts are observable.

`data-friction-ignore` excludes the helper UI. Password and payment fields, and fields marked with `data-friction-private`, are skipped for editing and field-state events. Recent events stay in memory. Passing a storage key allows the reader to retain four numeric baseline values across sessions.

## 3. Fast signals

`fastSignals()` in [signals.js](../src/signals.js) scores four short-term patterns and returns the strongest. The scores express strength of evidence. Model probabilities come from a separate path.

| Rule | How it works |
| --- | --- |
| Disabled control | Look for presses at the same disabled control and spot within 1.5 seconds. One yields 0.60. Two yield 0.90. Committed progress clears the signal. |
| Repeated presses | Look for three presses in one second on the same target and spot or on non-interactive areas, without a recognized response. Text selection raises the requirement to four presses. |
| Circling | Find the center of the pointer path and add up how far the pointer turns around it. Check short overlapping windows for a plausible radius and a consistent turning direction. |
| Shaking | Count sharp reversals in fast motion. Compare speed with the person's baseline and discount circular paths. |

Movement evidence alone can be ambiguous. In this demo an offer of help requires repeated attempts and a confirmed obstacle.

## 4. The 43 measurements

`extractFeatures()` turns the event history into a fixed-order list of numbers. Most numbers use eight seconds of history. Patterns like retrying a field reach back further. Training and runtime use the same function.

| Group | Inputs and meaning |
| --- | --- |
| Pointer movement | `pointerSpeed` measures travel per second. `peakSpeed` is the 90th percentile of segment speeds. `movingFraction` is the share of time spent moving. `sharpTurns` and `directionChanges` count direction changes. `straightness` compares displacement with path distance. `shortDetour` measures the inverse over two seconds. `acceleration` summarizes changes in speed. |
| Pauses | `idleFraction` measures time in long input gaps. `longestPause` is the longest gap in seconds. |
| Presses | `presses` counts attempts. `largestPressCluster` and `pressClusters` describe bursts. `deadPresses`, `misleadingPresses`, `disabledPresses`, and `nearMisses` describe failed-looking attempts. `sameControlMax` measures repeated use of one control. `waitingSeconds` measures an unanswered press. `secondsSincePress` measures how recent the last press was. |
| Scrolling | `scrollSpeed` measures travel. `scrollReversals` counts sufficiently long direction changes. `upwardScrollFraction` tracks how much movement went upward. |
| Editing and validation | `editingKeys` counts edit categories. `deleteFraction` and `deleteBurst` track deletion. `invalidEvents` and `invalidSameField` summarize validation over 30 seconds. `repeatAttempts` tracks how often the same field was edited and submitted within 60 seconds. |
| Task and page | `stepAge` measures time since the step started. `uiResponses` and `focusChanges` count page reactions. `unproductiveControls` counts controls tried since progress. `secondsSinceProgress` measures that gap. |
| Personal pace | `relativeSpeed`, `relativePresses`, `relativeActivity`, and `relativeTurns` compare the current window to a baseline. Calm activity updates the baseline gradually. |
| Spatial patterns | `shake` and `orbit` carry the fast motion measurements into the model. `orbitShare` measures how frequently circling appears. `revisits` counts returns to former stops without pressing. `distinctStops` counts areas where the pointer lingered. |

The order in `FEATURE_NAMES` is the contract between feature extraction, training, and prediction. Changing it requires regenerating the weights.

## 5. How a tree produces a prediction

A tree asks questions about the measurements. Each answer sends it to another question or to a leaf. A leaf contributes a number to one class. Here's a simplified example of the logic, with illustrative questions.

```mermaid
flowchart TD
    Q["Repeated presses?"] -->|Few| N["Small contribution"]
    Q -->|Many| R["Did the page respond?"]
    R -->|Yes| S["Small contribution"]
    R -->|No| T["Raise frustrated score"]
```

1. [scenarios.js](../training/scenarios.js) generates timelines. Synthetic profiles vary pace, travel, jitter, and baseline activity.
2. [dataset.js](../training/dataset.js) uses the browser's feature extractor for every timeline and separates evaluation profiles from training profiles.
3. [train.py](../training/train.py) trains shallow gradient-boosted trees. Each of 60 rounds adds one tree per class. The script exports 360 trees and the evaluation summary to [interaction-friction.json](../model/interaction-friction.json).
4. [model.js](../src/model.js) validates the features, classes, and tree links. A split contains a feature, threshold, and two child positions. A leaf is a numeric score. Prediction sums the leaf scores per class. **Softmax** converts those scores into six probabilities that add up to one.

| Output | What the reader does with it |
| --- | --- |
| `none` | Treats the session as quiet and can use confident examples to update the baseline. |
| `blocked` | Adds its probability to frustrated. |
| `lost`, `confused`, `frustrated` | Adds these probabilities to the strength of the help signal. |
| `waiting` | Makes the state inspectable in diagnostics and keeps it out of the actionable score. |
| `away` | Suppresses the reaction. This comes from tab visibility, inactivity, or pointer departure. |

The model scored **1,080 out of 1,080** on synthetic evaluation templates. This evaluates the generated scenarios. It does not estimate performance on real people, where reading, assistive technology, slow pages, and exploration can look similar to friction.

## 6. How evidence becomes a reading

[reader.js](../src/reader.js) has two entry points.

- **`createFrictionEstimator()`** accepts timestamped events through `record()` and produces a reading with `sample(now)`. Replays and tests control that clock directly.
- **`createFrictionReader()`** connects the estimator to the browser and calls `onReading`. `start()` and `stop()` manage listeners and history. `markStep()` clears evidence for a new step. `reportProgress()` registers a confirmed change during the current step.

The reader publishes around **every 66 ms**. While the user is active, model refreshes are spaced **at least 250 ms apart**. Fast rules can update between model calls. Help strength starts rising above 0.30 and reaches its maximum target at 0.65. The animation rises quickly, holds briefly, and fades. The app gets the mood, class probabilities, fast signal, feature values, and smoothed strength. The app decides what to show with that information.

## 7. Connect it to the annotation extension

This section records the original proposal for the proactive flow. See the [Firelens integration guide](../../docs/components.md) for the current build.

```mermaid
flowchart TD
    M["Reader sees a repeated attempt"] --> G{"Did the step progress?"}
    G -->|Yes| P["Advance guidance"]
    G -->|Loading| W["Wait for the page"]
    G -->|Still blocked| O["Offer help"]
    O --> A{"User accepts?"}
    A -->|Yes| S["Ask Gemini for the next cue"]
    A -->|No| Q["Keep current guidance"]
```

Start the reader from the content script on an activated tab, and exclude the overlay. Call `markStep()` when the highlighted target changes and `reportProgress()` when the expected result appears. Keep the annotation tied to the live control, since the reader's temporary IDs belong to its own session.

For the first integration, offer **Need help with this step?** after repeated attempts on the disabled highlighted control. If the user accepts, send Gemini the goal, current page context, and an observation such as “The highlighted control is still disabled after two attempts.” Keep raw interaction events local. Render the returned correction through your existing arrow and highlight code.

## 8. Gaps to fill in your own project

| Priority | Gap | What you need to build and verify |
| --- | --- | --- |
| First | **Connect attempts to the current target** | The reader exposes a general score. The demo checks its own Export button. In the extension, pass the live highlighted element to the recorder or expose an attempt callback that returns the live element locally. Track a step ID and count qualifying attempts for that target only. Test a user clicking an unrelated disabled control next to the highlighted one. |
| First | **Give each step an observable outcome** | The demo can say explicitly when a destination was chosen. A general site needs a small set of verifiable outcomes, such as dialog visible, control expanded, route changed, or validation appeared. Feed the actual result back through `reportProgress()` or `markStep()`. Suppress prompts during a known loading state. Test a slow success and a permanently blocked step. |
| First | **Wire the Chrome extension into Firebase** | Bundle the ES modules into the existing content-script entry point and package the JSON weights with it if you enable the model. Start on a user-activated tab. Stop on disable or tab teardown. Keep an active step ID and page-state version, and discard Gemini replies for earlier states. The separate Gemini Nano and Firebase AI Logic call belongs in the guidance flow after the user requests help. [Chrome content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts) · [Firebase hybrid options](https://firebase.google.com/docs/ai-logic/hybrid/web/configuration-options) |
| First | **Design a quiet handoff** | Add a one-time help offer, a dismiss action, and a cooldown per step. A rule can recognize repeated failure. Figuring out the remedy requires page context or a prerequisite the app already knows. Keep the pointer and typing-category history in the tab. Share only the information required for the requested guidance. |
| Next | **Verify behavior on the sites and devices you support** | Test true disabled controls and `aria-disabled`, keyboard and touch, scroll inside panels, SPA rerenders, and normal exploration. Establish actual coverage for iframes and shadow DOM. Measure false offers per session, how often help leads to progress, and time from the second failed attempt to the first correct cue. |
| Later | **Decide whether you need custom training** | Keep the first guided flows rules-first. Gather consented, labeled examples for your product if broad confusion detection becomes important. Label observable friction and successful outcomes, split by person and site, and check whether the learned model improves results over the rule baseline. The included synthetic accuracy cannot answer that question. |

For your first demo, a complete integration has four observable beats. **Two attempts on the same blocked target → one help offer → one verified corrective annotation → the next step clears the old signal.** Reading and waiting should leave the guide quiet.

## 9. File map

| File | Why it exists |
| --- | --- |
| [events.js](../src/events.js) | Translates browser events into structured records and removes listeners at teardown. |
| [signals.js](../src/signals.js) | Measures behavior, scores fast rules, and builds the feature vector. |
| [model.js](../src/model.js) | Validates the model and runs the trees in JavaScript. |
| [reader.js](../src/reader.js) | Manages time, history, baselines, score fusion, and the reader API. |
| [index.html](../demo/index.html), [styles.css](../demo/styles.css), [app.js](../demo/app.js) | Define the report task and diagnostics, style the interface, and wire live and replay readings to the controls. |
| [scenarios.js](../training/scenarios.js), [dataset.js](../training/dataset.js) | Generate labeled event sequences and separate evaluation by profile. |
| [train.py](../training/train.py), [requirements.txt](../training/requirements.txt) | Rebuild the model using pinned Python dependencies. |
| [interaction-friction.json](../model/interaction-friction.json) | Stores classes, features, trees, and the evaluation summary. |
| [detector.test.js](../test/detector.test.js), [events.test.js](../test/events.test.js) | Check interaction rules, timing, model compatibility, and recorder lifecycle. |
| [package.json](../package.json), [.gitignore](../.gitignore), [LICENSE](../LICENSE) | Provide the project commands, exclude local setup files, and license this implementation. |

## Fidelity and evidence

| Area | Evidence |
| --- | --- |
| Reference design | Public documentation establishes the 43 measurements, 360 trees, six classes, fast rules, and smoothed reaction. The earlier source shows how the original reader handles timing, a baseline, and pointer geometry. |
| This reconstruction | Broad architecture and behavior are reproduced. Event filtering, feature formulas, thresholds, tree weights, and the demo are independently implemented. The runtime ships as a browser ES module. |
| Model limits | The current production weights, real training sessions, and latest kit internals were unavailable for verification. The reference's published results are from its own evaluation. |
| Use in the hackathon | This repository ships its own code and model. An integration with the existing Chrome annotation extension is described in section 7. |

[Product docs](https://libraries.dev/mood-recognition) · [Historical features](https://github.com/Jakubantalik/Libraries.dev/blob/af119decc874b9790aba39a7874ff9e04b75f38b/packages/mood-recognition/src/core/features.ts) · [Historical engine](https://github.com/Jakubantalik/Libraries.dev/blob/af119decc874b9790aba39a7874ff9e04b75f38b/packages/mood-recognition/src/engine.ts) · [Model license](https://github.com/Jakubantalik/Libraries.dev/blob/main/LICENSE-MODEL.md)
