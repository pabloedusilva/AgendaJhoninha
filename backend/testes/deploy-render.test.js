/**
 * Regressões da preparação de deploy no Render.
 * São conferências de contrato/configuração, sem banco real:
 * o que não pode voltar é API quebrando sem arquivo .env,
 * blueprint sem branch/auto-deploy definidos e tabela nova
 * nascendo exposta para a Data API do Supabase.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const ler = (caminho) => readFile(new URL(caminho, import.meta.url), 'utf8')

describe('preparação de deploy no Render', () => {
  it('start não exige .env e scripts locais aceitam .env opcional', async () => {
    const pacote = JSON.parse(await ler('../package.json'))
    assert.equal(pacote.scripts.start, 'node src/servidor.js')
    assert.match(pacote.scripts.migrar, /--env-file-if-exists=\.env/)
    assert.match(pacote.scripts.seed, /--env-file-if-exists=\.env/)
    assert.equal(pacote.scripts.backup, 'node scripts/backup.js')
    assert.equal(pacote.scripts['criar-backup'], 'node scripts/backup.js')
  })

  it('blueprint fixa main, deploy manual, Node 22 e health público', async () => {
    const blueprint = await ler('../../render.yaml')
    assert.equal((blueprint.match(/branch: main/g) ?? []).length, 3)
    assert.equal((blueprint.match(/autoDeployTrigger: 'off'/g) ?? []).length, 3)
    assert.equal((blueprint.match(/value: '22'/g) ?? []).length, 3)
    assert.match(blueprint, /healthCheckPath: \/health/)
    assert.doesNotMatch(blueprint, /key: CORS_ORIGENS/)
    assert.doesNotMatch(blueprint, /key: URL_API/)
    assert.match(blueprint, /key: DATABASE_CA_CERT/)
    assert.doesNotMatch(blueprint, /source: \/\*/)
    assert.doesNotMatch(blueprint, /path: \/assets\/\*/)
  })

  it('migration 009 fecha RLS sem policy e sem FORCE', async () => {
    const sql = await ler('../src/database/migrations/009_rls_supabase.sql')
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
    assert.match(sql, /REVOKE ALL/)
    assert.doesNotMatch(sql, /^\s*ALTER TABLE.*FORCE ROW LEVEL SECURITY/m)
    assert.doesNotMatch(sql, /CREATE POLICY/i)
    for (const tabela of ['administradores', 'fotos_barbeiros', 'inscricoes_push']) {
      assert.match(sql, new RegExp(tabela))
    }
  })

  it('seed cria administrador com nome em banco novo', async () => {
    const seed = await ler('../scripts/seed.js')
    assert.match(seed, /INSERT INTO administradores \(nome, usuario, senha_hash\)/)
  })
})
