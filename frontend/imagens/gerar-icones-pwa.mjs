/**
 * Gera os ícones do PWA (tela de início no iPhone/Android) a partir
 * da logo oficial da pasta global de imagens, nos tamanhos que cada
 * sistema exige. Este script é compartilhado pelos dois frontends,
 * mas cada um pode ter fundos diferentes.
 *
 * - icon-192/512: ícone comum com logo centralizada.
 * - icon-maskable-192/512: logo na zona segura (78%) com fundo,
 *   para o Android não cortar ao aplicar a máscara do aparelho.
 *
 * O fundo é configurável através da variável de ambiente PWA_BACKGROUND
 * ou argumento da linha de comando:
 * - App cliente: fundo branco (#ffffff)
 * - Dashboard: fundo preto (#000000)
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

// Detecta o frontend atual pelo package.json
const packageJsonPath = path.join(process.cwd(), 'package.json')
const packageJson = JSON.parse(await import('fs').then(fs => fs.readFileSync(packageJsonPath, 'utf8')))
const isClientApp = packageJson.name?.includes('app-frontend')
const isDashboard = packageJson.name?.includes('dashboard-frontend')

const destino = isClientApp 
  ? path.join(pastaGlobal, 'favicon-app')
  : path.join(pastaGlobal, 'favicon-dashboard')

// Define o fundo baseado no frontend
let FUNDO
if (process.env.PWA_BACKGROUND) {
  // Permite override via variável de ambiente
  const hex = process.env.PWA_BACKGROUND.replace('#', '')
  FUNDO = {
    r: parseInt(hex.substring(0, 2), 16),
    g: parseInt(hex.substring(2, 4), 16),
    b: parseInt(hex.substring(4, 6), 16),
    alpha: 1
  }
} else if (isClientApp) {
  FUNDO = { r: 255, g: 255, b: 255, alpha: 1 } // Branco para app cliente
  console.log('🎨 Gerando ícones PWA com fundo BRANCO (app do cliente)')
} else if (isDashboard) {
  FUNDO = { r: 0, g: 0, b: 0, alpha: 1 } // Preto para dashboard
  console.log('🎨 Gerando ícones PWA com fundo PRETO (dashboard)')
} else {
  FUNDO = { r: 0, g: 0, b: 0, alpha: 1 } // Preto como padrão
  console.log('⚠️  Frontend não identificado, usando fundo preto padrão')
}

await mkdir(destino, { recursive: true })

for (const tamanho of [192, 512]) {
  // Ícone comum (any) - com fundo para consistência
  const interno = Math.round(tamanho * 0.78)
  const logoReduzida = await sharp(logo).resize(interno, interno).png().toBuffer()
  await sharp({
    create: { width: tamanho, height: tamanho, channels: 4, background: FUNDO },
  })
    .composite([{ input: logoReduzida, gravity: 'center' }])
    .png()
    .toFile(path.join(destino, `icon-${tamanho}.png`))

  // Ícone maskable - logo ainda menor (zona segura 78%)
  await sharp({
    create: { width: tamanho, height: tamanho, channels: 4, background: FUNDO },
  })
    .composite([{ input: logoReduzida, gravity: 'center' }])
    .png()
    .toFile(path.join(destino, `icon-maskable-${tamanho}.png`))
}

// Apple Touch Icon 180x180
const tamanhoApple = 180
const internoApple = Math.round(tamanhoApple * 0.78)
const logoReduzidaApple = await sharp(logo).resize(internoApple, internoApple).png().toBuffer()
await sharp({
  create: { width: tamanhoApple, height: tamanhoApple, channels: 4, background: FUNDO },
})
  .composite([{ input: logoReduzidaApple, gravity: 'center' }])
  .png()
  .toFile(path.join(destino, 'apple-touch-icon.png'))

console.log(`✅ Ícones do PWA gerados em frontend/imagens/${isClientApp ? 'favicon-app' : 'favicon-dashboard'}/')`)

