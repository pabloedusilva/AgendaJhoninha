# Backup e restauração

O backup do AgendaJhoninha é uma cópia completa do banco de dados, criptografada antes de sair da máquina que a gerou e guardada no Cloudflare R2. Ele roda como processo separado, nunca dentro da API: se o backup falhar, o sistema continua atendendo normalmente.

Não é replicação contínua nem restauração para um instante qualquer. Cada backup é uma fotografia completa do banco no momento em que foi gerado. Com a frequência prevista de 6 em 6 horas, o pior caso de perda é o trabalho feito desde o último backup com sucesso, ou seja, até cerca de 6 horas de agendamentos e alterações.

## Como um backup é gerado

O código fica em `backend/src/modulos/backup/` e o comando é:

```bash
cd backend
npm run backup
```

O passo a passo de cada execução:

1. Um arquivo de trava no próprio R2 impede duas execuções ao mesmo tempo, por exemplo o agendamento e uma execução manual. A trava expira em 30 minutos.
2. O dump é gerado com a ferramenta oficial `pg_dump`, em formato customizado e comprimido, incluindo estrutura, dados, índices, constraints e sequências. A senha do banco nunca aparece na linha de comando: ela é passada ao processo por variáveis de ambiente.
3. O arquivo é criptografado com AES-256-GCM, com um valor aleatório novo a cada backup. Arquivo adulterado ou chave errada geram erro na leitura, nunca dado corrompido em silêncio.
4. O arquivo cifrado é enviado ao R2 e o tamanho é conferido de volta.
5. Antes de concluir, o sistema baixa o arquivo que acabou de enviar, confere a soma de verificação, descriptografa e confere a soma do conteúdo original. Só um backup que passou por essa ida e volta é considerado válido.
6. Um manifesto em JSON é gravado junto, com data, tamanho, somas de verificação, versão da ferramenta e identificação da chave usada. O manifesto não contém credenciais nem dados de clientes.
7. A retenção antiga é limpa, conforme a política abaixo.

A foto enviada do profissional mora no banco, então já vai dentro do dump. Imagens externas antigas, referenciadas por endereço, são copiadas à parte, também criptografadas, somente quando mudaram desde a última cópia.

## Chave de criptografia

A chave fica na variável `BACKUP_CHAVE_CRIPTOGRAFIA`, fora do R2 e fora do Git. Sem ela, os arquivos guardados não podem ser lidos: perder a chave é perder os backups. Ela deve estar guardada também fora do ambiente de execução, num cofre de senhas, junto das outras credenciais importantes do projeto.

Para trocar a chave sem perder os backups antigos, a nova entra como chave atual, identificada por `BACKUP_CHAVE_ID`, e as anteriores ficam em `BACKUP_CHAVES_ANTERIORES`, usadas só para leitura. Cada arquivo registra com qual chave foi cifrado.

## Retenção

A política mantém todos os backups válidos dos últimos 30 dias, um por semana nas últimas 8 semanas e um por mês nos últimos 12 meses. O backup válido mais recente nunca é apagado pela limpeza. Os prazos são ajustáveis pelas variáveis `BACKUP_RETENCAO_DIARIOS`, `BACKUP_RETENCAO_SEMANAIS` e `BACKUP_RETENCAO_MENSAIS`, no ambiente onde o backup roda.

## Agendamento

O arquivo `.github/workflows/backup.yml` descreve a execução automática a cada 6 horas pelo GitHub Actions, com disparo manual também disponível. Dois cuidados sobre o estado atual:

- Agendamento do GitHub Actions só fica ativo a partir da branch padrão do repositório, a `main`. Enquanto o workflow não chegar lá, ele não roda sozinho, por mais que o arquivo exista em outras branches.
- O workflow atual ainda faz checkout de uma branch antiga e fixa, e os passos de verificação dele têm divergências de variáveis e de condição que fazem a verificação pós-backup falhar e a verificação diária nunca executar. Antes de confiar no agendamento, esses pontos precisam ser corrigidos e a primeira execução manual precisa ser conferida até o manifesto aparecer no R2.

As variáveis do backup são cadastradas como secrets do GitHub: `DATABASE_URL`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` e `BACKUP_CHAVE_CRIPTOGRAFIA`. A conexão usada pelo backup deve ser adequada ao `pg_dump`; é uma configuração separada da conexão da API, que usa o pooler.

## Verificação

```bash
cd backend
npm run verificar-backup
```

A verificação pega o manifesto válido mais recente, confere se ele não está velho demais, baixa o arquivo, confere a soma de verificação do arquivo cifrado, descriptografa e confere a soma do conteúdo original. Idade sozinha não aprova um backup.

Ela prova que o arquivo está íntegro e legível com a chave configurada. Ela não prova que a restauração completa funciona num banco novo. Esse ensaio precisa ser feito de tempos em tempos, restaurando num banco descartável e conferindo tabelas, contagens e login, como descrito a seguir.

## Restauração

```bash
cd backend
npm run restaurar-backup
```

A restauração sempre exige o destino explícito na variável `DATABASE_URL_RESTAURACAO`. Ela nunca usa a conexão principal como destino por acidente, e pede a confirmação digitando o endereço do banco de destino antes de começar. Sem indicar qual backup, usa o válido mais recente; com `--id`, usa um específico.

As somas de verificação são conferidas antes de qualquer escrita. O conteúdo descriptografado fica só em memória e é entregue direto à ferramenta oficial `pg_restore`, sem arquivo legível gravado em disco e sem senha na linha de comando.

A restauração é destrutiva no destino: objetos existentes com o mesmo nome são derrubados e recriados. Por isso o destino correto de um ensaio é sempre um banco descartável, nunca o banco em uso. Se algo falhar no meio, o destino pode ficar parcialmente restaurado; nesse caso, o caminho é limpar o destino e repetir.

Depois de restaurar, rode `npm run migrar` apontando para o banco restaurado, para garantir que a estrutura esteja na versão atual do código, e confira o básico: contagem de agendamentos, login do administrador, disponibilidade de um dia conhecido e foto do profissional.

Papéis e privilégios do Supabase não vão dentro do backup. Restaurar num projeto novo depende de o provedor recriar a base dele, e as migrations recriam extensões e proteções. As imagens externas copiadas à parte também não são restauradas por script: elas ficam guardadas no R2 para recuperação manual, se um dia forem necessárias.
