import test from "node:test"
import assert from "node:assert/strict"
import ts from "typescript"
import { readFileSync } from "node:fs"
import { diagram } from "./comparison/html.ts"
import * as steps from "./gui/steps.ts"
import * as analysis from "./gui/analysis.ts"

const { activity, parseSteps, chart, latestDiagram, keyHint, context, digest, clock } = steps
const role = { kind:"role", title:"登入互動", nodes:["使用者","網站","資料庫"], edges:[[0,1,"送出帳密"],[1,2,"查詢帳號"],[1,0,"登入結果"]], frames:[] }
const flow = { kind:"flow", nodes:["驗證","修正","發佈"], decision:0,
  edges:[[0,1,"失敗"],[1,0,"重試"],[0,2,"通過"]], frames:[[0,"failed"],[1,"done"]] }
const plans = { summary:"修正後重試", views:[role, flow] }
const parse = value => analysis.parsePlans(JSON.stringify(value))

test("概念示意逐條講解，不將假設的分支標成完成", () => {
  const [r, p] = parse({ ...plans, views: [role, { ...flow, frames: [], explanations: ["找出問題","確認修正","通過才能發佈"] }] }).views
  assert.deepEqual(analysis.lesson(p,2),{title:"概念示意｜驗證 → 發佈",detail:"通過才能發佈"})
  const source = analysis.drawPlan(p,2)
  assert.match(source,/linkStyle 2/)
  assert.doesNotMatch(source,/linkStyle [01]/)
  assert.match(analysis.drawPlan(r,1),/^sequenceDiagram\nparticipant N0 as 使用者[\s\S]*rect rgba.*\nN1->>N2: 查詢帳號/)
  assert.equal(analysis.stepsOf(r), 3)
})

test("重試保留分支，未走過的路徑不標亮，總覽不標亮任何一步", () => {
  const [, p] = parse(plans).views
  const graph = analysis.drawPlan(p,1)
  assert.match(graph,/N0\{"驗證"\}/)
  assert.match(graph,/N1 -->\|重試\| N0/)
  assert.match(graph,/linkStyle 0 stroke:#d46767/)
  assert.doesNotMatch(graph,/linkStyle 2/)
  assert.equal(analysis.stepsOf(p), 2)
  assert.match(analysis.drawPlan(p),/linkStyle 0 stroke:#d46767,stroke-width:2px\nlinkStyle 1 stroke:#369b79,stroke-width:2px$/)
  assert.doesNotMatch(context([{type:"assistant",time:{completed:1},content:[{type:"reasoning",text:"內部"},{type:"text",text:"token=秘密"}]}]),/內部|秘密/)
})

test("最多留兩張不同種類的圖，格式不對的略過，全部不對才算失敗", () => {
  const bad = { ...flow, frames: [[3,"done"]] }
  assert.deepEqual(parse({ ...plans, views: [bad, role, role, flow, { kind:"steps", lines:["甲","乙"] }] }).views.map(v => v.kind), ["role", "flow"])
  assert.throws(() => parse({ summary: "無", views: [bad] }))
  assert.throws(() => parse({ summary: "", views: [role] }))
  // 模型多寫右括號或少寫結尾時，補正後照常使用；結論保留標點。
  const text = JSON.stringify(plans)
  assert.deepEqual(analysis.parsePlans(text.replace(/\}(?=,\{"kind"|\]\}$)/g, "}}")), parse(plans))
  assert.deepEqual(analysis.parsePlans(text.slice(0, -2)), parse(plans))
  // 停在一句話中間、或某張圖還沒寫完的回覆不補，算失敗。
  assert.throws(() => analysis.parsePlans(text.slice(0, text.lastIndexOf("重試") + 1)))
  assert.throws(() => analysis.parsePlans('{"summary":"說明","views":[{"kind":"diff","lines":[" 不變","-  移除"'))
  assert.equal(parse({ ...plans, summary: "原本會登出；現在先換新（失敗才登出）" }).summary, "原本會登出；現在先換新（失敗才登出）")
  // 存檔讀回來會再檢查一次，結果要和第一次相同。
  assert.deepEqual(parse(parse(plans)), parse(plans))
})

test("前後對照、檔案分工與判斷步驟保留縮排，遮蔽金鑰並限制行數", () => {
  const view = (kind, lines) => parse({ summary: "說明", views: [{ kind, lines }] }).views[0]
  assert.deepEqual(view("diff", ["不變", "+  新增 token=abc123", "-\t移除", "x".repeat(80)]).lines,
    [" 不變", "+  新增 [遮蔽]", "-  移除", " " + "x".repeat(63)])
  assert.deepEqual(view("tree", ["src/", "│   └── b.ts  # 畫面"]).lines, ["src/", "│   └── b.ts  # 畫面"])
  assert.deepEqual(view("steps", ["如果沒有新訊息", "  顯示上次的圖"]).lines, ["如果沒有新訊息", "  顯示上次的圖"])
  assert.equal(analysis.stepsOf(view("steps", ["甲", "乙"])), 1)
  for (const lines of [["只有一行"], Array(15).fill("行"), ["", "  "], ["甲", 2]]) assert.throws(() => view("steps", lines))
})

test("識別值只隨內容改變，整理時間跨日加上日期，畫圖模型填錯時用目前模型", () => {
  assert.equal(digest("對話一"), digest("對話一"))
  assert.notEqual(digest("對話一"), digest("對話二"))
  assert.doesNotMatch(digest("對話一"), /對話/)
  assert.equal(clock(0, 3600e3, 8 * 3600), "08:00")
  assert.equal(clock(0, 24 * 3600e3, 8 * 3600), "1/1 08:00")
  assert.deepEqual(analysis.modelOf({ providerID:"p", id:"m", variant:"low" }, "a", "b"), { providerID:"p", id:"m", variant:"low" })
  for (const bad of [undefined, false, "p/m", { providerID:"p" }, { providerID:"p", id:" " }, { providerID:"p", id:"m", variant:1 }])
    assert.deepEqual(analysis.modelOf(bad, "a", "b"), { providerID:"a", id:"b" })
  assert.equal(analysis.modelOf(undefined), undefined)
})

test("合併連續讀取，圖表標示播放位置，原圖不跨提問", () => {
  const list = activity([{type:"assistant",content:Array(6).fill({type:"tool",name:"read",state:{status:"completed"}})}])
  assert.deepEqual(list, ["完成｜讀取檔案 × 6"])
  assert.match(chart(["提問｜分析", ...list], 1), /linkStyle 0/)
  assert.equal(chart(["提問｜分析", ...list], -1), 'flowchart TD\nS0["分析"]\nS0 --> S1["完成｜讀取檔案 × 6"]')
  const source = "flowchart TD\nA --> B{成功？}\nB --> C"
  const message = { type:"assistant",time:{completed:1},content:[{type:"text",text:"```mermaid\n"+source+"\n```"}] }
  assert.equal(latestDiagram([message]), source)
  assert.equal(latestDiagram([{type:"user"}, message]), undefined)
})

test("對話倒序轉時間軸，只保留可見內容、工具狀態與檔名", () => {
  const list = activity([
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
  assert.deepEqual(list, ["提問｜[遮蔽]", "完成｜套用修改", "失敗｜執行指令", "進行中｜讀取檔案",
    "助手｜驗證未通過", "變更 1 個檔案｜a.ts", "回合失敗"])
})

test("按鍵說明合併相同修飾鍵，改過的另外列，清除的不列", () => {
  assert.equal(keyHint([["alt+shift+b", "上一步"], ["mod+p", "播放"], [null, "下一步"], ["alt+shift+s", "重播"], ["F8", "返回"]]),
    "Alt+Shift ＋ B 上一步、S 重播；Ctrl／Cmd ＋ P 播放；F8 返回")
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

test("原生面板：指定流程的播放與按鍵，最近對話的圖解、存檔沿用與更新時機", async () => {
  const code = ts.transpileModule(readFileSync("gui/init.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}, jobs = new Set()
  const node = (props, children) => ({ ...props, children })
  const modules = {
    "@opencode/plugin": { default: { defineWindow: fn => fn } },
    "@opencode/ui": { default: { col: node, row: node, frame: node, markdown: node, canvas: node, code: node, collapsible: node,
      text: s => s, button: node, virtualList: node } },
    "./steps.ts": steps,
    "./analysis.ts": analysis,
  }
  Function("require", "exports", "task", code)(id => modules[id], exports, {
    spawn(fn) { fn() },
    defer(fn) { fn() },
    delay(seconds, fn) { jobs.add(fn); return { cancel: () => jobs.delete(fn) } },
  })
  let panel, action, onChange, now = 0, id = "a", reduced = false, state = "visible", unbound = "", memo, cache = {}, fired = 0
  let messages = [{ type: "user", text: "目前對話" }], answer = plans, posts = 0, model, gate, busy = false, cold = 0, offline = false, asked
  // disk 模擬 Desktop 幫外掛保存的資料，重開後還在；options 是使用者在 opencode.json 填的外掛設定。
  const commands = new Map(), disk = new Map(), options = {}
  const services = {
    Layout: { OpenPanel() {}, PanelState: () => state },
    Commands: { Keybind: name => name === unbound ? null : commands.get(name.split(".")[1]).bind },
    Sessions: { Routed: () => ({ id, busy, providerId:"demo", modelId:"demo" }), Changed: { Connect(fn) { onChange = fn } } },
    Store: { SessionValue: (name, initial) => ({
      Get: session => disk.has(session) ? disk.get(session) : initial,
      Set: (session, value) => disk.set(session, structuredClone(value)),
    }) },
    Server: { async RequestAsync(method, path, body) {
      if (method === "POST") {
        assert.equal(path,"/api/experimental/generate/text")
        if (body.prompt.includes("指定節點")) {
          asked = body.prompt
          return { ok: true, json: { data: { text: "確認修正有效" } } }
        }
        posts++
        model = body.model
        if (cold) {
          cold--
          return { ok: false, status: 404, json: { _tag: "ModelNotFoundError" } }
        }
        await gate
        return answer ? { ok: true, json: { data: { text: JSON.stringify(answer) } } } : { ok: false }
      }
      assert.equal(method, "GET")
      assert.equal(path, "/api/session/a/message?order=desc&limit=30")
      return offline ? { ok: false } : { ok: true, json: { data: messages } }
    } },
    Timeline: { Turns: () => [{ role: "user", text: "Desktop 手上的對話" }] },
    App: { ReducedMotion: () => reduced }, System: { Now: () => now, UtcOffset: () => 8 * 3600 },
  }
  // 啟動一次外掛；再呼叫一次就等於重開 Desktop：記憶體清空，只剩 disk 裡的存檔。
  function boot() {
    cache = {}
    exports.default({
      options,
      GetService: name => services[name],
      CreateSignal: () => ({ Fire() { fired++ }, Version: () => fired }),
      AddCommand: c => commands.set(c.id, c), AddCodeBlockAction: a => action = a, AddPanel: p => panel = p,
    })
  }
  boot()
  // 按鍵要和 README 的表格一致，游標在輸入框時也有效。
  assert.deepEqual([...commands.values()].filter(c => c.bind).map(c => [c.id, c.bind, c.editable]), [
    ["prev", "alt+shift+b", true], ["play", "alt+shift+p", true], ["next", "alt+shift+n", true],
    ["replay", "alt+shift+s", true], ["recent", "alt+shift+u", true],
  ])
  // 和 Desktop 一樣，版本字串沒變就沿用上次的畫面；程式漏掉通知重畫時，這裡會拿到舊畫面。
  const view = { Handler: fn => fn, Memo(_, version, build) {
    if (cache.version !== version) cache = { version, tree: build() }
    memo = version
    return cache.tree
  } }
  const render = () => panel.render(view, { sessionId: id, width: 300 }).children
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
  // 快捷鍵與按鈕結果相同；在頭尾再按不會超出範圍。
  commands.get("next").run()
  assert.equal(render()[1].scrollToIndex, 2)
  commands.get("prev").run()
  assert.equal(render()[1].scrollToIndex, 1)
  commands.get("play").run()
  assert.equal(jobs.size, 1)
  commands.get("play").run()
  assert.equal(jobs.size, 0)
  commands.get("replay").run()
  assert.equal(render()[1].scrollToIndex, 0)
  assert.equal(commands.get("prev").run(), false)
  assert.equal(render()[1].scrollToIndex, 0)
  assert.equal(jobs.size, 1)
  press("暫停")
  // 按鍵說明集中在底部一行；清除按鍵後畫面要重建並移除說明，面板隱藏時停用。
  assert.equal(render()[3], "Alt+Shift ＋ P 播放、N 下一步、S 重播、U 返回")
  const before = memo
  unbound = "opencode-show-me.next"
  assert.equal(render()[3], "Alt+Shift ＋ P 播放、S 重播、U 返回")
  assert.notEqual(memo, before)
  assert.equal(commands.get("next").enabled(), true)
  state = "listed"
  assert.equal(commands.get("next").enabled(), false)
  state = "visible"
  unbound = ""
  press("下一步")
  press("下一步")
  // 說明只列目前能用的動作；不能執行時傳回 false，把按鍵留給輸入框。
  assert.equal(render()[3], "Alt+Shift ＋ B 上一步、S 重播、U 返回")
  assert.equal(commands.get("next").run(), false)
  assert.equal(commands.get("play").run(), false)
  assert.equal(commands.get("prev").run(), true)
  press("下一步")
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

  // 以下是最近對話。畫面元件用內容找，不依賴排列位置。
  const settle = () => new Promise(done => setImmediate(done))
  const walk = item => item && typeof item === "object" ? [item, ...(item.children ?? []).flatMap(walk)] : [item]
  const all = () => walk({ children: render() })
  const texts = () => all().filter(item => typeof item === "string")
  const charts = () => all().filter(item => item?.source).map(item => item.source)
  const tap = text => all().find(item => item?.onPress && item.text === text).onPress()
  const place = () => render()[0].children.at(-1)
  const more = () => all().find(item => item?.key === "more")
  const key = name => commands.get(name).run()

  // 打開面板就自動整理；等待期間先顯示操作紀錄。設定的模型填錯時用目前對話的模型。
  let release
  gate = new Promise(done => release = done)
  options.summaryModel = { id: "少了供應商" }
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 1)
  assert.deepEqual(model, { providerID: "demo", id: "demo" })
  assert.ok(texts().includes("正在整理圖解…"))
  assert.deepEqual(charts(), ['```mermaid\nflowchart TD\nS0["目前對話"]\n```'])
  assert.equal(more(), undefined)
  // 整理到一半進指定流程再返回、連按重新整理，都只呼叫一次模型。
  action.run({ sessionId: id, code: "開始\n完成" })
  tap("← 返回最近對話")
  key("recent")
  key("recent")
  await settle()
  release()
  await settle()
  assert.equal(posts, 1)
  // 兩張圖一起顯示：總覽不標亮、不自動播放，並標出結論與整理時間。
  assert.equal(jobs.size, 0)
  assert.equal(place(), "總覽")
  assert.ok(texts().includes("修正後重試"))
  assert.ok(texts().some(text => /^整理於 \d\d:\d\d$/.test(text)))
  assert.deepEqual(texts().filter(text => /^(角色圖|流程圖)/.test(text)), ["角色圖｜登入互動", "流程圖"])
  assert.equal(charts().length, 2)
  assert.match(charts()[0], /sequenceDiagram\nparticipant N0 as 使用者/)
  assert.doesNotMatch(charts()[0], /rect/)
  assert.match(charts()[1], /flowchart TD[\s\S]*linkStyle 0 stroke:#d46767,stroke-width:2px\nlinkStyle 1/)
  assert.doesNotMatch(charts()[1], /^style N/m)
  assert.equal(render()[3], "Alt+Shift ＋ P 播放、N 下一步、S 重播、U 重新整理")
  // 逐步看：從角色圖一路走到流程圖，說明只出現在正在講的那張。
  assert.equal(key("prev"), false)
  key("next")
  assert.equal(place(), "1 / 5")
  assert.match(charts()[0], /rect rgba.*\nN0->>N1: 送出帳密/)
  assert.ok(texts().includes("概念示意｜使用者 → 網站"))
  key("next")
  key("next")
  key("next")
  assert.equal(place(), "4 / 5")
  assert.doesNotMatch(charts()[0], /rect/)
  assert.match(charts()[1], /linkStyle 0 stroke:#d46767,stroke-width:4px/)
  assert.doesNotMatch(charts()[1], /linkStyle 1/)
  assert.ok(texts().includes("失敗｜驗證 → 修正"))
  assert.ok(!texts().includes("概念示意｜使用者 → 網站"))
  // 追問正在講的那張圖的節點；換步後清掉解說。
  tap("驗證")
  await settle()
  assert.ok(texts().includes("驗證｜確認修正有效"))
  key("next")
  assert.ok(!texts().includes("驗證｜確認修正有效"))
  assert.equal(place(), "5 / 5")
  assert.equal(key("next"), false)
  assert.equal(render()[3], "Alt+Shift ＋ B 上一步、S 重播、U 重新整理")
  // 播放每五秒前進一步；上一步可以退回總覽。
  key("replay")
  assert.equal(place(), "1 / 5")
  tick(5000)
  assert.equal(place(), "2 / 5")
  key("play")
  assert.equal(jobs.size, 0)
  key("prev")
  key("prev")
  assert.equal(place(), "總覽")
  key("play")
  assert.equal(place(), "1 / 5")
  key("play")
  key("prev")
  // 操作紀錄收在「更多」，展開才畫。
  assert.equal(more().open, false)
  assert.equal(more().title, "更多：操作紀錄")
  more().onToggle()
  assert.equal(more().open, true)
  assert.equal(charts()[2], '```mermaid\nflowchart TD\nS0["目前對話"]\n```')
  more().onToggle()
  assert.equal(charts().length, 2)
  // 沒有新訊息就沿用：關閉再打開、重新整理、重開 Desktop 都不再呼叫模型；存檔不含對話原文。
  panel.onClose({ sessionId: id })
  panel.onFocus({ sessionId: id })
  await settle()
  key("recent")
  await settle()
  boot()
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 1)
  assert.ok(texts().includes("修正後重試"))
  assert.equal(charts().length, 2)
  assert.doesNotMatch(JSON.stringify([...disk]), /目前對話/)
  // 有新訊息：先顯示舊圖，整理好再換成新的。更新期間停在舊圖最後一步，新圖步數較少也回到總覽。
  gate = new Promise(done => release = done)
  answer = { summary: "改成存檔", views: [{ kind:"diff", title:"何時重新整理", lines:[" 打開面板", "-  每次都重新整理", "+  沒有新訊息就沿用"] }] }
  messages = [{ type: "user", text: "換個主題" }]
  key("recent")
  await settle()
  assert.equal(posts, 2)
  assert.ok(texts().includes("修正後重試"))
  assert.ok(texts().some(text => text.startsWith("有新訊息，正在更新圖解…")))
  for (let i = 0; i < 5; i++) key("next")
  assert.equal(place(), "5 / 5")
  release()
  await settle()
  assert.equal(place(), "總覽")
  assert.ok(texts().includes("改成存檔"))
  assert.ok(texts().includes("前後對照｜何時重新整理"))
  assert.equal(all().find(item => item?.content).content, " 打開面板\n-  每次都重新整理\n+  沒有新訊息就沿用")
  assert.equal(charts().length, 0)
  // 整理失敗時保留舊圖；重新取得焦點不重試，按重新整理才重試，並改用設定指定的模型。
  answer = undefined
  messages = [{ type: "user", text: "新的對話" }]
  key("recent")
  await settle()
  assert.equal(posts, 3)
  assert.ok(texts().some(text => text.startsWith("圖解整理失敗")))
  assert.ok(texts().includes("改成存檔"))
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 3)
  options.summaryModel = { providerID: "claude-agent", id: "sonnet" }
  answer = plans
  key("recent")
  await settle()
  assert.equal(posts, 4)
  assert.deepEqual(model, { providerID: "claude-agent", id: "sonnet" })
  assert.ok(texts().includes("修正後重試"))
  // 回合進行中不整理；結束時面板沒顯示也不整理，再顯示時補上。
  busy = true
  messages = [{ type: "user", text: "再一個對話" }]
  key("recent")
  await settle()
  assert.equal(posts, 4)
  assert.ok(texts().some(text => text.startsWith("回合結束後更新圖解。")))
  busy = false
  state = "listed"
  onChange({ id, busy })
  render()
  await settle()
  assert.equal(posts, 4)
  state = "visible"
  render()
  await settle()
  assert.equal(posts, 5)
  // 面板顯示時，回合一結束就更新。
  busy = true
  onChange({ id, busy })
  messages = [{ type: "assistant", time: { completed: 1 }, content: [{ type: "text", text: "```mermaid\nflowchart TD\nA --> B\n```" }] }]
  busy = false
  onChange({ id, busy })
  await settle()
  assert.equal(posts, 6)
  // 助手回覆附的圖收在「更多」的原圖。
  assert.equal(more().title, "更多：原圖、操作紀錄")
  more().onToggle()
  assert.ok(charts().includes("```mermaid\nflowchart TD\nA --> B\n```"))
  // Desktop 剛啟動時可能回「找不到模型」：等一下再試，最多兩次，成功就不算失敗。
  cold = 2
  messages = [{ type: "user", text: "剛啟動" }]
  key("recent")
  await settle()
  assert.equal(posts, 7)
  tick(1500)
  await settle()
  tick(1500)
  await settle()
  assert.equal(posts, 9)
  assert.equal(jobs.size, 0)
  assert.ok(!texts().some(text => text.startsWith("圖解整理失敗")))
  assert.ok(texts().includes("修正後重試"))
  // 兩次整理同時進行，後送出的先完成：較慢的舊結果不能蓋掉畫面和存檔，重開後也不必再呼叫模型。
  let slow
  gate = new Promise(done => slow = done)
  messages = [{ type: "user", text: "第一輪" }]
  key("recent")
  await settle()
  gate = new Promise(done => release = done)
  messages = [{ type: "user", text: "第二輪" }]
  key("recent")
  await settle()
  assert.equal(posts, 11)
  answer = { ...plans, summary: "第二輪的結論" }
  release()
  await settle()
  answer = { ...plans, summary: "第一輪的結論" }
  slow()
  await settle()
  assert.ok(texts().includes("第二輪的結論"))
  assert.equal(disk.get(id).plans.summary, "第二輪的結論")
  boot()
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 11)
  assert.ok(texts().includes("第二輪的結論"))
  // 存檔損壞或整理時間異常時，面板照常畫出來：圖壞掉的重新整理，時間壞掉的只是不顯示時間。
  answer = plans
  disk.set(id, { ...disk.get(id), time: 1e20 })
  boot()
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 11)
  assert.ok(texts().includes("第二輪的結論"))
  assert.ok(!texts().some(text => text.includes("整理於")))
  disk.set(id, { key: disk.get(id).key, time: 1, plans: { summary: "壞掉的存檔", views: [{ kind: "flow" }] } })
  boot()
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 12)
  assert.ok(texts().includes("修正後重試"))
  // 讀不到最近對話時舊圖還在，追問節點仍帶著上次讀到的對話內容，也不重新整理圖解。
  offline = true
  key("recent")
  await settle()
  assert.equal(posts, 12)
  assert.ok(texts().some(text => text.startsWith("無法讀取最近對話")))
  assert.ok(texts().includes("修正後重試"))
  key("next")
  tap("使用者")
  await settle()
  assert.match(asked, /第二輪/)
  offline = false
  // 兩次整理同時進行，先送出的成功、後送出的失敗：先送出的圖照樣顯示並存檔，步數變少時回到總覽。
  gate = new Promise(done => slow = done)
  messages = [{ type: "user", text: "第三輪" }]
  key("recent")
  await settle()
  gate = new Promise(done => release = done)
  messages = [{ type: "user", text: "第四輪" }]
  key("recent")
  await settle()
  assert.equal(posts, 14)
  for (let i = 0; i < 5; i++) key("next")
  assert.equal(place(), "5 / 5")
  answer = { summary: "第三輪的結論", views: [role] }
  slow()
  await settle()
  assert.equal(place(), "總覽")
  assert.ok(texts().includes("第三輪的結論"))
  assert.ok(texts().some(text => text.startsWith("有新訊息，正在更新圖解…")))
  answer = undefined
  release()
  await settle()
  assert.ok(texts().some(text => text.startsWith("圖解整理失敗")))
  assert.ok(texts().includes("第三輪的結論"))
  assert.equal(disk.get(id).plans.summary, "第三輪的結論")
  // 停在別的對話時才開始又結束的回合，切回來時補更新。
  answer = plans
  messages = [{ type: "user", text: "第五輪" }]
  id = "b"
  onChange({ id: "a", busy: true })
  onChange({ id: "a", busy: false })
  id = "a"
  render()
  await settle()
  assert.equal(posts, 15)
  assert.ok(texts().includes("修正後重試"))
  panel.onClose({ sessionId: id })
  assert.equal(render()[1].text, "讀取最近對話")
  assert.equal(render()[2], "Alt+Shift ＋ U 讀取")
})
