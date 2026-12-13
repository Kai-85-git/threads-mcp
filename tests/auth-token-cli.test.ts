import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const tsxCli = require.resolve("tsx/cli");
const script = fileURLToPath(new URL("../scripts/get-threads-access-token.ts", import.meta.url));
const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "threads-mcp-auth-token-"));

// Runs the real helper in an empty folder with no Threads settings. It stops while reading the
// settings, before it listens on a port, opens a browser, or contacts Threads.
function runHelper(args: string[]) {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.toUpperCase().startsWith("THREADS_") && name.toUpperCase() !== "NODE_OPTIONS") env[name] = value;
  }
  return spawnSync(process.execPath, [tsxCli, script, ...args, "--no-open"], {
    cwd: workDirectory,
    env,
    encoding: "utf8",
    timeout: 60_000
  });
}

describe("auth:token settings file option", { timeout: 60_000 }, () => {
  afterAll(() => {
    fs.rmSync(workDirectory, { recursive: true, force: true });
  });

  it("reports a missing settings file itself when it is given with --env-path", () => {
    const result = runHelper(["--env-path", "missing.env"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("止まった段階: 設定の読み込み");
    // The full path is shown. Only its end is compared: the temp folder can be spelled differently.
    expect(result.stderr).toMatch(/設定ファイルがありません: .*missing\.env/);
    expect(result.stderr).toContain("設定ファイルは変更していません。");
    expect(fs.existsSync(path.join(workDirectory, "missing.env"))).toBe(false);
  });

  it("reads the file named by --env-path", () => {
    fs.writeFileSync(path.join(workDirectory, "partial.env"), "THREADS_APP_ID=1234567890\n");

    const result = runHelper(["--env-path", "partial.env"]);

    // The App ID was found in the file, so the next missing setting is the one reported.
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("THREADS_APP_SECRET が設定されていません。");
    expect(result.stderr).not.toContain("THREADS_APP_ID が設定されていません。");
  });

  it("lists --env-path in the help", () => {
    const result = runHelper(["--help"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("--env-path <file>");
  });
});
