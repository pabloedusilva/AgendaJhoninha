# Operação e manutenção

Este documento reúne a rotina mínima para manter o AgendaJhoninha saudável e os limites que vale conhecer antes de estranhar algum comportamento.

## Conferência periódica

Uma vez por mês, ou depois de qualquer mudança grande, vale conferir:

1. A rota `/health` da API responde normalmente.
2. O backup mais recente existe no R2, com manifesto válido, e a verificação dele passa.
3. Um ensaio de restauração num banco descartável foi feito há pouco tempo, não só a verificação do arquivo.
4. Login, atualização da página e saída da conta funcionam na dashboard, sem pedir senha a cada atualização.
5. Um agendamento de teste aparece na dashboard, gera o aviso esperado e pode ser cancelado.
6. As imagens dos serviços aparecem na tela de agendar e a foto do profissional está correta.
7. O atalho do aplicativo instalado abre na versão atual. Se prender numa versão antiga, remover o atalho e adicionar de novo resolve o cache do aparelho.

## Sinais de problema e onde olhar

- **Tela de carregamento não sai:** a API não está respondendo em `/health` ou o banco não responde. Confira o serviço da API no Render e o estado do Supabase. Serviço gratuito que dorme demora a acordar na primeira visita; isso é esperado, travar para sempre não é.
- **API não sobe depois de deploy:** em geral é variável de ambiente inválida ou migration faltando. A mensagem de subida aponta a variável ou pede para rodar `npm run migrar`.
- **Dashboard desloga ao atualizar:** confira se as URLs públicas dos frontends estão corretas nas variáveis da API e se o navegador aceita o cookie de sessão entre os endereços dos serviços. Endereço trocado ou com barra no final é causa comum.
- **Notificação não chega:** confira se o trio de chaves VAPID está preenchido na API, se a permissão foi concedida naquele aparelho e, no iPhone, se o app está instalado na tela inicial. Troca recente das chaves exige ativar de novo em cada aparelho.
- **Imagem de serviço volta para a padrão:** o caminho gravado não corresponde a nenhum arquivo da galeria atual. Reabrir o serviço na dashboard e escolher a imagem de novo grava o caminho certo.
- **Backup atrasado:** confira a última execução do workflow no GitHub e o manifesto mais recente no R2. Lembre que o agendamento só vale a partir da branch padrão e que o workflow atual tem divergências a corrigir, descritas no documento de backup.

## Limites conhecidos

- O cliente é identificado só pelo telefone, sem código de verificação, para listar, cancelar e receber avisos dos agendamentos.
- Não há lembrete de agendamento antes do horário, nem remarcação como operação própria: remarcar é cancelar e agendar de novo.
- Bloqueio novo não trata agendamento já confirmado no mesmo intervalo. A conferência é manual.
- A fila de notificações e os contadores de limite vivem na memória da API. Reinício perde avisos ainda na fila e zera contagens; o desenho atual pressupõe uma única instância da API.
- O backup é cópia completa periódica, com perda máxima de até cerca de 6 horas de alterações no pior caso. Não há restauração para um instante arbitrário.
- A foto do profissional não aceita HEIC, formato comum em fotos de iPhone. Nesses aparelhos, pode ser preciso converter a imagem antes de enviar.
- Não há segundo fator de autenticação, lista de sessões abertas nem botão de sair de todos os aparelhos. Trocar a senha encerra as outras sessões.
- Os horários de funcionamento não cruzam a meia-noite e períodos sobrepostos no mesmo dia não são barrados na gravação; a grade pode mostrar horário duplicado se o cadastro ficar assim.

## Antes de mudar qualquer coisa

Mudanças de estrutura do banco entram como migration nova, nunca editando uma já aplicada. Mudanças que afetam os dois frontends, como imagens e textos de notificação, precisam ser conferidas nos dois lados, porque app e dashboard são serviços separados com caches próprios. E qualquer publicação segue a ordem do documento de arquitetura: merge, migration, deploy da API, deploy dos frontends e conferência no ar.
