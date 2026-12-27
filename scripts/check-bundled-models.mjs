import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const modelsRoot = path.join(root, 'src-tauri', 'resources', 'models');

const MODEL_A_FILENAME = '3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx';
const MODEL_A_SHA256 = 'e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25';

const REQUIRED_FILES = {
  stt: [
    { name: 'model_int8.onnx', minBytes: 1_000_000 },
    { name: 'vocab.json', minBytes: 1 },
    { name: 'cmvn.json', minBytes: 1 },
    { name: 'mel_fb.npy', minBytes: 1 },
  ],
  tts: [
    { name: 'B_e20.onnx', minBytes: 1_000_000 },
    { name: 'B_e20.onnx.json', minBytes: 1 },
    { name: 'cmudict.dict', minBytes: 1 },
    { name: 'en_g2p_checkpoint20.npz', minBytes: 1 },
    { name: 'G2P.fst', minBytes: 1 },
    { name: 'ipa_phoneme.syms', minBytes: 1 },
    { name: 'burmese_real_id_map_v5.json', minBytes: 1 },
  ],
  spk: [{ name: MODEL_A_FILENAME, minBytes: 1_000_000 }],
};

let failed = false;

function fail(message) {
  console.error(`ERROR: ${message}`);
  failed = true;
}

function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

for (const [subdir, entries] of Object.entries(REQUIRED_FILES)) {
  const dir = path.join(modelsRoot, subdir);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    fail(`Missing directory: ${path.relative(root, dir)}`);
    continue;
  }

  const placeholder = path.join(dir, 'ci-placeholder.txt');
  if (fs.existsSync(placeholder)) {
    fail(`Placeholder file present in ${path.relative(root, dir)}: ci-placeholder.txt`);
  }

  for (const { name, minBytes } of entries) {
    const filePath = path.join(dir, name);
    const rel = path.relative(root, filePath);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      fail(`Missing required model file: ${rel}`);
      continue;
    }
    const size = fs.statSync(filePath).size;
    if (size < minBytes) {
      fail(`Model file too small (${size} bytes, expected >= ${minBytes}): ${rel}`);
    }
  }
}

const modelAPath = path.join(modelsRoot, 'spk', MODEL_A_FILENAME);
if (fs.existsSync(modelAPath) && fs.statSync(modelAPath).isFile()) {
  const actualSha = sha256File(modelAPath);
  if (actualSha !== MODEL_A_SHA256) {
    fail(`Model A SHA-256 mismatch: expected ${MODEL_A_SHA256}, got ${actualSha}`);
  } else {
    console.log(`PASS: Model A SHA-256 verified (${actualSha}).`);
  }
}

const licensePath = path.join(root, 'src-tauri', 'resources', 'third-party', 'MODEL_A_LICENSE.txt');
if (!fs.existsSync(licensePath) || !fs.statSync(licensePath).isFile()) {
  fail('Missing Model A license file: src-tauri/resources/third-party/MODEL_A_LICENSE.txt');
} else if (fs.statSync(licensePath).size === 0) {
  fail('Model A license file is empty: src-tauri/resources/third-party/MODEL_A_LICENSE.txt');
}

const vadDir = path.join(root, 'src-tauri', 'resources', 'vad');
if (!fs.existsSync(vadDir) || !fs.statSync(vadDir).isDirectory()) {
  fail('Missing directory: src-tauri/resources/vad');
} else {
  const vadModels = fs
    .readdirSync(vadDir)
    .filter((name) => name.toLowerCase().endsWith('.onnx'))
    .map((name) => path.join(vadDir, name))
    .filter((filePath) => fs.statSync(filePath).isFile() && fs.statSync(filePath).size > 0);
  if (vadModels.length === 0) {
    fail('No non-empty .onnx file found in src-tauri/resources/vad');
  }
}

if (failed) {
  process.exit(1);
}

console.log('PASS: all bundled STT, TTS, and speaker model files are present and valid.');
