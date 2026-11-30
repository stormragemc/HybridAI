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
3. Firelens checks and indexes the current page locally when you click its toolbar icon. Use **Enable Firelens on this page** when the panel is already open and you want to activate it on a different page.
4. In **Confusion detector**, select **Start detector** to see the local score. This works without Firebase configuration.
5. For annotations, fill in **Firebase setup**, enter a goal, and select **Start Visual Guidance**. Try “Open the transcript for this video” on a public YouTube video. [Firebase setup and guidance instructions](docs/annotation.md)

The detector uses an explicit start during this integration build. Start it again after switching tabs or reloading the page. The final extension flow is a later phase. Its completion includes removing the temporary detector controls and score readout. [Integration handoff](docs/components.md)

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
