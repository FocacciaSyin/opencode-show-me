export function clean(text: string) {
  return text.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\p{Extended_Pictographic}\ufe0f]/gu, "")
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, "[已遮蔽]")
    .replace(/(?:bearer\s+|(?:token|password|api[_-]?key|secret)["']?\s*[:=]\s*["']?)[^\s"',}]+|(?:sk-|ghp_|github_pat_)[\w-]{8,}/gi, "[已遮蔽]")
}

export function shouldUpdate(previous: string, next: string, question: string, changed: boolean) {
  return !!next && next !== previous && (!previous || changed ||
    !/^(謝謝|感謝|了解|收到|thanks|thank you)[!！。.\s]*$/i.test(question.trim()))
}

export function parseSummary(raw: string) {
  const value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""))
  function field(name: string) {
    const text = typeof value?.[name] === "string" ? clean(value[name]).trim() : ""
    if (!text) throw Error(name)
    return text
  }
  return { goal: field("goal"), decisions: field("decisions"), delta: field("delta"), visual: field("visual") }
}

export function visualHint(skill?: { content: string }) {
  return skill ? "參考 show-me 的呈現原則，僅使用純文字：" + clean(skill.content.slice(0, 3000)) : "缺少 show-me Skill"
}
