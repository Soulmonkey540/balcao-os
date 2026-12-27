@echo off
setlocal EnableExtensions DisableDelayedExpansion
if not "%~1"=="" (
  set "BALCAO_UPD_ZIP=%~f1"
  set "BALCAO_UPD_RAIZ=%~f2"
  set "BALCAO_UPD_PID=%~3"
  set "BALCAO_UPD_SEM_TAREFA=0"
  if /i "%~3"=="--sem-tarefa" (
    set "BALCAO_UPD_PID="
    set "BALCAO_UPD_SEM_TAREFA=1"
  )
  if /i "%~4"=="--sem-tarefa" set "BALCAO_UPD_SEM_TAREFA=1"
)
if not defined BALCAO_UPD_ZIP exit /b 1
if not defined BALCAO_UPD_RAIZ set "BALCAO_UPD_RAIZ=%~dp0"
cd /d "%BALCAO_UPD_RAIZ%" || exit /b 1
rem O bloco inteiro deve ser lido antes que o PowerShell substitua este BAT.
(
  powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ".\app\scripts\atualizar.ps1"
  if errorlevel 1 (exit /b 1) else (exit /b 0)
)
