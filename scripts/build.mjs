import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.length !== 3) {
  console.error('Usage: npm run build -- /path/to/plugin-open-platform');
  process.exit(1);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const sdkRoot = resolve(process.argv[2]);
const manifest = JSON.parse(await readFile(join(root, 'plugin/manifest.json'), 'utf8'));
const output = join(root, 'dist', `memomind-crypto-watch-${manifest.version}.mmpkg`);
const stage = await mkdtemp(join(tmpdir(), 'memomind-crypto-watch-'));
try {
  const runtimeFiles = ['manifest.json', 'index.html', 'style.css', 'plugin.js', 'market.js', 'watchlist.js', 'hud.js', 'lz4.js'];
  await mkdir(join(stage, 'vendor'));
  await Promise.all([
    ...runtimeFiles.map((name) => copyFile(join(root, 'plugin', name), join(stage, name))),
    copyFile(join(root, 'LICENSE'), join(stage, 'LICENSE')),
    copyFile(join(sdkRoot, 'LICENSE'), join(stage, 'vendor', 'MEMOMIND-LICENSE.txt')),
    copyFile(join(sdkRoot, 'PhoneSDK/examples/life-desk/vendor/gm-plugin-web-sdk.esm.js'),
      join(stage, 'vendor/gm-plugin-web-sdk.esm.js')),
  ]);
  execFileSync(process.execPath, [join(sdkRoot, 'PhoneSDK/tools/build-mmpkg.mjs'), stage, output], { stdio: 'inherit' });
} finally {
  await rm(stage, { recursive: true, force: true });
}
