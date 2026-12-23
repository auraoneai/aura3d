#!/usr/bin/env bash
# make-docs.sh <git-ref> <out.tar.gz>: the docs tree both A/B arms get (run-c1.mjs --docs-root <unpacked dir>).
# llms.txt, docs/agents and the CLI skills at <git-ref>; AGENTS.md is the one create-aura3d ships to users, not this
# repository's internal policy file. Pages about working inside this repository are left out, and the script fails if a
# home path or an e-mail address is still in the tree, because everything here is sent to a model provider.
set -euo pipefail
REF="$1"; OUT="$2"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git archive "$REF" -- llms.txt docs/agents packages/aura3d-cli/skills | tar -x -C "$T"
git show "$REF:packages/create-aura3d/templates/starter-product/AGENTS.md" > "$T/AGENTS.md"
rm "$T"/docs/agents/{build-a-game,shipping-and-deploy,lessons-learned,new-game-checklist}.md
if grep -rnIE '/Users/[a-z]|/home/[a-z]+/|[A-Za-z0-9._-]+@[a-z0-9-]+\.(ai|com)\b|az-[a-z]+-[a-z]+' "$T"; then echo "personal or infrastructure detail in the docs tree" >&2; exit 1; fi
tar -czf "$OUT" -C "$T" .
