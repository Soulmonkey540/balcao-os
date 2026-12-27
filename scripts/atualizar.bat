@echo off
setlocal EnableExtensions
chcp 65001 >nul

set "ZIP=%~1"
set "RAIZ=%~2"
set "PID_ANTIGO=%~3"
set "SEM_TAREFA=0"

if "%ZIP%"=="" (
  echo Uso: atualizar.bat ^<caminho-zip^> [pasta-raiz] [pid-antigo] [--sem-tarefa]
  exit /b 1
)

if "%RAIZ%"=="" set "RAIZ=%~dp0"
if "%RAIZ:~-1%"=="\" set "RAIZ=%RAIZ:~0,-1%"

if /i "%~3"=="--sem-tarefa" (
  set "PID_ANTIGO="
  set "SEM_TAREFA=1"
)
if /i "%~4"=="--sem-tarefa" set "SEM_TAREFA=1"

if not exist "%ZIP%" (
  echo Pacote ZIP nao encontrado: "%ZIP%"
  exit /b 1
)
if not exist "%RAIZ%\runtime\node.exe" (
  echo Runtime nao encontrado: "%RAIZ%\runtime\node.exe"
  exit /b 1
)

set "BALCAO_UPD_ZIP=%ZIP%"
set "BALCAO_UPD_RAIZ=%RAIZ%"
set "BALCAO_UPD_PID=%PID_ANTIGO%"

if not "%PID_ANTIGO%"=="" (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$pidAlvo = 0; if ([int]::TryParse($env:BALCAO_UPD_PID, [ref]$pidAlvo) -and $pidAlvo -gt 0) { $limite = (Get-Date).AddSeconds(20); while ((Get-Date) -lt $limite) { if (-not (Get-Process -Id $pidAlvo -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 300 } }"
)

if "%SEM_TAREFA%"=="0" (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t = Get-ScheduledTask -TaskPath '\' -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -eq 'BalcaoOS' } | Select-Object -First 1; if ($t -and $t.State -eq 'Running') { Stop-ScheduledTask -TaskName 'BalcaoOS' -TaskPath '\' -ErrorAction SilentlyContinue; $limite = (Get-Date).AddSeconds(15); while ((Get-Date) -lt $limite) { $t2 = Get-ScheduledTask -TaskPath '\' -TaskName 'BalcaoOS' -ErrorAction SilentlyContinue; if (-not $t2 -or $t2.State -ne 'Running') { break }; Start-Sleep -Milliseconds 300 } }"
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $appNovo = Join-Path $env:BALCAO_UPD_RAIZ 'app_novo'; if (Test-Path -LiteralPath $appNovo) { Remove-Item -LiteralPath $appNovo -Recurse -Force }; [System.IO.Directory]::CreateDirectory($appNovo) | Out-Null; Expand-Archive -LiteralPath $env:BALCAO_UPD_ZIP -DestinationPath $appNovo -Force"
if errorlevel 1 (
  echo Falha ao extrair pacote de atualizacao.
  if exist "%RAIZ%\app_novo" rmdir /s /q "%RAIZ%\app_novo"
  goto reiniciar_falha
)

for %%F in (
  "dist\main.js"
  "migrations\001_inicial.sql"
  "migrations\002_corte.sql"
  "migrations\003_onboarding.sql"
  "scripts\preparar.mjs"
  "node_modules\better-sqlite3\build\Release\better_sqlite3.node"
) do (
  if not exist "%RAIZ%\app_novo\%%~F" (
    echo Pacote de atualizacao incompleto. Falta %%~F
    rmdir /s /q "%RAIZ%\app_novo"
    goto reiniciar_falha
  )
)

pushd "%RAIZ%\app_novo"
"%RAIZ%\runtime\node.exe" --input-type=module -e "import { abrirBanco } from './dist/db/conexao.js'; import './dist/main.js'; import '@whiskeysockets/baileys'; (await abrirBanco(':memory:')).close()"
set "RC_MOD=%ERRORLEVEL%"
popd
if not "%RC_MOD%"=="0" (
  echo Falha ao validar modulos do pacote novo.
  rmdir /s /q "%RAIZ%\app_novo"
  goto reiniciar_falha
)

set "TINHA_APP=0"
if exist "%RAIZ%\app_anterior" rmdir /s /q "%RAIZ%\app_anterior"
if exist "%RAIZ%\app" (
  set "TINHA_APP=1"
  move "%RAIZ%\app" "%RAIZ%\app_anterior" >nul
  if errorlevel 1 (
    echo Falha ao mover app atual para app_anterior.
    rmdir /s /q "%RAIZ%\app_novo"
    goto reiniciar_falha
  )
)

move "%RAIZ%\app_novo" "%RAIZ%\app" >nul
if errorlevel 1 (
  echo Falha ao ativar app_novo.
  if "%TINHA_APP%"=="1" if exist "%RAIZ%\app_anterior" move "%RAIZ%\app_anterior" "%RAIZ%\app" >nul
  goto reiniciar_falha
)

set "BALCAO_DATA_DIR=%RAIZ%\data"
"%RAIZ%\runtime\node.exe" "%RAIZ%\app\scripts\preparar.mjs"
set "RC_PREP=%ERRORLEVEL%"
set "BALCAO_DATA_DIR="
if not "%RC_PREP%"=="0" (
  echo Falha ao preparar banco local. Executando rollback...
  if exist "%RAIZ%\app_falhou" rmdir /s /q "%RAIZ%\app_falhou"
  if exist "%RAIZ%\app" move "%RAIZ%\app" "%RAIZ%\app_falhou" >nul
  if "%TINHA_APP%"=="1" if exist "%RAIZ%\app_anterior" move "%RAIZ%\app_anterior" "%RAIZ%\app" >nul
  goto reiniciar_falha
)

if exist "%RAIZ%\app_anterior" rmdir /s /q "%RAIZ%\app_anterior"

if exist "%RAIZ%\app\scripts\iniciar-oculto.vbs" copy /y "%RAIZ%\app\scripts\iniciar-oculto.vbs" "%RAIZ%\iniciar-oculto.vbs" >nul
if exist "%RAIZ%\app\scripts\abrir-painel.ps1" copy /y "%RAIZ%\app\scripts\abrir-painel.ps1" "%RAIZ%\abrir-painel.ps1" >nul
if exist "%RAIZ%\app\scripts\desinstalar.bat" copy /y "%RAIZ%\app\scripts\desinstalar.bat" "%RAIZ%\desinstalar.bat" >nul
if exist "%RAIZ%\app\scripts\atualizar.bat" copy /y "%RAIZ%\app\scripts\atualizar.bat" "%RAIZ%\atualizar.bat.novo" >nul

if "%SEM_TAREFA%"=="0" (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-ScheduledTask -TaskName 'BalcaoOS' -TaskPath '\' -ErrorAction SilentlyContinue"
)
echo Atualizacao concluida com sucesso.
exit /b 0

:reiniciar_falha
if "%SEM_TAREFA%"=="0" (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-ScheduledTask -TaskName 'BalcaoOS' -TaskPath '\' -ErrorAction SilentlyContinue"
)
exit /b 1
