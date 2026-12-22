import { test } from "node:test"
import assert from "node:assert/strict"
import { clean, isDiagram, parseSummary, shouldUpdate, summaryModel, visualHint, visualMarkdown } from "./summary.ts"

test("提供圖解指引，缺失時標明技能名稱", () => {
  assert.match(visualHint({ content: "A --> B / C" }), /A --> B \/ C/)
  assert.equal(visualHint(), "缺少 show-me Skill")
})

test("首次更新、去重、致謝與決策反轉", () => {
  assert.equal(shouldUpdate("", "1", "了解", false), true)
  assert.equal(shouldUpdate("1", "1", "重做", true), false)
  assert.equal(shouldUpdate("1", "2", "謝謝！", false), false)
  assert.equal(shouldUpdate("1", "2", "了解", true), true)
  assert.equal(shouldUpdate("1", "2", "放棄 A 改用 B", false), true)
})

test("圖解、決策及摘要必須同時有效", () => {
  const summary = { goal: "更換模型", decisions: "跟隨", delta: "-固定\n+跟隨", visual: "A --> B" }
  assert.deepEqual(parseSummary("```json\n" + JSON.stringify(summary) + "\n```"), summary)
  assert.throws(() => parseSummary('{"goal":"資料不足"}'))
  assert.throws(() => parseSummary("無效"))
  assert.throws(() => parseSummary(JSON.stringify({ ...summary, visual: "\u{1f600}" })))
})

test("討論結論可有可無，有內容才保留", () => {
  const summary = { goal: "A", decisions: "B", delta: "C", visual: "A --> B" }
  assert.equal(parseSummary(JSON.stringify({ ...summary, discussion: " token=abc 結論 " })).discussion, "[已遮蔽] 結論")
  for (const discussion of ["", " ", null, ["x"]])
    assert.deepEqual(parseSummary(JSON.stringify({ ...summary, discussion })), summary)
})

test("過濾常見金鑰、控制字元與表情符號", () => {
  assert.equal(clean("token=abc \u0007\u{1f600}"), "[已遮蔽] ")
  assert.equal(clean("Bearer abc"), "[已遮蔽]")
})

test("去掉圖解外層圍欄，並分辨 Mermaid 與舊版純文字圖解", () => {
  const summary = { goal: "A", decisions: "B", delta: "C", visual: "```mermaid\nflowchart LR\n  A --> B\n```" }
  assert.equal(parseSummary(JSON.stringify(summary)).visual, "flowchart LR\n  A --> B")
  assert.throws(() => parseSummary(JSON.stringify({ ...summary, visual: "```mermaid\n```" })))
  for (const prefix of ["%% 說明\n", "%%{init: {}}%%\n%% 說明\n", "%% 說明\n%%{init: {\n  \"theme\": \"base\"\n}}%%\n", "---\ntitle: 標題\n---\n", "---\ntitle: 標題\n---\n%% 說明\n"])
    assert.equal(parseSummary(JSON.stringify({ ...summary, visual: prefix + "flowchart LR\n  A --> B" })).visual, "flowchart LR\n  A --> B")
  assert.equal(isDiagram("Flowchart LR\n  A --> B"), true)
  assert.equal(isDiagram("flowchart LR\n  A --> B"), true)
  assert.equal(isDiagram("sequenceDiagram\n  A->>B: hi"), true)
  assert.equal(isDiagram("stateDiagram-v2\n  [*] --> A"), true)
  assert.equal(isDiagram("大首頁\n  |\n  v"), false)
})

test("圖文混排保持原樣，單張圖補上圍欄，舊版純文字不當成圖", () => {
  const diagram = "```mermaid\nflowchart TD\n  A --> B\n```"
  const summary = { goal: "A", decisions: "B", delta: "C" }
  for (const visual of [`結論\n### 步驟\n說明\n${diagram}`, `${diagram}\n### 前後\n${diagram}`])
    assert.equal(visualMarkdown(parseSummary(JSON.stringify({ ...summary, visual })).visual), visual)
  assert.equal(visualMarkdown(parseSummary(JSON.stringify({ ...summary, visual: diagram })).visual), diagram)
  assert.equal(visualMarkdown("首頁\n  |\n  v"), undefined)
  // 模型有時會把整份內容再包一層圍欄，語言可能不寫或寫 text，要拿掉才畫得出圖。
  const mixed = `結論\n### 步驟\n說明\n${diagram}`
  for (const lang of ["markdown", "md", "text", ""])
    assert.equal(parseSummary(JSON.stringify({ ...summary, visual: "```" + lang + "\n" + mixed + "\n```" })).visual, mixed)
  // 開頭的文字區塊自己有結尾，後面才接圖；這不是外層圍欄，不能拿掉。
  for (const lang of ["markdown", "text", ""]) {
    const separate = "```" + lang + "\n範例\n```\n" + diagram
    assert.equal(parseSummary(JSON.stringify({ ...summary, visual: separate })).visual, separate)
  }
})

test("沒有更輕的強度可選時保留目前的思考強度", () => {
  const model = { id: "m", providerID: "p", variant: "high" }
  assert.deepEqual(summaryModel(() => model, ["high"]), model)
})

test("指定的摘要模型填錯時改用目前模型", () => {
  const pick = configured => summaryModel(() => ({ id: "m", providerID: "p", variant: "high" }), ["low"], configured)
  const fallback = { id: "m", providerID: "p", variant: "low" }
  for (const bad of ["fast", null, {}, { providerID: "x" }, { providerID: "x", modelID: "y" }, { providerID: "", id: "y" }, { providerID: " ", id: "y" }, { providerID: "x", id: " " },
    { providerID: "x", id: "y", variant: 1 }, { providerID: "x", id: "y", variant: "" }])
    assert.deepEqual(pick(bad), fallback)
  assert.deepEqual(pick({ providerID: "x", id: "y" }), { providerID: "x", id: "y" })
})

test("沒有 low 時改用更輕的強度", () => {
  const pick = variants => summaryModel(() => ({ id: "m", providerID: "p", variant: "high" }), variants).variant
  assert.equal(pick(["none", "high"]), "none")
  assert.equal(pick(["none", "minimal", "high"]), "minimal")
})

test("目前強度比 low 更輕時不調高，未指定或較強時降為 low", () => {
  const pick = variant => summaryModel(() => ({ id: "m", providerID: "p", variant }), ["none", "minimal", "low", "high"]).variant
  assert.deepEqual(["none", "minimal", "low", "high", undefined].map(pick), ["none", "minimal", "low", "low", "low"])
})
