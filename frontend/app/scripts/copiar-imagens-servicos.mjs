// Espelha a galeria de imagens dos serviços no app do cliente.
//
// A fonte da verdade é a galeria da dashboard
// (frontend/admin/dashboard/public/assets/images/services/), a mesma
// que o modal de adicionar/editar serviço oferece. O caminho salvo
// em servicos.imagem_url é relativo à origem, então sem esta cópia o
// app do cliente pedia /assets/images/services/... na própria origem,
// onde os arquivos não existiam, e caía na imagem padrão.
//
// Roda automaticamente antes do dev e do build (predev/prebuild),
// no mesmo padrão dos ícones do PWA: os JPGs copiados não ficam
// versionados no Git (ver .gitignore), só a galeria da dashboard.
import { copyFile, mkdir, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const origem = path.resolve(
  raiz,
  '../admin/dashboard/public/assets/images/services',
)
const destino = path.join(raiz, 'public/assets/images/services')

// Só nomes simples de JPG da galeria: nada de subpasta ou outro tipo.
const NOME_VALIDO = /^[a-z0-9-]+\.jpg$/

const arquivos = (await readdir(origem)).filter((nome) => NOME_VALIDO.test(nome))
if (arquivos.length === 0) {
  throw new Error(`Galeria de imagens dos serviços vazia ou ausente em ${origem}`)
}

await mkdir(destino, { recursive: true })

// Remove cópias antigas que saíram da galeria, para o app nunca
// servir imagem que a dashboard não oferece mais.
for (const existente of await readdir(destino)) {
  if (NOME_VALIDO.test(existente) && !arquivos.includes(existente)) {
    await rm(path.join(destino, existente))
  }
}

for (const arquivo of arquivos) {
  await copyFile(path.join(origem, arquivo), path.join(destino, arquivo))
}

console.log(`Galeria de serviços espelhada: ${arquivos.length} imagens em public/assets/images/services/`)
