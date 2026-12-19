/**
 * Seed inicial da barbearia.
 *
 * Cria (sem duplicar, se já existir):
 * - o administrador, a partir de ADMIN_USUARIO e ADMIN_SENHA do
 *   ambiente (a senha é gravada somente como hash bcrypt);
 * - o barbeiro Jhoninha do Corte com o funcionamento padrão
 *   (segunda a sábado, 08:00-12:00 e 14:00-20:00);
 * - os serviços reais que já estavam no frontend.
 *
 * Uso: ADMIN_USUARIO=... ADMIN_SENHA=... npm run seed
 * ADMIN_NOME é opcional; sem ele, o nome inicial é o usuário.
 */
import bcrypt from 'bcryptjs'
import { pool, comTransacao } from '../src/database/conexao.js'

const SERVICOS = [
  { nome: 'Corte de cabelo', precoCentavos: 3500, duracaoMinutos: 45, imagemUrl: '/assets/images/services/servico-cabelo-preto.jpg' },
  { nome: 'Barba/Acabamento', precoCentavos: 2500, duracaoMinutos: 30, imagemUrl: '/assets/images/services/servico-barba-preto.jpg' },
  { nome: 'Sobrancelha', precoCentavos: 1500, duracaoMinutos: 30, imagemUrl: '/assets/images/services/servico-sobrancelha-preto.jpg' },
  { nome: 'Pigmentação', precoCentavos: 6000, duracaoMinutos: 60, imagemUrl: '/assets/images/services/servico-maquina-preto.jpg' },
  { nome: 'Degradê', precoCentavos: 4500, duracaoMinutos: 45, imagemUrl: '/assets/images/services/servico-corte2-preto.jpg' },
  { nome: 'Infantil', precoCentavos: 3000, duracaoMinutos: 30, imagemUrl: '/assets/images/services/servico-corte-infantil-preto.jpg' },
]

async function seed() {
  const usuario = process.env.ADMIN_USUARIO
  const senha = process.env.ADMIN_SENHA
  const nome = process.env.ADMIN_NOME?.trim() || usuario
  if (!usuario || !senha) {
    throw new Error('Defina ADMIN_USUARIO e ADMIN_SENHA no ambiente para rodar o seed.')
  }
  const senhaHash = await bcrypt.hash(senha, 12)

  await comTransacao(async (cliente) => {
    await cliente.query(
      `INSERT INTO administradores (nome, usuario, senha_hash)
       VALUES ($1, $2, $3)
       ON CONFLICT (usuario) DO NOTHING`,
      [nome, usuario, senhaHash],
    )

    const { rows: barbeiros } = await cliente.query(
      `INSERT INTO barbeiros (nome, especialidade, foto_url, ordem)
       SELECT 'Jhoninha do Corte', 'Barbeiro', '/assets/images/logos/logo.webp', 0
        WHERE NOT EXISTS (SELECT 1 FROM barbeiros WHERE nome = 'Jhoninha do Corte')
       RETURNING id`,
    )
    const barbeiroId =
      barbeiros[0]?.id ??
      (await cliente.query("SELECT id FROM barbeiros WHERE nome = 'Jhoninha do Corte' LIMIT 1")).rows[0].id

    for (let dia = 1; dia <= 6; dia += 1) {
      await cliente.query(
        `INSERT INTO horarios_funcionamento (barbeiro_id, dia_semana, abre, fecha)
         VALUES ($1, $2, '08:00', '12:00'), ($1, $2, '14:00', '20:00')
         ON CONFLICT DO NOTHING`,
        [barbeiroId, dia],
      )
    }

    for (const [indice, servico] of SERVICOS.entries()) {
      await cliente.query(
        `INSERT INTO servicos (nome, preco_centavos, duracao_minutos, imagem_url, ordem)
         SELECT $1, $2, $3, $4, $5
          WHERE NOT EXISTS (SELECT 1 FROM servicos WHERE nome = $1)`,
        [servico.nome, servico.precoCentavos, servico.duracaoMinutos, servico.imagemUrl, indice],
      )
    }
  })
  console.log('Seed concluído: administrador, barbeiro, funcionamento e serviços prontos.')
}

seed()
  .then(() => pool.end())
  .catch(async (erro) => {
    console.error('Falha no seed:', erro.message)
    await pool.end()
    process.exit(1)
  })
