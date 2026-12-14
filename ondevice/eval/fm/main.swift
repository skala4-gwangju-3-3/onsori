// Ask the on-device model (the same Model.ask the app uses) a list of questions, no network, no WebView.
// Build: swiftc -O fm/main.swift ../apple/Shared/Model.swift -o fm      Run: fm <in.json> <out.json>
// in: [{id, instructions, prompt, props}]  out: [{id, answer | error (kind only), sec}]
import Foundation
import FoundationModels
let a = CommandLine.arguments
let asks = (try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: a[1])))) as? [[String: Any]] ?? []
guard case .available = SystemLanguageModel.default.availability else { print("model unavailable"); exit(2) }
var out: [[String: Any]] = []
for q in asks {
  let t0 = Date()
  var r: [String: Any] = ["id": q["id"] ?? ""]
  do { r["answer"] = try await Model.ask(q) } catch { r["error"] = Model.kind(of: error) }
  r["sec"] = Date().timeIntervalSince(t0)
  out.append(r)
}
try JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted]).write(to: URL(fileURLWithPath: a[2]))
