# Runs the host's commands one at a time, as SYSTEM or in the signed-in desktop session.
param([string]$role)
# A second start waits behind the first.
$only = New-Object Threading.Mutex $false, "Global\vm-$role"
try { $only.WaitOne() | Out-Null } catch [Threading.AbandonedMutexException] {}
$base = "http://10.0.2.2:8080"
$last = ""
$body = $null
while ($true) {
  try { $next = Invoke-RestMethod "$base/next/$role" -TimeoutSec 20 } catch { Start-Sleep -Milliseconds 300; continue }
  if (-not $next.id) { continue }
  # A reply can be lost across a sleep. The host asks again and gets the first result.
  if ($next.id -ne $last) {
    $ok = $true
    try { $out = & ([scriptblock]::Create($next.script)) 2>&1 | Out-String } catch { $ok = $false; $out = "$_ $($_.ScriptStackTrace)" }
    $body = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json @{ id = $next.id; ok = $ok; out = "$out".Trim() } -Compress))
    $last = $next.id
  }
  try { Invoke-RestMethod "$base/done/$role" -Method Post -Body $body -ContentType "application/json" -TimeoutSec 10 | Out-Null } catch { Start-Sleep -Milliseconds 300 }
}
