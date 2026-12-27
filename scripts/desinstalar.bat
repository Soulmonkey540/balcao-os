@echo off
setlocal EnableExtensions
chcp 65001 >nul

set "BATCH_DIR=%~dp0"
set "DESTINO="
set "MANTER_DADOS=0"
set "SEM_TAREFA=0"

:parse_args
if "%~1"=="" goto args_done
if /i "%~1"=="--destino" goto opt_destino
if /i "%~1"=="--manter-dados" goto opt_manter
if /i "%~1"=="--sem-tarefa" goto opt_sem_tarefa
echo Argumento desconhecido: %~1
exit /b 1

:opt_destino
shift
if "%~1"=="" (
  echo Informe o caminho apos --destino.
  exit /b 1
)
set "DESTINO=%~1"
shift
goto parse_args

:opt_manter
set "MANTER_DADOS=1"
shift
goto parse_args

:opt_sem_tarefa
set "SEM_TAREFA=1"
shift
goto parse_args

:args_done
if defined DESTINO goto normalizar_destino
set "AQUI=%BATCH_DIR%"
if "%AQUI:~-1%"=="\" set "AQUI=%AQUI:~0,-1%"
if exist "%AQUI%\app" set "DESTINO=%AQUI%"
if defined DESTINO goto normalizar_destino
if exist "%AQUI%\runtime" set "DESTINO=%AQUI%"
if defined DESTINO goto normalizar_destino
set "DESTINO=%LOCALAPPDATA%\BalcaoOS"

:normalizar_destino
if "%DESTINO:~-1%"=="\" set "DESTINO=%DESTINO:~0,-1%"

if "%SEM_TAREFA%"=="1" goto remover_atalhos
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t = Get-ScheduledTask -TaskPath '\' -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -eq 'BalcaoOS' } | Select-Object -First 1; if ($t) { if ($t.State -eq 'Running') { Stop-ScheduledTask -TaskName 'BalcaoOS' -TaskPath '\' -ErrorAction SilentlyContinue }; Unregister-ScheduledTask -TaskName 'BalcaoOS' -TaskPath '\' -Confirm:$false -ErrorAction SilentlyContinue }"

:remover_atalhos
set "BALCAO_DES_DEST=%DESTINO%"
set "BALCAO_DES_SEM_TAREFA=%SEM_TAREFA%"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$nome = 'Balc' + [char]0x00E3 + 'oOS'; if ($env:BALCAO_DES_SEM_TAREFA -eq '1') { $pastas = @((Join-Path $env:BALCAO_DES_DEST '_atalhos\Desktop'), (Join-Path $env:BALCAO_DES_DEST '_atalhos\Programs')) } else { $pastas = @([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs')) }; foreach ($p in $pastas) { foreach ($ext in @('.lnk', '.url')) { $arq = Join-Path $p ($nome + $ext); if (Test-Path -LiteralPath $arq -PathType Leaf) { Remove-Item -LiteralPath $arq -Force -ErrorAction SilentlyContinue } } }"

for %%D in ("app" "runtime" "app_anterior" "app_novo" "temp") do (
  if exist "%DESTINO%\%%~D" rmdir /s /q "%DESTINO%\%%~D"
)
for %%F in ("balcao.ico" "iniciar-oculto.vbs" "abrir-painel.ps1" "atualizar.bat" "atualizar.bat.novo") do (
  if exist "%DESTINO%\%%~F" del /f /q "%DESTINO%\%%~F"
)

if not exist "%DESTINO%\data" goto fim
if "%MANTER_DADOS%"=="1" (
  echo Dados preservados em "%DESTINO%\data".
  goto fim
)

set "RESPOSTA="
set /p RESPOSTA=Deseja apagar todos os dados da loja em "%DESTINO%\data"? [S/N] (padrao N): 
if /i "%RESPOSTA%"=="S" goto apagar_dados
echo Dados preservados em "%DESTINO%\data".
goto fim

:apagar_dados
rmdir /s /q "%DESTINO%\data"
if exist "%DESTINO%\data" (
  echo Falha ao remover "%DESTINO%\data".
  exit /b 1
)
echo Dados removidos.

:fim
echo Desinstalacao concluida.
exit /b 0
