#!/bin/sh
set -e
cd "$(dirname "$0")"
npx esbuild src/app.js --bundle --minify --format=esm --target=es2020,safari15 --outfile=docs/app.js
cp src/index.html src/manifest.webmanifest docs/
[ -f docs/config.js ] || cp src/config.js docs/config.js
sed "s/__BUILD__/$(date +%Y%m%d%H%M%S)/" src/sw.js > docs/sw.js
touch docs/.nojekyll
