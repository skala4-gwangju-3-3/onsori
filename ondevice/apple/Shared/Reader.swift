// Photo -> lines of text for the brain (pipeline.js). Apple Vision on the device; nothing is logged or kept.
import Foundation
import ImageIO
import Vision
import WebKit

/// payload: { image: base64 JPEG/PNG, region?: [x, y, w, h] in pixels from the top left }.
/// reply: { lines: [{ text, conf, c: [[x, y] x4] }], tableRows: ["name | value"], ms } — corners in pixels from the top left,
/// top-left, top-right, bottom-right, bottom-left, the same shape ML Kit gives on Android so both take the same deskew.
/// A region reads that part alone (no tables): a second look at one amount or date line.
final class Reader: NSObject, WKScriptMessageHandlerWithReply {
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                             replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
    guard let body = message.body as? [String: Any], let b64 = body["image"] as? String, let data = Data(base64Encoded: b64),
          let source = CGImageSourceCreateWithData(data as CFData, nil), let photo = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else { return replyHandler(nil, "bad image") }
    var image = photo
    if let r = body["region"] as? [Double], r.count == 4 {
      guard let part = photo.cropping(to: CGRect(x: r[0], y: r[1], width: r[2], height: r[3]).integral) else { return replyHandler(nil, "bad region") }
      image = part
    }
    let whole = image === photo, t0 = Date()
    Task.detached(priority: .userInitiated) {
      let lines = Reader.lines(in: image)
      let table = whole ? await Reader.tableRows(in: image) : []
      let ms = Int(Date().timeIntervalSince(t0) * 1000)
      await MainActor.run { replyHandler(["lines": lines, "tableRows": table, "ms": ms], nil) }
    }
  }

  nonisolated static func lines(in image: CGImage) -> [[String: Any]] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["ko-KR", "en-US"]
    request.usesLanguageCorrection = true
    try? VNImageRequestHandler(cgImage: image).perform([request])
    let w = Double(image.width), h = Double(image.height)
    let px = { (p: CGPoint) in [Double(p.x) * w, (1 - Double(p.y)) * h] } // Vision: 0...1 from the bottom left
    return (request.results ?? []).compactMap { o in
      guard let best = o.topCandidates(1).first else { return nil }
      return ["text": best.string, "conf": Double(best.confidence), "c": [px(o.topLeft), px(o.topRight), px(o.bottomRight), px(o.bottomLeft)]]
    }
  }

  // Table rows "name cell | value cell": a tilted or upside-down table still pairs the right cells (measured on tilted and upside-down test pictures).
  nonisolated static func tableRows(in image: CGImage) async -> [String] {
    guard let docs = try? await RecognizeDocumentsRequest().perform(on: image) else { return [] }
    return docs.flatMap { $0.document.tables.flatMap { $0.rows.map { $0.map { $0.content.text.transcript }.joined(separator: " | ") } } }
  }
}
