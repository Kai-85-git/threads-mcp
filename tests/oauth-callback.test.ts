import { describe, expect, it } from "vitest";
import { waitForAuthorizationCode } from "../src/auth/callback.js";

describe("local OAuth callback", () => {
  it("rejects an unrelated request without reflecting markup or cancelling authorization", async () => {
    let ready!: (url: URL) => void;
    const listening = new Promise<URL>((resolve) => { ready = resolve; });
    const code = waitForAuthorizationCode(new URL("http://127.0.0.1:0/callback"), "expected-state", { onListening: ready, timeoutMs: 5_000 });
    const url = await listening;
    url.searchParams.set("error", "test");
    url.searchParams.set("error_description", "<script>untrusted</script>");
    const invalid = await fetch(url);
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get("content-type")).toContain("text/plain");
    expect(await invalid.text()).not.toContain("untrusted");
    url.search = "";
    url.searchParams.set("state", "expected-state");
    url.searchParams.set("code", "test-code");
    expect((await fetch(url)).status).toBe(200);
    await expect(code).resolves.toBe("test-code");
  });

  it("uses a fixed plain-text error after checking the correct state", async () => {
    let ready!: (url: URL) => void;
    const listening = new Promise<URL>((resolve) => { ready = resolve; });
    const code = waitForAuthorizationCode(new URL("http://127.0.0.1:0/callback"), "expected-state", { onListening: ready, timeoutMs: 5_000 });
    const rejected = code.catch((error: Error) => error.message);
    const url = await listening;
    url.searchParams.set("state", "expected-state");
    url.searchParams.set("error", "test");
    url.searchParams.set("error_description", "<b>untrusted</b>");
    const response = await fetch(url);
    expect(response.status).toBe(400);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).not.toContain("untrusted");
    expect(await rejected).toBe("Threads authorization was declined.");
  });
});
