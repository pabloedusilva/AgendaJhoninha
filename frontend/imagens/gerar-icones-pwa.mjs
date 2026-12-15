/**
 * Gera os ícones do PWA (tela de início no iPhone/Android) a partir
 * da logo oficial da pasta global de imagens, nos tamanhos que cada
 * sistema exige. Um único script para os dois frontends: roda no
 * predev/prebuild de cada um (o sharp vem do node_modules do
 * frontend que chamou) e grava em frontend/imagens/favicon/, de
 * onde o plugin do Vite emite os ícones no build dos dois apps.
 * Os PNGs gerados não ficam versionados no Git.
 *
 * - icon-192/512: ícone comum (purpose "any").
 * - icon-maskable-192/512: logo dentro da zona segura (78% do
 *   quadro) sobre o fundo do app, para o Android não cortar a logo
 *   ao aplicar a máscara do aparelho.
 */
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const pastaGlobal = path.dirname(fileURLToPath(import.meta.url))
const pastaFrontend = path.resolve(pastaGlobal, '..')

// sharp é dependência de desenvolvimento de cada frontend; resolve
// a partir da pasta de onde o script foi chamado (raiz do frontend).
const requireDoFrontend = createRequire(path.join(process.cwd(), 'package.json'))
const sharp = requireDoFrontend('sharp')

// Logo da pasta global; na transição, a das pastas antigas.
const candidatosLogo = [
  path.join(pastaGlobal, 'logos/logo.webp'),
  path.join(pastaGlobal, 'logos/logo.png'),
  path.join(pastaFrontend, 'app/public/assets/images/logos/logo.webp'),
  path.join(pastaFrontend, 'app/public/assets/images/logos/logo.png'),
  path.join(pastaFrontend, 'admin/dashboard/public/assets/images/logos/logo.webp'),
  path.join(pastaFrontend, 'admin/dashboard/public/assets/images/logos/logo.png'),
]
const logo = candidatosLogo.find((candidato) => existsSync(candidato))
if (!logo) {
  throw new Error('Logo não encontrada em frontend/imagens/logos/logo.webp ou logo.png')
}

const destino = path.join(pastaGlobal, 'favicon')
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

console.log('Ícones do PWA gerados em frontend/imagens/favicon/')
