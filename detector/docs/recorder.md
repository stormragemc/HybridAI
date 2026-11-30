# Record a real-site test run

The recorder runs the existing confusion detector on your active tab. It collects a timeline while you browse and computes when the existing rules and the learned model would have offered help. It stays silent on the website during these research runs, so the measurement doesn't tell you how to behave.

## Install on your laptop

If you already cloned the repository, run `git pull` in it. Otherwise clone it:

```powershell
git clone https://github.com/stormragemc/reverse-engineering-test.git
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select the `reverse-engineering-test` folder that contains `manifest.json`. If you previously loaded this extension, use its **Reload** button.
3. Pin **Friction Research Recorder**. Chrome can list or change the two hotkeys at `chrome://extensions/shortcuts`. The defaults are **Alt+Shift+H** for **Need help** and **Alt+Shift+J** for **Recovered**. The popup has the same controls.

The browser runs the included model and keeps the data in extension storage. Setup uses no server, API key, or build command.

## One run, from start to export

| Step | What you do | What the recorder captures |
| --- | --- | --- |
| Start | Open the starting page and click the recorder icon. Enter a shareable site code and task code, such as `IKEA` and `A01`. Click **Start run**. | A new run and a timeline for that tab. A red **REC** badge appears. |
| Sync optional audio | Start your own audio recording. Then click **Audio sync** while saying “sync A01.” | A timestamp relative to the beginning of the run, for aligning the spoken cue to the log. |
| Browse normally | Close the popup and work toward the goal. | The 43 measurements when available, class probabilities, fast-rule score and kind, and smoothed reaction approximately four times per second. |
| Mark friction or recovery | Press **Alt+Shift+H** when you would actually accept help. Say what you expected to happen aloud if you’re recording audio. Press **Alt+Shift+J** when you can make progress again. | The beginning and end of a candidate help interval, labeled by you. |
| Finish | Reopen the popup. Choose whether you needed help and whether you completed the task. Click **Save and stop**. Use **Review with audio** if you missed a marker or are unsure. | Your task outcome and label. The recorder retains the measurements for you to inspect or export. |
| Share for analysis | Click **Export saved runs**. Attach the JSON to the chat. If you recorded audio, attach it with the corresponding task code or clearly spoken sync markers. | A local file with relative timestamps that can be replayed and analyzed alongside the audio. |

Keep **Live detector comparison** closed while you label your first runs. Open it between tasks to verify that the recorder has been collecting. Counts show **possible offers**, because the research recorder does not display guidance to the person being measured.

Recording stays on the starting site and top-level document of the selected tab. Same-origin navigation can resume in the new document. If you switch sites or tabs as part of a task, start another run there. The six-minute limit, tab closure, or capture interruption preserves measurements saved up to that point. Because writes happen in short batches, abrupt closure can lose a trailing sample or two. Interrupted runs remain available for review.

## Review the results

Attach the JSON if you want the measurements analyzed in the chat. Keep audio in a separate file with the task code. The extension does not upload runs or transmit data to the chat. While you browse on your laptop, its popup can display the live counts locally.

On your own machine, from the repository folder, you can also run:

```powershell
node recorder/analyze.js "C:\path\to\friction-runs.json"
```

The analyzer reports run coverage, matched and missed help moments, unmatched candidates, unmatched candidates per minute, and median lead or delay relative to the **Need help** mark. It reports separate results for the fast-rule policy and the model policy. Provide multiple JSON files if needed. Runs that appear in more than one export are deduplicated.

The comparison uses a fixed rule threshold of `0.85` for the disabled-control signal and a model threshold of `0.65` held for at least 500 ms. A candidate can match a marked help moment up to two seconds before the mark and through the earlier of recovery or ten seconds after it. Those are configurable evaluation choices, not learned guarantees. Unreviewed and interrupted sessions are excluded from the automatic error totals, so a missing label does not count as “the user was fine.”

The export contains numeric features and scores, shareable codes, and timing. It excludes raw pointer paths, page content, URLs, key characters, field values, screenshots, and audio. These feature vectors support evaluating or retraining the existing tree model. Testing changes to how a feature itself is calculated would need separately sampled event traces.

New runs can also include `pageResponse`, with the latest attempt's response state and counts for loading starts and finishes, validation, and related and unrelated changes. The live rules and replay analyzer suppress help during identified related loading for up to eight seconds. Attributions rely on evidence such as a change to the clicked control, an `aria-controls` relationship, or validation in the submitted form. Pages that expose no such relationship can remain unclassified. Older exports remain readable; their samples don't contain these measurements.

The v3 detector uses page-response signals along with the original features and interaction groups. It also carries repeated same-site document visits into a short reading window on arrival. The recorder keeps them separately in the export for evaluation and replay. The [page-response lab](http://127.0.0.1:8080/demo/responses.html) provides three examples you can label separately.

## Verify the five new signal groups

Pull the latest repo, restart the local server if necessary, and open [the interaction signal lab](http://127.0.0.1:8080/demo/interactions.html). The panel shows the maximum counter reached in the rolling eight-second window. Use **Reset readings** between activities.

| Group | What to try | What to look for |
| --- | --- | --- |
| Keyboard navigation | Open the dialog, press Tab three times, then Shift+Tab. Use an arrow on the dropdown. | Forward and backward Tab counts, a focus revisit, a dialog Tab return, and a widget arrow. A return can happen during normal modal use. |
| Key intent | Press Enter in Notes, then focus Submit notes and press Enter. Exit the dialog using Escape. Hold an arrow key on the dropdown for the repeat check. | Newline and submit intents, a separate actual form-submit event, Escape followed by a widget close, and held keys. |
| Field edits | Submit an empty title, paste a title, then undo and redo. Try IME composition or an available browser autofill suggestion separately. | Paste, undo, redo, and one edit after validation. The browser must expose autofill or composition for those specific counters to rise. Unknown edits are recorded under their own category. |
| Navigation loops | Switch Eligibility → Documents → Eligibility using the tabs, then try the links separately. | Section changes or route changes, followed by a revisit and backtrack. A deliberate comparison can also produce this pattern. |
| Pointer | Click or tap Sample press. Drag the strip left partway, check Lock dragging, then drag again. | Your browser-reported pointer type, horizontal movement, and a horizontal drag with no observed movement. That last signal applies to detectable scroll containers and can also occur at their edges. |

Reload the unpacked recorder before collecting real-site runs. New JSON exports include optional `interaction` samples with versioned numeric counters. In-document navigation covers hash and path changes plus native disclosures and ARIA tabs. Same-site document visits have run-local route numbers, and the analyzer summarizes backtracks across those visits. Route strings and sensitive field contents are excluded from exports. Older runs remain analyzable. New runs use the v3 model identifier. Previous runs retain their original identifier. See the [v3 evaluation](model-v3.md).

For the first batch, export after one ordinary run and one genuinely difficult run to verify timestamps and hotkeys before collecting the rest.
