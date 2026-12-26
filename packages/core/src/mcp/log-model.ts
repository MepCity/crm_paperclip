export interface McpLogFilters {
  from?: string;
  before?: string;
  tool?: string;
  status?: "success" | "failed";
  userId?: string;
  offset?: number;
}

export interface McpLogRow {
  id: string;
  tool: string;
  code: number;
  person: string | null;
  time: string;
  duration: number;
  client: string;
}

export const MCP_LOG_PAGE_SIZE = 50;
