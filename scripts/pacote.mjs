import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const raiz = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(readFileSync(join(raiz, "package.json"), "utf8"));
if (typeof pkg.version !== "string" || !pkg.version.trim()) {
  throw new Error("Versão inválida no package.json.");
}
const versao = pkg.version.trim().replace(/^v/i, "");
const modoRelease = !process.argv[2];
const destino = modoRelease
  ? mkdtempSync(join(tmpdir(), "balcao-release-"))
  : resolve(process.argv[2]);

if (!modoRelease) mkdirSync(destino);

const arquivosBase = [
  "package.json",
  "package-lock.json",
  "README.md",
  "dist",
  "migrations",
  "public",
  "scripts/preparar.mjs",
  "scripts/imprimir-raw.ps1",
  "scripts/instalar-balcao-os.ps1",
  "scripts/iniciar-oculto.vbs",
  "scripts/abrir-painel.ps1",
  "scripts/atualizar.bat",
  "scripts/desinstalar.bat"
];

function proibido(nome, isDir, emDependencia) {
  const lower = nome.toLowerCase();
  if (lower === "node-win-x64") return true;
  if (/^\.env(\.|$)/i.test(nome)) return true;
  if (lower === "referencia-ui.html") return true;
  if (/\.(db|bak)$/i.test(nome)) return true;
  if (!emDependencia && isDir && lower === "data") return true;
  return false;
}

function copiar(nome, emDependencia = false) {
  const origem = join(raiz, nome);
  const alvo = join(destino, nome);
  const stat = lstatSync(origem);
  if (stat.isFile()) {
    if (proibido(nome.split(/[\\/]/).pop() ?? nome, false, emDependencia)) return;
    mkdirSync(dirname(alvo), { recursive: true });
    copyFileSync(origem, alvo);
    return;
  }
  copiarPasta(origem, alvo, emDependencia);
}

function copiarPasta(origem, alvo, emDependencia) {
  mkdirSync(alvo, { recursive: true });
  for (const item of readdirSync(origem, { withFileTypes: true })) {
    if (item.name === "node_modules") continue;
    if (proibido(item.name, item.isDirectory(), emDependencia)) continue;
    const arquivo = join(origem, item.name);
    const saida = join(alvo, item.name);
    if (item.isDirectory()) copiarPasta(arquivo, saida, emDependencia);
    else if (item.isFile()) copyFileSync(arquivo, saida);
    else throw new Error("Entrada inesperada no pacote: " + arquivo);
  }
}

function validarStaging(dir, rel = "", emDependencia = false) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const caminhoRel = rel ? rel + "/" + item.name : item.name;
    const ehDep = emDependencia || caminhoRel === "node_modules" || caminhoRel.startsWith("node_modules/");
    const ehPastaDep = caminhoRel === "node_modules";
    if (proibido(item.name, item.isDirectory(), ehDep && !ehPastaDep)) {
      throw new Error("Item proibido encontrado no staging: " + caminhoRel);
    }
    if (item.isDirectory()) {
      validarStaging(join(dir, item.name), caminhoRel, ehDep);
    }
  }
}

try {
  for (const nome of arquivosBase) copiar(nome, false);

  const { packages } = JSON.parse(readFileSync(join(raiz, "package-lock.json"), "utf8"));
  for (const [nome, pacote] of Object.entries(packages)) {
    if (!nome || pacote.dev) continue;
    if (nome === "node_modules/node-win-x64" || nome.startsWith("node_modules/node-win-x64/")) continue;
    if (pacote.optional && !existsSync(join(raiz, nome))) continue;
    if (!nome.startsWith("node_modules/") || nome.includes("..")) {
      throw new Error("Dependência inválida: " + nome);
    }
    copiar(nome, true);
  }

  validarStaging(destino);

  const binarioSqlite = join(destino, "node_modules", "better-sqlite3", "build", "Release", "better_sqlite3.node");
  if (!existsSync(binarioSqlite)) {
    throw new Error("Binário pré-compilado do better-sqlite3 ausente no staging.");
  }

  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "import './dist/main.js'; import '@whiskeysockets/baileys'; import { abrirBanco } from './dist/db/conexao.js'; (await abrirBanco(':memory:')).close()"
    ],
    { cwd: destino, stdio: "inherit" }
  );

  if (modoRelease) {
    const pastaPacotes = join(raiz, "pacotes");
    mkdirSync(pastaPacotes, { recursive: true });
    const nomeZip = `BalcaoOS-v${versao}-win-x64.zip`;
    const caminhoZip = join(pastaPacotes, nomeZip);
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "$ErrorActionPreference = 'Stop'; $itens = Get-ChildItem -LiteralPath $env:BALCAO_STAGING -Force | ForEach-Object { $_.FullName }; Compress-Archive -LiteralPath $itens -DestinationPath $env:BALCAO_ZIP -Force"
      ],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          BALCAO_STAGING: destino,
          BALCAO_ZIP: caminhoZip
        }
      }
    );
    copyFileSync(join(raiz, "instalar-balcao-os.bat"), join(pastaPacotes, "instalar-balcao-os.bat"));
    console.log("Release gerada:", caminhoZip);
  } else {
    console.log("Pacote preparado para", process.platform, process.arch, process.version);
  }
} finally {
  if (modoRelease) {
    rmSync(destino, { recursive: true, force: true });
  }
}
