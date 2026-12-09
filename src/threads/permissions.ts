import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { SetupError } from "./failures.js";

/** Limit a local credential or executable path to its owner and OS administrators. */
export function restrictLocalAccessSync(target: string): void {
  const resolved = path.resolve(target);
  const directory = fs.statSync(resolved).isDirectory();
  if (process.platform !== "win32") {
    fs.chmodSync(resolved, directory ? 0o700 : 0o600);
    return;
  }
  const literal = resolved.replace(/'/g, "''");
  const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$target = '${literal}'
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = ${directory ? "[Security.AccessControl.DirectorySecurity]::new()" : "[Security.AccessControl.FileSecurity]::new()"}
$acl.SetAccessRuleProtection($true, $false)
$ids = @($owner, [Security.Principal.SecurityIdentifier]::new('S-1-5-18'), [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))
foreach ($id in $ids) {
  $rule = [Security.AccessControl.FileSystemAccessRule]::new($id, 'FullControl', '${directory ? "ContainerInherit, ObjectInherit" : "None"}', 'None', 'Allow')
  $acl.AddAccessRule($rule)
}
${directory ? "[IO.Directory]::SetAccessControl($target, $acl)" : "[IO.File]::SetAccessControl($target, $acl)"}
`;
  try {
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
  } catch {
    throw new SetupError(`Windowsの保存先のアクセス権を制限できませんでした: ${resolved}
認証情報は書き込んでいません。`);
  }
}
