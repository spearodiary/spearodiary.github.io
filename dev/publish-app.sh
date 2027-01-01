#!/bin/sh
# Copy the built site into the spearodiary.app repository (GitHub Pages, custom domain) and push.
# Run after dev/build.py and the tests. The old address (this repository) only moves visitors there.
set -e
SRC=$(cd "$(dirname "$0")/.." && pwd)
DST=${1:-/home/claude/spearodiary.app}
cd "$DST"
git pull -q --rebase 2>/dev/null || true
find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
for f in index.html free privacy termos app especies es icons data vendor manifest.webmanifest sw.js robots.txt sitemap.xml LICENSE googledfb16afa424bf9bc.html tamanhos-minimos-2026-02-26.pdf; do cp -R "$SRC/$f" .; done
echo spearodiary.app > CNAME
touch .nojekyll
git add -A
git commit -qm "${2:-Publish site}" || { echo "nothing to publish"; exit 0; }
git push -q origin HEAD:main
echo published
