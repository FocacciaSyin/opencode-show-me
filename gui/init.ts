import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { activity, context, excerpt, parseSteps, chart, latestDiagram, keyHint, digest, clock } from "./steps.ts"
import { instruction, tidy, parts, modelOf } from "./analysis.ts"

// 一份對話的圖解。key 是對話內容的識別值，用來判斷有沒有新訊息；更新期間 text 先沿用上一份。
type Study = { key: string; state: "loading" | "done" | "failed"; text?: string; time?: number }
// 存在本機的圖解：只有模型寫的圖解、識別值與整理時間，不另存對話原文。
type Saved = { key: string; time: number; text: string } | null
// index 與 elapsed 只有指定流程在用：正在播放第幾步、這一步已經過了多久。
type Flow = { steps: string[]; index: number; elapsed: number; timer?: TaskHandle; recent?: boolean; notice?: string; busy?: boolean
  source?: string; input?: string; key?: string; status?: string; study?: Study }

// B、N、P、S、U 取自 back、next、play、start、update；避開 Desktop 已使用的 Alt+Shift+K、R、W。
const shortcuts = [
  { id: "prev", title: "上一步", bind: "alt+shift+b" },
  { id: "play", title: "播放或暫停", bind: "alt+shift+p" },
  { id: "next", title: "下一步", bind: "alt+shift+n" },
  { id: "replay", title: "重播", bind: "alt+shift+s" },
  { id: "recent", title: "讀取最近對話", bind: "alt+shift+u" },
] as const
type Action = typeof shortcuts[number]["id"]

export default plugin.defineWindow(ctx => {
  const layout = ctx.GetService("Layout")
  const app = ctx.GetService("App")
  const sessions = ctx.GetService("Sessions")
  const system = ctx.GetService("System")
  const server = ctx.GetService("Server")
  const timeline = ctx.GetService("Timeline")
  const commands = ctx.GetService("Commands")
  const saved = ctx.GetService("Store").SessionValue<Saved>("diagrams", null)
  const options = ctx.options as { summaryModel?: unknown }
  const changed = ctx.CreateSignal()
  const flows = new Map<string, Flow>()
  const studies = new Map<string, Study>()
  // 展開「更多」的對話。
  const expanded = new Set<string>()

  function stop(flow: Flow) {
    flow.timer?.cancel()
    flow.timer = undefined
  }

  // 指定流程的播放：每兩秒前進一步。
  function play(id: string, flow: Flow, running: boolean, index = flow.index) {
    stop(flow)
    if (flow.index !== index) flow.elapsed = 0
    flow.index = index
    if (running && index < flow.steps.length - 1) {
      const start = system.Now() - flow.elapsed
      function tick() {
        flow.timer = undefined
        if (sessions.Routed()?.id === id) {
          flow.elapsed = Math.max(0, system.Now() - start)
          if (flow.elapsed >= 2000) return play(id, flow, true, index + 1)
          flow.timer = task.delay(app.ReducedMotion() ? (2000 - flow.elapsed) / 1000 : 1 / 30, tick)
        }
        changed.Fire()
      }
      tick()
    } else changed.Fire()
  }

  function open(id: string, code: string) {
    const previous = flows.get(id)
    if (previous) stop(previous)
    const flow: Flow = { steps: parseSteps(code), index: 0, elapsed: 0 }
    flows.set(id, flow)
    layout.OpenPanel("flow")
    play(id, flow, !app.ReducedMotion())
  }

  // 請模型產生文字，失敗時丟出錯誤。Desktop 剛啟動時模型清單可能還沒載入完，會回「找不到模型」，等一下再試，最多試兩次。
  async function generate(session: Session, prompt: string, timeout: number) {
    const model = modelOf(options.summaryModel, session.providerId, session.modelId)
    if (!model) throw Error()
    const send = () => server.RequestAsync("POST", "/api/experimental/generate/text", { model, prompt },
      { server: session.serverId, directory: session.directory, timeout })
    let result = await send()
    for (let again = 0; again < 2 && result.status === 404 && result.json?._tag === "ModelNotFoundError"; again++) {
      await new Promise<void>(done => task.delay(1.5, done))
      result = await send()
    }
    if (!result.ok) throw Error()
    return result.json?.data?.text
  }

  // 這個對話上次整理的圖解：先看記憶體，沒有再讀本機存檔。舊版或損壞的存檔當作沒有。
  function restore(id: string) {
    const known = studies.get(id)
    if (known) return known
    try {
      const value = saved.Get(id)
      if (!value || typeof value.key !== "string") return
      const study: Study = { key: value.key, state: "done", text: tidy(value.text), time: new Date(value.time).getTime() || undefined }
      studies.set(id, study)
      return study
    } catch { /* 當作沒有存檔。 */ }
  }

  // 同一份對話只整理一次：進行中或已完成就沿用，失敗時由使用者按重新整理才重試。
  async function analyze(id: string, flow: Flow, retry: boolean) {
    const session = sessions.Routed()
    if (session?.id !== id || flows.get(id) !== flow || !flow.input || !flow.key) return
    const old = restore(id)
    flow.study = old
    if (old && old.key === flow.key && (old.state !== "failed" || !retry)) return
    if (session.busy || !modelOf(options.summaryModel, session.providerId, session.modelId)) {
      flow.status = session.busy ? "回合結束後更新圖解。" : "找不到可用的模型，請重新整理。"
      return
    }
    const study: Study = { key: flow.key, state: "loading", text: old?.text, time: old?.time }
    studies.set(id, study)
    flow.study = study
    try {
      study.text = tidy(await generate(session, instruction + flow.input, 120))
      study.time = system.Now()
      study.state = "done"
      // 等待期間若已開始整理更新的對話，這份就是舊的：新的已經成功就不用它；
      // 新的還沒成功，就先交給新的顯示並存檔，免得新的失敗時連這份也看不到。
      const latest = studies.get(id) ?? study
      if (latest !== study && latest.state !== "done") {
        latest.text = study.text
        latest.time = study.time
      }
      if (latest === study || latest.state !== "done") saved.Set(id, { key: study.key, time: study.time, text: study.text })
    } catch {
      study.state = "failed"
    }
    changed.Fire()
  }

  function recent(id: string, retry = false) {
    const session = sessions.Routed()
    if (!session || session.id !== id) return
    const old = flows.get(id)
    if (old) stop(old)
    // 重新讀取時先留著原本的畫面，讀完再換，避免閃一下空白。
    const kept = old?.recent ? old : undefined
    const flow: Flow = { steps: kept?.steps ?? [], source: kept?.source, study: restore(id), index: 0, elapsed: 0, recent: true,
      busy: session.busy, notice: "讀取最近對話中…" }
    flows.set(id, flow)
    changed.Fire()
    task.spawn(async () => {
      try {
        const response = await server.RequestAsync("GET", `/api/session/${encodeURIComponent(id)}/message?order=desc&limit=100`,
          undefined, { server: session.serverId, timeout: 10 })
        if (!response.ok || !Array.isArray(response.json?.data)) throw Error()
        flow.steps = activity(response.json.data)
        flow.source = latestDiagram(response.json.data)
        flow.input = context(response.json.data)
        flow.key = digest(flow.input)
        flow.notice = "還沒有可顯示的訊息。"
      } catch {
        flow.steps = timeline.Turns(id).filter(t => t.text?.trim()).slice(-8).map(t => `${t.role === "user" ? "提問" : "助手"}｜${excerpt(t.text)}`)
        flow.source = undefined
        flow.status = "無法讀取最近對話，請重新整理。"
        flow.notice = "無法讀取操作，請重新整理。"
      }
      if (flows.get(id) !== flow) return
      // analyze 在第一次等待前就會設好「整理中」的狀態，所以先重畫一次再等結果。
      const pending = analyze(id, flow, retry)
      changed.Fire()
      await pending
    })
  }

  // 按鈕與快捷鍵共用同一套動作。無法執行時傳回 false，讓按鍵留給輸入框。
  function act(id: string, action: Action) {
    const flow = flows.get(id)
    if (action === "recent") {
      recent(id, flow?.recent)
      return true
    }
    // 上一步、播放、下一步、重播只用在指定流程；最近對話是一整頁圖解，沒有步驟。
    if (!flow?.steps.length || flow.recent) return false
    if (action === "replay") {
      flow.elapsed = 0
      play(id, flow, true, 0)
      return true
    }
    if (action === "prev") {
      if (flow.index <= 0) return false
      play(id, flow, false, flow.index - 1)
      return true
    }
    if (flow.index >= flow.steps.length - 1) return false
    if (action === "play") play(id, flow, !flow.timer)
    else play(id, flow, false, flow.index + 1)
    return true
  }

  sessions.Changed.Connect(session => {
    const flow = flows.get(session.id)
    if (!flow?.recent) return
    // 不是目前顯示的對話：只記下有回合開始過，切回來時由 render 補更新。
    if (sessions.Routed()?.id !== session.id) {
      if (session.busy) flow.busy = true
      return
    }
    if (flow.busy && !session.busy) {
      // 面板沒顯示時先不更新，避免在背景呼叫模型；busy 保持原值，等面板再顯示時由 render 補上。
      if (layout.PanelState("flow") === "visible") recent(session.id)
    } else flow.busy = session.busy
  })

  ctx.AddCodeBlockAction({
    id: "play", title: "Show Me：播放圖解", icon: "play", languages: ["show-me"],
    run: props => {
      if (props.sessionId && !props.streaming) open(props.sessionId, props.code)
    },
  })
  ctx.AddCommand({
    id: "open", title: "Show Me：開啟圖解", slash: { name: "show-me" },
    requiresSession: true, run: () => layout.OpenPanel("flow"),
  })
  for (const { id, title, bind } of shortcuts) ctx.AddCommand({
    id, title: `Show Me：${title}`, bind, editable: true, requiresSession: true,
    // 面板沒顯示時停用，讓按鍵留給其他功能。
    enabled: () => layout.PanelState("flow") === "visible",
    run: () => {
      const session = sessions.Routed()
      return !!session && act(session.id, id)
    },
  })
  ctx.AddPanel({
    id: "flow", title: "Show Me", width: 400,
    onFocus({ sessionId }) {
      if (!flows.has(sessionId) || flows.get(sessionId)?.recent) recent(sessionId)
    },
    onClose({ sessionId }) {
      const flow = flows.get(sessionId)
      if (flow) stop(flow)
      flows.delete(sessionId)
      changed.Fire()
    },
    render(view, { sessionId: id, width }) {
      // 回合在面板隱藏時結束的話，等面板再顯示時補一次更新。
      const waiting = flows.get(id), routed = sessions.Routed()
      if (waiting?.recent && waiting.busy && routed?.id === id && !routed.busy && layout.PanelState("flow") === "visible") {
        waiting.busy = false
        task.defer(() => recent(id))
      }
      const flow = flows.get(id)
      const version = changed.Version()
      const reduced = app.ReducedMotion()
      const binds = shortcuts.map(s => commands.Keybind(`opencode-show-me.${s.id}`))
      return view.Memo("flow", JSON.stringify([id, version, reduced, width, binds]), () => {
        const control = (text: string, action: Action, disabled = false) =>
          ui.button({ text, disabled, onPress: view.Handler(() => act(id, action)) })
        // 按鍵集中在底部一行小字，避免把按鈕擠到換行；只列目前能用的動作。
        const hint = (items: [Action, string, boolean][]) =>
          ui.text(keyHint(items.filter(item => item[2]).map(([action, label]) => [binds[shortcuts.findIndex(s => s.id === action)], label])),
            { wrap: true, size: 12, color: "text-weak" })
        const study = flow?.recent ? flow.study : undefined
        if (!flow || (!flow.steps.length && !study?.text)) return ui.col({ pad: 16, gap: 12 }, [
          ui.text(flow?.notice ?? (flow ? "請提供 2 至 8 個步驟，每步一行，最多 60 字。" :
            "從目前對話整理圖解，幫你看懂最新的主題。"), { wrap: true }),
          control("讀取最近對話", "recent"),
          hint([["recent", "讀取", true]]),
        ])
        const heading = (text: string) => ui.text(text, { weight: "semibold", size: 13, color: "text-weak" })
        const diagram = (source: string) => ui.markdown({ w: "full", source: "```mermaid\n" + source + "\n```" })
        if (flow.recent) {
          const status = study?.state === "loading" ? (study.text ? "有新訊息，正在更新圖解…" : "正在整理圖解…") :
            study?.state === "failed" ? "圖解整理失敗，按重新整理可再試一次。" : flow.status
          const stamp = study?.time ? "整理於 " + clock(study.time, system.Now(), system.UtcOffset(study.time)) : ""
          const open = expanded.has(id)
          // 圖解整理好之後，不必呼叫模型的原圖與操作紀錄收進「更多」。
          const extra = [flow.source && "原圖", study?.text && flow.steps.length > 0 && "操作紀錄"].filter(Boolean)
          return ui.col({ w: "full", h: "full", pad: 12, gap: 12 }, [
            ui.row({ w: "full", align: "center", justify: "between", wrap: true, gap: 6 }, [
              ui.text("最近對話", { weight: "semibold", size: 16 }),
              control("重新整理", "recent"),
            ]),
            ui.col({ w: "full", grow: 1, scrollY: true, gap: 12 }, [
              (status || stamp) && ui.text([status, stamp].filter(Boolean).join("　"), { wrap: true, size: 12, color: "text-weak" }),
              // 圖解是模型寫的 Markdown。程式碼區塊用只顯示原文的元件，文字、表格與檢查過的 Mermaid 圖交給 Desktop 排版。
              study?.text ? ui.col({ key: "study", w: "full", gap: 8 }, parts(study.text).map(part => part.kind === "code"
                ? ui.code({ w: "full", content: part.text, language: part.language, wrap: true })
                : ui.markdown({ w: "full", source: part.kind === "mermaid" ? "```mermaid\n" + part.text + "\n```" : part.text })))
                : heading("操作紀錄"),
              // 圖解還沒整理好時，先顯示不必呼叫模型的操作紀錄。
              !study?.text && diagram(chart(flow.steps, -1)),
              extra.length > 0 && ui.collapsible({
                key: "more", open, ghost: true, size: "small", title: "更多：" + extra.join("、"),
                onToggle: view.Handler(() => {
                  if (open) expanded.delete(id)
                  else expanded.add(id)
                  changed.Fire()
                }),
              }, open ? [
                !!flow.source && heading("原圖（助手回覆裡的圖）"),
                !!flow.source && diagram(flow.source),
                extra.includes("操作紀錄") && heading("操作紀錄"),
                extra.includes("操作紀錄") && diagram(chart(flow.steps, -1)),
              ] : []),
            ]),
            hint([["recent", "重新整理", true]]),
          ])
        }
        const { steps, index, elapsed, timer } = flow
        const last = index >= steps.length - 1
        return ui.col({ w: "full", h: "full", pad: 12, gap: 12 }, [
          ui.row({ w: "full", align: "center", justify: "between", wrap: true, gap: 6 }, [
            control("← 返回最近對話", "recent"),
            ui.text("流程圖解", { weight: "semibold", size: 16 }),
            ui.text(`${index + 1} / ${steps.length}`, { color: "text-weak" }),
          ]),
          ui.virtualList({
            key: id, grow: 1, w: "full", count: steps.length, estimatedRowHeight: 84,
            version: JSON.stringify([steps, index, reduced, width]), scrollToIndex: index,
            rowVersions: steps.map((_, i) => i === index ? version : 0),
            renderRow(i) {
              const current = i === index
              const color = steps[i].startsWith("失敗") || steps[i].endsWith("失敗") ? "status-danger" : "status-success"
              const line = i <= index ? color : "text-weak"
              return ui.col({ w: "full", align: "center" }, [
                ui.frame({ maxW: Math.min(340, Math.max(120, width - 64)), fill: "surface-1",
                  border: current ? color : "border-weak", borderWidth: 1, radius: 4, px: 14, py: 9 }, [
                  ui.text(steps[i], { wrap: true, size: 14, weight: current ? "semibold" : undefined,
                    color: current ? color : "text-strong" }),
                ]),
                i < steps.length - 1 && ui.canvas({ w: 20, h: 44, viewBox: [20, 44], shapes: [
                  { kind: "rect", rect: [9, 0, 2, 37], fill: line },
                  { kind: "polygon", points: [[5, 36], [15, 36], [10, 44]], fill: line },
                  { kind: "circle", center: [10, 5 + 30 * elapsed / 2000], radius: current && !reduced ? 4 : 0, fill: color },
                ] }),
              ])
            },
          }),
          ui.row({ gap: 6, wrap: true }, [
            control("上一步", "prev", index <= 0),
            control(last ? "已完成" : timer ? "暫停" : index > 0 || elapsed ? "繼續" : "播放", "play", last),
            control("下一步", "next", last),
            control("重播", "replay"),
          ]),
          hint([
            ["prev", "上一步", index > 0],
            ["play", timer ? "暫停" : "播放", !last],
            ["next", "下一步", !last],
            ["replay", "重播", true],
            ["recent", "返回", true],
          ]),
        ])
      })
    },
  })
})
