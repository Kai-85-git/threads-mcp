import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const scriptsDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scripts");
const scripts = fs.readdirSync(scriptsDirectory).filter((name) => name.toLowerCase().endsWith(".ps1")).sort();

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const QUOTES = new Set([0x27, 0x22]);

function isCp932LeadByte(byte: number): boolean {
  return (byte >= 0x81 && byte <= 0x9f) || (byte >= 0xe0 && byte <= 0xfc);
}

function withoutBom(bytes: Buffer): Buffer {
  return bytes.subarray(0, 3).equals(BOM) ? bytes.subarray(3) : bytes;
}

// Windows PowerShell 5.1 reads a script without a BOM in the system code page. In CP932 a lead
// byte pairs with whatever byte follows it, so a quote right after one disappears from the script.
function findCp932Hazards(bytes: Buffer): string[] {
  const hazards: string[] = [];
  const lines = bytes.toString("latin1").split("\n").map((line) => Buffer.from(line.replace(/\r$/, ""), "latin1"));
  lines.forEach((line, lineIndex) => {
    for (let index = 0; index < line.length; index += 1) {
      if (!isCp932LeadByte(line[index])) continue;
      const next = line[index + 1];
      if (next === undefined) {
        hazards.push(`line ${lineIndex + 1}: a CP932 lead byte is left over at the end of the line`);
      } else if (QUOTES.has(next)) {
        hazards.push(`line ${lineIndex + 1}: a CP932 lead byte swallows the quote at column ${index + 2}`);
      }
      index += 1;
    }
  });
  return hazards;
}

describe("the CP932 check itself", () => {
  it("flags the wording that broke on Japanese Windows", () => {
    const broken = Buffer.from("throw '先に npm run build を実行してください。'\n", "utf8");
    expect(findCp932Hazards(broken)).toHaveLength(1);
  });

  it("accepts Japanese text that ends with ASCII before the closing quote", () => {
    const safe = Buffer.from("throw '先にビルドが必要です: npm run build'\r\n", "utf8");
    expect(findCp932Hazards(safe)).toEqual([]);
  });
});

describe("PowerShell scripts on Japanese Windows", () => {
  it("finds the scripts to check", () => {
    expect(scripts).toContain("install-scheduler.ps1");
  });

  it.each(scripts)("%s starts with a UTF-8 BOM when it has non-ASCII bytes", (name) => {
    const bytes = fs.readFileSync(path.join(scriptsDirectory, name));
    if (bytes.some((byte) => byte > 0x7f)) {
      expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    }
  });

  it.each(scripts)("%s still parses if the BOM is lost and it is read as CP932", (name) => {
    const bytes = fs.readFileSync(path.join(scriptsDirectory, name));
    expect(findCp932Hazards(withoutBom(bytes))).toEqual([]);
  });
});
