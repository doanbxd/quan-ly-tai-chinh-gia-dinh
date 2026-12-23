// Cổng MCP cùng host: POST /mcp (JSON-RPC 2.0), chung lõi dữ liệu với web/API.
import { handleMcp } from "./_mcp.js";
import { err } from "./_lib.js";

export async function onRequest(context) {
  if (context.request.method !== "POST")
    return err("Cổng MCP chỉ nhận POST JSON-RPC.", 405);
  return handleMcp(context.env, context.request);
}
