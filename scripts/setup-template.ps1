param([switch]$Uninstall, [switch]$RemoveData, [switch]$NoVSCode)
$ErrorActionPreference = 'Stop'
$Version = '@@VERSION@@'
$ExpectedHash = '@@SHA256@@'
$Payload = '@@PAYLOAD@@'
$InstallRoot = Join-Path $env:LOCALAPPDATA 'LanHub\app'
# Left by LAN Chess (the old name): taken away on install and uninstall. (Chats stay where they are.)
$OldInstall = Join-Path $env:LOCALAPPDATA 'LanChess'
$OldShortcut = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\LAN Chess (cmd).lnk'
$VersionDir = Join-Path $InstallRoot $Version
$BinDir = Join-Path $env:USERPROFILE '.lanchess\bin'
$DataDir = Join-Path $env:APPDATA 'LanChess'
$GlobalStore = Join-Path $env:APPDATA 'Code\User\globalStorage\turbosoft.vscode-chess'

# VS Code's command line (code.cmd), if VS Code is installed: the LanHub extension is installed there too.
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
# With VS Code, lanhub and the extension must use the same folder: the same chats, name and PIN.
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
# -- What the person sees: numbered steps and a progress line --
$script:StepNo = 0
$Steps = 6
$Clock = [Diagnostics.Stopwatch]::StartNew()
function Step([string]$Text) {
  $script:StepNo++
  Write-Host ''
  Write-Host "[$($script:StepNo)/$Steps] $Text" -ForegroundColor Cyan
}
function Ok([string]$Text = 'done') { Write-Host "    $Text" -ForegroundColor Green }
function Note([string]$Text) { Write-Host "    $Text" }
function Show-Bar([double]$Done, [double]$Total, [string]$Extra = '') {
  $pct = if ($Total -gt 0) { [Math]::Min(100, [int](100 * $Done / $Total)) } else { 0 }
  $fill = [int][Math]::Floor($pct / 5)
  $bar = ('#' * $fill) + ('-' * (20 - $fill))
  Write-Host ("`r    [{0}] {1,3}%  {2}      " -f $bar, $pct, $Extra) -NoNewline
}
function MB([double]$Bytes) { '{0:N1} MB' -f ($Bytes / 1MB) }

# Download with a progress line (Invoke-WebRequest's own progress bar makes big downloads very slow in
# Windows PowerShell 5.1). Writes to a .download file first, so a broken download is never used.
function Get-File([string]$Url, [string]$Out, [switch]$Quiet) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $req = [Net.HttpWebRequest]::Create($Url)
  $req.Timeout = 30000
  $req.ReadWriteTimeout = 60000
  $req.UserAgent = 'LanHub-Setup'
  $res = $req.GetResponse()
  $total = $res.ContentLength
  $in = $res.GetResponseStream()
  $tmp = "$Out.download"
  $fs = [IO.File]::Create($tmp)
  try {
    $buf = New-Object byte[] 262144
    $done = 0
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $shown = -1000
    while (($n = $in.Read($buf, 0, $buf.Length)) -gt 0) {
      $fs.Write($buf, 0, $n)
      $done += $n
      if (-not $Quiet -and $sw.ElapsedMilliseconds - $shown -ge 250) {
        $shown = $sw.ElapsedMilliseconds
        $speed = if ($sw.Elapsed.TotalSeconds -gt 0) { $done / $sw.Elapsed.TotalSeconds } else { 0 }
        $left = if ($speed -gt 0 -and $total -gt 0) { [int](($total - $done) / $speed) } else { 0 }
        Show-Bar $done $total ("{0} of {1}  {2}/s  about {3} s left" -f (MB $done), (MB $total), (MB $speed), $left)
      }
    }
    if (-not $Quiet) { Show-Bar $done $total ("{0} in {1} s" -f (MB $done), [int]$sw.Elapsed.TotalSeconds); Write-Host '' }
  } finally {
    $fs.Close()
    $in.Close()
    $res.Close()
  }
  Move-Item -LiteralPath $tmp -Destination $Out -Force
}

# Unzip with .NET (Expand-Archive in Windows PowerShell 5.1 is slow and breaks on big zips like Electron's,
# e.g. when antivirus holds a file). Unzips into a new folder first, so a broken try leaves nothing half done.
function Expand-Zip([string]$Zip, [string]$Dest) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $last = $null
  for ($try = 1; $try -le 3; $try++) {
    $tmp = "$Dest.part-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
    try {
      # File by file, with a progress line.
      $archive = [IO.Compression.ZipFile]::OpenRead($Zip)
      try {
        $entries = @($archive.Entries | Where-Object { $_.Name })
        $total = ($entries | Measure-Object -Property Length -Sum).Sum
        $done = 0
        $sw = [Diagnostics.Stopwatch]::StartNew()
        $shown = -1000
        foreach ($e in $entries) {
          $target = Join-Path $tmp ($e.FullName -replace '/', '\')
          New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
          [IO.Compression.ZipFileExtensions]::ExtractToFile($e, $target, $true)
          $done += $e.Length
          if ($sw.ElapsedMilliseconds - $shown -ge 200) {
            $shown = $sw.ElapsedMilliseconds
            Show-Bar $done $total ("{0} of {1} files" -f ([array]::IndexOf($entries, $e) + 1), $entries.Count)
          }
        }
        Show-Bar $total $total ("{0} files" -f $entries.Count)
        Write-Host ''
      } finally { $archive.Dispose() }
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
      if ($locked.Count) { throw "In use: $($locked -join ', '). Close VS Code and every lanhub window, then run the setup again." }
      return
    } catch {
      $last = $_.Exception.Message
      Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
      if ($try -lt 3) {
        Write-Host ''
        Note "could not unpack ($last). Trying again..."
      }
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
  $v = "@echo off`r`nrem LANCHESS_STANDALONE_VERSION=$Version`r`nsetlocal`r`nset ELECTRON_RUN_AS_NODE=1`r`n`"$electron`" `"$cli`" --data `"$data`" --port 47800 %* & (if errorlevel 1 pause) & endlocal & exit /b`r`n"
  [IO.File]::WriteAllText((Join-Path $BinDir 'lanhub.cmd'), $v, [Text.Encoding]::ASCII)
  # vschat: the old name of the command, so people used to it can still type it.
  $l = "@echo off`r`ncall `"%~dp0lanhub.cmd`" %*`r`n"
  [IO.File]::WriteAllText((Join-Path $BinDir 'vschat.cmd'), $l, [Text.Encoding]::ASCII)
  Remove-Item -LiteralPath (Join-Path $BinDir 'lanchess.cmd') -Force -ErrorAction SilentlyContinue
}

if ($Uninstall) {
  Remove-Item -LiteralPath $InstallRoot -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\LanHub (cmd).lnk') -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $BinDir 'lanhub.cmd') -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $BinDir 'lanchess.cmd') -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $BinDir 'vschat.cmd') -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $OldInstall -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $OldShortcut -Force -ErrorAction SilentlyContinue
  Update-UserPath $false
  if ($Code) {
    $ErrorActionPreference = 'Continue'
    & $Code --uninstall-extension turbosoft.vscode-chess 2>&1 | Out-Null
    $ok = $LASTEXITCODE -eq 0
    $ErrorActionPreference = 'Stop'
    if ($ok) { Write-Host 'The LanHub extension was removed from VS Code.' }
  }
  if ($RemoveData) { Remove-Item -LiteralPath $DataDir -Recurse -Force -ErrorAction SilentlyContinue }
  Write-Host 'LanHub was uninstalled.'
  if (-not $RemoveData) { Write-Host "Chats and settings were kept in $DataDir" }
  exit 0
}

try {
Write-Host ''
Write-Host "LanHub setup $Version" -ForegroundColor White
Write-Host "  app:   $VersionDir"
Write-Host "  chats: $DataDir"
if ($Code) { Write-Host "  VS Code found: the extension is installed too" }

Step 'Checking the setup file'
try { Unblock-File -LiteralPath $MyInvocation.MyCommand.Path -ErrorAction SilentlyContinue } catch { }
$bytes = [Convert]::FromBase64String($Payload)
$sha = [Security.Cryptography.SHA256]::Create()
$actualHash = ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
if ($actualHash -ne $ExpectedHash) { throw 'The setup file failed its SHA-256 check (damaged copy?). Get the file again.' }
Ok "the file is complete ($(MB $bytes.Length))"

Step "Unpacking LanHub $Version"
New-Item -ItemType Directory -Force -Path $InstallRoot | Out-Null
$payloadZip = Join-Path $env:TEMP ('lanchess-' + [Guid]::NewGuid().ToString('N') + '.zip')
[IO.File]::WriteAllBytes($payloadZip, $bytes)
Expand-Zip $payloadZip $VersionDir
Remove-Item -LiteralPath $payloadZip -Force
Ok

# Complete only with the locales too (a broken unzip can leave electron.exe without them).
$electronReady = (Test-Path (Join-Path $ElectronDir 'electron.exe')) -and (Test-Path (Join-Path $ElectronDir 'locales\en-US.pak'))
if ($electronReady) {
  Step 'Electron (the player and windows)'
  Ok 'already here, no download needed'
  Step 'Unpacking Electron'
  Ok 'already unpacked'
} else {
  Step "Downloading Electron $ElectronVersion (the player and windows, about 160 MB, one time)"
  $arch = if ([Environment]::Is64BitOperatingSystem) { 'x64' } else { 'ia32' }
  $asset = "electron-v$ElectronVersion-win32-$arch.zip"
  $base = "https://github.com/electron/electron/releases/download/v$ElectronVersion"
  $cache = Join-Path $DataDir "electron\downloads\$asset"
  New-Item -ItemType Directory -Force -Path (Split-Path $cache) | Out-Null
  Get-File "$base/SHASUMS256.txt" ($cache + '.sums') -Quiet
  $line = Get-Content ($cache + '.sums') | Where-Object { $_ -match ('^[a-f0-9]{64}\s+\*?' + [regex]::Escape($asset) + '$') } | Select-Object -First 1
  if (-not $line) { throw 'Electron checksum was not published for this build.' }
  $expectedElectron = ($line -split '\s+')[0]
  $haveGood = (Test-Path $cache) -and ((Get-FileHash -LiteralPath $cache -Algorithm SHA256).Hash.ToLowerInvariant() -eq $expectedElectron)
  if ($haveGood) {
    Ok 'already downloaded before'
  } else {
    Get-File "$base/$asset" $cache
    Note 'checking the download...'
    if ((Get-FileHash -LiteralPath $cache -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expectedElectron) { Remove-Item $cache -Force; throw 'Electron download failed its SHA-256 check. Run the setup again.' }
    Ok 'downloaded and checked'
  }
  Step 'Unpacking Electron'
  # A broken earlier try may have left half a folder: missing files are filled in.
  Expand-Zip $cache $ElectronDir
  Ok
}

Step 'Adding the lanhub command'
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
Write-Commands
Update-UserPath $true
Note "lanhub (and the old name vschat) in $BinDir (added to your PATH)"
Remove-Item -LiteralPath $OldInstall -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $OldShortcut -Force -ErrorAction SilentlyContinue
$shortcutDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
New-Item -ItemType Directory -Force -Path $shortcutDir | Out-Null
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $shortcutDir 'LanHub (cmd).lnk'))
$shortcut.TargetPath = Join-Path $BinDir 'lanhub.cmd'
$shortcut.WorkingDirectory = $env:USERPROFILE
$shortcut.Save()
Note 'Start menu: LanHub (cmd)'
$firewallNote = $null
try {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    # TCP 47800: chatting. UDP 47801: finding people on the network.
    New-NetFirewallRule -DisplayName 'LanHub (chat, TCP 47800)' -Direction Inbound -Protocol TCP -LocalPort 47800 -Profile Private -Action Allow -ErrorAction SilentlyContinue | Out-Null
    New-NetFirewallRule -DisplayName 'LanHub (find people, UDP 47801)' -Direction Inbound -Protocol UDP -LocalPort 47801 -Profile Private -Action Allow -ErrorAction SilentlyContinue | Out-Null
    Note 'firewall: allowed on Private networks'
  } else { $firewallNote = 'The first time you type lanhub, Windows may ask about the firewall: allow Private networks, or others cannot find you.' }
} catch { $firewallNote = 'Windows Firewall could not be configured. Allow LanHub on Private networks to chat.' }
Ok

# VS Code: install the same LanHub as an extension (chat panel, Zone, Media, sharing).
Step 'VS Code extension'
$vsix = Join-Path $VersionDir 'extension.vsix'
$reload = $false
if ($Code -and (Test-Path -LiteralPath $vsix)) {
  Note 'installing LanHub in VS Code (10-20 seconds)...'
  # VS Code prints warnings on stderr; in Windows PowerShell 5.1 that must not stop the setup.
  $ErrorActionPreference = 'Continue'
  $out = & $Code --install-extension $vsix --force 2>&1
  $ok = $LASTEXITCODE -eq 0
  $ErrorActionPreference = 'Stop'
  if ($ok) {
    Ok 'installed in VS Code'
    $reload = $true
  } else {
    Note "could not install it ($($out | Select-Object -Last 1)). lanhub works anyway."
    Note "to try by hand: code --install-extension `"$vsix`" --force"
  }
} elseif ($NoVSCode) {
  Note 'skipped (-NoVSCode)'
} else {
  Note 'VS Code was not found: only lanhub was installed. Run this setup again after installing VS Code to add it.'
}

Write-Host ''
Write-Host "LanHub $Version is installed (took $([int]$Clock.Elapsed.TotalSeconds) s)." -ForegroundColor Green
Write-Host 'Next:'
if ($reload) { Write-Host '  - If VS Code is open: Ctrl+Shift+P > Reload Window' }
Write-Host '  - Open a NEW cmd window and type: lanhub'
if ($firewallNote) { Write-Host "  - $firewallNote" }
} catch {
  Write-Host ''
  Write-Host ''
  Write-Host "Setup stopped: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Nothing is broken. Fix the problem above (or check the internet), then run the same setup again.'
  exit 1
}
