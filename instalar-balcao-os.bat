@echo off
setlocal EnableExtensions
chcp 65001 >nul

set "BATCH_DIR=%~dp0"
set "NAO_INTERATIVO=0"
set "TEM_FILTRO=0"
set "PS_ARGS="

:parse_args
if "%~1"=="" goto args_done
if /i "%~1"=="--nao-interativo" goto mark_noninteractive
if /i "%~1"=="-DestinoTeste" set "NAO_INTERATIVO=1"
if defined PS_ARGS goto append_arg
set "PS_ARGS=%1"
goto next_arg
:append_arg
set "PS_ARGS=%PS_ARGS% %1"
goto next_arg
:mark_noninteractive
set "NAO_INTERATIVO=1"
set "TEM_FILTRO=1"
:next_arg
shift
goto parse_args

:args_done
set "SCRIPT_PS=%BATCH_DIR%scripts\instalar-balcao-os.ps1"
if exist "%SCRIPT_PS%" goto run_script

set "SCRIPT_PS=%BATCH_DIR%instalar-balcao-os.ps1"
if exist "%SCRIPT_PS%" goto run_script

if defined BALCAO_GITHUB_REPO goto has_repo
set "BALCAO_REPO=Soulmonkey540/balcao-os"
goto download_script
:has_repo
set "BALCAO_REPO=%BALCAO_GITHUB_REPO%"

:download_script
set "SCRIPT_PS=%TEMP%\instalar-balcao-os.ps1"
set "BALCAO_SCRIPT_TMP=%SCRIPT_PS%"

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $repo=$env:BALCAO_REPO; $dest=$env:BALCAO_SCRIPT_TMP; $tag=$null; try { $r=Invoke-RestMethod -Uri ('https://api.github.com/repos/'+$repo+'/releases/latest') -Headers @{ Accept='application/vnd.github+json'; 'User-Agent'='BalcaoOS-Bootstrap' } -UseBasicParsing -TimeoutSec 15; if ($r.tag_name) { $tag=[string]$r.tag_name } } catch {}; $refs=if ($tag) { @($tag,'main') } else { @('main') }; $ok=$false; foreach ($ref in $refs) { try { Invoke-WebRequest -Uri ('https://raw.githubusercontent.com/'+$repo+'/'+$ref+'/scripts/instalar-balcao-os.ps1') -OutFile $dest -UseBasicParsing -TimeoutSec 30; $ok=$true; break } catch {} }; if (-not $ok) { [Console]::Error.WriteLine('Nao foi possivel baixar scripts/instalar-balcao-os.ps1.'); exit 1 }"
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" goto fim

:run_script
if "%TEM_FILTRO%"=="1" goto run_filtered
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_PS%" %*
set "RC=%ERRORLEVEL%"
goto fim

:run_filtered
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_PS%" %PS_ARGS%
set "RC=%ERRORLEVEL%"

:fim
if "%NAO_INTERATIVO%"=="0" pause
exit /b %RC%
