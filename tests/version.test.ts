import { describe, expect, it } from "vitest";
import packageJson from "../package.json";
import serverJson from "../server.json";
import { SERVER_NAME, SERVER_VERSION } from "../src/types";

describe("server identity", () => {
  it("reports the same version as package.json and the MCP registry entry", () => {
    expect(SERVER_NAME).toBe("mailboxer");
    expect(SERVER_VERSION).toBe(packageJson.version);
    expect(SERVER_VERSION).toBe(serverJson.version);
  });
});
