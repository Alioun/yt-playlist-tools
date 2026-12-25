# Reports whether this Windows session can lock, unlock, sleep and resume. It tests the machine, not Perchling.
param([switch]$Sleep)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Session {
  [DllImport("user32.dll", SetLastError = true)] public static extern bool LockWorkStation();
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool GetUserObjectInformationW(IntPtr handle, int index, StringBuilder value, int length, out int needed);
  [DllImport("wtsapi32.dll", SetLastError = true)] static extern bool WTSQuerySessionInformationW(IntPtr server, int session, int info, out IntPtr buffer, out int bytes);
  [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr buffer);
  [DllImport("kernel32.dll")] public static extern int WTSGetActiveConsoleSessionId();
  [DllImport("powrprof.dll", SetLastError = true)] public static extern bool SetSuspendState(bool hibernate, bool force, bool disableWake);

  static string Name(IntPtr handle) {
    var text = new StringBuilder(256);
    int needed;
    return GetUserObjectInformationW(handle, 2, text, 512, out needed) ? text.ToString() : "error " + Marshal.GetLastWin32Error();
  }
  public static string Station() { return Name(GetProcessWindowStation()); }
  public static string InputDesktop() {
    IntPtr desktop = OpenInputDesktop(0, false, 1);
    if (desktop == IntPtr.Zero) return "error " + Marshal.GetLastWin32Error();
    string name = Name(desktop);
    CloseDesktop(desktop);
    return name;
  }
  // WTSSessionInfoEx is 25. Its flags read 0 for locked, 1 for unlocked and -1 for unknown.
  public static string Lock(int session) {
    IntPtr buffer; int bytes;
    if (!WTSQuerySessionInformationW(IntPtr.Zero, session, 25, out buffer, out bytes)) return "error " + Marshal.GetLastWin32Error();
    int state = Marshal.ReadInt32(buffer, 12), flags = Marshal.ReadInt32(buffer, 16);
    WTSFreeMemory(buffer);
    return "state " + state + ", flags " + flags;
  }
}
'@

function Show-Session($label) {
  $id = (Get-Process -Id $PID).SessionId
  $logon = @(Get-Process LogonUI -ErrorAction SilentlyContinue | ForEach-Object SessionId) -join ','
  Write-Output "$label | session $id | console $([Session]::WTSGetActiveConsoleSessionId()) | station $([Session]::Station()) | input desktop $([Session]::InputDesktop()) | $([Session]::Lock($id)) | LogonUI sessions [$logon]"
}

if ($Sleep) {
  powercfg /a
  $before = Get-Date
  $ok = [Session]::SetSuspendState($false, $false, $false)
  $failure = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
  Write-Output "SetSuspendState returned $ok, last error $failure, after $([int]((Get-Date) - $before).TotalMilliseconds) ms"
  Start-Sleep -Seconds 5
  $events = Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power'; Id = 42, 107, 506, 507; StartTime = $before } -ErrorAction SilentlyContinue
  Write-Output "Sleep and resume events since the call: $(@($events).Count)"
  exit 0
}

# Windows records event 4800 for a lock and 4801 for an unlock once this audit is on.
auditpol /set /subcategory:"Other Logon/Logoff Events" /success:enable | Out-Null
$start = Get-Date
query session
Show-Session 'before'
$ok = [Session]::LockWorkStation()
$failure = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
Write-Output "LockWorkStation returned $ok, last error $failure"
foreach ($second in 1, 2, 5, 10) {
  Start-Sleep -Seconds $second
  Show-Session "after waiting $second s more"
}

# Only the system account can reconnect a session without its password. This is not a person signing back in.
function Invoke-AsSystem($label, $arguments) {
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c $arguments > C:\Windows\Temp\probe.txt 2>&1"
  Register-ScheduledTask -TaskName 'session-probe' -Action $action -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
  Start-ScheduledTask -TaskName 'session-probe'
  Start-Sleep -Seconds 4
  $result = (Get-ScheduledTaskInfo -TaskName 'session-probe').LastTaskResult
  Write-Output "$label | exit $result | $(Get-Content C:\Windows\Temp\probe.txt -Raw)"
  Unregister-ScheduledTask -TaskName 'session-probe' -Confirm:$false
}

$id = (Get-Process -Id $PID).SessionId
Invoke-AsSystem 'tscon to the console' "tscon $id /dest:console"
Show-Session 'after tscon'
if ([Session]::Lock($id) -notmatch 'flags 1$') {
  Invoke-AsSystem 'tsdiscon' "tsdiscon $id"
  Show-Session 'after tsdiscon'
  Invoke-AsSystem 'tscon after tsdiscon' "tscon $id /dest:console"
  Show-Session 'after tsdiscon and tscon'
}
query session
Get-WinEvent -FilterHashtable @{ LogName = 'Security'; Id = 4800, 4801, 4778, 4779; StartTime = $start } -ErrorAction SilentlyContinue |
  Sort-Object TimeCreated | ForEach-Object { Write-Output "event $($_.Id) at $($_.TimeCreated.ToString('HH:mm:ss.fff'))" }
exit 0
