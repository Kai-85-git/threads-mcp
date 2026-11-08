import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { restrictLocalAccessSync } from "../src/threads/permissions.js";

const parent = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repository = fs.existsSync(path.join(parent, "package.json")) ? parent : path.resolve(parent, "..");
const dataDirectory = path.resolve(process.env.THREADS_DATA_DIR || path.join(os.homedir(), ".threads-mcp"));
fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
restrictLocalAccessSync(repository);
restrictLocalAccessSync(dataDirectory);
const envFile = path.join(repository, ".env");
if (fs.existsSync(envFile)) restrictLocalAccessSync(envFile);
process.stdout.write("Local repository and credential storage permissions were restricted.\n");
