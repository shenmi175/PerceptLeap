import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const source = join(root, 'src');
const output = join(root, 'dist');
const esbuild = resolve(root, '../nocobase-workspace/node_modules/.bin/esbuild');
const vite = resolve(root, '../nocobase-workspace/node_modules/.bin/vite');

function collect(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return collect(path);
    return entry.isFile() && path.endsWith('.ts') ? [path] : [];
  });
}

rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
const result = spawnSync(esbuild, [
  ...collect(source),
  '--outdir=' + output,
  '--outbase=' + source,
  '--platform=node',
  '--format=cjs',
  '--target=node18',
  '--packages=external',
], { cwd: root, stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status || 1);
cpSync(join(source, 'locale'), join(output, 'locale'), { recursive: true });
const clientResult = spawnSync(vite, ['build', '--config', join(root, 'client.vite.config.mjs')], {
  cwd: root,
  stdio: 'inherit',
});
if (clientResult.status !== 0) process.exit(clientResult.status || 1);
const clientV2Result = spawnSync(vite, ['build', '--config', join(root, 'client-v2.vite.config.mjs')], {
  cwd: root,
  stdio: 'inherit',
});
if (clientV2Result.status !== 0) process.exit(clientV2Result.status || 1);
console.log(`Built ${relative(root, output)} for NocoBase 2.2.2`);
