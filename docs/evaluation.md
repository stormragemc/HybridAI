# What we have tested

The annotation and detector evaluations answer different questions. The guide evaluation checks whether following a cue moves the browser toward a stated goal. The detector evaluation checks whether the model identifies scripted help moments and stays quiet during routine activity. The integration check covers running both components in one extension build.

| Evidence | What it showed |
| --- | --- |
| [Integrated software and browser tests](../.github/workflows/ci.yml) | The two original unit suites run together. The Chromium fixture exercises a blocked control, live detector readings, and a guidance cue the browser can follow after the detector stops. |
| [Live annotation comparison and exact per-task evidence](../benchmark/README.md) | 6 of 7 tasks completed in the last full comparison, up from 1 of 7 for that run's prototype. A separate retest verified that the YouTube transcript displayed after following both cues. Firelens's own progress check still missed that final transcript state. |
| [Detector v3 holdout](../detector/docs/model-v3.md#what-the-new-build-did) | The detector matched 5 of 7 scripted help episodes, up from 1 of 7 for v2. v3 also produced one unwanted offer across nine quiet runs. |
| [Detector scripted pilot](../detector/docs/SCRIPTED-PILOT.md) | The 40-task pilot captures modeled help moments, intentional comparisons, and waits on public sites. The v3 follow-up uses the same replay interface. |
| [Detector benchmark ledger](../detector/docs/BENCHMARKS.md) | Historical software, synthetic, browser, training-rebuild, and preset-cue tests, plus the human evaluation protocol. |

## Reproduce the results

Run these commands from the Firelens root. The GitHub workflow also loads the unpacked extension and exercises the detector in a real Chromium extension context.

| Command | What it exercises |
| --- | --- |
| `npm ci && npm run build && npm test` | Extension packaging and both Node test suites. |
| `npx playwright install chromium && npm run test:browser` | The combined fixture and annotation behavior checks using fixed guidance. |
| `npm run bench:detector` | Synthetic model replay with the frozen weights. |
| `npm --prefix detector run bench:browser -- --local-only` | The original detector's local browser checks and preset guide trials. |
| `npm --prefix detector run bench:pilot -- --v3 --holdout` | The detector's fresh scripted browser holdout. |
| `node benchmark/firebase-smoke.mjs` | A real Firebase request for an expected target. |
| `node benchmark/annotation-browser.mjs` | The annotation guide comparison on actual public pages. Append names such as `youtube` or `python` to select tasks. |

The two live annotation commands use `FIREBASE_CONFIG_JSON` and `FIREBASE_APPCHECK_DEBUG_TOKEN`. Configure them on **HybridAI** to run the **Firebase browser evaluation** workflow manually. GitHub repository secrets belong to the repo that was configured. Use a registered debug token and test only with public task data. The previously captured [annotation JSON](../benchmark/results) and [detector JSON and compressed traces](../detector/benchmark/results) are included here for inspection. The annotation runner includes the [frozen baseline source](../benchmark/baseline) so it can be reproduced from a fresh clone.

## Interpret the evidence

The archived results come from the two original repos. The browser replays follow predefined tasks with observable outcomes. Use the [research recording and labeling protocol](../detector/docs/recorder.md) for human evaluation. The browser toolbar and side panel experience, on-device Nano timings, and whether a well-timed offer improves task completion call for separate studies with the final user flow.

Source revisions for the import

- Annotation `c0db16957eef783af002ed6f152505600e8eb5c9`. [Source repository](https://github.com/stormragemc/annotation-test)
- Detector `0c094eb9dbf1ebca8dc7b36a7359d5059b32c551`. [Source repository](https://github.com/stormragemc/reverse-engineering-test)
