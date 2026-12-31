#!/usr/bin/env bash
set -euo pipefail

output="${1:-public}"
npm run check -- --public-dir "$output"
node themes/hugo-mini/scripts/check-seo.mjs "$output" https://zavarov.com/
for asset in js/mermaid/mermaid.esm.min.mjs pagefind/pagefind.js pagefind/pagefind-entry.json; do
  test -s "$output/$asset" || { echo "Missing or empty $output/$asset" >&2; exit 1; }
done
