#!/bin/sh
set -eu
# Bundle the native bridge using the version recorded in package-lock.json.
if [ ! -x node_modules/.bin/esbuild ]; then
  echo 'Run npm ci before building web assets.' >&2
  exit 1
fi
rm -rf www
mkdir -p www
cp -r index.html *.js *.css manifest.webmanifest icons assets vendor www/
rm -f www/preview.html www/admin.html
node_modules/.bin/esbuild scripts/media-bridge.js --bundle --format=iife --platform=browser --outfile=www/media-bridge.js
