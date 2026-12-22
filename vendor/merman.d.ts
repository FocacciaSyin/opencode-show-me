import type { CliRenderer, ColorInput, MarkdownOptions } from "@opentui/core"

export function resolveOpenCodeDiagramPalette(theme: unknown, mode: "dark" | "light"): Record<string, ColorInput>
export function createMermaidMarkdownRenderer(
  renderer: CliRenderer,
  options?: { colors?: Record<string, ColorInput> },
): NonNullable<MarkdownOptions["renderBlock"]>