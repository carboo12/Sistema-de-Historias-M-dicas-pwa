import { spawnSync } from 'child_process';
import path from 'path';
import os from 'os';
import fs from 'fs';

let emulatorPath = path.join(os.homedir(), '.cache', 'firebase', 'emulators', 'dataconnect-emulator-3.4.29.exe');
if (!fs.existsSync(emulatorPath)) {
  // Try searching for any dataconnect emulator in the cache directory
  const emulatorsDir = path.join(os.homedir(), '.cache', 'firebase', 'emulators');
  if (fs.existsSync(emulatorsDir)) {
    const files = fs.readdirSync(emulatorsDir);
    const dcExe = files.find((f) => f.startsWith('dataconnect-emulator') && f.endsWith('.exe'));
    if (dcExe) {
      emulatorPath = path.join(emulatorsDir, dcExe);
    }
  }
}

const cwd = path.resolve('dataconnect');

console.log(`[Data Connect] Using emulator compiler: ${emulatorPath}`);
console.log('[Data Connect] Compiling schema and connectors...');

const buildRes = spawnSync(emulatorPath, ['build'], { cwd, stdio: 'inherit' });
if (buildRes.status !== 0) {
  console.error('[Data Connect] Build failed with code', buildRes.status);
  process.exit(buildRes.status || 1);
}

console.log('[Data Connect] Generating TypeScript/JavaScript SDK...');
const sdkRes = spawnSync(emulatorPath, ['sdk', 'generate', '--config_dir', '.'], { cwd, stdio: 'inherit' });
if (sdkRes.status !== 0) {
  console.error('[Data Connect] SDK generation failed with code', sdkRes.status);
  process.exit(sdkRes.status || 1);
}

console.log('[Data Connect] ✓ Schema and SDK compiled successfully.');
