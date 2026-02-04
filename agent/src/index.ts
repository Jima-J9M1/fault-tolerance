import crypto from "crypto";
import fetch from "node-fetch";
import { AgentCommand, AgentNextResponse } from "./types";
import { executeCommand } from "./executors";

interface AgentConfig {
  serverUrl: string;
  agentId: string;
  killAfterSeconds?: number;
  randomFailures: boolean;
}

function parseArgs(argv: string[]): AgentConfig {
  const envServerUrl = process.env.SERVER_URL;
  const envAgentId = process.env.AGENT_ID;

  let serverUrl: string = envServerUrl ?? "http://localhost:3000";
  let agentId: string = envAgentId ?? `agent-${crypto.randomUUID()}`;
  let killAfterSeconds: number | undefined;
  let randomFailures = false;

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--server-url" && argv[i + 1]) {
      serverUrl = argv[++i] as string;
    } else if (arg === "--agent-id" && argv[i + 1]) {
      agentId = argv[++i] as string;
    } else if (arg === "--kill-after" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (!Number.isNaN(n) && n > 0) {
        killAfterSeconds = n;
      }
    } else if (arg === "--random-failures") {
      randomFailures = true;
    }
  }

  return { serverUrl, agentId, killAfterSeconds, randomFailures };
}

async function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function pollLoop(config: AgentConfig) {
  const { serverUrl, agentId } = config;
  const pollIntervalMs = 1000;

  let startTime = Date.now();

  const shouldKill = () => {
    if (!config.killAfterSeconds) return false;
    const elapsedSeconds = (Date.now() - startTime) / 1000;
    return elapsedSeconds > config.killAfterSeconds;
  };

  const randomFail = () => {
    if (!config.randomFailures) return;
    if (Math.random() < 0.05) {
      // 5% chance to crash at injection points
      console.error("Agent crashing due to --random-failures");
      process.exit(1);
    }
  };

  console.log(
    `Agent ${agentId} starting. Server: ${serverUrl}, killAfterSeconds: ${config.killAfterSeconds ?? "none"}, randomFailures: ${config.randomFailures}`
  );

  while (true) {
    if (shouldKill()) {
      console.error("Agent exiting due to --kill-after");
      process.exit(1);
    }

    try {
      const next = await fetch(`${serverUrl}/agent/next`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentId }),
      });

      if (!next.ok) {
        console.error("Error fetching next command:", next.status, next.statusText);
        await sleep(pollIntervalMs);
        continue;
      }

      const data = (await next.json()) as AgentNextResponse;
      const cmd: AgentCommand | null = data.command;

      if (!cmd) {
        await sleep(pollIntervalMs);
        continue;
      }

      console.log(`Agent ${agentId} executing command ${cmd.id} (${cmd.type})`);

      randomFail();

      const result = await executeCommand(cmd, randomFail);

      randomFail();

      const completeResp = await fetch(
        `${serverUrl}/agent/commands/${encodeURIComponent(cmd.id)}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            agentId,
            status: "COMPLETED",
            result,
          }),
        }
      );

      if (!completeResp.ok) {
        console.error(
          "Error reporting completion:",
          completeResp.status,
          completeResp.statusText
        );
      }
    } catch (err) {
      console.error("Agent error in loop:", err);
      await sleep(pollIntervalMs);
    }
  }
}

async function main() {
  const config = parseArgs(process.argv);
  await pollLoop(config);
}

main().catch((err) => {
  console.error("Fatal agent error:", err);
  process.exit(1);
});


