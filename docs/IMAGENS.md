# Imagens do AgendaJhoninha — pasta global única

Todas as imagens dos dois frontends (app do cliente e dashboard)
vivem numa **única pasta**: `frontend/imagens/`. Não há pasta de
imagens dentro de cada frontend.

```text
frontend/imagens/
  catalogo.ts                  caminhos, galeria e normalização (compartilhado)
  plugin-vite.mjs              serve em dev e emite no build dos dois apps
  gerar-icones-pwa.mjs         gera os ícones do PWA a partir da logo
  mover-para-pasta-global.sh   mudança física única dos binários (transição)
  logos/        logo.png, jhoninhadocorte.png
  defaults/     default.webp (imagem padrão)
  services/     galeria oficial dos serviços (modal da dashboard)
  favicon/      favicons e ícones do PWA (icon-*.png são gerados)
  background.png
```

Nos `public/` de cada frontend ficam só `manifest.json` e `sw.js`.

## Como os dois frontends consomem

Os dois `vite.config.ts` usam o plugin `imagensGlobais()` de
`frontend/imagens/plugin-vite.mjs`:

- **Dev:** serve `/assets/images/...` e `/favicon/...` direto da
  pasta global.
- **Build:** emite cada imagem no `dist` do app que está buildando,
  nos mesmos caminhos públicos de sempre. Não depende de
  `prebuild` nem do comando exato do Render: se o Vite roda, as
  imagens entram nos dois apps.

O código importa os caminhos de `@imagens/catalogo`
(`LOGO`, `LOGO_NOME`, `IMAGEM_PADRAO`, `SERVICE_IMAGES`,
`normalizarImagemServico`, `urlImagemServico`), sem caminho de
imagem solto pelos componentes.

## Imagens dos serviços

- A dashboard oferece a galeria no modal de adicionar/editar
  serviço; o caminho escolhido é gravado em `servicos.imagem_url`.
- O backend só aceita caminhos da galeria oficial
  (`backend/src/modulos/catalogo/imagens-servicos.js`): URL externa
  ou arbitrária é rejeitada, e variações de registros antigos
  (sem barra, `./`, query, URL completa da galeria) são
  normalizadas para o caminho canônico.
- O app do cliente exibe `urlImagemServico(imagemUrl)` na rota de
  agendar: caminho da galeria com query de versão (`?v=2`), ou a
  imagem padrão para qualquer outro valor.
- Para adicionar uma imagem: arquivo em `frontend/imagens/services/`,
  caminho em `SERVICE_IMAGES` (`catalogo.ts`) e na lista do backend.

## Cache (por que a imagem caía na padrão mesmo após corrigir)

O Render servia `/assets/*` com `Cache-Control: immutable` de 1
ano. Quando a galeria ainda não existia na origem do app, o rewrite
da SPA devolvia o `index.html` para o caminho da imagem e o
navegador guardava esse HTML como resposta imutável daquela URL:
mesmo depois do deploy com a imagem real, o navegador continuava
usando o HTML guardado, a `<img>` falhava e caía na imagem padrão.

Correções: URLs de exibição das imagens de serviço (e favicons/
background) ganharam query de versão (`VERSAO_IMAGENS` em
`catalogo.ts`), que fura o cache envenenado; e o `render.yaml`
passou a servir `/assets/images/*` e `/favicon/*` com cache curto
e revalidação, deixando o imutável só para os bundles com hash do
Vite. Ao trocar um arquivo mantendo o nome, suba `VERSAO_IMAGENS`.

## Transição dos arquivos binários

A publicação automática da branch não move nem apaga binários
(PNG/JPG), então o código já consome só a pasta global, mas a
mudança física dos arquivos no Git é feita uma única vez:

```bash
bash frontend/imagens/mover-para-pasta-global.sh
git status   # conferir
git commit -m "refactor(imagens): centraliza imagens na pasta global"
git push
```

O script é idempotente, usa `git mv`/`git rm` (preserva histórico),
remove as duplicidades entre os frontends e os arquivos de código
substituídos. Enquanto ele não roda, o plugin completa o
inventário a partir das pastas antigas (com aviso no build), então
a branch funciona no Render antes e depois da mudança. Depois do
commit da mudança, merge e deploy do backend, do app e da
dashboard; nenhum passo de banco é necessário.
