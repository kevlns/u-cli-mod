// Copyright © 2026 Vant <sl_kevln@163.com>
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { macEditors, macLockInUse, withMacEditorLock } from '../src/macos.js';

it.skipIf(process.platform !== 'darwin')('serializes competing launches with the native kernel lock and releases it', async () => {
  const project = await realpath(await mkdtemp(join(tmpdir(), 'vant-lock-test-')));
  try {
    expect(await macEditors(project)).toEqual([]);
    expect(await macLockInUse(project)).toBe(false);
    await withMacEditorLock(project, async () => {
      await expect(withMacEditorLock(project, async () => 'duplicate')).rejects.toHaveProperty('code','editor-operation-active');
    });
    expect(await withMacEditorLock(project, async () => 'released')).toBe('released');
  } finally { await rm(project, {recursive:true,force:true}); }
});
