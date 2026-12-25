# Fetches the current agent from the test host, so changing an agent needs no new image.
param([string]$role)
while ($true) {
  try { & ([scriptblock]::Create((New-Object Net.WebClient).DownloadString("http://10.0.2.2:8080/agent/$role"))) $role } catch { Start-Sleep 1 }
  Start-Sleep -Milliseconds 300
}
