'use strict';
// Proves uninstall.exe really puts a game folder back.
//
// It installs the pinned WuWa integration into a throwaway tree through the
// app's own modules, runs the compiled binary against that tree, and checks
// that every managed file is gone, every game original is byte-identical, and
// the backup manifest is marked restored.
//
//   npm run uninstaller:verify -- --resources <staged resources> [--exe <uninstall.exe>]
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { options, sha256 } = require('./wuwa-build-common');
const wuwa = require('../src/core/wuwa-install');
const backends = require('../src/core/backend-manager');

const args = options();
if (!args.resources) throw Error('Use --resources <staged resources> [--exe <uninstall.exe>].');
const resources = path.resolve(args.resources);
const exe = path.resolve(args.exe || path.join(resources, '..', 'build-local/uninstaller/uninstall.exe'));
if (!fs.existsSync(exe)) throw Error('Build it first: npm run uninstaller:build');

const root = fs.mkdtempSync(path.join(__dirname, '..', 'test-runs', 'uninstaller-'));
// Both spellings of the game folder, because library discovery hands back the
// Unreal root while a hand-added entry keeps its parent. The friend's broken
// case is the second one.
const unrealRoot = args['root-form'] === 'unreal';
const gameDir = unrealRoot
  ? path.join(root, '鸣潮', 'Wuthering Waves Game')
  : path.join(root, '鸣潮');
const exeDir = path.join(unrealRoot ? gameDir : path.join(gameDir, 'Wuthering Waves Game'), 'Client', 'Binaries', 'Win64');
fs.mkdirSync(exeDir, { recursive: true });
const exePath = path.join(exeDir, 'Client-Win64-Shipping.exe');

const originals = {
  'Client-Win64-Shipping.exe': 'GAME EXE sentinel',
  'nvngx_dlss.dll': 'GAME SR 310.5 sentinel',
  'sl.interposer.dll': 'GAME SL sentinel'
};
for (const [name, text] of Object.entries(originals)) fs.writeFileSync(path.join(exeDir, name), text);

// The app's own 「卸载鸣潮插件」 reports pluginOnly: true — it removes the two
// add-ons it owns and deliberately leaves the ReShade loader and the NR runtime
// installed, so a person's other shaders and settings survive an uninstall.
// The standalone binary must reproduce exactly that, not a tidier behaviour
// the app never offers.
const plugins = ['renodx-dlss5.addon64', 'dlss5-lab-overlay.addon64'];
const retained = ['dxgi.dll', 'nvngx_dlssnr.dll'];
const managed = [...plugins, ...retained];
const failures = [];

(async () => {
  const bundle = wuwa.plan(resources, exePath, gameDir);
  await backends.install({
    gameDir, exePath, route: 'native', api: 'dxgi', apiLabel: 'DirectX 12', bitness: 64,
    wuwaBundle: bundle, antiCheatAcknowledged: true
  }, () => {});

  const installed = managed.filter(name => fs.existsSync(path.join(exeDir, name)));
  if (installed.length !== managed.length) failures.push(`install left only: ${installed.join(', ')}`);
  console.log(`installed   : ${installed.length}/${managed.length} managed files present`);

  const run = spawnSync(exe, [gameDir], { encoding: 'utf8', windowsHide: true, timeout: 600000 });
  console.log(`uninstaller : exit ${run.status}`);
  for (const line of (run.stdout || '').trim().split('\n')) console.log(`  | ${line}`);
  if (run.status !== 0) failures.push(`uninstall.exe exited ${run.status}`);

  const leftBehind = managed.filter(name => fs.existsSync(path.join(exeDir, name)));
  if (JSON.stringify(leftBehind.slice().sort()) !== JSON.stringify(retained.slice().sort())) {
    failures.push(`expected only ${retained.join(', ')} to remain, found: ${leftBehind.join(', ') || 'nothing'}`);
  }
  console.log(`remaining   : ${leftBehind.join(', ') || 'nothing'}`);

  for (const [name, text] of Object.entries(originals)) {
    const file = path.join(exeDir, name);
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) failures.push(`original changed or missing: ${name}`);
  }
  console.log(`originals   : ${failures.some(f => f.startsWith('original')) ? 'MISMATCH' : 'byte-identical'}`);

  const manifest = JSON.parse(fs.readFileSync(path.join(gameDir, '_DLSS5_Backup', 'manifest.json'), 'utf8'));
  if (manifest.wuwaIntegration?.restored !== true) failures.push('manifest not marked restored');
  console.log(`manifest    : restored=${manifest.wuwaIntegration?.restored === true}`);
  console.log(`payload hash: ${sha256(exe)}`);

  fs.rmSync(root, { recursive: true, force: true });
  for (const failure of failures) console.error('FAIL ' + failure);
  console.log(failures.length ? 'RESULT: not verified' : 'RESULT: uninstall.exe restored the tree correctly');
  process.exitCode = failures.length ? 1 : 0;
})();
