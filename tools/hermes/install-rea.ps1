# ติดตั้ง REA (Reverse Engineer Anything) ให้ Hermes Agent โปรไฟล์ default — MCP server "rea" + ทักษะ reverse-engineer-anything
#   ใช้ตัวติดตั้งทางการของ REA (`rea setup --client hermes --yes`) ซึ่งสำรอง config.yaml ให้เองที่ config.yaml.rea.backup
#   ค่าเริ่มต้น: ให้ REA ใช้ได้เฉพาะ Hermes CLI (บนเครื่องนี้) ไม่เปิดผ่าน Telegram — ใส่ MCP server เดิม (ยกเว้น rea) เป็น allowlist ของ platform_toolsets.telegram
#   ทำให้บอท Telegram ใช้เครื่องมือได้เหมือนเดิมทุกอย่าง แต่สั่งเครื่องมือ reverse engineering (เปิดไบนารี/รันโปรเซส/Frida/ADB) จากแชตไม่ได้
#   ใส่ -AllowTelegram เพื่อข้ามขั้นนี้ (ให้ REA โผล่ใน Telegram ด้วย)
#
# ต้องรันจากหน้าต่าง PowerShell / Explorer ของ Windows เอง — ไม่ใช่จากเทอร์มินัลที่แอป Claude เปิด (แอปแบบ MSIX ถูก Windows แยกการเขียนไฟล์ใน AppData และ REA จะไม่ยอมติดตั้ง)
#   powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Projects\AI Agent\Grock Agent\tools\hermes\install-rea.ps1"
# ผลทั้งหมดบันทึกที่ logs\install-rea-hermes.log ของศูนย์ควบคุม
param(
  [switch]$AllowTelegram,
  [string]$ReaRoot = "C:\Projects\AI Agent\rea",
  [string]$Ghidra = "C:\Tools\ghidra_12.1.4_PUBLIC",
  [string]$JavaHome = "C:\Tools\jdk-21.0.12.1+1"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$logDir = Join-Path $root "logs"
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir "install-rea-hermes.log"
$done = Join-Path $logDir "install-rea-hermes.done"
Remove-Item $done -ErrorAction SilentlyContinue
"=== $(Get-Date -Format s) ติดตั้ง REA ให้ Hermes ===" | Set-Content -Encoding utf8 $log
function Log($m) { $m | Add-Content -Encoding utf8 $log; Write-Host $m }
$status = "failed"
try {
  $hermesHome = if ($env:HERMES_HOME) { $env:HERMES_HOME } else { Join-Path $env:LOCALAPPDATA "hermes" }
  $cfg = Join-Path $hermesHome "config.yaml"
  if (-not (Test-Path $cfg)) { throw "ไม่พบ $cfg — ติดตั้ง Hermes ก่อน" }
  $hermesExe = Join-Path $hermesHome "hermes-agent\bin\hermes.exe"
  Log "HERMES_HOME = $hermesHome"
  $stamp = Get-Date -Format "yyyyMMdd_HHmmss"
  Copy-Item $cfg "$cfg.bak.before-rea-$stamp"
  Log "สำรอง config.yaml → config.yaml.bak.before-rea-$stamp"

  # 1) ตัวติดตั้งทางการของ REA
  $env:GHIDRA_INSTALL_DIR = $Ghidra; $env:JAVA_HOME = $JavaHome; $env:REA_ANALYSIS_PROVIDER = "ghidra"
  Log "`n--- rea setup --client hermes --yes"
  $out = & node (Join-Path $ReaRoot "scripts\rea.mjs") setup --client hermes --yes --format json 2>&1 | Out-String
  try { $j = $out | ConvertFrom-Json } catch { Log $out; throw "อ่านผลของ rea setup ไม่ได้" }
  $d = if ($j.data) { $j.data } else { $j }
  Log ("status: " + $d.status)
  foreach ($a in @($d.appliedActions)) { if ($a) { Log ("applied: " + $a.id + " → " + $a.target) } }
  if (-not @($d.appliedActions).Count) { Log ("remediation: " + $d.remediation); throw "rea setup ไม่ได้ติดตั้ง (ดู remediation ด้านบน)" }

  # 2) ให้ REA ใช้ได้เฉพาะ CLI: Telegram ได้ allowlist ของ MCP server เดิม (ยกเว้น rea)
  if (-not $AllowTelegram) {
    $lines = [System.Collections.Generic.List[string]](Get-Content -Encoding utf8 $cfg)
    $mcpStart = $lines.IndexOf("mcp_servers:")
    $names = @()
    if ($mcpStart -ge 0) {
      for ($i = $mcpStart + 1; $i -lt $lines.Count; $i++) {
        $l = $lines[$i]
        if ($l -match '^\S') { break }                       # จบบล็อก mcp_servers
        if ($l -match '^  ([A-Za-z0-9_-]+):\s*$') { $names += $Matches[1] }
      }
    }
    $keep = @($names | Where-Object { $_ -ne "rea" })
    $tg = -1
    for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -eq "platform_toolsets:") { for ($k = $i + 1; $k -lt $lines.Count -and $lines[$k] -notmatch '^\S'; $k++) { if ($lines[$k] -eq "  telegram:") { $tg = $k; break } }; break } }
    if ($tg -lt 0) { Log "ไม่พบ platform_toolsets.telegram — ข้ามการจำกัด Telegram" }
    else {
      $items = @(); $end = $tg + 1
      while ($end -lt $lines.Count -and $lines[$end] -match '^    - (.+)$') { $items += $Matches[1].Trim(); $end++ }
      $already = @($items | Where-Object { $names -contains $_ })
      if ($already.Count) { Log ("Telegram มี allowlist ของ MCP อยู่แล้ว (" + ($already -join ", ") + ") — ไม่แก้") }
      elseif (-not $keep.Count) { $lines.Insert($end, "    - no_mcp"); Set-Content -Encoding utf8 $cfg $lines; Log "Telegram: ไม่มี MCP server อื่น → ใส่ no_mcp (REA ไม่โผล่ใน Telegram)" }
      else {
        $ins = $end
        foreach ($n in $keep) { $lines.Insert($ins, "    - $n"); $ins++ }
        Set-Content -Encoding utf8 $cfg $lines
        Log ("Telegram: allowlist MCP = " + ($keep -join ", ") + " (เหมือนเดิม) · REA ใช้ได้เฉพาะ Hermes CLI")
      }
    }
  } else { Log "-AllowTelegram: REA โผล่ใน Telegram ด้วย" }

  # 3) ตรวจผล
  Log "`n--- hermes mcp list"
  (& $hermesExe mcp list 2>&1 | Out-String) | ForEach-Object { Log $_ }
  Log "--- hermes mcp test rea"
  (& $hermesExe mcp test rea 2>&1 | Out-String) | ForEach-Object { Log $_ }
  $skill = Join-Path $hermesHome "skills\reverse-engineer-anything\SKILL.md"
  Log ("ทักษะ: " + $(if (Test-Path $skill) { "ติดตั้งแล้ว $skill" } else { "ไม่พบ $skill" }))
  $status = "ok"
} catch {
  Log ("ผิดพลาด: " + $_.Exception.Message)
} finally {
  Log "=== จบ: $status ==="
  $status | Set-Content -Encoding ascii $done
}
