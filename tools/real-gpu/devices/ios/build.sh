#!/usr/bin/env bash
# Builds build/ios.zip (Debug-iphoneos + .xctestrun) for Google Device Run. Run it on a remote Mac with Xcode, never on the owner's.
# Needs xcodegen on PATH. Signs ad hoc: Device Run signs the bundles again with its own profile before installing them.
set -euo pipefail
cd "$(dirname "$0")"
sdk="${1:-iphoneos}" # or iphonesimulator
xcodegen generate --quiet
xcodebuild build-for-testing -project A3DDevices.xcodeproj -scheme A3DDevices -sdk "$sdk" -destination "generic/platform=$([ "$sdk" = iphoneos ] && echo iOS || echo 'iOS Simulator')" \
  -derivedDataPath build/dd -jobs 2 -quiet CODE_SIGNING_ALLOWED=NO
products="build/dd/Build/Products"
if [ "$sdk" = iphoneos ]; then
  find "$products/Debug-iphoneos" \( -name '*.framework' -o -name '*.dylib' -o -name '*.xctest' \) -prune -print0 | xargs -0 -n1 codesign --force --sign - --timestamp=none
  for app in "$products"/Debug-iphoneos/*.app; do codesign --force --sign - --timestamp=none "$app"; codesign --verify --deep "$app"; done
fi
rm -f build/*.zip
(cd "$products" && zip -qry "$OLDPWD/build/$sdk.zip" "Debug-$sdk" ./*.xctestrun)
ls -l build/*.zip
