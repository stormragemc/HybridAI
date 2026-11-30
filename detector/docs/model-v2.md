# Confusion detector v2

The upgraded model runs locally in the browser. It has **96 inputs**, **450 trees**, and the same six output classes as v1. The reader accepts both formats. The demo and research recorder load v2. The original model remains available as a baseline.

## What the model learned from

The 43 original measurements are followed by the page-response state and counters, then the five interaction groups. The trainer and browser both use [the same feature ordering](../src/model-features.js). All six new groups appear in actual tree splits.

| New group | Behaviors presented during training | Splits using the group |
| --- | --- | ---: |
| Page response | Related loading and completion versus unrelated changes during retry attempts | 268 |
| Keyboard navigation | Ordinary focus changes versus repeated cycling without a way forward | 116 |
| Key intent | New lines and normal submission versus attempts blocked by validation | 16 |
| Field edits | Ordinary editing and correction versus editing followed by another failure | 69 |
| Navigation loops | Deliberate comparison versus repeated returns without progress | 190 |
| Pointer input | Mouse, touch and pen activity, including horizontal drags with and without movement | 115 |

The generator produced 7,320 training cases from 60 simulated profiles and 1,920 evaluation cases from 20 separate simulated profiles. The cases vary layout, timing, input device, and ordinary activity. They are generated from related templates. The raw classifier is evaluated at the same 0.65 cutoff for all three models below.

| Model | Exact class | Unwanted offers | Missed help cases |
| --- | ---: | ---: | ---: |
| Frozen v1 | 658 / 1,920 | 436 / 960 | 327 / 960 |
| Retrained on the same data with the original inputs only | 1,641 / 1,920 | 36 / 960 | 210 / 960 |
| v2 with all inputs | 1,919 / 1,920 | 0 / 960 | 0 / 960 |

The 43-input comparison isolates the effect of adding measurements under the same trainer and synthetic dataset. The extremely high v2 accuracy describes this simulator. It does not estimate accuracy on people navigating real sites. The browser tests below exposed mistakes that the simulator missed.

For the rerun with raw results, runtime timings and the human-study protocol, see the [benchmark ledger](BENCHMARKS.md).

## Browser checks

I used Playwright with Chromium and ran the two local labs and four public sites. I ran both readers side by side and inspected their output at 17 scripted checkpoints using the same 0.65 decision cutoff. These checks were used during development. They are neither independent human trials nor the recorder's sustained-score offer metric.

| Browser check | Result with v2 |
| --- | --- |
| W3C tab example and IKEA desk listing | Deliberate comparison, keyboard backtracking, and focus revisits stayed below the offer threshold. |
| Wikipedia search | Typing, paste, undo, and deleting were captured. Normal editing stayed below the offer threshold. |
| IRCC study-permit pages | Observed the public A → B → A navigation and checked ordinary keyboard input after the return. The browser probe ran the reader directly. The extension's full cross-document export path was checked with a simulated extension lifecycle. |
| Dialog lab | Opening, navigating and dismissing the dialog stayed quiet. Repeated focus cycling reached the help threshold. |
| Form lab | Enter for a newline and Enter to submit were separate. Repeated invalid submissions reached the help threshold. One corrected submission still produced a high raw model score. The runtime held off while waiting for the form's response. |
| Page-response lab | Related loading stayed quiet, including after it finished. Retries during unrelated updates reached the help threshold. |
| Pointer lab | A working drag stayed quiet. Three drags with no scroll reached the help threshold. Chromium device emulation captured touch and pen presses, held keys, and IME composition. That mixed normal sequence stayed below the threshold. |

Across the 17 scripted checkpoints, v1 had **four unwanted offers and two misses**. v2 had **zero unwanted offers and zero misses** after runtime waiting logic. Native autofill was covered by a simulated browser event in the automated tests. The headless Chromium build could not start native autofill. Physical touch and pen hardware and independent user sessions remain unverified.

### Why the corrected form stays quiet

The model records whether a field changed after validation and whether the same form was then submitted or rejected again. An observed submit event shows that the form passed browser validation. It cannot prove that the server accepted it.

When a same-form correction is followed by a submit, the v2 reader pauses the offer decision for up to **1.5 seconds**. Another validation error on that form ends the pause. It still exposes the raw model probabilities. The recorder stores the pause separately and excludes those samples from offer candidates.

## Use v2 in the Chrome guide

Package [the v2 model JSON](../model/interaction-friction-v2.json) and the [browser reader](../src/reader.js) with the extension. Pass the parsed model to the reader when a user activates guidance. Use verified completion of the current step to clear stale evidence.

```js
const reader = createFrictionReader({
  model,
  onReading(reading) {
    // Feed reading.score and reading.decisionPaused to the help-offer policy.
    // Keep reading.probabilities available for diagnostics.
  }
});
reader.start();
// On verified step completion or new highlighted target:
reader.markStep();
// On stopping guidance:
reader.stop();
```

The project can keep the detector local and use Gemini to choose the annotation after the user accepts help. The annotation prototype lives in a separate repository. This update ships the detector and its interfaces.

For testing, [run the lab](../README.md#run-it). The response and interaction pages show v2 predictions beside the observed signals. For further calibration, use the [research recorder and audio markers](recorder.md) and hold out complete runs and sites.
