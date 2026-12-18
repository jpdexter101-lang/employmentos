// Runs the type check and the full test suite, then writes .test-grounds/status.json,
// which the Test Grounds page shows. Exit code is always 0 so the page still opens
// when something is broken: showing what is broken is the point.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = `${root}.test-grounds`;
mkdirSync(outDir, { recursive: true });
const vitestJson = `${outDir}/vitest.json`;
rmSync(vitestJson, { force: true });

const run = (args) =>
  spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

console.log("Test Grounds: type check...");
const tsc = run([`${root}node_modules/typescript/bin/tsc`, "-p", "tsconfig.json", "--noEmit"]);
const typecheck = {
  ok: tsc.status === 0,
  output: `${tsc.stdout ?? ""}${tsc.stderr ?? ""}`.trim().split("\n").slice(0, 40).join("\n"),
};

console.log("Test Grounds: tests...");
const vt = run([`${root}node_modules/vitest/vitest.mjs`, "run", "--reporter=json", `--outputFile=${vitestJson}`]);

const tests = [];
let runError = null;
if (existsSync(vitestJson)) {
  const report = JSON.parse(readFileSync(vitestJson, "utf8"));
  for (const file of report.testResults ?? []) {
    if (file.status === "failed" && (file.assertionResults ?? []).length === 0) {
      runError = `${runError ?? ""}${file.name}: ${file.message ?? "failed to load"}\n`;
    }
    for (const a of file.assertionResults ?? []) {
      const tag = (a.ancestorTitles ?? []).join(" ").match(/\[(T\d{2}|P\d)\]/)?.[1] ?? null;
      tests.push({
        feature: tag,
        name: [...(a.ancestorTitles ?? []), a.title].join(" > ").replace(/\[(T\d{2}|P\d)\]\s*/, ""),
        status: a.status, // passed | failed | skipped | pending
        failure: a.status === "failed" ? (a.failureMessages ?? []).join("\n").split("\n").slice(0, 6).join("\n") : null,
        ms: Math.round(a.duration ?? 0),
      });
    }
  }
} else {
  runError = `${vt.stdout ?? ""}${vt.stderr ?? ""}`.trim().slice(-4000) || "The test runner produced no report.";
}

const status = {
  generatedAt: new Date().toISOString(),
  typecheck,
  runError,
  totals: {
    passed: tests.filter((t) => t.status === "passed").length,
    failed: tests.filter((t) => t.status === "failed").length,
    skipped: tests.filter((t) => t.status !== "passed" && t.status !== "failed").length,
  },
  tests,
};
writeFileSync(`${outDir}/status.json`, JSON.stringify(status, null, 2));
console.log(
  `Test Grounds: ${status.totals.passed} passed, ${status.totals.failed} failed, type check ${typecheck.ok ? "ok" : "FAILED"}.`,
);
