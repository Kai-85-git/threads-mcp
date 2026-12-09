import http from "node:http";

import { SetupError } from "../threads/failures.js";

export function waitForAuthorizationCode(
  redirectUri: URL,
  expectedState: string,
  options: { timeoutMs?: number; onListening?: (url: URL) => void } = {}
): Promise<string> {
  if (redirectUri.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(redirectUri.hostname)) {
    throw new SetupError(
      "コールバックURLが、このPCで受け取れる形ではありません。このスクリプトが受け取れるのは " +
      "http://127.0.0.1 または http://localhost で始まるURLだけです。" +
      "MetaがHTTPSのURLしか登録させない場合は、Metaの画面で発行したトークンを npm run auth:import で取り込んでください。"
    );
  }
  if (!expectedState) throw new SetupError("OAuthのstateが空です。スクリプトを最初から実行し直してください。");
  const timeoutMs = options.timeoutMs ?? 5 * 60_000;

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
        // A fixed message. The error text in the callback comes from outside and is never shown.
        reject(new SetupError("Threadsの認可画面で許可されませんでした。もう一度実行して、認可画面で許可してください。"));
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
      reject(new SetupError(
        `${Math.round(timeoutMs / 1000)}秒待ちましたが、Threadsからコールバックが届きませんでした。` +
        "ブラウザーで認可を終えたか、Metaに登録したリダイレクトURIがこのURLと同じかを確認してください。"
      ));
    }, timeoutMs);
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
