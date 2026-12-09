import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { afterEach, describe, expect, it } from "vitest";

import { loadEnvFile, parseEnvFile, upsertEnvFile } from "../src/threads/env.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Writing an env file starts powershell.exe on Windows to restrict access. That alone can take
// longer than the default 5 seconds on a slow or busy PC.
describe("env helpers", { timeout: 30_000 }, () => {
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

  it("keeps a newly written credential file private", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "threads-permissions-"));
    tempDirs.push(dir);
    const envPath = path.join(dir, ".env");
    upsertEnvFile(envPath, { THREADS_ACCESS_TOKEN: "test-only-placeholder" });
    if (process.platform === "win32") {
      const target = envPath.replace(/'/g, "''");
      const script = `$ProgressPreference='SilentlyContinue'; $a=[IO.File]::GetAccessControl('${target}'); $u=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; [pscustomobject]@{protected=$a.AreAccessRulesProtected;owner=$u;sids=@($a.Access|ForEach-Object{$_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value})}|ConvertTo-Json -Compress`;
      const result = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { encoding: "utf8", windowsHide: true }));
      expect(result.protected).toBe(true);
      expect(new Set(result.sids)).toEqual(new Set([result.owner, "S-1-5-18", "S-1-5-32-544"]));
    } else {
      expect(fs.statSync(envPath).mode & 0o777).toBe(0o600);
    }
  });
});
