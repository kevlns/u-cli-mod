// Copyright © 2026 Vant <sl_kevln@163.com>
import { describe, it, expect, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { actualMode, exactWindowsEditor, launchEditorProcess, validateHandshake } from '../src/commands/editorOpen.js';
import { editorBinary } from '../src/editorInstallation.js';

vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  spawn: vi.fn(),
}));

describe('editor open', () => {
  it('launches leased and ordinary desktop editors with the same mode and preserves the lease marker', async () => {
    const original = await vi.importActual<typeof import('node:child_process')>('node:child_process');
    for (const lease of [undefined, 'lease-a']) {
      const child = original.spawn(process.execPath, ['-e', ''], {stdio:'ignore'});
      const closed = once(child, 'close');
      vi.mocked(spawn).mockReturnValueOnce(child);
      const project = process.cwd(), log = join(project, 'editor.log');
      expect(await launchEditorProcess('Unity', project, 'automated', log, lease)).toBe(child.pid);
      expect(spawn).toHaveBeenLastCalledWith('Unity', [
        '-projectPath', project, '-automated', '-logFile', log, ...(lease ? ['-vantLease='+lease] : []),
      ], expect.objectContaining({cwd:project, detached:true}));
      await closed;
    }
  });

  it('separates desktop automation from batch even when both set -automated', () => {
    expect(actualMode(true, true)).toBe('batch');
    expect(actualMode(false, false)).toBe('interactive');
    const editor = {pid:3, projectPath:process.cwd(), version:'2022.3.59f1c1', fullVersion:'2022.3.59f1c1 (6f0f5d6fe989)', automated:true, batchMode:false, busy:false};
    const check = (change:Partial<typeof editor>) => validateHandshake({...editor,...change},3,editor.version,'6f0f5d6fe989','automated');
    expect(() => check({})).not.toThrow();
    expect(() => check({pid:4})).toThrow('identity-mismatch');
    expect(() => check({fullVersion:'2022.3.59f1c1 (different)'})).toThrow('identity-mismatch');
    expect(() => check({batchMode:true})).toThrow('mode-conflict');
  });
  it('checks the project argument and skips import workers', () => {
    const root=process.cwd();
    const cmd='"Unity.exe" -projectPath "'+root+'"';
    expect(exactWindowsEditor(cmd, root)).toBe(true);
    expect(exactWindowsEditor(cmd+' -adb2', root)).toBe(false);
    expect(exactWindowsEditor(cmd+' -name AssetImportWorker8', root)).toBe(false);
    expect(exactWindowsEditor(cmd, join(root, 'tests'))).toBe(false);
    expect(exactWindowsEditor('"Unity.exe" -logFile "'+root+'"', root)).toBe(false);
  });
  it('resolves macOS Hub bundle paths and keeps explicit executable paths', () => {
    expect(editorBinary('/Applications/Unity.app','darwin')).toBe(join('/Applications/Unity.app','Contents/MacOS/Unity'));
    expect(editorBinary('/Applications/Unity.app/Contents/MacOS/Unity','darwin')).toBe('/Applications/Unity.app/Contents/MacOS/Unity');
  });
});
