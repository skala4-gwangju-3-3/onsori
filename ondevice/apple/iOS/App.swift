// 온소리 for iPhone: the shared shell (../Shared) in a SwiftUI window. Web files are staged into the app as web/.
import SwiftUI
import WebKit

@main
struct OnsoriApp: App {
  var body: some Scene {
    WindowGroup { WebView() }
  }
}

struct WebView: UIViewRepresentable {
  func makeCoordinator() -> Shell { Shell(root: Bundle.main.resourceURL!.appendingPathComponent("web")) }

  func makeUIView(context: Context) -> WKWebView {
    let web = WKWebView(frame: .zero, configuration: context.coordinator.config)
    context.coordinator.start(web)
    Backdrop.follow(web)
    return web
  }

  func updateUIView(_ web: WKWebView, context: Context) {}
}

/// What is around and over the page: the strips by the clock and the home bar, and the cover in the app switcher.
enum Backdrop {
  private static var colour: NSKeyValueObservation?
  private static let cover: UIView = {
    let view = UIView()
    view.backgroundColor = .systemBackground // until the page has a colour
    view.accessibilityElementsHidden = true
    return view
  }()

  static func follow(_ web: WKWebView) {
    // why: the strips take the page's colour (a dark page gets no white bands); the page itself stays inside them,
    // since a page drawn under the home bar puts its bottom buttons where a swipe leaves the app
    colour = web.observe(\.underPageBackgroundColor) { web, _ in
      web.window?.rootViewController?.view.backgroundColor = web.underPageBackgroundColor
      cover.backgroundColor = web.underPageBackgroundColor
    }
    // why: the app switcher keeps a picture of the screen as the app leaves; neither a reading nor the calendar preview
    // presented over it may be in it, so the cover goes on the window itself, above every presented screen
    let center = NotificationCenter.default
    center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in
      guard let window = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first
      else { return }
      cover.frame = window.bounds
      window.addSubview(cover)
    }
    center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
      cover.removeFromSuperview()
    }
  }
}
