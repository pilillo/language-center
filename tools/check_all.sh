#!/usr/bin/env bash
# Rebuild and check every course: any folder two levels down holding a course.json (e.g. greek/a1).
# Usage: tools/check_all.sh [--fetch | --no-facts]
#   --fetch     re-download the official sources first (sources/ is not in git: missing ones are downloaded anyway)
#   --no-facts  skip the fact check (CI on every push, to spare the source server)
# The smoke test needs jsdom: npm install --prefix /tmp/t jsdom marked@12.0.2 && export NODE_PATH=/tmp/t/node_modules
set -euo pipefail
cd "$(dirname "$0")/.."
status=0
for c in */*/course.json; do
  d=$(dirname "$c"); echo "== $d"
  if [ "${1:-}" != "--no-facts" ]; then python3 tools/check_facts.py "$d" ${1:-} | tail -1 || status=1; fi
  python3 tools/build.py "$d" --template tools/template.html || status=1
  if [ -n "${NODE_PATH:-}" ]; then node tools/smoke_test.js "$d" | tail -1 || status=1; node tools/audio_test.js "$d" | tail -1 || status=1; node tools/audio_texts.js "$d" --check | head -8 || status=1; fi
done
exit $status
