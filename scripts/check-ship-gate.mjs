import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const command = [
  "cargo",
  "tree",
  "--manifest-path",
  "src-tauri/Cargo.toml",
  "-e",
  "features",
  "-i",
  "moe-spk"
];

console.log(`$ ${command.join(" ")}`);
const result = spawnSync(command[0], command.slice(1), {
  cwd: root,
  encoding: "utf8"
});

if (result.error) {
  console.error(`Could not run cargo tree: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  process.stderr.write(result.stderr);
  process.exit(result.status ?? 1);
}

process.stdout.write(result.stdout);
if (result.stdout.includes("dev-models")) {
  console.error("ERROR: dev-models is enabled in the app dependency graph.");
  process.exit(1);
}
console.log("PASS: dev-models is not enabled for the app.");
