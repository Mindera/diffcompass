#!/usr/bin/env bash
# Assemble the GitHub Pages site into _site/ from site/ plus the repository's
# existing screenshots, demo video and brand assets (no copies are committed).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$root/_site}"
rm -rf "$out"
mkdir -p "$out/assets/images" "$out/assets/media" "$out/assets/brand"
cp "$root"/site/index.html "$root"/site/styles.css "$root"/site/main.js "$root"/site/cases.js "$out/"
cp "$root"/docs/images/*.png "$out/assets/images/"
cp "$root"/docs/media/diffcompass-demo.mp4 "$out/assets/media/"
cp "$root"/public/brand/* "$out/assets/brand/"
touch "$out/.nojekyll"
echo "Built site in $out"
