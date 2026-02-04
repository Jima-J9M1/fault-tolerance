export type CommandType = "DELAY" | "HTTP_GET_JSON";

export type CommandStatus = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";

export interface CommandPayloadDelay {
  ms: number;
}

export interface CommandPayloadHttpGetJson {
  url: string;
}

export type CommandPayload = CommandPayloadDelay | CommandPayloadHttpGetJson;

export interface Command {
  id: string;
  type: CommandType;
  payload: CommandPayload;
  status: CommandStatus;
  result: any | null;
  agentId: string | null;
  createdAt: string;
  reservedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  attempts: number;
}

export interface CreateCommandRequestBody {
  type: CommandType;
  payload: any;
}

export interface AgentNextRequestBody {
  agentId: string;
}

export interface AgentCompleteRequestBody {
  agentId: string;
  status: "COMPLETED" | "FAILED";
  result: any;
}


