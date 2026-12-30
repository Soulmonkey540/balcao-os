param(
    [string]$Destino = (Join-Path $env:LOCALAPPDATA 'BalcaoOS'),
    [string]$DestinoTeste,
    [string]$PacoteLocal,
    [string]$NodeLocal,
    [string]$Repositorio = $(if ($env:BALCAO_GITHUB_REPO) { $env:BALCAO_GITHUB_REPO } else { 'Soulmonkey540/balcao-os' }),
    [string]$VersaoNode = '22.24.0'
)
$ErrorActionPreference = 'Stop'

function Garantir-Diretorio {
    param([string]$Caminho)
    if (-not (Test-Path -LiteralPath $Caminho -PathType Container)) {
        [System.IO.Directory]::CreateDirectory($Caminho) | Out-Null
    }
}

function Resolver-CaminhoCompleto {
    param([string]$Caminho)
    return $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Caminho)
}

function Testar-RuntimeNode {
    param([string]$Executavel)
    if (-not (Test-Path -LiteralPath $Executavel -PathType Leaf)) {
        return $null
    }
    try {
        $info = (& $Executavel -p "process.platform+' '+process.arch+' '+process.version" 2>$null)
        if ($LASTEXITCODE -eq 0 -and $info -match '^win32 x64 v(20|22)\.') {
            return ($info | Select-Object -First 1).Trim()
        }
    } catch {
        return $null
    }
    return $null
}

function Testar-PortaLivre {
    param([int]$Porta)
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Porta)
    try {
        $listener.Start()
        return $true
    } catch {
        return $false
    } finally {
        try { $listener.Stop() } catch {}
    }
}

function Criar-Atalho {
    param(
        [string]$Pasta,
        [string]$TargetPath,
        [string]$Arguments,
        [string]$WorkingDirectory,
        [string]$IconLocation
    )
    Garantir-Diretorio $Pasta
    $caminhoAtalho = Join-Path $Pasta 'BalcãoOS.lnk'
    $shell = New-Object -ComObject WScript.Shell
    try {
        $atalho = $shell.CreateShortcut($caminhoAtalho)
        $atalho.TargetPath = $TargetPath
        $atalho.Arguments = $Arguments
        $atalho.WorkingDirectory = $WorkingDirectory
        $atalho.Description = 'BalcãoOS'
        if ($IconLocation) { $atalho.IconLocation = $IconLocation }
        $atalho.Save()
    } finally {
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
    }
}

# 1. Validacao de sistema operacional
if (-not [Environment]::Is64BitOperatingSystem -or [Environment]::OSVersion.Version.Major -lt 10) {
    throw 'Sistema operacional não suportado. O BalcãoOS requer Windows 10 ou Windows 11 de 64 bits (x64).'
}

$modoTeste = -not [string]::IsNullOrWhiteSpace($DestinoTeste)
$raiz = Resolver-CaminhoCompleto $(if ($modoTeste) { $DestinoTeste } else { $Destino })
$nomeTarefa = 'BalcaoOS'

# 2. Parar tarefa existente e validar porta 3000 em modo normal
if (-not $modoTeste) {
    $tarefaExistente = Get-ScheduledTask -TaskPath '\' -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -eq $nomeTarefa } | Select-Object -First 1
    if ($tarefaExistente -and $tarefaExistente.State -eq 'Running') {
        Write-Output 'Parando instância em execução do BalcaoOS...'
        Stop-ScheduledTask -TaskName $nomeTarefa -TaskPath '\'
        $limiteParada = (Get-Date).AddSeconds(15)
        do {
            $t = Get-ScheduledTask -TaskPath '\' -TaskName $nomeTarefa -ErrorAction SilentlyContinue
            if ((-not $t -or $t.State -ne 'Running') -and (Testar-PortaLivre 3000)) {
                break
            }
            Start-Sleep -Milliseconds 400
        } while ((Get-Date) -lt $limiteParada)
    }
    if (-not (Testar-PortaLivre 3000)) {
        throw 'A porta local 3000 está ocupada por outro processo. Encerre o processo antes de instalar.'
    }
}

# 3. Criar estrutura base (preservando data\ caso exista)
$pastaRuntime = Join-Path $raiz 'runtime'
$pastaData = Join-Path $raiz 'data'
$pastaTemp = Join-Path $raiz 'temp'
$pastaApp = Join-Path $raiz 'app'
$pastaAppNovo = Join-Path $raiz 'app_novo'
$pastaAppAnterior = Join-Path $raiz 'app_anterior'
$pastaAppFalhou = Join-Path $raiz 'app_falhou'

Garantir-Diretorio $raiz
Garantir-Diretorio $pastaRuntime
Garantir-Diretorio $pastaTemp
if (-not (Test-Path -LiteralPath $pastaData)) {
    Garantir-Diretorio $pastaData
}

# 4. Provisionar runtime\node.exe
$nodeDest = Join-Path $pastaRuntime 'node.exe'
$nodeInfo = $null
$nodeDev = Join-Path (Split-Path -Parent $PSScriptRoot) 'node_modules\node-win-x64\bin\node.exe'

if (-not [string]::IsNullOrWhiteSpace($NodeLocal)) {
    $nodeLocalAbs = Resolver-CaminhoCompleto $NodeLocal
    if (-not (Test-Path -LiteralPath $nodeLocalAbs -PathType Leaf)) {
        throw "Arquivo NodeLocal não encontrado: $nodeLocalAbs"
    }
    if ($nodeLocalAbs -ne $nodeDest) {
        Copy-Item -LiteralPath $nodeLocalAbs -Destination $nodeDest -Force
    }
} elseif ($nodeInfo = Testar-RuntimeNode $nodeDest) {
    Write-Output "Reutilizando runtime existente: $nodeInfo"
} elseif (Test-Path -LiteralPath $nodeDev -PathType Leaf) {
    Copy-Item -LiteralPath $nodeDev -Destination $nodeDest -Force
} else {
    if ($VersaoNode -notmatch '^(20|22)\.\d+\.\d+$') {
        throw "Versão do Node inválida: $VersaoNode. Use linha 20 ou 22."
    }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $nomeZipNode = "node-v$VersaoNode-win-x64.zip"
    $urlZipNode = "https://nodejs.org/dist/v$VersaoNode/$nomeZipNode"
    $urlSums = "https://nodejs.org/dist/v$VersaoNode/SHASUMS256.txt"
    $arquivoZipNode = Join-Path $pastaTemp $nomeZipNode
    $arquivoSums = Join-Path $pastaTemp "SHASUMS256-$VersaoNode.txt"
    $pastaExtractNode = Join-Path $pastaTemp "node-extract-$VersaoNode"
    try {
        Write-Output "Baixando Node.js v$VersaoNode (win-x64)..."
        Invoke-WebRequest -Uri $urlZipNode -OutFile $arquivoZipNode -UseBasicParsing -TimeoutSec 180
        Invoke-WebRequest -Uri $urlSums -OutFile $arquivoSums -UseBasicParsing -TimeoutSec 30

        $linhaHash = Get-Content -LiteralPath $arquivoSums | Where-Object {
            $_ -match ('(?i)^([0-9a-f]{64})\s+\*?' + [regex]::Escape($nomeZipNode) + '$')
        } | Select-Object -First 1
        if (-not $linhaHash -or $linhaHash -notmatch '(?i)^([0-9a-f]{64})') {
            throw "Hash SHA-256 de $nomeZipNode não encontrado em SHASUMS256.txt."
        }
        $hashEsperado = $Matches[1].ToLowerInvariant()
        $hashReal = (Get-FileHash -LiteralPath $arquivoZipNode -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($hashReal -ne $hashEsperado) {
            throw "Falha de integridade SHA-256 no download do Node.js."
        }

        if (Test-Path -LiteralPath $pastaExtractNode) {
            Remove-Item -LiteralPath $pastaExtractNode -Recurse -Force
        }
        Expand-Archive -LiteralPath $arquivoZipNode -DestinationPath $pastaExtractNode -Force
        $nodeExtraido = Join-Path $pastaExtractNode "node-v$VersaoNode-win-x64\node.exe"
        if (-not (Test-Path -LiteralPath $nodeExtraido -PathType Leaf)) {
            throw 'node.exe não encontrado dentro do arquivo baixado.'
        }
        Copy-Item -LiteralPath $nodeExtraido -Destination $nodeDest -Force
    } finally {
        foreach ($tmp in @($arquivoZipNode, $arquivoSums, $pastaExtractNode)) {
            if ($tmp -and (Test-Path -LiteralPath $tmp)) {
                Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }
}

$nodeInfo = Testar-RuntimeNode $nodeDest
if (-not $nodeInfo) {
    throw 'Runtime Node.js inválido em runtime\node.exe. Esperado win32 x64 v20 ou v22.'
}
Write-Output "Runtime validado: $nodeInfo"

# 5. Provisionar app_novo\
if (Test-Path -LiteralPath $pastaAppNovo) {
    Remove-Item -LiteralPath $pastaAppNovo -Recurse -Force
}
Garantir-Diretorio $pastaAppNovo

$zipBaixado = $null
try {
    if (-not [string]::IsNullOrWhiteSpace($PacoteLocal)) {
        $pacoteAbs = Resolver-CaminhoCompleto $PacoteLocal
        if (Test-Path -LiteralPath $pacoteAbs -PathType Container) {
            Write-Output "Copiando pacote local de diretório..."
            Get-ChildItem -LiteralPath $pacoteAbs -Force | ForEach-Object {
                Copy-Item -LiteralPath $_.FullName -Destination $pastaAppNovo -Recurse -Force
            }
        } elseif (Test-Path -LiteralPath $pacoteAbs -PathType Leaf) {
            Write-Output "Extraindo pacote local ZIP..."
            Expand-Archive -LiteralPath $pacoteAbs -DestinationPath $pastaAppNovo -Force
        } else {
            throw "PacoteLocal não encontrado: $pacoteAbs"
        }
    } else {
        if ($Repositorio -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') {
            throw "Repositório GitHub inválido: $Repositorio"
        }
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $urlRelease = "https://api.github.com/repos/$Repositorio/releases/latest"
        Write-Output "Consultando última release em $Repositorio..."
        $release = Invoke-RestMethod -Uri $urlRelease -Headers @{
            Accept = 'application/vnd.github+json'
            'User-Agent' = 'BalcaoOS-Installer'
        } -UseBasicParsing -TimeoutSec 30
        $asset = $release.assets | Where-Object { $_.name -match 'win-x64.*\.zip$' } | Select-Object -First 1
        if (-not $asset -or -not $asset.browser_download_url) {
            throw 'Nenhum pacote win-x64 (.zip) encontrado na última release.'
        }
        $uriAsset = [Uri]$asset.browser_download_url
        $hostsConfiaveis = @('github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com')
        if ($uriAsset.Scheme -ne 'https' -or $hostsConfiaveis -notcontains $uriAsset.Host.ToLowerInvariant()) {
            throw 'URL do pacote de release não confiável.'
        }
        $zipBaixado = Join-Path $pastaTemp $asset.name
        Write-Output "Baixando $($asset.name)..."
        Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zipBaixado -UseBasicParsing -TimeoutSec 300
        Expand-Archive -LiteralPath $zipBaixado -DestinationPath $pastaAppNovo -Force
    }
} catch {
    if (Test-Path -LiteralPath $pastaAppNovo) {
        Remove-Item -LiteralPath $pastaAppNovo -Recurse -Force -ErrorAction SilentlyContinue
    }
    throw
} finally {
    if ($zipBaixado -and (Test-Path -LiteralPath $zipBaixado)) {
        Remove-Item -LiteralPath $zipBaixado -Force -ErrorAction SilentlyContinue
    }
}

# 6. Validar arquivos obrigatórios e carregamento de módulos em app_novo
$obrigatorios = @(
    'dist\main.js',
    'public\index.html',
    'public\apps\catalogo\index.html',
    'migrations\001_inicial.sql',
    'migrations\002_corte.sql',
    'migrations\003_onboarding.sql',
    'migrations\004_cliente_telefone.sql',
    'scripts\balcao.ico',
    'scripts\abrir-painel.ps1',
    'scripts\imprimir-raw.ps1',
    'scripts\preparar.mjs',
    'node_modules\better-sqlite3\build\Release\better_sqlite3.node'
)
foreach ($rel in $obrigatorios) {
    $alvo = Join-Path $pastaAppNovo $rel
    if (-not (Test-Path -LiteralPath $alvo -PathType Leaf)) {
        Remove-Item -LiteralPath $pastaAppNovo -Recurse -Force -ErrorAction SilentlyContinue
        throw "Pacote incompleto. Falta $rel."
    }
}

Push-Location -LiteralPath $pastaAppNovo
try {
    & $nodeDest --input-type=module -e "import { abrirBanco } from './dist/db/conexao.js'; import './dist/main.js'; import '@whiskeysockets/baileys'; (await abrirBanco(':memory:')).close()"
    if ($LASTEXITCODE -ne 0) {
        throw 'Falha ao validar módulos do pacote (SQLite/Baileys/main).'
    }
} catch {
    Pop-Location
    Remove-Item -LiteralPath $pastaAppNovo -Recurse -Force -ErrorAction SilentlyContinue
    throw
}
Pop-Location

# 7. Troca atômica e preparação do banco com rollback
$tinhaApp = Test-Path -LiteralPath $pastaApp
$moveuAnterior = $false
$moveuNovo = $false
try {
    if (Test-Path -LiteralPath $pastaAppAnterior) {
        Remove-Item -LiteralPath $pastaAppAnterior -Recurse -Force
    }
    if ($tinhaApp) {
        Move-Item -LiteralPath $pastaApp -Destination $pastaAppAnterior
        $moveuAnterior = $true
    }
    Move-Item -LiteralPath $pastaAppNovo -Destination $pastaApp
    $moveuNovo = $true

    $envAnterior = $env:BALCAO_DATA_DIR
    try {
        $env:BALCAO_DATA_DIR = $pastaData
        $saidaPreparar = & $nodeDest (Join-Path $pastaApp 'scripts\preparar.mjs')
        if ($LASTEXITCODE -ne 0) {
            throw 'Falha ao preparar o banco local.'
        }
    } finally {
        if ($null -eq $envAnterior) {
            Remove-Item Env:\BALCAO_DATA_DIR -ErrorAction SilentlyContinue
        } else {
            $env:BALCAO_DATA_DIR = $envAnterior
        }
    }
    $resumo = $saidaPreparar | ConvertFrom-Json
    Write-Output "Banco v$($resumo.versao), pedidos $($resumo.pedidos), vendas $($resumo.vendas), alertas $($resumo.alertas)."
} catch {
    if ($moveuNovo -and (Test-Path -LiteralPath $pastaApp)) {
        if (Test-Path -LiteralPath $pastaAppFalhou) {
            Remove-Item -LiteralPath $pastaAppFalhou -Recurse -Force -ErrorAction SilentlyContinue
        }
        Move-Item -LiteralPath $pastaApp -Destination $pastaAppFalhou -ErrorAction SilentlyContinue
    }
    if ($moveuAnterior -and (Test-Path -LiteralPath $pastaAppAnterior) -and -not (Test-Path -LiteralPath $pastaApp)) {
        Move-Item -LiteralPath $pastaAppAnterior -Destination $pastaApp -ErrorAction SilentlyContinue
    }
    throw
}

if (Test-Path -LiteralPath $pastaAppAnterior) {
    Remove-Item -LiteralPath $pastaAppAnterior -Recurse -Force
}

# 8. Copiar scripts operacionais para a raiz
foreach ($nomeScript in @('balcao.ico', 'iniciar-oculto.vbs', 'abrir-painel.ps1', 'atualizar.bat', 'desinstalar.bat')) {
    $origemApp = Join-Path $pastaApp "scripts\$nomeScript"
    $origemLocal = Join-Path $PSScriptRoot $nomeScript
    $origem = if (Test-Path -LiteralPath $origemApp -PathType Leaf) {
        $origemApp
    } elseif (Test-Path -LiteralPath $origemLocal -PathType Leaf) {
        $origemLocal
    } else {
        $null
    }
    if (-not $origem) {
        throw "Script operacional ausente: $nomeScript"
    }
    Copy-Item -LiteralPath $origem -Destination (Join-Path $raiz $nomeScript) -Force
}

# 9. Criar atalhos BalcãoOS.lnk
$psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path -LiteralPath $psExe -PathType Leaf)) {
    $psExe = 'powershell.exe'
}
$abrirPainel = Join-Path $raiz 'abrir-painel.ps1'
$argsAtalho = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$abrirPainel`""

if ($modoTeste) {
    Criar-Atalho -Pasta (Join-Path $raiz '_atalhos\Desktop') -TargetPath $psExe -Arguments $argsAtalho -WorkingDirectory $raiz -IconLocation "$raiz\balcao.ico,0"
    Criar-Atalho -Pasta (Join-Path $raiz '_atalhos\Programs') -TargetPath $psExe -Arguments $argsAtalho -WorkingDirectory $raiz -IconLocation "$raiz\balcao.ico,0"
    Write-Output "Instalação de teste concluída em $raiz (sem tarefa agendada e sem servidor na porta 3000)."
    return
}

Criar-Atalho -Pasta ([Environment]::GetFolderPath('DesktopDirectory')) -TargetPath $psExe -Arguments $argsAtalho -WorkingDirectory $raiz -IconLocation "$raiz\balcao.ico,0"
Criar-Atalho -Pasta ([Environment]::GetFolderPath('Programs')) -TargetPath $psExe -Arguments $argsAtalho -WorkingDirectory $raiz -IconLocation "$raiz\balcao.ico,0"

# 10. Registrar/atualizar tarefa agendada e iniciar serviço
$usuario = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
$vbs = Join-Path $raiz 'iniciar-oculto.vbs'
$acao = New-ScheduledTaskAction -Execute $wscript -Argument ('"' + $vbs + '"') -WorkingDirectory $raiz
$gatilho = New-ScheduledTaskTrigger -AtLogOn -User $usuario
$principal = New-ScheduledTaskPrincipal -UserId $usuario -LogonType Interactive -RunLevel Limited
$opcoes = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

Register-ScheduledTask -TaskName $nomeTarefa -TaskPath '\' -Action $acao -Trigger $gatilho -Settings $opcoes -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $nomeTarefa -TaskPath '\'

$limiteInicio = (Get-Date).AddSeconds(30)
do {
    try {
        $status = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/status' -UseBasicParsing -TimeoutSec 5
        $tarefaAtual = Get-ScheduledTask -TaskPath '\' -TaskName $nomeTarefa -ErrorAction SilentlyContinue
        if ($status.impressora -and $tarefaAtual -and $tarefaAtual.State -eq 'Running') {
            Write-Output 'BalcãoOS disponível em http://localhost:3000/'
            return
        }
    } catch {
        if ($_.Exception -isnot [Net.WebException]) {
            throw
        }
    }
    Start-Sleep -Milliseconds 500
} while ((Get-Date) -lt $limiteInicio)

throw 'O painel não respondeu em 30 segundos. Confira o Agendador de Tarefas e data\logs.'
