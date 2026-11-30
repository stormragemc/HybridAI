# Does the guide help at the right moment?

[Latest v3 holdout results and integration interface](model-v3.md). The results below cover the original v2 benchmark.

**29 November 2026.** We replayed 1,920 simulated examples, ran the detector in Chromium on public pages and local labs, and followed the local guide through to a completed task. The next question is whether people finish real tasks more often when the guide offers help on its own. That result is still open.

| Check | What happened | Evidence |
| --- | --- | --- |
| Software regression | 45 of 45 tests passed, including capture, replay, and the six interaction signal groups. | `npm test` and [test files](../test) |
| Synthetic model replay | v2 got 1,919 of 1,920 exact classes and found all 960 scripted help cases at a fixed cutoff. | [Confusion matrices and precision–recall](../benchmark/results/offline.json) |
| Independent rebuild | The pinned trainer regenerated a byte-identical v2 model. A second model trained on the same data with only the original inputs supplies the feature ablation. | [Training report](../benchmark/results/retraining.json) |
| Scripted browser behavior | v2 matched 18 of 18 checkpoints. v1 had four unwanted crossings and two missed help checkpoints. | [Individual browser readings](../benchmark/results/browser.json) |
| Local guide from offer to completion | The preset cue focused the right field and the report exported in 20 of 20 trials. | [Each local trial](../benchmark/results/browser.json) |
| Human shadow study | Ready to score rules-only, v1, and v2 on the same reviewed sessions. No human runs were available for this report. | [Replay protocol](#follow-a-person-through-a-task) |
| Manual vs proactive help, Gemini runtime | The trial scorer is ready. Human comparison, live Gemini grounding, and cloud versus Nano timings are open. | [Product study](#does-proactive-help-improve-the-task) and [runtime protocol](#what-to-time-in-the-integrated-build) |

The evidence ledger and the step-by-step demo route take their cue from [ControlAnything’s demo acceptance notes](https://github.com/Apolotary/controlanything/blob/main/docs/DEMO-ACCEPTANCE.md).

A [40-task scripted pilot](SCRIPTED-PILOT.md) extends the browser checks to complete timelines and scores when the detector would have offered help.

## What the detector got right

We froze the model files and evaluated the same 1,920 examples from 20 simulated profiles held out of training. There are 960 help examples and 960 quiet examples, including ordinary waits. The offline decision uses a single sample and a help-score cutoff of 0.65. The matrix rows are expected classes and columns are predicted classes in the order printed in the JSON.

| Model | Exact class | Help precision | Help recall | Unwanted / 960 quiet | Missed / 960 help |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frozen v1 | 658 / 1,920 | 59.2% | 65.9% | 436 | 327 |
| Original 43 inputs, retrained on the same data | 1,641 / 1,920 | 95.4% | 78.1% | 36 | 210 |
| v2 with all 96 inputs | 1,919 / 1,920 | 100% | 100% | 0 | 0 |

Average precision was 0.719 for v1 and 1.000 for v2. The one v2 class error was a wait labeled quiet. Both classes are below the help cutoff in this test. The train and test profiles are separate, but share generator templates. The results indicate that the new inputs help on this simulator. Real-site people and unseen tasks require their own test set.

## What we saw in Chromium

Playwright drove read-only interactions on W3C, IKEA, Wikipedia and IRCC. The lab covered both ordinary and blocked versions of the same action where possible. Each observation records what each model saw, its raw help score and whether its final runtime score crossed 0.65 at that checkpoint. The scripted inputs and expectations were chosen by the project team. A checkpoint crossing does not imply the 500 ms hold required by the shadow offer policy.

| What we tried | What the browser showed |
| --- | --- |
| Keyboard navigation | W3C and IKEA captured intentional keyboard backtracking and stayed quiet in v2. The lab captured repeated focus returns and surfaced help when the script kept cycling in a dialog. |
| Key intent | Enter inserted a newline in Notes and submitted a separate form through its button. The counters tracked those actions separately. Escape closed the dialog and a repeated arrow press was captured. |
| Field edits | Wikipedia captured paste and undo. The lab counted redo and editing after validation. Repeated invalid submissions crossed the threshold. A corrected submission stayed quiet after the runtime guard. Native autofill is covered by a simulated-event test. |
| Page responses | The lab stayed quiet while a related update was loading and after it finished. Repeated attempts amid unrelated updates crossed the threshold. |
| Navigation loops | Intentional A → B → A stayed quiet in the lab. Eight rapid route switches without progress crossed the threshold. IRCC showed a real document round trip with fresh public HTML. That probe attached the reader directly. Extension reinjection across documents is covered by a separate simulated lifecycle test. |
| Touch, pen and drag | A working horizontal drag stayed quiet. Repeated unresponsive drags crossed the threshold. Chromium emulation recorded touch, pen and IME. Physical touch and pen remain open. |

v1 crossed the cutoff during ordinary Wikipedia editing, deliberate W3C tab comparison, a dialog dismissal and the end of a normal wait. It missed the scripted dialog cycle and unresponsive drags. v2 stayed quiet in all 13 quiet checkpoints and crossed the cutoff in all five help checkpoints.

The public-page runner fetches pages at run time. It limits third-party assets and reports page checks it could not complete. On this run, IRCC used fresh public HTML rendered in Chromium because the available network path needed that transport. Website changes can affect later runs.

## Follow the local guide through

| Step | What to do | What to look for |
| --- | --- | --- |
| 1 | Press **Export report** twice with no destination. | The disabled-control rule offers help. |
| 2 | Select **Show me**. | The destination field is highlighted and focused. The first animation frame gives a visible-update timing proxy. |
| 3 | Choose a destination and export. | The page reports **Report exported**. |

The browser ran this route 20 times, keeping each outcome in the report. It uses the demo’s actual local reader and its preset cue. This route confirms that the offer, focus, and completion work together in the fixture. Live Gemini still needs its own route on the integrated extension.

## How fast was it?

| Measurement | Samples | p50 | p95 |
| --- | ---: | ---: | ---: |
| Warm v1 prediction | 40 batches | 0.023 ms | 0.026 ms |
| Warm v2 prediction | 40 batches | 0.039 ms | 0.041 ms |
| Warm v2 feature calculation and prediction | 40 batches | 0.148 ms | 0.170 ms |
| Warm v2 JSON parsing and validation | 40 batches | 0.338 ms | 0.525 ms |
| Local page navigation to model ready | 12 fresh contexts | 31.4 ms | 46.1 ms |
| Accept local help to first highlighted frame | 20 trials | 15.1 ms | 15.4 ms |

These are headless Chromium numbers on a Linux cloud machine. The warm microbenchmarks use 40 batch averages. The fresh-context timing includes local fetch, parsing and validation with an already-running browser. In three paired two-second pointer workloads, the renderer’s task time ranged from 3.5 to 4.7 ms with the reader off and 10.1 to 14.7 ms with it on. JS heap changes included garbage collection and varied in both directions with the reader. The raw cells are retained as engineering diagnostics. To establish a resource budget, run a longer workload on the target laptop and phone.

## Follow a person through a task

1. Ask participants to complete a concrete task with guidance hidden. Include ordinary activity, such as editing a search, scanning listings and comparing tabs, plus harder tasks, such as finding the right IRCC document list. Use public or test flows without submitting applications.
2. When a participant would accept help, mark **Need help**. Once they can continue, mark **Recovered**. Optional synchronized audio can explain intent and resolve doubtful moments after the run. Confirm the final labels without looking at model predictions.
3. Freeze the variants, match window, and operating point before scoring. Aim for 30–40 runs as a pilot. Recruit several people, keep their runs grouped, and reserve both people and sites for the final check. Decide what counts as an acceptable interruption rate and recall before looking at that set.
4. Export the recorder JSON and use pseudonymous participant codes when scoring. Keep the private session exports and audio out of the repository.

```bash
npm run bench:sessions -- P01=first-export.json P02=second-export.json
```

Rules-only uses the 0.85 disabled-control threshold. Each learned model uses 0.65 held for 500 ms. A candidate can match one marked help episode from up to 2 seconds early to the earlier of recovery or 10 seconds late. Extra signals count as unmatched. The report gives event recall, event precision, unwanted candidates per hour of covered browsing, and median and p95 lead or delay. It includes paired exposure across the three policies and 95% bootstrap intervals for recall and unwanted offers per hour. With participant codes, resampling keeps each person’s runs together. Small pilots will still leave wide uncertainty, and a one-person pilot cannot establish transfer to other people.

The scorer uses current recorder exports with the 43 base measurements, interaction counters, and page-response context. It reuses the recorded fast-rule score. It can apply the v2 correction pause when the capture contains it and cannot reconstruct missing historical pauses. Captured duration counts adjacent samples on the same document up to one second apart. Unreviewed, interrupted, and feature-incomplete runs are tallied and excluded. See [recorder setup and audio sync](recorder.md).

## Does proactive help improve the task?

Once the two components run together, compare **manual help** with **proactive offers**. Keep the annotation path available in both arms and use matched tasks with different instances. Assign half the participants to each arm order to limit learning effects. Before each trial, define how to verify completion and which targets would genuinely move the task forward. Include unfamiliar sites and easy tasks where any interruption would be unwelcome.

The trial report shows completions, unwanted offers, correct and incorrect cues, and time to finish. It retains timeouts and abandoned tasks in the denominator. Paired completion wins expose cases where only one mode succeeds. Paired duration differences are reported for tasks completed in both versions. Keep a short failure note for each missed target, stale annotation, incorrect step, or successful recovery. Have a reviewer judge cue correctness from page state and the task, independently of the model’s explanation.

In a separate run of the same workflow, ask reviewers to verify three things after a failure. A wrong cue can be dismissed. A navigation change invalidates the old cue. A retry can recover using the current page and goal. This is where the annotation issues become testable.

## What to time in the integrated build

Use a single monotonic clock per trial. Capture task start and end, help acceptance, context ready, request start, response received, the first frame with the valid cue, and verified progress. Record the actual source, whether the session is fresh or warm, timeouts, and fallbacks. Repeat the same task mix on each supported device and report sample count with p50 and p95. Keep separate runs for cached and live results. A real Nano vs cloud comparison needs device availability and a working integrated Gemini build.

```bash
npm run bench:trials -- trials.json
```

The input is an array of trial records. Fields include `id`, `arm` (`manual` or `proactive`), `source` (`local-preset`, `gemini-nano`, `gemini-cloud`, or `none`), and `start` (`fresh-context` or `warm`). Supply booleans for `completed`, `accepted`, `unsolicited`, `timedOut`, and `fallback`. Set `correctCue` to true or false for a displayed cue, or null when no cue was shown. Optional `participant` and `pair` codes link comparable tasks across the two arms. Mark `unsolicited` when a reviewer or participant rates a proactive offer as unwanted, under the same instruction in every session.

In `times`, supply milliseconds from a common clock. `taskStarted` and `taskEnded` are required. Use `accepted`, `contextReady`, `requestStarted`, `responseReceived`, `highlightFrame`, and `progress` for stages that occurred. The [browser report](../benchmark/results/browser.json) contains real local records in `endToEnd.observations` that you can pass to the scorer after extracting the array.

### Carry the same method to Waypoint on Jetson

For the Dell POC, use a repeatable clip set with labeled visitor events, then check the live camera separately. Record the USB camera mode, resolution, frame rate, JetPack and inference backend versions, power mode, and warm-up. Time capture → preprocessing → inference → published event with a monotonic clock. Report event precision and recall, p50 and p95 camera-to-event, dropped frames, and sustained throughput. Retain the `tegrastats` log for power, thermals and utilization under both isolated and shared load. This run did not include a Jetson or physical camera.

## Reproduce the software results

From the repository root, with Node 22 or later:

```bash
npm test
npm run bench:offline --silent
npm install --no-save --package-lock=false playwright@1.62.1 esbuild@0.25.12
npx playwright install chromium
npm run bench:browser --silent
```

Use `npm run bench:browser --silent -- --local-only` to skip the public sites. `BENCH_CHROMIUM` can point to a different Chromium executable. Browser version, CPU, viewport and transport details are in the report. The checked-in run used Chromium 158.0.8127.0. The offline report records SHA-256 fingerprints of both model files. To reproduce the original-input ablation without overwriting a working model, run `npm run train:v2` in a disposable checkout with the pinned Python dependencies.
