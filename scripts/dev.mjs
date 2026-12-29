// Starts the MCP + state server (:4701) alongside the Vite dev server (:4700) in one command.

import { spawn } from 'node:child_process';

const isWindows = process.platform === 'win32';
const children = [
  spawn(process.execPath, ['server/index.ts'], { stdio: 'inherit' }),
  spawn(isWindows ? 'npx.cmd' : 'npx', ['vite', '--port', '4700', '--strictPort'], { stdio: 'inherit' }),
];

function shutdown() {
  for (const child of children) {
    if (!child.killed) {
      child.kill();
    }
  }
}

process.on('SIGINT', () => {
  shutdown();
  process.exit(0);
});
process.on('SIGTERM', () => {
  shutdown();
  process.exit(0);
});

for (const child of children) {
  child.on('exit', (code) => {
    if (code && code !== 0) {
      shutdown();
      process.exit(code);
    }
  });
}
