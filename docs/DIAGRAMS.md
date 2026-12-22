<!-- احمد ابوبكر حنفى عبدالخالق -->
# Diagram index

All diagrams are plain SVG (or Mermaid, which GitHub renders inline), so they
work without a renderer, without fonts from the network, and in a printed
README.

## SVG diagrams (`docs/diagrams/`)

| File | Shows | Used in |
|---|---|---|
| [`architecture.svg`](diagrams/architecture.svg) | The whole system: source or fallback -> NiFi -> Kafka -> Spark -> console, with the rules strip and the privacy note | README, [ARCHITECTURE.md](ARCHITECTURE.md) |
| [`data-flow.svg`](diagrams/data-flow.svg) | One record: raw JSON -> delta -> rules -> Kafka message -> Spark aggregation | README |
| [`nifi-flow.svg`](diagrams/nifi-flow.svg) | The NiFi processor graph, including the fallback branch and the error dead letter | README, [ARCHITECTURE.md](ARCHITECTURE.md) |
| [`pipeline-sequence.svg`](diagrams/pipeline-sequence.svg) | Sequence of one record across the five actors, with what each stage does to it | README |
| [`rules-decision.svg`](diagrams/rules-decision.svg) | The decision tree of the three alert rules and their priority | README |
| [`spark-internals.svg`](diagrams/spark-internals.svg) | The Spark job: schema, clean, watermark, the windowed queries, checkpoints and append mode | README |
| [`deployment.svg`](diagrams/deployment.svg) | The local deployment: NiFi :8443, Kafka :9092, Spark local, the static dashboard, and the only external call (the API) | README |
| [`website-views.svg`](diagrams/website-views.svg) | The eight control-room views and the four shared layers behind them, plus the desktop/mobile chrome | [FEATURES.md](FEATURES.md), `website/README.md` |
| [`repo-map.svg`](diagrams/repo-map.svg) | Where everything lives: pipeline, product and tooling folders, plus the GitHub side | README |
| [`privacy-flow.svg`](diagrams/privacy-flow.svg) | One editor field across five stages, and what is stored, hashed or never requested | README, [ETHICS.md](ETHICS.md) |
| [`test-strategy.svg`](diagrams/test-strategy.svg) | The test suite: 133 checks in four files plus the six executed checklist runs | README, [TEST_EVIDENCE.md](TEST_EVIDENCE.md) |

## Mermaid diagrams (rendered by GitHub)

| Location | Diagram | Type |
|---|---|---|
| `README.md` | Architecture overview | `flowchart LR` |
| `README.md` | Spark streaming job | `flowchart LR` |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Architecture overview | `flowchart LR` |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Spark job | `flowchart LR` |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | One record sequence | `sequenceDiagram` |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Restart / checkpoint state | `stateDiagram-v2` |

## Conventions

- Colours: green = NiFi, amber = Kafka, rose = Spark, violet = rules/accent,
  grey = neutral.
- Solid arrows are data paths; dashed arrows are replacements (fallback) or
  optional paths.
- Every SVG has a `<title>` and `<desc>` for screen readers, and no external
  font or image references.
