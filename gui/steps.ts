export function parseSteps(code: string) {
  if (code.length > 2048) return []
  const steps = code.split("\n").map(s => s.trim()).filter(Boolean)
  return steps.length >= 2 && steps.length <= 8 &&
    steps.every(s => s.length <= 60 && !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(s)) ? steps : []
}

export function excerpt(text: string) {
  return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/gi, "[遮蔽]")
    .replace(/(?:bearer\s+|(?:token|password|api[_-]?key|secret)["']?\s*[:=]\s*["']?)[^\s"',}]+|(?:sk-|ghp_|github_pat_)[\w-]{8,}/gi, "[遮蔽]")
    .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)
}

type Message = {
  type: string; text?: string; outcome?: string; error?: unknown; time?: { completed?: number }
  content?: { type: string; text?: string; name?: string; state?: { status?: string } }[]
  snapshot?: { files?: string[] }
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
        steps.push("助手｜" + excerpt(c.text))
      if (c.type !== "tool" || !c.name) continue
      const status = c.state?.status
      const label = status === "completed" ? "完成" : status === "error" ? "失敗" : "進行中"
      steps.push(`${label}｜${names.get(c.name) ?? excerpt(c.name)}`)
    }
    if (m.snapshot?.files?.length) steps.push(`變更 ${m.snapshot.files.length} 個檔案｜` +
      excerpt(m.snapshot.files.slice(0, 3).map(f => f.split(/[\\/]/).pop()).join("、")))
    if (m.error) steps.push("助手回覆失敗")
  }
  return steps.slice(-8)
}
