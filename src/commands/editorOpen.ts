// Copyright © 2026 Vant <sl_kevln@163.com>
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, open } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { locateEditor } from '../editorInstallation.js';
import { macEditors, macLockInUse, withMacEditorLock } from '../macos.js';
import { assertSameUnityProject, readProjectInfo } from '../projectVersion.js';
import { queryUnityProcesses } from '../unityGuard.js';
import { runDoctor } from './doctor.js';
import { buildExecArgs } from './exec.js';

const run = promisify(execFile);
export type EditorMode = 'interactive' | 'automated' | 'batch';
export function actualMode(automated: boolean, batchMode: boolean): EditorMode {
  if (batchMode) return 'batch';
  return automated ? 'automated' : 'interactive';
}

const probeCode = 'return new { pid = System.Diagnostics.Process.GetCurrentProcess().Id, projectPath = System.IO.Path.GetDirectoryName(Application.dataPath), version = Application.unityVersion, fullVersion = UnityEditorInternal.InternalEditorUtility.GetFullUnityVersion(), automated = Environment.GetCommandLineArgs().Contains("-automated"), batchMode = Application.isBatchMode, busy = EditorApplication.isCompiling || EditorApplication.isUpdating };';
interface EditorStatus {
  pid: number; projectPath: string; version: string; fullVersion: string; automated: boolean; batchMode: boolean; busy: boolean;
}

export function exactWindowsEditor(commandLine: string, project: string) {
  const args = (commandLine.match(/"[^"]*"|[^\s"]+/g) || []).map(arg => arg.replace(/^"|"$/g,''));
  if (args.some(arg => /^(-adb2|AssetImportWorker\d+)$/i.test(arg))) return false;
  const i = args.findIndex(arg => arg.toLowerCase() === '-projectpath');
  if (i < 0) return false;
  try { assertSameUnityProject(project, args[i+1]); return true; }
  catch { return false; }
}

export async function projectEditors(project: string) {
  if (process.platform === 'darwin') return macEditors(project);
  const {all} = await queryUnityProcesses(project);
  return all.filter(row => exactWindowsEditor(row.commandLine || '', project))
    .map(row => ({ProcessId:row.processId, ExecutablePath:row.executablePath, Started:row.started}));
}

// The lease owner supplies its log and marker for crash recovery. It holds the same
// project lock as editor open and persists its lease before the process is started.
export async function launchEditorProcess(binary: string, project: string, mode: EditorMode, log: string, leaseId?: string) {
  const flags = mode === 'batch' ? ['-batchmode','-automated'] : mode === 'automated' ? ['-automated'] : [];
  const args = ['-projectPath', project, ...flags, '-logFile', log];
  if (leaseId) args.push('-vantLease=' + leaseId);
  const child = spawn(binary, args, {cwd:project, detached:true, stdio:'ignore'});
  await once(child, 'spawn');
  child.unref();
  return child.pid!;
}

export async function projectLocked(project: string) {
  if (process.platform === 'darwin') return macLockInUse(project);
  try { await (await open(join(project, 'Temp/UnityLockfile'), 'r')).close(); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

export async function withLaunchLock<T>(project: string, action: () => Promise<T>) {
  if (process.platform === 'darwin') return withMacEditorLock(project, action);
  const key = createHash('sha256').update(project.toLowerCase()).digest('hex');
  const server = createServer(socket => socket.destroy());
  const listening = once(server, 'listening');
  server.listen('\\\\.\\pipe\\vant-unity-' + key);
  try { await listening; } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') throw Error('editor-operation-active: ' + project);
    throw error;
  }
  try { return await action(); }
  finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}

export function validateHandshake(editor: EditorStatus, pid: number, version: string, revision: string, mode: EditorMode) {
  if (editor.pid !== pid || editor.version !== version || editor.fullVersion !== version + ' (' + revision + ')') {
    throw Error('editor-identity-mismatch: ' + JSON.stringify(editor));
  }
  const observed = actualMode(editor.automated, editor.batchMode);
  if (observed !== mode) throw Object.assign(Error('editor-mode-conflict: PID ' + pid + ' is ' + observed + ', requested ' + mode),
    {code:'editor-mode-conflict', pid, actualMode:observed});
}

async function probe(cli: string, project: string, timeout: number): Promise<EditorStatus> {
  const args = buildExecArgs(['--format','json','--no-banner','--non-interactive','command','eval','--code',probeCode],project);
  const {stdout} = await run(cli, args, {cwd:project, timeout, windowsHide:true}).catch(error => {
    if (error.stdout) return { stdout:String(error.stdout) };
    throw error;
  });
  const reply = JSON.parse(stdout);
  if (!reply.success || !reply.data?.result?.success) {
    throw Error(reply.data?.result?.errorDetails || reply.errors?.[0]?.message || 'Unity Pipeline is unavailable');
  }
  assertSameUnityProject(project, reply.data.target?.projectPath);
  const editor = reply.data.result.result as EditorStatus;
  assertSameUnityProject(project, editor?.projectPath);
  if (!Number.isSafeInteger(editor.pid) || editor.pid <= 0 ||
      [editor.automated,editor.batchMode,editor.busy].some(v => typeof v !== 'boolean')) throw Error('Invalid Unity handshake');
  return editor;
}

export async function openEditor(path: string, mode: EditorMode, options: {editor?:string; waitSeconds?:number} = {}) {
  if (!['win32','darwin'].includes(process.platform)) throw Error('Unsupported Editor host: ' + process.platform);
  if (!['interactive','automated','batch'].includes(mode)) throw Error('Invalid Editor mode: ' + mode);
  const wait = options.waitSeconds ?? 120;
  if (!Number.isInteger(wait) || wait < 1 || wait > 600) throw Error('wait-seconds must be 1..600');
  const project = readProjectInfo(path);
  const root = project.projectPath;
  return withLaunchLock(root, async () => {
    const doctor = await runDoctor(root, {allowRunningEditor:true});
    if (doctor.cli.state !== 'valid' || !doctor.pipeline.installed) throw Error('editor-pipeline-not-ready: run v-cli unity doctor ' + root);
    const owners = await projectEditors(root);
    if (owners.length > 1) throw Error('ambiguous-editor: ' + root);
    const installation = await locateEditor(project, doctor.cli.path, options.editor, owners[0]?.ExecutablePath);
    let pid = owners[0]?.ProcessId;
    const reused = pid !== undefined;
    let log: string | undefined;
    if (!pid) {
      if (await projectLocked(root)) throw Error('editor-project-locked: ' + root);
      log = join(root, '.vant/tmp/unity', 'editor-' + Date.now() + '.log');
      await mkdir(dirname(log), {recursive:true});
      pid = await launchEditorProcess(installation.binary, root, mode, log);
    }
    const deadline = Date.now() + wait * 1000;
    let last = 'waiting for Unity Pipeline';
    while (Date.now() < deadline) {
      try { process.kill(pid, 0); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') throw Error('editor-exited: PID ' + pid + ' ' + (log || root)); throw error; }
      let editor: EditorStatus | undefined;
      try { editor = await probe(doctor.cli.path, root, Math.max(1, Math.min(5000,deadline-Date.now()))); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'unity-target-mismatch') throw error;
        last = error instanceof Error ? error.message : String(error);
      }
      if (editor) {
        validateHandshake(editor, pid, project.editorVersion, doctor.routeRevision, mode);
        if (!editor.busy) return {status:'ready', connected:true, mode, reused, editor, installation, log};
        last = 'Unity is compiling or updating';
      }
      await sleep(Math.min(750, Math.max(0,deadline-Date.now())));
    }
    throw Object.assign(Error('Unity Pipeline handshake timed out: ' + last), {code:'editor-handshake-timeout', pid, log});
  });
}
