import Database from "better-sqlite3";
import { Command, CommandStatus, CommandType, CommandPayload } from "./models";
import crypto from "crypto";

const DB_PATH = process.env.COMMAND_DB_PATH || "commands.db";

// Lease timeout in milliseconds for RUNNING commands before they are considered stale
const DEFAULT_LEASE_TIMEOUT_MS = 60_000;

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    migrate(db);
  }
  return db;
}

function migrate(database: Database.Database) {
  database
    .prepare(
      `
      CREATE TABLE IF NOT EXISTS commands (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL,
        result TEXT,
        agentId TEXT,
        createdAt TEXT NOT NULL,
        reservedAt TEXT,
        startedAt TEXT,
        completedAt TEXT,
        attempts INTEGER NOT NULL
      )
    `
    )
    .run();
}

export function createCommand(
  type: CommandType,
  payload: CommandPayload
): string {
  const database = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  database
    .prepare(
      `
      INSERT INTO commands (
        id, type, payload, status, result,
        agentId, createdAt, reservedAt, startedAt, completedAt, attempts
      )
      VALUES (
        @id, @type, @payload, @status, @result,
        @agentId, @createdAt, @reservedAt, @startedAt, @completedAt, @attempts
      )
    `
    )
    .run({
      id,
      type,
      payload: JSON.stringify(payload),
      status: "PENDING",
      result: null,
      agentId: null,
      createdAt: now,
      reservedAt: null,
      startedAt: null,
      completedAt: null,
      attempts: 0,
    });

  return id;
}

function rowToCommand(row: any): Command {
  return {
    id: row.id,
    type: row.type,
    payload: JSON.parse(row.payload),
    status: row.status as CommandStatus,
    result: row.result ? JSON.parse(row.result) : null,
    agentId: row.agentId ?? null,
    createdAt: row.createdAt,
    reservedAt: row.reservedAt ?? null,
    startedAt: row.startedAt ?? null,
    completedAt: row.completedAt ?? null,
    attempts: row.attempts,
  };
}

export function getCommandById(id: string): Command | null {
  const database = getDb();
  const row = database
    .prepare(
      `
      SELECT * FROM commands
      WHERE id = ?
    `
    )
    .get(id);

  if (!row) return null;
  return rowToCommand(row);
}

export function reserveNextPendingCommand(agentId: string): Command | null {
  const database = getDb();
  const now = new Date().toISOString();

  const transaction = database.transaction(() => {
    const row = database
      .prepare(
        `
        SELECT * FROM commands
        WHERE status = 'PENDING'
        ORDER BY createdAt ASC
        LIMIT 1
      `
      )
      .get();

    if (!row) return null;

    const updated = database
      .prepare(
        `
        UPDATE commands
        SET status = 'RUNNING',
            agentId = @agentId,
            reservedAt = @reservedAt,
            startedAt = @startedAt,
            attempts = attempts + 1
        WHERE id = @id AND status = 'PENDING'
      `
      )
      .run({
        id: row.id,
        agentId,
        reservedAt: now,
        startedAt: now,
      });

    if (updated.changes === 0) {
      return null;
    }

    const updatedRow = database
      .prepare(
        `
        SELECT * FROM commands
        WHERE id = ?
      `
      )
      .get(row.id);

    return updatedRow ? rowToCommand(updatedRow) : null;
  });

  return transaction();
}

export function completeCommand(
  id: string,
  agentId: string,
  status: "COMPLETED" | "FAILED",
  result: any
): Command | null {
  const database = getDb();
  const now = new Date().toISOString();

  const transaction = database.transaction(() => {
    const existing = database
      .prepare(`SELECT * FROM commands WHERE id = ?`)
      .get(id);

    if (!existing) return null;

    // If already completed, enforce simple idempotency: return existing state
    if (existing.status === "COMPLETED" || existing.status === "FAILED") {
      return rowToCommand(existing);
    }

    if (existing.status !== "RUNNING" || existing.agentId !== agentId) {
      // Do not allow different agents to overwrite or non-running states to be updated
      return rowToCommand(existing);
    }

    database
      .prepare(
        `
        UPDATE commands
        SET status = @status,
            result = @result,
            completedAt = @completedAt
        WHERE id = @id
      `
      )
      .run({
        id,
        status,
        result: JSON.stringify(result),
        completedAt: now,
      });

    const updated = database
      .prepare(`SELECT * FROM commands WHERE id = ?`)
      .get(id);

    return updated ? rowToCommand(updated) : null;
  });

  return transaction();
}

export function requeueRunningCommandsOnStartup(): void {
  const database = getDb();
  database
    .prepare(
      `
      UPDATE commands
      SET status = 'PENDING',
          agentId = NULL,
          reservedAt = NULL,
          startedAt = NULL
      WHERE status = 'RUNNING'
    `
    )
    .run();
}

export function requeueStaleRunningCommands(
  leaseTimeoutMs: number = DEFAULT_LEASE_TIMEOUT_MS
): void {
  const database = getDb();

  const now = Date.now();

  const rows = database
    .prepare(
      `
      SELECT id, reservedAt FROM commands
      WHERE status = 'RUNNING' AND reservedAt IS NOT NULL
    `
    )
    .all();

  const staleIds: string[] = [];
  for (const row of rows) {
    const reservedAt = Date.parse(row.reservedAt);
    if (!Number.isNaN(reservedAt) && now - reservedAt > leaseTimeoutMs) {
      staleIds.push(row.id);
    }
  }

  if (staleIds.length === 0) return;

  const updateStmt = database.prepare(
    `
    UPDATE commands
    SET status = 'PENDING',
        agentId = NULL,
        reservedAt = NULL,
        startedAt = NULL
    WHERE id = ?
  `
  );

  const transaction = database.transaction((ids: string[]) => {
    for (const id of ids) {
      updateStmt.run(id);
    }
  });

  transaction(staleIds);
}


