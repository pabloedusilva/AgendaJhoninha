#!/usr/bin/env node
/**
 * Script de sincronização Supabase → Neon Tech
 * 
 * Executado automaticamente após cada backup bem-sucedido
 * Mantém o Neon atualizado como réplica/espelho do Supabase
 */

import pg from 'pg'
const { Client } = pg

// Configuração via variáveis de ambiente (seguro)
const config = {
  supabase: process.env.DATABASE_URL,
  neon: process.env.NEON_DATABASE_URL,
  modoSincronizacao: process.env.SYNC_MODE || 'incremental', // 'incremental' ou 'full'
}

// Validação
const obrigatorias = ['supabase', 'neon']
const faltando = obrigatorias.filter(k => !config[k])
if (faltando.length > 0) {
  console.error(`ERRO: Variáveis obrigatórias faltando: ${faltando.join(', ')}`)
  console.error('DATABASE_URL e NEON_DATABASE_URL devem estar configuradas')
  process.exit(1)
}

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`)
}

function erro(msg, error) {
  console.error(`[${new Date().toISOString()}] ERRO: ${msg}`)
  if (error) console.error(error)
  process.exit(1)
}

async function sincronizarNeon() {
  const clientSupabase = new Client({ connectionString: config.supabase })
  const clientNeon = new Client({ connectionString: config.neon })
  
  try {
    log('===== SINCRONIZAÇÃO SUPABASE → NEON =====')
    log('')
    
    // 1. Conectar
    log('1/5 - Conectando aos bancos...')
    await clientSupabase.connect()
    await clientNeon.connect()
    log('     Conectado!')
    
    // 2. Verificar estrutura
    log('2/5 - Verificando estrutura das tabelas...')
    const tabelasSupabase = await clientSupabase.query(`
      SELECT tablename 
      FROM pg_tables 
      WHERE schemaname = 'public'
      ORDER BY tablename
    `)
    
    const tabelasNeon = await clientNeon.query(`
      SELECT tablename 
      FROM pg_tables 
      WHERE schemaname = 'public'
      ORDER BY tablename
    `)
    
    const tabelasSupabaseList = tabelasSupabase.rows.map(r => r.tablename)
    const tabelasNeonList = tabelasNeon.rows.map(r => r.tablename)
    
    log(`     Supabase: ${tabelasSupabaseList.length} tabelas`)
    log(`     Neon: ${tabelasNeonList.length} tabelas`)
    
    // 3. Criar tabelas faltantes no Neon
    const tabelasFaltantes = tabelasSupabaseList.filter(t => !tabelasNeonList.includes(t))
    
    if (tabelasFaltantes.length > 0) {
      log(`3/5 - Criando ${tabelasFaltantes.length} tabela(s) faltante(s) no Neon...`)
      
      for (const tabela of tabelasFaltantes) {
        log(`     Criando: ${tabela}`)
        
        // Obter CREATE TABLE statement
        const createTableResult = await clientSupabase.query(`
          SELECT 
            'CREATE TABLE IF NOT EXISTS ' || quote_ident(table_name) || ' (' ||
            string_agg(
              quote_ident(column_name) || ' ' || 
              column_type || 
              CASE WHEN is_nullable = 'NO' THEN ' NOT NULL' ELSE '' END ||
              CASE WHEN column_default IS NOT NULL THEN ' DEFAULT ' || column_default ELSE '' END,
              ', '
            ) || 
            ');' as create_statement
          FROM (
            SELECT 
              c.table_name,
              c.column_name,
              c.is_nullable,
              c.column_default,
              CASE 
                WHEN c.data_type = 'character varying' THEN 'VARCHAR(' || c.character_maximum_length || ')'
                WHEN c.data_type = 'character' THEN 'CHAR(' || c.character_maximum_length || ')'
                WHEN c.data_type = 'numeric' THEN 'NUMERIC(' || c.numeric_precision || ',' || c.numeric_scale || ')'
                WHEN c.data_type = 'timestamp without time zone' THEN 'TIMESTAMP'
                WHEN c.data_type = 'timestamp with time zone' THEN 'TIMESTAMPTZ'
                WHEN c.data_type = 'USER-DEFINED' THEN c.udt_name
                ELSE UPPER(c.data_type)
              END as column_type
            FROM information_schema.columns c
            WHERE c.table_schema = 'public' 
              AND c.table_name = $1
            ORDER BY c.ordinal_position
          ) cols
          GROUP BY table_name
        `, [tabela])
        
        if (createTableResult.rows.length > 0) {
          await clientNeon.query(createTableResult.rows[0].create_statement)
          log(`     ✓ ${tabela} criada`)
        }
      }
    } else {
      log('3/5 - Estrutura está atualizada (nenhuma tabela faltante)')
    }
    
    // 4. Sincronizar dados
    log('4/5 - Sincronizando dados...')
    
    let totalRegistros = 0
    
    // IMPORTANTE: Ordem de sincronização respeitando foreign keys
    // 1. Tabelas sem dependências (tabelas pai)
    // 2. Tabelas com foreign keys (tabelas filhas)
    const ordemSincronizacao = [
      // Sem dependências
      '_migrations',
      'administradores',
      'barbeiros',
      'clientes',
      'servicos',
      'configuracoes',
      // Com foreign keys (dependem das anteriores)
      'horarios_funcionamento',  // FK: barbeiro_id -> barbeiros
      'bloqueios',               // FK: barbeiro_id -> barbeiros
      'agendamentos',            // FK: barbeiro_id, cliente_id, servico_id
      'notificacoes',            // FK: agendamento_id -> agendamentos
      'inscricoes_push',         // FK: administrador_id, cliente_id
      'sessoes_refresh',         // FK: administrador_id -> administradores
    ]
    
    // Sincronizar apenas tabelas que existem em ambos os bancos
    const tabelasParaSincronizar = ordemSincronizacao.filter(t => 
      tabelasSupabaseList.includes(t) && tabelasNeonList.includes(t)
    )
    
    for (const tabela of tabelasParaSincronizar) {
      try {
        // Verificar se tabela existe no Neon
        if (!tabelasNeonList.includes(tabela) && !tabelasFaltantes.includes(tabela)) {
          log(`     ⚠ ${tabela}: pulando (não existe no Neon)`)
          continue
        }
        
        // Contar registros
        const countSupabase = await clientSupabase.query(`SELECT COUNT(*) as total FROM "${tabela}"`)
        const countNeon = await clientNeon.query(`SELECT COUNT(*) as total FROM "${tabela}"`)
        
        const totalSupabase = parseInt(countSupabase.rows[0].total)
        const totalNeon = parseInt(countNeon.rows[0].total)
        
        if (totalSupabase === 0) {
          log(`     ${tabela}: vazia`)
          continue
        }
        
        // Decidir estratégia baseado no modo
        if (config.modoSincronizacao === 'full' || totalNeon === 0) {
          // Sincronização completa (truncate + insert)
          log(`     ${tabela}: sincronização completa (${totalSupabase} registros)`)
          
          await clientNeon.query(`TRUNCATE TABLE "${tabela}" CASCADE`)
          
          // Copiar todos os dados
          const dados = await clientSupabase.query(`SELECT * FROM "${tabela}"`)
          
          if (dados.rows.length > 0) {
            const colunas = Object.keys(dados.rows[0])
            const colunasStr = colunas.map(c => `"${c}"`).join(', ')
            
            // Inserir em lotes
            const loteSize = 100
            for (let i = 0; i < dados.rows.length; i += loteSize) {
              const lote = dados.rows.slice(i, i + loteSize)
              
              const values = []
              const placeholders = []
              let paramIndex = 1
              
              lote.forEach((row) => {
                const rowPlaceholders = colunas.map(() => `$${paramIndex++}`)
                placeholders.push(`(${rowPlaceholders.join(', ')})`)
                colunas.forEach(col => values.push(row[col]))
              })
              
              await clientNeon.query(
                `INSERT INTO "${tabela}" (${colunasStr}) VALUES ${placeholders.join(', ')}`,
                values
              )
            }
            
            totalRegistros += dados.rows.length
            log(`     ✓ ${tabela}: ${dados.rows.length} registros sincronizados`)
          }
        } else {
          // Sincronização incremental (apenas novos/modificados)
          log(`     ${tabela}: verificando diferenças (Supabase: ${totalSupabase}, Neon: ${totalNeon})`)
          
          if (totalSupabase > totalNeon) {
            const diff = totalSupabase - totalNeon
            log(`     ${tabela}: ${diff} registro(s) novo(s) detectado(s)`)
            
            // Verificar se tabela tem coluna 'id'
            const temId = await clientSupabase.query(`
              SELECT column_name, data_type
              FROM information_schema.columns 
              WHERE table_name = $1 AND column_name = 'id'
            `, [tabela])
            
            // Sincronizar apenas registros que não existem no Neon
            let dados
            if (temId.rows.length > 0) {
              // Obter IDs que JÁ existem no Neon
              const idsNeonResult = await clientNeon.query(`SELECT id FROM "${tabela}"`)
              const idsNeon = idsNeonResult.rows.map(r => r.id)
              
              if (idsNeon.length === 0) {
                // Neon vazio: copiar tudo
                dados = await clientSupabase.query(`SELECT * FROM "${tabela}"`)
              } else {
                // Buscar do Supabase apenas IDs que NÃO existem no Neon
                // Usar NOT IN com array de UUIDs
                const placeholders = idsNeon.map((_, i) => `$${i + 1}`).join(', ')
                dados = await clientSupabase.query(
                  `SELECT * FROM "${tabela}" WHERE id NOT IN (${placeholders})`,
                  idsNeon
                )
              }
            } else {
              // Tabela sem coluna 'id': usar outra estratégia
              if (tabela === '_migrations') {
                const nomesNeon = await clientNeon.query(`SELECT nome FROM "_migrations"`)
                const nomesExistentes = nomesNeon.rows.map(r => r.nome)
                const todosSupabase = await clientSupabase.query(`SELECT * FROM "_migrations"`)
                dados = {
                  rows: todosSupabase.rows.filter(r => !nomesExistentes.includes(r.nome))
                }
              } else {
                // Outras tabelas sem ID: copiar todos
                dados = await clientSupabase.query(`SELECT * FROM "${tabela}"`)
              }
            }
            
            if (dados.rows.length > 0) {
              const colunas = Object.keys(dados.rows[0])
              const colunasStr = colunas.map(c => `"${c}"`).join(', ')
              
              const values = []
              const placeholders = []
              let paramIndex = 1
              
              dados.rows.forEach((row) => {
                const rowPlaceholders = colunas.map(() => `$${paramIndex++}`)
                placeholders.push(`(${rowPlaceholders.join(', ')})`)
                colunas.forEach(col => values.push(row[col]))
              })
              
              await clientNeon.query(
                `INSERT INTO "${tabela}" (${colunasStr}) VALUES ${placeholders.join(', ')} ON CONFLICT DO NOTHING`,
                values
              )
              
              totalRegistros += dados.rows.length
              log(`     ✓ ${tabela}: ${dados.rows.length} registros adicionados`)
            }
          } else {
            log(`     ✓ ${tabela}: já sincronizado`)
          }
        }
      } catch (err) {
        log(`     ⚠ ${tabela}: erro ao sincronizar - ${err.message}`)
      }
    }
    
    // 5. Resumo
    log('5/5 - Sincronização concluída!')
    log('')
    log('===== RESUMO =====')
    log(`Tabelas processadas: ${tabelasSupabaseList.length}`)
    log(`Tabelas criadas: ${tabelasFaltantes.length}`)
    log(`Registros sincronizados: ${totalRegistros}`)
    log(`Modo: ${config.modoSincronizacao}`)
    log('==================')
    log('')
    
  } catch (error) {
    erro('Falha na sincronização', error)
  } finally {
    await clientSupabase.end()
    await clientNeon.end()
  }
}

// Executar
sincronizarNeon()
