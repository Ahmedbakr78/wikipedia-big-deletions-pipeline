<!-- احمد ابوبكر حنفى عبدالخالق -->
# Documentation index

Every document in the project, grouped by what you need it for. The root
[`README.md`](../README.md) is the full project story; this page is the map.

## Start here

| Document | What it answers |
|---|---|
| [`../README.md`](../README.md) | The whole project: what it does, how it runs, results, FAQ, releases |
| [`SETUP.md`](SETUP.md) | Install Java/NiFi/Kafka/Spark, then run every stage |
| [`APP_GUIDE.md`](APP_GUIDE.md) | Every view and control of the control-room dashboard |
| [`ASSIGNMENT_CHECKLIST.md`](ASSIGNMENT_CHECKLIST.md) | Each course requirement, checked one by one |
| [`COVER_SHEET.md`](COVER_SHEET.md) | The submission cover sheet |

## Understand the design

| Document | What it answers |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | System context, components, data contracts, restart semantics, decisions |
| [`DATA_DICTIONARY.md`](DATA_DICTIONARY.md) | Every field and saved file shape |
| [`GLOSSARY.md`](GLOSSARY.md) | Every project term |
| [`FAQ.md`](FAQ.md) | The questions people actually ask |
| [`DIAGRAMS.md`](DIAGRAMS.md) | Index of every diagram, with what it shows |

## Verify it

| Document | What it answers |
|---|---|
| [`TEST_EVIDENCE.md`](TEST_EVIDENCE.md) | The six checklist tests, the deep checks, and where the evidence lives |
| [`FEATURES.md`](FEATURES.md) | The complete feature inventory |
| [`PERFORMANCE.md`](PERFORMANCE.md) | Cost shape, tuning and scaling |
| [`../CHANGELOG.md`](../CHANGELOG.md) | What changed in every release |

## Present it

| Document | What it answers |
|---|---|
| [`PRESENTATION.md`](PRESENTATION.md) | Slide-by-slide outline and the questions to be ready for |
| [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md) | A live or recorded demo, step by step |
| [`ROADMAP.md`](ROADMAP.md) | What shipped, what is next, what is only an idea |
| [`ETHICS.md`](ETHICS.md) | Privacy, data protection and attribution |

## Code and assets

| Folder | Contains |
|---|---|
| [`../nifi/`](../nifi/README.md) | The flow spec, the generated template, the deploy script |
| [`../kafka/`](../kafka/README.md) | Topic creation, producer and consumer helpers |
| [`../spark/`](../spark/README.md) | The streaming job, the shared rules, the submit script |
| [`../scripts/`](../scripts/README.md) | Data fetchers, the live bridge, verification helpers |
| [`../website/`](../website/README.md) | The dependency-free control-room dashboard |
| [`diagrams/`](diagrams/) | Eleven hand-written SVG diagrams |
| [`screenshots/`](screenshots/) | Real screenshots of the dashboard and NiFi |
| [`evidence/`](evidence/) | Captured output from real runs |

## Suggested reading order

1. **New to the project?** `../README.md` -> `ARCHITECTURE.md` -> `DIAGRAMS.md`.
2. **Running it?** `SETUP.md` -> `../run.sh` help -> `TEST_EVIDENCE.md`.
3. **Reviewing the dashboard?** `APP_GUIDE.md` -> `FEATURES.md`.
4. **Preparing the submission?** `ASSIGNMENT_CHECKLIST.md` -> `PRESENTATION.md` -> `DEMO_SCRIPT.md`.
