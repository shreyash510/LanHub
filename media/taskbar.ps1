# LAN Chess taskbar helper (Windows only).
# Flashes the VS Code taskbar button and shows a red count on its icon.
# Reads one command per line from stdin: "flash", "badge <n>" (0 = remove).
param([int]$StartPid, [string]$Hint = '')

$ErrorActionPreference = 'Stop'

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Text;

public static class LanChessTaskbar {
  [StructLayout(LayoutKind.Sequential)]
  struct FLASHWINFO { public uint cbSize; public IntPtr hwnd; public uint dwFlags; public uint uCount; public uint dwTimeout; }
  [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FLASHWINFO pwfi);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);

  [ComImport, Guid("ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ITaskbarList3 {
    void HrInit(); void AddTab(IntPtr h); void DeleteTab(IntPtr h); void ActivateTab(IntPtr h); void SetActiveAlt(IntPtr h);
    void MarkFullscreenWindow(IntPtr h, [MarshalAs(UnmanagedType.Bool)] bool f);
    void SetProgressValue(IntPtr h, ulong done, ulong total); void SetProgressState(IntPtr h, int flags);
    void RegisterTab(IntPtr tab, IntPtr main); void UnregisterTab(IntPtr tab); void SetTabOrder(IntPtr tab, IntPtr before);
    void SetTabActive(IntPtr tab, IntPtr main, uint reserved);
    void ThumbBarAddButtons(IntPtr h, uint n, IntPtr b); void ThumbBarUpdateButtons(IntPtr h, uint n, IntPtr b);
    void ThumbBarSetImageList(IntPtr h, IntPtr list);
    void SetOverlayIcon(IntPtr h, IntPtr icon, [MarshalAs(UnmanagedType.LPWStr)] string description);
    void SetThumbnailTooltip(IntPtr h, [MarshalAs(UnmanagedType.LPWStr)] string tip); void SetThumbnailClip(IntPtr h, IntPtr clip);
  }
  [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090"), ClassInterface(ClassInterfaceType.None)]
  class TaskbarList {}
  static ITaskbarList3 bar;

  public static string Title(IntPtr h) {
    var sb = new StringBuilder(512);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }

  /** Visible windows with a title that belong to this process. */
  public static List<IntPtr> Windows(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => {
      uint p;
      GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h) && Title(h).Length > 0) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }

  /** Flash the taskbar button until the window comes to the front. */
  public static void Flash(IntPtr h) {
    var f = new FLASHWINFO();
    f.cbSize = (uint)Marshal.SizeOf(f);
    f.hwnd = h;
    f.dwFlags = 2 | 12; // FLASHW_TRAY | FLASHW_TIMERNOFG
    f.uCount = 0;
    f.dwTimeout = 0;
    FlashWindowEx(ref f);
  }

  /** Red circle with the count on the taskbar icon (0 = remove). */
  public static void Badge(IntPtr h, int n) {
    if (bar == null) { bar = (ITaskbarList3)new TaskbarList(); bar.HrInit(); }
    if (n <= 0) { bar.SetOverlayIcon(h, IntPtr.Zero, ""); return; }
    string text = n > 9 ? "9+" : n.ToString();
    using (var bmp = new Bitmap(32, 32))
    using (var g = Graphics.FromImage(bmp)) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
      g.Clear(Color.Transparent);
      using (var red = new SolidBrush(Color.FromArgb(229, 57, 53))) g.FillEllipse(red, 0, 0, 31, 31);
      using (var font = new Font("Segoe UI", text.Length > 1 ? 13f : 17f, FontStyle.Bold, GraphicsUnit.Pixel))
      using (var white = new SolidBrush(Color.White)) {
        var fmt = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
        g.DrawString(text, font, white, new RectangleF(0, 1, 32, 32), fmt);
      }
      IntPtr icon = bmp.GetHicon();
      bar.SetOverlayIcon(h, icon, n + " new messages");
      DestroyIcon(icon);
    }
  }
}
"@

# The main VS Code process is the top-most Code.exe above the extension host.
function Find-MainPid([int]$id) {
  $main = 0
  $seen = @{}
  while ($id -gt 0 -and -not $seen.ContainsKey($id)) {
    $seen[$id] = $true
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
    if (-not $p) { break }
    if ($p.Name -match '^Code( - Insiders)?\.exe$|^VSCodium\.exe$|^Cursor\.exe$') { $main = $id }
    $id = [int]$p.ParentProcessId
  }
  return $main
}

$mainPid = Find-MainPid $StartPid

# This VS Code window: the one whose title has the folder name, else the first one.
function Get-Window {
  if ($mainPid -le 0) { return [IntPtr]::Zero }
  $wins = [LanChessTaskbar]::Windows([uint32]$mainPid)
  if ($wins.Count -eq 0) { return [IntPtr]::Zero }
  if ($Hint) {
    foreach ($w in $wins) { if ([LanChessTaskbar]::Title($w).Contains($Hint)) { return $w } }
  }
  return $wins[0]
}

[Console]::Out.WriteLine("ready $mainPid")
[Console]::Out.Flush()

while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $h = Get-Window
    if ($h -eq [IntPtr]::Zero) { continue }
    if ($line -eq 'flash') { [LanChessTaskbar]::Flash($h) }
    elseif ($line -match '^badge (\d+)$') { [LanChessTaskbar]::Badge($h, [int]$Matches[1]) }
  } catch {
    [Console]::Error.WriteLine($_.Exception.Message)
  }
}
