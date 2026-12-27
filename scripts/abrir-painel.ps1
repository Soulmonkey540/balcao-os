param(
    [string]$Url = 'http://localhost:3000/'
)
$ErrorActionPreference = 'Stop'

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
$local = $env:LOCALAPPDATA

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
            $(if ($local) { Join-Path $local 'Google\Chrome\Application\chrome.exe' })
        )
    },
    @{
        Comando = 'brave.exe'
        Caminhos = @(
            $(if ($pf) { Join-Path $pf 'BraveSoftware\Brave-Browser\Application\brave.exe' }),
            $(if ($local) { Join-Path $local 'BraveSoftware\Brave-Browser\Application\brave.exe' })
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
