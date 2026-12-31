import { describe, expect, it } from "vitest";
import { awaitSocketOpened, type SocketLike } from "../src/network";

function fakeSocket(opened?: Promise<unknown>): SocketLike & { isClosed: boolean } {
  const socket = {
    readable: new ReadableStream<Uint8Array>(),
    writable: new WritableStream<Uint8Array>(),
    isClosed: false,
    close() {
      socket.isClosed = true;
    },
    startTls() {
      return socket;
    },
    opened,
  };
  return socket;
}

describe("awaitSocketOpened", () => {
  it("returns the socket once it opens", async () => {
    const socket = fakeSocket(Promise.resolve());
    await expect(awaitSocketOpened(socket, () => new Error("unreachable"))).resolves.toBe(socket);
    expect(socket.isClosed).toBe(false);
  });

  it("gives up after the timeout, closes the socket and throws the given error", async () => {
    const socket = fakeSocket(new Promise(() => {}));
    await expect(awaitSocketOpened(socket, () => new Error("unreachable"), 20)).rejects.toThrow("unreachable");
    expect(socket.isClosed).toBe(true);
  });

  it("maps a refused connection to the given error", async () => {
    const socket = fakeSocket(Promise.reject(new Error("connection refused")));
    await expect(awaitSocketOpened(socket, () => new Error("unreachable"))).rejects.toThrow("unreachable");
    expect(socket.isClosed).toBe(true);
  });
});
