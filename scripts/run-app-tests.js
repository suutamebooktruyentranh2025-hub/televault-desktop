const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

function collectTestFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      collectTestFiles(fullPath, out);
    } else if (entry.name.endsWith('.test.js')) {
      out.push(fullPath);
    }
  }
  return out;
}

const root = path.resolve(__dirname, '..');
const testFiles = [
  ...collectTestFiles(path.join(root, 'src')),
  ...collectTestFiles(path.join(root, 'electron')),
].sort();

if (testFiles.length === 0) {
  console.error('No test files found under src/ or electron/.');
  process.exit(1);
}

const electronBin = require('electron');
const result = spawnSync(electronBin, ['--test', ...testFiles], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
  },
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);
