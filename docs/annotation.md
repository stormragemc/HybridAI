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
3. Under **Firebase setup**, paste the entire **Firebase Web app config** into the first field. Paste the App Check debug token registered for that same app into the password field. Enter your goal and press **Start Visual Guidance**. Approve access to the current site when Chrome asks. The config stays in Chrome's extension storage. Choose **Continue guidance throughout** to follow subsequent cues or use **Next cue** after a verified step. Cloud-capable modes require approval for this task. The token is kept in session storage and needs to be re-entered after Chrome restarts.
4. Keep the side panel open and follow the cue on the page. The panel reports the inference source returned by Firebase and the request duration. Keep the guided tab active while testing.

Use a Firebase Web app with AI Logic enabled for the Gemini Developer API and its App Check debug token registered. This lab is intended for an unpacked local test build. Keep the token private and avoid capturing the panel's DevTools console in a demo because the Firebase SDK can log the debug token there.

## Verify the two paths

- **On-device only** verifies the local path. On desktop Chrome, turn on `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` if needed and relaunch. Start guidance and allow the first-time model download. A successful request should show **On-device**.
- **Automatic** prefers Gemini Nano. It can send your goal and selected page labels to Firebase if the local model is unavailable. Test with Nano available, then on a Chrome profile or machine without it and verify **Cloud** for the fallback. **Cloud only** is also available to check Firebase and App Check separately.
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
