import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

/** Where vschat.cmd is put (added to the user's PATH once). */
export const vschatDir = () => path.join(os.homedir(), '.lanchess', 'bin');

/**
 * Makes the "vschat" command: vschat.cmd runs VS Code's own Code.exe as Node with out/cli.js,
 * so nothing else needs to be installed. Written again on every start, so it always points to
 * the LAN Chess version that is installed now. Windows only.
 */
export function installVschat(context: vscode.ExtensionContext, dataDir: string, port: number, log: (s: string) => void) {
  if (os.platform() !== 'win32') return;
  const dir = vschatDir();
  // In a .cmd file, % starts a variable: double it.
  const q = (s: string) => `"${s.replace(/%/g, '%%')}"`;
  const cli = path.join(context.extensionPath, 'out', 'cli.js');
  const text =
    [
      '@echo off',
      'rem LAN Chess: the chat in this cmd window. Written by the LAN Chess extension; changes are overwritten.',
      'setlocal',
      'set ELECTRON_RUN_AS_NODE=1',
      `${q(process.execPath)} ${q(cli)} --data ${q(dataDir)} --port ${port} %*`,
      // An error: keep the message on the screen (when opened with a double-click the window would close).
      'if errorlevel 1 pause',
      'endlocal',
    ].join('\r\n') + '\r\n';
  const file = path.join(dir, 'vschat.cmd');
  try {
    fs.mkdirSync(dir, { recursive: true });
    // A standalone setup may have installed a newer app than this VS Code extension.
    // Keep its Electron-based command until the extension catches up.
    if (fs.existsSync(file)) {
      const existing = fs.readFileSync(file, 'utf8');
      const match = /^rem LANCHESS_STANDALONE_VERSION=(\d+\.\d+\.\d+)\s*$/im.exec(existing);
      if (match && compareVersion(match[1], String(JSON.parse(fs.readFileSync(path.join(context.extensionPath, 'package.json'), 'utf8')).version)) > 0) return;
    }
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text);
  } catch (e) {
    log(`could not write vschat.cmd: ${(e as Error).message}`);
    return;
  }

  // VS Code's own terminals get it at once.
  const inPath = (p = '') => p.toLowerCase().split(';').some((x) => x.replace(/\\+$/, '') === dir.toLowerCase());
  if (!inPath(process.env.PATH)) context.environmentVariableCollection.append('PATH', ';' + dir);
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
    if (err) log(`could not add vschat to PATH: ${err.message}`);
  });
}

function compareVersion(a: string, b: string) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
