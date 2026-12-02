import { describe, expect, it, vi } from "vitest";
import { fetchRemoteAttachment } from "../src/remote-attachment";
import { decodeBase64 } from "../src/mime";
import { MAX_ATTACHMENT_BYTES } from "../src/types";

function fetcher(responses: Record<string, () => Response>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const handler = responses[String(input)];
    if (!handler) throw new Error(`Unexpected fetch ${String(input)}`);
    return handler();
  }) as unknown as typeof fetch;
}

describe("URL attachments", () => {
  it("downloads a public file and takes its name and type from the response", async () => {
    const result = await fetchRemoteAttachment({ url: "https://files.example.com/download?id=1" }, fetcher({
      "https://files.example.com/download?id=1": () => new Response("hello", {
        headers: { "Content-Type": "application/pdf; charset=binary", "Content-Disposition": "attachment; filename*=UTF-8''rapport%20%C3%A9t%C3%A9.pdf" },
      }),
    }));
    expect(result).toMatchObject({ filename: "rapport été.pdf", mimeType: "application/pdf" });
    expect(new TextDecoder().decode(decodeBase64(result.contentBase64))).toBe("hello");
  });

  it("follows redirects but re-validates every hop", async () => {
    const ok = await fetchRemoteAttachment({ url: "https://a.example.com/f", filename: "x.bin", mimeType: "application/octet-stream" }, fetcher({
      "https://a.example.com/f": () => new Response(null, { status: 302, headers: { Location: "https://cdn.example.net/data/file.bin" } }),
      "https://cdn.example.net/data/file.bin": () => new Response("data"),
    }));
    expect(ok.filename).toBe("x.bin");
    await expect(fetchRemoteAttachment({ url: "https://a.example.com/f" }, fetcher({
      "https://a.example.com/f": () => new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/latest/meta-data" } }),
    }))).rejects.toThrow(/public https/u);
  });

  it("rejects non-public or non-https URLs before fetching", async () => {
    const never = fetcher({});
    for (const url of ["http://example.com/a", "https://localhost/a", "https://127.0.0.1/a", "https://user:pw@example.com/a", "https://example.com:8443/a", "https://printer.local/a"]) {
      await expect(fetchRemoteAttachment({ url }, never)).rejects.toThrow(/public https/u);
    }
    expect(never).not.toHaveBeenCalled();
  });

  it("enforces the attachment size limit while streaming", async () => {
    const big = () => new Response(new ReadableStream({
      start(controller) {
        for (let sent = 0; sent <= MAX_ATTACHMENT_BYTES; sent += 1024 * 1024) controller.enqueue(new Uint8Array(1024 * 1024));
        controller.close();
      },
    }));
    await expect(fetchRemoteAttachment({ url: "https://files.example.com/big" }, fetcher({ "https://files.example.com/big": big })))
      .rejects.toThrow(/exceeds/u);
  });

  it("reports HTTP errors", async () => {
    await expect(fetchRemoteAttachment({ url: "https://files.example.com/missing" }, fetcher({
      "https://files.example.com/missing": () => new Response("no", { status: 404 }),
    }))).rejects.toThrow(/HTTP 404/u);
  });
});
