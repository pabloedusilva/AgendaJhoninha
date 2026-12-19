# Imagens e foto do profissional

## Pasta global de imagens

Todas as imagens fixas do sistema moram num lugar só: `frontend/imagens/`. Ali ficam a logo, o fundo, as imagens padrão, a galeria de serviços, os ícones do aplicativo instalável e a imagem padrão do profissional, em `frontend/imagens/profissional/profissional.webp`.

Durante o build, um plugin do Vite publica essa pasta nos dois frontends, no caminho `/assets/images/`. App do cliente e dashboard enxergam exatamente os mesmos arquivos, então uma imagem escolhida na dashboard aparece no app sem cópia manual e sem depender do endereço de um serviço dentro do outro. Em desenvolvimento, imagem que não existe responde 404 de verdade, em vez de devolver a página do app disfarçada de imagem.

A galeria de serviços é uma lista fechada. A dashboard só oferece as imagens dessa galeria, e a API só aceita imagem que esteja nela. Endereço externo arbitrário não entra como imagem de serviço. Ao adicionar uma imagem nova à galeria, três lugares precisam andar juntos: o arquivo em `frontend/imagens/services/`, o catálogo em `frontend/imagens/catalogo.ts` e a lista conferida pela API em `backend/src/modulos/catalogo/imagens-servicos.js`.

Registros antigos continuam funcionando. Caminho gravado sem barra inicial, com extensão antiga `.jpg`, `.jpeg` ou `.png`, ou até como endereço completo de uma origem anterior, é convertido para o arquivo `.webp` correspondente da galeria. Se o resultado não estiver na galeria oficial, a tela mostra a imagem padrão em vez de um arquivo quebrado.

## Variantes e carregamento

Ninguém baixa a imagem original gigante para mostrar uma miniatura. No build, cada imagem ganha variantes em larguras menores, geradas com a biblioteca sharp: logo, fundo, imagens padrão e serviços têm tamanhos próprios para celular e telas maiores. O navegador escolhe a variante pelo espaço que a imagem ocupa na tela. Se a geração de uma variante falhar, o build falha junto, em vez de publicar imagem pesada ou errada em silêncio.

Na tela, as imagens fora da área visível carregam sob demanda, e as importantes, como a logo, têm prioridade. Enquanto uma imagem carrega, aparece um espaço reservado do mesmo tamanho, para o conteúdo não pular. Em imagens com fundo transparente, como a logo, esse espaço não tem fundo próprio: nada de retângulo atrás da logo durante o carregamento. Se uma imagem falhar, o componente troca uma única vez para a imagem padrão, sem ficar tentando de novo em ciclo.

O cache acompanha esse desenho. Arquivos de código com nome único por versão ficam guardados por um ano. Imagens de nome fixo ficam com cache curto e revalidação, e os endereços do catálogo levam um número de versão. Ao trocar o conteúdo de uma imagem mantendo o mesmo nome, é preciso subir esse número de versão em `frontend/imagens/catalogo.ts`, senão aparelhos com a imagem antiga em cache podem continuar vendo a versão anterior por um tempo.

## Foto do profissional

No cadastro do barbeiro, a dashboard permite escolher uma foto do aparelho, trocar a atual ou deixar sem imagem. Sem foto, o sistema mostra a imagem padrão do profissional da pasta global.

A foto enviada é guardada no banco de dados, já reprocessada:

- só são aceitos JPEG, PNG e WebP de verdade, conferidos pelo conteúdo do arquivo, não só pela extensão ou pelo tipo declarado. SVG, GIF e HEIC de alguns iPhones são recusados;
- o arquivo de entrada tem teto de 5 MB, tamanho mínimo e limites de dimensão e de megapixels, para uma imagem absurda não travar o servidor;
- a orientação da foto do celular é aplicada, o corte é quadrado pelo centro e o resultado vira WebP de até 800 por 800, com miniatura de 256 por 256;
- dados embutidos, como localização e informações do aparelho, não são copiados para o arquivo guardado;
- a foto principal ocupa no máximo 300 KB e a miniatura, 60 KB. Se não couber mesmo reduzindo a qualidade, o envio é recusado.

Cada barbeiro tem no máximo uma foto guardada. Trocar a foto substitui a anterior na mesma operação, sem acumular arquivos antigos no banco. Escolher “sem imagem” apaga a foto guardada. Somando todos os profissionais, o teto é de 25 MB, conferido no banco para a tabela de fotos nunca crescer sem controle. Como a foto mora no banco, ela entra automaticamente no backup.

A exibição é pública, porque a foto aparece para o cliente escolher o profissional. O endereço da foto leva uma marca da versão do conteúdo: quando a foto muda, o endereço muda junto, e o navegador pode guardar cada versão por um ano sem risco de mostrar foto velha. Fotos de profissionais desativados continuam acessíveis por esse endereço direto, embora não apareçam nas telas do app.

Uma foto antiga referenciada por endereço externo continua sendo aceita enquanto não for trocada. Ao enviar uma foto nova ou escolher “sem imagem”, essa referência antiga é limpa junto.
