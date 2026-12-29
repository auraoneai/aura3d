// Supplies what a page cannot do for itself: real touches and screenshots. Files land in the test runner's Documents folder.
import XCTest

private struct Page: Codable { let id: String; let url: String; let shots: [Double]? }
private var shootCount = 0
private var photo: String?
private var finished = false

final class DeviceRun: XCTestCase {
  private let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
  private let pageList = ProcessInfo.processInfo.environment["A3D_PAGES"] ?? "[]"
  private lazy var pages = (try? JSONDecoder().decode([Page].self, from: Data(pageList.utf8))) ?? []

  override func setUp() { continueAfterFailure = true }

  private func shot(_ name: String) {
    let image = XCUIScreen.main.screenshot()
    try? image.image.jpegData(compressionQuality: 0.8)?.write(to: documents.appendingPathComponent("\(name).jpg"))
  }

  private func waitUntil(_ seconds: TimeInterval, _ condition: () -> Bool) -> Bool {
    let deadline = Date().addingTimeInterval(seconds)
    while !condition(), Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.1)) }
    return condition()
  }

  /// WKWebView: the app measures, this test touches and photographs.
  func testWebView() {
    XCTAssertFalse(pages.isEmpty, "A3D_PAGES is empty")
    let center = CFNotificationCenterGetDarwinNotifyCenter()
    CFNotificationCenterAddObserver(center, nil, { _, _, _, _, _ in shootCount += 1 }, "dev.aura3d.devices.shoot" as CFString, nil, .deliverImmediately)
    CFNotificationCenterAddObserver(center, nil, { _, _, _, _, _ in finished = true }, "dev.aura3d.devices.done" as CFString, nil, .deliverImmediately)
    for (index, page) in pages.enumerated() {
      for number in (page.shots ?? []).indices {
        CFNotificationCenterAddObserver(center, nil, { _, _, name, _, _ in photo = name?.rawValue as String? }, "dev.aura3d.devices.photo.\(index).\(number)" as CFString, nil, .deliverImmediately)
      }
    }
    let takePhoto = { [self] in
      guard let parts = photo?.split(separator: ".").suffix(2).compactMap({ Int($0) }), parts.count == 2, let at = pages[parts[0]].shots?[parts[1]] else { return }
      photo = nil
      shot("\(pages[parts[0]].id)-at\(Int(at))")
      CFNotificationCenterPostNotification(center, CFNotificationName("dev.aura3d.devices.taken" as CFString), nil, nil, true)
    }
    let app = XCUIApplication()
    app.launchEnvironment["A3D_PAGES"] = pageList
    app.launch()
    for (index, page) in pages.enumerated() {
      guard waitUntil(220, { takePhoto(); return shootCount > index || finished }), shootCount > index else { XCTFail("no measurement for \(page.id)"); break }
      shot("\(page.id)-play")
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
      _ = waitUntil(1.2) { false }
      shot("\(page.id)-tap")
      CFNotificationCenterPostNotification(center, CFNotificationName("dev.aura3d.devices.next" as CFString), nil, nil, true)
    }
    XCTAssertTrue(waitUntil(60) { finished }, "the app did not finish")
  }

  /// The real Safari app. Safari gives a test no script access, so this only photographs each page after 15 s and 35 s,
  /// touches it, and photographs it again. The phone's system log shows whether iOS ended the page for using too much memory.
  func testSafari() {
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    for page in pages {
      safari.open(URL(string: page.url)!)
      _ = waitUntil(15) { false }
      shot("safari-\(page.id)-early")
      _ = waitUntil(20) { false }
      shot("safari-\(page.id)-play")
      safari.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
      _ = waitUntil(1.5) { false }
      shot("safari-\(page.id)-tap")
      safari.terminate()
    }
  }
}
