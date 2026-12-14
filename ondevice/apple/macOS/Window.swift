// The Mac window: the shared shell in a resizable window, with photo files dropped onto it read like album picks.
import AppKit
import UniformTypeIdentifiers
import WebKit

/// A web view that takes image files dragged from Finder. Other drags are refused: the page has nothing to drop text on.
final class DropWebView: WKWebView {
  var onPhoto: ((URL) -> Void)?

  private func photo(_ info: NSDraggingInfo) -> URL? {
    let options: [NSPasteboard.ReadingOptionKey: Any] = [.urlReadingFileURLsOnly: true, .urlReadingContentsConformToTypes: [UTType.image.identifier]]
    return info.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: options)?.first as? URL
  }

  override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { photo(sender) == nil ? [] : .copy }
  override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { photo(sender) == nil ? [] : .copy }
  override func draggingExited(_ sender: NSDraggingInfo?) {}
  override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool { photo(sender) != nil }
  override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
    guard let url = photo(sender) else { return false }
    onPhoto?(url)
    return true
  }
  override func concludeDragOperation(_ sender: NSDraggingInfo?) {}
}

func makeWindow(_ shell: Shell) -> NSWindow {
  let web = DropWebView(frame: NSRect(x: 0, y: 0, width: 430, height: 860), configuration: shell.config)
  web.onPhoto = { [weak shell] in shell?.open(photo: $0) }
  let window = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
  window.title = "온소리"
  window.contentView = web
  window.center()
  shell.start(web)
  return window
}
