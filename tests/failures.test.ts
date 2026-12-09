import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { findThreadsTokens, looksLikeThreadsToken, readSingleToken } from "../src/auth/token-input.js";
import { loadThreadsConfig } from "../src/threads/config.js";
import {
  SetupError, StageError, classifyThreadsFailure, describeFailure, failureLines, hasErrorCode, runStage
} from "../src/threads/failures.js";
import { ThreadsApiError } from "../src/threads/types.js";

const PROVIDER_TEXT = "Error validating access token: Session has expired PROVIDER-WORDING";

function apiError(status: number, code?: number): ThreadsApiError {
  return new ThreadsApiError({
    message: PROVIDER_TEXT,
    status,
    code,
    type: "OAuthException-PROVIDER-WORDING",
    traceId: "TRACE-PROVIDER-WORDING",
    raw: { error: { message: PROVIDER_TEXT, error_user_msg: "PROVIDER-WORDING for the user" } }
  });
}

describe("classifyThreadsFailure", () => {
  it.each([
    { status: 401, code: 190, kind: "auth" },
    { status: 400, code: 190, kind: "auth" },
    { status: 401, code: undefined, kind: "auth" },
    { status: 403, code: 10, kind: "permission" },
    { status: 400, code: 200, kind: "permission" },
    { status: 429, code: undefined, kind: "rate_limit" },
    { status: 403, code: 4, kind: "rate_limit" },
    { status: 400, code: 613, kind: "rate_limit" },
    { status: 0, code: undefined, kind: "unreachable" },
    { status: 500, code: 2, kind: "other" },
    { status: 400, code: 100, kind: "other" }
  ])("treats HTTP $status with code $code as $kind", ({ status, code, kind }) => {
    expect(classifyThreadsFailure(apiError(status, code))).toBe(kind);
  });
});

describe("describeFailure", () => {
  it("reports a Threads API failure with numbers only", () => {
    const auth = describeFailure(apiError(401, 190));
    expect(auth).toContain("認証を拒否されました（HTTP 401、code 190）");
    expect(describeFailure(apiError(403, 10))).toContain("権限不足として拒否されました（HTTP 403、code 10）");
    expect(describeFailure(apiError(429))).toContain("利用制限に達しています（HTTP 429）");
    expect(describeFailure(apiError(500, 2))).toContain("エラーを返しました（HTTP 500、code 2）");
    expect(describeFailure(apiError(0))).toContain("接続できませんでした");
  });

  it("never includes the provider's wording, type, or trace ID", () => {
    for (const error of [apiError(401, 190), apiError(403, 10), apiError(429, 4), apiError(0), apiError(500, 2)]) {
      const shown = [describeFailure(error), ...failureLines(new StageError("確認", error, "手がかり"))].join("\n");
      expect(shown).not.toContain("PROVIDER-WORDING");
      expect(shown).not.toContain("Session has expired");
    }
  });

  it("ignores a response code that is not a number", () => {
    const error = apiError(400);
    Object.assign(error, { code: "<b>PROVIDER-WORDING</b>" });
    expect(describeFailure(error)).toBe("Threads APIがエラーを返しました（HTTP 400）。");
  });

  it("shows a SetupError message as it is", () => {
    expect(describeFailure(new SetupError("入力ファイルが空です: C:\\data\\token-input.txt"))).toBe("入力ファイルが空です: C:\\data\\token-input.txt");
  });

  it("names the invalid settings without their values", () => {
    let caught: unknown;
    try {
      loadThreadsConfig({ THREADS_TIMEOUT_MS: "secret-looking-value", THREADS_API_BASE_URL: "not a url PRIVATE" });
    } catch (error) {
      caught = error;
    }
    const shown = describeFailure(caught);
    expect(shown).toContain("THREADS_TIMEOUT_MS");
    expect(shown).toContain("THREADS_API_BASE_URL");
    expect(shown).not.toContain("secret-looking-value");
    expect(shown).not.toContain("PRIVATE");
  });

  it("reports a missing file with its error code and local path", () => {
    const missing = path.join(os.tmpdir(), "threads-mcp-missing", "token-input.txt");
    let caught: unknown;
    try { fs.readFileSync(missing); } catch (error) { caught = error; }
    expect(describeFailure(caught)).toBe(`ファイルまたはフォルダーが見つかりません（ENOENT: ${missing}）。`);
  });

  it("reports a port that is already in use", async () => {
    const first = net.createServer();
    await new Promise<void>((resolve) => first.listen(0, "127.0.0.1", resolve));
    const port = (first.address() as net.AddressInfo).port;
    const second = net.createServer();
    try {
      const caught = await new Promise<unknown>((resolve) => {
        second.once("error", resolve);
        second.listen(port, "127.0.0.1");
      });
      expect(describeFailure(caught)).toBe(`ポートがほかのプログラムに使われています（EADDRINUSE: 127.0.0.1:${port}）。`);
    } finally {
      second.close();
      await new Promise<void>((resolve) => first.close(() => resolve()));
    }
  });

  it("reports any other error by its kind only", () => {
    expect(describeFailure(new TypeError("fetch failed for https://example.com/?access_token=PRIVATE"))).toBe("想定していないエラーです（種類: TypeError）。");
    const renamed = new Error("PRIVATE");
    renamed.name = "PRIVATE name with spaces";
    expect(describeFailure(renamed)).toBe("想定していないエラーです（種類: Error）。");
    expect(describeFailure("PRIVATE string")).toBe("想定していないエラーです。");
  });
});

describe("runStage and failureLines", () => {
  it("names the stage that stopped, the cause, and what to check", async () => {
    const failure = await runStage("認可コードを短期トークンに交換", async () => {
      throw apiError(400, 100);
    }, "App IDを確認してください。").catch((error: unknown) => error);

    expect(failureLines(failure)).toEqual([
      "止まった段階: 認可コードを短期トークンに交換",
      "原因: Threads APIがエラーを返しました（HTTP 400、code 100）。",
      "確認すること: App IDを確認してください。"
    ]);
  });

  it("shows advice only for the errors it applies to", async () => {
    const hint = (error: unknown) => (hasErrorCode(error, "EADDRINUSE") ? "別のポートを指定してください。" : undefined);
    const busy = Object.assign(new Error("listen EADDRINUSE"), { code: "EADDRINUSE", address: "127.0.0.1", port: 8788 });

    const portFailure = await runStage("待機", () => { throw busy; }, hint).catch((error: unknown) => error);
    expect(failureLines(portFailure)).toContain("確認すること: 別のポートを指定してください。");

    const otherFailure = await runStage("待機", () => { throw new SetupError("拒否されました。"); }, hint).catch((error: unknown) => error);
    expect(failureLines(otherFailure)).toEqual(["止まった段階: 待機", "原因: 拒否されました。"]);
  });

  it("keeps the innermost stage and returns the value on success", async () => {
    await expect(runStage("外側", () => 42)).resolves.toBe(42);
    const failure = await runStage("外側", () => runStage("内側", () => {
      throw new SetupError("理由");
    })).catch((error: unknown) => error);
    expect(failureLines(failure)).toEqual(["止まった段階: 内側", "原因: 理由"]);
  });
});

describe("token input file", () => {
  const body = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2";
  const file = "C:\\Users\\tester\\.threads-mcp\\token-input.txt";

  it.each(["THAA", "THQV", "EAA"])("accepts a token that starts with %s", (prefix) => {
    const token = prefix + body;
    expect(readSingleToken(`\uFEFF  ${token}\r\n`, file)).toBe(token);
    expect(readSingleToken(`THREADS_ACCESS_TOKEN=${token}`, file)).toBe(token);
  });

  it("counts a repeated token once", () => {
    const token = "THQV" + body;
    expect(findThreadsTokens(`${token}\n${token}\n`)).toEqual([token]);
  });

  it("tells an empty file, a file without a token, and a file with several tokens apart", () => {
    const messageFor = (text: string) => {
      try { readSingleToken(text, file); } catch (error) { return error instanceof SetupError ? error.message : "not a SetupError"; }
      return "no error";
    };
    expect(messageFor(" \r\n")).toContain("入力ファイルが空です");
    expect(messageFor("thaa-lowercase-or-too-short")).toContain("トークンが見つかりません");
    expect(messageFor(`THAA${body}\nEAA${body}`)).toContain("トークンが2個あります");
    for (const text of [" \r\n", "thaa-lowercase-or-too-short", `THAA${body}\nEAA${body}`]) {
      expect(messageFor(text)).toContain(file);
      expect(messageFor(text)).not.toContain(body);
    }
  });

  it("recognises a token passed where a file path was expected", () => {
    expect(looksLikeThreadsToken("THQV" + body)).toBe(true);
    expect(looksLikeThreadsToken("C:\\Users\\tester\\token-input.txt")).toBe(false);
  });
});
