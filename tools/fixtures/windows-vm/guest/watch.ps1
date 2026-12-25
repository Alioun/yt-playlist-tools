# Reports every change of the input desktop and of Windows' own session lock flag, from the signed-in session.
param([string]$role)
$only = New-Object Threading.Mutex $false, "Global\vm-watch"
try { $only.WaitOne() | Out-Null } catch [Threading.AbandonedMutexException] {}
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @"
using System; using System.Collections.Generic; using System.Net; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class Watch {
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr h, int index, StringBuilder text, int size, out int needed);
  [DllImport("wtsapi32.dll")] static extern bool WTSQuerySessionInformationW(IntPtr server, int session, int info, out IntPtr buffer, out int size);
  [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr buffer);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  static string Desktop() {
    IntPtr h = OpenInputDesktop(0, false, 1);
    if (h == IntPtr.Zero) return "denied:" + Marshal.GetLastWin32Error();
    var name = new StringBuilder(256); int n;
    GetUserObjectInformationW(h, 2, name, 512, out n); CloseDesktop(h);
    return name.ToString();
  }
  // WTSINFOEX level 1: Level, padding, SessionId, SessionState, SessionFlags. Flag 0 is locked, 1 is unlocked.
  static int Flags() {
    IntPtr p; int size;
    if (!WTSQuerySessionInformationW(IntPtr.Zero, -1, 25, out p, out size)) return -1;
    int flags = Marshal.ReadInt32(p, 16); WTSFreeMemory(p); return flags;
  }
  static string Front() {
    uint id; GetWindowThreadProcessId(GetForegroundWindow(), out id);
    try { return id == 0 ? "none" : System.Diagnostics.Process.GetProcessById((int)id).ProcessName; } catch { return "unknown"; }
  }
  static long Now() { return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); }
  public static void Run(string url) {
    var pending = new Queue<string>(); string before = ""; long tick = Now(), sent = 0;
    while (true) {
      long now = Now();
      string state = "\"desktop\":\"" + Desktop() + "\",\"flags\":" + Flags() + ",\"front\":\"" + Front() + "\"";
      if (state != before || now - tick > 3000 || now - sent > 2000) {
        pending.Enqueue("{\"at\":" + now + ",\"gap\":" + (now - tick) + "," + state + "}"); before = state; sent = now;
      }
      tick = now;
      while (pending.Count > 0) {
        try {
          var request = (HttpWebRequest)WebRequest.Create(url);
          request.Method = "POST"; request.Timeout = 1000; request.Proxy = null;
          byte[] data = Encoding.UTF8.GetBytes(pending.Peek());
          using (var body = request.GetRequestStream()) body.Write(data, 0, data.Length);
          using (request.GetResponse()) { }
          pending.Dequeue();
        } catch { break; }
      }
      Thread.Sleep(50);
    }
  }
}
"@
[Watch]::Run("http://10.0.2.2:8080/watch")
