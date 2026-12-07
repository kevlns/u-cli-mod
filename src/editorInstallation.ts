// Copyright © 2026 Vant <sl_kevln@163.com>
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { cacheRoot } from './config.js';
import { verifyMacEditor } from './macos.js';
import type { ProjectInfo } from './projectVersion.js';

const run = promisify(execFile);

export function editorBinary(path: string, platform = process.platform): string {
  return platform === 'darwin' && path.endsWith('.app') ? join(path, 'Contents/MacOS/Unity') : path;
}

async function fingerprint(binary: string) {
  const file = await stat(binary, { bigint: true });
  if (!file.isFile()) throw Object.assign(Error('Editor path is not a file'), {code:'ENOENT'});
  return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':');
}

export async function verifyEditorBinary(binary: string, version: string, revision: string) {
  if (process.platform === 'darwin') return verifyMacEditor(binary, version, revision);
  const script = '$i = (Get-Item -LiteralPath $env:VANT_VERIFY_EDITOR -ErrorAction Stop).VersionInfo; $i | Select-Object ProductName,ProductVersion | ConvertTo-Json -Compress';
  const { stdout } = await run('powershell.exe', ['-NoProfile','-NonInteractive','-Command',script],
    { env: { ...process.env, VANT_VERIFY_EDITOR: binary }, windowsHide: true, timeout: 10000 });
  const info = JSON.parse(stdout);
  if (info.ProductName !== 'Unity' || info.ProductVersion !== version + '_' + revision) {
    throw Error('Unity installation version mismatch: ' + String(info.ProductVersion));
  }
}

async function configuredPaths(version: string) {
  const mac = process.platform === 'darwin';
  const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
  const hub = mac ? join(homedir(), 'Library/Application Support/UnityHub') : join(appData, 'UnityHub');
  const roots = [process.env.UNITY_EDITORS_ROOT];
  try {
    const secondary = JSON.parse((await readFile(join(hub, 'secondaryInstallPath.json'), 'utf8')).replace(/^\uFEFF/, ''));
    if (typeof secondary === 'string') roots.push(secondary);
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  roots.push(mac ? '/Applications/Unity/Hub/Editor' : join(process.env.ProgramFiles || 'C:/Program Files', 'Unity/Hub/Editor'));
  return roots.filter((p): p is string => !!p && isAbsolute(p)).map(p => join(p, version, mac ? 'Unity.app' : 'Editor/Unity.exe'));
}

// One atomically replaced record per exact build, shared by all projects on this machine.
export async function locateEditor(project: ProjectInfo, cli: string, explicit?: string, runningBinary?: string) {
  const started = performance.now();
  const { editorVersion, revision } = project;
  if (!revision || !/^[a-f0-9]+$/i.test(revision)) throw Error('Missing or invalid Editor revision');
  const record = join(cacheRoot(), 'cache', 'editors', [process.platform, process.arch, editorVersion, revision].join('-') + '.json');
  if (!explicit) {
    try {
      const hit = JSON.parse(await readFile(record, 'utf8'));
      if (typeof hit.binary === 'string' && isAbsolute(hit.binary) && await fingerprint(hit.binary) === hit.fingerprint) {
        return { binary: String(hit.binary), source: 'cache', elapsedMs: performance.now() - started };
      }
    } catch (error) {
      if (!(error instanceof SyntaxError) && !['ENOENT','ENOTDIR'].includes((error as NodeJS.ErrnoException).code || '')) throw error;
    }
  }
  if (explicit && !isAbsolute(explicit)) throw Error('--editor must be an absolute path');
  const seen = new Set<string>();
  let last = '';
  async function select(paths: string[]) {
    for (const path of paths) {
      let binary: string;
      let identity: string;
      try {
        binary = await realpath(editorBinary(path));
        if (seen.has(binary)) continue;
        seen.add(binary);
        identity = await fingerprint(binary);
        await verifyEditorBinary(binary, editorVersion, revision!);
        if (identity !== await fingerprint(binary)) throw Error('Editor changed during verification');
      } catch (error) {
        last = String(error);
        continue;
      }
      await mkdir(dirname(record), { recursive: true });
      const tmp = record + '.' + randomUUID();
      try {
        await writeFile(tmp, JSON.stringify({ binary, fingerprint: identity }), { mode: 0o600 });
        await rename(tmp, record);
      } finally { await rm(tmp, {force:true}); }
      return { binary, source: explicit ? 'explicit' : 'discovery', elapsedMs: performance.now() - started };
    }
  }
  const paths = explicit ? [explicit] : await configuredPaths(editorVersion);
  if (!explicit && runningBinary && isAbsolute(runningBinary)) paths.unshift(runningBinary);
  const local = await select(paths);
  if (local) return local;
  if (!explicit) {
    const {stdout} = await run(cli, ['--format','json','--no-banner','--non-interactive','editors','--installed','--json'], {timeout:20000, windowsHide:true});
    const inventory = JSON.parse(stdout);
    if (!inventory.success || !Array.isArray(inventory.data)) throw Error('Invalid Unity editor inventory');
    const candidates = inventory.data.filter((r: {location?: string; version?: string}) =>
      typeof r.location === 'string' && isAbsolute(r.location) &&
      (r.version === editorVersion || r.version === editorVersion.replace(/c\d+$/, '')));
    const found = await select(candidates.map((r: {location:string}) => r.location));
    if (found) return found;
  }
  throw Error('Editor ' + editorVersion + ' (' + revision + ') not found; use --editor. ' + last);
}
