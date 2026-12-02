/**
 * Named connections let one person connect several mailboxes from the same app.
 *
 * Some MCP clients (claude.ai, Claude Code) refuse or silently drop a second
 * connector whose URL matches an existing one, and they ignore the query
 * string when comparing. Each mailbox therefore gets its own path:
 * `/mcp` for the first one and `/mcp/<name>` for any other, such as
 * `/mcp/work`. The name only tells connections apart in the client; the
 * mailbox itself is still chosen by signing in.
 */
export const MCP_ROUTE = "/mcp";
const CONNECTION_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/u;

/**
 * Returns `null` for the default `/mcp` path, the connection name for
 * `/mcp/<name>`, and `undefined` for any other path.
 */
export function connectionNameFromPath(pathname: string): string | null | undefined {
  if (pathname === MCP_ROUTE) return null;
  if (!pathname.startsWith(`${MCP_ROUTE}/`)) return undefined;
  const name = pathname.slice(MCP_ROUTE.length + 1);
  return CONNECTION_NAME_PATTERN.test(name) ? name : undefined;
}

/** The connection name an OAuth `resource` parameter points at, if any. */
export function connectionNameFromResource(resource: string | string[] | undefined, origin: string): string | null {
  for (const value of Array.isArray(resource) ? resource : resource ? [resource] : []) {
    try {
      const url = new URL(value);
      if (url.origin !== origin) continue;
      const name = connectionNameFromPath(url.pathname);
      if (name) return name;
    } catch {
      continue;
    }
  }
  return null;
}
