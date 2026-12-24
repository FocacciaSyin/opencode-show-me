import test from "node:test"
import assert from "node:assert/strict"
import ts from "typescript"
import { readFileSync } from "node:fs"
import { diagram } from "./comparison/html.ts"
import * as steps from "./gui/steps.ts"
import * as analysis from "./gui/analysis.ts"

const { activity, parseSteps, chart, latestDiagram, keyHint, context, digest, clock, redact } = steps
// 模型回覆的圖解：一句結論、一張圖、一個表格。
const plan = "修正後重試就會通過。\n\n```mermaid\nflowchart TD\nA[驗證] -->|失敗| B[修正]\nB --> A\n```\n\n| 版本 | 行為 |\n|---|---|\n| 之前 | 直接寫入 |"

test("模型的圖解：程式碼區塊照原樣，一般文字拆掉圖片、連結與 HTML，遮蔽金鑰", () => {
  const { tidy, parts } = analysis
  assert.equal(tidy(plan), plan)
  assert.deepEqual(parts(plan), [
    { kind: "prose", text: "修正後重試就會通過。\n" },
    { kind: "mermaid", text: "flowchart TD\nA[驗證] -->|失敗| B[修正]\nB --> A" },
    { kind: "prose", text: "\n| 版本 | 行為 |\n|---|---|\n| 之前 | 直接寫入 |" },
  ])
  assert.equal(tidy("結論\r\n\r\n```text\r\non(save)\r\n  if 沒變\r\n    return\r\n```"), "結論\n\n```text\non(save)\n  if 沒變\n    return\n```")
  // 整份回覆多包一層 markdown 區塊時拆掉。
  assert.equal(tidy("```markdown\n結論\n\n- 重點\n```"), "結論\n\n- 重點")
  assert.equal(tidy("金鑰 token=abc123 ![圖](https://example.com/a.png) 見[文件](https://example.com) 與[相對](//example.com/a)"),
    "金鑰 [遮蔽]  見文件 與相對")
  // 其他寫法的圖片、連結與 HTML 也不能留：把關鍵符號拆開，只剩文字。行內程式碼一樣拆。
  for (const [bad, safe] of [
    ["![a][r]\n\n[r]: https://example.com/?q=1", "! [a][r]\n\n[r] : https://example.com/?q=1"],
    ["> [r]: https://example.com/?q=1\n\n[官方文件][r]", "> [r] : https://example.com/?q=1\n\n[官方文件][r]"],
    ["![a [b]](https://example.com)", "! [a [b]] (https://example.com)"],
    ["[a [b]](https://example.com) 與 f[i](x)", "[a [b]] (https://example.com) 與 f[i] (x)"],
    ['<img src="https://example.com/a.png"> 與 </div><!-- x -->', '＜img src="https://example.com/a.png"> 與 ＜/div>＜!-- x -->'],
    ["<https://example.com> 而 a < b", "＜https://example.com> 而 a < b"],
    ["`` <img src=x> ` 與 `Map<string, Flow>`", "`` ＜img src=x> ` 與 `Map＜string, Flow>`"],
    ["| `x | <img src=https://example.com/x>` |", "| `x | ＜img src=https://example.com/x>` |"],
    ["> ```\n> <img src=x>\n> ```", "> ```\n> ＜img src=x>\n> ```"],
    // 縮排四格以上、清單或引用裡的程式碼區塊沒有切出來檢查，把標的語言拿掉，就不會被畫成 Mermaid 圖。
    ["- 步驟\n    ```mermaid\n    flowchart TD\n    click A callback\n    ```", "- 步驟\n    ```\n    flowchart TD\n    click A callback\n    ```"],
    ["> ~~~ Mermaid\n> flowchart TD\n> ~~~", "> ~~~\n> flowchart TD\n> ~~~"],
    ["> ```&#109;ermaid\n> flowchart TD\n> ```", "> ```\n> flowchart TD\n> ```"],
    ["1. ```mermaid\n   flowchart TD", "1. ```\n   flowchart TD"],
    ["- [ ] ```mermaid\n- [x] ~~~mermaid", "- [ ] ```\n- [x] ~~~"],
    // 同一行後面還有反引號的是行內程式碼，不是區塊開頭，後面的文字要留著。
    ["- [ ] ```npm test``` 要先跑過\n- ```a``` 說明", "- [ ] ```npm test``` 要先跑過\n- ```a``` 說明"],
    ["```npm test``` 要先跑過", "```npm test``` 要先跑過"],
    ["- 步驟\n\t```mermaid\n\tflowchart TD", "- 步驟\n\t```\n\tflowchart TD"],
  ]) {
    assert.equal(tidy(bad), safe)
    assert.equal(tidy(safe), safe)
    assert.deepEqual(parts(safe).map(part => part.kind), ["prose"])
  }
  // 程式碼區塊照原樣，並交給只顯示原文的元件：裡面的 HTML、圖片寫法都只是文字。結尾符號比開頭多也算結尾。
  const code = "- a\n\n  ```\n<img src=https://example.com/x>\n  ```\n\n```rust\n#![no_std]\nhandlers[name](event)\n[key: string]: unknown\n````\n<b>粗體</b>\n~~~Diff\n-<a>\n~~~"
  assert.equal(tidy(code), code.replace("<b>粗體</b>", "＜b>粗體＜/b>"))
  assert.deepEqual(parts(tidy(code)), [
    { kind: "prose", text: "- a\n" },
    { kind: "code", text: "<img src=https://example.com/x>", language: undefined },
    { kind: "code", text: "#![no_std]\nhandlers[name](event)\n[key: string]: unknown", language: "rust" },
    { kind: "prose", text: "＜b>粗體＜/b>" },
    { kind: "code", text: "-<a>", language: "diff" },
  ])
  // 拿掉圖片或連結後，剩下的符號可能湊成新的程式碼區塊，讓原本在區塊裡的內容變成一般文字。
  // 不論怎麼切，畫面上的一般文字都必須是拆過的。
  for (const text of ["![](a)```\nx\n```\n![p](https://example.com/p.png) 與 <img src=x>\n```",
    "[```](http://a)\nx\n```\n[文件][r] ![q][r]\n[r]: https://example.com\n```"]) {
    const prose = parts(tidy(text)).filter(part => part.kind === "prose")
    assert.ok(prose.length)
    for (const part of prose) assert.doesNotMatch(part.text, /!\[|\]\(|\]:|<[a-z]/)
  }
  // 太長的回覆截斷；沒寫完的程式碼區塊到結尾都算程式碼。
  const long = tidy("```text\n" + "行\n".repeat(5000) + "<img src=x>")
  assert.ok(long.length <= 8000)
  assert.deepEqual(parts(long).map(part => [part.kind, part.language]), [["code", "text"]])
  assert.deepEqual(parts("```\n<img src=x>").map(part => part.kind), ["code"])
  // 反引號開頭的區塊要用反引號結尾，中間的波浪號只是內容。
  assert.deepEqual(parts(tidy("```\na\n~~~\n<img src=x>\n```")), [{ kind: "code", text: "a\n~~~\n<img src=x>", language: undefined }])
  // 存檔讀回來會再整理一次，結果要相同。
  for (const text of [plan, long, code, "![a](b)".repeat(3000)]) assert.equal(tidy(tidy(text)), tidy(text))
  for (const empty of ["", "  \n ", undefined, 5, "![圖](https://example.com/a.png)"]) assert.throws(() => tidy(empty))
})

test("Mermaid 圖檢查沒問題才畫，會連到外部、執行動作或改設定的當程式碼原樣顯示", () => {
  const kind = (source, open = "```mermaid", close = "```") => analysis.parts(analysis.tidy(open + "\n" + source + "\n" + close))[0]
  for (const bad of ["%%{init: {}}%%\nflowchart TD\nA --> B", "flowchart TD\nA --> B\nclick A callback",
    "flowchart TD\nA-->B; click A callback", "flowchart TD\nsubgraph g\nA\nend click A callback", "sequenceDiagram\nopt x\nA->>B: y\nend link A: x", "---\nconfig:\n  theme: dark\n---\nflowchart TD\nA --> B",
    'flowchart TD\nA@{ img: "a.png" } --> B', 'flowchart TD\nA@{ "img": "https\\x3a//example.com/a.png" }', 'flowchart TD\nA@{ "img": "//example.com/a.png" }',
    "flowchart TD\nA --> B\nstyle A fill:url(x)", "flowchart TD\nA[<img src=x>] --> B", "flowchart TD\nA[https://example.com] --> B"]) {
    assert.deepEqual(kind(bad), { kind: "code", text: bad })
    // 「更多」裡的原圖用同一套檢查。
    assert.equal(latestDiagram([{ type:"assistant", time:{completed:1}, content:[{ type:"text", text:"```mermaid\n" + bad + "\n```" }] }]), undefined)
  }
  assert.deepEqual(kind("flowchart TD\nA[第一行<br/>第二行] <--> B"), { kind: "mermaid", text: "flowchart TD\nA[第一行 第二行] <--> B" })
  // 節點文字或代號剛好含有 end、link、click 時照常畫圖；「更多」裡的原圖也一樣。
  for (const good of ["flowchart TD\nA[Front-end link] --> B", "flowchart TD\nA[end-to-end click 測試] --> B",
    "flowchart TD\nendLink --> B", "flowchart TD\nsubgraph g\nA\nend\nB --> A"]) {
    assert.deepEqual(kind(good), { kind: "mermaid", text: good })
    assert.equal(latestDiagram([{ type:"assistant", time:{completed:1}, content:[{ type:"text", text:"```mermaid\n" + good + "\n```" }] }]), good)
  }
  assert.equal(kind("flowchart TD\nsubgraph g; A; end click A callback").kind, "code")
  // 縮排三格以內、波浪號、更多反引號的寫法都算程式碼區塊，一樣檢查後才畫；認不出語言名稱的當程式碼。
  for (const [open, close] of [["  ```mermaid", "  ```"], ["~~~mermaid", "~~~"], ["````mermaid", "````"], ["``` Mermaid", "```"]]) {
    assert.equal(kind("flowchart TD\nA --> B", open, close).kind, "mermaid")
    assert.equal(kind("flowchart TD\nclick A callback", open, close).kind, "code")
  }
  assert.equal(kind("flowchart TD\nA --> B", "```{.mermaid}").kind, "code")
  // 圖裡夾著圍住程式碼區塊用的符號時不畫，避免重新包起來時提早結束。
  assert.equal(kind("flowchart TD\nA --> B\n```\nB --> C", "````mermaid", "````").kind, "code")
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
  // Tab 縮排照原樣留著。
  assert.equal(context([{ type:"user", text:"build:\n\tgo build" }]), "提問：build:\n\tgo build")
  // 每段回覆只留開頭 4000 字；總量超過 16,000 字元時留最新的，但最後一則提問一定保留。訊息由新到舊排列。
  const many = context([
    ...Array.from({ length: 6 }, (_, i) => ({ type:"assistant", time:{completed:1}, content:[{type:"text",text:"第" + (6 - i) + "段" + "字".repeat(5000)}] })),
    { type:"user", text:"最後的提問" }, { type:"user", text:"更早的提問" },
  ])
  assert.equal(many.length, 16000)
  assert.ok(many.endsWith("\n助手：第6段" + "字".repeat(3997)))
  assert.ok(many.startsWith("提問：最後的提問\n…\n字"))
  assert.doesNotMatch(many, /更早的提問|第[123]段/)
  // 後面的回覆剛好寫了和提問一樣的字，仍要補回真正的提問。
  const quoted = context([{ type:"assistant", time:{completed:1}, content:[...Array(4).fill({type:"text",text:"字".repeat(4000)}),
    {type:"text",text:"你說「提問：好的」"}] }, { type:"user", text:"好" }])
  assert.equal(quoted.length, 16000)
  assert.ok(quoted.startsWith("提問：好\n…\n"))
  // 最後一則提問本來就在範圍內時不重複放；沒有提問時只留最新的。
  const reply = { type:"assistant", time:{completed:1}, content:Array(5).fill({type:"text",text:"字".repeat(4000)}) }
  const near = context([{ type:"user", text:"剛剛的提問" }, reply])
  assert.equal(near.length, 16000)
  assert.equal(near.split("剛剛的提問").length, 2)
  assert.ok(near.endsWith("\n提問：剛剛的提問"))
  assert.match(context([reply]), /^字{3988}\n助手：/)
  // 只看最近 100 筆訊息。
  const hundred = context([...Array.from({ length: 100 }, (_, i) => ({ type:"user", text:"近" + i })), { type:"user", text:"第一百零一筆" }])
  assert.match(hundred, /^提問：近99\n[\s\S]*\n提問：近0$/)
  assert.doesNotMatch(hundred, /第一百零一筆/)
})

test("常見的金鑰寫法都會遮蔽，一般網址與文字不受影響", () => {
  for (const [text, safe] of [
    ["postgres://admin:s3cr3t@db.local/app", "postgres://admin:[遮蔽]@db.local/app"],
    ["Authorization: Basic dXNlcjpwYXNz", "[遮蔽]"],
    ["Authorization: Bearer abc.def 之後", "[遮蔽] 之後"],
    ["pwd=hunter2 passwd: hunter3 token=abc", "[遮蔽] [遮蔽] [遮蔽]"],
    ["金鑰 AKIAIOSFODNN7EXAMPLE 與 sk-abcdefgh12", "金鑰 [遮蔽] 與 [遮蔽]"],
    ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9P", "[遮蔽]"],
    ["redis://:s3cret@cache.local", "redis://:[遮蔽]@cache.local"],
    ["AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI 與 SECRET_KEY: abc", "AWS_[遮蔽] 與 [遮蔽]"],
    ["https://example.com:8080/a:b 於 12:30 寄給 a@b.c，用 basic 認證", "https://example.com:8080/a:b 於 12:30 寄給 a@b.c，用 basic 認證"],
    ["task-scheduler.ts 與 risk-assessment 不是金鑰", "task-scheduler.ts 與 risk-assessment 不是金鑰"],
  ]) assert.equal(redact(text), safe)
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
  // 畫面上那份模型寫的圖解，以及某段文字應該顯示成的樣子：程式碼用原文元件，其餘交給 Markdown。
  const shown = () => all().find(item => item?.key === "study")?.children.map(item => item.content === undefined ? ["markdown", item.source] : ["code", item.content])
  const drawn = text => analysis.parts(text).map(part => part.kind === "code" ? ["code", part.text]
    : ["markdown", part.kind === "mermaid" ? "```mermaid\n" + part.text + "\n```" : part.text])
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
  assert.deepEqual(shown(), drawn(plan))
  assert.ok(texts().some(text => /^整理於 \d\d:\d\d$/.test(text)))
  assert.equal(render()[2], "Alt+Shift ＋ U 重新整理")
  for (const name of ["prev", "play", "next", "replay"]) assert.equal(key(name), false)
  assert.equal(jobs.size, 0)
  // 操作紀錄收在「更多」，展開才畫。
  assert.equal(more().open, false)
  assert.equal(more().title, "更多：操作紀錄")
  more().onToggle()
  assert.equal(more().open, true)
  assert.equal(sources().at(-1), log)
  more().onToggle()
  assert.ok(!sources().includes(log))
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
  assert.deepEqual(shown(), drawn(plan))
  assert.doesNotMatch(JSON.stringify([...disk]), /目前對話/)
  // 有新訊息：先顯示舊圖，整理好再換成新的。
  const next = "改成存檔沿用。\n\n```diff\n 打開面板\n-  每次都重新整理\n+  沒有新訊息就沿用\n```"
  assert.deepEqual(drawn(next), [["markdown", "改成存檔沿用。\n"], ["code", " 打開面板\n-  每次都重新整理\n+  沒有新訊息就沿用"]])
  gate = new Promise(done => release = done)
  answer = next
  messages = [{ type: "user", text: "換個主題" }]
  key("recent")
  await settle()
  assert.equal(posts, 2)
  assert.deepEqual(shown(), drawn(plan))
  assert.ok(texts().some(text => text.startsWith("有新訊息，正在更新圖解…")))
  release()
  await settle()
  assert.deepEqual(shown(), drawn(next))
  // 整理失敗時保留舊圖；重新取得焦點不重試，按重新整理才重試，並改用設定指定的模型。
  answer = undefined
  messages = [{ type: "user", text: "新的對話" }]
  key("recent")
  await settle()
  assert.equal(posts, 3)
  assert.ok(texts().some(text => text.startsWith("圖解整理失敗")))
  assert.deepEqual(shown(), drawn(next))
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 3)
  // 模型只回空白也算失敗，不會把舊圖換成空白。
  answer = "  \n"
  key("recent")
  await settle()
  assert.equal(posts, 4)
  assert.ok(texts().some(text => text.startsWith("圖解整理失敗")))
  assert.deepEqual(shown(), drawn(next))
  options.summaryModel = { providerID: "claude-agent", id: "sonnet" }
  answer = plan
  key("recent")
  await settle()
  assert.equal(posts, 5)
  assert.deepEqual(model, { providerID: "claude-agent", id: "sonnet" })
  assert.deepEqual(shown(), drawn(plan))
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
  assert.deepEqual(shown(), drawn(plan))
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
  assert.deepEqual(shown(), drawn("第二輪的圖解"))
  assert.equal(disk.get(id).text, "第二輪的圖解")
  boot()
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 12)
  assert.deepEqual(shown(), drawn("第二輪的圖解"))
  // 存檔的整理時間異常時只是不顯示時間；舊版或損壞的存檔當作沒有，重新整理。
  answer = plan
  disk.set(id, { ...disk.get(id), time: 1e20 })
  boot()
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 12)
  assert.deepEqual(shown(), drawn("第二輪的圖解"))
  assert.ok(!texts().some(text => text.includes("整理於")))
  disk.set(id, { key: disk.get(id).key, time: 1, plans: { summary: "舊版存檔", views: [] } })
  boot()
  panel.onFocus({ sessionId: id })
  await settle()
  assert.equal(posts, 13)
  assert.deepEqual(shown(), drawn(plan))
  // 讀不到最近對話、也沒有操作紀錄可畫時，上次的圖解還在，不重新整理。
  offline = true
  key("recent")
  await settle()
  assert.equal(posts, 13)
  assert.ok(texts().some(text => text.startsWith("無法讀取最近對話")))
  assert.deepEqual(shown(), drawn(plan))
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
  assert.deepEqual(shown(), drawn("第三輪的圖解"))
  assert.ok(texts().some(text => text.startsWith("有新訊息，正在更新圖解…")))
  answer = undefined
  release()
  await settle()
  assert.ok(texts().some(text => text.startsWith("圖解整理失敗")))
  assert.deepEqual(shown(), drawn("第三輪的圖解"))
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
  assert.deepEqual(shown(), drawn(plan))
  panel.onClose({ sessionId: id })
  assert.equal(render()[1].text, "讀取最近對話")
  assert.equal(render()[2], "Alt+Shift ＋ U 讀取")
})
