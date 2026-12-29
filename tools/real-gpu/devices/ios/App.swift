// Opens each page in a WKWebView (Apple's WebKit engine, but NOT the Safari app) and writes Documents/results.json.
// The UI test supplies the page list, the real touches and the screenshots; the two talk through Darwin notifications,
// because accessibility queries during a measurement would slow the page down.
import UIKit
import WebKit

/// `shots`: seconds after ready at which to photograph the page, before its speed is measured.
struct Page: Codable { let id: String; let url: String; let shots: [Double]? }

func postDarwin(_ name: String) {
  CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName("dev.aura3d.devices.\(name)" as CFString), nil, nil, true)
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    application.isIdleTimerDisabled = true
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = RunnerController()
    window?.makeKeyAndVisible()
    return true
  }
}

final class RunnerController: UIViewController, WKNavigationDelegate, WKScriptMessageHandler {
  private static var nextRequested = false
  private static var photoTaken = false
  private var failure: String?
  private var memory: [String: Any]? // the last report from memory.js, kept when iOS ends the page
  private var memoryCurve: [[Any]] = []
  private var results: [[String: Any]] = []
  private var proxies: [String: (server: BuildProxy, port: UInt16)] = [:]
  private let started = ISO8601DateFormatter().string(from: Date())

  override var prefersStatusBarHidden: Bool { true }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(), nil, { _, _, _, _, _ in RunnerController.nextRequested = true },
      "dev.aura3d.devices.next" as CFString, nil, .deliverImmediately)
    CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(), nil, { _, _, _, _, _ in RunnerController.photoTaken = true },
      "dev.aura3d.devices.taken" as CFString, nil, .deliverImmediately)
    Task { await run() }
  }

  private func run() async {
    let list = ProcessInfo.processInfo.environment["A3D_PAGES"] ?? "[]"
    let pages = (try? JSONDecoder().decode([Page].self, from: Data(list.utf8))) ?? []
    let probe = (try? String(contentsOf: Bundle.main.url(forResource: "probe", withExtension: "js")!, encoding: .utf8)) ?? ""
    save()
    for (index, page) in pages.enumerated() {
      results.append(await visit(page, index: index, probe: probe))
      save()
    }
    postDarwin("done")
  }

  /// A Pages build address with /aura3d/ in it is served through BuildProxy; every other address is opened as it is.
  private func address(_ text: String) async -> URL? {
    guard var parts = URLComponents(string: text), let host = parts.host, host.hasSuffix(".pages.dev"), parts.path.hasPrefix("/aura3d/") else { return URL(string: text) }
    if proxies[host] == nil, let server = try? BuildProxy(upstream: "https://" + host), let port = await server.start() { proxies[host] = (server, port) }
    guard let port = proxies[host]?.port else { return nil }
    parts.scheme = "http"
    parts.host = "127.0.0.1"
    parts.port = Int(port)
    return parts.url
  }

  private var thermal: String { ["nominal", "fair", "serious", "critical"][min(ProcessInfo.processInfo.thermalState.rawValue, 3)] }

  private func visit(_ page: Page, index: Int, probe: String) async -> [String: Any] {
    failure = nil
    memory = nil
    memoryCurve = []
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.allowsInlineMediaPlayback = true
    config.userContentController.addUserScript(WKUserScript(source: probe, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    if page.url.contains("#a3d-memory"), let file = Bundle.main.url(forResource: "memory", withExtension: "js"), let source = try? String(contentsOf: file, encoding: .utf8) {
      config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
      config.userContentController.add(self, name: "a3dMemory")
    }
    let web = WKWebView(frame: view.bounds, configuration: config)
    web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    web.navigationDelegate = self
    web.scrollView.contentInsetAdjustmentBehavior = .never
    view.addSubview(web)
    defer { web.stopLoading(); web.removeFromSuperview() }

    var out: [String: Any] = ["id": page.id, "url": page.url, "ready": false, "thermalAtStart": thermal]
    if let url = await address(page.url) { web.load(URLRequest(url: url)) } else { failure = "the build proxy did not start" }
    let deadline = Date().addingTimeInterval(60)
    while Date() < deadline, failure == nil {
      if let ms = await js(web, "return window.__a3dProbe ? window.__a3dProbe.state().readyMs : null") as? Double { out["readySeconds"] = ms / 1000; break }
      await sleep(0.25)
    }
    out["ready"] = await js(web, "return document.body.dataset.aura3dReady === 'true'") as? Bool ?? false
    if let shots = page.shots { out["photos"] = await photograph(web, index, shots) }
    await sleep(3)
    out["fps"] = await js(web, "return await window.__a3dProbe.fps(8000)") ?? NSNull()
    out["thermalAfterMeasuring"] = thermal
    _ = await js(web, "await window.__a3dProbe.gpu(); return true")

    RunnerController.nextRequested = false
    postDarwin("shoot")
    let shotDeadline = Date().addingTimeInterval(40)
    while !RunnerController.nextRequested, Date() < shotDeadline { await sleep(0.2) }
    if !RunnerController.nextRequested { out["touchNote"] = "the UI test did not answer within 40 s" }

    out["state"] = await js(web, "return window.__a3dProbe.state()") ?? NSNull()
    out["tapReachedPage"] = await js(web, "return window.__a3dProbe.state().taps.some((t) => t.trusted)") as? Bool ?? false
    out["thermalStatus"] = thermal
    if let failure { out["failure"] = failure }
    if let memory { out["memory"] = memory; out["memoryCurve"] = memoryCurve }
    config.userContentController.removeAllScriptMessageHandlers()
    return out
  }

  /// Asks the UI test for a picture at each time and records the page's own clock when it was asked for and when it was taken.
  private func photograph(_ web: WKWebView, _ index: Int, _ shots: [Double]) async -> [[String: Any]] {
    let clock = "const s = window.__a3dProbe.state(); return s.readyMs === null ? null : (performance.now() - s.readyMs) / 1000"
    var photos: [[String: Any]] = []
    for (number, at) in shots.enumerated() {
      guard failure == nil, let now = await js(web, clock) as? Double else { break }
      await sleep(max(0, at - now))
      let asked = await js(web, clock) ?? NSNull()
      RunnerController.photoTaken = false
      postDarwin("photo.\(index).\(number)")
      let deadline = Date().addingTimeInterval(8)
      while !RunnerController.photoTaken, Date() < deadline { await sleep(0.05) }
      photos.append(["at": at, "asked": asked, "taken": await js(web, clock) ?? NSNull(), "ok": RunnerController.photoTaken])
    }
    return photos
  }

  // A hung page must not hang the run: every call gives up after 20 s.
  private func js(_ web: WKWebView, _ body: String) async -> Any? {
    await withCheckedContinuation { (done: CheckedContinuation<Any?, Never>) in
      var finished = false
      let finish: (Any?) -> Void = { value in if !finished { finished = true; done.resume(returning: value is NSNull ? nil : value) } }
      web.callAsyncJavaScript(body, arguments: [:], in: nil, in: .page) { result in
        if case .success(let value) = result { finish(value) } else { finish(nil) }
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 20) { finish(nil) }
    }
  }

  private func sleep(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9)) }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let text = message.body as? String, let report = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
    memory = report
    memoryCurve.append([report["ms"] ?? 0, report["totalMB"] ?? 0])
  }

  func webViewWebContentProcessDidTerminate(_ web: WKWebView) { failure = "WebKit ended the page process (usually memory)" }
  func webView(_ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failure = "load failed: \(error.localizedDescription)" }

  private func save() {
    var info = utsname()
    uname(&info)
    let machine = withUnsafeBytes(of: &info.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    #if targetEnvironment(simulator)
    let kind = "simulated"
    #else
    let kind = "real device"
    #endif
    let report: [String: Any] = [
      "kind": kind, "browser": "WKWebView in a test app (WebKit engine, NOT the Safari app)", "model": machine,
      "deviceName": UIDevice.current.model, "os": "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)",
      "gpu": MTLCreateSystemDefaultDevice()?.name ?? "none", "lowPowerMode": ProcessInfo.processInfo.isLowPowerModeEnabled,
      "maxRefreshHz": UIScreen.main.maximumFramesPerSecond, "startedAt": started, "results": results
    ]
    let file = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("results.json")
    try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]).write(to: file)
  }
}
