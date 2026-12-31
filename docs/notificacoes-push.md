# Notificações push e internas

O sistema tem dois tipos de aviso. As notificações push chegam no aparelho, mesmo com o app fechado, usando o padrão Web Push do navegador. As notificações internas são a caixa de avisos do sino na dashboard. Para o administrador, os dois nascem do mesmo fato: a notificação interna é criada e o push sai com o mesmo título e a mesma mensagem.

## Quem recebe o quê

O cliente recebe push nos aparelhos em que ativou as notificações para o telefone dele:

- confirmação quando um agendamento é criado, tenha sido ele ou a barbearia quem agendou;
- aviso quando a barbearia cancela o atendimento dele;
- aviso quando a barbearia registra falta;
- confirmação nova quando um agendamento cancelado é reativado.

Não há lembrete antes do horário, aviso de atendimento concluído nem push para o cliente quando ele próprio cancela.

O administrador recebe notificação interna e push em dois casos: quando um cliente agenda e quando um cliente cancela. Agendamento criado pelo próprio painel entra na caixa de notificações, mas não gera push, para o administrador não ser avisado da própria ação. Cancelar, concluir, marcar falta e reativar pelo painel não geram aviso para o administrador.

Ao tocar numa notificação, o cliente cai na tela dos agendamentos dele e o administrador cai direto nos detalhes daquele agendamento.

## Ativação e inscrição por aparelho

A ativação é por aparelho e por navegador. No app, o cartão de notificações fica em “Meus Agendamentos”; na dashboard, fica nas configurações do perfil. A permissão do navegador só é pedida a partir do toque do usuário, nunca automaticamente ao abrir a tela.

Cada inscrição é uma linha na tabela `inscricoes_push`, identificada pelo endereço de entrega que o navegador fornece. Para o cliente, a inscrição é ligada ao telefone informado; para o administrador, à conta da sessão. Se o mesmo aparelho for inscrito de novo para outro telefone ou outra conta, a inscrição muda de dono e o dono anterior para de receber naquele aparelho.

Cada pessoa mantém no máximo 10 inscrições ativas; ao passar disso, as mais antigas são desativadas. Desativar nas configurações remove a inscrição do servidor e cancela a inscrição no navegador. Sair da conta na dashboard não desativa o push daquele aparelho: para parar de receber, é preciso desativar no cartão de notificações.

No iPhone e no iPad, push pela web só funciona com o app instalado na tela inicial, em iOS 16.4 ou mais novo. Sem instalar, o cartão do app explica isso em vez de pedir uma permissão que o sistema não concederia. Se a permissão já tiver sido negada no navegador, nenhum código consegue pedi-la de novo: a liberação precisa ser feita nas configurações do site, no próprio navegador.

## Chaves VAPID

O envio usa um par de chaves VAPID, configurado nas variáveis `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` e `VAPID_SUBJECT` do serviço da API. As três andam juntas: ou todas preenchidas, ou nenhuma. Configuração pela metade impede a API de subir, para o erro aparecer no deploy e não no primeiro aviso que não chegar.

Sem as chaves, o sistema funciona normalmente, apenas sem enviar push, e as telas de ativação mostram o recurso como não configurado. A chave pública é entregue ao navegador para criar a inscrição; a privada fica só no servidor.

Trocar o par de chaves invalida as inscrições existentes. Depois de uma troca, cada aparelho precisa ativar as notificações novamente. Por isso as chaves devem ser geradas uma única vez e guardadas com o mesmo cuidado das outras variáveis secretas.

## Como o envio funciona

O push nunca segura a requisição principal. Agendar ou cancelar responde ao usuário primeiro, e o envio entra numa fila em memória do processo da API, processada em seguida, com até 5 aparelhos por vez.

Falha passageira do serviço de entrega, como erro temporário ou limite de requisições, é tentada de novo até 3 vezes, com espera crescente. Inscrição que o serviço de entrega diz não existir mais é apagada do banco na hora. Outras falhas contam contra a inscrição: depois de 5 falhas seguidas ela é desativada, e um envio com sucesso zera essa contagem.

Avisos repetidos do mesmo evento para o mesmo agendamento são barrados por uma janela de 10 minutos. Isso evita push duplicado quando uma operação é repetida, mas também significa que cancelar, reativar e cancelar de novo dentro de poucos minutos pode não gerar o segundo aviso de cancelamento.

Como a fila vive na memória do processo, um reinício ou deploy da API no meio do caminho perde os avisos que ainda estavam na fila. O agendamento em si não é afetado; o que se perde é só o aviso.

## Caixa de notificações da dashboard

O sino perto do botão de sair mostra as notificações internas mais recentes, até 50, com o contador de não lidas. A lista se atualiza ao entrar, a cada minuto com a aba visível, ao abrir o painel e imediatamente quando um push chega com a dashboard aberta.

Arrastar uma notificação para o lado, ou usar o botão de remover, tira o item da caixa. “Remover todas” limpa a caixa inteira. Nada é apagado do banco: remover apenas marca a notificação como ocultada, e ela deixa de aparecer na listagem. Não existe tela de histórico para rever notificações removidas.

## Limites conhecidos

A identidade do cliente no app é o telefone, sem código de verificação. Quem souber o telefone de um cliente pode ativar notificações para esse número no próprio aparelho e receber os avisos dele, com serviço, barbeiro, data e hora. É o mesmo nível de confiança do restante do app do cliente, que também lista e cancela agendamentos só com o telefone.

Na base atual, o aviso push do cliente pode chegar com título e texto genéricos em vez dos detalhes do agendamento, por uma divergência entre o formato enviado pela API e o formato lido pelo service worker do app. O toque na notificação continua levando para a tela certa. A dashboard não tem esse problema.
