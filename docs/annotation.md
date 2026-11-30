# Visual guidance and Firebase setup

Firelens uses Firebase AI Logic to suggest the next browser action for a goal you enter. From the Firelens repository root, run the commands below. The extension opens in Chrome's side panel so it can initialize Gemini Nano from the Start click and keep the guidance session open while you interact with the page.

## Open the extension

Use Node.js 22 or later and a current desktop Chrome.

```sh
npm ci
npm run build
npm test
```

1. Visit `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select the generated **dist** directory.
2. Open a public HTTPS page. A YouTube video is a good first test. Pin **Firelens** from Chrome's extensions menu and click its toolbar icon.
3. Enter a goal and press **Start guidance**. Approve access to the current site when Chrome asks. Choose **Continue guidance throughout** to follow subsequent cues or use **Next cue** after a verified step. Cloud-capable modes require explicit approval for each task.
4. Keep the side panel open and follow the cue on the page. The panel reports the inference source returned by Firebase and the request duration. Keep the guided tab active while testing.

At the [practice form](https://firelens-practice.vercel.app/), the hosted Cloud Gemini path uses Firebase App Check with the configured reCAPTCHA provider. On other supported HTTPS pages, on-device guidance is available without Firebase setup. Developers testing their own cloud project can enter a Firebase Web app config and registered debug token under **Developer Firebase settings**. Keep that token private and out of recordings. The token expires from extension session storage when Chrome closes.

## Configure the hosted practice form

1. Create a score-based Website site key in reCAPTCHA Enterprise for the Firebase project. Allow `firelens-practice.vercel.app`.
2. Register the evaluator Web app with reCAPTCHA Enterprise in **Firebase → App Check → Apps**. Keep App Check enforced for Firebase AI Logic.
3. In the Vercel **firelens-practice** project, configure `FIRELENS_RECAPTCHA_SITE_KEY` and `FIRELENS_PUBLIC_FIREBASE_CONFIG` for Production, then deploy. These values identify the public Web client. GitHub’s CI debug token stays in repository secrets.
4. Run `node benchmark/evaluator-browser.mjs` after building the extension to verify the hosted path in a new Chromium profile.

For reCAPTCHA v3, choose the **reCAPTCHA v3** provider in Firebase App Check and enter the secret there. A score-based key created in Google Cloud has a legacy secret under **Key details → Integration → Use legacy key**. Set `FIRELENS_RECAPTCHA_PROVIDER=v3` on Vercel and use the corresponding public key as `FIRELENS_RECAPTCHA_SITE_KEY`. Keep the secret in Firebase. Both providers require App Check before Cloud Gemini is called. [Firebase App Check v3 setup](https://firebase.google.com/docs/app-check/web/recaptcha-provider)

## Verify the two paths

- Open the practice form in a Nano-capable desktop Chrome. Start in **On-device only** and check the download or availability status. A successful device cue carries the **Gemini Nano** badge.
- Once Nano is ready, start the blank form in **Automatic hybrid**, approve Cloud Gemini, and leave the device-only screenshot option unchecked. Wait for a Nano cue. Before following it, repeatedly press the disabled **Submit registration** button. Check for a friction replan and a **Cloud Gemini** cue in the sidebar.
- Open the same form in a fresh profile where Nano is unavailable. Approve cloud guidance and complete the task. Check that both field cues and the submit cue are usable, and that the form shows **Registration complete**.
- While Nano is downloading, **Automatic hybrid** can continue through approved cloud guidance. **On-device only** waits for Nano and supports cancellation.
- Use a public page for this test. The cloud path sends the goal and a compact list of page controls. This scanner uses a compact text projection for guidance. The scanner keeps the page index and element handles in the tab.

[Firebase Web hybrid setup](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started) · [App Check debug setup](https://firebase.google.com/docs/app-check/web/debug-provider)

## Browser evaluation

The GitHub workflow uses the repository secrets `FIREBASE_CONFIG_JSON` and `FIREBASE_APPCHECK_DEBUG_TOKEN` in the Firebase smoke and comparison steps. It tests public pages in anonymous Chromium. It clicks the center of a highlight when an independently specified control is at that point, then checks the page state for progress. The earlier provider and content script come from the frozen Firebase integration commit. The workflow publishes the per-task report as an artifact.

See the live comparison and which cues passed. [Browser evaluation results](../benchmark/README.md)

For deterministic browser checks with fixed model replies, use:

```sh
npm run build
npx playwright install chromium
node benchmark/annotation-behavior.mjs
```
