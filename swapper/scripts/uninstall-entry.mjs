'use strict';
// Standalone uninstaller for the pinned Wuthering Waves DLSS5 integration.
//
// It exists for the one situation the app itself cannot reach: a game folder
// the library will not recognise, so 「卸载鸣潮插件」 is never offered. The work
// is still done by the app's own modules, in the same order as the restore IPC
// — read the manifest, refuse while the game runs, verify every shipped
// component, then replay the backup journal. Nothing here reimplements those
// steps, so the two paths cannot drift apart.
//
// Built into uninstall.exe by scripts/build-uninstaller.js.
import loaderFile from '../build-local/uninstaller-assets/payload/reshade-vulkan/ReShade64.dll' with { type: 'file' };
import runtimeFile from '../build-local/uninstaller-assets/payload/streamline/nvngx_dlssnr.dll' with { type: 'file' };
import nativeFile from '../build-local/uninstaller-assets/payload/wuwa/renodx-dlss5.addon64' with { type: 'file' };
import overlayFile from '../build-local/uninstaller-assets/payload/wuwa/dlss5-lab-overlay.addon64' with { type: 'file' };
import specFile from '../build-local/uninstaller-assets/payload/wuwa/manifest.json' with { type: 'file' };

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';

import wuwa from '../src/core/wuwa-install.js';
import backends from '../src/core/backend-manager.js';
import journal from '../src/core/file-journal.js';
import guards from '../src/core/install-guards.js';

// The compiled binary carries its payload on a virtual filesystem under hashed
// names, but plan() wants the real payload tree. Lay it out in a temporary
// directory so plan() sees exactly what the installed app sees. The virtual
// paths read as bytes but do not support a file-to-file copy.
function stageResources() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dlss5-uninstall-'));
  for (const [relative, source] of [
    ['reshade-vulkan/ReShade64.dll', loaderFile],
    ['streamline/nvngx_dlssnr.dll', runtimeFile],
    ['wuwa/renodx-dlss5.addon64', nativeFile],
    ['wuwa/dlss5-lab-overlay.addon64', overlayFile],
    ['wuwa/manifest.json', specFile]
  ]) {
    const dest = path.join(root, 'payload', relative.split('/').join(path.sep));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, fs.readFileSync(source));
  }
  return root;
}

async function askGameDir() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question('拖入或输入鸣潮的安装目录，回车取消：');
    return answer.trim().replace(/^"|"$/g, '');
  } finally {
    rl.close();
  }
}

async function main() {
  const gameDir = process.argv[2] || await askGameDir();
  if (!gameDir) return console.log('未输入目录，什么也没做。');
  if (!path.isAbsolute(gameDir) || !fs.existsSync(gameDir)) throw Error(`找不到这个文件夹：${gameDir}`);

  let old = null;
  try { old = backends.readManifest(gameDir); }
  catch (error) { if (!fs.existsSync(journal.pendingPath(gameDir))) throw error; }
  if (!old && !fs.existsSync(journal.pendingPath(gameDir))) {
    return console.log(`${gameDir}\n这里没有 Swapper 的安装记录，什么也没做。`);
  }
  const exe = old ? journal.safePath(gameDir, old.game.exe) : null;

  const resources = stageResources();
  try {
    await guards.assertGameClosed(gameDir, exe);
    const bundle = wuwa.isTarget(exe, gameDir) ? wuwa.plan(resources, exe, gameDir) : null;
    const done = await backends.restore(gameDir, event => {
      if (event.code === 'deleted' || event.code === 'restored') console.log(`  ${event.code}: ${event.params?.rel || ''}`);
    }, { wuwaBundle: bundle });
    console.log(done ? (bundle ? '鸣潮专用组件已还原，游戏原文件放回原位。' : '已按通用安装记录还原。') : '没有需要还原的内容（可能已经卸载过）。');
  } finally {
    fs.rmSync(resources, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.log(`本次未执行：${error.message}`);
  process.exitCode = 1;
});
