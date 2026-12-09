<!-- احمد ابوبكر حنفى عبدالخالق -->
# Pull request

## What and why

<!-- One paragraph: what changed and which problem it solves. -->

## Type

- [ ] Bug fix
- [ ] New feature
- [ ] Docs
- [ ] Tests / tooling
- [ ] Refactor (no behaviour change)

## Checklist

- [ ] `python3 -m pytest tests -q` passes
- [ ] `./scripts/verify_all.sh` passes (template freshness, compile, website)
- [ ] The alert rules still agree in NiFi, Spark and the website
- [ ] `python3 nifi/build_template.py --check` passes if the flow changed
- [ ] No real editor handles, IPs or comments in any file
- [ ] Docs updated when behaviour changed

## How it was verified

<!-- Commands, screenshots, captured output. -->

## Related issues

Closes #
