import test from "node:test"
import assert from "node:assert/strict"
import ts from "typescript"
import { readFileSync } from "node:fs"
import { diagram } from "./comparison/html.ts"
import * as steps from "./gui/steps.ts"
import * as analysis from "./gui/analysis.ts"

const { activity, parseSteps, chart, latestDiagram, keyHint, context, digest, clock } = steps
// 模型回覆的圖解：一句結論、一張圖、一個表格。
const plan = "修正後重試就會通過。\n\n```mermaid\nflowchart TD\nA[驗證] -->|失敗| B[修正]\nB --> A\n```\n\n| 版本 | 行為 |\n|---|---|\n| 之前 | 直接寫入 |"

test("模型的圖解原樣保留文字、表格與程式碼區塊，遮蔽金鑰，拿掉圖片與連結", () => {
  const { tidy } = analysis
  assert.equal(tidy(plan), plan)
  assert.equal(tidy("結論\r\n\r\n```text\r\non(save)\r\n  if 沒變\r\n    return\r\n```"), "結論\n\n```text\non(save)\n  if 沒變\n    return\n```")
  // 整份回覆多包一層 markdown 區塊時拆掉。
  assert.equal(tidy("```markdown\n結論\n\n- 重點\n```"), "結論\n\n- 重點")
  assert.equal(tidy("金鑰 token=abc123 ![圖](https://example.com/a.png) 見[文件](https://example.com) 與[相對](//example.com/a)"),
    "金鑰 [遮蔽]  見文件 與相對")
  // 其他寫法的圖片、連結與 HTML 也不能留：拆開後只剩文字。
  for (const [bad, safe] of [
    ["![a][r]\n\n[r]: https://example.com/?q=1", "! [a][r]"],
    ["![a [b]](https://example.com)", "! [a [b]] (https://example.com)"],
    ["[a [b]](https://example.com) 與 f[i](x)", "[a [b]] (https://example.com) 與 f[i] (x)"],
    ['<img src="https://example.com/a.png"> 與 </div><!-- x -->', '＜img src="https://example.com/a.png"> 與 ＜/div>＜!-- x -->'],
    ["<https://example.com> 而 a < b", "＜https://example.com> 而 a < b"],
    // 看起來像程式碼、其實 Desktop 不會當成程式碼的寫法，照一般文字處理。
    ["`` <img src=x> `", "`` ＜img src=x> `"],
    ["\\`<img src=x>`", "\\`＜img src=x>`"],
    ["```\na\n````\n<img src=x>\n```", "```\na\n````\n＜img src=x>\n```\n```"],
    ["> ```\n> <img src=x>\n> ```", "> ```\n> ＜img src=x>\n> ```"],
  ]) {
    assert.equal(tidy(bad), safe)
    assert.equal(tidy(safe), safe)
  }
  // 程式碼照原樣：角括號、索引後接呼叫、方括號加冒號都不動。
  const kept = "```tsx\n<SessionPage>\n  handlers[name](event)\n  [key: string]: unknown\n```\n\n~~~text\n<a>\n~~~\n\n行內 `Map<string, Flow>` 與 ``a`b<c>``"
  assert.equal(tidy(kept), kept)
  // 太長的回覆截斷後補上沒關的程式碼區塊。
  const long = tidy("```text\n" + "行\n".repeat(5000))
  assert.equal(long.length, 8004)
  assert.ok(long.endsWith("\n```"))
  // Mermaid 圖帶有設定指令、點擊動作、HTML 或網址時改成文字，不畫圖；換行標籤換成空白後照常畫。
  for (const bad of ["%%{init: {}}%%\nflowchart TD\nA --> B", "flowchart TD\nA --> B\nclick A callback",
    "flowchart TD\nA-->B; click A callback", "---\nconfig:\n  theme: dark\n---\nflowchart TD\nA --> B",
    'flowchart TD\nA@{ img: "a.png" } --> B', "flowchart TD\nA[<img src=x>] --> B", "flowchart TD\nA[https://example.com] --> B"])
    assert.equal(tidy("前言\n\n```mermaid\n" + bad + "\n```"), "前言\n\n```text\n" + bad + "\n```")
  // 沒有頂格或不是三個反引號的 Mermaid 區塊沒檢查過，一律當文字顯示。
  for (const [open, close] of [["  ```mermaid", "  ```"], ["~~~mermaid", "~~~"], ["````mermaid", "````"], ["``` Mermaid", "```"], ["```{.mermaid}", "```"]])
    assert.equal(tidy("- 步驟\n" + open + "\nflowchart TD\nA --> B\n" + close),
      "- 步驟\n" + open.replace(/mermaid/i, "text") + "\nflowchart TD\nA --> B\n" + close)
  assert.equal(tidy("```mermaid\nflowchart TD\nA[第一行<br/>第二行] <--> B\n```"), "```mermaid\nflowchart TD\nA[第一行 第二行] <--> B\n```")
  // 存檔讀回來會再整理一次，結果要相同。
  for (const text of [plan, long]) assert.equal(tidy(tidy(text)), tidy(text))
  for (const empty of ["", "  \n ", undefined, 5, "![圖](https://example.com/a.png)"]) assert.throws(() => tidy(empty))
})

test("交給模型的對話保留換行與程式碼區塊，遮蔽金鑰，不含思考內容與工具結果", () => {
  const text = context([
    { type:"assistant", time:{completed:1}, content:[{type:"reasoning",text:"內部"},
      {type:"tool",name:"read",state:{status:"completed",content:"檔案內容"}},
      {type:"text",text:"改法：  \n\n\n\n```ts\nif (a) {\n  b()\n}\n```\ntoken=秘密"}] },
    { type:"user", text:"第一行\n第二行 " + "長".repeat(3000) },
  ])
  assert.match(text, /^提問：第一行\n第二行 長+\n工具：read completed\n助手：改法：\n\n```ts\nif \(a\) \{\n  b\(\)\n\}\n```\n\[遮蔽\]$/)
  assert.doesNotMatch(text, /內部|秘密|檔案內容/)
  // 太長的提問只留開頭 2000 字。
  assert.equal(text.split("\n")[1].length, 2000 - "第一行\n".length)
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
  let messages = [{ type: "user", text: "目前對話" }], answer = plan, posts = 0, model, prompt, gate, busy = false, cold = 0, offline = false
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
        posts++
        model = body.model
        prompt = body.prompt
        if (cold) {
          cold--
          return { ok: false, status: 404, json: { _tag: "ModelNotFoundError" } }
        }
        await gate
        return answer === undefined ? { ok: false } : { ok: true, json: { data: { text: answer } } }
      }
      assert.equal(method, "GET")
      assert.equal(path, "/api/session/a/message?order=desc&limit=100")
      return offline ? { ok: false } : { ok: true, json: { data: messages } }
    } },
    Timeline: { Turns: () => [] },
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
  const sources = () => all().filter(item => item?.source).map(item => item.source)
  // 畫面上那份模型寫的圖解。
  const shown = () => all().find(item => item?.key === "study")?.source
  const tap = text => all().find(item => item?.onPress && item.text === text).onPress()
  const more = () => all().find(item => item?.key === "more")
  const key = name => commands.get(name).run()
  const log = '```mermaid\nflowchart TD\nS0["目前對話"]\n```'

  // 打開面板就自動整理；等待期間先顯示操作紀錄。設定的模型填錯時用目前對話的模型。
  let release, slow
  gate = new Promise(done => release = done)
  options.summaryModel = { id: "少了供應商" }
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 1)
  assert.deepEqual(model, { providerID: "demo", id: "demo" })
  assert.match(prompt, /對話：\n提問：目前對話$/)
  assert.ok(texts().includes("正在整理圖解…"))
  assert.deepEqual(sources(), [log])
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
  // 模型寫的圖解原樣顯示，並標出整理時間。最近對話沒有步驟，播放相關的按鍵不作用，留給輸入框。
  assert.equal(shown(), plan)
  assert.ok(texts().some(text => /^整理於 \d\d:\d\d$/.test(text)))
  assert.equal(render()[2], "Alt+Shift ＋ U 重新整理")
  for (const name of ["prev", "play", "next", "replay"]) assert.equal(key(name), false)
  assert.equal(jobs.size, 0)
  // 操作紀錄收在「更多」，展開才畫。
  assert.equal(more().open, false)
  assert.equal(more().title, "更多：操作紀錄")
  more().onToggle()
  assert.equal(more().open, true)
  assert.deepEqual(sources(), [plan, log])
  more().onToggle()
  assert.deepEqual(sources(), [plan])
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
  assert.equal(shown(), plan)
  assert.doesNotMatch(JSON.stringify([...disk]), /目前對話/)
  // 有新訊息：先顯示舊圖，整理好再換成新的。
  const next = "改成存檔沿用。\n\n```diff\n 打開面板\n-  每次都重新整理\n+  沒有新訊息就沿用\n```"
  gate = new Promise(done => release = done)
  answer = next
  messages = [{ type: "user", text: "換個主題" }]
  key("recent")
  await settle()
  assert.equal(posts, 2)
  assert.equal(shown(), plan)
  assert.ok(texts().some(text => text.startsWith("有新訊息，正在更新圖解…")))
  release()
  await settle()
  assert.equal(shown(), next)
  // 整理失敗時保留舊圖；重新取得焦點不重試，按重新整理才重試，並改用設定指定的模型。
  answer = undefined
  messages = [{ type: "user", text: "新的對話" }]
  key("recent")
  await settle()
  assert.equal(posts, 3)
  assert.ok(texts().some(text => text.startsWith("圖解整理失敗")))
  assert.equal(shown(), next)
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 3)
  // 模型只回空白也算失敗，不會把舊圖換成空白。
  answer = "  \n"
  key("recent")
  await settle()
  assert.equal(posts, 4)
  assert.ok(texts().some(text => text.startsWith("圖解整理失敗")))
  assert.equal(shown(), next)
  options.summaryModel = { providerID: "claude-agent", id: "sonnet" }
  answer = plan
  key("recent")
  await settle()
  assert.equal(posts, 5)
  assert.deepEqual(model, { providerID: "claude-agent", id: "sonnet" })
  assert.equal(shown(), plan)
  // 回合進行中不整理；結束時面板沒顯示也不整理，再顯示時補上。
  busy = true
  messages = [{ type: "user", text: "再一個對話" }]
  key("recent")
  await settle()
  assert.equal(posts, 5)
  assert.ok(texts().some(text => text.startsWith("回合結束後更新圖解。")))
  busy = false
  state = "listed"
  onChange({ id, busy })
  render()
  await settle()
  assert.equal(posts, 5)
  state = "visible"
  render()
  await settle()
  assert.equal(posts, 6)
  // 面板顯示時，回合一結束就更新。
  busy = true
  onChange({ id, busy })
  messages = [{ type: "assistant", time: { completed: 1 }, content: [{ type: "text", text: "```mermaid\nflowchart TD\nA --> B\n```" }] }]
  busy = false
  onChange({ id, busy })
  await settle()
  assert.equal(posts, 7)
  // 助手回覆附的圖收在「更多」的原圖。
  assert.equal(more().title, "更多：原圖、操作紀錄")
  more().onToggle()
  assert.ok(sources().includes("```mermaid\nflowchart TD\nA --> B\n```"))
  more().onToggle()
  // Desktop 剛啟動時可能回「找不到模型」：等一下再試，最多兩次，成功就不算失敗。
  cold = 2
  messages = [{ type: "user", text: "剛啟動" }]
  key("recent")
  await settle()
  assert.equal(posts, 8)
  tick(1500)
  await settle()
  tick(1500)
  await settle()
  assert.equal(posts, 10)
  assert.equal(jobs.size, 0)
  assert.ok(!texts().some(text => text.startsWith("圖解整理失敗")))
  assert.equal(shown(), plan)
  // 兩次整理同時進行，後送出的先完成：較慢的舊結果不能蓋掉畫面和存檔，重開後也不必再呼叫模型。
  gate = new Promise(done => slow = done)
  messages = [{ type: "user", text: "第一輪" }]
  key("recent")
  await settle()
  gate = new Promise(done => release = done)
  messages = [{ type: "user", text: "第二輪" }]
  key("recent")
  await settle()
  assert.equal(posts, 12)
  answer = "第二輪的圖解"
  release()
  await settle()
  answer = "第一輪的圖解"
  slow()
  await settle()
  assert.equal(shown(), "第二輪的圖解")
  assert.equal(disk.get(id).text, "第二輪的圖解")
  boot()
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 12)
  assert.equal(shown(), "第二輪的圖解")
  // 存檔的整理時間異常時只是不顯示時間；舊版或損壞的存檔當作沒有，重新整理。
  answer = plan
  disk.set(id, { ...disk.get(id), time: 1e20 })
  boot()
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 12)
  assert.equal(shown(), "第二輪的圖解")
  assert.ok(!texts().some(text => text.includes("整理於")))
  disk.set(id, { key: disk.get(id).key, time: 1, plans: { summary: "舊版存檔", views: [] } })
  boot()
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 13)
  assert.equal(shown(), plan)
  // 讀不到最近對話、也沒有操作紀錄可畫時，上次的圖解還在，不重新整理。
  offline = true
  key("recent")
  await settle()
  assert.equal(posts, 13)
  assert.ok(texts().some(text => text.startsWith("無法讀取最近對話")))
  assert.equal(shown(), plan)
  assert.equal(more(), undefined)
  offline = false
  // 兩次整理同時進行，先送出的成功、後送出的失敗：先送出的圖解照樣顯示並存檔。
  gate = new Promise(done => slow = done)
  messages = [{ type: "user", text: "第三輪" }]
  key("recent")
  await settle()
  gate = new Promise(done => release = done)
  messages = [{ type: "user", text: "第四輪" }]
  key("recent")
  await settle()
  assert.equal(posts, 15)
  answer = "第三輪的圖解"
  slow()
  await settle()
  assert.equal(shown(), "第三輪的圖解")
  assert.ok(texts().some(text => text.startsWith("有新訊息，正在更新圖解…")))
  answer = undefined
  release()
  await settle()
  assert.ok(texts().some(text => text.startsWith("圖解整理失敗")))
  assert.equal(shown(), "第三輪的圖解")
  assert.equal(disk.get(id).text, "第三輪的圖解")
  // 停在別的對話時才開始又結束的回合，切回來時補更新。
  answer = plan
  messages = [{ type: "user", text: "第五輪" }]
  id = "b"
  onChange({ id: "a", busy: true })
  onChange({ id: "a", busy: false })
  id = "a"
  render()
  await settle()
  assert.equal(posts, 16)
  assert.equal(shown(), plan)
  panel.onClose({ sessionId: id })
  assert.equal(render()[1].text, "讀取最近對話")
  assert.equal(render()[2], "Alt+Shift ＋ U 讀取")
})
