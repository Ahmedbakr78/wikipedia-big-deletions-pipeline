# Convenience targets. Everything works without make too.
PY ?= python3

.PHONY: help test verify nifi-template coffee website clean

help:
	@echo "make test           run the offline test suite"
	@echo "make verify         run every offline check"
	@echo "make nifi-template  regenerate the NiFi template XML"
	@echo "make website        serve the dashboard on http://localhost:8080/website/"
	@echo "make clean          remove caches and Spark checkpoints"

test:
	$(PY) -m pytest tests -q

verify:
	./scripts/verify_all.sh

nifi-template:
	cd nifi && $(PY) build_template.py

website:
	$(PY) -m http.server 8080 --bind 127.0.0.1 --directory .

clean:
	rm -rf .pytest_cache checkpoints
	find . -name __pycache__ -type d -prune -exec rm -rf {} +
