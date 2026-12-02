import { createMcpHandler } from "agents/mcp/server";
import { createMailServer } from "./mail-server";
import { MAX_COMPOSED_MESSAGE_BYTES, type AppEnv, type AuthProps } from "./types";

/**
 * Largest MCP request body. send_email carries attachments as base64 inside
 * the JSON-RPC body, so the limit follows the largest message we can send
 * (base64 is 4/3 of the bytes) plus room for the rest of the request.
 */
export const MAX_MCP_REQUEST_BYTES = Math.ceil(MAX_COMPOSED_MESSAGE_BYTES * 4 / 3) + 1024 * 1024;

function jsonRpcError(status: number, code: number, message: string): Response {
  return Response.json({ jsonrpc: "2.0", error: { code, message }, id: null }, { status });
}

async function readBoundedText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get("Content-Length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Builds the stateless MCP handler for one authenticated connection.
 *
 * The MCP SDK caps request bodies at 4 MiB, and the legacy-compatible
 * transport in `agents` does not forward `maxRequestBodySize`. POST bodies are
 * therefore read and parsed here, under MAX_MCP_REQUEST_BYTES, and handed to
 * the transport as `parsedBody`, which it accepts without re-reading the body.
 */
export function createMailMcpHandler(env: AppEnv, props: AuthProps): (request: Request) => Promise<Response> {
  const handler = createMcpHandler(
    () => createMailServer(env, props),
    {
      route: "/mcp",
      legacy: "stateless",
      authContext: { props: { ...props } },
      maxRequestBodySize: MAX_MCP_REQUEST_BYTES,
    },
  );
  return async (request) => {
    const isJsonPost = request.method === "POST"
      && (request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/json");
    if (!isJsonPost) return handler.fetch(request);
    const text = await readBoundedText(request, MAX_MCP_REQUEST_BYTES);
    if (text === null) return jsonRpcError(413, -32000, `Payload Too Large: Request body must not exceed ${MAX_MCP_REQUEST_BYTES} bytes`);
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(text);
    } catch {
      return jsonRpcError(400, -32700, "Parse error: Invalid JSON");
    }
    return handler.fetch(new Request(request, { body: text }), { parsedBody });
  };
}
