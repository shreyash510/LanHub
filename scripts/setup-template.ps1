param([switch]$Uninstall, [switch]$RemoveData, [switch]$NoVSCode)
$ErrorActionPreference = 'Stop'
$Version = '@@VERSION@@'
$ExpectedHash = '@@SHA256@@'
$Payload = '@@PAYLOAD@@'
$InstallRoot = Join-Path $env:LOCALAPPDATA 'LanChess\app'
$VersionDir = Join-Path $InstallRoot $Version
$BinDir = Join-Path $env:USERPROFILE '.lanchess\bin'
$DataDir = Join-Path $env:APPDATA 'LanChess'
$GlobalStore = Join-Path $env:APPDATA 'Code\User\globalStorage\turbosoft.vscode-chess'

# VS Code's command line (code.cmd), if VS Code is installed: the LAN Chess extension is installed there too.
function Find-VSCode {
  $c = Get-Command code.cmd -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  foreach ($p in @(
      (Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\bin\code.cmd'),
      (Join-Path $env:ProgramFiles 'Microsoft VS Code\bin\code.cmd'),
      (Join-Path ${env:ProgramFiles(x86)} 'Microsoft VS Code\bin\code.cmd'))) {
    if ($p -and (Test-Path -LiteralPath $p)) { return $p }
  }
  return $null
}
$Code = if ($NoVSCode) { $null } else { Find-VSCode }
# With VS Code, vschat and the extension must use the same folder: the same chats, name and PIN.
if ($Code -or (Test-Path $GlobalStore)) { $DataDir = $GlobalStore }
$ElectronVersion = '45.5.0'
$ElectronArch = if ([Environment]::Is64BitOperatingSystem) { 'x64' } else { 'ia32' }
$ElectronDir = Join-Path $DataDir "electron\electron-v45.5.0-win32-$ElectronArch"

function Send-EnvironmentChange {
  Add-Type -Namespace Native -Name Env -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Auto, SetLastError=true)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);'
  $r = [UIntPtr]::Zero
  [void][Native.Env]::SendMessageTimeout([IntPtr]0xffff, 0x001A, [UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$r)
}
function Update-UserPath([bool]$Add) {
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
  if (-not $key) { $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment') }
  $old = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $parts = @($old -split ';' | Where-Object { $_ -and $_.TrimEnd('\') -ine $BinDir.TrimEnd('\') })
  if ($Add) { $parts += $BinDir }
  $key.SetValue('Path', ($parts -join ';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
  $key.Close()
  Send-EnvironmentChange
}
# Unzip with .NET (Expand-Archive in Windows PowerShell 5.1 is slow and breaks on big zips like Electron's,
# e.g. when antivirus holds a file). Unzips into a new folder first, so a broken try leaves nothing half done.
function Expand-Zip([string]$Zip, [string]$Dest) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $last = $null
  for ($try = 1; $try -le 3; $try++) {
    $tmp = "$Dest.part-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
    try {
      [IO.Compression.ZipFile]::ExtractToDirectory($Zip, $tmp)
      if (-not (Test-Path -LiteralPath $Dest)) {
        Move-Item -LiteralPath $tmp -Destination $Dest
        return
      }
      # The folder is there already (an update, or half of a broken try). A file in it may be held open
      # (VS Code keeps .asar files open), so don't delete the folder: write the files that are missing or
      # different, and leave the ones that are already right.
      $locked = @()
      foreach ($f in Get-ChildItem -LiteralPath $tmp -Recurse -File) {
        $target = Join-Path $Dest $f.FullName.Substring($tmp.Length + 1)
        $have = Get-Item -LiteralPath $target -ErrorAction SilentlyContinue
        if ($have -and $have.Length -eq $f.Length -and
            (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash) { continue }
        try {
          New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
          Copy-Item -LiteralPath $f.FullName -Destination $target -Force
        } catch { $locked += $f.Name }
      }
      Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
      if ($locked.Count) { throw "In use: $($locked -join ', '). Close VS Code and every vschat window, then run the setup again." }
      return
    } catch {
      $last = $_.Exception.Message
      Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
      Start-Sleep -Seconds (2 * $try)
    }
  }
  throw "Could not unpack $(Split-Path $Zip -Leaf): $last"
}
function Write-Commands {
  New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
  $electron = Join-Path $ElectronDir 'electron.exe'
  $cli = Join-Path $VersionDir 'out\cli.js'
  $data = $DataDir
  $v = "@echo off`r`nrem LANCHESS_STANDALONE_VERSION=$Version`r`nsetlocal`r`nset ELECTRON_RUN_AS_NODE=1`r`n`"$electron`" `"$cli`" --data `"$data`" --port 47800 %*`r`nif errorlevel 1 pause`r`nendlocal`r`n"
  [IO.File]::WriteAllText((Join-Path $BinDir 'vschat.cmd'), $v, [Text.Encoding]::ASCII)
  $l = "@echo off`r`ncall `"%~dp0vschat.cmd`" %*`r`n"
  [IO.File]::WriteAllText((Join-Path $BinDir 'lanchess.cmd'), $l, [Text.Encoding]::ASCII)
}

if ($Uninstall) {
  Remove-Item -LiteralPath $InstallRoot -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\LAN Chess (cmd).lnk') -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $BinDir 'vschat.cmd') -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $BinDir 'lanchess.cmd') -Force -ErrorAction SilentlyContinue
  Update-UserPath $false
  if ($Code) {
    $ErrorActionPreference = 'Continue'
    & $Code --uninstall-extension turbosoft.vscode-chess 2>&1 | Out-Null
    $ok = $LASTEXITCODE -eq 0
    $ErrorActionPreference = 'Stop'
    if ($ok) { Write-Host 'The LAN Chess extension was removed from VS Code.' }
  }
  if ($RemoveData) { Remove-Item -LiteralPath $DataDir -Recurse -Force -ErrorAction SilentlyContinue }
  Write-Host 'LAN Chess was uninstalled.'
  if (-not $RemoveData) { Write-Host "Chats and settings were kept in $DataDir" }
  exit 0
}

try { Unblock-File -LiteralPath $MyInvocation.MyCommand.Path -ErrorAction SilentlyContinue } catch { }
$bytes = [Convert]::FromBase64String($Payload)
$sha = [Security.Cryptography.SHA256]::Create()
$actualHash = ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
if ($actualHash -ne $ExpectedHash) { throw 'The setup file failed its SHA-256 check.' }
New-Item -ItemType Directory -Force -Path $VersionDir | Out-Null
$payloadZip = Join-Path $env:TEMP ('lanchess-' + [Guid]::NewGuid().ToString('N') + '.zip')
[IO.File]::WriteAllBytes($payloadZip, $bytes)
Write-Progress -Activity 'Installing LAN Chess' -Status 'Unpacking application' -PercentComplete 15
Expand-Zip $payloadZip $VersionDir
Remove-Item -LiteralPath $payloadZip -Force

# Complete only with the locales too (a broken unzip can leave electron.exe without them).
if (-not ((Test-Path (Join-Path $ElectronDir 'electron.exe')) -and (Test-Path (Join-Path $ElectronDir 'locales\en-US.pak')))) {
  $arch = if ([Environment]::Is64BitOperatingSystem) { 'x64' } else { 'ia32' }
  $asset = "electron-v$ElectronVersion-win32-$arch.zip"
  $base = "https://github.com/electron/electron/releases/download/v$ElectronVersion"
  $cache = Join-Path $DataDir "electron\downloads\$asset"
  New-Item -ItemType Directory -Force -Path (Split-Path $cache) | Out-Null
  if (-not (Test-Path $cache)) {
    Write-Progress -Activity 'Installing LAN Chess' -Status 'Downloading Electron checksums' -PercentComplete 30
    Invoke-WebRequest -Uri "$base/SHASUMS256.txt" -OutFile ($cache + '.sums') -UseBasicParsing -TimeoutSec 300
    $line = Get-Content ($cache + '.sums') | Where-Object { $_ -match ('^[a-f0-9]{64}\s+\*?' + [regex]::Escape($asset) + '$') } | Select-Object -First 1
    if (-not $line) { throw 'Electron checksum was not published for this build.' }
    $expectedElectron = ($line -split '\s+')[0]
    Write-Progress -Activity 'Installing LAN Chess' -Status 'Downloading Electron' -PercentComplete 50
    Invoke-WebRequest -Uri "$base/$asset" -OutFile $cache -UseBasicParsing -TimeoutSec 300
  } else {
    Invoke-WebRequest -Uri "$base/SHASUMS256.txt" -OutFile ($cache + '.sums') -UseBasicParsing -TimeoutSec 300
    $line = Get-Content ($cache + '.sums') | Where-Object { $_ -match ('^[a-f0-9]{64}\s+\*?' + [regex]::Escape($asset) + '$') } | Select-Object -First 1
    if (-not $line) { throw 'Electron checksum was not published for this build.' }
    $expectedElectron = ($line -split '\s+')[0]
  }
  if ((Get-FileHash -LiteralPath $cache -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expectedElectron) { Remove-Item $cache -Force; throw 'Electron download failed its SHA-256 check.' }
  Write-Progress -Activity 'Installing LAN Chess' -Status 'Unpacking Electron' -PercentComplete 80
  # A broken earlier try may have left half a folder (without electron.exe): it is replaced.
  Expand-Zip $cache $ElectronDir
}

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
Write-Commands
Update-UserPath $true
$shortcutDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
New-Item -ItemType Directory -Force -Path $shortcutDir | Out-Null
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $shortcutDir 'LAN Chess (cmd).lnk'))
$shortcut.TargetPath = Join-Path $BinDir 'vschat.cmd'
$shortcut.WorkingDirectory = $env:USERPROFILE
$shortcut.Save()
try {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    # TCP 47800: chatting. UDP 47801: finding people on the network.
    New-NetFirewallRule -DisplayName 'LAN Chess (chat, TCP 47800)' -Direction Inbound -Protocol TCP -LocalPort 47800 -Profile Private -Action Allow -ErrorAction SilentlyContinue | Out-Null
    New-NetFirewallRule -DisplayName 'LAN Chess (find people, UDP 47801)' -Direction Inbound -Protocol UDP -LocalPort 47801 -Profile Private -Action Allow -ErrorAction SilentlyContinue | Out-Null
  } else { Write-Host 'The first time you type vschat, Windows may ask about the firewall: allow Private networks, or others cannot find you.' }
} catch { Write-Host 'Windows Firewall could not be configured. Allow LAN Chess on Private networks to chat.' }
Write-Progress -Activity 'Installing LAN Chess' -Completed

# VS Code: install the same LAN Chess as an extension (chat panel, Zone, Media, sharing).
$vsix = Join-Path $VersionDir 'extension.vsix'
if ($Code -and (Test-Path -LiteralPath $vsix)) {
  Write-Host 'Installing the LAN Chess extension in VS Code...'
  # VS Code prints warnings on stderr; in Windows PowerShell 5.1 that must not stop the setup.
  $ErrorActionPreference = 'Continue'
  $out = & $Code --install-extension $vsix --force 2>&1
  $ok = $LASTEXITCODE -eq 0
  $ErrorActionPreference = 'Stop'
  if ($ok) {
    Write-Host 'LAN Chess is installed in VS Code. If VS Code is open: Ctrl+Shift+P > Reload Window.'
  } else {
    Write-Host "Could not install the VS Code extension ($($out | Select-Object -Last 1)). vschat works anyway."
    Write-Host "To try by hand: code --install-extension `"$vsix`" --force"
  }
} elseif ($NoVSCode) {
  Write-Host 'VS Code extension skipped (-NoVSCode).'
} else {
  Write-Host 'VS Code was not found, so only vschat was installed. Run this setup again after installing VS Code to add the extension.'
}
Write-Host 'Open a new cmd window and type vschat'
