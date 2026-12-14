// Gera os ícones do PWA (tela de início no iPhone/Android) a partir da
// logo oficial do app, nos tamanhos que cada sistema exige.
//
// Roda automaticamente antes do build (script "prebuild" do package.json),
// então os PNGs gerados não ficam versionados no Git: a fonte da verdade
// é sempre a logo em public/assets/images/logos/logo.png.
//
// - icon-192/512: ícone comum (purpose "any").
// - icon-maskable-192/512: logo dentro da zona segura (78% do quadro)
//   sobre o fundo do app, para o Android não cortar a logo ao aplicar
//   a máscara redonda/quadrada do aparelho.
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const logo = path.join(raiz, 'public/assets/images/logos/logo.png')
const destino = path.join(raiz, 'public/favicon')
const FUNDO = { r: 10, g: 10, b: 10, alpha: 1 } // #0a0a0a, fundo do app

await mkdir(destino, { recursive: true })

for (const tamanho of [192, 512]) {
  await sharp(logo)
    .resize(tamanho, tamanho)
    .png()
    .toFile(path.join(destino, `icon-${tamanho}.png`))

  const interno = Math.round(tamanho * 0.78)
  const logoReduzida = await sharp(logo).resize(interno, interno).png().toBuffer()
  await sharp({
    create: { width: tamanho, height: tamanho, channels: 4, background: FUNDO },
  })
    .composite([{ input: logoReduzida, gravity: 'center' }])
    .png()
    .toFile(path.join(destino, `icon-maskable-${tamanho}.png`))
}

console.log('Ícones do PWA gerados em public/favicon/')
