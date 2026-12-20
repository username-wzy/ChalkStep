// Windows drive-letter casing workaround:
// Some shells (Git Bash launched by tools) report cwd as "c:/..." while Vite
// resolves modules as "C:/...", causing Vitest to load its runner twice and
// fail with "Cannot read properties of undefined (reading 'config')".
// Spawn Vitest from the upper-cased drive-letter path so both agree.
import { spawnSync } from "node:child_process";
import path from "node:path";

const rawCwd = process.cwd();
const cwd = process.platform === "win32" ? rawCwd.replace(/^[a-z]:/, (drive) => drive.toUpperCase()) : rawCwd;
const bin = path.join("node_modules", "vitest", "vitest.mjs");
const result = spawnSync(process.execPath, [bin, "run", ...process.argv.slice(2)], {
  cwd,
  stdio: "inherit",
  env: process.env,
});
if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
