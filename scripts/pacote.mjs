import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  "scripts/balcao.ico",
  "scripts/preparar.mjs",
  "scripts/imprimir-raw.ps1",
  "scripts/instalar-balcao-os.ps1",
  "scripts/iniciar-oculto.vbs",
  "scripts/abrir-painel.ps1",
  "scripts/atualizar.bat",
  "scripts/atualizar.ps1",
  "scripts/desinstalar.bat"
];

function proibido(nome, isDir) {
  const lower = nome.toLowerCase();
  if (lower === "node-win-x64") return true;
  if (/^\.env(\.|$)/i.test(nome)) return true;
  if (lower === "referencia-ui.html") return true;
  if (/\.(?:db|sqlite3?)(?:-(?:shm|wal|journal))?$|\.(?:bak|log|zip)$|^creds\.json$/i.test(nome)) return true;
  if (isDir && ["data", "auth_baileys", "logs", "backups"].includes(lower)) return true;
  return false;
}

function copiar(nome) {
  const origem = join(raiz, nome);
  const alvo = join(destino, nome);
  const stat = lstatSync(origem);
  if (stat.isFile()) {
    if (proibido(nome.split(/[\\/]/).pop() ?? nome, false)) return;
    mkdirSync(dirname(alvo), { recursive: true });
    copyFileSync(origem, alvo);
    return;
  }
  copiarPasta(origem, alvo);
}

function copiarPasta(origem, alvo) {
  mkdirSync(alvo, { recursive: true });
  for (const item of readdirSync(origem, { withFileTypes: true })) {
    if (item.name === "node_modules") continue;
    if (proibido(item.name, item.isDirectory())) continue;
    const arquivo = join(origem, item.name);
    const saida = join(alvo, item.name);
    if (item.isDirectory()) copiarPasta(arquivo, saida);
    else if (item.isFile()) copyFileSync(arquivo, saida);
    else throw new Error("Entrada inesperada no pacote: " + arquivo);
  }
}

function prepararDicionarios() {
  // Baileys importa tabelas estáticas de protococktail/data. Preservar os
  // subcaminhos públicos e copiar apenas as tabelas conhecidas para o pacote.
  const dep = "node_modules/protococktail";
  const manifesto = join(destino, dep, "package.json");
  if (!existsSync(manifesto)) return;
  const pkg = JSON.parse(readFileSync(manifesto, "utf8"));
  const pasta = join(destino, dep, "tabelas");
  mkdirSync(pasta);
  for (const nome of ["abprops", "binary", "media", "mex", "wam"]) {
    for (const ext of ["js", "json", "d.ts"]) {
      const arquivo = nome + "." + ext;
      copyFileSync(join(raiz, dep, "data", arquivo), join(pasta, arquivo));
    }
  }
  pkg.exports = JSON.parse(JSON.stringify(pkg.exports), (_, valor) =>
    typeof valor === "string" ? valor.replace(/^\.\/data\//, "./tabelas/") : valor);
  writeFileSync(manifesto, JSON.stringify(pkg, null, 2) + "\n");

  // Um token do dicionário público tem formato de chave Google. Remover
  // apenas esse literal, mantendo os índices e os comprimentos em bytes.
  const tokens = JSON.parse(readFileSync(join(pasta, "binary.json"), "utf8")).doubleByteTokens.flat();
  const token = tokens.find(valor => /^AIza[\w-]{35}$/.test(valor));
  if (!token) return;
  const substituto = "__token_omitido__".padEnd(token.length, "_");
  for (const arquivo of [
    ...["js", "json", "d.ts"].map(ext => join(pasta, "binary." + ext)),
    join(destino, "node_modules/@whiskeysockets/baileys/lib/WABinary/constants.d.ts"),
    ...["simd", "nosimd"].map(nome => join(destino, "node_modules/baileys-core/dist/wasm", nome + ".wasm"))
  ]) {
    const bytes = readFileSync(arquivo);
    for (let i = bytes.indexOf(token); i !== -1; i = bytes.indexOf(token, i + token.length)) {
      bytes.write(substituto, i, "ascii");
    }
    if (arquivo.endsWith(".wasm") && !WebAssembly.validate(bytes)) {
      throw new Error("Módulo WebAssembly inválido após preparar o dicionário.");
    }
    writeFileSync(arquivo, bytes);
  }
}

function validarStaging(dir, rel = "") {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const caminhoRel = rel ? rel + "/" + item.name : item.name;
    if (proibido(item.name, item.isDirectory())) {
      throw new Error("Item proibido encontrado no staging: " + caminhoRel);
    }
    if (item.isDirectory()) {
      validarStaging(join(dir, item.name), caminhoRel);
    } else if (/AIza[\w-]{20,}|\bAQ[\w-]{20,}/.test(readFileSync(join(dir, item.name), "latin1"))) {
      throw new Error("Possível chave no pacote: " + caminhoRel);
    }
  }
}

try {
  for (const nome of arquivosBase) {
    if (nome === "scripts/balcao.ico" && !existsSync(join(raiz, nome))) {
      mkdirSync(join(destino, "scripts"), { recursive: true });
      execFileSync(process.execPath, [join(raiz, "scripts/gerar-icone.mjs"), join(destino, nome)], { windowsHide: true });
    } else copiar(nome);
  }

  const { packages } = JSON.parse(readFileSync(join(raiz, "package-lock.json"), "utf8"));
  for (const [nome, pacote] of Object.entries(packages)) {
    if (!nome || pacote.dev) continue;
    if (nome === "node_modules/node-win-x64" || nome.startsWith("node_modules/node-win-x64/")) continue;
    if (pacote.optional && !existsSync(join(raiz, nome))) continue;
    if (!nome.startsWith("node_modules/") || nome.includes("..")) {
      throw new Error("Dependência inválida: " + nome);
    }
    copiar(nome);
  }

  prepararDicionarios();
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
    const hash = createHash("sha256").update(readFileSync(caminhoZip)).digest("hex");
    writeFileSync(caminhoZip + ".sha256", hash + "  " + nomeZip + "\n");
    copyFileSync(join(raiz, "instalar-balcao-os.bat"), join(pastaPacotes, "instalar-balcao-os.bat"));
    copyFileSync(join(destino, "scripts/instalar-balcao-os.ps1"), join(pastaPacotes, "instalar-balcao-os.ps1"));
    console.log("Release gerada:", caminhoZip);
  } else {
    console.log("Pacote preparado para", process.platform, process.arch, process.version);
  }
} finally {
  if (modoRelease) {
    rmSync(destino, { recursive: true, force: true });
  }
}
