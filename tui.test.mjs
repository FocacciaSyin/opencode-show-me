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
  const slots = {}, commands = {}, saved = {}, children = {}, prompts = [], generated = [], options = {}
  const state = { id: "a", projectID: "one", model: "first", text: "ask", messages: [], drafts: [] }
  const exports = {}
  const modules = {
    "@opencode/plugin/tui": { Plugin: { define: x => x } },
    "./summary.ts": summary,
    "./vendor/merman.js": { createMermaidMarkdownRenderer() {}, resolveOpenCodeDiagramPalette() {} },
    "@opentui/core": { SyntaxStyle: { fromStyles: () => ({}) } },
    "solid-js": { createSignal: v => [() => v, fn => { v = fn(v) }], createEffect() {} },
  }
  const React = {createElement: (type,props) => typeof type === "function" ? type(props) : null}
  Function("require","exports","React",code)(id => modules[id],exports,React)
  exports.default.setup({
    options,
    renderer: {},
    keymap: { layer(fn) { for (const c of fn().commands) commands[c.id] = c.run } },
    storage: { store: () => [saved, fn => fn(saved)] },
    ui: {
      slot: s => { slots[s.append] = s.render },
      panel: { open: () => true, current: () => ({ sessionID: state.id }) },
      model: { current: () => state.model && ({ providerID:"test", modelID:state.model, variant:"max" }),
        variant: { list: () => ["low","max"] } },
      dialog: { prompt: async ({value}) => { state.drafts.push(value); return state.text } },
    },
    theme:{text:{}},
    data: { session: { status: () => "idle", get: () => ({projectID:state.projectID}), message:{list:()=>state.messages} } },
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
      message: {list: async () => ({data:[{type:"idle",outcome:"succeeded"},
        {type:"assistant",content:[{type:"text",text:"ok"}]}, {id:"msg",type:"user",text:"\n問題：ask"}]})},
    },
  })
  slots.app()
  slots["session.panel"]({name:"show-me",sessionID:"a"})
  return {state, children, prompts, saved, generated, options, open:commands["show-me.open"], ask:commands["show-me.ask"], refresh:commands["show-me.r"]}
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
