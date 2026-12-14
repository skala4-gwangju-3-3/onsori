// 표를 칸 단위로 읽기: RecognizeDocumentsRequest 로 사진마다 표의 행(칸을 ' | '로 이음)을 뽑는다.
// 실행: doc_ocr <out.json> <사진>...   -> [{file, sec, tableRows:[String]}]
import Foundation
import Vision
let a = CommandLine.arguments
var out: [[String: Any]] = []
for path in a.dropFirst(2) {
  let t0 = Date(); var rows: [String] = []; var err: String? = nil
  do {
    for o in try await RecognizeDocumentsRequest().perform(on: URL(fileURLWithPath: path)) {
      for t in o.document.tables { for row in t.rows { rows.append(row.map { $0.content.text.transcript }.joined(separator: " | ")) } }
    }
  } catch { err = "\(error)" }
  out.append(["file": (path as NSString).lastPathComponent, "sec": Date().timeIntervalSince(t0), "tableRows": rows, "error": err ?? NSNull()])
}
try JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted]).write(to: URL(fileURLWithPath: a[1]))
