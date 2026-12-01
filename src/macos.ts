// Copyright © 2026 Vant <sl_kevln@163.com>
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdir, realpath, readFile, mkdtemp, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const helper = fileURLToPath(new URL('../platform/darwin.py', import.meta.url));

async function python(): Promise<string> {
  const candidates = [
    join(homedir(), '.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3'),
    '/opt/homebrew/bin/python3', '/usr/local/bin/python3',
  ];
  for (const file of candidates) {
    try { await access(file, constants.X_OK); return file; } catch { /* try next */ }
  }
  // Avoid invoking the interactive developer-tools installer from the desktop.
  await run('/usr/bin/xcode-select', ['-p']).catch(() => { throw Error('核对 Unity 实例需要 Python 3，请安装 DSH Python 或 Homebrew Python。'); });
  return '/usr/bin/python3';
}

export interface MacEditor {
  ProcessId: number; Started: string; ExecutablePath: string; Project: string | null; Lease: string | null;
}

export async function macLockInUse(project: string): Promise<boolean> {
  const path = join(project,'Temp','UnityLockfile');
  try { await access(path); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  try {
    const {stdout} = await run('/usr/sbin/lsof',['-nP','-t',path],{timeout:8000});
    return stdout.trim().length > 0;
  } catch (error) {
    const failure = error as {code?:number; stderr?:string};
    if (failure.code === 1 && !failure.stderr?.trim()) return false;
    throw error;
  }
}

export async function macEditors(project?: string): Promise<MacEditor[]> {
  const {stdout} = await run(await python(), ['-I', helper, 'list'], {timeout: 12000, maxBuffer: 2*1024*1024});
  const rows: MacEditor[] = JSON.parse(stdout);
  if (!project) return rows;
  const path = await realpath(project).catch(error => {
    if (error.code === 'ENOENT' && isAbsolute(project)) return project;
    throw error;
  });
  return rows.filter(row => row.Project === path);
}

export async function withMacEditorLock<T>(project: string, action: () => Promise<T>): Promise<T> {
  const dir = join(project, '.vant', 'tmp', 'unity');
  await mkdir(dir, {recursive:true});
  const child = spawn(await python(), ['-I', helper, 'lock', join(dir, 'operation.lock')], {stdio:['pipe','pipe','pipe']});
  child.stdin.on('error', () => {});
  const closed = once(child, 'close');
  try {
    const message = await Promise.race([
      once(child.stdout, 'data').then(([chunk]) => String(chunk).trim()),
      closed.then(([code]) => { throw Object.assign(Error(code === 75 ? '本工程已有 Unity 操作。' : 'Unity 操作锁启动失败。'), {code:code === 75 ? 'editor-operation-active' : 'editor-lock-unavailable'}); }),
    ]);
    if (message !== 'locked') throw Error('Unity 操作锁回执无效。');
    return await action();
  } finally {
    child.stdin.end();
    await closed;
  }
}

export async function resolveMacEditor(version: string, explicit?: string, env = process.env): Promise<string> {
  if (!/^\d+\.\d+\.\d+[abfp]\d+(?:c\d+)?$/.test(version)) throw Error('Unity Editor 版本无效。');
  const roots: string[] = [];
  if (env.UNITY_EDITORS_ROOT) roots.push(env.UNITY_EDITORS_ROOT);
  if (!explicit) {
    const secondary = join(homedir(), 'Library/Application Support/UnityHub/secondaryInstallPath.json');
    try {
      const value: unknown = JSON.parse(await readFile(secondary, 'utf8'));
      if (typeof value === 'string' && isAbsolute(value)) roots.push(value);
    } catch (error) { if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  roots.push('/Applications/Unity/Hub/Editor');
  for (const path of explicit ? [explicit] : roots.filter(isAbsolute).map(dir => join(dir, version, 'Unity.app'))) {
    const binary = path.endsWith('.app') ? join(path, 'Contents/MacOS/Unity') : path;
    if (!isAbsolute(binary) || !binary.endsWith('/Contents/MacOS/Unity')) continue;
    try { await access(binary, constants.X_OK); return await realpath(binary); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  throw Error('没有找到对应版本的 Unity.app：' + version);
}

export async function verifyMacEditor(binary: string, version: string, revision?: string): Promise<void> {
  if (!binary.endsWith('/Contents/MacOS/Unity') || !isAbsolute(binary)) throw Error('Unity Editor 可执行文件位置无效。');
  const bundle = dirname(dirname(dirname(binary)));
  await run('/usr/bin/codesign', ['--verify', '--strict', bundle], {timeout:60000});
  const output = await run(binary, ['-version'], {timeout:30000});
  const match = (output.stdout + '\n' + output.stderr).match(/\b(\d+\.\d+\.\d+[abfp]\d+(?:c\d+)?)\b(?:[\s_(]+([a-f0-9]{12})\b)?/i);
  if (match?.[1] !== version) throw Error('Unity Editor 版本不匹配，工程要求 ' + version);
  if (!revision || match[2] === revision) return;
  if (match[2]) throw Error('Unity Editor revision 不匹配。');
  // Some editors print only their public version. Ask this executable to
  // write its own revision into a disposable project, outside the user's checkout.
  const dir = await mkdtemp(join(tmpdir(), 'vant-editor-version-'));
  try {
    const project = join(dir, 'Probe');
    await run(binary, ['-batchmode','-nographics','-quit','-createProject',project,'-logFile',join(dir,'editor.log')], {timeout:180000, killSignal:'SIGKILL'});
    const data = await readFile(join(project, 'ProjectSettings/ProjectVersion.txt'), 'utf8');
    const proof = data.match(/^m_EditorVersionWithRevision:\s*(\S+) \(([a-f0-9]+)\)\s*$/m);
    if (proof?.[1] !== version || proof[2] !== revision) throw Error('Unity Editor revision 不匹配，工程要求 ' + revision);
  } finally { await rm(dir,{recursive:true,force:true}); }
}
