import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { loadEnvFile, parseEnvFile, upsertEnvFile } from "../src/threads/env.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("env helpers", () => {
  it("parses dotenv-style files", () => {
    const parsed = parseEnvFile(`
# comment
THREADS_ACCESS_TOKEN=token-value
THREADS_REDIRECT_URI="http://127.0.0.1:8788/callback"
`);

    expect(parsed).toEqual({
      THREADS_ACCESS_TOKEN: "token-value",
      THREADS_REDIRECT_URI: "http://127.0.0.1:8788/callback"
    });
  });

  it("loads missing process env values from file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "threads-env-"));
    tempDirs.push(dir);

    const envPath = path.join(dir, ".env");
    fs.writeFileSync(envPath, "THREADS_ACCESS_TOKEN=file-token\nTHREADS_APP_ID=app-id\n", "utf8");

    const env: NodeJS.ProcessEnv = {
      THREADS_APP_ID: "from-shell"
    };

    loadEnvFile(envPath, env);

    expect(env.THREADS_ACCESS_TOKEN).toBe("file-token");
    expect(env.THREADS_APP_ID).toBe("from-shell");
  });

  it("upserts env values while preserving unrelated lines", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "threads-env-"));
    tempDirs.push(dir);

    const envPath = path.join(dir, ".env");
    fs.writeFileSync(envPath, "# existing\nTHREADS_APP_ID=123\n", "utf8");

    upsertEnvFile(envPath, {
      THREADS_APP_ID: "456",
      THREADS_ACCESS_TOKEN: "thdt_token"
    });

    expect(fs.readFileSync(envPath, "utf8")).toBe(
      "# existing\nTHREADS_APP_ID=456\nTHREADS_ACCESS_TOKEN=thdt_token\n"
    );
  });
});
