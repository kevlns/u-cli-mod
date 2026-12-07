// Copyright © 2026 Vant <sl_kevln@163.com>
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { CliError } from './errors.js';

const execFileAsync = promisify(execFile);

export interface UnityProcessInfo {
  processId: number;
  commandLine: string | null;
  executablePath?: string;
  started?: string;
}

export interface EditorGuardResult {
  ok: boolean;
  blockedBy: string[];
  reason?: string;
}

/**
 * Fail-closed guard: when the Unity process query itself fails, or a process
 * command line cannot be read, the caller must refuse to proceed unless the
 * operator explicitly opts in with --allow-running-editor.
 */
export async function queryUnityProcesses(
  projectPath: string,
  { powershell = 'powershell.exe' }: { powershell?: string } = {},
): Promise<{ all: UnityProcessInfo[]; matching: UnityProcessInfo[] }> {
  if (process.platform === 'darwin') {
    const {macEditors,macLockInUse} = await import('./macos.js');
    const rows = await macEditors();
    const target = await import('node:fs/promises').then(fs => fs.realpath(projectPath));
    const info = (row: typeof rows[number]) => ({processId:row.ProcessId, commandLine:row.Project, executablePath:row.ExecutablePath});
    const matching = rows.filter(row => row.Project === target).map(info);
    if (!matching.length && await macLockInUse(target)) throw new CliError('目标 Unity 工程锁正在使用，尚不能核对编辑器身份。');
    return {all:rows.map(info), matching};
  }
  const script = String.raw`
$ErrorActionPreference = 'Stop'
@(Get-CimInstance Win32_Process -Filter "Name = 'Unity.exe'" | Select-Object ProcessId, CommandLine, ExecutablePath, @{Name='Started';Expression={$_.CreationDate.ToUniversalTime().Ticks.ToString()}}) |
  ConvertTo-Json -Compress -Depth 3
`;
  let stdout: string;
  try {
    const result = await execFileAsync(
      powershell,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: 60_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
    );
    stdout = result.stdout.trim();
  } catch (err) {
    throw new CliError(
      `无法查询运行中的 Unity Editor（fail-closed）。请确认 PowerShell 可用，或明确使用 --allow-running-editor。${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let processes: UnityProcessInfo[] = [];
  if (stdout.length > 0) {
    try {
      const parsed = JSON.parse(stdout);
      processes = (Array.isArray(parsed) ? parsed : [parsed]).map((p) => ({
        processId: Number(p.ProcessId),
        started: p.Started,
        ...(typeof p.ExecutablePath === 'string' && {executablePath:p.ExecutablePath}),
        commandLine: typeof p.CommandLine === 'string' ? p.CommandLine : null,
      }));
    } catch {
      throw new CliError('无法解析 Unity 进程查询结果（fail-closed）。请明确使用 --allow-running-editor。');
    }
  }
  const unreadable = processes.filter((p) => p.commandLine === null || p.commandLine.length === 0);
  if (unreadable.length > 0) {
    throw new CliError(
      `存在无法读取命令行的 Unity 进程（PID：${unreadable.map((p) => p.processId).join(', ')}）。无法排除目标工程正在运行，已 fail-closed。如有意继续请使用 --allow-running-editor。`,
    );
  }
  const needleFwd = projectPath.replace(/\\/g, '/').toLowerCase();
  const needle = projectPath.toLowerCase();
  const matching = processes.filter((p) => {
    const cl = p.commandLine!.toLowerCase();
    const clFwd = cl.replace(/\\/g, '/');
    return cl.includes(needle) || clFwd.includes(needleFwd);
  });
  return { all: processes, matching };
}

export async function guardNoRunningEditor(
  projectPath: string,
  { powershell }: { powershell?: string } = {},
): Promise<EditorGuardResult> {
  const { matching } = await queryUnityProcesses(projectPath, { powershell });
  return {
    ok: matching.length === 0,
    blockedBy: matching.map((p) => `PID ${p.processId}`),
  };
}