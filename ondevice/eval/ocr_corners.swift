// 안드로이드 조건 흉내: 표 인식 없이, 줄마다 네 귀퉁이만(ML Kit 의 getCornerPoints 와 같은 정보)으로 기울기를 바로잡을 수 있는가.
// 실행: ocr_corners <out.json> <사진>...  -> [{file, sec, lines:[{text, conf, c:[[x,y]x4] (픽셀, 위에서 아래로; 왼위·오른위·오른아래·왼아래)}]}]
import Foundation
import Vision
import AppKit
let a = CommandLine.arguments
var out: [[String: Any]] = []
for path in a.dropFirst(2) {
  guard let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { continue }
  let t0 = Date()
  let W = Double(cg.width), H = Double(cg.height)
  let req = VNRecognizeTextRequest(); req.recognitionLanguages = ["ko-KR", "en-US"]; req.recognitionLevel = .accurate; req.usesLanguageCorrection = true
  try? VNImageRequestHandler(cgImage: cg).perform([req])
  let lines: [[String: Any]] = (req.results ?? []).compactMap { o in
    guard let t = o.topCandidates(1).first else { return nil }
    let p = { (q: CGPoint) in [Double(q.x) * W, (1 - Double(q.y)) * H] }
    return ["text": t.string, "conf": Double(t.confidence), "c": [p(o.topLeft), p(o.topRight), p(o.bottomRight), p(o.bottomLeft)]]
  }
  out.append(["file": (path as NSString).lastPathComponent, "sec": Date().timeIntervalSince(t0), "lines": lines])
}
try JSONSerialization.data(withJSONObject: out).write(to: URL(fileURLWithPath: a[1]))
