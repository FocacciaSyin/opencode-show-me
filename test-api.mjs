import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const fixture = createServer(async (req, res) => {
  let body = ""
  for await (const chunk of req) body += chunk
  const { stream, tools } = JSON.parse(body)
  const answer = tools?.length ? "TOOLS_ENABLED" : "SIDE_OK"
  const frame = JSON.stringify({ id: "chatcmpl-demo", model: "demo", created: 1700000000,
    choices: [{ index: 0, [stream ? "delta" : "message"]: { role: "assistant", content: answer }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })
  res.setHeader("Content-Type", stream ? "text/event-stream" : "application/json")
  res.end(stream ? `data: ${frame}\n\ndata: [DONE]\n\n` : frame)
})
fixture.listen(0, "127.0.0.1")
await once(fixture, "listening")
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("OPENCODE")))
const cwd = mkdtempSync(join(tmpdir(), "show-me-"))
for (const k of ["CONFIG", "CACHE", "DATA", "STATE"]) {
  env[`XDG_${k}_HOME`] = join(cwd, k)
  mkdirSync(join(cwd, k))
}
env.OPENCODE_PASSWORD = crypto.randomUUID()
env.DEMO_API_KEY = "demo"
env.OPENCODE_CONFIG_CONTENT = JSON.stringify({model:"demo/demo", providers: {demo: {
  name:"Demo", env:["DEMO_API_KEY"], package:"@opencode/ai/providers/openai-compatible",
  settings:{baseURL:`http://127.0.0.1:${fixture.address().port}/v1`}, models:{demo:{name:"Demo"}}
}}})
mkdirSync(join(cwd, "CONFIG", "opencode"))
writeFileSync(join(cwd, "CONFIG", "opencode", "opencode.json"), env.OPENCODE_CONFIG_CONTENT)
const win = process.platform === "win32"
const api = spawn(process.env.SHOW_ME_CLI || (win ? join(env.APPDATA, "npm/node_modules/@opencode/cli/bin/opencode.exe") : "opencode"),
  ["serve", "--hostname", "127.0.0.1", "--port", "43189"], { cwd, env, stdio:"ignore" })
try {
  await once(api, "spawn")
  await new Promise(resolve => setTimeout(resolve, 3000))
  if (api.exitCode !== null) throw Error("無法啟動隔離服務")
  const headers = { authorization: "Basic " + Buffer.from("opencode:" + env.OPENCODE_PASSWORD).toString("base64") }
  for (let i = 0; i < 8; i++) {
    const response = await fetch("http://127.0.0.1:43189/api/model", { headers })
    if ((await response.text()).includes('"demo"')) break
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  const bru = spawn(win ? "cmd.exe" : "bru", win ? ["/c","bru.cmd","run","--sandbox=safe"] : ["run","--sandbox=safe"],
    { cwd: "bruno", env, stdio:"inherit", timeout:45000 })
  process.exitCode = (await once(bru,"exit"))[0] ?? 1
} finally {
  api.kill()
  fixture.close()
}
