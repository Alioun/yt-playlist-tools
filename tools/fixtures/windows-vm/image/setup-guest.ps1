# Runs once, elevated, at the first logon. Leaves a powered-off image that both test agents start in.
$ErrorActionPreference = "Continue"
$media = Split-Path -Parent $MyInvocation.MyCommand.Path
$port = New-Object System.IO.Ports.SerialPort "COM1", 115200
$port.Open()
function Say($text) { $port.WriteLine("setup: " + $text) }
function Step($name, [scriptblock]$body) {
  try { $out = & $body 2>&1 | Out-String; Say "$name ok $($out.Trim())" } catch { Say "$name FAILED $_" }
}
Step "version" { (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion") | ForEach-Object { "$($_.CurrentBuild).$($_.UBR) $($_.DisplayVersion) $($_.EditionID)" } }
Step "drivers" {
  foreach ($cat in Get-ChildItem "$media\drivers" -Recurse -Filter *.cat) {
    $signature = Get-AuthenticodeSignature $cat.FullName
    "$($cat.Name) $($signature.Status) $($signature.SignerCertificate.Subject)"
    # Trust the publisher so that the install needs no prompt.
    $store = New-Object System.Security.Cryptography.X509Certificates.X509Store "TrustedPublisher", "LocalMachine"
    $store.Open("ReadWrite"); $store.Add($signature.SignerCertificate); $store.Close()
  }
  foreach ($inf in Get-ChildItem "$media\drivers" -Recurse -Filter *.inf) { pnputil /add-driver $inf.FullName /install }
}
# Security events 4800 and 4801 record a lock and an unlock.
Step "audit" { auditpol /set /subcategory:"{0CCE921C-69AE-11D9-BED3-505054503030}" /success:enable /failure:enable }
Step "power" {
  powercfg /hibernate off
  foreach ($kind in "monitor", "standby", "disk") { powercfg /change "$kind-timeout-ac" 0 }
  # Keep the machine awake after a wake that came without user input.
  powercfg /setacvalueindex scheme_current sub_sleep 7bc4a2f9-d8fc-4469-b07b-33eb785aaca0 0
  powercfg /setactive scheme_current
}
Step "quiet" {
  Set-Service wuauserv -StartupType Disabled
  Stop-Service wuauserv -Force
  $values = @(
    @("HKLM:\SOFTWARE\Policies\Microsoft\Windows\CloudContent", "DisableWindowsConsumerFeatures"),
    @("HKLM:\SOFTWARE\Policies\Microsoft\Windows\OOBE", "DisablePrivacyExperience"),
    @("HKCU:\SOFTWARE\Policies\Microsoft\Windows\CloudContent", "DisableWindowsSpotlightFeatures"),
    @("HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\UserProfileEngagement", "ScoobeSystemSettingEnabled", 0),
    @("HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\PushNotifications", "ToastEnabled", 0)
  )
  foreach ($v in $values) {
    New-Item $v[0] -Force | Out-Null
    Set-ItemProperty $v[0] $v[1] $(if ($v.Count -gt 2) { $v[2] } else { 1 }) -Type DWord
  }
}
Step "agents" {
  New-Item C:\vm -ItemType Directory -Force | Out-Null
  Copy-Item "$media\boot.ps1" C:\vm\boot.ps1
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0 -Priority 4
  function Run($role) { New-ScheduledTaskAction -Execute "conhost.exe" -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\vm\boot.ps1 $role" }
  foreach ($role in "user", "watch") {
    Register-ScheduledTask "vm-$role" -Force -Settings $settings -Action (Run $role) -Trigger (New-ScheduledTaskTrigger -AtLogOn -User tester) -Principal (New-ScheduledTaskPrincipal -UserId tester -LogonType Interactive -RunLevel Limited)
  }
  Register-ScheduledTask "vm-system" -Force -Settings $settings -Action (Run "system") -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal (New-ScheduledTaskPrincipal -UserId SYSTEM -LogonType ServiceAccount -RunLevel Highest)
}
Step "sleep states" { powercfg /a }
Step "trim" { Optimize-Volume -DriveLetter C -ReTrim }
Say "complete"
$port.Close()
Stop-Computer -Force
