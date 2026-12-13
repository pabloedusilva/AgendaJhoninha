#!/usr/bin/env node
/**
 * Script de backup completo do banco para Cloudflare R2
 * 
 * Fluxo:
 * 1. Extrai dump do PostgreSQL (pg_dump --format=custom)
 * 2. Criptografa com AES-256-GCM
 * 3. Envia para R2 com path timestampado
 * 4. Gera manifesto com checksums e metadados
 * 5. Aplica política de retenção (diário/semanal/mensal)
 */

import { execSync } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { URL } from 'url'
import { promisify } from 'util'
import { resolve4 } from 'dns'
import { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectCommand } from '@aws-sdk/client-s3'

const resolve4Async = promisify(resolve4)

// Configuração via variáveis de ambiente
const config = {
  databaseUrl: process.env.DATABASE_URL,
  r2Endpoint: process.env.R2_ENDPOINT,
  r2AccessKeyId: process.env.R2_ACCESS_KEY_ID,
  r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  r2Bucket: process.env.R2_BUCKET,
  chaveEncriptacao: process.env.BACKUP_CHAVE_CRIPTOGRAFIA,
  retencaoDias: parseInt(process.env.BACKUP_RETENTION_DAYS || '30', 10),
  retencaoSemanas: parseInt(process.env.BACKUP_RETENTION_WEEKS || '8', 10),
  retencaoMeses: parseInt(process.env.BACKUP_RETENTION_MONTHS || '12', 10),
}

// Validação
const obrigatorias = ['databaseUrl', 'r2Endpoint', 'r2AccessKeyId', 'r2SecretAccessKey', 'r2Bucket', 'chaveEncriptacao']
const faltando = obrigatorias.filter(k => !config[k])
if (faltando.length > 0) {
  console.error('ERRO: Variáveis obrigatórias faltando:', faltando.join(', '))
  process.exit(1)
}

// Cliente S3 (compatível com R2)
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
  console.error(`[${new Date().toISOString()}] ERRO: ${msg}`)
  if (error) console.error(error)
  process.exit(1)
}

async function criarBackup() {
  const inicio = Date.now()
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const ano = new Date().getUTCFullYear()
  const mes = String(new Date().getUTCMonth() + 1).padStart(2, '0')
  const dia = String(new Date().getUTCDate()).padStart(2, '0')
  
  const tempDir = path.join(process.cwd(), '.tmp-backup')
  const dumpPath = path.join(tempDir, 'dump.sql')
  const encryptedPath = path.join(tempDir, 'dump.sql.enc')
  
  try {
    // 1. Preparar diretório temporário
    log('Preparando diretório temporário...')
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
    fs.mkdirSync(tempDir, { recursive: true })
    
    // 2. Resolver host para IPv4 usando DNS nativo do Node.js
    log('Resolvendo hostname para IPv4...')
    const urlObj = new URL(config.databaseUrl)
    const hostname = urlObj.hostname
    const username = urlObj.username
    const password = urlObj.password
    const port = urlObj.port || '5432'
    const database = urlObj.pathname.substring(1) // Remove o '/' inicial
    
    log(`Hostname original: ${hostname}`)
    
    // Usar DNS nativo do Node.js (força IPv4)
    let ipv4Address
    try {
      const addresses = await resolve4Async(hostname)
      if (!addresses || addresses.length === 0) {
        throw new Error('Nenhum endereço IPv4 encontrado via DNS')
      }
      ipv4Address = addresses[0]
      log(`Resolvido ${hostname} -> ${ipv4Address} (via Node.js DNS)`)
    } catch (err) {
      log(`Erro ao resolver com Node.js DNS: ${err.message}`)
      
      // Fallback: tentar com comandos do sistema
      try {
        log('Tentando fallback com dig...')
        const digResult = execSync(`dig +short A ${hostname} | head -n1`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
        ipv4Address = digResult.trim()
        
        if (!ipv4Address) {
          log('dig não retornou resultado. Tentando getent...')
          const getentResult = execSync(`getent ahostsv4 ${hostname} | head -n1 | awk '{print $1}'`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
          ipv4Address = getentResult.trim()
        }
        
        if (!ipv4Address || ipv4Address.includes(':')) {
          throw new Error('Nenhum endereço IPv4 válido encontrado')
        }
        log(`Resolvido ${hostname} -> ${ipv4Address} (via fallback)`)
      } catch (fallbackErr) {
        erro('Falha ao resolver hostname para IPv4', fallbackErr)
      }
    }
    
    // 3. Executar pg_dump usando variáveis de ambiente (mais confiável que URL)
    log('Executando pg_dump...')
    const env = { 
      ...process.env,
      PGHOST: ipv4Address,
      PGPORT: port,
      PGDATABASE: database,
      PGUSER: username,
      PGPASSWORD: password,
      PGCLIENTENCODING: 'UTF8'
    }
    
    log(`Conectando em: ${ipv4Address}:${port}/${database} como ${username}`)
    const pgDumpCmd = `pg_dump --format=custom --no-owner --no-acl --file="${dumpPath}"`
    execSync(pgDumpCmd, { stdio: 'inherit', env })
    
    const dumpSize = fs.statSync(dumpPath).size
    log(`Dump criado: ${(dumpSize / 1024 / 1024).toFixed(2)} MB`)
    
    // 3. Calcular checksum do dump original
    const dumpBuffer = fs.readFileSync(dumpPath)
    const dumpSha256 = crypto.createHash('sha256').update(dumpBuffer).digest('hex')
    log(`SHA-256 do dump: ${dumpSha256.substring(0, 16)}...`)
    
    // 4. Criptografar (AES-256-GCM)
    log('Criptografando...')
    const chave = Buffer.from(config.chaveEncriptacao, 'base64')
    const iv = crypto.randomBytes(16)
    const cipher = crypto.createCipheriv('aes-256-gcm', chave, iv)
    
    const encrypted = Buffer.concat([
      cipher.update(dumpBuffer),
      cipher.final(),
    ])
    const authTag = cipher.getAuthTag()
    
    // Formato: [IV:16bytes][AuthTag:16bytes][Data:encrypted]
    const finalBuffer = Buffer.concat([iv, authTag, encrypted])
    fs.writeFileSync(encryptedPath, finalBuffer)
    
    const encryptedSize = fs.statSync(encryptedPath).size
    const encryptedSha256 = crypto.createHash('sha256').update(finalBuffer).digest('hex')
    log(`Arquivo criptografado: ${(encryptedSize / 1024 / 1024).toFixed(2)} MB`)
    
    // 5. Upload para R2
    const r2Key = `database/full/${ano}/${mes}/${dia}/${timestamp}.dump.enc`
    log(`Enviando para R2: ${r2Key}`)
    
    await s3.send(new PutObjectCommand({
      Bucket: config.r2Bucket,
      Key: r2Key,
      Body: finalBuffer,
      ContentType: 'application/octet-stream',
      Metadata: {
        'backup-timestamp': timestamp,
        'dump-sha256': dumpSha256,
        'encrypted-sha256': encryptedSha256,
        'original-size': String(dumpSize),
        'encrypted-size': String(encryptedSize),
      },
    }))
    
    log('Upload concluído')
    
    // 6. Criar manifesto
    const manifestoKey = `manifests/${ano}/${mes}/${dia}/manifesto_${timestamp}.json`
    const manifesto = {
      versao: '1.0',
      timestamp,
      backupPath: r2Key,
      checksums: {
        dumpSha256,
        encryptedSha256,
      },
      tamanhos: {
        original: dumpSize,
        criptografado: encryptedSize,
      },
      retencao: {
        dias: config.retencaoDias,
        semanas: config.retencaoSemanas,
        meses: config.retencaoMeses,
      },
      status: 'concluido',
      duracao: Date.now() - inicio,
    }
    
    log('Criando manifesto...')
    await s3.send(new PutObjectCommand({
      Bucket: config.r2Bucket,
      Key: manifestoKey,
      Body: JSON.stringify(manifesto, null, 2),
      ContentType: 'application/json',
    }))
    
    log('Manifesto criado')
    
    // 7. Limpar temporários
    log('Limpando arquivos temporários...')
    fs.rmSync(tempDir, { recursive: true, force: true })
    
    // 8. Aplicar retenção
    log('Aplicando política de retenção...')
    await aplicarRetencao()
    
    const duracaoTotal = ((Date.now() - inicio) / 1000).toFixed(1)
    log(`Backup completo em ${duracaoTotal}s`)
    log(`Localização: ${r2Key}`)
    
  } catch (error) {
    erro('Falha no backup', error)
  }
}

async function aplicarRetencao() {
  try {
    const agora = Date.now()
    const umDia = 24 * 60 * 60 * 1000
    
    // Listar todos os backups
    const response = await s3.send(new ListObjectsV2Command({
      Bucket: config.r2Bucket,
      Prefix: 'database/full/',
    }))
    
    if (!response.Contents || response.Contents.length === 0) {
      log('INFO: Nenhum backup para aplicar retenção')
      return
    }
    
    // Categorizar backups
    const backups = response.Contents
      .filter(obj => obj.Key.endsWith('.dump.enc'))
      .map(obj => ({
        key: obj.Key,
        lastModified: new Date(obj.LastModified).getTime(),
        idade: Math.floor((agora - new Date(obj.LastModified).getTime()) / umDia),
      }))
      .sort((a, b) => b.lastModified - a.lastModified)
    
    const paraExcluir = []
    
    for (const backup of backups) {
      const diaDaSemana = new Date(backup.lastModified).getUTCDay()
      const diaDoMes = new Date(backup.lastModified).getUTCDate()
      
      let manter = false
      
      // Diários: mantém últimos N dias
      if (backup.idade <= config.retencaoDias) {
        manter = true
      }
      // Semanais: mantém um por semana (domingo) nas últimas N semanas
      else if (backup.idade <= config.retencaoSemanas * 7 && diaDaSemana === 0) {
        manter = true
      }
      // Mensais: mantém um por mês (dia 1) nos últimos N meses
      else if (backup.idade <= config.retencaoMeses * 30 && diaDoMes === 1) {
        manter = true
      }
      
      if (!manter) {
        paraExcluir.push(backup.key)
      }
    }
    
    if (paraExcluir.length > 0) {
      log(`Excluindo ${paraExcluir.length} backup(s) antigo(s)...`)
      for (const key of paraExcluir) {
        await s3.send(new DeleteObjectCommand({
          Bucket: config.r2Bucket,
          Key: key,
        }))
        log(`   Excluído: ${key}`)
      }
    } else {
      log('INFO: Nenhum backup para excluir')
    }
    
  } catch (error) {
    // Não falha o backup se a retenção der erro
    console.warn('AVISO: Falha ao aplicar retenção:', error.message)
  }
}

// Executar
criarBackup()
