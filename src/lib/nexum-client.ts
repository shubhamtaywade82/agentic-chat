/**
 * Backwards-compatibility adapter pointing to the formal Nexum Client SDK
 * under src/lib/nexum/.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { NexumClient } from "./nexum/client";
import type { RunEventEnvelope } from "./nexum/types";
import { NexumError } from "./nexum/errors";

export * from "./nexum";

const LOOPBACK_NAMES = new Set(["127.0.0.1", "localhost", "::1"]);
const JSON_CONTENT_TYPE = /^application\/json\s*(;|$)/i;
const BEARER_HEADER = /^Bearer\s+(\S+)$/i;

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/$/, "").toLowerCase();
}

function parseAllowedOrigins(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
      .map(normalizeOrigin),
  );
}

function extractHostName(value: string): string {
  return value.trim().replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1").toLowerCase();
}

function allowedHostsFor(allowedOrigins: ReadonlySet<string>): Set<string> {
  const hosts = new Set(LOOPBACK_NAMES);
  for (const origin of allowedOrigins) {
    try {
      hosts.add(extractHostName(new URL(origin).host));
    } catch {
      // Ignore malformed entries so misconfiguration fails closed.
    }
  }
  return hosts;
}

function isAllowedOrigin(origin: string, rawHost: string, allowed: ReadonlySet<string>): boolean {
  const norm = normalizeOrigin(origin);
  const hostLower = rawHost.toLowerCase();
  return norm === `http://${hostLower}` || norm === `https://${hostLower}` || allowed.has(norm);
}

function tokensMatch(presented: string, expected: string): boolean {
  const a = createHash("sha256").update(presented).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function reject(status: 401 | 403 | 415, error: string): Response {
  return Response.json({ ok: false, error }, { status });
}

/** Rejects DNS rebinding, cross-site browser requests, non-JSON mutations, and unauthorized callers. */
export function guardApiRequest(req: Request): Response | null {
  const allowedOrigins = parseAllowedOrigins(process.env.AGENTIC_CHAT_ALLOWED_ORIGINS);
  const rawHost = req.headers.get("host")?.trim();
  if (!rawHost || !allowedHostsFor(allowedOrigins).has(extractHostName(rawHost))) {
    return reject(403, "Forbidden host");
  }
  const fetchSite = req.headers.get("sec-fetch-site")?.toLowerCase();
  const isSafe = req.method === "GET" || req.method === "HEAD";
  if (fetchSite && fetchSite !== "same-origin" && !(fetchSite === "none" && isSafe)) {
    return reject(403, "Forbidden cross-site request");
  }
  const origin = req.headers.get("origin");
  if (origin !== null && !isAllowedOrigin(origin, rawHost, allowedOrigins)) {
    return reject(403, "Forbidden origin");
  }
  if (!isSafe && !JSON_CONTENT_TYPE.test(req.headers.get("content-type")?.trim() ?? "")) {
    return reject(415, "Request body must be application/json");
  }
  const expectedToken = process.env.AGENTIC_CHAT_API_TOKEN?.trim();
  if (!expectedToken) return null;
  const presented = BEARER_HEADER.exec(req.headers.get("authorization")?.trim() ?? "")?.[1];
  return presented && tokensMatch(presented, expectedToken) ? null : reject(401, "Unauthorized");
}

export type NexumRunEvent = RunEventEnvelope["payload"] & {
  type: string;
  runId?: string;
  ts?: number;
  [key: string]: unknown;
};

export function nexumHostUrl(): string {
  const raw = process.env.NEXUM_HOST_URL ?? process.env.NEXUM_SERVER_URL ?? "http://127.0.0.1:3777";
  return raw.replace(/\/$/, "");
}

export class NexumHostError extends NexumError {}

export async function createNexumSession(baseUrl: string): Promise<string> {
  const client = new NexumClient({ baseUrl });
  const session = await client.sessions.create();
  return session.id;
}
