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
  // 模型把整份圖文再包一層圍欄時（語言可能不寫），先拿掉這層；裡面第一個圍欄要有語言名稱，才確定是包在外面的。
  // 整段只有一張圖時拿掉外層圍欄，顯示時再統一加；圖文混排的內容保持原樣。
  // 圖表前的標題區塊（--- 包住）、%%{ }%% 設定（可能跨行）與 %% 註解一併拿掉，開頭才認得出圖表種類。
  const visual = field("visual").replace(/^```\w*\s*\n((?:(?!```)[\s\S])*```\w[\s\S]*)\n```$/, "$1")
    .replace(/^```\w*\s*((?:(?!```)[\s\S])*?)\s*```$/, "$1")
    .replace(/^---\n[\s\S]*?\n---(\n|$)/, "").replace(/^(\s*(%%\{[\s\S]*?\}%%[ \t]*|%%.*)(\n|$))+/, "").trim()
  if (!visual) throw Error("visual")
  // 討論結論可有可無：沒有追問或還沒談出結果時就不留這一欄。
  const discussion = typeof value?.discussion === "string" ? clean(value.discussion).trim() : ""
  return { goal: field("goal"), decisions: field("decisions"), delta: field("delta"), visual, ...(discussion ? { discussion } : {}) }
}

// 舊版快取的圖解是純文字；只有 Mermaid（用文字描述圖表的語法）才交給圖表渲染器。
export function isDiagram(visual: string) {
  return /^(flowchart|graph|sequenceDiagram|stateDiagram(-v2)?|timeline|gantt|gitGraph)\b/i.test(visual)
}

// 把圖解轉成面板要顯示的 Markdown；舊版純文字圖解回傳 undefined，由面板照原文顯示。
export function visualMarkdown(visual: string) {
  if (/^```mermaid\b/m.test(visual)) return visual
  return isDiagram(visual) ? "```mermaid\n" + visual + "\n```" : undefined
}

type Model = { id: string; providerID: string; variant?: string }

// 設定可能填錯（少欄位、留空或寫成文字），格式正確才採用，否則摘要會一直失敗。
function isModel(value: any): value is Model {
  const filled = (text: unknown) => typeof text === "string" && !!text.trim()
  return filled(value?.providerID) && filled(value?.id) && (value.variant === undefined || filled(value.variant))
}

// 摘要用外掛設定指定的模型；沒指定或填錯就用目前模型，並降低思考強度，避免整理時想太久；沒有 low 就選更輕的。
export function summaryModel(current: () => Model, variants: readonly string[], configured?: unknown): Model {
  if (isModel(configured)) return configured
  const model = current()
  // none、minimal 比 low 更輕，已經選了就保留，避免反而變慢。
  if (model.variant === "none" || model.variant === "minimal") return model
  const variant = ["low", "minimal", "none"].find(name => variants.includes(name))
  return variant ? { ...model, variant } : model
}

export function visualHint(skill?: { content: string }) {
  return skill ? "參考 show-me 的呈現原則，但 visual 仍須是 Mermaid：" + clean(skill.content.slice(0, 3000)) : "缺少 show-me Skill"
}
