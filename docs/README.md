# Documentação do AgendaJhoninha

Esta pasta reúne a documentação das funcionalidades principais do sistema: como a agenda é calculada, como as notificações funcionam, como o backup é feito e restaurado, quais são as regras de segurança e como o deploy está organizado.

Os arquivos `README.md` da raiz, do backend, do app do cliente e da dashboard continuam sendo a referência de instalação e de apresentação de cada parte. Aqui o foco é o comportamento do sistema depois de instalado.

## Índice

- [Arquitetura e deploy](arquitetura-e-deploy.md) — os três serviços, o banco, as migrations, a verificação de saúde e a ordem segura de publicação.
- [Agendamentos, datas e horários](agendamentos-e-horarios.md) — fuso horário, grade de horários, disponibilidade, bloqueios, cancelamentos e o status “em andamento”.
- [Notificações push e internas](notificacoes-push.md) — eventos que avisam cliente e administrador, inscrição por aparelho, fila de envio e a caixa de notificações da dashboard.
- [Backup e restauração](backup-e-restauracao.md) — cópia completa do banco no Cloudflare R2, criptografia, retenção, verificação e restauração.
- [Segurança e sessões](seguranca-e-sessoes.md) — login, sessão do administrador, proteção das rotas, limites de requisições e cuidados com segredos.
- [Imagens e foto do profissional](imagens-e-upload.md) — pasta global de imagens, variantes geradas no build, cache e o upload da foto do barbeiro.
- [Operação e manutenção](operacao-e-manutencao.md) — rotina de conferência, sinais de problema e limites conhecidos do sistema.

## Convenções usadas nestes documentos

- Nomes de variáveis de ambiente aparecem apenas como nome, sem valor. Valores e segredos ficam no painel do serviço onde o sistema roda, nunca no repositório.
- Caminhos como `backend/src/modulos/backup/` são relativos à raiz do repositório.
- Quando um comportamento depende de configuração externa, por exemplo chaves de notificação ou o agendamento do backup, o documento diz isso de forma explícita. Código presente no repositório não significa, por si só, que o recurso esteja ativo em produção.
