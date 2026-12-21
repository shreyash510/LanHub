import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { hasPathEntry } from './userPath';

/** Where lanhub.cmd is put (added to the user's PATH once). */
export const lanhubDir = () => path.join(os.homedir(), '.lanchess', 'bin');

/**
 * Makes the "lanhub" command: lanhub.cmd runs VS Code's own Code.exe as Node with out/cli.js,
 * so nothing else needs to be installed. Written again on every start, so it always points to
 * the LanHub version that is installed now. Windows only.
 */
export function installLanhub(context: vscode.ExtensionContext, dataDir: string, port: number, log: (s: string) => void) {
  if (os.platform() !== 'win32') return;
  const dir = lanhubDir();
  // In a .cmd file, % starts a variable: double it.
  const q = (s: string) => `"${s.replace(/%/g, '%%')}"`;
  const cli = path.join(context.extensionPath, 'out', 'cli.js');
  const text =
    [
      '@echo off',
      'rem LanHub: the chat in this cmd window. Written by the LanHub extension; changes are overwritten.',
      'setlocal',
      'set ELECTRON_RUN_AS_NODE=1',
      // All on one line, ending with exit /b: cmd reads a .cmd file line by line while it runs, so if
      // LanHub writes this file again (an update) while a window still runs it, cmd must not read on
      // from the new file (it would run half a line, like "'port' is not recognized").
      // An error: keep the message on the screen (when opened with a double-click the window would close).
      `${q(process.execPath)} ${q(cli)} --data ${q(dataDir)} --port ${port} %* & (if errorlevel 1 pause) & endlocal & exit /b`,
    ].join('\r\n') + '\r\n';
  const file = path.join(dir, 'lanhub.cmd');
  try {
    fs.mkdirSync(dir, { recursive: true });
    // vschat: the old name of the command (LAN Chess), so people used to it can still type it.
    const alias = '@echo off\r\ncall "%~dp0lanhub.cmd" %*\r\n';
    const old = path.join(dir, 'vschat.cmd');
    if (!fs.existsSync(old) || fs.readFileSync(old, 'utf8') !== alias) fs.writeFileSync(old, alias);
    // A standalone setup may have installed a newer app than this VS Code extension.
    // Keep its Electron-based command until the extension catches up.
    if (fs.existsSync(file)) {
      const existing = fs.readFileSync(file, 'utf8');
      const match = /^rem LANCHESS_STANDALONE_VERSION=(\d+\.\d+\.\d+)\s*$/im.exec(existing);
      if (match && compareVersion(match[1], String(JSON.parse(fs.readFileSync(path.join(context.extensionPath, 'package.json'), 'utf8')).version)) > 0) return;
    }
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text);
  } catch (e) {
    log(`could not write lanhub.cmd: ${(e as Error).message}`);
    return;
  }

  // VS Code's own terminals get it at once.
  if (!hasPathEntry(process.env.PATH, dir)) context.environmentVariableCollection.append('PATH', ';' + dir);
  else return; // already in the user's PATH

  // Every new cmd window: add the folder to the user's PATH (only this user, no admin needed). Keeps the
  // PATH's type (with %VARIABLES% not filled in), then tells Windows that it changed.
  const ps = `
$k = 'HKCU:\\Environment'; $d = '${dir.replace(/'/g, "''")}'
$item = Get-Item $k
$p = $item.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
if ((($p -split ';') | ForEach-Object { $_.TrimEnd('\\') }) -contains $d) { exit 0 }
$kind = 'ExpandString'; if ($item.GetValueNames() -contains 'Path') { $kind = $item.GetValueKind('Path') }
$new = if ($p) { $p.TrimEnd(';') + ';' + $d } else { $d }
New-ItemProperty -Path $k -Name Path -Value $new -PropertyType $kind -Force | Out-Null
[Environment]::SetEnvironmentVariable('LANCHESS_PATH_CHANGED', '1', 'User')
[Environment]::SetEnvironmentVariable('LANCHESS_PATH_CHANGED', $null, 'User')
`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, (err) => {
    if (err) log(`could not add lanhub to PATH: ${err.message}`);
  });
}

function compareVersion(a: string, b: string) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
