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
const metadataCommand = [
  "cargo",
  "metadata",
  "--manifest-path",
  "src-tauri/Cargo.toml",
  "--no-deps",
  "--format-version",
  "1"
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

console.log(`$ ${metadataCommand.join(" ")}`);
const metadataResult = spawnSync(metadataCommand[0], metadataCommand.slice(1), {
  cwd: root,
  encoding: "utf8"
});

if (metadataResult.error) {
  console.error(`Could not run cargo metadata: ${metadataResult.error.message}`);
  process.exit(1);
}
if (metadataResult.status !== 0) {
  process.stderr.write(metadataResult.stderr);
  process.exit(metadataResult.status ?? 1);
}

let metadata;
try {
  metadata = JSON.parse(metadataResult.stdout);
} catch (error) {
  console.error(`Could not parse cargo metadata: ${error.message}`);
  process.exit(1);
}

const appPackage = metadata.packages?.find((item) => item.name === "app");
if (!appPackage) {
  console.error("ERROR: cargo metadata did not contain package 'app'.");
  process.exit(1);
}

const binTargets = appPackage.targets
  .filter((target) => target.kind?.includes("bin"))
  .map((target) => target.name)
  .sort();
if (JSON.stringify(binTargets) !== JSON.stringify(["app"])) {
  console.error(`ERROR: app package bin targets must be ["app"]; found ${JSON.stringify(binTargets)}.`);
  process.exit(1);
}
if (appPackage.default_run !== "app") {
  console.error(`ERROR: app package default_run must be "app"; found ${JSON.stringify(appPackage.default_run)}.`);
  process.exit(1);
}

const devModelsFeature = Object.entries(appPackage.features ?? {}).find(([, values]) =>
  values.some((value) => value.includes("dev-models"))
);
if (devModelsFeature) {
  console.error(
    `ERROR: the app crate must never expose moe-spk/dev-models (feature "${devModelsFeature[0]}").`
  );
  process.exit(1);
}

console.log(`PASS: app bin targets = ${JSON.stringify(binTargets)}.`);
console.log('PASS: app default_run = "app".');
console.log("PASS: app crate never exposes moe-spk/dev-models.");
