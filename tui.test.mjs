import { test } from "node:test"
import assert from "node:assert/strict"
import ts from "typescript"
import { readFileSync } from "node:fs"
import * as summary from "./summary.ts"

// 使用外掛註冊的命令測試；不啟動終端或外部模型。
function setup() {
  const source = readFileSync(new URL("./tui.tsx", import.meta.url), "utf8")
  const code = ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText
  const slots = {}, commands = {}, binds = {}, saved = {}, children = {}, prompts = [], generated = [], options = {}, lifecycle = [], effects = []
  const state = { id: "a", projectID: "one", model: "first", text: "ask", messages: [], drafts: [] }
  const exports = {}
  const modules = {
    "@opencode/plugin/tui": { Plugin: { define: x => x } },
    "./summary.ts": summary,
    "./vendor/merman.js": {
      createMermaidMarkdownRenderer: (renderer,options) => ({renderer,...options}),
      resolveOpenCodeDiagramPalette: (theme,mode) => ({theme,mode}),
    },
    "@opentui/core": { SyntaxStyle: { fromStyles: styles => ({ styles, destroy: () => { lifecycle.push("destroy"); if (state.destroyError) throw Error("destroy") } }) } },
    "solid-js": { createSignal: v => [() => v, fn => { v = fn(v) }], createEffect: fn => { effects.push(fn) }, createMemo: fn => fn, onCleanup() {}, untrack: fn => fn(),
      For: ({each,children}) => each.map(children[0]),
      Show: ({when,fallback,children}) => when ? children : fallback },
  }
  const React = {createElement: (type,props,...children) => typeof type === "function" ? type({...props,children}) : {type,props,children}}
  Function("require","exports","React",code)(id => modules[id],exports,React)
  const idle = Promise.withResolvers()
  const renderer = { idle: () => idle.promise }, theme = {text:{feedback:{info:{},success:{base:"green"}}}}
  const cleanup = exports.default.setup({
    options,
    renderer,
    keymap: { layer(fn) { for (const c of fn().commands) { commands[c.id] = c.run; binds[c.id] = c.bind } } },
    storage: { store: () => [saved, fn => fn(saved)] },
    ui: {
      slot: s => { slots[s.append] = s.render },
      panel: { open: () => true, current: () => ({ sessionID: state.id }) },
      model: { current: () => state.model && ({ providerID:"test", modelID:state.model, variant:"max" }),
        variant: { list: () => ["low","max"] } },
      dialog: { prompt: async ({value}) => { state.drafts.push(value); return state.text } },
    },
    theme,
    themeMode: "light",
    data: { session: { status: () => state.status ?? "idle", get: () => ({projectID:state.projectID}), message:{list:()=>state.messages} } },
    client: {
      session: {
        create: async args => {
          const id = "side" + Object.keys(children).length
          return children[id] = {...args,id,projectID:state.projectID}
        },
        get: async ({sessionID}) => children[sessionID],
        switchModel: async ({sessionID,model}) => { children[sessionID].model = model },
        prompt: async args => { prompts.push(args); return {id:"msg"} },
      },
      skill:{list:async()=>({data:[]})},
      experimental: { generate:{ text: args => { generated.push(args); return state.generate() } }, session: { wait: async () => { await state.wait } } },
      // 只認得追問對話；誤用主對話的識別碼時會失敗。
      message: {list: async ({sessionID}) => state.listError || !children[sessionID] ? Promise.reject(Error("list")) : ({data:[...(state.unfinished ?? []),{type:"idle",outcome:state.outcome ?? "succeeded"},
        {type:"assistant",content:[{type:"text",text:"ok"}]}, {id:"msg",type:"user",text:"\n問題：ask"}]})},
    },
  })
  slots.app()
  const panel = extra => [slots["session.panel"]({name:"show-me",sessionID:"a",...extra})].flat(Infinity)
  panel()
  // 展開面板上所有元素，方便檢查實際顯示了哪些元件。
  const elements = (nodes, extra) => (nodes ?? panel(extra)).flat(Infinity).flatMap(n => n?.type ? [n, ...elements(n.children)] : [])
  return {effects, commands, binds, renderer, theme, elements, showVisual:commands["show-me.1"], showSummary:commands["show-me.2"], cleanup, idle, lifecycle, state, children, prompts, saved, generated, options, open:commands["show-me.open"], ask:commands["show-me.ask"], refresh:commands["show-me.r"]}
}

test("瀏覽不建立、同時送出只建立一次、跨專案分開", async () => {
  const {open,ask,state,children,prompts} = setup()
  open()
  assert.equal(Object.keys(children).length,0)
  await Promise.all([ask(),ask()])
  assert.equal(prompts.length,1)
  assert.equal(Object.keys(children).length,1)
  state.projectID = "two"
  await ask()
  assert.notEqual(prompts[0].sessionID,prompts[1].sessionID)
})

test("模型缺失保留草稿，重試同步新進度並跟隨切換", async () => {
  const {ask,state,children,prompts} = setup()
  await ask()
  state.model = undefined
  state.messages.push({type:"user",id:"u1",text:"new progress"})
  await ask()
  assert.equal(prompts.length,1)
  state.model = "second"
  await ask()
  assert.equal(state.drafts.at(-1),"ask")
  assert.equal(children.side0.model.id,"second")
  assert.match(prompts[1].text,/new progress/)
})

test("刷新後過期回覆不覆蓋結果；生成失敗保留最後成功的摘要", async () => {
  const {state,refresh,saved} = setup()
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  const response = goal => ({text: JSON.stringify({goal,decisions:"A",delta:"B",visual:"A --> B"})})
  const first = Promise.withResolvers()
  state.generate = () => first.promise
  const pending = refresh()
  await new Promise(resolve => setImmediate(resolve))
  state.generate = async () => response("new")
  await refresh()
  first.resolve(response("old"))
  await pending
  state.generate = async () => ({text:"bad"})
  await refresh()
  assert.equal(saved['["one","a"]'].summary.goal,"new")
})

test("主對話切換後的延遲回覆只推進原本進度", async () => {
  const {ask,state,saved} = setup()
  const wait = Promise.withResolvers()
  state.wait = wait.promise
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  const first = ask()
  await new Promise(resolve => setImmediate(resolve))
  state.id = "b"
  state.messages = []
  state.wait = undefined
  await ask()
  wait.resolve()
  await first
  assert.equal(saved['["one","a"]'].synced,"a1")
  assert.equal(saved['["one","b"]'].synced,undefined)
})

test("摘要降低思考強度，追問沿用目前設定；指定摘要模型時改用該模型", async () => {
  const {ask,refresh,state,children,generated,options} = setup()
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  state.generate = async () => ({text:"bad"})
  await refresh()
  assert.deepEqual(generated[0].model,{providerID:"test",id:"first",variant:"low"})
  await ask()
  assert.equal(children.side0.model.variant,"max")
  options.summaryModel = {providerID:"fast",id:"mini"}
  await refresh()
  assert.deepEqual(generated[1].model,options.summaryModel)
})

test("追問談完按 R 才把結論收進摘要；自動更新保留上次結論", async t => {
  const {ask,refresh,state,saved,generated,elements,showSummary,effects} = setup()
  const k = '["one","a"]'
  const reply = discussion => async () => ({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion})})
  const shown = text => elements().some(e => e.type === "text" && e.children.some(c => String(c).includes(text)))
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  // 沒追問過時不送討論，也不顯示討論結論。
  state.generate = reply("多寫的結論")
  await refresh()
  assert.doesNotMatch(generated[0].prompt, /"talk"/)
  assert.equal(saved[k].summary.discussion, undefined)
  showSummary()
  assert.equal(shown("討論結論"), false)
  await ask()
  assert.equal(saved[k].summary.discussion, undefined)
  state.generate = reply("採用甲案")
  await refresh()
  assert.match(generated[1].prompt, /"talk":"你  ask\\n\\nok"/)
  assert.equal(saved[k].summary.discussion, "採用甲案")
  showSummary()
  assert.equal(shown("收進）\n採用甲案"), true)
  // 主對話完成新的一輪而自動更新：不送追問內容，也不改變上次的結論。
  state.messages.push({type:"assistant",id:"a2",time:{completed:2},content:[]})
  state.generate = reply("自動更新多寫的結論")
  t.mock.timers.enable({apis: ["setTimeout"]})
  effects[0]()
  t.mock.timers.tick(350)
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.reset()
  assert.equal(generated.length, 3)
  assert.doesNotMatch(generated[2].prompt, /"talk"/)
  assert.equal(saved[k].summary.source, "a2")
  assert.equal(saved[k].summary.discussion, "採用甲案")
  // 再按一次 R，模型漏寫結論時仍保留上次的；還沒答完的追問不送出。
  state.generate = reply("")
  state.unfinished = [{type:"assistant",content:[{type:"text",text:"答到一半"}]}, {type:"user",text:"\n問題：還沒答完"}]
  await refresh()
  assert.equal(generated.length, 4)
  assert.match(generated[3].prompt, /"discussion":"採用甲案"/)
  assert.match(generated[3].prompt, /"talk":"你  ask\\n\\nok"/)
  assert.equal(saved[k].summary.discussion, "採用甲案")
  assert.equal(shown("追問沒有新重點，保留上次結論"), true)
  // 中斷或失敗的追問也會留下結束紀錄，同樣不送出；夾在中間時不影響之後答完的。
  const round = (question,answer,outcome) => [{type:"idle",outcome}, {type:"assistant",content:[{type:"text",text:answer}]}, {type:"user",text:"\n問題：" + question}]
  state.unfinished = [...round("第三問","答完了","succeeded"), ...round("第二問","答到一半","interrupted")]
  await refresh()
  assert.match(generated[4].prompt, /"talk":"你  ask\\n\\nok\\n\\n你  第三問\\n\\n答完了"/)
  // 全部都沒答完時不送追問，並說明保留了上次結論。
  state.unfinished = []
  state.outcome = "failed"
  await refresh()
  assert.doesNotMatch(generated[5].prompt, /"talk"/)
  assert.equal(saved[k].summary.discussion, "採用甲案")
  assert.equal(shown("追問沒有新重點，保留上次結論"), true)
  // 讀不到追問紀錄時保留上次摘要，不會默默丟掉結論。
  state.listError = true
  await refresh()
  assert.equal(generated.length, 6)
  assert.equal(saved[k].summary.discussion, "採用甲案")
  // 失敗後不記住這次要求：之後的自動更新不能自己把追問收進去。
  state.listError = false
  state.outcome = "succeeded"
  state.generate = reply("不該出現的結論")
  state.messages.push({type:"assistant",id:"a3",time:{completed:3},content:[]})
  t.mock.timers.enable({apis: ["setTimeout"]})
  effects[0]()
  t.mock.timers.tick(350)
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.reset()
  assert.equal(generated.length, 7)
  assert.doesNotMatch(generated[6].prompt, /"talk"/)
  assert.equal(saved[k].summary.discussion, "採用甲案")
})

// 追問頁底部的狀態：捲動區裡最後一段文字，不會和標題列的提示混淆。
function bottom({elements}) {
  return elements(elements().find(e => e.type === "scrollbox").children).filter(e => e.type === "text").at(-1)
}

test("收錄失敗或沒有重點時如實顯示，新追問完成後不留前一題的提示", async () => {
  const {ask,refresh,state,elements,commands} = setup()
  const page = {elements}
  const is = text => { assert.deepEqual(bottom(page).children, [text]); assert.notEqual(bottom(page).props.fg, "green") }
  const reply = discussion => async () => ({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion})})
  const next = id => { state.unfinished = [{type:"idle",outcome:"succeeded"},{type:"assistant",content:[{type:"text",text:"答"}]},{type:"user",id,text:"\n問題：" + id}] }
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  await ask()
  state.generate = reply("")
  await refresh()
  is("追問沒有可收的重點")
  next("msg2")
  await ask()
  is("這段追問還沒收進摘要，談完按 R")
  state.generate = async () => { throw Error("generate") }
  await refresh()
  is("尚未更新，按 R 重試")
  next("msg3")
  await ask()
  is("這段追問還沒收進摘要，談完按 R")
  state.generate = reply("採用甲案")
  await refresh()
  assert.equal(bottom(page).props.fg, "green")
  state.generate = reply("")
  await refresh()
  is("追問沒有新重點，保留上次結論")
  // 最後一題中斷時只收了前面答完的，不能說全部都收了。
  state.unfinished = [{type:"idle",outcome:"interrupted"},{type:"assistant",content:[{type:"text",text:"半截"}]},{type:"user",id:"msg4",text:"\n問題：中斷"}]
  state.generate = reply("採用乙案")
  await refresh()
  is("已收進答完的追問，最後一題沒答完")
})

test("收錄途中又完成新追問時，標題列不會說已收進", async () => {
  const {ask,refresh,state,elements} = setup()
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  await ask()
  const wait = Promise.withResolvers()
  state.generate = () => wait.promise
  const pending = refresh()
  await new Promise(resolve => setImmediate(resolve))
  state.unfinished = [{type:"idle",outcome:"succeeded"},{type:"assistant",content:[{type:"text",text:"答"}]},{type:"user",id:"msg2",text:"\n問題：第二問"}]
  await ask()
  // 收錄還在進行，提示要留著。
  assert.deepEqual(bottom({elements}).children, ["正在把追問收進摘要…"])
  wait.resolve({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion:"採用甲案"})})
  await pending
  assert.deepEqual(bottom({elements}).children, ["這段追問還沒收進摘要，談完按 R"])
  assert.equal(elements().some(e => e.type === "text" && e.children.includes("結論已收進摘要")), false)
})

test("主對話自動更新時，追問頁仍顯示已收進", async t => {
  const {ask,refresh,state,elements,effects} = setup()
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  state.generate = async () => ({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion:"採用甲案"})})
  await ask()
  await refresh()
  const wait = Promise.withResolvers()
  state.generate = () => wait.promise
  state.messages.push({type:"assistant",id:"a2",time:{completed:2},content:[]})
  t.mock.timers.enable({apis: ["setTimeout"]})
  effects[0]()
  t.mock.timers.tick(350)
  t.mock.timers.reset()
  assert.equal(elements().some(e => e.type === "text" && e.children.includes("整理中…")), true)
  assert.equal(bottom({elements}).props.fg, "green")
  wait.reject(Error("stop"))
  await new Promise(resolve => setImmediate(resolve))
  // 自動更新失敗只在標題列說明，不影響已收進的狀態；之後成功也一樣。
  const retry = () => elements().some(e => e.type === "text" && e.children.includes("尚未更新，按 R 重試"))
  assert.equal(retry(), true)
  assert.equal(bottom({elements}).props.fg, "green")
  state.generate = async () => ({text: JSON.stringify({goal:"新",decisions:"D",delta:"E",visual:"V"})})
  t.mock.timers.enable({apis: ["setTimeout"]})
  effects[0]()
  t.mock.timers.tick(350)
  t.mock.timers.reset()
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(retry(), false)
  assert.equal(bottom({elements}).props.fg, "green")
})

test("自動更新途中主對話又開始回答，這時按 R 不會被忘記", async t => {
  const {ask,refresh,state,saved,generated,elements,effects} = setup()
  const auto = async () => {
    t.mock.timers.enable({apis: ["setTimeout"]})
    effects[0]()
    t.mock.timers.tick(350)
    t.mock.timers.reset()
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  }
  const reply = {text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion:"採用甲案"})}
  for (const finish of [wait => wait.resolve(reply), wait => wait.reject(Error("stop"))]) {
    state.messages.push({type:"assistant",id:"a" + generated.length,time:{completed:1},content:[]})
    await ask()
    const wait = Promise.withResolvers()
    state.generate = () => wait.promise
    await auto()
    assert.doesNotMatch(generated.at(-1).prompt, /"talk"/)
    state.status = "running"
    await refresh()
    finish(wait)
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(bottom({elements}).children, ["主對話答完後會自動整理"])
    state.status = "idle"
    state.generate = async () => reply
    await auto()
    assert.match(generated.at(-1).prompt, /"talk"/)
    assert.equal(saved['["one","a"]'].collected.id, "msg")
  }
})

// 整理還在跑時（自動或按 R 都算），追問或主對話又在回答，這時按 R 都要在答完後收錄。
for (const running of ["自動更新", "手動刷新"]) for (const busy of ["追問", "主對話"]) {
  test(`${running}途中${busy}正在回答，這時按 R 不會被忘記`, async t => {
    const {ask,refresh,state,saved,generated,elements,effects} = setup()
    const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)) }
    const auto = async () => {
      t.mock.timers.enable({apis: ["setTimeout"]})
      effects[0]()
      t.mock.timers.tick(350)
      t.mock.timers.reset()
      await flush()
    }
    const reply = discussion => ({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion})})
    state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
    await ask()
    const first = Promise.withResolvers()
    state.generate = () => first.promise
    if (running === "自動更新") await auto()
    else { void refresh(); await flush() }
    assert.equal(generated.length, 1)
    const wait = Promise.withResolvers()
    let pending
    if (busy === "追問") { state.wait = wait.promise; pending = ask(); await flush() }
    else state.status = "running"
    await refresh()
    const later = busy + "答完後會自動整理"
    const shown = () => elements().some(e => e.type === "text" && e.children.includes(later))
    assert.equal(shown(), true)
    // 先前那次就算晚一點才回來，也不能蓋掉提示或寫入結果。
    state.generate = async () => reply("採用甲案")
    if (busy === "主對話") {
      first.resolve(reply("過期的結論"))
      await flush()
      assert.equal(shown(), true)
      assert.equal(saved['["one","a"]'].summary, undefined)
      state.status = "idle"
      await auto()
    } else {
      wait.resolve()
      await pending
      await flush()
    }
    assert.equal(generated.length, 2)
    assert.match(generated[1].prompt, /"talk"/)
    assert.equal(saved['["one","a"]'].summary.discussion, "採用甲案")
    assert.equal(bottom({elements}).props.fg, "green")
  })
}

test("按 R 失敗後自動更新成功，追問頁不再說尚未更新", async t => {
  const {ask,refresh,state,elements,effects} = setup()
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  await ask()
  state.generate = async () => { throw Error("generate") }
  await refresh()
  assert.deepEqual(bottom({elements}).children, ["尚未更新，按 R 重試"])
  state.generate = async () => ({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V"})})
  t.mock.timers.enable({apis: ["setTimeout"]})
  effects[0]()
  t.mock.timers.tick(350)
  t.mock.timers.reset()
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(bottom({elements}).children, ["這段追問還沒收進摘要，談完按 R"])
})

test("舊版收過的結論沒有時間紀錄，不會說成還沒收；再按 R 會補上", async () => {
  const {ask,refresh,state,saved,elements} = setup()
  await ask()
  saved['["one","a"]'].summary = {goal:"G",decisions:"D",delta:"E",visual:"V",discussion:"採用甲案",source:"a1",time:0,skill:true}
  assert.deepEqual(bottom({elements}).children, ["已有討論結論；有新內容要收時按 R"])
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  state.generate = async () => ({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion:"採用甲案"})})
  await refresh()
  assert.equal(saved['["one","a"]'].collected.id, "msg")
  assert.equal(bottom({elements}).props.fg, "green")
})

test("追問頁說明最新的追問是否已收進摘要，重新開啟後仍看得到", async () => {
  const {commands,ask,refresh,state,saved,children,elements} = setup()
  const line = bottom
  const page = {elements}
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  await ask()
  assert.deepEqual(line(page).children, ["這段追問還沒收進摘要，談完按 R"])
  // 整理期間在追問頁也看得到進度。
  const wait = Promise.withResolvers()
  state.generate = () => wait.promise
  const pending = refresh()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(line(page).children, ["正在把追問收進摘要…"])
  wait.resolve({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion:"採用甲案"})})
  await pending
  assert.match(line(page).children[0], /^已在 .+ 收進摘要，按 2 查看$/)
  assert.equal(line(page).props.fg, "green")
  // 又問了新的問題，就不能再說已收進，標題列也不留舊的成功訊息。
  state.unfinished = [{type:"idle",outcome:"succeeded"},{type:"assistant",content:[{type:"text",text:"第二答"}]},{type:"user",id:"msg2",text:"\n問題：第二問"}]
  await ask()
  assert.deepEqual(line(page).children, ["這段追問還沒收進摘要，談完按 R"])
  assert.equal(elements().some(e => e.type === "text" && e.children.includes("結論已收進摘要")), false)
  // 模型沒有寫出結論時，不能標成已收進。
  state.generate = async () => ({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V"})})
  await refresh()
  assert.equal(saved['["one","a"]'].collected.id, "msg")
  state.generate = async () => ({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion:"採用乙案"})})
  await refresh()
  assert.equal(saved['["one","a"]'].collected.id, "msg2")
  // 重開後直接切到追問頁：載入先前的對話，並顯示同樣的狀態。
  const next = setup()
  Object.assign(next.saved, saved)
  Object.assign(next.children, children)
  next.state.unfinished = state.unfinished
  next.commands["show-me.3"]()
  next.elements()
  next.effects.at(-2)()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(next.elements().filter(e => e.type === "markdown").map(e => e.props.content), ["ok","第二答"])
  assert.match(line(next).children[0], /^已在 .+ 收進摘要，按 2 查看$/)
})

test("重開後載入追問紀錄失敗時顯示提示", async () => {
  const {ask,saved,children} = setup()
  await ask()
  const next = setup()
  Object.assign(next.saved, saved)
  Object.assign(next.children, children)
  next.state.listError = true
  next.commands["show-me.3"]()
  next.elements()
  next.effects.at(-2)()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(next.elements().some(e => e.type === "text" && e.children.includes("無法載入追問紀錄")), true)
  assert.equal(next.elements().some(e => e.type === "markdown"), false)
})

test("主對話還沒有任何回答時按 R，不會說成正在回答", async () => {
  const {refresh,generated,elements} = setup()
  await refresh()
  assert.equal(generated.length, 0)
  assert.equal(elements().some(e => e.type === "text" && e.children.includes("主對話有回答後會自動整理")), true)
})

test("主對話還在回答時按 R，答完後自動收進追問", async t => {
  const {ask,refresh,state,saved,generated,elements,effects} = setup()
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  const shown = text => elements().some(e => e.type === "text" && e.children.includes(text))
  const auto = async () => {
    t.mock.timers.enable({apis: ["setTimeout"]})
    effects[0]()
    t.mock.timers.tick(350)
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
    t.mock.timers.reset()
  }
  await ask()
  state.status = "running"
  await refresh()
  assert.equal(generated.length, 0)
  assert.equal(shown("主對話答完後會自動整理"), true)
  state.status = "idle"
  state.generate = async () => ({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion:"弄懂了"})})
  await auto()
  assert.match(generated[0].prompt, /"talk"/)
  assert.equal(saved['["one","a"]'].summary.discussion, "弄懂了")
  // 收過一次就結束，之後的自動更新不再帶追問。
  state.messages.push({type:"assistant",id:"a2",time:{completed:2},content:[]})
  await auto()
  assert.equal(generated.length, 2)
  assert.doesNotMatch(generated[1].prompt, /"talk"/)
})

test("整理到一半主對話又有新回答時，重做仍會收進追問；沒有重點時說明", async () => {
  const {ask,refresh,state,saved,generated,elements} = setup()
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  await ask()
  const reply = {text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion:""})}
  state.generate = async () => {
    if (generated.length === 1) state.messages.push({type:"assistant",id:"a2",time:{completed:2},content:[]})
    return reply
  }
  await refresh()
  assert.equal(generated.length, 2)
  assert.match(generated[1].prompt, /"talk"/)
  assert.equal(saved['["one","a"]'].summary.source, "a2")
  assert.equal(elements().some(e => e.type === "text" && e.children.includes("追問沒有可收的重點")), true)
})

test("追問以對話呈現：送出後立即顯示問題，回答中按 R 不會重新產生", async () => {
  const {ask,refresh,state,saved,generated,elements} = setup()
  state.messages.push({type:"assistant",id:"a1",time:{completed:1},content:[]})
  const texts = () => elements().filter(e => e.type === "text").flatMap(e => e.children)
  const questions = () => elements().filter(e => e.type === "box" && e.props?.borderStyle).map(e => e.children[0].children[0])
  const answers = () => elements().filter(e => e.type === "markdown").map(e => e.props.content)
  await ask()
  assert.deepEqual(questions(), ["ask"])
  assert.deepEqual(answers(), ["ok"])
  assert.equal(texts().includes("這段追問還沒收進摘要，談完按 R"), true)
  // 第二次追問還在等回答時，先前的對話仍在，新問題也已顯示。
  const wait = Promise.withResolvers()
  state.wait = wait.promise
  state.text = "第二問"
  const pending = ask()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(questions(), ["ask","第二問"])
  assert.deepEqual(answers(), ["ok"])
  assert.equal(texts().includes("回答中…"), true)
  await refresh()
  assert.equal(generated.length, 0)
  assert.equal(texts().includes("追問答完後會自動整理"), true)
  // 失敗時保留對話並提示重試。
  state.generate = async () => ({text: JSON.stringify({goal:"G",decisions:"D",delta:"E",visual:"V",discussion:"採用甲案"})})
  wait.reject(Error("wait"))
  await pending
  assert.deepEqual(questions(), ["ask"])
  assert.equal(texts().includes("追問未完成。按 A 檢查草稿後重試。"), true)
  // 等待期間按過 R，追問結束後就接著整理。
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(generated.length, 1)
  assert.match(generated[0].prompt, /"talk"/)
  assert.equal(saved['["one","a"]'].summary.discussion, "採用甲案")
  assert.equal(texts().includes("結論已收進摘要"), true)
  // 收錄成功後，底部不再停在追問失敗的提示。
  assert.equal(bottom({elements}).props.fg, "green")
})

test("重新開啟後第一次追問，等待時仍看得到先前的對話", async () => {
  const {ask,state,saved,elements,children} = setup()
  await ask()
  const next = setup()
  Object.assign(next.saved, saved)
  Object.assign(next.children, children)
  const wait = Promise.withResolvers()
  next.state.wait = wait.promise
  const pending = next.ask()
  for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(next.elements().filter(e => e.type === "markdown").map(e => e.props.content), ["ok"])
  wait.resolve()
  await pending
})

test("重新開啟後追問失敗，仍看得到先前的對話", async () => {
  const {ask,saved,children} = setup()
  await ask()
  const next = setup()
  Object.assign(next.saved, saved)
  Object.assign(next.children, children)
  next.state.model = undefined
  await next.ask()
  assert.equal(next.prompts.length, 0)
  assert.deepEqual(next.elements().filter(e => e.type === "markdown").map(e => e.props.content), ["ok"])
  assert.equal(next.elements().some(e => e.type === "text" && e.children.includes("追問未完成。按 A 檢查草稿後重試。")), true)
})

test("圖解頁把 Mermaid 交給圖表渲染器，舊版純文字圖解照原文顯示", () => {
  const {saved,elements,showSummary,showVisual,renderer,theme} = setup()
  const show = visual => {
    saved['["one","a"]'] = {summary:{goal:"目標",decisions:"B",delta:"C",visual,source:"a1",time:0,skill:true}}
    return elements()
  }
  const mermaid = "flowchart LR\n  A --> B"
  // 打開面板預設就是圖解；切到摘要時不畫圖，再切回來仍是圖解。
  assert.equal(show(mermaid).some(e => e.type === "markdown"), true)
  showSummary()
  const summaryPage = show(mermaid)
  assert.equal(summaryPage.some(e => e.type === "markdown"), false)
  assert.equal(summaryPage.some(e => e.type === "text" && e.children.some(c => String(c).startsWith("在做什麼\n目標"))), true)
  showVisual()
  const markdown = show(mermaid).filter(e => e.type === "markdown")
  assert.equal(markdown.length, 1)
  assert.equal(markdown[0].props.content, "```mermaid\n" + mermaid + "\n```")
  // 配色取自目前主題，圖表才會和主對話一致。
  assert.deepEqual(markdown[0].props.renderBlock, {renderer,colors:{theme,mode:"light"}})
  const old = show("首頁\n  |\n  v")
  assert.equal(old.some(e => e.type === "markdown"), false)
  assert.equal(old.some(e => e.type === "text" && e.children.includes("首頁\n  |\n  v")), true)
})

test("缺少 show-me Skill 時只在圖解頁提示", () => {
  const {saved,elements,showSummary,showVisual} = setup()
  const hint = skill => {
    saved['["one","a"]'] = {summary:{goal:"A",decisions:"B",delta:"C",visual:"flowchart LR\n  A --> B",source:"a1",time:0,skill}}
    return elements().some(e => e.type === "text" && e.children.includes("缺少 show-me Skill"))
  }
  assert.equal(hint(false), true)
  assert.equal(hint(true), false)
  showSummary()
  assert.equal(hint(false), false)
  showVisual()
  assert.equal(hint(false), true)
})

test("切換主題後圖解改用新顏色，卸載時釋放所有樣式", async () => {
  const {saved,elements,theme,cleanup,idle,lifecycle,state} = setup()
  saved['["one","a"]'] = {summary:{goal:"A",decisions:"B",delta:"C",visual:"flowchart LR\n  A --> B",source:"a1",time:0,skill:true}}
  const style = () => elements().find(e => e.type === "markdown").props.syntaxStyle
  const before = style()
  // 主題沒變時沿用同一份樣式，不重複建立。
  assert.equal(style(), before)
  theme.text.base = "red"
  assert.equal(style().styles.default.fg, "red")
  // 切回用過的顏色時沿用原本那份，反覆切換才不會越積越多。
  theme.text.base = undefined
  assert.equal(style(), before)
  // 舊樣式可能還在畫面上，卸載前不能釋放。
  assert.deepEqual(lifecycle, [])
  // 其中一份釋放失敗時，其他份仍要釋放。
  state.destroyError = true
  idle.resolve()
  await cleanup()
  assert.deepEqual(lifecycle, ["destroy","destroy"])
})

// 樣式在畫圖時才建立，先畫出一張圖再測卸載。
function setupDrawn() {
  const result = setup()
  result.saved['["one","a"]'] = {summary:{goal:"A",decisions:"B",delta:"C",visual:"flowchart LR\n  A --> B",source:"a1",time:0,skill:true}}
  result.elements()
  return result
}

test("外掛卸載時等畫面閒置後才釋放樣式", async () => {
  const {cleanup,idle,lifecycle} = setupDrawn()
  const done = cleanup()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(lifecycle, [])
  idle.resolve()
  await done
  assert.deepEqual(lifecycle, ["destroy"])
})

test("等待畫面閒置失敗時仍釋放樣式", async () => {
  const {cleanup,idle,lifecycle} = setupDrawn()
  const done = cleanup()
  idle.reject(Error("idle"))
  await done
  assert.deepEqual(lifecycle, ["destroy"])
})

test("畫面一直不閒置時卸載不會卡住，閒置後才釋放樣式", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]})
  const {cleanup,idle,lifecycle} = setupDrawn()
  const done = cleanup()
  t.mock.timers.tick(1000)
  await done
  assert.deepEqual(lifecycle, [])
  idle.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(lifecycle, ["destroy"])
})

test("釋放樣式出錯時不影響外掛卸載", async () => {
  const {cleanup,idle,lifecycle,state} = setupDrawn()
  state.destroyError = true
  idle.resolve()
  await cleanup()
  assert.deepEqual(lifecycle, ["destroy"])
})

test("底部每個快捷鍵點擊後執行對應動作", () => {
  const {elements} = setup()
  const calls = []
  const bar = elements(undefined, {close: () => calls.push("Q"), toggleFullscreen: () => calls.push("F")})
    .filter(e => e.type === "box" && e.props?.onMouseDown)
  const label = e => e.children.map(c => c.children.join("")).join("")
  assert.deepEqual(bar.map(label), ["A 追問","R 刷新","F 全螢幕","Q 關閉"])
  bar[2].props.onMouseDown()
  bar[3].props.onMouseDown()
  assert.deepEqual(calls, ["F","Q"])
})

test("滾輪一格三行，PgUp、PgDn 一次半頁，切換頁籤回到頂端，追問頁停在底部", () => {
  const {commands,binds,elements} = setup()
  assert.equal(binds["show-me.page.up"], "pageup,kppageup")
  assert.equal(binds["show-me.page.down"], "pagedown,kppagedown")
  const moves = []
  const {props} = elements().find(e => e.type === "scrollbox")
  assert.equal(props.scrollAcceleration.tick(), 3)
  props.ref({
    viewport: {height: 12}, scrollBy: n => moves.push(n), scrollTo: n => moves.push(["top", n]),
  })
  commands["show-me.page.down"]()
  commands["show-me.page.up"]()
  commands["show-me.2"]()
  // 追問頁停在最新的回答。
  commands["show-me.3"]()
  assert.deepEqual(moves, [6, -6, ["top", 0], ["top", Infinity]])
})

test("追問頁有對話時捲到最底，沒有對話或在其他頁時不捲", async t => {
  const {ask,elements,effects,showVisual} = setup()
  const moves = []
  // 執行目前畫面最後註冊的效果，也就是捲到最底的那一個。
  const run = () => {
    elements().find(e => e.type === "scrollbox").props.ref({scrollTo: n => moves.push(n)})
    t.mock.timers.enable({apis: ["setTimeout"]})
    effects.at(-1)()
    t.mock.timers.tick(0)
    t.mock.timers.reset()
  }
  run()
  assert.deepEqual(moves, [])
  await ask()
  run()
  assert.deepEqual(moves, [Infinity])
  showVisual()
  run()
  assert.deepEqual(moves, [Infinity])
})

test("捲動幅度可用外掛設定調整，填錯時用預設值", () => {
  const {commands,elements,options} = setup()
  const moves = []
  const {props} = elements().find(e => e.type === "scrollbox")
  props.ref({viewport: {height: 12}, scrollBy: n => moves.push(n)})
  Object.assign(options, {wheelLines: 5, pageRatio: 0.25})
  assert.equal(props.scrollAcceleration.tick(), 5)
  commands["show-me.page.down"]()
  for (const bad of [0, -1, "5", null, NaN]) {
    Object.assign(options, {wheelLines: bad, pageRatio: bad})
    assert.equal(props.scrollAcceleration.tick(), 3)
    commands["show-me.page.down"]()
  }
  assert.deepEqual(moves, [3, 6, 6, 6, 6, 6])
})

// OpenCode 只認得 from 後面有空白的匯入；少了空白會載入另一份 OpenTUI，滑鼠停在圖上時滾輪就沒反應。
test("圖表渲染器的匯入寫法能被 OpenCode 換成內建的 OpenTUI", () => {
  const source = readFileSync(new URL("./vendor/merman.js", import.meta.url), "utf8")
  assert.match(source, /from\s+"@opentui\/core"/)
  assert.doesNotMatch(source, /from"@opentui\/core"/)
})
