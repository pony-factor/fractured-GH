import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

async function suites(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const filename = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await suites(filename));
    else if (entry.isFile() && /\.(?:cjs|js)$/.test(entry.name)) files.push(filename);
  }
  return files;
}

const root = fileURLToPath(new URL("../", import.meta.url));
const files = (await suites(join(root, "tests"))).sort();
if (!files.length) throw new Error("No JavaScript test suites found under tests/.");

const result = spawnSync(process.execPath, ["--test", ...files], { cwd: root, stdio: "inherit" });
if (result.error) throw result.error;
if (result.signal) throw new Error(`The Node.js test runner was interrupted by ${result.signal}.`);
process.exitCode = result.status ?? 1;
