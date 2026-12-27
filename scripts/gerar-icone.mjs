import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const origem = fileURLToPath(new URL("../public/icone.png", import.meta.url));
const destino = process.argv[2] || fileURLToPath(new URL("balcao.ico", import.meta.url));
if (!existsSync(origem)) throw new Error("Falta public/icone.png.");
const png = readFileSync(origem);
if (png.length < 33 || png.toString("hex", 0, 8) !== "89504e470d0a1a0a") throw new Error("PNG inválido.");

function imagens() {
  const pasta = mkdtempSync(join(tmpdir(), "balcao-ico-"));
  try {
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
      $ErrorActionPreference = 'Stop'
      Add-Type -AssemblyName System.Drawing
      $src = [Drawing.Image]::FromFile($env:PNG_ORIGEM)
      foreach ($n in 16,32,48,256) {
        $bmp = [Drawing.Bitmap]::new($n,$n)
        $g = [Drawing.Graphics]::FromImage($bmp)
        $g.InterpolationMode = 'HighQualityBicubic'
        $g.PixelOffsetMode = 'HighQuality'
        $g.DrawImage($src,0,0,$n,$n)
        $g.Dispose()
        $bmp.Save((Join-Path $env:ICO_TEMP "$n.png"),[Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
      }
      $src.Dispose()
    `], { windowsHide: true, env: { ...process.env, PNG_ORIGEM: origem, ICO_TEMP: pasta } });
    return [16, 32, 48, 256].map(n => readFileSync(join(pasta, n + ".png")));
  } catch {
    console.warn("Redimensionamento indisponível. Usando PNG original.");
    return [png];
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

const partes = imagens();
const dir = Buffer.alloc(6 + 16 * partes.length);
dir.writeUInt16LE(1, 2);
dir.writeUInt16LE(partes.length, 4);
let offset = dir.length;
partes.forEach((imagem, i) => {
  const pos = 6 + i * 16;
  for (let eixo = 0; eixo < 2; eixo++) {
    const tamanho = imagem.readUInt32BE(16 + 4 * eixo);
    dir[pos + eixo] = tamanho >= 256 ? 0 : tamanho;
  }
  dir.writeUInt16LE(1, pos + 4);
  dir.writeUInt16LE(32, pos + 6);
  dir.writeUInt32LE(imagem.length, pos + 8);
  dir.writeUInt32LE(offset, pos + 12);
  offset += imagem.length;
});

const ico = Buffer.concat([dir, ...partes]);
const total = ico.readUInt16LE(4);
if (ico.readUInt32LE(0) !== 65536 || !total) throw new Error("Cabeçalho ICO inválido.");
let inicio = 6 + total * 16;
for (let i = 0; i < total; i++) {
  const tamanho = ico.readUInt32LE(14 + i * 16);
  if (!tamanho || ico.readUInt32LE(18 + i * 16) !== inicio || inicio + tamanho > ico.length) {
    throw new Error("Entrada ICO inválida.");
  }
  inicio += tamanho;
}
writeFileSync(destino, ico);
