import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rm } from "node:fs/promises";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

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
  for (const sql of ["001_inicial", "002_corte", "003_onboarding", "004_cliente_telefone",
    "005_limpeza_pedidos", "006_ia_rigor", "007_operacao_v13"]) gravar("pacote/migrations/" + sql + ".sql");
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
  assert.ok(existsSync(join(teste, "app/migrations/005_limpeza_pedidos.sql")));
  assert.ok(existsSync(join(teste, "app/migrations/006_ia_rigor.sql")));
  assert.ok(existsSync(join(teste, "app/migrations/007_operacao_v13.sql")));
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
