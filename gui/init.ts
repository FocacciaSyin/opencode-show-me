import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { activity, excerpt, parseSteps } from "./steps.ts"

const example = "收到使用者的問題\n整理摘要與步驟\n繪製流程圖\n在側邊面板播放"
type Flow = { steps: string[]; index: number; elapsed: number; timer?: TaskHandle; recent?: boolean; notice?: string; busy?: boolean }

export default plugin.defineWindow(ctx => {
  const layout = ctx.GetService("Layout")
  const app = ctx.GetService("App")
  const sessions = ctx.GetService("Sessions")
  const system = ctx.GetService("System")
  const server = ctx.GetService("Server")
  const timeline = ctx.GetService("Timeline")
  const changed = ctx.CreateSignal()
  const flows = new Map<string, Flow>()

  function stop(flow: Flow) {
    flow.timer?.cancel()
    flow.timer = undefined
  }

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
    const flow = { steps: parseSteps(code), index: 0, elapsed: 0 }
    flows.set(id, flow)
    layout.OpenPanel("flow")
    play(id, flow, !app.ReducedMotion())
  }

  function recent(id: string) {
    const session = sessions.Routed()
    if (!session || session.id !== id) return
    const old = flows.get(id)
    if (old) stop(old)
    const flow: Flow = { steps: [], index: 0, elapsed: 0, recent: true, busy: session.busy, notice: "讀取最近對話中…" }
    flows.set(id, flow)
    changed.Fire()
    task.spawn(async () => {
      try {
        const response = await server.RequestAsync("GET", `/api/session/${encodeURIComponent(id)}/message?order=desc&limit=30`,
          undefined, { server: session.serverId, timeout: 10 })
        if (!response.ok || !Array.isArray(response.json?.data)) throw Error()
        flow.steps = activity(response.json.data)
        flow.notice = "還沒有可顯示的訊息。"
      } catch {
        flow.steps = timeline.Turns(id).filter(t => t.text?.trim()).slice(-8).map(t => `${t.role === "user" ? "提問" : "助手"}｜${excerpt(t.text)}`)
        flow.notice = "無法讀取操作，請重新整理。"
      }
      if (flows.get(id) === flow) play(id, flow, !app.ReducedMotion())
    })
  }

  sessions.Changed.Connect(session => {
    const flow = flows.get(session.id)
    if (!flow?.recent || sessions.Routed()?.id !== session.id) return
    if (flow.busy && !session.busy) recent(session.id)
    else flow.busy = session.busy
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
    render(view, { sessionId: id }) {
      const flow = flows.get(id)
      const version = changed.Version()
      const reduced = app.ReducedMotion()
      return view.Memo("flow", JSON.stringify([id, version, reduced]), () => {
        if (!flow?.steps.length) return ui.col({ pad: 16, gap: 12 }, [
          ui.text(flow?.notice ?? (flow ? "請提供 2 至 8 個步驟，每步一行，最多 60 字。" :
            "從目前對話整理最近的提問、操作與結果。"), { wrap: true }),
          ui.button({ text: "讀取最近對話", onPress: view.Handler(() => recent(id)) }),
          ui.button({ text: "播放範例", onPress: view.Handler(() => open(id, example)) }),
        ])
        const { steps, index, elapsed, timer } = flow
        const last = index === steps.length - 1
        const button = (text: string, run: () => void, disabled = false) =>
          ui.button({ text, disabled, onPress: view.Handler(run) })
        return ui.col({ w: "full", h: "full", pad: 16, gap: 12 }, [
          ui.row({ w: "full", align: "center", justify: "between" }, [
            ui.text(flow.recent ? "最近行為" : "流程圖解", { weight: "semibold", size: 16 }),
            button(flow.recent ? "重新整理" : "最近行為", () => recent(id)),
            ui.text(`${index + 1} / ${steps.length}`, { color: "text-weak" }),
          ]),
          ui.virtualList({
            key: id, grow: 1, w: "full", count: steps.length, estimatedRowHeight: 80,
            version: JSON.stringify([steps, index, reduced]), scrollToIndex: index,
            rowVersions: steps.map((_, i) => i === index ? version : 0),
            renderRow(i) {
              const current = i === index
              const progress = last || reduced ? 1 : Math.max(.01, elapsed / 2000)
              return ui.row({ w: "full", align: "center", gap: 12 }, [
                ui.canvas({ w: 52, h: 80, viewBox: [52, 80], align: "center", justify: "center", shapes: [
                  { kind: "rect", rect: [25, 0, 2, i ? 14 : 0], fill: i <= index ? "status-success" : "border-weak" },
                  { kind: "rect", rect: [25, 66, 2, i < steps.length - 1 ? 14 : 0], fill: i < index ? "status-success" : "border-weak" },
                  { kind: "circle", center: [26, 40], radius: 17, stroke: i <= index ? "status-success" : "border-weak", strokeWidth: 2 },
                  { kind: "arc", center: [26, 40], radius: 23, startAngle: -Math.PI / 2,
                    endAngle: Math.PI * (2 * progress - .5), stroke: "status-success", strokeWidth: current ? 3 : 0, cap: "round" },
                ] }, [ui.text(String(i + 1))]),
                ui.text(steps[i], { grow: 1, wrap: true, size: 15, weight: current ? "semibold" : undefined,
                  color: current ? "status-success" : "text-base" }),
              ])
            },
          }),
          ui.row({ gap: 6, wrap: true }, [
            button("上一步", () => play(id, flow, false, index - 1), index === 0),
            button(last ? "已完成" : timer ? "暫停" : index || elapsed ? "繼續" : "播放", () => play(id, flow, !timer), last),
            button("下一步", () => play(id, flow, false, index + 1), last),
            button("重播", () => { flow.elapsed = 0; play(id, flow, true, 0) }),
          ]),
        ])
      })
    },
  })
})
