# Firelens — What's Next: Dual-Process Real-Time Annotation (System 1A + 1B + System 2)

> **Branch note:** The [`main`](../../tree/main) branch is the frozen **#BuildHybridAI** hackathon submission. This **`whats-next`** branch is post-submission R&D adding a fast **System 1** real-time annotation layer on top of Firelens's existing local ML friction detector and Firebase AI Logic hybrid guidance engine.

---

## The Upgrade in One Minute

Firelens already had a **System 1 perception layer** — a tiny (`~120 KB`), `< 1 ms` local ML model that watches for user confusion with zero cloud calls. Previously, however, **every guidance step** still waited on a full **System 2 LLM call** (`~1–3 s` per click/field), even for obvious next steps.

`whats-next` turns Firelens into a complete **Dual-Process (System 1 ↔ System 2)** browser co-pilot:

| Layer | Speed | LLM Calls | What It Handles |
|---|---:|---:|---|
| **System 1A — Instant Reflexes** | **`< 0.2 ms`** decision (`~200 ms` in-browser) | **0** *(works 100% offline)* | Disabled-submit blockers → first empty/invalid required field, sequential form progression, verified post-submit completion, and unambiguous label/`aria-label` lookups (e.g., IKEA's icon-only `"Track order"`, IRCC's `"Processing times"`). |
| **System 1B — Fast Micro-Plans** | **`0.02 ms`** per follow-up step | **1** for 3–4 steps | System 2 thinks once on a multi-step panel and caches up to 3 predictable follow-up steps so Firelens advances highlights instantaneously as you interact. |
| **System 2 — Deliberative Hybrid AI** *(Gemini Nano → Redacted Cloud Gemini)* | `~1–3 s` | Escalation only | Ambiguous, exploratory, or multi-hop tasks (e.g., YouTube `...more` → `Show transcript`, `"cheap desk under $200"`), plus automatic recovery whenever the page diverges or the user gets stuck. |

---

## Headline Benchmark Results (Baseline `main` vs. `whats-next`)

All numbers below are reproducible from this branch via `npm test` and `node benchmark/system1-benchmark.mjs`.

### 1. Speed & AI Cost Reduction (Before vs. After)

| Real-World Flow | Before (`main`) | Now (`whats-next`) | Improvement |
|---|---|---|---|
| **3-step Business Registration Form** *(Practice form)* | 3 LLM calls (`~2.9 s` wait) | **0 LLM calls (`~0.2 s`/step live)** | **100% fewer LLM calls · Works offline** |
| **3-step Preferences Checklist** *(System 1B Micro-Plan)* | 3 LLM calls (`~2.9 s` wait) | **1 LLM call (`~1.0 s` total)** | **67% fewer LLM calls · 2.9× faster** |
| **IKEA `"Track my order"` / IRCC `"Processing times"`** | 1 LLM call (`~1.0 s` wait) | **0 LLM calls (`0.17 ms` decision)** | **100% fewer LLM calls · Instant spotlight** |
| **Hard / Multi-Hop Tasks** *(YouTube `...more → Show transcript`)* | 2 LLM calls | **2 LLM calls** *(clean abstention)* | **0 wrong clicks · +0.006 ms abstention overhead** |

### 2. Precision & Safety (Why Fast Doesn't Mean Reckless)

Fast wrong highlights are worse than slow right ones. We tested **20 labeled scenarios** — 10 clear positives and **10 adversarial hard negatives** (exploratory price queries, ambiguous competing visa links, multi-hop hidden disclosures, competing forms, rejected/disabled targets) — plus mid-plan DOM divergence tests:

* **Precision on System 1A:** **`100%`** (`10 / 10` true positives, **`0 / 10` false positives**)
* **Abstention Accuracy on Hard Negatives:** **`100%`** (`10 / 10` cleanly handed off to System 2)
* **Mid-Plan Modal Divergence (System 1B Safety Valve):** When an unexpected dialog/modal or alert pops up mid-plan, System 1B **immediately discards** the remaining cached steps and wakes System 2.
* **Closed-Loop Friction Escalation:** If the local confusion detector spikes (`>= 0.65`) or the user clicks **`Wrong target`** on any System 1A/1B cue, Firelens rejects that control and automatically escalates to System 2.

### 3. Live End-to-End Verification (Real Chromium + Real Public Websites)

* **Live Chromium E2E on `https://firelens-practice.vercel.app/`** *(in `On-device only` mode — no Gemini Nano, no Cloud)*:
  * Completed all 3 steps (`Legal business name` → `Contact email` → `Submit registration` → **`Registration complete`**) with **`0` LLM calls**, **`218 ms`** Step 2 transition, and **`203 ms`** Step 3 transition.
* **Independent Blind Human-User Agent Test across 3 Real Sites:**
  * **Practice Form:** Guided all 3 steps smoothly; typing an invalid email (`"not-an-email"`) kept Firelens pinned on `Contact email` instead of jumping to disabled `Submit registration`, and advanced immediately once fixed.
  * **IKEA Singapore (`ikea.com/sg/en/`):** Instantly spotlighted IKEA's icon-only `"Track order"` button (`0` LLM calls) and cleanly abstained on `"Find a cheap wooden desk under $200"`.
  * **IRCC Canada (`canada.ca`):** Instantly spotlighted `"Processing times"` (`0` LLM calls) and cleanly abstained on `"Check eligibility and apply for a visitor visa"`.

### 4. Automated Test Suite

| Check | Result |
|---|---|
| Unit tests (`npm test`) | **66 / 66 passed** *(60 original + 6 new System 1A/1B tests)* |
| Chromium browser suites (`npm run test:browser`) | **4 / 4 passed** (`53 ms` Big Scan, `44 ms` Small Scan, `0` extension site requests) |
| 4-layer System 1 benchmark (`node benchmark/system1-benchmark.mjs`) | **All 4 layers passed** *(500-run micro-latency, 20-case safety matrix, paired `background.js` flows, live Chromium E2E)* |

---

## Key Code Changes in This Branch

* [`root/system1.js`](root/system1.js) — System 1A reflexes (`form_blocker`, `form_sequence`, `form_complete`, high-margin `lexical_match`) and System 1B micro-plan compiler/executor (`extractMicroPlan`, `createMicroPlan`, `advanceMicroPlan`).
* [`root/background.js`](root/background.js) — Dual-process pipeline (**System 1B → System 1A → System 2**) plus closed-loop friction and `Wrong target` escalation back to System 2.
* [`root/page-context.js`](root/page-context.js) — Privacy-safe boolean `filled` state (never reads input text), `dialogCount` for modal divergence checks, `input[type=submit]` value labels, and HUD self-occlusion fix.
* [`root/guidance-prompt.js`](root/guidance-prompt.js), [`root/firebase-guide.js`](root/firebase-guide.js), [`root/guidance-core.js`](root/guidance-core.js) — Optional `next_steps` micro-plan schema and `adaptive`-mode Nano-vs-Cloud readiness race fix.
* [`root/popup.js`](root/popup.js) — Transparent **`System 1A · Instant`** and **`System 1B · Fast plan`** source badges in the side panel.
* [`test/system1.test.js`](test/system1.test.js) & [`benchmark/system1-benchmark.mjs`](benchmark/system1-benchmark.mjs) — Automated unit tests and 4-layer benchmark runner.

---

## Run & Reproduce Locally

Use Node.js 22+ and Chromium/Chrome 139+:

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:browser
node benchmark/system1-benchmark.mjs
```

Load the built `dist/` folder via `chrome://extensions` → **Developer mode** → **Load unpacked** to try real-time System 1A/1B cues live in Chrome.

## License

MIT License — see [LICENSE](LICENSE).
