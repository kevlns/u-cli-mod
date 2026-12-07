// Copyright © 2026 Vant <sl_kevln@163.com>
import { mkdtemp, mkdir, writeFile, rm, realpath, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { locateEditor } from '../src/editorInstallation.js';
import { verifyMacEditor } from '../src/macos.js';
import { cacheRoot } from '../src/config.js';

vi.mock('../src/macos.js', () => ({verifyMacEditor:vi.fn()}));
vi.mock('../src/config.js', () => ({cacheRoot:vi.fn()}));

it('rediscovers a moved or replaced macOS editor and validates its exact build before caching', async () => {
  const root = await mkdtemp(join(tmpdir(),'editor-discovery-test-'));
  const platform = Object.getOwnPropertyDescriptor(process,'platform')!;
  const version = '2022.3.59f1c1';
  const project = {editorVersion:version, revision:'6f0f5d6fe989', projectPath:root, versionFile:''};
  const locate = () => locateEditor(project,'unused');
  try {
    const editors = join(root,'Hub installs');
    const location = join(editors,version,'Unity.app/Contents/MacOS');
    await mkdir(location,{recursive:true});
    const binary = join(location,'Unity');
    await writeFile(binary,'first');
    Object.defineProperty(process,'platform',{value:'darwin'});
    vi.stubEnv('UNITY_EDITORS_ROOT',editors);
    vi.mocked(cacheRoot).mockReturnValue(join(root,'cache'));
    expect((await locate()).source).toBe('discovery');
    expect((await locate()).source).toBe('cache');
    expect(verifyMacEditor).toHaveBeenCalledExactlyOnceWith(await realpath(binary),version,project.revision);
    await writeFile(binary,'replacement');
    expect((await locate()).source).toBe('discovery');
    const other = join(root,'relocated');
    await rename(editors,other);
    vi.stubEnv('UNITY_EDITORS_ROOT',other);
    const moved = await locate();
    expect(moved.binary).toBe(await realpath(join(other,version,'Unity.app/Contents/MacOS/Unity')));
    expect(moved.source).toBe('discovery');
    expect(verifyMacEditor).toHaveBeenCalledTimes(3);
  } finally {
    Object.defineProperty(process,'platform',platform);
    vi.unstubAllEnvs();
    await rm(root,{recursive:true,force:true});
  }
});
