## Skipr – Fault-Tolerant Single-Agent Command Execution System

### Tech Stack

- **Language**: Node.js + TypeScript  
- **Persistence**: SQLite (via `better-sqlite3`)  
- **Processes**: One Control Server, one Agent  

---

## Project Overview

This project implements a minimal **fault-tolerant command execution system** with:

- **Control Server**: Accepts commands, manages lifecycle, persists state, and coordinates agents.
- **Agent**: Polls for work, executes commands, and reports results.
- **Crash tolerance**: Both server and agent can crash and restart without losing the overall system consistency.
- **Idempotency**: Commands may be executed more than once, but are designed to be safe against duplicates.

Supported command types:

- **`DELAY`**: Sleep for a given number of milliseconds, then return the measured duration.
- **`HTTP_GET_JSON`**: Perform an HTTP GET, parse/truncate JSON, and return status + snippet.

---

## Architecture Overview

### Command Model

Each command stored by the server has (conceptually) the following fields:

- **`id`**: string – unique command identifier.
- **`type`**: `"DELAY"` | `"HTTP_GET_JSON"`.
- **`payload`**: object – type-specific input (`{ ms }` or `{ url }`).
- **`status`**: `"PENDING"` | `"RUNNING"` | `"COMPLETED"` | `"FAILED"`.
- **`result`**: object | null – populated when command finishes.
- **`agentId`**: string | null – which agent is/was running this command.
- **`createdAt`**, **`reservedAt`**, **`startedAt`**, **`completedAt`**: timestamps for lifecycle tracking.
- **`attempts`**: number – how many times this command has been started.

### Command Lifecycle

1. **Created**  
   - `POST /commands` stores a new command with:
     - `status = PENDING`
     - `agentId = null`
2. **Reserved / Running**  
   - Agent calls `POST /agent/next` with its `agentId`.
   - Server picks the oldest `PENDING` command and atomically updates:
     - `status = RUNNING`
     - `agentId = <agentId>`
     - `reservedAt = now`, `startedAt = now`, `attempts++`.
3. **Completed / Failed**  
   - Agent executes the command locally.
   - On finish, agent calls `POST /agent/commands/:id/complete` with:
     - `status = COMPLETED | FAILED`
     - `result` object (type-specific).
   - Server updates:
     - `status`, `result`, `completedAt = now`.

### Crash Recovery & Leases

- **Server restart**:
  - On startup, the server scans for commands with `status = RUNNING`.
  - These are treated as **unfinished** and are deterministically re-queued:
    - `status` is set back to `PENDING`.
    - `agentId` and `reservedAt` are cleared.
  - This means any command that was in-flight when the server died will be retried.

- **Agent crash while server is running**:
  - When the agent reserves a command, `reservedAt` is set.
  - A simple **lease timeout** mechanism runs in the server:
    - Periodically checks for `RUNNING` commands whose `reservedAt` is older than a threshold (e.g. 60s).
    - Those commands are considered **stuck** and returned to the queue:
      - `status = PENDING`
      - `agentId = null`
      - `reservedAt = null`
  - When the agent (or another instance) restarts, it can pick these commands again.

### Idempotency Strategy

- Commands may be executed more than once due to:
  - Server restarts after assigning a command.
  - Agent crashes after finishing a command but before reporting completion.
  - Lease timeout re-queuing “stuck” commands.

To keep behavior safe:

- **`DELAY`**:
  - Only sleeps; has no external side effects.
  - Running it twice just waits twice, which is acceptable.
  - Stored result is “this execution’s duration” (`tookMs`), not a globally unique fact.

- **`HTTP_GET_JSON`**:
  - Uses HTTP `GET`, which is generally idempotent.
  - Even if the remote service isn’t perfectly idempotent, repeating the request is acceptable for this exercise.
  - We treat the final stored result as the last successfully reported outcome.

- **Result reporting**:
  - If a command is already `COMPLETED` and an agent reports the same status and `agentId` again, the server treats it as a **no-op**.
  - If conflicting reports arrive (e.g. different agentId), the server uses **first-writer-wins** and ignores later changes. This is documented as a trade-off for simplicity.

---

## HTTP API (Control Server)

### `POST /commands`

- **Request body**:

```json
{ "type": "DELAY", "payload": { "ms": 5000 } }
```

or

```json
{ "type": "HTTP_GET_JSON", "payload": { "url": "https://example.com/data" } }
```

- **Response**:

```json
{ "commandId": "string" }
```

### `GET /commands/:id`

- **Response**:

```json
{
  "status": "PENDING" | "RUNNING" | "COMPLETED" | "FAILED",
  "result": {},
  "agentId": "string | null"
}
```

### `POST /agent/next`

- **Request body**:

```json
{ "agentId": "agent-123" }
```

- **Response when work is available**:

```json
{
  "command": {
    "id": "string",
    "type": "DELAY" | "HTTP_GET_JSON",
    "payload": {}
  }
}
```

- **Response when no work**:

```json
{ "command": null }
```

### `POST /agent/commands/:id/complete`

- **Request body**:

```json
{
  "agentId": "agent-123",
  "status": "COMPLETED",
  "result": {}
}
```

- **Response**:

```json
{ "ok": true }
```

---

## Agent Behavior

- The agent is a long-running Node.js process that:
  - Generates or is configured with an `agentId`.
  - Polls `POST /agent/next` in a loop.
  - Executes any received command:
    - `DELAY`: wait for `payload.ms` and measure `tookMs`.
    - `HTTP_GET_JSON`: perform `fetch(url)`, capture:
      - `status`
      - a truncated `body` (up to N bytes)
      - `truncated` flag
      - `bytesReturned`
      - `error` if applicable.
  - Posts completion via `POST /agent/commands/:id/complete`.

### Failure Simulation Flags

The agent CLI will support:

- **`--kill-after=N`**:
  - If `N` is small, the agent will terminate after `N` seconds or polling cycles (implementation detail).
  - Used to simulate crashes during:
    - Waiting for commands.
    - Currently running commands.

- **`--random-failures`**:
  - Randomly exits the process during command execution to simulate unpredictable crashes.

On restart, the agent does not need to remember previous state; the server’s lease/timeout logic ensures that any abandoned commands re-enter the queue and are eventually reprocessed.

---

## Persistence Approach

- **Backend**: SQLite, using `better-sqlite3` in the server.
- **Why SQLite**:
  - Single file, robust & transactional.
  - Durable across restarts.
  - Easy to bundle, no external DB server required.

### Key Properties

- **Atomic updates**:
  - Command reservation (`PENDING` → `RUNNING`) is done in a single transaction so that multiple agents cannot pick the same command.
- **Crash safety**:
  - On restart, the server re-derives correct command state purely from the DB:
    - Marks old `RUNNING` commands as `PENDING`.
    - Keeps `COMPLETED` and `FAILED` commands as-is.

---

## Local Development & Running

> Note: Commands below assume your working directory is the project root:  
> `cd /Users/jima/Documents/Fault-Tolerant`

### Prerequisites

- **Node.js** (LTS, e.g. 18+)
- **npm**

### Install Dependencies

- **Server**:

```bash
cd server
npm install
```

- **Agent**:

```bash
cd ../agent
npm install
```

### Build & Run (to be wired)

The `server` and `agent` packages will expose scripts such as:

- **Server**:

```bash
cd server
npm run dev   # run server in watch mode (ts-node-dev)
npm run build # compile TypeScript to dist
npm start     # run compiled JS
```

- **Agent**:

```bash
cd agent
npm run dev   # run agent in watch mode
npm start     # run compiled agent
```

We will wire these scripts as the implementation is added.

---

## Running with Docker (Optional)

If you have Docker and docker-compose installed, you can run the whole system with a single command.

### Build & Run

From the project root:

```bash
docker compose up --build
```

This will:

- Build `server` image from `server/Dockerfile` and expose it on `localhost:3000`.
- Build `agent` image from `agent/Dockerfile` and connect it to the server via Docker network.
- Persist the SQLite DB (`commands.db`) in a named volume (`server-data`).

You can then use the same `curl` commands as in the local section against `http://localhost:3000`.

To stop everything:

```bash
docker compose down
```

You can remove persisted DB data (start fresh) with:

```bash
docker compose down -v
```

If you want to simulate crashes inside the agent container, you can either:

- Override the container command in `docker-compose.yml`, or
- Run an extra agent container with different CLI flags.

For local debugging, it is usually easier to run crash scenarios directly with `npm run dev` on your host.

---

## Testing & Verification Plan

The following manual tests will be supported (with simple scripts or curl commands):

- **Server restart**:
  - Start server, create several `DELAY` and `HTTP_GET_JSON` commands.
  - Stop server abruptly, restart it.
  - Verify commands persist and any `RUNNING` commands are returned to `PENDING`.

- **Agent crash during DELAY**:
  - Start server and agent with `--kill-after` so the agent dies during a delay.
  - After the lease timeout, confirm the command returns to `PENDING` and is eventually completed by a restarted agent.

- **Agent crash after completion but before reporting**:
  - Simulate killing the agent right after internal completion.
  - Verify the command is retried and still ends in a consistent `COMPLETED` state.

- **HTTP_GET_JSON edge cases**:
  - Test non-2xx HTTP statuses, invalid JSON, and large bodies (ensuring truncation and proper flags).

- **Idempotency**:
  - Force duplicate completion reports and verify the server maintains a single, consistent final state per command.

### Helper Script: `test-scenarios.sh`

For convenience, there is a small helper script at the project root:

- **`./test-scenarios.sh basic`**: end-to-end DELAY and HTTP_GET_JSON flow until both commands are `COMPLETED`.
- **`./test-scenarios.sh crash-agent`**: guided steps for “agent crash mid-DELAY” (requires you to start agent with `--kill-after` in another terminal).
- **`./test-scenarios.sh restart-server`**: guided steps for “server restart while command is RUNNING”.

The script assumes:

- Server is already running on `http://localhost:3000`.
- Agent is already running (for `basic` and `restart-server`).

---

## Trade-offs & Design Decisions (Summary)

- **SQLite over JSON files**:
  - Chosen for reliability and transactional semantics; simpler than implementing a robust custom log.
- **RUNNING → PENDING on restart / timeout**:
  - Prefer retrying potentially completed work over silently marking as `FAILED`.
  - Safer default given our command types are idempotent.
- **First-writer-wins on conflicting completions**:
  - Simplifies concurrency handling at the cost of ignoring late conflicting reports.
- **No explicit “exactly-once” guarantee**:
  - System is designed for **at-least-once execution** with **idempotent commands**, which is the realistic approach for distributed systems without heavy coordination.

---

## Reflection & AI Usage (to be filled later)

This implementation was built with substantial AI assistance plus manual iteration:

- **Where AI helped**:
  - Shaping the overall architecture (command lifecycle, lease/timeout strategy, and idempotency model).
  - Bootstrapping TypeScript/Express/SQLite code, the agent polling loop, and the initial README structure.
  - Suggesting concrete test scenarios (agent crashes, server restarts) and how to exercise them with `curl`.
- **Where AI was wrong or needed adjustment**:
  - Some early assumptions about when states would visibly transition required tighter understanding of timing (e.g., seeing `RUNNING` vs immediately `COMPLETED` depending on when status is polled).
  - CLI behavior for `--kill-after` and the human-testing workflow needed refinement to make scenarios reproducible.
  - Error-handling/logging was iterated based on real runs (e.g., ECONNREFUSED when server wasn’t up yet).
- **Manual debugging & reasoning**:
  - Verifying that the DB schema and transaction logic actually enforced “one command at a time” reservations.
  - Manually running through crash/restart scenarios and adjusting instructions + scripts so they match real-world behavior.
  - Confirming that idempotency is acceptable for the two chosen command types (DELAY and HTTP GET) under repeated execution.

*** End Patch} />

