// Copyright © 2026 Vant <sl_kevln@163.com>
import { describe, it, expect } from 'vitest';
import { findProjectPathOverride, buildExecArgs, verifyEditorTarget } from '../src/commands/exec.js';
import { dirname } from 'node:path';
import { assertManagedUnityProject } from '../src/projectVersion.js';

it('requires a repository selection before any managed editor operation and leaves standalone use free', () => {
  const one=process.cwd(), two=dirname(one);
  const candidates={DSH_VANT_UNITY_CANDIDATES:JSON.stringify([one,two])};
  expect(()=>assertManagedUnityProject(one,candidates)).toThrow(/unity-target-selection-required.*vant_runtime/);
  expect(()=>assertManagedUnityProject(two,{...candidates,DSH_VANT_UNITY_PROJECT:two})).toThrow(/unity-target-selection-required/);
  expect(()=>assertManagedUnityProject(two,{DSH_VANT_UNITY_PROJECT:one})).toThrow(/unity-target-mismatch/);
  expect(()=>assertManagedUnityProject(two,{DSH_VANT_UNITY_PROJECT:two})).not.toThrow();
  expect(()=>assertManagedUnityProject(one,{})).not.toThrow();
});

it('requires both the routing envelope and the running editor to identify the task checkout', () => {
  const expected = process.cwd(), other = dirname(expected);
  const receipt = (route: string, editor?: string) => JSON.stringify({
    success:true, data:{success:true,target:{projectPath:route},result:{projectPath:editor}},
  });
  expect(() => verifyEditorTarget(expected,receipt(expected,expected))).not.toThrow();
  expect(() => verifyEditorTarget(expected,receipt(expected,other))).toThrow(/unity-target-mismatch/);
  expect(() => verifyEditorTarget(expected,receipt(other,other))).toThrow(/unity-target-mismatch/);
  expect(() => verifyEditorTarget(expected,receipt(expected))).toThrow(/未知/);
});

function detects(arg: string): void {
  expect(findProjectPathOverride([arg])).toBe(arg);
}

function rejects(arg: string): void {
  expect(findProjectPathOverride([arg])).toBeNull();
}

function detectsWithValue(arg: string): void {
  expect(findProjectPathOverride([arg, 'C:\\x'])).toBe(arg);
  expect(findProjectPathOverride([`${arg}=C:\\x`])).toBe(`${arg}=C:\\x`);
}

describe('findProjectPathOverride', () => {
  it('detects --project-path <value>', () => {
    detectsWithValue('--project-path');
  });

  it('detects --project-path=<value>', () => {
    expect(findProjectPathOverride(['command', '--project-path=C:\\x'])).toBe(
      '--project-path=C:\\x',
    );
  });

  it('detects single-dash -project-path variants', () => {
    detectsWithValue('-project-path');
  });

  it('detects -projectPath (Unity batchmode spelling)', () => {
    detectsWithValue('-projectPath');
  });

  it('detects --projectPath and --project_path spellings', () => {
    detectsWithValue('--projectPath');
    detectsWithValue('--project_path');
    detectsWithValue('-project_path');
  });

  it('is case-insensitive', () => {
    detects('--Project-Path');
    detects('-PROJECTPATH');
    detects('--PROJECT_PATH=C:\\x');
    detects('-ProjectPath');
  });

  it('detects it anywhere in the argument list', () => {
    expect(findProjectPathOverride(['--format', 'json', 'eval', '-projectPath', '/p'])).toBe(
      '-projectPath',
    );
    expect(findProjectPathOverride(['eval', '--ProjectPath=C:\\P'])).toBe(
      '--ProjectPath=C:\\P',
    );
  });

  it('returns null when absent', () => {
    expect(
      findProjectPathOverride(['--format', 'json', 'command', 'editor_status', '--timeout', '30']),
    ).toBeNull();
  });

  it('does not false-positive on --project/--projects/--project-name', () => {
    rejects('--projects=a');
    rejects('--project');
    rejects('--project-name');
  });

  it('does not match --project-pathology or --projected', () => {
    rejects('--project-pathology');
    rejects('--projected');
  });
});

describe('buildExecArgs', () => {
  it('appends the wrapper-owned --project-path last', () => {
    expect(buildExecArgs(['command', 'editor_status'], 'C:/p')).toEqual([
      'command',
      'editor_status',
      '--project-path',
      'C:/p',
    ]);
  });
});
