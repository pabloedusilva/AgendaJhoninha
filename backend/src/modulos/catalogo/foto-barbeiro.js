/**
 * Upload da foto do profissional (modal de adicionar/editar
 * barbeiro da dashboard).
 *
 * O arquivo do celular nunca é gravado como veio:
 * - o corpo da requisição tem teto rígido de 5 MB e o tipo real é
 *   conferido pelos bytes iniciais (JPEG, PNG ou WebP), nunca pela
 *   extensão ou pelo Content-Type declarado — SVG, HTML e script
 *   disfarçado de imagem são recusados aqui;
 * - dimensões e total de pixels têm teto antes de decodificar, para
 *   uma imagem-bomba não estourar a memória da API;
 * - o sharp decodifica, aplica a orientação do EXIF e recodifica
 *   em WebP quadrado de até 800x800 (mais miniatura de 256x256),
 *   descartando EXIF/localização e qualquer conteúdo embutido;
 * - o resultado tem teto de 300 kB (miniatura: 60 kB) e fica no
 *   PostgreSQL, uma linha por barbeiro: trocar substitui a foto
 *   antiga na mesma escrita e o total de fotos tem teto próprio,
 *   então o banco não enche com upload repetido.
 *
 * Sem foto enviada e sem URL externa antiga, a API devolve
 * fotoUrl indefinido e os frontends mostram a imagem padrão do
 * profissional (frontend/imagens/profissional/profissional.webp).
 */
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { consultar, comTransacao } from '../../database/conexao.js'
import { ErroAplicacao, naoEncontrado } from '../../utilitarios/erros.js'
import { invalidarCacheCatalogo } from './catalogo.servico.js'

export const LIMITE_UPLOAD_BYTES = 5 * 1024 * 1024
export const LIMITE_FOTO_BYTES = 300 * 1024
export const LIMITE_MINIATURA_BYTES = 60 * 1024
// Teto do conjunto de fotos: mesmo com dezenas de profissionais no
// tamanho máximo, o banco guarda no máximo ~25 MB de fotos.
export const LIMITE_TOTAL_FOTOS_BYTES = 25 * 1024 * 1024

const LADO_FOTO = 800
const LADO_MINIATURA = 256
const LADO_MINIMO_ENTRADA = 64
const LADO_MAXIMO_ENTRADA = 8000
const PIXELS_MAXIMOS_ENTRADA = 40_000_000

const fotoInvalida = (mensagem) => new ErroAplicacao(422, 'foto_invalida', mensagem)

/**
 * Formato real pelos bytes iniciais. O nome do arquivo nem chega
 * ao servidor (upload binário direto) e o Content-Type declarado
 * não decide nada: só estes três formatos raster passam.
 */
export function formatoRealDaFoto(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg'
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) return 'png'
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) return 'webp'
  return null
}

/** Recodifica em WebP quadrado, baixando a qualidade até caber no teto. */
async function gerarWebpQuadrado(buffer, lado, limiteBytes, qualidadeInicial) {
  for (let qualidade = qualidadeInicial; qualidade >= 40; qualidade -= 10) {
    const conteudo = await sharp(buffer, {
      failOn: 'error',
      limitInputPixels: PIXELS_MAXIMOS_ENTRADA,
      sequentialRead: true,
    })
      // rotate() aplica a orientação gravada pelo celular e, como
      // nenhum metadado é copiado na saída, EXIF e localização da
      // foto original não vão para o banco nem para o cliente.
      .rotate()
      .resize(lado, lado, { fit: 'cover', position: 'centre', withoutEnlargement: false })
      .webp({ quality: qualidade, effort: 4, smartSubsample: true })
      .toBuffer()
    if (conteudo.length <= limiteBytes) return conteudo
  }
  throw fotoInvalida('A foto ficou grande demais mesmo depois de otimizada. Escolha outra imagem.')
}

/**
 * Valida e reprocessa a foto recebida. Devolve os dois WebP prontos
 * para gravar; qualquer arquivo fora do padrão vira erro amigável
 * em português, sem detalhe interno do decodificador.
 */
export async function processarFotoBarbeiro(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw fotoInvalida('Escolha uma foto do aparelho para enviar.')
  }
  if (buffer.length > LIMITE_UPLOAD_BYTES) {
    throw new ErroAplicacao(
      413,
      'foto_muito_grande',
      'A foto passa de 5 MB. Escolha uma imagem menor.',
    )
  }
  const formato = formatoRealDaFoto(buffer)
  if (!formato) {
    throw fotoInvalida('Formato não aceito. Envie uma foto JPG, PNG ou WebP.')
  }

  let metadados
  try {
    metadados = await sharp(buffer, {
      failOn: 'error',
      limitInputPixels: PIXELS_MAXIMOS_ENTRADA,
    }).metadata()
  } catch {
    throw fotoInvalida('Não foi possível ler essa imagem. Escolha outra foto.')
  }
  // O decodificador precisa concordar com os bytes iniciais: arquivo
  // com assinatura de um formato e conteúdo de outro é recusado.
  if (metadados.format !== formato) {
    throw fotoInvalida('Não foi possível ler essa imagem. Escolha outra foto.')
  }
  if ((metadados.pages ?? 1) > 1) {
    throw fotoInvalida('Foto animada não é aceita. Envie uma foto comum.')
  }
  const { width: largura, height: altura } = metadados
  if (
    !largura || !altura ||
    largura < LADO_MINIMO_ENTRADA || altura < LADO_MINIMO_ENTRADA
  ) {
    throw fotoInvalida('A foto é pequena demais e ficaria borrada. Envie uma imagem maior.')
  }
  if (
    largura > LADO_MAXIMO_ENTRADA || altura > LADO_MAXIMO_ENTRADA ||
    largura * altura > PIXELS_MAXIMOS_ENTRADA
  ) {
    throw fotoInvalida('A foto tem resolução grande demais. Escolha uma imagem menor.')
  }

  let conteudo
  let miniatura
  try {
    conteudo = await gerarWebpQuadrado(buffer, LADO_FOTO, LIMITE_FOTO_BYTES, 82)
    miniatura = await gerarWebpQuadrado(buffer, LADO_MINIATURA, LIMITE_MINIATURA_BYTES, 76)
  } catch (erro) {
    if (erro instanceof ErroAplicacao) throw erro
    throw fotoInvalida('Não foi possível processar essa imagem. Escolha outra foto.')
  }

  return {
    conteudo,
    miniatura,
    largura: LADO_FOTO,
    altura: LADO_FOTO,
    checksum: createHash('sha256').update(conteudo).digest('hex'),
  }
}

/**
 * Grava a foto processada substituindo a anterior do mesmo
 * barbeiro e limpando a URL externa antiga, numa transação só.
 * O lock consultivo serializa uploads simultâneos para a conferência
 * do teto total enxergar o estado real do banco.
 */
export async function salvarFotoBarbeiro(barbeiroId, buffer) {
  const foto = await processarFotoBarbeiro(buffer)
  const gravada = await comTransacao(async (cliente) => {
    await cliente.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['fotos_barbeiros'])
    const { rows: barbeiros } = await cliente.query(
      'SELECT id FROM barbeiros WHERE id = $1 FOR UPDATE',
      [barbeiroId],
    )
    if (!barbeiros[0]) throw naoEncontrado('Barbeiro')

    const { rows: totais } = await cliente.query(
      `SELECT COALESCE(SUM(tamanho_bytes + tamanho_miniatura_bytes), 0)::bigint AS total,
              COALESCE(SUM(tamanho_bytes + tamanho_miniatura_bytes)
                       FILTER (WHERE barbeiro_id = $1), 0)::bigint AS atual
         FROM fotos_barbeiros`,
      [barbeiroId],
    )
    const totalApos =
      Number(totais[0].total) - Number(totais[0].atual) +
      foto.conteudo.length + foto.miniatura.length
    if (totalApos > LIMITE_TOTAL_FOTOS_BYTES) {
      throw new ErroAplicacao(
        409,
        'limite_fotos_atingido',
        'O espaço reservado para fotos dos profissionais acabou. Remova uma foto antiga para liberar.',
      )
    }

    const { rows } = await cliente.query(
      `INSERT INTO fotos_barbeiros
         (barbeiro_id, conteudo, miniatura, largura, altura,
          tamanho_bytes, tamanho_miniatura_bytes, checksum)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (barbeiro_id) DO UPDATE SET
         conteudo = EXCLUDED.conteudo,
         miniatura = EXCLUDED.miniatura,
         largura = EXCLUDED.largura,
         altura = EXCLUDED.altura,
         tamanho_bytes = EXCLUDED.tamanho_bytes,
         tamanho_miniatura_bytes = EXCLUDED.tamanho_miniatura_bytes,
         checksum = EXCLUDED.checksum,
         atualizado_em = now()
       RETURNING checksum, tamanho_bytes, tamanho_miniatura_bytes, atualizado_em`,
      [
        barbeiroId,
        foto.conteudo,
        foto.miniatura,
        foto.largura,
        foto.altura,
        foto.conteudo.length,
        foto.miniatura.length,
        foto.checksum,
      ],
    )
    // Foto enviada manda: a URL externa antiga sai para não voltar
    // a aparecer se a foto for removida depois.
    await cliente.query(
      'UPDATE barbeiros SET foto_url = NULL, atualizado_em = now() WHERE id = $1',
      [barbeiroId],
    )
    return rows[0]
  })
  invalidarCacheCatalogo()
  return {
    fotoUrl: urlFotoEnviada(barbeiroId, gravada.checksum),
    tamanhoBytes: gravada.tamanho_bytes,
    tamanhoMiniaturaBytes: gravada.tamanho_miniatura_bytes,
  }
}

/** "Sem imagem": apaga a foto enviada e a URL antiga do barbeiro. */
export async function removerFotoBarbeiro(barbeiroId) {
  await comTransacao(async (cliente) => {
    const { rows } = await cliente.query(
      'SELECT id FROM barbeiros WHERE id = $1 FOR UPDATE',
      [barbeiroId],
    )
    if (!rows[0]) throw naoEncontrado('Barbeiro')
    await cliente.query('DELETE FROM fotos_barbeiros WHERE barbeiro_id = $1', [barbeiroId])
    await cliente.query(
      'UPDATE barbeiros SET foto_url = NULL, atualizado_em = now() WHERE id = $1',
      [barbeiroId],
    )
  })
  invalidarCacheCatalogo()
}

/** Caminho público da foto, versionado pelo conteúdo (cache longo seguro). */
export function urlFotoEnviada(barbeiroId, checksum) {
  return `/api/publico/barbeiros/${barbeiroId}/foto?v=${String(checksum).slice(0, 16)}`
}

/** Lê a foto (ou a miniatura) para a rota pública de exibição. */
export async function buscarFotoBarbeiro(barbeiroId, { miniatura = false } = {}) {
  const { rows } = await consultar(
    `SELECT ${miniatura ? 'miniatura' : 'conteudo'} AS conteudo,
            tipo_mime, checksum, atualizado_em
       FROM fotos_barbeiros
      WHERE barbeiro_id = $1`,
    [barbeiroId],
  )
  return rows[0] ?? null
}
