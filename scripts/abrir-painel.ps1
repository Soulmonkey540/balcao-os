param(
    [string]$Url = 'http://localhost:3000/',
    [string]$TituloJanela = 'BalcãoOS',
    [string[]]$ProcessosNavegador = @('msedge', 'chrome', 'chromium', 'brave')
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

function Aguardar-Janela {
    $tempo = [Diagnostics.Stopwatch]::StartNew()
    while ($tempo.ElapsedMilliseconds -lt 5000) {
        if ([BalcaoOS.LauncherJanela]::EncontrarJanela($TituloJanela, $ProcessosNavegador) -ne [IntPtr]::Zero) { return }
        if ($tempo.ElapsedMilliseconds -gt 4900) { return }
        [System.Threading.Thread]::Sleep(100)
    }
}

$mutex = [System.Threading.Mutex]::new($false, 'Local\BalcaoOS_Launcher')
$travaAdquirida = $false
try {
    try {
        $travaAdquirida = $mutex.WaitOne(0)
    } catch [System.Threading.AbandonedMutexException] {
        $travaAdquirida = $true
    }
    if (-not $travaAdquirida) { exit 0 }

    if (-not ('BalcaoOS.LauncherJanela' -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace BalcaoOS {
    public static class LauncherJanela {
        const int SW_RESTORE = 9, SW_SHOW = 5;
        delegate bool Callback(IntPtr janela, IntPtr dados);
        [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr dados);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
        [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr h);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder texto, int tamanho);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int comando);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool AttachThreadInput(uint origem, uint destino, bool anexar);
        [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();

        public static IntPtr EncontrarJanela(string tituloTrecho, string[] processosPermitidos) {
            IntPtr encontrada = IntPtr.Zero;
            EnumWindows(delegate(IntPtr janela, IntPtr dados) {
                if (!IsWindowVisible(janela)) return true;
                int tamanho = GetWindowTextLength(janela);
                if (tamanho == 0) return true;
                var texto = new StringBuilder(tamanho + 1);
                GetWindowText(janela, texto, texto.Capacity);
                if (texto.ToString().IndexOf(tituloTrecho, StringComparison.OrdinalIgnoreCase) < 0) return true;

                uint pid;
                if (GetWindowThreadProcessId(janela, out pid) == 0) return true;
                try {
                    using (Process p = Process.GetProcessById((int)pid)) {
                        string nome = p.ProcessName;
                        if (!Array.Exists(processosPermitidos, x => String.Equals(x, nome, StringComparison.OrdinalIgnoreCase))) return true;
                    }
                } catch (ArgumentException) { return true; }
                  catch (InvalidOperationException) { return true; }
                  catch (System.ComponentModel.Win32Exception) { return true; }
                encontrada = janela;
                return false;
            }, IntPtr.Zero);
            return encontrada;
        }

        public static void FocarJanela(IntPtr hWnd) {
            ShowWindow(hWnd, IsIconic(hWnd) || !IsZoomed(hWnd) ? SW_RESTORE : SW_SHOW);
            AllowSetForegroundWindow(unchecked((int)0xFFFFFFFF));
            BringWindowToTop(hWnd);
            if (SetForegroundWindow(hWnd)) return;

            uint pid;
            uint atual = GetCurrentThreadId();
            uint foco = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
            uint alvo = GetWindowThreadProcessId(hWnd, out pid);
            bool ligadoFoco = false, ligadoAlvo = false;
            try {
                ligadoFoco = foco != 0 && foco != atual && AttachThreadInput(atual, foco, true);
                ligadoAlvo = alvo != 0 && alvo != atual && alvo != foco && AttachThreadInput(atual, alvo, true);
                BringWindowToTop(hWnd);
                SetForegroundWindow(hWnd);
            } finally {
                if (ligadoAlvo) AttachThreadInput(atual, alvo, false);
                if (ligadoFoco) AttachThreadInput(atual, foco, false);
            }
        }

        public static bool FocarExistente(string tituloTrecho, string[] processosPermitidos) {
            IntPtr janela = EncontrarJanela(tituloTrecho, processosPermitidos);
            if (janela == IntPtr.Zero) return false;
            FocarJanela(janela);
            // O Windows pode negar o foco. A janela ainda existe.
            return true;
        }
    }
}
"@
    }

    if (-not (Aguardar-Painel)) { exit 1 }
    if ([BalcaoOS.LauncherJanela]::FocarExistente($TituloJanela, $ProcessosNavegador)) { exit 0 }

    foreach ($item in $candidatos) {
        $exe = Resolver-Navegador -Comando $item.Comando -Caminhos $item.Caminhos
        if ($exe) {
            $proc = Start-Process -FilePath $exe -ArgumentList @($argApp) -PassThru
            if ($null -ne $proc) { Aguardar-Janela }
            exit 0
        }
    }

    $proc = Start-Process -FilePath $Url -PassThru
    if ($null -ne $proc) { Aguardar-Janela }
} finally {
    if ($travaAdquirida) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
