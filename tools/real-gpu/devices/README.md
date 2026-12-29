# Real phones

Opens pages of the live site on real phones and records, per page: device, OS, browser, graphics backend and renderer, seconds until `document.body.dataset.aura3dReady` is
`"true"`, animation frames per second over 8 s, errors, failed requests, whether a real touch reached the page, and two screenshots (before and after the touch).

The phones belong to Google Device Run (project `auraone-493412`, through `~/.local/bin/gcloud-credits`). A physical phone costs $0.083 a minute until April 2027, then $0.20.
Run `auraone-cost-guard cloud-preflight` first. All live games plus a few extra pages take 20 to 50 minutes per phone.

```sh
node tools/real-gpu/devices/run.mjs --platform android --binary tools/real-gpu/devices/build/a3d-android                          # every live game, Galaxy A54
node tools/real-gpu/devices/run.mjs --platform ios --binary tools/real-gpu/devices/build/iphoneos.zip --games top-tennis,bank-shot  # iPhone 18 Pro
```

`--extra pages.json` adds other pages (`[{ "id", "url" }]`); keep unlisted addresses in a file outside the repo. `--base` points at a preview, `--device` picks another phone
(`gcloud-credits beta device-run devices list`), `--collect SESSION` fetches a run that already finished. Results land in `out/` (not in git): `results.md`, `results.json`, screenshots.

## What is really tested

| Platform | Browser | How |
| --- | --- | --- |
| Android | The phone's own **Chrome**, at the version the lab has installed | `android/` runs on the phone as the shell user. A proxy on the phone passes the live site through and adds `probe.js` to the HTML; Chrome's test flags send only the tested hosts to it. HTTP/3 is off and page HTML is not cached |
| Android, `--plain` | The same Chrome, no proxy and no probe | Control run: screenshots, peak memory and crashes only. Use it before blaming a page for a failure |
| iOS, `testWebView` | **WKWebView** in a test app: Apple's WebKit engine, **not the Safari app** | `ios/App.swift` measures, `ios/UITests.swift` touches and photographs |
| iOS, `testSafari` | The **Safari app** | Screenshots and touches only: Safari gives a test no script access, so there are no numbers |

- Frames per second counts animation callbacks. A game that skips drawing on some of them shows fewer new images than the number says.
- Read the frame rate together with "ready": a page that failed to load shows a light error screen, often at 60.
- "Tap" means a touch from the operating system reached the page. It does not prove the game reacted; compare the two screenshots.
- WKWebView allows 60 frames a second by default, so 60 is the ceiling there.
- Neither Google service has an iPad (checked 2026-12-28). An iPad Simulator run is labelled "simulated" and says nothing about iPad speed.

## Pictures at fixed times

Give a page `"shots": [5, 9, 13]` in the `--extra` file to photograph it that many seconds after it is ready (`<id>-at5` and so on); its speed is measured after the last picture.
`photos` in `results.json` records the page's own clock for each one. A slow page can be a little late.

## Old build against new build

An address like `https://<build>.aura3d.pages.dev/aura3d/apps/<game>/?autoplay=1` is served through a proxy on the phone (`ios/BuildProxy.swift`, `android/proxy.go`) at the
production path; opened directly, a Pages build never gets ready. List both builds in one `--extra` file, alternate the order (old, new, new, old) and end both addresses with
`#a3d-no-webgpu` to compare on WebGL2: a phone slows down as it warms up, and iOS sometimes refuses WebGPU and falls back. `thermalAtStart` and `thermalStatus` are recorded per page.

## Memory on iOS

iOS ends a page that uses more than about 2 GB, without a breakdown. End an address with `#a3d-memory` and `memory.js` counts the page's big allocations by kind, file and
call site; `results.json` keeps the last report before the page died. `#a3d-memory-tiny-images` decodes every image at an eighth of its size and `#a3d-memory-one-by-one` fetches
one model file at a time, to see which of the two keeps a page alive. Ending an address with `#a3d-no-webgpu` hides WebGPU, to compare the two backends on one phone.

## Build (remote only)

- Android, on any Linux machine with Go 1.22 or newer: `cd android && GOOS=android GOARCH=arm64 CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o ../build/a3d-android .`
- iOS, on a remote Mac with Xcode and XcodeGen: `ios/build.sh`, then copy `ios/build/iphoneos.zip` here. No Apple certificate is needed; Device Run signs the bundles itself.
