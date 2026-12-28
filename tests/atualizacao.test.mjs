import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rm } from "node:fs/promises";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { iniciar } from "../dist/main.js";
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

test("GET /api/atualizacao informa versão disponível ou atualizada", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "balcao-upd-check-"));
  let tag = "v0.9.0";
  const { servidor, eventos } = await iniciar(pasta, 0, async () => async () => {}, {}, {
    atualizacao: {
      versaoAtual: "0.1.0",
      enviar: async () => Response.json(release(tag))
    }
  });
  t.after(async () => {
    eventos.encerrar();
    if (servidor.listening) await new Promise(resolve => servidor.close(resolve));
    rmSync(pasta, { recursive: true, force: true });
  });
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
});

test("POST /api/atualizacao/aplicar rejeita payload não-ZIP sem encerrar o servidor", async t => {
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
  t.after(async () => {
    eventos.encerrar();
    if (servidor.listening) await new Promise(resolve => servidor.close(resolve));
    rmSync(pasta, { recursive: true, force: true });
  });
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
});

test("POST /api/atualizacao/aplicar valida ZIP, cria backup, dispara script e encerra limpo", async t => {
  const pasta = mkdtempSync(join(tmpdir(), "balcao-upd-ok-"));
  const raizSimulada = join(pasta, "app");
  let disparo;
  const { servidor, db } = await iniciar(pasta, 0, async () => async () => {}, {}, {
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
  t.after(() => {
    if (disparo?.zip) rmSync(dirname(disparo.zip), { recursive: true, force: true });
    if (servidor.listening) servidor.close();
    rmSync(pasta, { recursive: true, force: true });
  });
  const fechado = new Promise(resolve => servidor.once("close", resolve));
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
});

const windows = { skip: process.platform !== "win32" };

function instalacaoTemporaria(t) {
  const raiz = mkdtempSync(join(tmpdir(), "balcao teste "));
  t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 40, retryDelay: 150 }));
  return raiz;
}

function executarPS(cwd, comando) {
  return execFileSync("powershell.exe", [
    "-NoProfile", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-Command", comando
  ], { cwd, windowsHide: true, encoding: "utf8", timeout: 30000 });
}

test("atalho no PowerShell 5.1 aguarda a porta e evita iniciar duas vezes", windows, t => {
  const raiz = instalacaoTemporaria(t);
  copyFileSync("scripts/abrir-painel.ps1", join(raiz, "abrir-painel.ps1"));
  copyFileSync("scripts/iniciar-oculto.vbs", join(raiz, "iniciar-oculto.vbs"));
  // Porta efêmera real. Simular processos e liberar a porta só após uma espera.
  const saida = executarPS(raiz, String.raw`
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
            return [Diagnostics.Process]::GetCurrentProcess()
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
        try { & '.\abrir-painel.ps1' -Url $endereco } finally { $listener.Stop() }
    }
  `);
  assert.deepEqual(saida.trim().split(/\r?\n/), [
    "abriu-ativo", "abriu-iniciando", "vbs", "abriu-parado", "node", "abriu-direto"
  ]);
});

test("atualizar.bat substitui os scripts da raiz e preserva data", windows, t => {
  const raiz = instalacaoTemporaria(t);
  function gravar(nome, conteudo = "") {
    const alvo = join(raiz, nome);
    mkdirSync(dirname(alvo), { recursive: true });
    writeFileSync(alvo, conteudo);
  }
  gravar("app/package.json", '{"version":"1.0.0"}');
  gravar("app/scripts/atualizar.ps1", readFileSync("scripts/atualizar.ps1"));
  gravar("data/balcao.db", "banco ficticio");
  gravar("data/auth_baileys/sessao", "sessao ficticia");
  mkdirSync(join(raiz, "runtime"));
  copyFileSync(process.execPath, join(raiz, "runtime/node.exe"));
  copyFileSync("scripts/atualizar.bat", join(raiz, "atualizar.bat"));
  // Pacote mínimo com módulos simulados para não abrir nem migrar um banco real.
  gravar("pacote/package.json", '{"version":"1.0.1","type":"module"}');
  gravar("pacote/dist/main.js");
  gravar("pacote/public/index.html");
  gravar("pacote/public/apps/catalogo/index.html");
  gravar("pacote/scripts/imprimir-raw.ps1");
  gravar("pacote/dist/db/conexao.js", "export function abrirBanco() { return { close() {} }; }");
  gravar("pacote/node_modules/@whiskeysockets/baileys/index.js");
  gravar("pacote/node_modules/better-sqlite3/build/Release/better_sqlite3.node");
  gravar("pacote/scripts/preparar.mjs");
  for (const sql of ["001_inicial", "002_corte", "003_onboarding", "004_cliente_telefone"]) gravar("pacote/migrations/" + sql + ".sql");
  const scripts = ["abrir-painel.ps1", "iniciar-oculto.vbs", "balcao.ico"];
  for (const nome of ["atualizar.bat", "atualizar.ps1", "desinstalar.bat"]) {
    copyFileSync(join("scripts", nome), join(raiz, "pacote/scripts", nome));
  }
  for (const nome of scripts) {
    gravar(nome, "antigo");
    copyFileSync(join("scripts", nome), join(raiz, "pacote/scripts", nome));
  }
  executarPS(raiz, `
    $pasta = New-Item -ItemType Directory -Path '_atalhos/Desktop' -Force
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $pasta 'BalcãoOS.lnk'))
    $link.TargetPath = "$PSHOME/powershell.exe"
    $link.WorkingDirectory = $PWD.Path
    $link.Save()
  `);
  executarPS(raiz, "Compress-Archive -Path pacote/* -DestinationPath pacote.zip -ErrorAction Stop");
  execFileSync("cmd.exe", ["/d", "/c", 'atualizar.bat pacote.zip "" --sem-tarefa'], {
    cwd: raiz, windowsHide: true, windowsVerbatimArguments: true, timeout: 30000
  });
  for (const nome of scripts) {
    assert.deepEqual(readFileSync(join(raiz, nome)), readFileSync(join("scripts", nome)));
  }
  assert.equal(readFileSync(join(raiz, "data/balcao.db"), "utf8"), "banco ficticio");
  assert.equal(readFileSync(join(raiz, "data/auth_baileys/sessao"), "utf8"), "sessao ficticia");

  gravar("pacote/package.json", '{"version":"1.0.2","type":"module"}');
  conferirIcone(raiz, "Desktop");
  gravar("pacote/scripts/balcao.ico", "rejeitado");
  gravar("pacote/scripts/preparar.mjs", "process.exitCode = 7;");
  gravar("pacote/scripts/abrir-painel.ps1", "nao ativar");
  executarPS(raiz, "Compress-Archive -Path pacote/* -DestinationPath erro.zip -ErrorAction Stop");
  assert.throws(() => execFileSync("cmd.exe", ["/d", "/c", 'atualizar.bat erro.zip "" --sem-tarefa'], {
    cwd: raiz, windowsHide: true, windowsVerbatimArguments: true, timeout: 30000
  }), { status: 1 });
  assert.equal(JSON.parse(readFileSync(join(raiz, "app/package.json"))).version, "1.0.1");
  assert.deepEqual(readFileSync(join(raiz, "abrir-painel.ps1")), readFileSync("scripts/abrir-painel.ps1"));
  assert.deepEqual(readFileSync(join(raiz, "balcao.ico")), readFileSync("scripts/balcao.ico"));
  assert.match(readFileSync(join(raiz, "data/logs/atualizacao.log"), "utf8"), /preparar.mjs .*Node 7/);
});

test("pacote preserva os índices do dicionário do Baileys sem distribuir chaves ou pastas data", windows, t => {
  const pasta = join(instalacaoTemporaria(t), "pacote");
  execFileSync(process.execPath, ["scripts/pacote.mjs", pasta], { windowsHide: true });
  const entradas = readdirSync(pasta, { recursive: true, withFileTypes: true });
  assert.ok(!entradas.some(item => item.isDirectory() && /^(data|auth_baileys|logs)$/i.test(item.name)));
  const original = readFileSync("node_modules/protococktail/data/binary.json", "utf8");
  const esperado = original.replace(/AIza[\w-]{35}/g, "__token_omitido__".padEnd(39, "_"));
  const publicado = execFileSync(process.execPath, ["--input-type=module", "-e",
    "import tabela from 'protococktail/binary'; process.stdout.write(JSON.stringify(tabela))"
  ], { cwd: pasta, windowsHide: true, encoding: "utf8" });
  assert.ok(publicado === JSON.stringify(JSON.parse(esperado)));
});

test("ZIP do empacotador atualiza 1.0.0 → 1.0.2 após a saída do Node com cwd em app", windows, async t => {
  const raiz = join(instalacaoTemporaria(t), "Balcão & Loja");
  const projeto = join(raiz, "projeto");
  const app = join(raiz, "app");
  const zip = join(projeto, "pacotes/BalcaoOS-v1.0.2-win-x64.zip");
  const log = join(raiz, "data/logs/atualizacao.log");
  function gravar(nome, conteudo = "") {
    const alvo = join(raiz, nome);
    mkdirSync(dirname(alvo), { recursive: true });
    writeFileSync(alvo, conteudo);
  }
  gravar("app/package.json", '{"version":"1.0.0"}');
  gravar("app/scripts/atualizar.ps1", readFileSync("scripts/atualizar.ps1"));
  gravar("atualizar.bat", Buffer.concat([readFileSync("scripts/atualizar.bat"), Buffer.from("rem antigo\r\n")]));
  gravar("abrir-painel.ps1", "antigo");
  gravar("iniciar-oculto.vbs", "antigo");
  gravar("data/balcao.db", "banco");
  gravar("data/balcao.db-wal", "wal");
  gravar("data/auth_baileys/sessao", "sessao");
  mkdirSync(join(raiz, "runtime"));
  copyFileSync(process.execPath, join(raiz, "runtime/node.exe"));

  // Executar o gerador de release sem tocar em pacotes/ ou no manifesto do projeto real.
  gravar("projeto/package.json", '{"version":"1.0.2","type":"module"}');
  gravar("projeto/package-lock.json", JSON.stringify({ packages: {
    "node_modules/exceljs": {}, "node_modules/better-sqlite3": {}, "node_modules/@whiskeysockets/baileys": {}
  } }));
  gravar("projeto/README.md");
  gravar("projeto/instalar-balcao-os.bat");
  gravar("projeto/dist/main.js");
  gravar("projeto/dist/db/conexao.js", "export function abrirBanco() { return { close() {} }; }");
  gravar("projeto/node_modules/exceljs/index.js");
  gravar("projeto/node_modules/@whiskeysockets/baileys/index.js");
  gravar("projeto/node_modules/better-sqlite3/build/Release/better_sqlite3.node");
  gravar("projeto/public/index.html");
  copyFileSync("public/icone.svg", join(projeto, "public/icone.svg"));
  copyFileSync("public/icone.png", join(projeto, "public/icone.png"));
  gravar("projeto/public/apps/catalogo/index.html");
  gravar("projeto/scripts/preparar.mjs");
  for (const nome of readdirSync("migrations")) gravar("projeto/migrations/" + nome);
  for (const nome of ["pacote.mjs", "balcao.ico", "imprimir-raw.ps1", "instalar-balcao-os.ps1", "iniciar-oculto.vbs",
    "abrir-painel.ps1", "atualizar.bat", "atualizar.ps1", "desinstalar.bat"]) {
    copyFileSync(join("scripts", nome), join(projeto, "scripts", nome));
  }
  execFileSync(process.execPath, ["scripts/pacote.mjs"], { cwd: projeto, windowsHide: true, timeout: 30000 });
  assert.ok(existsSync(zip));
  const teste = join(raiz, "isolada");
  execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
    "scripts/instalar-balcao-os.ps1", "-DestinoTeste", teste, "-PacoteLocal", zip, "-NodeLocal", process.execPath],
    { windowsHide: true, timeout: 30000 });
  assert.ok(existsSync(join(teste, "app/migrations/004_cliente_telefone.sql")));
  for (const nome of ["public/icone.svg", "public/icone.png", "scripts/balcao.ico"]) {
    assert.deepEqual(readFileSync(join(teste, "app", nome)), readFileSync(nome));
  }
  assert.deepEqual(readFileSync(join(teste, "balcao.ico")), readFileSync("scripts/balcao.ico"));
  for (const pasta of ["Desktop", "Programs"]) conferirIcone(teste, pasta);
  const hash = createHash("sha256").update(readFileSync(zip)).digest("hex");
  assert.equal(readFileSync(zip + ".sha256", "utf8"), hash + "  BalcaoOS-v1.0.2-win-x64.zip\n");
  for (const nome of ["instalar-balcao-os.bat", "instalar-balcao-os.ps1"]) {
    assert.deepEqual(readFileSync(join(dirname(zip), nome)),
      readFileSync(join(projeto, nome.endsWith(".ps1") ? "scripts" : "", nome)));
  }
  const modulo = new URL("../dist/atualizacao.js", import.meta.url).href;
  execFileSync(process.execPath, ["--input-type=module", "-e", [
    "import { dispararAtualizacao } from " + JSON.stringify(modulo) + ";",
    "await dispararAtualizacao(process.argv[1], process.argv[2], '1.0.2', true);",
    "await new Promise(resolve => setTimeout(resolve, 500));"
  ].join("\n"), zip, raiz], { cwd: app, windowsHide: true, timeout: 30000 });

  const limite = Date.now() + 30000;
  let etapas = "";
  do {
    await new Promise(resolve => setTimeout(resolve, 100));
    etapas = readFileSync(log, "utf8");
  } while (!/Sucesso|Erro na linha/.test(etapas) && Date.now() < limite);
  assert.match(etapas, /Aguardando encerramento do PID \d+[\s\S]*Sucesso na instalação da versão 1\.0\.2/);
  assert.doesNotMatch(etapas, /Tentativa .* de mover/);
  // O finally remove temp/update-<guid> após registrar o sucesso e mantém temp.
  const temp = join(raiz, "temp");
  const atualizando = () => existsSync(temp) && readdirSync(temp).some(nome => nome.startsWith("update-"));
  const prazoLimpeza = Date.now() + 15000;
  while (atualizando() && Date.now() < prazoLimpeza) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(atualizando(), false, "O atualizador não concluiu a limpeza temporária");
  assert.equal(JSON.parse(readFileSync(join(app, "package.json"))).version, "1.0.2");
  for (const nome of ["abrir-painel.ps1", "iniciar-oculto.vbs", "atualizar.bat"]) {
    assert.deepEqual(readFileSync(join(raiz, nome)), readFileSync(join("scripts", nome)));
  }
  for (const [nome, valor] of [["balcao.db", "banco"], ["balcao.db-wal", "wal"], ["auth_baileys/sessao", "sessao"]]) {
    assert.equal(readFileSync(join(raiz, "data", nome), "utf8"), valor);
  }
});

function conferirIcone(raiz, pasta) {
  executarPS(raiz, `
    $arquivo = Join-Path $PWD '_atalhos/${pasta}/BalcãoOS.lnk'
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($arquivo)
    if ($link.IconLocation.Replace(', ', ',') -ne ((Join-Path $PWD 'balcao.ico') + ',0')) { throw 'IconLocation' }
  `);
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
