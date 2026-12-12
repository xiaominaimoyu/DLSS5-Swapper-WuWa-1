'use strict';
// Builds the standalone uninstaller: one double-clickable exe that puts a
// Wuthering Waves folder back the way it was, for the case where the library
// will not recognise the folder and so never offers 「卸载鸣潮插件」.
//
//   npm run uninstaller:build -- --resources <staged resources> [--out <dir>]
const { fs, path, root, sha256, options, outputDirectory } = require('./wuwa-build-common');
const { execFileSync } = require('node:child_process');
const wuwa = require('../src/core/wuwa-install');

// Exactly what plan() reads. The rest of the payload only matters to an
// install, and an uninstaller that copied files would be a different tool.
const EMBEDDED = [
  'payload/wuwa/manifest.json',
  'payload/wuwa/renodx-dlss5.addon64',
  'payload/wuwa/dlss5-lab-overlay.addon64',
  'payload/reshade-vulkan/ReShade64.dll',
  'payload/streamline/nvngx_dlssnr.dll'
];

// On Windows the npm install puts a `bun.cmd` shim on PATH and the real binary
// inside the package beside it, so the name people type cannot be spawned.
function bunExecutable(explicit) {
  if (explicit) return explicit;
  try {
    const shims = execFileSync('where.exe', ['bun.cmd'], { encoding: 'utf8', windowsHide: true })
      .split('\n').map(line => line.trim()).filter(Boolean);
    for (const shim of shims) {
      const binary = path.join(path.dirname(shim), 'node_modules', 'bun', 'bin', 'bun.exe');
      if (fs.existsSync(binary)) return binary;
    }
  } catch { /* fall through to the plain name */ }
  return 'bun';
}

function main() {
  const args = options();
  if (!args.resources) throw Error('Use --resources <staged resources> [--out <dir>] [--bun <bun executable>].');
  const resources = path.resolve(args.resources);
  const spec = JSON.parse(fs.readFileSync(path.join(resources, 'payload/wuwa/manifest.json'), 'utf8'));
  // Refuse to ship an uninstaller assembled from a payload the installer itself
  // would reject. plan() pins every component it is handed.
  wuwa.plan(resources, spec.targetExe, spec.targetExe.slice(0, spec.targetExe.length - wuwa.TARGET_RELATIVE.length - 1));

  const output = outputDirectory(args.out || path.join(root, 'build-local/uninstaller'), [resources], spec.targetExe);
  const assets = path.join(root, 'build-local', 'uninstaller-assets');
  fs.rmSync(assets, { recursive: true, force: true });
  for (const relative of EMBEDDED) {
    const dest = path.join(assets, relative.split('/').join(path.sep));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(resources, relative.split('/').join(path.sep)), dest);
  }

  fs.mkdirSync(output, { recursive: true });
  const exe = path.join(output, 'uninstall.exe');
  execFileSync(bunExecutable(args.bun),
    ['build', '--compile', '--outfile', exe, path.join(root, 'scripts', 'uninstall-entry.mjs')],
    { cwd: root, stdio: 'inherit', windowsHide: true, timeout: 600000 });

  console.log(JSON.stringify({
    exe, sizeBytes: fs.statSync(exe).size, sha256: sha256(exe),
    embeddedBytes: EMBEDDED.reduce((sum, relative) => sum + fs.statSync(path.join(assets, relative.split('/').join(path.sep))).size, 0),
    revision: spec.revision, checkedBy: 'wuwa.plan pins every embedded component'
  }, null, 2));
}

if (require.main === module) { try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; } }
module.exports = { main, EMBEDDED };
