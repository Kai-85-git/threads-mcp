import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { restrictLocalAccessSync } from "./permissions.js";

export function resolveEnvFilePath(filePath = ".env"): string {
  return path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
}

export function parseEnvFile(contents: string): Record<string, string> {
  const result: Record<string, string> = {};

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    let value = line.slice(separatorIndex + 1).trim();

    if (
      (value.startsWith("\"") && value.endsWith("\"")) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (key) {
      result[key] = value;
    }
  }

  return result;
}

export function loadEnvFile(filePath = ".env", env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const resolvedPath = resolveEnvFilePath(filePath);
  if (!fs.existsSync(resolvedPath)) {
    return {};
  }

  const parsed = parseEnvFile(fs.readFileSync(resolvedPath, "utf8"));
  for (const [key, value] of Object.entries(parsed)) {
    if (env[key] === undefined) {
      env[key] = value;
    }
  }

  return parsed;
}

function formatEnvValue(value: string): string {
  if (/^[A-Za-z0-9_./:-]+$/.test(value)) {
    return value;
  }

  return JSON.stringify(value);
}

export function upsertEnvFile(filePath: string, updates: Record<string, string>): void {
  const resolvedPath = resolveEnvFilePath(filePath);
  const existing = fs.existsSync(resolvedPath) ? fs.readFileSync(resolvedPath, "utf8") : "";
  const lines = existing ? existing.replace(/\r?\n$/, "").split(/\r?\n/) : [];
  const seenKeys = new Set<string>();

  const nextLines = lines.map((line) => {
    const separatorIndex = line.indexOf("=");
    if (separatorIndex === -1) {
      return line;
    }

    const key = line.slice(0, separatorIndex).trim();
    if (!(key in updates)) {
      return line;
    }

    seenKeys.add(key);
    return `${key}=${formatEnvValue(updates[key] ?? "")}`;
  });

  for (const [key, value] of Object.entries(updates)) {
    if (seenKeys.has(key)) {
      continue;
    }

    nextLines.push(`${key}=${formatEnvValue(value)}`);
  }

  const normalized = nextLines.join("\n").replace(/\n*$/, "\n");
  const temporary = `${resolvedPath}.${randomUUID()}.tmp`;
  try {
    // Create an empty private file before writing any secret into it.
    fs.writeFileSync(temporary, "", { flag: "wx", mode: 0o600 });
    restrictLocalAccessSync(temporary);
    fs.writeFileSync(temporary, normalized, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(temporary, resolvedPath);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}
