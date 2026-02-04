export type CommandType = "DELAY" | "HTTP_GET_JSON";

export interface DelayPayload {
  ms: number;
}

export interface HttpGetJsonPayload {
  url: string;
}

export type CommandPayload = DelayPayload | HttpGetJsonPayload;

export interface AgentCommand {
  id: string;
  type: CommandType;
  payload: CommandPayload;
}

export interface AgentNextResponse {
  command: AgentCommand | null;
}

export interface HttpGetJsonResult {
  status: number;
  body: object | string | null;
  truncated: boolean;
  bytesReturned: number;
  error: string | null;
}


