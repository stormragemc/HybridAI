# How Firelens is put together

Both components ship in the same `dist` folder. The Chrome side panel is the entry point for this integration build.

```mermaid
flowchart LR
  P["Firelens side panel"] --> D["Local friction reader"]
  D --> R["Temporary score readout"]
  P --> G["Firebase AI Logic"]
  G --> H["On-page highlight"]
  H --> V["Page progress check"]
```

## Detector

When you start the detector, the panel asks for access to the current site and injects the bundled v3 model into the current document. The detector uses the frozen v2 weights and the v3 navigation and keyboard refinement. The injected reader reports a score and pause state to the side panel on an extension-only connection. The interaction events and model inputs stay in the page's extension context. The annotation overlay is excluded from the detector's inputs so interacting with Firelens does not count as site friction.

The reader stops when its connection closes. Switching tabs, reloading the document, and closing the panel end the temporary reading. The standalone research recorder has its own session lifecycle, including tracking document revisits and exporting measurements for evaluation. [Detector code guide](../detector/docs/guide.md) · [v3 model note](../detector/docs/model-v3.md) · [Research recorder](../detector/docs/recorder.md)

## Guidance

When you enter a goal and start guidance, the content script collects the current page controls and labels. The worker ranks that context and requests one next step through the side panel. Firebase AI Logic returns a control ID or an action such as asking for clarification. The content script resolves that ID to the live element and follows it as the layout moves. When a user acts, it checks the page for a related state change. **Wrong target** rules out a rejected control in the current page state and asks for a new cue.

The annotation path can run on Gemini Nano or Firebase's cloud model. Cloud requests use text page context. The device-only retry can use a screenshot when the text cue is insufficient. The integration keeps the detector readings out of guidance requests. [Firebase setup and guidance](annotation.md) · [Annotation evaluation](../benchmark/README.md)

## Where to make changes

| Path | Purpose |
| --- | --- |
| [`root/detector.js`](../root/detector.js) | Connects the original detector reader and frozen weights to the extension. |
| [`root/detector-panel.js`](../root/detector-panel.js) | Owns the temporary controls, current-tab permission, and score display. |
| [`root/background.js`](../root/background.js) and [`root/content.js`](../root/content.js) | Run the annotation session and the on-page cue. |
| [`root/firebase-guide.js`](../root/firebase-guide.js) | Runs inference through Firebase AI Logic. |
| [`detector/`](../detector) | Holds the model runtime, all weights, demos, training, research recorder, and its original documentation. |

## When finalizing the extension flow

- Remove the temporary **Confusion detector** panel section, its **Start detector** and **Stop detector** controls, and its live score readout.
- Wire the existing detector runtime to the agreed session lifecycle. Decide how an offer is triggered and how the user signals acceptance before starting guidance.
- Update the extension fixture to exercise that agreed flow and keep the detector research tools available for evaluation.

This integration uses the annotation guide's existing page context. GraphRAG and the later scanning system are separate phases.
