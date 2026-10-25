# เปิดให้บอท Telegram ของ Hermes (โปรไฟล์ default) ใช้ REA: เพิ่ม "rea" ใต้ platform_toolsets.telegram แล้วรีสตาร์ต gateway
#   ใช้หลัง install-rea.ps1 (ซึ่งตั้ง Telegram เป็น allowlist ของ MCP server เดิม) · -Remove = เอา rea ออกจาก Telegram (กลับเป็น CLI อย่างเดียว)
#   ต้องรันนอกแอป Claude (ดับเบิลคลิก enable-rea-telegram.cmd หรือรันจาก PowerShell ของ Windows) — gateway ที่เริ่มใหม่ต้องไม่อยู่ใต้แอป
#   ผลบันทึกที่ logs\enable-rea-telegram.log ของศูนย์ควบคุม
param([switch]$Remove)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$logDir = Join-Path $root "logs"; New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir "enable-rea-telegram.log"; $done = Join-Path $logDir "enable-rea-telegram.done"
Remove-Item $done -ErrorAction SilentlyContinue
"=== $(Get-Date -Format s) $(if ($Remove) { 'เอา REA ออกจาก' } else { 'เปิด REA ให้' }) Telegram ===" | Set-Content -Encoding utf8 $log
function Log($m) { $m | Add-Content -Encoding utf8 $log; Write-Host $m }
$status = "failed"
try {
  $hermesHome = if ($env:HERMES_HOME) { $env:HERMES_HOME } else { Join-Path $env:LOCALAPPDATA "hermes" }
  $env:HERMES_HOME = $hermesHome
  $cfg = Join-Path $hermesHome "config.yaml"
  $hermesExe = Join-Path $hermesHome "hermes-agent\bin\hermes.exe"
  $py = Join-Path $hermesHome "hermes-agent\venv\Scripts\python.exe"
  if (-not (Test-Path $cfg)) { throw "ไม่พบ $cfg" }

  # 1) แก้ platform_toolsets.telegram
  $lines = [System.Collections.Generic.List[string]](Get-Content -Encoding utf8 $cfg)
  $tg = -1
  for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -eq "platform_toolsets:") { for ($k = $i + 1; $k -lt $lines.Count -and $lines[$k] -notmatch '^\S'; $k++) { if ($lines[$k] -eq "  telegram:") { $tg = $k; break } }; break } }
  if ($tg -lt 0) { throw "ไม่พบ platform_toolsets.telegram ใน config.yaml" }
  $end = $tg + 1; $items = @()
  while ($end -lt $lines.Count -and $lines[$end] -match '^    - (.+)$') { $items += $Matches[1].Trim(); $end++ }
  Log ("Telegram toolsets เดิม: " + ($items -join ", "))
  $changed = $false
  if ($Remove) {
    $idx = $lines.IndexOf("    - rea", $tg)
    if ($idx -gt $tg -and $idx -lt $end) { $lines.RemoveAt($idx); $changed = $true; Log "เอา rea ออกจาก Telegram" } else { Log "Telegram ไม่มี rea อยู่แล้ว" }
  } elseif ($items -contains "rea") { Log "Telegram มี rea อยู่แล้ว — ไม่แก้ไฟล์" }
  else {
    $mcpNames = @(); $m = $lines.IndexOf("mcp_servers:")
    if ($m -ge 0) { for ($i = $m + 1; $i -lt $lines.Count -and $lines[$i] -notmatch '^\S'; $i++) { if ($lines[$i] -match '^  ([A-Za-z0-9_-]+):\s*$') { $mcpNames += $Matches[1] } } }
    if ($mcpNames -notcontains "rea") { throw "ยังไม่มี mcp_servers.rea — รัน install-rea.cmd ก่อน" }
    $lines.Insert($end, "    - rea"); $changed = $true
    $hasAllow = @($items | Where-Object { $mcpNames -contains $_ }).Count -gt 0
    Log ("เพิ่ม rea ใต้ telegram" + $(if (-not $hasAllow) { " (หมายเหตุ: เดิมไม่มี allowlist — ตอนนี้ Telegram จะเห็นเฉพาะ MCP server ที่ระบุ)" } else { "" }))
  }
  if ($changed) {
    $stamp = Get-Date -Format "yyyyMMdd_HHmmss"
    Copy-Item $cfg "$cfg.bak.before-rea-telegram-$stamp"
    Log "สำรอง config.yaml → config.yaml.bak.before-rea-telegram-$stamp"
    Set-Content -Encoding utf8 $cfg $lines
  }

  # 2) รีสตาร์ต gateway (โปรไฟล์ default เท่านั้น)
  $pidFile = Join-Path $hermesHome "gateway.pid"
  $oldPid = $null; try { $oldPid = (Get-Content -Raw $pidFile | ConvertFrom-Json).pid } catch {}
  Log "`n--- hermes gateway restart (PID เดิม: $oldPid)"
  (& $hermesExe gateway restart 2>&1 | Out-String) | ForEach-Object { Log $_ }

  # 3) รอ gateway ตัวใหม่ + Telegram ต่อได้
  $statePath = Join-Path $hermesHome "gateway_state.json"
  $ok = $false; $newPid = $null; $tgState = ""
  for ($t = 0; $t -lt 60; $t++) {
    Start-Sleep -Seconds 2
    try { $newPid = (Get-Content -Raw $pidFile | ConvertFrom-Json).pid } catch {}
    try { $st = Get-Content -Raw $statePath | ConvertFrom-Json; $tgState = $st.platforms.telegram.state } catch {}
    if ($newPid -and $newPid -ne $oldPid -and $tgState -eq "connected") { $ok = $true; break }
  }
  Log ("gateway PID ใหม่: $newPid · Telegram: $tgState" + $(if ($ok) { " ✓" } else { " (ยังไม่ยืนยันภายใน 2 นาที — ดู hermes gateway status)" }))
  Log "--- hermes gateway status"
  (& $hermesExe gateway status 2>&1 | Out-String) | ForEach-Object { Log $_ }

  # 4) ตรวจว่าแต่ละแพลตฟอร์มได้ MCP server อะไร (ใช้ตัว resolver ของ Hermes เอง)
  $check = @"
from hermes_cli.config import load_config
from hermes_cli import tools_config as tc
cfg = load_config()
names = sorted((cfg.get('mcp_servers') or {}).keys())
for p in ('telegram', 'cli'):
    ts = tc._get_platform_tools(cfg, p)
    print(p, '->', ', '.join(n for n in names if n in ts))
"@
  Push-Location (Join-Path $hermesHome "hermes-agent")
  try { (& $py -c $check 2>&1 | Out-String) | ForEach-Object { Log $_ } } finally { Pop-Location }
  $status = if ($ok) { "ok" } else { "restart-unconfirmed" }
} catch {
  Log ("ผิดพลาด: " + $_.Exception.Message)
} finally {
  Log "=== จบ: $status ==="
  $status | Set-Content -Encoding ascii $done
}
