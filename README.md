# Firelens

Firelens is a Chrome extension that notices interaction friction and guides users through a webpage. The sidebar can show live detector activity. Firebase AI Logic powers the guidance, including speech bubbles that explain what to enter in a highlighted field.

## Try the demo

Download the [prebuilt extension](https://firelens-practice.vercel.app/Firelens-Evaluator.zip) and follow the included [installation instructions](demo/INSTALL.md). The [HTTPS practice form](https://firelens-practice.vercel.app/) has sample data and runs without a real submission.

## Run the extension

Use Node.js 22 or later and desktop Chrome 139 or later.

```sh
npm ci
npm run build
```

1. Open `chrome://extensions`, switch on **Developer mode**, then **Load unpacked** and choose `dist`.
2. Open a public HTTPS page and click the Firelens toolbar icon.
3. Firelens checks and indexes the current page locally. When the panel is already open, use **Enable on this page** for a different page.
4. Type a goal to start manually, or enable **Offer help when I’m stuck** on the current site. A proactive offer opens the same goal panel. Choose **Continue guidance throughout** to follow subsequent steps.
5. Use **Show confusion detection** to see the local score and cursor trace. On the practice form, **Automatic hybrid** can use approved Cloud Gemini through the hosted App Check provider. **Scan & inference activity** shows which inference source produced a cue. [Firebase setup and guidance instructions](docs/annotation.md)

Firelens can offer to resume if the detector sees renewed friction just after completion. The current task stays available briefly, and resume is a user choice.

## Read the code and evidence

| If you want to… | Start here |
| --- | --- |
| Understand how the components run together | [Firelens component guide](docs/components.md) |
| Read the results and reproduce the checks | [Evaluation index](docs/evaluation.md) |
| Explore the detector, see its training and use the research recorder | [Detector lab guide](detector/README.md) |
| See when the scanner reads the page or calls Gemini | [Scanner architecture and test coverage](docs/scanning.md) |
| See how Gemini generates and checks a cue | [Annotation guide](docs/annotation.md) |

## Run the checks

```sh
npm test
npx playwright install chromium
npm run test:browser
npm run bench:detector
```

`npm test` includes both original suites. The browser checks cover co-running the detector and guide on a fixture, plus the annotation-specific behavior checks. The detector replay uses the checked-in models. [Reproduction commands and live evidence](docs/evaluation.md)

## Verified evidence summary

| Evaluation | Scope / Sample | Outcome | Evidence |
| --- | --- | --- | --- |
| Automated software suite (`npm test`) | 60 unit tests (detector v3, scanner policy, compaction, routing, clarification) | **60 / 60 passed** | [CI workflow](.github/workflows/ci.yml) |
| Browser & unpacked extension checks (`npm run test:browser` + `benchmark/native-extension.mjs`) | 15 Chromium behavior, scanner fixture & unpacked Chrome checks | **15 / 15 passed** (`37 ms` Big Scan, `5 ms` Small Scan, `0` extension-added site requests) | [Scanner docs](docs/scanning.md) |
| Hosted judge evaluator flow (`benchmark/evaluator-browser.mjs`) | Clean Chromium profile, no Nano, no debug token on `firelens-practice.vercel.app` | **Passed** (`Legal business name` → `Contact email` → `Submit registration` → `Registration complete` via Cloud Gemini + App Check) | [Evaluator runner](benchmark/evaluator-browser.mjs) |
| Live public-site annotation comparison | 7 public-site tasks (prior milestone) | **6 / 7 completed** (up from 1 / 7; 7th YouTube transcript verified on retest; Python Docs first cue `0.96 s`, down from `1.42 s`) | [Evaluation index](docs/evaluation.md) |
| Local v3 friction holdout | 7 scripted help episodes + 9 quiet runs | **5 / 7 help moments caught** (up from 1 / 7 for v2), 1 false alarm across 9 quiet runs | [Detector v3 report](detector/docs/model-v3.md) |

## License

MIT License — see [LICENSE](LICENSE).

