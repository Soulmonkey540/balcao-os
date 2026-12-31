$ErrorActionPreference = 'Stop'
$raiz = $env:BALCAO_UPD_RAIZ.TrimEnd('\')
$app = Join-Path $raiz 'app'
$node = Join-Path $raiz 'runtime\node.exe'
$env:BALCAO_DATA_DIR = Join-Path $raiz 'data'
$logs = Join-Path $env:BALCAO_DATA_DIR 'logs'
[IO.Directory]::CreateDirectory($logs) | Out-Null
$log = Join-Path $logs 'atualizacao.log'

function Registrar-Etapa([string]$texto) {
    try {
        [IO.File]::AppendAllText($log, "$([DateTime]::UtcNow.ToString('o')) $texto" + [Environment]::NewLine)
    } catch {
        # Uma falha de escrita durante a troca não pode interromper a recuperação.
        if (-not $aguardando) { throw }
        [Console]::Error.WriteLine($texto)
    }
}

function Mover-Pasta([string]$origem, [string]$destino) {
    for ($i = 1; ; $i++) {
        try {
            [IO.Directory]::Move($origem, $destino)
            return
        } catch {
            Registrar-Etapa "Tentativa $i de mover $origem para $destino falhou. $($_.Exception.GetBaseException().Message)"
            if ($i -ge 20) { throw }
            Start-Sleep -Milliseconds 500
        }
    }
}

$trabalho = Join-Path $raiz ("temp\update-" + [guid]::NewGuid())
$novo = Join-Path $trabalho 'novo'
$anterior = Join-Path $trabalho 'anterior'
$reiniciar = $false
$aguardando = $false
$preservar = $false
$codigo = 1
try {
    Registrar-Etapa 'Início da atualização'
    if (-not (Test-Path -LiteralPath $node -PathType Leaf)) { throw 'Runtime ausente.' }
    if (-not (Test-Path -LiteralPath $env:BALCAO_UPD_ZIP -PathType Leaf)) { throw 'ZIP ausente.' }
    [IO.Directory]::CreateDirectory($trabalho) | Out-Null
    Registrar-Etapa "Aguardando encerramento do PID $env:BALCAO_UPD_PID"
    $aguardando = $true
    if ($env:BALCAO_UPD_PRONTO) { [IO.File]::WriteAllText($env:BALCAO_UPD_PRONTO, 'ok') }
    if ($env:BALCAO_UPD_PID) {
        $processo = Get-Process -Id ([int]$env:BALCAO_UPD_PID) -ErrorAction SilentlyContinue
        if ($processo -and -not $processo.WaitForExit(30000)) { throw 'PID ainda ativo após 30 segundos.' }
    }
    $reiniciar = $env:BALCAO_UPD_SEM_TAREFA -ne '1'
    Registrar-Etapa 'Extraindo o ZIP'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($env:BALCAO_UPD_ZIP, $novo)

    Registrar-Etapa 'Validando estrutura e módulos'
    foreach ($rel in @(
        'package.json', 'dist\main.js', 'public\index.html', 'public\apps\catalogo\index.html',
        'migrations\001_inicial.sql', 'migrations\002_corte.sql', 'migrations\003_onboarding.sql',
        'migrations\004_cliente_telefone.sql', 'migrations\005_limpeza_pedidos.sql',
        'migrations\006_ia_rigor.sql', 'migrations\007_operacao_v13.sql', 'scripts\balcao.ico',
        'scripts\abrir-painel.ps1',
        'scripts\preparar.mjs', 'scripts\imprimir-raw.ps1', 'scripts\atualizar.ps1',
        'node_modules\better-sqlite3\build\Release\better_sqlite3.node'
    )) {
        if (-not (Test-Path -LiteralPath (Join-Path $novo $rel) -PathType Leaf)) { throw "Pacote incompleto. Falta $rel." }
    }
    $versao = (Get-Content -LiteralPath "$novo\package.json" -Raw -Encoding UTF8 | ConvertFrom-Json).version
    if (-not $versao -or ($env:BALCAO_UPD_VERSAO -and $versao -cne $env:BALCAO_UPD_VERSAO)) {
        throw "Versão do ZIP divergente da versão esperada $env:BALCAO_UPD_VERSAO."
    }
    Push-Location -LiteralPath $novo
    try {
        & $node --input-type=module -e "import { abrirBanco } from './dist/db/conexao.js'; import './dist/main.js'; import '@whiskeysockets/baileys'; (await abrirBanco(':memory:')).close()"
        if ($LASTEXITCODE -ne 0) { throw "Validação de módulos falhou (Node $LASTEXITCODE)." }
    } finally { Pop-Location }

    $scripts = 'balcao.ico', 'abrir-painel.ps1', 'iniciar-oculto.vbs', 'desinstalar.bat', 'atualizar.bat'
    foreach ($nome in $scripts) {
        Registrar-Etapa "Preparando cópia de $nome"
        [IO.File]::Copy("$novo\scripts\$nome", "$trabalho\$nome")
    }
    Registrar-Etapa "Trocando app pela versão $versao"
    $copiados = @()
    Mover-Pasta $app $anterior
    $preservar = $true
    try {
        Mover-Pasta $novo $app
        foreach ($nome in $scripts) {
            Registrar-Etapa "Substituindo $nome"
            if ([IO.File]::Exists("$raiz\$nome")) {
                [IO.File]::Replace("$trabalho\$nome", "$raiz\$nome", "$trabalho\$nome.bak")
            } else {
                [IO.File]::Move("$trabalho\$nome", "$raiz\$nome")
            }
            $copiados += $nome
        }
        Registrar-Etapa 'Preparando banco local'
        & $node "$app\scripts\preparar.mjs" | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Falha em preparar.mjs (Node $LASTEXITCODE)." }
    } catch {
        Registrar-Etapa "Falha na troca. $($_.Exception.Message) Restaurando versão anterior."
        if ([IO.Directory]::Exists($app)) { Mover-Pasta $app $novo }
        Mover-Pasta $anterior $app
        foreach ($nome in $copiados) {
            if ([IO.File]::Exists("$trabalho\$nome.bak")) {
                [IO.File]::Replace("$trabalho\$nome.bak", "$raiz\$nome", "$trabalho\$nome.rejeitado")
            } else {
                [IO.File]::Delete("$raiz\$nome")
            }
        }
        $preservar = $false
        throw
    }
    $preservar = $false
    if ($env:BALCAO_UPD_SEM_TAREFA -eq '1') {
        $pastas = @((Join-Path $raiz '_atalhos\Desktop'), (Join-Path $raiz '_atalhos\Programs'))
        if ($env:BALCAO_UPD_ATALHOS) { $pastas = $env:BALCAO_UPD_ATALHOS -split ';' }
    } else {
        $pastas = @([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs'))
    }
    foreach ($pasta in $pastas) {
        if ([string]::IsNullOrWhiteSpace($pasta)) { continue }
        try {
            $arquivo = Join-Path $pasta 'BalcãoOS.lnk'
            if (![IO.File]::Exists($arquivo)) { continue }
            $atalho = (New-Object -ComObject WScript.Shell).CreateShortcut($arquivo)
            if ($atalho.WorkingDirectory -eq $raiz -or $atalho.Arguments -match ([regex]::Escape($raiz) + '\\')) {
                $atalho.IconLocation = "$raiz\balcao.ico,0"
                $atalho.Save()
            }
        } catch {
            Registrar-Etapa 'Não foi possível atualizar o ícone de um atalho.'
        }
    }
    Registrar-Etapa "Sucesso na instalação da versão $versao"
    $codigo = 0
} catch {
    Registrar-Etapa "Erro na linha $($_.InvocationInfo.ScriptLineNumber). $($_.Exception.Message)"
} finally {
    if ($reiniciar -and [IO.Directory]::Exists($app)) {
        try {
            Registrar-Etapa 'Iniciando tarefa BalcaoOS'
            Start-ScheduledTask -TaskName 'BalcaoOS' -TaskPath '\'
        } catch {
            Registrar-Etapa "Erro ao reiniciar. $($_.Exception.Message)"
            $codigo = 1
        }
    }
    # Conservar a cópia recuperável se não foi possível concluir o rollback.
    if (-not $preservar) {
        Remove-Item -LiteralPath $trabalho -Recurse -Force -ErrorAction SilentlyContinue
    }
}
exit $codigo
