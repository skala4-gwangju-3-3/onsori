// 온소리 for iPhone: the shared shell (../Shared) in a SwiftUI window. Web files are staged into the app as web/.
import SwiftUI
import WebKit

@main
struct OnsoriApp: App {
  var body: some Scene {
    WindowGroup { Root() }
  }
}

struct Root: View {
  @Environment(\.scenePhase) private var phase

  var body: some View {
    ZStack {
      WebView()
      // why: the app switcher keeps a picture of the screen as the app leaves; a reading must not be in it
      if phase != .active {
        Color(uiColor: .systemBackground).ignoresSafeArea().accessibilityHidden(true)
      }
    }
  }
}

struct WebView: UIViewRepresentable {
  func makeCoordinator() -> Shell { Shell(root: Bundle.main.resourceURL!.appendingPathComponent("web")) }

  func makeUIView(context: Context) -> WKWebView {
    let web = WKWebView(frame: .zero, configuration: context.coordinator.config)
    context.coordinator.start(web)
    return web
  }

  func updateUIView(_ web: WKWebView, context: Context) {}
}
