# Firelens

Firelens brings two components into one Chrome extension. A local model reads interaction patterns that can indicate friction. The visual guide uses Firebase AI Logic to point to the next control for a goal you enter.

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
5. Open **Settings → Firebase setup** to configure guidance. In Automatic hybrid mode, approve cloud use for the task. **Scan & inference activity** shows scan counts, model calls, and the source used for a cue. [Firebase setup and guidance instructions](docs/annotation.md)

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
