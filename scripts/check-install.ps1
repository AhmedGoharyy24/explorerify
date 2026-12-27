# Installs, opens and uninstalls Explorerify. Stops at once if it is already installed.
param([Parameter(Mandatory)][string]$Setup)
$dir = "$env:LOCALAPPDATA\Explorerify"
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Explorerify'
$menu = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs"
$script:bad = 0
function Write-Check($name, $ok, $info = '') { if (-not $ok) { $script:bad++ }; Write-Host ("{0}  {1} {2}" -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $name, $info) }
if ((Test-Path $dir) -or (Test-Path $key)) { Write-Host 'STOP  Explorerify is already installed, so nothing was changed.'; Write-Host 'CHECK COMPLETE'; exit 2 }
$p = Start-Process $Setup -ArgumentList '/S' -PassThru -Wait
Write-Check 'installer finishes without administrator rights' ($p.ExitCode -eq 0) "exit $($p.ExitCode)"
Write-Check 'program is installed' (Test-Path "$dir\explorerify.exe") $dir
Write-Check 'listed in Installed apps' (Test-Path $key) (Get-ItemProperty $key -ErrorAction SilentlyContinue).DisplayVersion
Write-Check 'Start menu shortcut' ([bool](Get-ChildItem $menu -Recurse -Filter 'Explorerify*.lnk' -ErrorAction SilentlyContinue))
$data = Join-Path $env:TEMP "explorerify-install-$PID"; New-Item -ItemType Directory "$data\root" -Force | Out-Null
$env:EXPLORERIFY_DATA = $data; $env:EXPLORERIFY_ROOT = "$data\root"; $env:WEBVIEW2_USER_DATA_FOLDER = "$data\web"
$t = Get-Date
$app = Start-Process "$dir\explorerify.exe" -PassThru
while (((Get-Date) - $t).TotalSeconds -lt 50) { $app.Refresh(); if ($app.HasExited -or $app.MainWindowHandle -ne 0) { break }; Start-Sleep -Milliseconds 200 }
Write-Check 'installed app opens its window' (-not $app.HasExited -and $app.MainWindowTitle -eq 'Explorerify') ("after {0:N1} s" -f ((Get-Date) - $t).TotalSeconds)
Start-Sleep 2
Write-Check 'library is created' (Test-Path "$data\library.db")
if (-not $app.HasExited) { [void]$app.CloseMainWindow(); Write-Check 'closes normally' ($app.WaitForExit(8000)) }
$env:EXPLORERIFY_DATA = $null; $env:EXPLORERIFY_ROOT = $null; $env:WEBVIEW2_USER_DATA_FOLDER = $null
Start-Process "$dir\uninstall.exe" -ArgumentList '/S' -Wait
for ($i = 0; $i -lt 40 -and (Test-Path "$dir\explorerify.exe"); $i++) { Start-Sleep -Milliseconds 250 }
Write-Check 'uninstall removes the program' (-not (Test-Path "$dir\explorerify.exe") -and -not (Test-Path $key))
Write-Check 'uninstall removes the shortcut' (-not (Get-ChildItem $menu -Recurse -Filter 'Explorerify*.lnk' -ErrorAction SilentlyContinue))
Write-Check 'uninstall keeps the library file' (Test-Path "$data\library.db")
Start-Sleep 1; Remove-Item -Recurse -Force $data -ErrorAction SilentlyContinue
Write-Host "CHECK COMPLETE, $script:bad failed"
