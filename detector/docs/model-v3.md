# A better detector for loops

v3 catches two forms of friction that the original scripted pilot exposed. It looks for repeated returns to the same destinations and for focus cycling in a keyboard widget without activation. It runs entirely in the browser. The research recorder and demo load v3 by default.

## What changed in the detector

| What the browser sees | How v3 uses it |
| --- | --- |
| A person keeps coming back to the same two pages or sections | A learned score uses the backtrack count, the share of views that are revisits, and time since verified progress. After a qualifying document loop, the reader can score the new page for up to two seconds before the next click or scroll. |
| Arrow keys keep returning focus to the same controls | A second learned score uses arrow presses, focus revisits, activation, section changes, held keys, and time since verified progress. Ordinary tab activation and held keys have opposing evidence. |
| A form is loading or the user just made verified progress | The new scores hold back. The older correction and loading guards continue to operate. |
| A person is reading, changing search wording, or comparing two pages for a good reason | Those behaviors can be ambiguous. The new scores leave reading and editing alone. A long deliberate A/B loop can still produce an offer. |

Both supplementary classifiers are logistic fits. The 450-tree v2 classifier remains the base. A new classifier only raises the help score when its own score clears the existing 0.65 cutoff. The recorder still requires 500 ms of sustained evidence. The fit uses no URL, search text, form value, or site identifier at inference time.

## What we trained on

The trainer took eligible windows from the original Playwright pilot and added paired simulations containing stuck loops and lookalikes such as short comparisons, verified progress, deliberate activation, and held keys. It weights browser windows by run so a long capture does not dominate. It reserved every GOV.UK and USAJOBS run from fitting. The frozen v2 weights were loaded directly.

| Fit | Browser windows with an eligible pattern | Simulated windows |
| --- | ---: | ---: |
| Navigation | 24 | 520 |
| Keyboard | 12 | 599 |

The browser examples that passed the fit’s eligibility gates all came from scripted help episodes. The simulated lookalikes provide the negative examples for these two fits. This is a small supervised refinement of observable interactions. Human intent still needs labeled human sessions.

## What the new build did

| Evaluation | v2 help episodes matched | v3 help episodes matched | v2 / v3 routine alerts |
| --- | ---: | ---: | ---: |
| Original development replay, 32 runs used to develop the refinement | 1 / 16 | 4 / 16 | 0 / 0 across 16 quiet runs |
| Original reserved GOV.UK and USAJOBS replay, 8 runs excluded from fitting | 0 / 4 | 0 / 4 | 0 / 0 across 4 quiet runs |
| Fresh browser holdout, 16 runs on Python Docs, MDN, and W3C examples | 1 / 7 | 5 / 7 | 0 / 1 across 9 quiet runs |
| Original synthetic regression, 1,920 held-out examples | 960 / 960 | 960 / 960 | 0 / 0 across 960 quiet examples |

All 47 software tests passed, and the existing preset-cue demo still completed 20 out of 20 local smoke trials with v3 loaded.

The fresh holdout was collected after the fit was frozen. It scored complete Chromium timelines with the same offer policy. v3 matched all three scripted document loops and both manual-tab focus loops. The median delay across those five matches was 2.20 seconds. The one extra alert came during a deliberately repeated comparison on Python Docs. The detector still missed two scenarios where the user only searched or read while the page itself behaved normally.

The replay of the original pilot contains v2-era samples. It can test the new scores on those samples, but cannot measure the v3-only activity window after a page opens. The fresh holdout enabled that runtime change and supplied the same recorded features to each policy. Its replay excludes v3-only activity from the older model scores.

These tests cover scripted behavior on real public content. They do not estimate human recall. For data collection, keep the model silent until reviewed user sessions are available. For the Firelens demo, the measured behavior supports a dismissible help offer with manual help always reachable.

[Fresh per-task results](../benchmark/results/v3-holdout.json) · [Fresh numeric browser traces](../benchmark/results/v3-holdout-traces.json.gz) · [Original pilot replay](../benchmark/results/v3-pilot-replay.json) · [Synthetic regression](../benchmark/results/v3-offline.json)

## Use the detector in the next integration

Firelens bundles these weights and reader now. The policy below is the evaluated offer policy for the future flow. [Current Firelens integration](../../docs/components.md)

Load both local model files using [the shared loader](../src/load-model.js). Pass the composed model to [the browser reader](../src/reader.js). To match the evaluated model policy, sum the `blocked`, `lost`, `confused`, and `frustrated` probabilities. Honor `reading.decisionPaused` and require that score to stay at or above 0.65 for 500 ms. Call the annotation system after the user accepts. Use `reportProgress()` for verified progress and `markStep()` when the active guide step changes.

For same-site document history, assign transient numeric route IDs and send recent visits to the new page through the reader’s `documentVisits` option. The reader expects timestamps on that page’s `performance.now()` clock. The research extension already does this using elapsed session time, including on reload. The history can stay in the extension session and can be cleared when guidance stops.

## Reproduce

With Node 22 or later and the pinned [Python requirements](../training/requirements.txt):

```bash
npm run train:v3
npm test
npm run bench:offline --silent
```

With [Playwright and esbuild installed](BENCHMARKS.md#reproduce-the-software-results):

```bash
BENCH_PILOT_TRACES=/tmp/v3-traces.json.gz npm run bench:pilot --silent -- --v3 --holdout
gzip -dc benchmark/results/v3-holdout-traces.json.gz > /tmp/v3-recordings.json
npm run bench:sessions --silent -- scripted-pilot=/tmp/v3-recordings.json
```

The captured holdout used headless Chromium 158.0.8127.0 and public HTML fetched over HTTPS, with the widget scripts and styles for W3C. Browser-navigation timing can vary on a later run. The two checked-in weight files have these SHA-256 fingerprints.

| Weight file | SHA-256 |
| --- | --- |
| `interaction-friction-v2.json` | `9ca46b13f2aaddb6a620d07ec97632d27a4276ba62bc12c6ce34e085b48f887b` |
| `interaction-friction-v3.json` | `8c746a18b5a866b0289f5925610af8a934d0f937fcccca09479127343b93c2fe` |
