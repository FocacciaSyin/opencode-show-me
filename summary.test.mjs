import { test } from "node:test"
import assert from "node:assert/strict"
import { clean, parseSummary, shouldUpdate, visualHint } from "./summary.ts"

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

test("過濾常見金鑰、控制字元與表情符號", () => {
  assert.equal(clean("token=abc \u0007\u{1f600}"), "[已遮蔽] ")
  assert.equal(clean("Bearer abc"), "[已遮蔽]")
})
