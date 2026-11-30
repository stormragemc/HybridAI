# Can someone follow the cue?

The live reports below were captured in the annotation repo, before the Firelens integration. The [combined evaluation index](../docs/evaluation.md) links to the detector evidence and current checks.

The benchmark asks for a concrete outcome on each public page. A separately specified list of controls determines which actions the benchmark can take. The current runner checks which control is under the center of the highlight, clicks at that point in Chromium, and checks whether the site changed as expected. Earlier runs checked rectangle overlap and then clicked the approved control.

An ambiguous W3C task checks whether Firelens can ask which tab the user wants and then finish after receiving an answer. Separate deterministic checks exercise wrong-target feedback, the stale-reply guard, a moving and replaced control, an obscured control, completion evidence, and an overlay running under a strict Trusted Types policy.

## Compare the two builds

The baseline is the Firebase-enabled prototype at `0c434b3`. It uses a screenshot and the page context from its original content script. The refined build sends a ranked text list of controls through the same Gemini 3.5 Flash-Lite model in Firebase AI Logic and uses the live control's position to draw the cue. The benchmark runs the production providers and page scripts with a small message relay. Each trial uses a fresh Chromium context with a 1,250 × 860 viewport.

The task descriptions and expected destinations are frozen in [annotation-browser.mjs](annotation-browser.mjs). Where the browser can reach the control, we check the actual highlight rectangle and resulting site state. A request that loses access to the provider or never reaches the page is retained in the report. The same task can succeed on both builds, succeed only on one, or remain unresolved for both.

The runner records render time for the first cue that passes the interaction check, render time after a preceding action, model requests, screenshot bytes, and the observed completion. Cue timing excludes the wait between Firebase requests for rate limiting and the time for the tester to scroll into view or click.

## First live run

The first credential-backed run returned the correct cloud smoke-test target in **2,265 ms**. On Python Docs, both builds reached *More Control Flow Tools*. The first usable cue arrived in **1,855 ms** with the old build and **1,321 ms** with the revised build. On the ambiguous W3C task, the revised guide asked which tab to open and selected it after the answer. The old guide guessed a tab.

YouTube blocked both overlays at the browser's Trusted Types boundary before a model request could run. The early run also hit Firebase quota errors and missed a GitHub Docs control. The next revision replaced HTML assignment with static DOM construction, made partly visible targets show a scroll cue, and paced Firebase requests. [First live report](results/initial-live.json) · [First GitHub Actions run](https://github.com/stormragemc/annotation-test/actions/runs/46395305658)

## What changed on the second run

Both builds reached four of six tasks. The prototype completed one of the four and the refined guide completed three.

| Task | Prototype | Refined guide |
| --- | --- | --- |
| Switch tabs on W3C | Named the right tab but the highlight missed it | Pointed to the tab and verified that it became selected |
| Open a W3C delivery address dialog | Named the right button but the highlight missed it | Pointed to the button and opened the dialog. The independent browser check confirmed it, while the extension missed its own progress check |
| Open a Python Docs chapter | Reached the chapter. First correct cue in 1,719 ms | Reached the chapter. First correct cue in 974 ms |
| Open an unspecified tab on W3C | Guessed a tab | Guessed a tab |

The two builds made four model requests each. The prototype sent 499,416 image bytes and the refined guide sent zero. The refined guide did send more prompt text on these four tasks, at 8,192 characters versus 6,616. The Python Docs timings are a paired measurement for one task. YouTube was unavailable to the runner and the expected GitHub Docs link did not appear. [Second live report](results/refined-live.json) · [Second GitHub Actions run](https://github.com/stormragemc/annotation-test/actions/runs/46395910159)

The dialog result exposed a useful distinction. Gemini can point to the right button and still predict the wrong kind of state change. The guide now also checks for a newly opened dialog whose name matches the button. The vague tab result led to a local clarification when a goal names a kind of control and several controls of that kind are available. That question can appear before a Gemini call.

## YouTube and the seven-task comparison

The revised guide completed **6 of 7** tasks. The prototype completed **2 of 7**. Both builds reached the guidance stage on five tasks, where the scores were **5 of 5** and **2 of 5**, respectively. The old overlay failed to initialize on both YouTube tasks under the site's Trusted Types policy.

| User goal | Prototype | Refined guide |
| --- | --- | --- |
| Open the YouTube transcript | Overlay failed to initialize | Opened the description. Gemini named **Show transcript**, but the highlight for that button failed the position check |
| Put the cursor in YouTube search | Overlay failed to initialize | Highlighted the other **Search** control first, then found the field after **Wrong target**. The browser confirmed focus |
| Switch to the Carl Andersen tab on W3C | Picked the correct tab, but its highlight missed | Pointed to the right tab. The guide verified the selected state |
| Open the delivery address dialog on W3C | Picked the correct button, but its highlight missed | Pointed to the right button and verified that the named dialog opened |
| Open a Python Docs chapter | Completed in one cue | Completed in one cue. The usable cue rendered in 962 ms, down from 1,423 ms |
| Open **Grammar and types** on MDN | Opened the chapter | Opened the chapter after rejecting the first highlight |
| Open an unspecified tab on W3C | Guessed a tab | Asked which tab in 22 ms, then pointed to the requested tab after the answer |

The prototype made 5 model requests and sent 603,039 screenshot bytes. The refined guide made 11 requests across the larger set of reachable tasks and retries, with zero screenshot bytes. The Python Docs pair provides the one-cue speed comparison. Recovery steps matter for time to a usable cue on tasks such as MDN and YouTube search. [Seven-task live report](results/final-live.json) · [GitHub Actions run](https://github.com/stormragemc/annotation-test/actions/runs/46397070423)

## Scroll and progress checks

After the first YouTube run, I added a scroll cue for targets covered by a fixed header or footer and checks for video description expansion and text field focus. On the next live run the guide verified both the YouTube description expansion and search box focus. It still missed the transcript button. Six of seven tasks completed in the revised build and one of seven in the prototype. [Scroll and progress report](results/scroll-live.json) · [GitHub Actions run](https://github.com/stormragemc/annotation-test/actions/runs/46398129852)

## Clicking where the guide points

I removed the highlight's position animation to keep the cue aligned when controls move. I also changed the runner to hit-test and click the center of the highlight. Under that check the revised guide completed six tasks and the prototype two. On YouTube, the highlight landed on **Show transcript** and Chromium clicked it. The panel never appeared during the run. The runner was blocking all POST requests, so I allowed the public transcript read for the next test. [Click-point report](results/click-point-live.json) · [GitHub Actions run](https://github.com/stormragemc/annotation-test/actions/runs/46401992026)

In the next full run the revised guide completed **6 of 7** and the prototype completed **1 of 7**. The refined guide sent zero screenshot bytes and used 10 Gemini calls. The prototype used 5 calls across fewer reachable tasks and sent 607,812 screenshot bytes. Python Docs reached the chapter in one cue with both builds. That cue rendered in 1,398 ms for the revised guide and 6,411 ms for the prototype on this run. Opening the YouTube description and clicking **Show transcript** passed, but no transcript lines appeared within the test window. [Full retest report](results/transcript-live.json) · [GitHub Actions run](https://github.com/stormragemc/annotation-test/actions/runs/46402768612)

## YouTube transcript confirmed in a focused retest

I let the anonymous YouTube video page make its normal network requests and repeated that task on the same public video. The revised guide opened the description, guided the browser to **Show transcript**, and waited for the browser to verify visible transcript lines. It used two Firebase requests. The first cue rendered in 2,234 ms and the second in 1,778 ms after the preceding action, excluding test pacing. Firelens's own progress check recognized the description expansion. Its own check missed the transcript state even though the browser found transcript lines. [Focused retest report](results/youtube-normal-live.json) · [GitHub Actions run](https://github.com/stormragemc/annotation-test/actions/runs/46403639491)

Together the full run and focused retest verified all seven task outcomes for the revised guide. The full-run score remains 6 of 7 because the transcript passed in a separate run.

## What this can establish

A correct cue here means a scripted browser could follow it and observe progress toward the stated goal. The run exercises live Gemini inference and public websites. How quickly a person notices, interprets, or trusts the cue calls for a test with participants. The Chrome side panel permission flow and on-device Gemini Nano also call for separate checks on a compatible desktop.
