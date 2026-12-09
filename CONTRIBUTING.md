<!-- احمد ابوبكر حنفى عبدالخالق -->
# Contributing

Small course project, simple rules.

## Setup

```bash
pip install -r requirements-dev.txt
python3 -m pytest tests -q
```

## Before you push

Run every offline check:

```bash
./scripts/verify_all.sh
```

If you changed the NiFi spec, regenerate the template:

```bash
cd nifi && python3 build_template.py
```

If you changed the website demo data, regenerate both files:

```bash
python3 - <<'PY'
import json
payload = json.load(open("website/data/demo-records.json"))
records = payload["query"]["recentchanges"]
with open("website/data/demo-records.js", "w") as f:
    f.write("window.DEMO_RECORDS = ")
    json.dump(records, f, indent=2)
    f.write(";\n")
PY
```

## Style

- Python: 4 spaces, standard library first, no PySpark import in the rules lib.
- Shell: `set -euo pipefail`.
- Docs: one fact per table row, commands ready to copy.
- Never add identifiers of real people to fixtures -- anonymise handles.
