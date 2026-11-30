# Big scans and small checks

The first read happens when the user activates Firelens on the current page. The toolbar action opens the side panel and starts the local check using the current tab's access. The panel also offers **Enable Firelens on this page** when opened on another page. Start Guidance can prepare the page if the user goes straight to a task.

| Phase | What Firelens does |
| --- | --- |
| Activate | Check the HTTPS origin and site exclusions. Inspect visible structural challenge and sensitive-field markers. Build a bounded local index of controls and their section or form. Return a scan summary to the extension and wait for a goal. |
| Start a goal | Reuse that index when it is still usable. Rank controls by goal relevance and bring in a limited set of related controls and status categories. Use an exact, unambiguous target locally or call Firebase AI Logic when a plan is needed. |
| Follow a cue | Keep the highlight attached to the live control. Coalesce eligible changes, refresh dirty regions, and reuse a still-valid cue when the relevant state repeats. The scheduler caps attempts per step. |
| Advance | A verified step can continue automatically when the option is on. With it off, choose **Next cue**. A different origin pauses the session. A new document within the approved origin has fresh element IDs and a new local index. |
| Stop | Stop the session, clear the cue and local snapshot, and discard pending replies. |

## What goes to the model

The scheduler uses a separate allowlisted projection. A prompt includes the goal, selected control names and roles, group relationships, limited state, and selected status categories. Field values, file data, raw URLs, and screenshots stay out of these requests. Cloud-capable modes require explicit approval for each task. Sensitive structural markers force device-only inference where available or pause a Cloud-only session. Chrome verification and CAPTCHA detection use visible structural hints and can miss unfamiliar designs. Firelens does not solve challenges or operate site controls.

Labels can still contain sensitive prose. The filters cover common URLs, email addresses, numeric identifiers, filenames, and instruction-like text. They do not classify every possible private name or attack. Treat page-derived strings as untrusted, keep cloud approval deliberate, and use device-only mode for private content. Model Armor is a separate integration.

The scanner uses form and section relationships to select up to 16 candidates from the local index. It does not crawl site pages or call an embedding service. Candidate and node caps apply to each scan and the index is discarded on document change. Timings depend on DOM size, layout, browser, and provider.

## Verify

```sh
npm run build
npm test
npx playwright install chromium
npm run test:browser
node benchmark/native-extension.mjs
```

The scanner fixture measures activation and small-read round trips, checks that an ordinary edit, scroll, and unrelated mutation do not request inference, and counts fixture website traffic. It also checks sensitive form markers, related state changes, and rejection of replies from another document. The worker test exercises activation, request coalescing, and site exclusion with a fake provider. A live Firebase run requires the repository's configured provider credentials. [Evaluation index](evaluation.md)
