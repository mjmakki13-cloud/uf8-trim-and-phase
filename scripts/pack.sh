#!/bin/sh
# Copyright 2026 MoMakki Music. Licensed under the Apache License, Version 2.0 (see LICENSE).
# Builds UF8-Trim-and-Phase.lunaaddon from only the files the Add On loads. Packing the
# repository's root would also take the luna-builder-sdk/ submodule, the tests and the
# label maker. The folder inside the package keeps the name earlier versions used, so an
# update replaces the installed copy.
set -e
cd "$(dirname "$0")/.."
rm -rf build && mkdir -p "build/uf8-trim-phase/vendor"
cp index.html logic.js main.js manifest.json icon.png LICENSE NOTICE README.md "build/uf8-trim-phase/"
cp vendor/luna.global.js vendor/LICENSE vendor/NOTICE "build/uf8-trim-phase/vendor/"
rm -f UF8-Trim-and-Phase.lunaaddon
npx ua-builder pack "build/uf8-trim-phase" --no-vendor --out UF8-Trim-and-Phase.lunaaddon
rm -rf build
unzip -l UF8-Trim-and-Phase.lunaaddon
