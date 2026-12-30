import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { compararSemver } from "../dist/atualizacao.js";

function zipSimulado() {
  return Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64, 0x41)]);
}

function release(tag, urlZip = "https://github.com/balcao-os/balcao-os/releases/download/" + tag + "/balcao-win-x64.zip") {
  return {
    tag_name: tag,
    published_at: "2026-12-27T00:00:00Z",
    html_url: "https://github.com/balcao-os/balcao-os/releases/tag/" + tag,
    assets: [{ name: "balcao-win-x64.zip", browser_download_url: urlZip, size: 68 }]
  };
}

test("compararSemver ordena versões estáveis e pré-lançamentos", () => {
  assert.equal(compararSemver("0.2.0", "0.1.0"), 1);
  assert.equal(compararSemver("v1.0.0", "1.0.0"), 0);
  assert.equal(compararSemver("1.0.0-beta.1", "1.0.0"), -1);
  assert.equal(compararSemver("1.0.0-beta.2", "1.0.0-beta.10"), -1);
  assert.equal(compararSemver("0.1.0", "0.1.1"), -1);
});

function limparServidor(t, pasta, servidor, eventos) {
  const fechado = new Promise(resolve => servidor.once("close", resolve));
  t.after(async () => {
    eventos.encerrar();
    if (servidor.listening) servidor.close();
    await fechado;
    rmSync(pasta, { recursive: true, force: true });
  });
  return fechado;
}

async function testarConsulta(t) {
  const { iniciar } = await import("../dist/main.js");
  const pasta = mkdtempSync(join(tmpdir(), "balcao-upd-check-"));
  let tag = "v0.9.0";
  const { servidor, eventos } = await iniciar(pasta, 0, async () => async () => {}, {}, {
    atualizacao: {
      versaoAtual: "0.1.0",
      enviar: async () => Response.json(release(tag))
    }
  });
  limparServidor(t, pasta, servidor, eventos);
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const disp = await (await fetch(origin + "/api/atualizacao")).json();
  const status = await (await fetch(origin + "/api/status")).json();
  assert.equal(status.versao_atual, JSON.parse(readFileSync("package.json")).version);
  assert.equal(disp.disponivel, true);
  assert.equal(disp.versao_atual, "0.1.0");
  assert.equal(disp.versao_disponivel, "0.9.0");
  assert.equal(disp.asset_nome, "balcao-win-x64.zip");

  tag = "v0.1.0";
  const atual = await (await fetch(origin + "/api/atualizacao")).json();
  assert.equal(atual.disponivel, false);
  assert.equal(atual.versao_disponivel, "0.1.0");
}

async function testarPacoteInvalido(t) {
  const { iniciar } = await import("../dist/main.js");
  const pasta = mkdtempSync(join(tmpdir(), "balcao-upd-bad-"));
  let chamado = false;
  const { servidor, eventos } = await iniciar(pasta, 0, async () => async () => {}, {}, {
    atualizacao: {
      versaoAtual: "0.1.0",
      enviar: async url => String(url).endsWith("/latest")
        ? Response.json(release("v0.2.0"))
        : new Response("nao-e-zip", { status: 200 }),
      disparar: () => { chamado = true; }
    }
  });
  limparServidor(t, pasta, servidor, eventos);
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const res = await fetch(origin + "/api/atualizacao/aplicar", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).mensagem, "Pacote de atualização inválido.");
  assert.equal(chamado, false);
  assert.equal(servidor.listening, true);
  assert.match(readFileSync(join(pasta, "logs", "balcao.log"), "utf8"), /falha_atualizacao/);
}

async function testarAplicacao(t) {
  const { iniciar } = await import("../dist/main.js");
  const pasta = mkdtempSync(join(tmpdir(), "balcao-upd-ok-"));
  const raizSimulada = join(pasta, "app");
  let disparo;
  const { servidor, db, eventos } = await iniciar(pasta, 0, async () => async () => {}, {}, {
    atualizacao: {
      versaoAtual: "0.1.0",
      raizApp: raizSimulada,
      enviar: async url => String(url).endsWith("/latest")
        ? Response.json(release("v0.2.0"))
        : new Response(zipSimulado(), { status: 200 }),
      disparar: (zip, raiz, pid) => {
        disparo = { zip, raiz, pid };
      }
    }
  });
  const fechado = limparServidor(t, pasta, servidor, eventos);
  t.after(() => {
    if (disparo?.zip) rmSync(dirname(disparo.zip), { recursive: true, force: true });
  });
  const origin = "http://127.0.0.1:" + servidor.address().port;
  const res = await fetch(origin + "/api/atualizacao/aplicar", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(res.status, 202);
  const corpo = await res.json();
  assert.equal(corpo.iniciada, true);
  assert.equal(corpo.versao_destino, "0.2.0");
  assert.equal(existsSync(corpo.backup), true);
  await fechado;
  assert.equal(servidor.listening, false);
  assert.equal(db.open, false);
  assert.ok(disparo);
  assert.equal(disparo.raiz, pasta);
  assert.equal(disparo.pid, process.pid);
  assert.equal(existsSync(disparo.zip), true);
  assert.equal(readdirSync(join(pasta, "backups")).length >= 1, true);
  assert.match(readFileSync(join(pasta, "logs", "balcao.log"), "utf8"), /atualizacao_iniciada/);
}

function instalacaoTemporaria(t) {
  const raiz = mkdtempSync(join(tmpdir(), "balcao teste "));
  t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 40, retryDelay: 150 }));
  // Isolar o mutex por instalação sem disputar o atalho real da sessão do Windows.
  const script = readFileSync("scripts/abrir-painel.ps1", "utf8");
  const nome = "Local\\BalcaoOS_Launcher";
  assert.ok(script.includes("'" + nome + "'"));
  const mutex = nome + "-" + raiz.slice(-6);
  writeFileSync(join(raiz, "abrir-painel.ps1"), script.replace(nome, mutex));
  return { raiz, mutex };
}

const executar = promisify(execFile);
async function executarPS(cwd, comando) {
  const { stdout } = await executar("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-Command", comando
  ], { cwd, windowsHide: true, encoding: "utf8", timeout: 10000 });
  return stdout;
}

test("scripts do atalho, atualização e instalação mantêm UTF-8 com BOM", () => {
  for (const nome of ["abrir-painel", "atualizar", "instalar-balcao-os"]) {
    assert.equal(readFileSync("scripts/" + nome + ".ps1").subarray(0, 3).toString("hex"), "efbbbf", nome);
  }
});

describe("Atualização e atalho", { concurrency: true }, () => {
  // Os POSTs compartilham o estado do atualizador. Serializar apenas os testes HTTP.
  describe("HTTP", { concurrency: false }, () => {
    test("GET /api/atualizacao informa versão disponível ou atualizada", testarConsulta);
    test("POST /api/atualizacao/aplicar rejeita payload não-ZIP sem encerrar o servidor", testarPacoteInvalido);
    test("POST /api/atualizacao/aplicar valida ZIP, cria backup, dispara script e encerra limpo", testarAplicacao);
  });
  const windows = { skip: process.platform !== "win32" };
  test("atalho encerra sem abrir processos quando outro processo detém o mutex", windows, testarMutex);
  test("atalho filtra processos e restaura a janela minimizada sem abrir outra", windows, testarJanela);
  test("atalho no PowerShell 5.1 aguarda a porta e evita iniciar duas vezes", windows, testarPorta);
});

async function testarMutex(t) {
  const { raiz, mutex } = instalacaoTemporaria(t);
  const saida = await executarPS(raiz, String.raw`
    $ErrorActionPreference = 'Stop'
    $mutex = [Threading.Mutex]::new($false, '${mutex}')
    if (-not $mutex.WaitOne(5000)) { throw 'mutex ocupado' }
    try {
        $codigo = 'function Start-Process { exit 42 }; & .\abrir-painel.ps1; exit $LASTEXITCODE'
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command $codigo
        if ($LASTEXITCODE -ne 0) { throw "launcher: $LASTEXITCODE" }
        Write-Output 'ok'
    } finally {
        $mutex.ReleaseMutex()
        $mutex.Dispose()
    }
  `);
  assert.equal(saida.trim(), "ok");
}

async function testarJanela(t) {
  const { raiz } = instalacaoTemporaria(t);
  const saida = await executarPS(raiz, String.raw`
    $ErrorActionPreference = 'Stop'
    function Start-Process { throw 'abertura indevida' }
    Add-Type -AssemblyName System.Windows.Forms
    $form = [Windows.Forms.Form]::new()
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try {
        $listener.Start()
        $form.Text = 'BalcãoOS · Operação de Balcão'
        $form.Show()
        $form.WindowState = 'Minimized'
        [Windows.Forms.Application]::DoEvents()
        if ($form.WindowState -ne 'Minimized') { throw 'estado inicial' }
        $url = "http://localhost:$($listener.LocalEndpoint.Port)/"
        & .\abrir-painel.ps1 -Url $url -ProcessosNavegador @('powershell')
        if ($LASTEXITCODE -ne 0 -or [BalcaoOS.LauncherJanela]::IsIconic($form.Handle)) { throw 'restaurar' }
        $form.Text += " $([guid]::NewGuid())"
        $form.WindowState = 'Minimized'
        if (-not [BalcaoOS.LauncherJanela]::IsIconic($form.Handle)) { throw 'minimizar' }
        $padrao = @('msedge', 'chrome', 'chromium', 'brave')
        if ([BalcaoOS.LauncherJanela]::EncontrarJanela($form.Text, $padrao) -ne [IntPtr]::Zero) { throw 'filtro' }
        & .\abrir-painel.ps1 -Url $url -TituloJanela $form.Text -ProcessosNavegador @('powershell')
        if ($LASTEXITCODE -ne 0 -or [BalcaoOS.LauncherJanela]::IsIconic($form.Handle)) { throw 'restaurar' }
        Write-Output 'ok'
    } finally {
        $form.Close()
        $form.Dispose()
        $listener.Stop()
    }
  `);
  assert.equal(saida.trim(), "ok");
}

async function testarPorta(t) {
  const { raiz } = instalacaoTemporaria(t);
  copyFileSync("scripts/iniciar-oculto.vbs", join(raiz, "iniciar-oculto.vbs"));
  // Porta efêmera real. Simular processos e liberar a porta só após uma espera.
  const saida = await executarPS(raiz, String.raw`
    $ErrorActionPreference = 'Stop'
    if ($PSVersionTable.PSVersion.Major -ne 5 -or $PSVersionTable.PSVersion.Minor -ne 1) { throw 'PS 5.1' }
    $base = $PWD.Path
    $env:ProgramFiles = $base
    [Environment]::SetEnvironmentVariable('ProgramFiles(x86)', $base)
    $env:LOCALAPPDATA = $base
    $chrome = Join-Path $base 'Google\Chrome\Application\chrome.exe'
    New-Item -ItemType File -Path $chrome -Force | Out-Null
    function Get-Command { }
    function Get-Process {
        if ($caso -eq 'iniciando') { [pscustomobject]@{ Path = "$base\runtime\node.exe" } }
    }
    function Start-Sleep {
        param($Milliseconds)
        if ($caso -eq 'ativo' -or $listener.Server.IsBound) { throw 'espera indevida' }
        $listener.Start()
    }
    function Start-Process {
        param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, [switch]$PassThru)
        if ($FilePath -eq $chrome) {
            if (-not $listener.Pending() -or $ArgumentList[0] -ne "--app=$endereco") { throw 'abertura prematura' }
            Write-Host "abriu-$caso"
        } elseif ($FilePath -eq "$env:SystemRoot\System32\wscript.exe") {
            if ($WindowStyle -ne 'Hidden' -or $ArgumentList -notcontains ('"{0}\iniciar-oculto.vbs"' -f $base)) { throw 'VBS' }
            Write-Host 'vbs'
            return [pscustomobject]@{} | Add-Member ScriptMethod WaitForExit {
                param($limite)
                if ($limite -ne 250) { throw 'limite VBS' }
                return $false
            } -PassThru
        } elseif ($FilePath -eq "$base\runtime\node.exe") {
            if ($WindowStyle -ne 'Hidden' -or $WorkingDirectory -ne "$base\app" -or
                $env:BALCAO_DATA_DIR -ne "$base\data" -or $ArgumentList -ne ('"{0}\app\dist\main.js"' -f $base)) { throw 'Node' }
            Write-Host 'node'
        } else { throw 'processo inesperado' }
    }
    foreach ($caso in 'ativo','iniciando','parado','direto') {
        $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
        $listener.Start()
        $porta = $listener.LocalEndpoint.Port
        $endereco = "http://localhost:$porta/"
        if ($caso -ne 'ativo') {
            $listener.Stop()
            $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $porta)
        }
        if ($caso -eq 'direto') { Remove-Item -LiteralPath '.\iniciar-oculto.vbs' }
        try { & '.\abrir-painel.ps1' -Url $endereco -TituloJanela "BalcaoOS-Teste-Isolado-$([guid]::NewGuid())" } finally { $listener.Stop() }
    }
  `);
  assert.deepEqual(saida.trim().split(/\r?\n/), [
    "abriu-ativo", "abriu-iniciando", "vbs", "abriu-parado", "node", "abriu-direto"
  ]);
}

test("ícones congelados têm estrutura SVG, PNG RGBA e ICO com 16 camadas", () => {
  assert.match(readFileSync("public/icone.svg", "utf8"), /<svg\b/);
  const png = readFileSync("public/icone.png");
  assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16), 2000);
  assert.equal(png.readUInt32BE(20), 2000);
  assert.equal(png[24], 8);
  assert.equal(png[25], 6);
  assert.equal(png.toString("ascii", -8 + png.length, png.length - 4), "IEND");
  const ico = readFileSync("scripts/balcao.ico");
  assert.equal(ico.toString("hex", 0, 6), "000001001000");
  for (let i = 0; i < 16; i++) {
    const pos = 6 + i * 16;
    const inicio = ico.readUInt32LE(pos + 12);
    const tamanho = ico.readUInt32LE(pos + 8);
    assert.ok(inicio >= 6 + 16 * 16 && tamanho > 0 && inicio + tamanho <= ico.length);
  }
});
