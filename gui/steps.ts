export function parseSteps(code: string) {
  if (code.length > 2048) return []
  const steps = code.split("\n").map(s => s.trim()).filter(Boolean)
  return steps.length >= 2 && steps.length <= 8 &&
    steps.every(s => s.length <= 60 && !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(s)) ? steps : []
}

export function excerpt(text: string, limit = 80) {
  return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/gi, "[遮蔽]")
    .replace(/(?:bearer\s+|(?:token|password|api[_-]?key|secret)["']?\s*[:=]\s*["']?)[^\s"',}]+|(?:sk-|ghp_|github_pat_)[\w-]{8,}/gi, "[遮蔽]")
    .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, limit)
}

// 把快捷鍵排成一行說明，相同的修飾鍵（如 Alt+Shift）只寫一次；沒有設定按鍵的動作不列。
export function keyHint(items: [string | null, string][]) {
  const groups = new Map<string, string[]>()
  for (const [bind, label] of items) {
    if (!bind) continue
    const text = bind.replace(/\bmod\b/i, "Ctrl／Cmd").replace(/\b[a-z]/g, c => c.toUpperCase())
    const cut = text.lastIndexOf("+")
    const prefix = text.slice(0, Math.max(0, cut))
    groups.set(prefix, [...groups.get(prefix) ?? [], `${text.slice(cut + 1)} ${label}`])
  }
  return [...groups].map(([prefix, keys]) => (prefix && prefix + " ＋ ") + keys.join("、")).join("；")
}

export type Message = {
  id?: string
  type: string; text?: string; outcome?: string; error?: unknown; time?: { completed?: number }
  content?: { type: string; text?: string; name?: string; state?: { status?: string } }[]
  snapshot?: { files?: string[] }
}

export function context(messages: Message[]) {
  return messages.slice(0, 30).reverse().flatMap(m => {
    if (m.type === "user") return ["提問：" + excerpt(m.text ?? "")]
    if (m.type !== "assistant" || !m.time?.completed) return []
    return (m.content ?? []).flatMap(c => c.type === "text" && c.text ?
      ["助手：" + excerpt(c.text, 1000)] : c.type === "tool" && c.name ?
        [`工具：${excerpt(c.name)} ${c.state?.status}`] : [])
  }).join("\n").slice(-16000)
}

export function activity(messages: Message[]) {
  const steps: string[] = []
  const names = new Map([
    ["read", "讀取檔案"], ["grep", "搜尋內容"], ["glob", "尋找檔案"], ["patch", "套用修改"],
    ["shell", "執行指令"], ["webfetch", "讀取網頁"], ["websearch", "搜尋網路"], ["subagent", "委派工作"],
  ])
  for (const m of messages.slice().reverse()) {
    if (m.type === "user" && m.text) steps.push("提問｜" + excerpt(m.text))
    if (m.type === "idle" && m.outcome && m.outcome !== "succeeded")
      steps.push(m.outcome === "failed" ? "回合失敗" : "回合中斷")
    if (m.type !== "assistant") continue
    for (const c of m.content ?? []) {
      if (c.type === "text" && c.text?.trim() && m.time?.completed)
        steps.push("助手｜" + excerpt(c.text.replace(/```mermaid\s[\s\S]*?```/gi, "提供圖解")))
      if (c.type !== "tool" || !c.name) continue
      const status = c.state?.status
      const label = status === "completed" ? "完成" : status === "error" ? "失敗" : "進行中"
      steps.push(`${label}｜${names.get(c.name) ?? excerpt(c.name)}`)
    }
    if (m.snapshot?.files?.length) steps.push(`變更 ${m.snapshot.files.length} 個檔案｜` +
      excerpt(m.snapshot.files.slice(0, 3).map(f => f.split(/[\\/]/).pop()).join("、")))
    if (m.error) steps.push("助手回覆失敗")
  }
  const grouped: string[] = []
  let count = 1
  for (let i = 0; i < steps.length; i++) {
    if (steps[i] === steps[i + 1] && /^(完成|失敗|進行中)｜/.test(steps[i])) {
      count++
      continue
    }
    grouped.push(steps[i] + (count > 1 ? ` × ${count}` : ""))
    count = 1
  }
  return grouped.slice(-8)
}

export function latestDiagram(messages: Message[]) {
  for (const m of messages) {
    if (m.type === "user") break
    if (m.type !== "assistant" || !m.time?.completed) continue
    for (const part of m.content ?? []) {
      if (part.type !== "text") continue
      const source = part.text?.match(/^```mermaid[ \t]*\r?\n([^`]{1,6000})^```[ \t]*\r?$/im)?.[1].trim()
      if (source && /^(flowchart|graph|sequenceDiagram|stateDiagram(?:-v2)?|timeline|gitGraph)\b/.test(source)
        && !/(?:bearer\s+|(?:token|password|api[_-]?key|secret)["']?\s*[:=]|PRIVATE KEY|(?:sk-|ghp_|github_pat_)[\w-]{8,})/i.test(source)
        && !/%%\{|^\s*(click|link|links)\b|<|:\/\//im.test(source)) return source
    }
  }
}

export function chart(steps: string[], sequence: boolean, index: number) {
  const lines = sequence ? ["sequenceDiagram", "participant U as 使用者", "participant A as 助手"] : ["flowchart TD"]
  if (sequence && steps.some(s => !/^(提問|助手)｜/.test(s))) lines.push("participant T as 工具")
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]
    const text = step.replace(/^(提問|助手)｜/, "").replace(/[`*#<>{}\[\]";:%|\\]/g, " ").replace(/\s+/g, " ").trim()
    const limit = sequence ? 13 : 22
    const label = (text.slice(0, limit) + (text.length > limit ? "…" : "")) || "訊息"
    if (sequence) {
      const arrow = step.startsWith("提問｜") ? "U->>A" : step.startsWith("助手｜") ? "A-->>U" :
        step.startsWith("進行中｜") ? "A->>T" : /^(回合|助手回覆)/.test(step) ? "Note over A" : "T-->>A"
      if (i === index) lines.push("rect rgba(64, 168, 162, 0.22)")
      lines.push(`${arrow}: ${label}`)
      if (i === index) lines.push("end")
    } else {
      lines.push(`${i ? `S${i-1} --> ` : ""}S${i}["${label}"]`)
    }
  }
  if (!sequence) {
    const failed = /^(失敗｜|回合失敗|助手回覆失敗)/.test(steps[index])
    lines.push(`style S${index} ${failed ? "fill:#672e35,stroke:#e79999,color:#fff1ee" : "fill:#20494e,stroke:#6dc4c1,color:#e2fffb"}`)
    if (index) lines.push(`linkStyle ${index-1} stroke:${failed ? "#c96c6c" : "#44aca7"},stroke-width:3px`)
  }
  return lines.join("\n")
}
