import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { positionals, values } = parseArgs({
  allowPositionals: true, options: { png: { type: "string" } }
});
const fonte = fileURLToPath(new URL("../public/icone.png", import.meta.url));
const destino = positionals[0] ?? fileURLToPath(new URL("balcao.ico", import.meta.url));
const png = values.png ?? (positionals.length ? undefined : fonte);

function executar(script, input) {
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Drawing; " + script], {
    input, windowsHide: true, maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env, ICONE_FONTE: fonte }
  });
}

// LockBits fornece BGRA com quatro bytes por pixel.
const dados = executar(`
$b = [Drawing.Bitmap]::new($env:ICONE_FONTE)
$r = [Drawing.Rectangle]::new(0,0,$b.Width,$b.Height)
$d = $b.LockBits($r,'ReadOnly','Format32bppArgb')
$bytes = [byte[]]::new($d.Stride * $d.Height)
[Runtime.InteropServices.Marshal]::Copy($d.Scan0,$bytes,0,$bytes.Length)
$b.UnlockBits($d)
$out = [IO.BinaryWriter]::new([Console]::OpenStandardOutput())
$out.Write($b.Width)
$out.Write($b.Height)
$out.Write($bytes)
$out.Flush()
$b.Dispose()
`);
const w = dados.readInt32LE(0), h = dados.readInt32LE(4);
const pixels = dados.subarray(8);
if (pixels.length !== w * h * 4) throw new Error("Bitmap inválido");

function limpar() {
  const fila = new Uint32Array(w * h);
  let fim = 0;
  function visitar(p) {
    const i = p * 4;
    if (pixels[i+3] && pixels[i] >= 235 && pixels[i+1] >= 235 && pixels[i+2] >= 235) {
      pixels[i+3] = 0;
      fila[fim++] = p;
    }
  }
  for (let x = 0; x < w; x++) {
    visitar(x);
    visitar((h-1)*w + x);
  }
  for (let y = 0; y < h; y++) {
    visitar(y*w);
    visitar(y*w + w-1);
  }
  for (let i = 0; i < fim; i++) {
    const p = fila[i];
    if (p % w) visitar(p-1);
    if (p % w < w-1) visitar(p+1);
    if (p >= w) visitar(p-w);
    if (p < w*(h-1)) visitar(p+w);
  }
}

function recortar() {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!pixels[(y*w+x)*4+3]) continue;
      x0 = Math.min(x0,x);
      x1 = Math.max(x1,x);
      y0 = Math.min(y0,y);
      y1 = y;
    }
  }
  if (x1 < 0) throw new Error("Imagem vazia");
  const largura = x1-x0+1, altura = y1-y0+1;
  const lado = Math.max(largura, altura);
  const quadrado = Buffer.alloc(lado*lado*4);
  const inicio = Math.floor((lado-altura)/2)*lado + Math.floor((lado-largura)/2);
  for (let y = 0; y < altura; y++) {
    const pos = ((y0+y)*w+x0)*4;
    pixels.copy(quadrado, (inicio+y*lado)*4, pos, pos+largura*4);
  }
  return { quadrado, lado };
}

limpar();
const { quadrado, lado } = recortar();
const saida = executar(`
$b = [Drawing.Bitmap]::new(${lado},${lado})
$r = [Drawing.Rectangle]::new(0,0,$b.Width,$b.Height)
$d = $b.LockBits($r,'WriteOnly','Format32bppArgb')
$in = [IO.BinaryReader]::new([Console]::OpenStandardInput())
$bytes = $in.ReadBytes(${quadrado.length})
[Runtime.InteropServices.Marshal]::Copy($bytes,0,$d.Scan0,${quadrado.length})
$b.UnlockBits($d)
$a = [Drawing.Imaging.ImageAttributes]::new()
$a.SetWrapMode('TileFlipXY')
foreach ($n in 512,16,24,32,48,256) {
  if ($b.Width -eq $n) {
    $img = $b.Clone()
  } else {
    $img = [Drawing.Bitmap]::new($n,$n)
    $g = [Drawing.Graphics]::FromImage($img)
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.SmoothingMode = 'HighQuality'
    $g.PixelOffsetMode = 'HighQuality'
    $g.CompositingQuality = 'HighQuality'
    $g.DrawImage($b,[Drawing.Rectangle]::new(0,0,$n,$n),0,0,$b.Width,$b.Height,[Drawing.GraphicsUnit]::Pixel,$a)
    $g.Dispose()
  }
  foreach ($x in 0,($n-1)) {
    foreach ($y in 0,($n-1)) {
      if ($img.GetPixel($x,$y).A -ne 0) { throw "Canto em $n px: $($img.GetPixel($x,$y).A)" }
    }
  }
  if ($img.GetPixel($n/2,$n/2).A -ne 255) { throw "Centro em $n px" }
  $stream = [IO.MemoryStream]::new()
  $img.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
  [Console]::WriteLine([Convert]::ToBase64String($stream.ToArray()))
  $stream.Dispose()
  if ($n -eq 512) { $b.Dispose(); $b = $img } else { $img.Dispose() }
}
$a.Dispose()
$b.Dispose()
`, quadrado);
const [limpo, ...partes] = saida.toString("ascii").trim().split(/\r?\n/).map(linha => Buffer.from(linha, "base64"));
if (partes.length !== 5) throw new Error("Camadas incompletas");
if (png) writeFileSync(png, limpo);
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
