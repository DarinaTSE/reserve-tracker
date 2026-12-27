# Пробное восстановление бэкапа в НОВУЮ ПУСТУЮ базу (урок 9). Никогда не запускать против продакшна.
# Что делает: расшифровывает бэкап вашим приватным ключом age (ключ не печатается), проверяет, что целевая база пустая,
# восстанавливает дамп, сверяет число строк с ожидаемым и печатает время каждого шага.
# Запуск (адрес БЕЗ пароля в истории: задайте его переменной окружения в этом окне):
#   $env:RESTORE_DB_URL = "postgresql://postgres.<ref нового проекта>:<пароль>@<хост Session pooler>:5432/postgres"
#   .\scripts\restore-test.ps1 -BackupFile C:\путь\reserve-tracker-ДАТА.sql.age -KeyFile $HOME\Documents\reserve-tracker-age-key.txt
param(
  [Parameter(Mandatory)][string]$BackupFile,
  [Parameter(Mandatory)][string]$KeyFile
)
$ErrorActionPreference = "Stop"
$psql = Join-Path $HOME "scoop\apps\postgresql\current\bin\psql.exe"
$age = (Get-Command age -ErrorAction SilentlyContinue).Source
if (-not $age) { $age = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Recurse -Filter age.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
if (-not $age) { throw "Не найден age.exe" }
$url = $env:RESTORE_DB_URL
if (-not $url) { throw "Задайте `$env:RESTORE_DB_URL (строка Session pooler НОВОГО пустого проекта)." }
# защита от катастрофы: продакшн и превью трогать нельзя
if ($url -match "sdnmzrffsqxkoxwvspqw|iyxcamzsytsjmakumzxu") { throw "Это адрес продакшна или превью. Восстанавливаем только в новую пустую базу." }

# ожидаемые числа строк: снимок продакшна на момент бэкапа 27.12.2026 17:42 UTC (backup_status в дампе пустая: строку туда пишет workflow уже после дампа)
$expected = [ordered]@{
  "auth.users" = 1; "auth.identities" = 1; "public.amount_confirmations" = 3; "public.backup_status" = 0
  "public.fx_rates" = 4; "public.invoices" = 12; "public.login_methods" = 1; "public.payments" = 17
  "public.periods" = 1; "public.profiles" = 1; "public.statement_imports" = 11; "public.verification_codes" = 3
}
$total = [Diagnostics.Stopwatch]::StartNew()
function Step($name, [scriptblock]$body) {
  $sw = [Diagnostics.Stopwatch]::StartNew(); & $body; $sw.Stop()
  Write-Host ("{0,-40} {1,6:N1} с" -f $name, $sw.Elapsed.TotalSeconds) -ForegroundColor Cyan
}

$dump = Join-Path $env:TEMP "restore-test-dump.sql"
try {
  Step "1. Расшифровка бэкапа" { & $age -d -i $KeyFile -o $dump $BackupFile; if ($LASTEXITCODE) { throw "age: не удалось расшифровать" } }
  Write-Host ("   размер дампа: {0:N0} байт" -f (Get-Item $dump).Length)

  Step "2. Проверка: база пустая" {
    $n = & $psql $url -tAc "select count(*) from information_schema.tables where table_schema = 'public'"
    if ($LASTEXITCODE) { throw "Не удалось подключиться к базе" }
    if ([int]$n -ne 0) { throw "В базе уже есть таблицы public ($n). Нужна НОВАЯ пустая база." }
  }

  $log = Join-Path $env:TEMP "restore-test.log"
  Step "3. Восстановление дампа" { $ErrorActionPreference = "Continue"; & $psql $url -q -f $dump 2>&1 | Out-File -FilePath $log -Encoding utf8; $ErrorActionPreference = "Stop" }
  $errs = @(Select-String -Path $log -Pattern "ERROR" -SimpleMatch)
  Write-Host ("   ошибок в журнале восстановления: {0} (журнал: {1})" -f $errs.Count, $log)
  $errs | Select-Object -First 15 | ForEach-Object { Write-Host ("   " + $_.Line) -ForegroundColor Yellow }

  Step "4. Сверка числа строк" {
    $sql = ($expected.Keys | ForEach-Object { "select '$_' as t, count(*) as n from $_" }) -join " union all "
    $rows = & $psql $url -tA -F "|" -c $sql
    $bad = 0
    foreach ($r in $rows) {
      $t, $n = $r -split "\|"
      $ok = [int]$n -eq $expected[$t]
      if (-not $ok) { $bad++ }
      Write-Host ("   {0,-32} в базе {1,4}  ожидалось {2,4}  {3}" -f $t, $n, $expected[$t], $(if ($ok) { "СОВПАЛО" } else { "НЕ СОВПАЛО" })) -ForegroundColor $(if ($ok) { "Green" } else { "Red" })
    }
    Write-Host ("   несовпадений: {0}" -f $bad)
  }
} finally {
  if (Test-Path $dump) { Remove-Item $dump -Force }   # открытый текст дампа не оставляем на диске
}
$total.Stop()
Write-Host ("ВСЕГО: {0:N1} с" -f $total.Elapsed.TotalSeconds) -ForegroundColor Green
