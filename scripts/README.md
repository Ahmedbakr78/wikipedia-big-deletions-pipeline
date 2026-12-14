<!-- احمد ابوبكر حنفى عبدالخالق -->
# Helper scripts

Every script here talks to the real public source or to the local services --
there is no data generator. Run them from the repository root.

| Script | What it does | Typical use |
|---|---|---|
| `smoke_test_source.sh` | One polite request to the MediaWiki API, checks that it returns records | Before starting the pipeline |
| `fetch_fallback.sh` | Pages the API, anonymises the handles and saves `data/fallback_recentchanges.json` | Refresh the fallback |
| `fetch_website_demo.py` | Pages a bigger sample into `website/data/demo-records.{json,js}` with provenance metadata | Make the dashboard dataset bigger |
| `build_expected_counts.py` | Runs the shared rules over the fallback and writes `data/expected_counts.json` | After refreshing the fallback |
| `verify_all.sh` | The full offline check: pytest, NiFi template check, Python compile | Before every commit |

Examples:

```bash
./scripts/smoke_test_source.sh
FORCE=1 ./scripts/fetch_fallback.sh   # FORCE=1: overwrite the committed data file
python3 scripts/fetch_website_demo.py --pages 100
python3 scripts/build_expected_counts.py
./scripts/verify_all.sh
```

Privacy: handles are replaced by salted pseudonyms before anything is written;
comments and page ids are never requested. See `docs/ETHICS.md`.
