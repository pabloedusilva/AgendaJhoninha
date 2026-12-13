#!/usr/bin/env node
/**
 * Script de verificação de backup
 * 
 * Verifica:
 * 1. Se existe backup recente (últimas N horas)
 * 2. Se o backup pode ser descriptografado
 * 3. Se o checksum bate
 */

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { S3Client, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3'

const config = {
  r2Endpoint: process.env.R2_ENDPOINT,
  r2AccessKeyId: process.env.R2_ACCESS_KEY_ID,
  r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  r2Bucket: process.env.R2_BUCKET,
  chaveEncriptacao: process.env.BACKUP_CHAVE_CRIPTOGRAFIA,
  maxHoras: parseInt(process.argv.find(arg => arg.startsWith('--max-hours='))?.split('=')[1] || '8', 10),
}

const obrigatorias = ['r2Endpoint', 'r2AccessKeyId', 'r2SecretAccessKey', 'r2Bucket']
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

async function verificarBackup() {
  try {
    log('🔍 Buscando backup mais recente...')
    
    // Listar backups
    const response = await s3.send(new ListObjectsV2Command({
      Bucket: config.r2Bucket,
      Prefix: 'database/full/',
    }))
    
    if (!response.Contents || response.Contents.length === 0) {
      console.error('❌ Nenhum backup encontrado')
      process.exit(1)
    }
    
    // Encontrar o mais recente
    const backups = response.Contents
      .filter(obj => obj.Key.endsWith('.dump.enc'))
      .sort((a, b) => new Date(b.LastModified) - new Date(a.LastModified))
    
    const maisRecente = backups[0]
    const idadeHoras = (Date.now() - new Date(maisRecente.LastModified).getTime()) / (1000 * 60 * 60)
    
    log(`📦 Backup mais recente: ${maisRecente.Key}`)
    log(`⏰ Idade: ${idadeHoras.toFixed(1)} horas`)
    
    if (idadeHoras > config.maxHoras) {
      console.error(`❌ Backup está desatualizado (>${config.maxHoras}h)`)
      process.exit(1)
    }
    
    // Se tem chave de criptografia, testa descriptografia
    if (config.chaveEncriptacao) {
      log('🔐 Testando descriptografia...')
      
      const getResponse = await s3.send(new GetObjectCommand({
        Bucket: config.r2Bucket,
        Key: maisRecente.Key,
      }))
      
      const chunks = []
      for await (const chunk of getResponse.Body) {
        chunks.push(chunk)
      }
      const encryptedBuffer = Buffer.concat(chunks)
      
      // Extrair IV, AuthTag e dados
      const iv = encryptedBuffer.subarray(0, 16)
      const authTag = encryptedBuffer.subarray(16, 32)
      const encrypted = encryptedBuffer.subarray(32)
      
      // Descriptografar
      const chave = Buffer.from(config.chaveEncriptacao, 'base64')
      const decipher = crypto.createDecipheriv('aes-256-gcm', chave, iv)
      decipher.setAuthTag(authTag)
      
      const decrypted = Buffer.concat([
        decipher.update(encrypted),
        decipher.final(),
      ])
      
      log(`✅ Descriptografia OK (${(decrypted.length / 1024 / 1024).toFixed(2)} MB)`)
      
      // Verificar checksum se disponível nos metadados
      if (getResponse.Metadata && getResponse.Metadata['dump-sha256']) {
        const checksumEsperado = getResponse.Metadata['dump-sha256']
        const checksumCalculado = crypto.createHash('sha256').update(decrypted).digest('hex')
        
        if (checksumCalculado === checksumEsperado) {
          log('✅ Checksum válido')
        } else {
          console.error('❌ Checksum inválido!')
          process.exit(1)
        }
      }
    }
    
    log('✅ Verificação concluída com sucesso')
    
  } catch (error) {
    console.error('❌ Erro na verificação:', error.message)
    process.exit(1)
  }
}

verificarBackup()
