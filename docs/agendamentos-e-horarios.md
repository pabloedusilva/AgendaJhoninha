# Agendamentos, datas e horários

## Fuso horário e armazenamento

Toda a operação da barbearia acontece no fuso `America/Sao_Paulo`, configurável pela variável `FUSO_HORARIO`. No banco, cada agendamento e cada bloqueio guardam o instante de início e de fim em UTC, no tipo `timestamptz` do PostgreSQL. Os horários de funcionamento, por outro lado, são guardados como hora local de cada dia da semana, porque “abre às 8h” é uma regra do relógio da barbearia, não um instante absoluto.

A conversão entre data e hora locais e o instante UTC é feita num único módulo, `backend/src/utilitarios/datas.js`. É isso que impede horário deslocado ou sumido: nenhum outro lugar do código faz essa conta por conta própria. Nas respostas da API, cada agendamento traz a data e a hora já convertidas para o fuso da barbearia, além dos instantes em UTC para quem precisar deles.

## Como a grade de horários é montada

Os horários oferecidos ao cliente nascem dos períodos de funcionamento do barbeiro naquele dia da semana. Cada período pode ser separado, por exemplo manhã e tarde com pausa para almoço. Dentro de cada período, a grade começa no horário de abertura e avança em passos iguais à duração do serviço escolhido. Um serviço de 45 minutos num período das 8h às 12h gera 8h, 8h45, 9h30 e assim por diante, e só entram horários que terminam antes do fechamento.

Dessa grade são retirados os horários que:

- colidem com um agendamento confirmado ou concluído do mesmo barbeiro;
- colidem com um bloqueio, seja do barbeiro ou da barbearia inteira;
- já passaram ou estão a menos de 30 minutos de antecedência.

Os horários ocupados e passados continuam aparecendo na resposta, marcados como indisponíveis, para a tela poder mostrá-los desabilitados sem a grade mudar de forma. Como a grade é ancorada no início de cada período, um agendamento vizinho não faz os outros horários “andarem”: eles continuam exatamente nos mesmos lugares.

A consulta de disponibilidade aceita datas até cerca de 60 dias à frente. O resultado fica em cache por 5 segundos na API, e qualquer escrita de agendamento, bloqueio, funcionamento ou serviço limpa esse cache na hora. O cache é só uma otimização de leitura: na hora de criar o agendamento, tudo é conferido de novo no banco.

## Criação e a garantia contra duplicidade

Ao agendar, o cliente informa barbeiro, serviço, data, hora, nome e telefone. O preço e a duração são lidos do serviço no banco, nunca aceitos do navegador, e ficam registrados no agendamento como estavam naquele momento. Se o preço do serviço mudar depois, agendamentos antigos mantêm o valor original.

A antecedência mínima é de 30 minutos e a máxima, de 60 dias. Antes de gravar, a API confere se o intervalo inteiro cabe num período de funcionamento e se não colide com bloqueio.

A garantia final contra dois clientes no mesmo horário está no banco: uma constraint de exclusão recusa agendamentos ativos sobrepostos para o mesmo barbeiro, mesmo que duas requisições cheguem ao mesmo tempo. Quem perder a corrida recebe um erro de conflito e volta para escolher outro horário. Um atendimento pode começar exatamente quando o anterior termina, sem precisar de folga entre eles.

Agendamento cancelado ou com falta registrada libera o horário. Agendamento concluído continua ocupando a grade, porque ele de fato aconteceu naquele intervalo.

## Bloqueios

Um bloqueio reserva um intervalo em que não se agenda: folga, compromisso, manutenção. Ele pode valer para um barbeiro específico ou para a barbearia inteira. Bloqueio é sempre de um único dia, com hora de fim maior que a de início, sem recorrência.

Criar um bloqueio sobre um horário que já tem agendamento confirmado não cancela nem avisa esse agendamento. Quem bloqueia precisa conferir a agenda do dia antes, e tratar manualmente qualquer cliente já marcado naquele intervalo.

## Cancelamento e quem cancelou

O cliente cancela pelo app informando o telefone usado no agendamento. Só é possível cancelar agendamento ainda confirmado e com início no futuro, sem antecedência mínima. Cancelar de novo um agendamento já cancelado não gera erro: o sistema devolve o estado atual.

O administrador pode cancelar, concluir, marcar falta e reativar um cancelado pela dashboard. Concluído e falta são estados finais. Reativar um cancelado pode falhar com conflito se outra pessoa pegou o horário nesse meio-tempo.

O sistema registra quem cancelou, na mesma escrita que muda o status:

- cancelamento pelo painel grava o autor como profissional, e o cliente vê o aviso de que foi cancelado pela barbearia, com a orientação de entrar em contato para saber mais;
- cancelamento pelo app grava o autor como cliente, com o nome que está no cadastro daquele telefone, e a dashboard mostra por quem foi cancelado.

Esse registro é definido pelo servidor a partir da rota usada, nunca por um campo enviado pelo navegador. Reativar o agendamento limpa o autor, o nome e o instante do cancelamento. Agendamentos cancelados antes dessa funcionalidade existir não têm autor registrado, e a tela simplesmente não mostra essa linha, sem inventar informação.

## Status “em andamento”

“Em andamento” não é um status gravado no banco. É uma leitura que a dashboard faz do relógio: um agendamento confirmado aparece em andamento somente entre o início e o fim programados, ou seja, durante a duração do serviço. Um corte das 13h com 45 minutos fica em andamento até 13h45 e depois volta ao card normal, mesmo que o próximo atendimento seja só às 15h30. O próximo só entra em andamento no horário dele.

Se o próximo atendimento válido do mesmo barbeiro começar antes do fim programado do atual, o atual sai de andamento quando o próximo começa. Cancelados e faltas não encerram nem estendem o atendimento em curso. Como a regra usa o relógio do navegador de quem está com a dashboard aberta, um aparelho com a hora errada mostra o destaque no momento errado; os horários da agenda em si continuam vindo do servidor.
