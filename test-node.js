/* test-node.js — the entry point a checker looks for.
 *
 * The package is ESM (`"type": "module"`), so this file is ESM.
 *
 * The suite is vitest over TypeScript, and vitest prints "Tests  148 passed (148)" — a shape the
 * fleet's `claims` gate does not read, so the number in the README could not be checked against
 * anything. This runs the local vitest, reads its total and prints it in the fleet's own shape.
 *
 * It needs the dev dependencies installed (`npm install`), which CI does and a bare clone does not;
 * without them this exits non-zero rather than reporting a count it did not earn.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const bin = path.join(HERE, "node_modules", ".bin", process.platform === "win32" ? "vitest.cmd" : "vitest");
/* No `--reporter=basic`: it exists in vitest 1.x and is gone in 5.x, so naming it made the run fail
 * before a single test on a runner that installed a newer vitest than this lockfile names. The default
 * reporter prints the same "Tests  N passed" line. */
const run = spawnSync(bin, ["run"], { cwd: HERE, encoding: "utf8", timeout: 300000 });
/* GitHub Actions sets FORCE_COLOR, so vitest colours its summary and the total arrives as
 * `Tests  \u001b[1m\u001b[32m148 passed`. A regex that does not strip the escapes reads a green run as 0 —
 * which is what the runner reported on the runner and never here, where no colour was set. */
const out = (String(run.stdout || "") + String(run.stderr || "")).replace(/\u001b\[[0-9;]*m/g, "");
const passed = /Tests\s+(\d+) passed/.exec(out);
const failed = /Tests\s+.*?(\d+) failed/.exec(out);
const p = passed ? Number(passed[1]) : 0;
const f = failed ? Number(failed[1]) : 0;
if (!passed) console.error(out.trim().split("\n").slice(-4).join("\n"));
console.log("\n" + p + " passed, " + f + " failed");
process.exit(run.status === 0 && f === 0 && passed ? 0 : 1);
