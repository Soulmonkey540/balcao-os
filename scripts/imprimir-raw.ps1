param([Parameter(Mandatory)][string]$Nome, [Parameter(Mandatory)][int]$Tamanho)
$ErrorActionPreference = 'Stop'
$codigo = 10
$impressora = [IntPtr]::Zero
$documento = $false
$pagina = $false
try {
    if ($Nome -notmatch '^\\\\localhost\\[^\\/:*?"<>|\x00-\x1f]+$' -or $Tamanho -le 0) { exit 10 }
    $memoria = New-Object System.IO.MemoryStream
    [Console]::OpenStandardInput().CopyTo($memoria)
    $bytes = $memoria.ToArray()
    $memoria.Dispose()
    if ($bytes.Length -ne $Tamanho) { exit 10 }

    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Spool {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct Doc { public string nome, arquivo, tipo; }
    [DllImport("winspool.drv", CharSet = CharSet.Unicode)]
    public static extern bool OpenPrinter(string nome, out IntPtr h, IntPtr defaults);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode)]
    public static extern int StartDocPrinter(IntPtr h, int nivel, ref Doc doc);
    [DllImport("winspool.drv")] public static extern bool StartPagePrinter(IntPtr h);
    [DllImport("winspool.drv")] public static extern bool WritePrinter(IntPtr h, byte[] dados, int tamanho, out int escritos);
    [DllImport("winspool.drv")] public static extern bool EndPagePrinter(IntPtr h);
    [DllImport("winspool.drv")] public static extern bool EndDocPrinter(IntPtr h);
    [DllImport("winspool.drv")] public static extern bool ClosePrinter(IntPtr h);
}
"@
    $doc = New-Object Spool+Doc
    $doc.nome = 'BalcaoOS'
    $doc.tipo = 'RAW'
    if (![Spool]::OpenPrinter($Nome, [ref]$impressora, [IntPtr]::Zero)) { throw 'OpenPrinter' }
    if (![Spool]::StartDocPrinter($impressora, 1, [ref]$doc)) { throw 'StartDocPrinter' }
    $documento = $true
    $pagina = [Spool]::StartPagePrinter($impressora)
    if (!$pagina) { throw 'StartPagePrinter' }
    $codigo = 20
    $escritos = 0
    if ([Spool]::WritePrinter($impressora, $bytes, $Tamanho, [ref]$escritos) -and $escritos -eq $Tamanho) {
        $codigo = 0
    }
} catch {
    # Preserva a distinção entre falha anterior à escrita e saída incerta.
} finally {
    if ($pagina -and ![Spool]::EndPagePrinter($impressora)) { $codigo = 20 }
    if ($documento -and ![Spool]::EndDocPrinter($impressora)) { $codigo = 20 }
    if ($impressora -ne [IntPtr]::Zero -and ![Spool]::ClosePrinter($impressora)) { $codigo = 20 }
}
exit $codigo
