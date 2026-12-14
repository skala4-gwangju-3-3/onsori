// 온소리 for the Mac: one window, the web pages bundled under Contents/Resources/web.
import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate {
  let shell = Shell(root: Bundle.main.resourceURL!.appendingPathComponent("web"))
  var window: NSWindow?

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.mainMenu = mainMenu()
    window = makeWindow(shell)
    window?.makeKeyAndOrderFront(nil)
    NSApp.activate()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }

  func applicationWillTerminate(_ notification: Notification) { shell.clearDownloads() }
}

// Without a main menu ⌘Q, ⌘W, ⌘C, ⌘V and ⌘A do nothing.
func mainMenu() -> NSMenu {
  let app = NSMenu()
  app.addItem(withTitle: "온소리 종료", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
  // copy, paste and select all for keyboard and VoiceOver users
  let edit = NSMenu(title: "편집")
  edit.addItem(withTitle: "복사하기", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
  edit.addItem(withTitle: "붙여넣기", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
  edit.addItem(withTitle: "모두 선택", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
  let window = NSMenu(title: "윈도우")
  window.addItem(withTitle: "닫기", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
  let bar = NSMenu()
  for menu in [app, edit, window] {
    let item = NSMenuItem()
    item.submenu = menu
    bar.addItem(item)
  }
  return bar
}

let delegate = AppDelegate()
NSApplication.shared.delegate = delegate
NSApplication.shared.setActivationPolicy(.regular)
NSApplication.shared.run()
