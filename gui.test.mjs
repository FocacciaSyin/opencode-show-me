import test from "node:test"
import assert from "node:assert/strict"
import ts from "typescript"
import { readFileSync } from "node:fs"
import { diagram } from "./comparison/html.ts"
import { activity, excerpt, parseSteps, chart, latestDiagram } from "./gui/steps.ts"
import { context } from "./gui/steps.ts"
import * as analysis from "./gui/analysis.ts"

const plan = { kind:"flow", summary:"修正後重試", nodes:["驗證","修正","發佈"], decision:0,
  edges:[[0,1,"失敗"],[1,0,"重試"],[0,2,"通過"]], frames:[[0,"failed"],[1,"done"]] }
test("概念示意逐條講解，不將假設的分支標成完成", () => {
  const p = analysis.parsePlan(JSON.stringify({...plan,frames:[],explanations:["找出問題","確認修正","通過才能發佈"]}))
  assert.deepEqual(analysis.lesson(p,2),{title:"概念示意｜驗證 → 發佈",detail:"通過才能發佈"})
  const source = analysis.drawPlan(p,2)
  assert.match(source,/linkStyle 2/)
  assert.doesNotMatch(source,/linkStyle [01]/)
  assert.match(analysis.drawPlan({...p,kind:"sequence"},1),/rect rgba.*\nN1->>N0/)
})
test("重試保留分支，未走過的路徑不標亮，拒絕越界", () => {
  const graph = analysis.drawPlan(analysis.parsePlan(JSON.stringify(plan)),1)
  assert.match(graph,/N0\{"驗證"\}/)
  assert.match(graph,/N1 -->\|重試\| N0/)
  assert.match(graph,/linkStyle 0 stroke:#d46767/)
  assert.doesNotMatch(graph,/linkStyle 2/)
  assert.throws(()=>analysis.parsePlan(JSON.stringify({...plan,frames:[[3,"done"]]})))
  assert.doesNotMatch(context([{type:"assistant",time:{completed:1},content:[{type:"reasoning",text:"內部"},{type:"text",text:"token=秘密"}]}]),/內部|秘密/)
})

test("合併連續讀取，圖表標示播放位置，原圖不跨提問", () => {
  const steps = activity([{type:"assistant",content:Array(6).fill({type:"tool",name:"read",state:{status:"completed"}})}])
  assert.deepEqual(steps, ["完成｜讀取檔案 × 6"])
  assert.match(chart(steps, true, 0), /rect rgba.*\nT-->>A: 完成/)
  assert.match(chart(["提問｜分析", ...steps], false, 1), /linkStyle 0/)
  const source = "flowchart TD\nA --> B{成功？}\nB --> C"
  const message = { type:"assistant",time:{completed:1},content:[{type:"text",text:"```mermaid\n"+source+"\n```"}] }
  assert.equal(latestDiagram([message]), source)
  assert.equal(latestDiagram([{type:"user"}, message]), undefined)
})

test("對話倒序轉時間軸，只保留可見內容、工具狀態與檔名", () => {
  const steps = activity([
    { type: "idle", outcome: "failed" },
    { type: "assistant", time: { completed: 1 }, content: [
      { type: "reasoning", text: "私密" },
      { type: "tool", name: "patch", state: { status: "completed", input: "私密" } },
      { type: "tool", name: "shell", state: { status: "error", content: "私密" } },
      { type: "tool", name: "read", state: { status: "running" } },
      { type: "text", text: "驗證未通過" },
    ], snapshot: { files: ["私密/a.ts"] } },
    { type: "user", text: "token=私密" },
  ])
  assert.deepEqual(steps, ["提問｜[遮蔽]", "完成｜套用修改", "失敗｜執行指令", "進行中｜讀取檔案",
    "助手｜驗證未通過", "變更 1 個檔案｜a.ts", "回合失敗"])
})

test("流程保留順序，限制步數與文字長度", () => {
  assert.deepEqual(parseSteps(" 開始\r\n\n結束 "), ["開始", "結束"])
  for (const input of ["一", "步\n".repeat(9), "a\n" + "字".repeat(61), "a\nb\u0000c"])
    assert.deepEqual(parseSteps(input), [])
})

test("模型輸出只作為文字", () => {
  const html = diagram(parseSteps("A&B\n</span><script>alert(1)</script>"))
  assert.match(html, /A&amp;B/)
  assert.match(html, /&lt;script&gt;/)
  assert.equal(html.match(/<script>/g).length, 1)
})

test("原生面板播放、暫停、換對話、減少動態和關閉時的計時器", async () => {
  const code = ts.transpileModule(readFileSync("gui/init.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}, jobs = new Set()
  const node = (props, children) => ({ ...props, children })
  const modules = {
    "@opencode/plugin": { default: { defineWindow: fn => fn } },
    "@opencode/ui": { default: { col: node, row: node, frame: node, markdown: node, canvas: node, text: s => s, button: node, virtualList: node } },
    "./steps.ts": { parseSteps, activity, excerpt, chart, latestDiagram, context },
    "./analysis.ts": analysis,
  }
  let request, onChange
  Function("require", "exports", "task", code)(id => modules[id], exports, {
    spawn(fn) { request = fn() },
    delay(seconds, fn) { jobs.add(fn); return { cancel: () => jobs.delete(fn) } },
  })
  let panel, action, now = 0, id = "a", reduced = false
  const services = {
    Layout: { OpenPanel() {} }, Sessions: { Routed: () => ({ id, providerId:"demo", modelId:"demo" }), Changed: { Connect(fn) { onChange = fn } } },
    Server: { async RequestAsync(method, path, body) {
      if (method === "POST") {
        assert.equal(path,"/api/experimental/generate/text")
        return {ok:true,json:{data:{text:body.prompt.includes("指定節點") ? "確認修正有效" : JSON.stringify(plan)}}}
      }
      assert.equal(method, "GET")
      assert.equal(path, "/api/session/a/message?order=desc&limit=30")
      return { ok: true, json: { data: [{ type: "user", text: "目前對話" }] } }
    } },
    App: { ReducedMotion: () => reduced }, System: { Now: () => now },
  }
  exports.default({
    GetService: name => services[name],
    CreateSignal: () => ({ Fire() {}, Version: () => 0 }),
    AddCommand() {}, AddCodeBlockAction: a => action = a, AddPanel: p => panel = p,
  })
  const render = () => panel.render({ Memo: (_, __, fn) => fn(), Handler: fn => fn }, { sessionId: id, width: 300 }).children
  const press = text => render()[2].children.find(b => b.text === text).onPress()
  function tick(ms) {
    now += ms
    assert.equal(jobs.size, 1)
    const [fn] = jobs
    jobs.delete(fn)
    fn()
  }
  action.run({ sessionId: id, code: "開始\n過程\n完成" })
  tick(1000)
  assert.deepEqual(render()[1].renderRow(0).children[1].shapes.at(-1).center, [10, 20])
  press("暫停")
  assert.equal(jobs.size, 0)
  press("繼續")
  tick(1000)
  assert.equal(render()[1].scrollToIndex, 1)
  press("下一步")
  assert.equal(render()[1].scrollToIndex, 2)
  press("上一步")
  press("重播")
  id = "b"
  tick(100)
  assert.equal(jobs.size, 0)
  reduced = true
  action.run({ sessionId: id, code: "其他\n完成" })
  assert.equal(jobs.size, 0)
  press("播放")
  tick(2000)
  assert.equal(render()[1].scrollToIndex, 1)
  assert.equal(jobs.size, 0)
  id = "a"
  assert.equal(render()[1].scrollToIndex, 0)
  press("重播")
  panel.onClose({ sessionId: "a" })
  assert.equal(jobs.size, 0)
  panel.onFocus({ sessionId: id })
  await request
  assert.equal(render()[1].children[2], "提問｜目前對話")
  render()[1].children[0].children[0].onPress()
  await request
  assert.match(render()[1].children[3].source,/重試/)
  render()[1].children[6].children[0].onPress()
  await request
  assert.equal(render()[1].children[7],"驗證｜確認修正有效")
  press("下一步")
  assert.equal(render()[1].children[7],undefined)
  onChange({ id, busy: true })
  const old = request
  onChange({ id, busy: false })
  assert.notEqual(request, old)
  panel.onClose({ sessionId: id })
  await request
  assert.equal(render()[1].text, "讀取最近對話")
})
