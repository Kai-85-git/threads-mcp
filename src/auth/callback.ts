import http from "node:http";

export function waitForAuthorizationCode(
  redirectUri: URL,
  expectedState: string,
  options: { timeoutMs?: number; onListening?: (url: URL) => void } = {}
): Promise<string> {
  if (redirectUri.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(redirectUri.hostname)) {
    throw new Error("Use an http://127.0.0.1 or http://localhost callback URL.");
  }
  if (!expectedState) throw new Error("OAuth state is required.");

  return new Promise((resolve, reject) => {
    const reply = (response: http.ServerResponse, status: number, message: string) => {
      response.writeHead(status, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'"
      });
      response.end(message);
    };
    const server = http.createServer((request, response) => {
      if (request.method !== "GET") {
        reply(response, 405, "Method not allowed");
        return;
      }
      const address = server.address();
      const origin = new URL(`http://${redirectUri.hostname}:${typeof address === "object" && address ? address.port : redirectUri.port || "80"}`);
      if (request.headers.host !== origin.host) {
        reply(response, 400, "Invalid host");
        return;
      }
      let url: URL;
      try { url = new URL(request.url ?? "/", origin); }
      catch { reply(response, 400, "Invalid request"); return; }
      if (url.origin !== origin.origin || url.pathname !== redirectUri.pathname) {
        reply(response, 404, "Not found");
        return;
      }
      // Validate state before handling either a successful or failed callback.
      // Unrelated requests must not cancel a valid authorization in progress.
      if (url.searchParams.get("state") !== expectedState) {
        reply(response, 400, "State mismatch. The authorization is still waiting.");
        return;
      }
      if (url.searchParams.has("error")) {
        reply(response, 400, "Threads authorization was declined. You can close this tab.");
        server.close();
        reject(new Error("Threads authorization was declined."));
        return;
      }
      const code = url.searchParams.get("code");
      if (!code) { reply(response, 400, "Missing authorization code"); return; }
      reply(response, 200, "Threads authorization received. You can close this tab.");
      server.close();
      resolve(code);
    });
    const timeout = setTimeout(() => {
      server.close();
      reject(new Error("Timed out waiting for Threads authorization."));
    }, options.timeoutMs ?? 5 * 60_000);
    timeout.unref();
    server.on("close", () => clearTimeout(timeout));
    server.on("error", (error) => { clearTimeout(timeout); reject(error); });
    server.listen(Number(redirectUri.port || "80"), redirectUri.hostname, () => {
      const address = server.address();
      const actual = new URL(redirectUri);
      if (address && typeof address === "object") actual.port = String(address.port);
      options.onListening?.(actual);
    });
  });
}
