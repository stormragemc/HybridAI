# When the browser looks stuck

**30 November 2026.** We gave Playwright 40 short tasks across ten public services. Half asked it to browse normally. The other half told it where a person in the scenario would ask for help. We recorded the browser’s actual interactions and replayed the same traces through the disabled-control rule, v1, and v2.

All **40 of 40** scenarios produced usable traces. The scorer saw **798 active samples** and about **3 minutes 39 seconds of covered browser time**. Two scenarios, IKEA 04 and GitHub 27, were collected in separate targeted reruns after flaky public-page navigation.

| Policy | Help episodes matched | Help episodes missed | Routine runs with an alert | Unmatched alerts overall |
| --- | ---: | ---: | ---: | ---: |
| Disabled-control rule | 0 / 20 | 20 | 0 / 20 | 0 |
| v1 | 3 / 20 | 17 | 9 / 20 | 14 |
| v2 | 1 / 20 | 19 | 0 / 20 | 0 |

## Three moments worth looking at

- **W3C 32.** The script kept pressing Tab inside the modal while trying to reach controls outside it. v2 matched the help marker 1.86 seconds later. It stayed quiet during the two ordinary keyboard tasks.
- **IRCC 15.** The browser logged six document changes and five backtracks while the script moved back and forth between the permit overview and document list. v2’s eligible help score peaked around 0.002. The visits reached the recorder, but the model gave the pattern little weight in this trace.
- **ICA 20.** The script alternated searching and keyboard scanning for a visit-pass service. v2 briefly went above 0.65, without holding it for 500 ms. In the other 18 v2 misses there was no eligible threshold crossing at all.

The earlier [18-checkpoint browser run](BENCHMARKS.md#what-we-saw-in-chromium) sampled fixed moments in the browser. This pilot scored entire timelines using the same sustained policy as the research recorder. Taken together, they show v2 catching some obvious blocks while staying very quiet when the script gets lost gradually. The timing rule accounts for one miss in this batch.

## Where the runs happened

| Site | What we tried | Scope of the run |
| --- | --- | --- |
| IKEA Singapore | Find and compare desks, then struggle to find instructions or express a size constraint. | The public desk listing and product pages. |
| Wikipedia | Find a section, follow a related article, or keep returning and trying different in-page search terms. | Article pages, with genuine document visits. |
| MyCareersFuture | Locate career tools, then look repeatedly for a job listing or old quiz results. | The public CareersHorizon tools page. The job portal and CareersFinder app did not render reliably in this browser. |
| Canada IRCC | Find the document or application page, or switch between pages seeking an answer for an exchange student. | Public study-permit guidance only. |
| Singapore ICA | Find arrival-card and short-term visit-pass information, or struggle to locate an exception. | The public information and e-Services index. |
| NLB Singapore | Find the National Library and its opening hours, or search the location directory for a book or e-book. | The public locations directory and building page. The catalogue’s application shell did not render reliably. |
| GitHub Docs | Find pull-request instructions, or keep switching between merge-conflict approaches. | The public documentation. |
| W3C accessibility demos | Activate a tab normally, cycle among tabs without activating one, or get stuck in a modal. | Public interactive demos with their own scripts and styles. |
| USAJOBS | Type a job keyword and find the documents on a listing, then retry comparable searches or scan for a missing attachment. | The public search field and job announcement. |
| GOV.UK | Open the visa checker and choose a passport, change the selection repeatedly, or look for evidence about a licence address change. | Public form controls and an informational page. |

## What counts as a detection

Each stuck script puts a **Need help** marker at a planned step. That marker has no dependency on model output. The quiet scripts have no marker. Both capture the same numeric data the research recorder saves, with document history carried across same-origin navigation. Find-in-page is emulated through Chromium’s find API. The query itself is absent from the detector’s input, so the trace generally reflects accompanying movement and scrolling rather than the intent behind the query.

The frozen [shadow replay policy](BENCHMARKS.md#follow-a-person-through-a-task) requires a model score of 0.65 for at least 500 ms. It can match an offer up to two seconds before the marker and through the earlier of recovery or ten seconds after. An extra or late offer counts as unmatched. A quiet run with any offer also counts toward the quiet-run alarm count. The rules-only baseline uses the existing 0.85 disabled-control policy.

The recorded scenarios occupy the space between synthetic feature generation and human trials. They use real browser events and public content with scripted timing and labels. No participants were recruited, and comparing this batch gives no estimate of human recall or how often people would be interrupted in a typical hour. Routine labels also say only that the script was meant to proceed without help. The test left live Gemini and task-completion benefit open.

## Reproduce and inspect

Run from the repository root after [installing Playwright and esbuild](BENCHMARKS.md#reproduce-the-software-results).

```bash
npm run bench:pilot --silent
npm run bench:pilot --silent -- 13 15 29 32
```

Set `BENCH_PILOT_TRACES` to a file path to save the compressed recorder-format export. To re-score the checked-in traces, run:

```bash
gzip -dc benchmark/results/pilot-traces.json.gz > /tmp/friction-pilot-traces.json
npm run bench:sessions --silent -- scripted=/tmp/friction-pilot-traces.json
```

The runner uses short waits and two Chromium viewport sizes. Each task gets a disposable browser context. It restricts network requests to same-origin public reads and drops images, fonts, and media. For this run, it fetched current public HTML through HTTPS and rendered it in Chromium, keeping the W3C widget scripts and CSS. Most other site scripts and styles were blocked on that transport, so visual layouts and dynamic behaviour can differ from a normal browser. The scripts used public information, and no job or immigration applications were submitted. If a page moves, the runner reports its failure without counting the run as quiet.

[Per-task receipts, results, and match counts](../benchmark/results/pilot.json) · [Raw numeric traces](../benchmark/results/pilot-traces.json.gz)
