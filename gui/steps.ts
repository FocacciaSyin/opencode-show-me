export function parseSteps(code: string) {
  if (code.length > 2048) return []
  const steps = code.split("\n").map(s => s.trim()).filter(Boolean)
  return steps.length >= 2 && steps.length <= 8 &&
    steps.every(s => s.length <= 60 && !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(s)) ? steps : []
}

// 遮蔽常見金鑰，並把控制字元換成空白；保留換行、Tab 與原本的空白，段落和縮排才不會跑掉。
// 涵蓋私鑰、網址裡的密碼、「名稱=值」寫法的密碼與權杖、常見服務的金鑰開頭，以及 JWT（三段用句點相連的登入憑證）。
export function redact(text: string) {
  return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/gi, "[遮蔽]")
    .replace(/(:\/\/[^\s:\/@]*:)[^\s@\/]+@/g, "$1[遮蔽]@")
    .replace(/(?:bearer\s+|(?:token|password|passwd|pwd|api[_-]?key|secret(?:[_-]?(?:access[_-]?)?key)?|authorization)["']?\s*[:=]\s*["']?(?:(?:basic|bearer)\s+)?)[^\s"',}]+|\b(?:sk-|ghp_|github_pat_)[\w-]{8,}|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]+/gi, "[遮蔽]")
    .replace(/[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]/g, " ")
}

// 交給模型的訊息內容：保留換行與程式碼區塊，模型才看得出原本的結構；太長的只留開頭。
function body(text: string, limit: number) {
  return redact(text).replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, limit)
}

export function excerpt(text: string, limit = 80) {
  return redact(text).replace(/\s+/g, " ").trim().slice(0, limit)
}

// 把對話內容換成一小段識別值，用來判斷有沒有新訊息；存檔時就不必保留對話原文。
export function digest(text: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return [b >>> 0, a >>> 0, text.length].map(n => n.toString(36)).join("-")
}

// 把整理時間寫成「14:30」，不是今天整理的再加上日期。offset 是當地時間比 UTC 快幾秒。
export function clock(time: number, now: number, offset: number) {
  const at = new Date(time + offset * 1000), today = new Date(now + offset * 1000)
  const two = (n: number) => String(n).padStart(2, "0")
  const hour = `${two(at.getUTCHours())}:${two(at.getUTCMinutes())}`
  return at.toISOString().slice(0, 10) === today.toISOString().slice(0, 10) ? hour : `${at.getUTCMonth() + 1}/${at.getUTCDate()} ${hour}`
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

// 交給模型的對話，最多 16,000 字元。太長時留最新的內容；最後一則提問一定保留，模型才知道要回答什麼。
export function context(messages: Message[]) {
  const limit = 16000
  const lines = messages.slice(0, 100).reverse().flatMap(m => {
    if (m.type === "user") return ["提問：" + body(m.text ?? "", 2000)]
    if (m.type !== "assistant" || !m.time?.completed) return []
    return (m.content ?? []).flatMap(c => c.type === "text" && c.text ?
      ["助手：" + body(c.text, 4000)] : c.type === "tool" && c.name ?
        [`工具：${excerpt(c.name)} ${c.state?.status}`] : [])
  })
  const text = lines.join("\n"), tail = text.slice(-limit)
  // 用位置判斷提問是否完整留在範圍內；比對文字的話，回覆裡引用相同的字會誤判。
  const at = lines.map(line => line.startsWith("提問：")).lastIndexOf(true)
  if (at < 0 || lines.slice(at).join("\n").length <= limit) return tail
  const head = lines[at] + "\n…\n"
  return head + text.slice(head.length - limit)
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

// Mermaid 圖若會連到外部、執行動作或改變設定就不畫：設定指令與設定區塊、點擊動作、圖片節點、樣式裡的網址、HTML、任何網址。
export function risky(source: string) {
  return /^\s*---/.test(source) || /%%\{|@\{|url\(|\bhref\b|(?:^|;)\s*(?:end\s+)*(?:click|link|links)\b|<\/?[a-z]|\/\//im.test(source)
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
        && !source.includes("<") && !risky(source)) return source
    }
  }
}

// index 是正在講解的那一步；傳 -1 畫總覽，不標亮任何一步。
export function chart(steps: string[], index: number) {
  const lines = ["flowchart TD"]
  for (let i = 0; i < steps.length; i++) {
    const text = steps[i].replace(/^(提問|助手)｜/, "").replace(/[`*#<>{}\[\]";:%|\\]/g, " ").replace(/\s+/g, " ").trim()
    const label = (text.slice(0, 22) + (text.length > 22 ? "…" : "")) || "訊息"
    lines.push(`${i ? `S${i-1} --> ` : ""}S${i}["${label}"]`)
  }
  if (index < 0) return lines.join("\n")
  const failed = /^(失敗｜|回合失敗|助手回覆失敗)/.test(steps[index])
  lines.push(`style S${index} ${failed ? "fill:#672e35,stroke:#e79999,color:#fff1ee" : "fill:#20494e,stroke:#6dc4c1,color:#e2fffb"}`)
  if (index) lines.push(`linkStyle ${index-1} stroke:${failed ? "#c96c6c" : "#44aca7"},stroke-width:3px`)
  return lines.join("\n")
}
