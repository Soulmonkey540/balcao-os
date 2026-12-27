param(
    [string]$Url = 'http://localhost:3000/'
)
$ErrorActionPreference = 'Stop'
$raiz = $PSScriptRoot
$porta = ([uri]$Url).Port

function Testar-Painel {
    # O servidor escuta somente em IPv4, mesmo quando a URL usa localhost.
    $cliente = [System.Net.Sockets.TcpClient]::new()
    try {
        return $cliente.ConnectAsync([System.Net.IPAddress]::Loopback, $porta).Wait(200)
    } catch {
        return $false
    } finally {
        $cliente.Dispose()
    }
}

function Iniciar-Servidor {
    $node = Join-Path $raiz 'runtime\node.exe'
    $app = Join-Path $raiz 'app'
    $main = Join-Path $app 'dist\main.js'
    $vbs = Join-Path $raiz 'iniciar-oculto.vbs'
    if (Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $node }) {
        return
    }
    if (Test-Path -LiteralPath $vbs -PathType Leaf) {
        try {
            $hostVbs = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\wscript.exe') -ArgumentList @('//B', ('"{0}"' -f $vbs)) -WorkingDirectory $raiz -WindowStyle Hidden -PassThru
            # O VBS aguarda o Node. Uma falha imediata permite tentar sem o WSH.
            if (-not $hostVbs.WaitForExit(250) -or $hostVbs.ExitCode -eq 0) { return }
        } catch {
            # Windows Script Host pode estar desabilitado.
        }
    }
    $env:BALCAO_DATA_DIR = Join-Path $raiz 'data'
    Start-Process -FilePath $node -ArgumentList ('"{0}"' -f $main) -WorkingDirectory $app -WindowStyle Hidden
}

function Aguardar-Painel {
    if (Testar-Painel) { return $true }

    # Serializar cliques inclusive no intervalo entre o WScript e o Node.
    $trava = [System.Threading.Mutex]::new($false, "Local\BalcaoOS-Painel-$porta")
    $adquirida = $false
    $tempo = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        try {
            $adquirida = $trava.WaitOne(15000)
        } catch [System.Threading.AbandonedMutexException] {
            $adquirida = $true
        }
        if (Testar-Painel) { return $true }
        if (-not $adquirida) { return $false }
        Iniciar-Servidor
        do {
            if (Testar-Painel) { return $true }
            Start-Sleep -Milliseconds 250
        } while ($tempo.ElapsedMilliseconds -lt 15000)
        return $false
    } finally {
        if ($adquirida) { $trava.ReleaseMutex() }
        $trava.Dispose()
    }
}

if (-not (Aguardar-Painel)) { exit 1 }

function Resolver-Navegador {
    param(
        [string]$Comando,
        [string[]]$Caminhos
    )
    $encontrado = Get-Command -Name $Comando -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($encontrado -and $encontrado.Source -and (Test-Path -LiteralPath $encontrado.Source -PathType Leaf)) {
        return $encontrado.Source
    }
    foreach ($caminho in $Caminhos) {
        if ($caminho -and (Test-Path -LiteralPath $caminho -PathType Leaf)) {
            return $caminho
        }
    }
    return $null
}

$pf = $env:ProgramFiles
$pf86 = ${env:ProgramFiles(x86)}
$localAppData = $env:LOCALAPPDATA

$candidatos = @(
    @{
        Comando = 'msedge.exe'
        Caminhos = @(
            $(if ($pf86) { Join-Path $pf86 'Microsoft\Edge\Application\msedge.exe' }),
            $(if ($pf) { Join-Path $pf 'Microsoft\Edge\Application\msedge.exe' })
        )
    },
    @{
        Comando = 'chrome.exe'
        Caminhos = @(
            $(if ($pf) { Join-Path $pf 'Google\Chrome\Application\chrome.exe' }),
            $(if ($pf86) { Join-Path $pf86 'Google\Chrome\Application\chrome.exe' }),
            $(if ($localAppData) { Join-Path $localAppData 'Google\Chrome\Application\chrome.exe' })
        )
    },
    @{
        Comando = 'brave.exe'
        Caminhos = @(
            $(if ($pf) { Join-Path $pf 'BraveSoftware\Brave-Browser\Application\brave.exe' }),
            $(if ($localAppData) { Join-Path $localAppData 'BraveSoftware\Brave-Browser\Application\brave.exe' })
        )
    }
)

$argApp = if ($Url -match '\s') { "--app=`"$Url`"" } else { "--app=$Url" }

foreach ($item in $candidatos) {
    $exe = Resolver-Navegador -Comando $item.Comando -Caminhos $item.Caminhos
    if ($exe) {
        Start-Process -FilePath $exe -ArgumentList @($argApp) | Out-Null
        exit 0
    }
}

Start-Process -FilePath $Url | Out-Null
