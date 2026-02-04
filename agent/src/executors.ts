import fetch from "node-fetch";
import { AgentCommand, DelayPayload, HttpGetJsonPayload, HttpGetJsonResult } from "./types";

export async function executeCommand(
  cmd: AgentCommand,
  randomFail: () => void
): Promise<any> {
  switch (cmd.type) {
    case "DELAY":
      return executeDelay(cmd.payload as DelayPayload, randomFail);
    case "HTTP_GET_JSON":
      return executeHttpGetJson(cmd.payload as HttpGetJsonPayload, randomFail);
    default:
      throw new Error(`Unknown command type: ${(cmd as any).type}`);
  }
}

async function executeDelay(payload: DelayPayload, randomFail: () => void) {
  const start = Date.now();
  const targetMs = payload.ms;

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  const chunk = Math.min(1000, targetMs);
  let waited = 0;

  while (waited < targetMs) {
    randomFail();
    const remaining = targetMs - waited;
    await sleep(Math.min(chunk, remaining));
    waited = Date.now() - start;
  }

  const tookMs = Date.now() - start;
  return { ok: true, tookMs };
}

async function executeHttpGetJson(
  payload: HttpGetJsonPayload,
  randomFail: () => void
): Promise<HttpGetJsonResult> {
  const MAX_BYTES = 16 * 1024;
  randomFail();

  try {
    const response = await fetch(payload.url);
    randomFail();

    const status = response.status;
    const buffer = await response.buffer();
    randomFail();

    const bytesReturned = Math.min(buffer.length, MAX_BYTES);
    const truncated = buffer.length > MAX_BYTES;
    const slice = buffer.slice(0, bytesReturned);

    let body: object | string | null = null;
    let error: string | null = null;

    const text = slice.toString("utf8");

    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }

    return {
      status,
      body,
      truncated,
      bytesReturned,
      error,
    };
  } catch (err: any) {
    return {
      status: 0,
      body: null,
      truncated: false,
      bytesReturned: 0,
      error: err?.message ?? "Unknown error",
    };
  }
}


