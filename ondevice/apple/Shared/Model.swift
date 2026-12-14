// The page's one way to the on-device model (Apple Foundation Models). Text in, candidate ids out; it never leaves the device.
import Foundation
import FoundationModels
import WebKit

/// payload: { instructions, prompt, props: [{ name, type: string|int|enum|enums, values?, desc?, optional? }] }.
/// reply: { answer, ms } or { error, ms }. An error is not fatal: the page reads with its rules alone.
final class Model: NSObject, WKScriptMessageHandlerWithReply {
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                             replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
    guard let question = message.body as? [String: Any] else { return replyHandler(nil, "bad question") }
    // Apple Intelligence off, a device without it, or the model still downloading
    guard case .available = SystemLanguageModel.default.availability else { return replyHandler(["error": "unavailable", "ms": 0], nil) }
    Task { @MainActor in
      let t0 = Date()
      let ms = { Int(Date().timeIntervalSince(t0) * 1000) }
      do { replyHandler(["answer": try await Model.ask(question), "ms": ms()], nil) }
      catch { replyHandler(["error": Model.kind(of: error), "ms": ms()], nil) }
    }
  }

  // A schema built per photo: the candidate lists differ every time, so @Generable (fixed at compile time) does not fit.
  // An enum answer cannot fall outside its list: the model picks ids, it never writes a number.
  static func ask(_ q: [String: Any]) async throws -> [String: Any] {
    typealias S = DynamicGenerationSchema
    var named: [S] = []
    let props: [S.Property] = (q["props"] as? [[String: Any]] ?? []).compactMap { p in
      guard let name = p["name"] as? String else { return nil }
      let values = p["values"] as? [String] ?? []
      let schema: S
      switch p["type"] as? String {
      case "int": schema = S(type: Int.self)
      case "enum": schema = S(name: "E_" + name, anyOf: values); named.append(schema)
      case "enums": let one = S(name: "E_" + name, anyOf: values); named.append(one); schema = S(arrayOf: one)
      default: schema = S(type: String.self)
      }
      return S.Property(name: name, description: p["desc"] as? String, schema: schema, isOptional: p["optional"] as? Bool ?? false)
    }
    let schema = try GenerationSchema(root: S(name: "Reading", properties: props), dependencies: named)
    let session = LanguageModelSession(instructions: q["instructions"] as? String ?? "")
    let answer = try await session.respond(to: q["prompt"] as? String ?? "", schema: schema, options: GenerationOptions(temperature: 0)).content
    return (try JSONSerialization.jsonObject(with: Data(answer.jsonString.utf8))) as? [String: Any] ?? [:]
  }

  // The kind only: an error's description can quote the prompt, which is the paper's text.
  static func kind(of error: Error) -> String {
    guard let e = error as? LanguageModelSession.GenerationError else { return "failed" }
    switch e {
    case .guardrailViolation, .refusal: return "refused"
    case .unsupportedLanguageOrLocale: return "language"
    case .exceededContextWindowSize: return "too-long"
    case .assetsUnavailable: return "unavailable"
    default: return "failed"
    }
  }
}
