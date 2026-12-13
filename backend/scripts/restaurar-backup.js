#!/usr/bin/env node
/**
 * Script de restauração de backup
 * 
 * ATENÇÃO: Este script SOBRESCREVE o banco de dados!
 * Use apenas em ambientes de teste ou com --confirmar-producao
 */

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { execSync } from 'child_process'
import { S3Client, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3'
import readline from 'readline'

const args = process.argv.slice(2)
const backupId = args.find(arg => arg.startsWith('--id='))?.split('=')[1]
const confirmarProducao = args.includes('--confirmar-producao')

const config = {
  databaseUrlRestauracao: process.env.DATABASE_URL_RESTAURACAO || process.env.DATABASE_URL,
  r2Endpoint: process.env.R2_ENDPOINT,
  r2AccessKeyId: process.env.R2_ACCESS_KEY_ID,
  r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  r2Bucket: process.env.R2_BUCKET,
  chaveEncriptacao: process.env.BACKUP_CHAVE_CRIPTOGRAFIA,
}

const obrigatorias = ['databaseUrlRestauracao', 'r2Endpoint', 'r2AccessKeyId', 'r2SecretAccessKey', 'r2Bucket', 'chaveEncriptacao']
const faltando = obrigatorias.filter(k => !config[k])
if (faltando.length > 0) {
  console.error('❌ Variáveis obrigatórias faltando:', faltando.join(', '))
  process.exit(1)
}

const s3 = new S3Client({
  region: 'auto',
  endpoint: config.r2Endpoint,
  credentials: {
    accessKeyId: config.r2AccessKeyId,
    secretAccessKey: config.r2SecretAccessKey,
  },
})

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`)
}

function erro(msg, error) {
  console.error(`[${new Date().toISOString()}] ❌ ${msg}`)
  if (error) console.error(error)
  process.exit(1)
}

async function perguntar(pergunta) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })
  
  return new Promise(resolve => {
    rl.question(pergunta, resposta => {
      rl.close()
      resolve(resposta.trim().toLowerCase())
    })
  })
}

async function restaurarBackup() {
  try {
    // Verificar se não está tentando restaurar em produção sem confirmação
    if (!confirmarProducao && config.databaseUrlRestauracao.includes('supabase')) {
      console.error('⛔ ATENÇÃO: Detectado banco de produção (Supabase)')
      console.error('Para restaurar em produção, use --confirmar-producao')
      console.error('Recomendação: use DATABASE_URL_RESTAURACAO para um banco de teste')
      process.exit(1)
    }
    
    log('🔍 Buscando backups disponíveis...')
    
    const response = await s3.send(new ListObjectsV2Command({
      Bucket: config.r2Bucket,
      Prefix: 'database/full/',
    }))
    
    if (!response.Contents || response.Contents.length === 0) {
      erro('Nenhum backup encontrado')
    }
    
    const backups = response.Contents
      .filter(obj => obj.Key.endsWith('.dump.enc'))
      .sort((a, b) => new Date(b.LastModified) - new Date(a.LastModified))
    
    // Selecionar backup
    let backupSelecionado
    if (backupId) {
      backupSelecionado = backups.find(b => b.Key.includes(backupId))
      if (!backupSelecionado) {
        erro(`Backup ${backupId} não encontrado`)
      }
    } else {
      backupSelecionado = backups[0]
    }
    
    log(`📦 Backup selecionado: ${backupSelecionado.Key}`)
    log(`⏰ Data: ${new Date(backupSelecionado.LastModified).toLocaleString('pt-BR')}`)
    
    // Confirmação final
    console.log('\n⚠️  ATENÇÃO: Esta operação vai SOBRESCREVER o banco de dados!')
    console.log(`   Banco destino: ${config.databaseUrlRestauracao.split('@')[1]?.split('/')[0] || 'oculto'}`)
    const resposta = await perguntar('   Confirma a restauração? (sim/não): ')
    
    if (resposta !== 'sim') {
      log('❌ Operação cancelada pelo usuário')
      process.exit(0)
    }
    
    // Baixar backup
    log('⬇️  Baixando backup do R2...')
    const getResponse = await s3.send(new GetObjectCommand({
      Bucket: config.r2Bucket,
      Key: backupSelecionado.Key,
    }))
    
    const chunks = []
    for await (const chunk of getResponse.Body) {
      chunks.push(chunk)
    }
    const encryptedBuffer = Buffer.concat(chunks)
    log(`✅ Download concluído: ${(encryptedBuffer.length / 1024 / 1024).toFixed(2)} MB`)
    
    // Descriptografar
    log('🔓 Descriptografando...')
    const iv = encryptedBuffer.subarray(0, 16)
    const authTag = encryptedBuffer.subarray(16, 32)
    const encrypted = encryptedBuffer.subarray(32)
    
    const chave = Buffer.from(config.chaveEncriptacao, 'base64')
    const decipher = crypto.createDecipheriv('aes-256-gcm', chave, iv)
    decipher.setAuthTag(authTag)
    
    const decrypted = Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ])
    
    log(`✅ Descriptografado: ${(decrypted.length / 1024 / 1024).toFixed(2)} MB`)
    
    // Verificar checksum
    if (getResponse.Metadata && getResponse.Metadata['dump-sha256']) {
      const checksumEsperado = getResponse.Metadata['dump-sha256']
      const checksumCalculado = crypto.createHash('sha256').update(decrypted).digest('hex')
      
      if (checksumCalculado !== checksumEsperado) {
        erro('Checksum inválido! Backup pode estar corrompido.')
      }
      log('✅ Checksum verificado')
    }
    
    // Salvar temporariamente
    const tempDir = path.join(process.cwd(), '.tmp-restore')
    const dumpPath = path.join(tempDir, 'restore.dump')
    
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
    fs.mkdirSync(tempDir, { recursive: true })
    fs.writeFileSync(dumpPath, decrypted)
    
    // Restaurar com pg_restore
    log('📥 Restaurando banco de dados...')
    const pgRestoreCmd = `pg_restore --dbname="${config.databaseUrlRestauracao}" --clean --if-exists --no-owner --no-acl "${dumpPath}"`
    
    try {
      execSync(pgRestoreCmd, { stdio: 'inherit' })
      log('✅ Restauração concluída com sucesso!')
    } catch (error) {
      // pg_restore pode retornar exit code != 0 mesmo com sucesso parcial
      console.warn('⚠️  pg_restore retornou erro (pode ser normal se banco estava vazio)')
    }
    
    // Limpar
    log('🧹 Limpando arquivos temporários...')
    fs.rmSync(tempDir, { recursive: true, force: true })
    
    log('✅ Processo de restauração finalizado')
    log('ℹ️  Recomendação: Execute as migrations e valide os dados')
    
  } catch (error) {
    erro('Falha na restauração', error)
  }
}

restaurarBackup()
