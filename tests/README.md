<!-- احمد ابوبكر حنفى عبدالخالق -->
# Tests

The offline suite -- **118 tests, no Java, Spark, NiFi, Kafka or browser
needed**. `pytest` runs the pure-Python rules, parses the generated NiFi
template, checks the Spark job's contract and audits the website's static
assets.

| File | Covers |
|---|---|
| `test_rules.py` | The shared rules: parsing, thresholds, priority, boundary cases (-5000 keeps, -4999 drops), mass-removal boundaries, and the fallback aggregation against `data/expected_counts.json` |
| `test_flow_template.py` | The generated NiFi XML equals `nifi/build_template.py:render()`, EL expressions are valid, the Kafka topic and the routing are correct |
| `test_spark_contract.py` | The Spark job keeps the assignment shape: Kafka source, explicit schema, watermark before the window, checkpoints, append mode, privacy drops, the `--packages` command |
| `test_website.py` | The dashboard: every icon reference is defined, no duplicate ids, no network assets, CSS/JS rules match the pipeline, manifest and service worker, and the demo data stays anonymised |
| `conftest.py` | Makes `spark/wiki_deletions_lib.py` importable -- no `__init__.py` needed |

Run them:

```bash
python3 -m pytest tests -q        # everything
python3 -m pytest tests/test_rules.py -q -k boundary
```

The suite is also what keeps the three rule implementations (NiFi EL, Spark
Python, website JS) equal: change one and the tests tell you which files are
now out of sync. CI runs the same command (`.github/workflows/ci.yml`).
