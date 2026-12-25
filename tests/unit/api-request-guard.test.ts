import { NextRequest } from "next/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { POST as postAgent } from "@/app/api/agent/route"
import { POST as postInteraction } from "@/app/api/agent/interactions/route"
import { GET as getCapabilities } from "@/app/api/capabilities/route"
import { POST as postTool } from "@/app/api/tool/route"

function makePost(path: string, headers: Record<string, string>, body = "{}"): NextRequest {
  return new NextRequest(`http://localhost:3400${path}`, {
    method: "POST",
    headers: { host: "localhost:3400", ...headers },
    body,
  })
}

function makeGet(path: string, headers: Record<string, string>): NextRequest {
  return new NextRequest(`http://localhost:3400${path}`, {
    method: "GET",
    headers: { host: "localhost:3400", ...headers },
  })
}

afterEach(() => {
  delete process.env.AGENTIC_CHAT_API_TOKEN
  delete process.env.AGENTIC_CHAT_ALLOWED_ORIGINS
  vi.restoreAllMocks()
})

describe("REV-P0-09 API request guard", () => {
  it("rejects DNS-rebinding Host headers on all Nexum proxy routes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})))
    expect((await postAgent(makePost("/api/agent", { host: "evil.example:3400", "content-type": "application/json" }))).status).toBe(403)
    expect((await postInteraction(makePost("/api/agent/interactions", { host: "evil.example:3400", "content-type": "application/json" }))).status).toBe(403)
    expect((await postTool(makePost("/api/tool", { host: "evil.example:3400", "content-type": "application/json" }))).status).toBe(403)
    expect((await getCapabilities(makeGet("/api/capabilities", { host: "evil.example:3400" }))).status).toBe(403)
  })

  it("rejects foreign Origin, null Origin, and cross-site/same-site Sec-Fetch-Site", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})))
    expect((await postAgent(makePost("/api/agent", { origin: "https://evil.example", "content-type": "application/json" }))).status).toBe(403)
    expect((await postTool(makePost("/api/tool", { origin: "null", "content-type": "application/json" }))).status).toBe(403)
    expect((await postInteraction(makePost("/api/agent/interactions", { "sec-fetch-site": "cross-site", "content-type": "application/json" }))).status).toBe(403)
    expect((await getCapabilities(makeGet("/api/capabilities", { "sec-fetch-site": "same-site" }))).status).toBe(403)
    expect((await getCapabilities(makeGet("/api/capabilities", { origin: "http://localhost:9999" }))).status).toBe(403)
  })

  it("rejects non-JSON Content-Type on mutating POST routes", async () => {
    expect((await postAgent(makePost("/api/agent", { "content-type": "text/plain" }))).status).toBe(415)
    expect((await postInteraction(makePost("/api/agent/interactions", { "content-type": "application/x-www-form-urlencoded" }))).status).toBe(415)
    expect((await postTool(makePost("/api/tool", {}))).status).toBe(415)
  })

  it("enforces Bearer token when AGENTIC_CHAT_API_TOKEN is configured", async () => {
    process.env.AGENTIC_CHAT_API_TOKEN = "s3cr3t-token"
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})))

    const missing = await getCapabilities(makeGet("/api/capabilities", { "sec-fetch-site": "same-origin" }))
    expect(missing.status).toBe(401)

    const wrong = await postTool(
      makePost("/api/tool", {
        origin: "http://localhost:3400",
        "content-type": "application/json",
        authorization: "Bearer wrong",
      }),
    )
    expect(wrong.status).toBe(401)

    const valid = await postTool(
      makePost("/api/tool", {
        origin: "http://localhost:3400",
        "content-type": "application/json",
        authorization: "Bearer s3cr3t-token",
      }),
    )
    expect(valid.status).toBe(400)
  })

  it("allows same-origin loopback requests and explicitly allowlisted origins", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(Response.json({ tools: [] }))))
    const okGet = await getCapabilities(makeGet("/api/capabilities", { "sec-fetch-site": "same-origin" }))
    expect(okGet.status).toBe(200)

    const okPost = await postAgent(
      makePost("/api/agent", {
        origin: "http://localhost:3400",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json; charset=utf-8",
      }),
    )
    expect(okPost.status).toBe(400)

    process.env.AGENTIC_CHAT_ALLOWED_ORIGINS = "https://chat.internal.example"
    const okAllow = await getCapabilities(
      makeGet("/api/capabilities", {
        host: "chat.internal.example",
        origin: "https://chat.internal.example",
        "sec-fetch-site": "same-origin",
      }),
    )
    expect(okAllow.status).toBe(200)
  })
})
