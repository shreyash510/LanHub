# LAN Chess screen sharing: remote control helper.
# Started by the sharer's window (media/share/main.js) ONLY after the sharer clicked "Allow",
# and stopped when they take control back or stop sharing.
# Reads one command per line from the sharer's window and does it with the Windows SendInput API:
#   m <x> <y>      move the mouse to a screen point (real pixels)
#   d <b> / u <b>  mouse button down / up (0 left, 1 middle, 2 right)
#   w <delta>      mouse wheel (120 = one notch up)
#   k <vk> <1|0>   key down / up (Windows key code)
#   x              let go of every key and button still held
# It ends when its input closes.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;

public static class LanChessInput {
  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT { public uint type; public InputUnion u; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);

  static readonly HashSet<int> keys = new HashSet<int>();
  static readonly HashSet<int> buttons = new HashSet<int>();
  static readonly uint[] Down = { 0x0002, 0x0020, 0x0008 };
  static readonly uint[] Up = { 0x0004, 0x0040, 0x0010 };
  static readonly HashSet<int> Extended = new HashSet<int> { 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0x6F, 0x90, 0xA3, 0xA5 };

  static void Send(INPUT i) { SendInput(1, new[] { i }, Marshal.SizeOf(typeof(INPUT))); }

  static void Mouse(uint flags, int data, int dx, int dy) {
    var i = new INPUT { type = 0 };
    i.u.mi = new MOUSEINPUT { dx = dx, dy = dy, mouseData = unchecked((uint)data), dwFlags = flags };
    Send(i);
  }

  static void Key(int vk, bool down) {
    var i = new INPUT { type = 1 };
    uint flags = (down ? 0u : 2u) | (Extended.Contains(vk) ? 1u : 0u);
    i.u.ki = new KEYBDINPUT { wVk = (ushort)vk, wScan = (ushort)MapVirtualKey((uint)vk, 0), dwFlags = flags };
    Send(i);
    if (down) keys.Add(vk); else keys.Remove(vk);
  }

  static void Move(int x, int y) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    if (vw < 2 || vh < 2) return;
    int dx = (int)Math.Round((x - vx) * 65535.0 / (vw - 1));
    int dy = (int)Math.Round((y - vy) * 65535.0 / (vh - 1));
    Mouse(0x0001 | 0x8000 | 0x4000, 0, dx, dy); // move, absolute, whole desktop
  }

  static void LetGo() {
    foreach (var k in new List<int>(keys)) Key(k, false);
    foreach (var b in new List<int>(buttons)) Mouse(Up[b], 0, 0, 0);
    buttons.Clear();
  }

  static int N(string s) { return int.Parse(s, NumberStyles.Integer, CultureInfo.InvariantCulture); }

  public static void Run() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { try { SetProcessDPIAware(); } catch { } }
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      var p = line.Split(' ');
      try {
        switch (p[0]) {
          case "m": Move(N(p[1]), N(p[2])); break;
          case "d": { int b = N(p[1]); if (b >= 0 && b <= 2) { Mouse(Down[b], 0, 0, 0); buttons.Add(b); } break; }
          case "u": { int b = N(p[1]); if (b >= 0 && b <= 2) { Mouse(Up[b], 0, 0, 0); buttons.Remove(b); } break; }
          case "w": { int d = N(p[1]); if (d != 0 && Math.Abs(d) <= 2400) Mouse(0x0800, d, 0, 0); break; }
          case "k": { int vk = N(p[1]); if (vk > 0 && vk < 255) Key(vk, p[2] == "1"); break; }
          case "x": LetGo(); break;
        }
      } catch { }
    }
    LetGo();
  }
}
'@
[LanChessInput]::Run()
