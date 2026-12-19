# Segurança e sessões

## Quem pode fazer o quê

O sistema tem dois públicos. O cliente, sem conta e sem senha, acessa apenas o catálogo público, a disponibilidade, a criação do próprio agendamento e a lista e o cancelamento dos agendamentos do telefone informado. O administrador, com login, acessa a dashboard e todas as rotas de gestão.

Toda rota administrativa exige autenticação conferida no servidor, em cada requisição. Esconder botão na tela nunca é a proteção: mesmo chamando a API diretamente, sem sessão válida a resposta é de não autorizado.

A identidade do cliente é o número de telefone, sem código de verificação. É uma escolha de praticidade para um app de agendamento, mas significa que quem souber o telefone de um cliente consegue ver e cancelar os agendamentos dele. Os limites de requisições descritos abaixo reduzem abuso em massa, sem mudar esse fato.

## Login e senha do administrador

A senha é guardada somente como hash bcrypt, com custo 12. Nem o banco nem os logs conhecem a senha original. O login responde a mesma mensagem genérica para usuário inexistente, conta inativa e senha errada, e o tempo de resposta é mantido parecido nos três casos, para não entregar qual parte estava errada.

Senha nova precisa ter de 10 a 72 caracteres, com letra e número. A senha inicial criada na instalação não passa por essa regra e não há troca obrigatória no primeiro acesso: trocar a senha inicial logo depois do primeiro login é um passo manual importante. Não há segundo fator de autenticação.

## Como a sessão funciona

A sessão do administrador usa dois tokens com papéis diferentes:

- O token de acesso é um JWT de vida curta, no máximo 15 minutos, que a dashboard mantém só em memória. Ele nunca é gravado em armazenamento do navegador.
- O token de renovação é um valor aleatório longo, guardado num cookie `httpOnly`, que o JavaScript da página não consegue ler. No banco fica apenas a soma de verificação desse token, nunca o token em si.

Cada login cria uma família de sessão no banco, com prazo absoluto próprio. Com “manter conectado” marcado, a família dura até 30 dias; sem marcar, o teto é de 12 horas e o cookie some ao fechar o navegador. Atualizar a página, fechar e reabrir a dashboard ou usar o PWA restaura a sessão a partir desse cookie, sem pedir senha de novo, enquanto a família estiver dentro do prazo.

A cada renovação, o token de renovação é trocado por um novo e o anterior deixa de valer. Se um token antigo reaparecer depois da janela curta de tolerância para requisições simultâneas, o sistema trata como possível roubo e encerra a família inteira, derrubando aquela sessão em todos os lugares onde ela estava aberta. Sair da conta encerra só a família daquele aparelho.

Trocar a senha ou o nome de usuário exige a senha atual e a sessão atual válida. Ao concluir, todas as outras sessões são encerradas e a atual continua aberta, sem deslogar quem fez a troca. Senha atual errada mostra o erro e mantém a sessão como estava.

A validade da sessão é conferida no banco, com um cache de 5 segundos para a dashboard não sobrecarregar o banco com as várias requisições que uma tela faz ao abrir. Na prática, um encerramento de sessão pode levar até 5 segundos para valer em outra instância da API. Erro de banco nessa conferência nunca desloga o administrador: a resposta é de serviço temporariamente indisponível, e a tela tenta de novo.

## Proteção das requisições

As rotas que usam o cookie de sessão exigem que a origem da requisição seja exatamente o endereço conhecido da dashboard. Isso impede que um site qualquer tente usar o navegador do administrador logado para chamar a API. As demais ações administrativas usam o token de acesso no cabeçalho, que um site estranho não conhece.

O CORS segue a mesma lista fechada de origens: só o app do cliente e a dashboard recebem permissão de leitura no navegador. Origem fora da lista não recebe essa permissão. Vale lembrar que CORS é uma regra do navegador, não uma autenticação; quem protege as rotas é a conferência de sessão e de origem descrita acima.

A API responde com cabeçalhos de proteção que impedem incorporação em outros sites, carregamento de conteúdo estranho e vazamento de endereço de origem, e não anuncia a tecnologia usada. Os sites estáticos têm política de conteúdo própria, definida no `render.yaml`. O corpo das requisições comuns tem teto de 64 KB; o envio da foto do profissional tem limite próprio, descrito no documento de imagens.

Todas as consultas ao banco usam parâmetros separados do texto da consulta, o que fecha a porta para injeção de SQL pelos campos do sistema. Os dados recebidos são validados campo a campo antes de qualquer uso, e valores como preço e duração são sempre lidos do banco, nunca aceitos do navegador.

## Limites de requisições

Para conter abuso e força bruta, a API limita a frequência por origem:

- login: poucas falhas por endereço e por conta a cada 15 minutos, contando só tentativas erradas;
- agendamento e cancelamento pelo cliente: limite por hora e por telefone;
- inscrição de notificações e envio de foto: limites próprios por hora;
- leitura pública e uso geral: limites por minuto, com a rota de saúde separada para não bloquear a tela de carregamento.

Esses contadores vivem na memória do processo da API. Um reinício zera as contagens, e mais de uma instância da API multiplicaria os limites. Para o tamanho atual do sistema, com uma instância, o comportamento é o esperado.

## Banco de dados

A migration `009_rls_supabase.sql` fecha as tabelas para os papéis públicos do Supabase e ativa a segurança em nível de linha sem políticas de acesso. Na prática, a API de dados do Supabase não enxerga as tabelas, e somente o backend, conectando como dono, trabalha com os dados. A subida da API confere essa proteção junto das demais tabelas e colunas obrigatórias.

## Segredos

Nenhum segredo fica no repositório: string de conexão, segredo de sessão, chaves de notificação e credenciais de backup vivem nas variáveis de ambiente do Render e nos secrets do GitHub. Os arquivos `.env.example` listam apenas nomes de variáveis.

Se uma credencial já foi compartilhada fora desses cofres, por exemplo numa conversa, ela deve ser considerada exposta e trocada no provedor, mesmo que nada indique uso indevido. Isso vale para senha do banco, chaves do armazenamento de backup e chaves de notificação.
