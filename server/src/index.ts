import express, { Request, Response } from "express";
import {
  AgentCompleteRequestBody,
  AgentNextRequestBody,
  Command,
  CommandStatus,
  CreateCommandRequestBody,
} from "./models";
import {
  completeCommand,
  createCommand,
  getCommandById,
  requeueRunningCommandsOnStartup,
  requeueStaleRunningCommands,
  reserveNextPendingCommand,
} from "./db";

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const LEASE_SWEEP_INTERVAL_MS = 10_000;

// Recovery on startup: reset RUNNING -> PENDING
requeueRunningCommandsOnStartup();

// Background job: requeue stale RUNNING commands
setInterval(() => {
  try {
    requeueStaleRunningCommands();
  } catch (err) {
    // This is best-effort; log and continue
    console.error("Error requeueing stale commands", err);
  }
}, LEASE_SWEEP_INTERVAL_MS);

// POST /commands
app.post(
  "/commands",
  (req: Request<unknown, unknown, CreateCommandRequestBody>, res: Response) => {
    const { type, payload } = req.body || {};

    if (type !== "DELAY" && type !== "HTTP_GET_JSON") {
      return res.status(400).json({ error: "Invalid command type" });
    }

    if (type === "DELAY") {
      if (
        !payload ||
        typeof payload.ms !== "number" ||
        !Number.isFinite(payload.ms) ||
        payload.ms < 0
      ) {
        return res.status(400).json({ error: "Invalid payload for DELAY" });
      }
    }

    if (type === "HTTP_GET_JSON") {
      if (!payload || typeof payload.url !== "string" || !payload.url) {
        return res.status(400).json({ error: "Invalid payload for HTTP_GET_JSON" });
      }
    }

    const id = createCommand(type, payload);
    return res.status(201).json({ commandId: id });
  }
);

// GET /commands/:id
app.get("/commands/:id", (req: Request, res: Response) => {
  const id = typeof req.params.id === "string" ? req.params.id : String(req.params.id?.[0] || "");
  const cmd = getCommandById(id);
  if (!cmd) {
    return res.status(404).json({ error: "Command not found" });
  }

  const responseBody: {
    status: CommandStatus;
    result: any;
    agentId: string | null;
  } = {
    status: cmd.status,
    result: cmd.result,
    agentId: cmd.agentId,
  };

  return res.json(responseBody);
});

// POST /agent/next
app.post(
  "/agent/next",
  (req: Request<unknown, unknown, AgentNextRequestBody>, res: Response) => {
    const { agentId } = req.body || {};
    if (!agentId || typeof agentId !== "string") {
      return res.status(400).json({ error: "agentId is required" });
    }

    const cmd: Command | null = reserveNextPendingCommand(agentId);
    if (!cmd) {
      return res.json({ command: null });
    }

    return res.json({
      command: {
        id: cmd.id,
        type: cmd.type,
        payload: cmd.payload,
      },
    });
  }
);

// POST /agent/commands/:id/complete
app.post(
  "/agent/commands/:id/complete",
  (req: Request<{ id: string }, unknown, AgentCompleteRequestBody>, res: Response) => {
    const id = typeof req.params.id === "string" ? req.params.id : String(req.params.id?.[0] || "");
    const { agentId, status, result } = req.body || {};

    if (!agentId || typeof agentId !== "string") {
      return res.status(400).json({ error: "agentId is required" });
    }

    if (status !== "COMPLETED" && status !== "FAILED") {
      return res.status(400).json({ error: "Invalid status" });
    }

    const updated = completeCommand(id, agentId, status, result);
    if (!updated) {
      return res.status(404).json({ error: "Command not found" });
    }

    return res.json({ ok: true });
  }
);

app.listen(PORT, () => {
  console.log(`Control server listening on port ${PORT}`);
});


