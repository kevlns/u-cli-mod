// Copyright © 2026 Vant <sl_kevln@163.com>
import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { actualMode, exactWindowsEditor, validateHandshake } from '../src/commands/editorOpen.js';
import { editorBinary } from '../src/editorInstallation.js';

describe('editor open', () => {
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
