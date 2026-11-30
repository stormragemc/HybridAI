# Interaction Friction Lab

An independent, on-device reconstruction of the interaction detector described in [Libraries.dev Mood recognition](https://libraries.dev/mood-recognition). It turns page interactions into a reading of possible friction. A small demo shows how an app can offer a hint when a person keeps trying a blocked step.

[See the current v3 detector, held-out results, and integration interface](docs/model-v3.md). The [benchmark ledger](docs/BENCHMARKS.md) links to the earlier runs.

## Run it

Run the commands on this page from the `detector/` directory. This lab and research recorder keep the original evaluation paths available. The combined Chrome extension uses the detector runtime from here. [Firelens setup](../README.md)

```bash
npm start
```

Open [the lab on localhost](http://127.0.0.1:8080/demo/). Python 3 serves the files. The browser runs the included model without an API key or an installation step.

1. Press **Export report** twice within 1.5 seconds without choosing a destination. The diagnostics identify the disabled-control signal and the app offers help.
2. Select **Show me** to highlight the missing field. Choose a destination and export.
3. Select **Load preview** to see an ordinary wait, or open **Replay a sample interaction** for six reproducible examples.

[Read the visual code guide](docs/guide.md) for the architecture, a walkthrough, the feature dictionary, and the integration path for the Chrome annotation guide.

### Test page-response attribution

With the same server running, open [the page-response lab](http://127.0.0.1:8080/demo/responses.html). Try **Unrelated activity**, **Related loading**, and **Validation feedback**. The lab displays the latest recognized response and holds the peak repeated-click score until you switch cases. It exercises the live rules; the recorder can also collect these signals on real sites.

### Test the five interaction signal groups

Open [the interaction signal lab](http://127.0.0.1:8080/demo/interactions.html). Each task shows what to try, and the panel holds the peak value for each signal. The panel also shows the current model class and help score. The six signal groups feed the base model used by v3.

## Record real-site test runs

Load this repository as an unpacked Chrome extension to collect local feature and score timelines on websites you choose. The recorder runs in the background while you browse and exports completed runs for review. See the [recorder setup and audio workflow](docs/recorder.md).

## Check and retrain

```bash
npm test
```

Node.js 22 or later runs the tests. Regenerate the included weights with the synthetic data generator:

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r training/requirements.txt
npm run train:v2
npm run train:v3
```

The browser uses the 96-input, 450-tree base model with two small v3 logistic fits. Frozen v1 and v2 remain available for comparison. [The v3 model note](docs/model-v3.md) explains the training inputs, browser results, and integration interface.

## Provenance

The [public docs](https://libraries.dev/mood-recognition) and [historical reader source](https://github.com/Jakubantalik/Libraries.dev/tree/af119decc874b9790aba39a7874ff9e04b75f38b/packages/mood-recognition/src) establish the reference behavior. This repository contains an original runtime, demo, and independently trained weights. See the [fidelity table](docs/guide.md#fidelity-and-evidence) for the differences.

[MIT License](LICENSE)
