# Imagens globais do AgendaJhoninha

Esta é a **única pasta de imagens** dos dois frontends (app do
cliente e dashboard). Não existe pasta de imagens dentro de cada
frontend.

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

Como funciona: os dois `vite.config.ts` usam o plugin
`imagensGlobais()`. Em dev ele serve `/assets/images/...` e
`/favicon/...` direto desta pasta; no build ele emite cada imagem
no `dist` do app que está buildando, nos mesmos caminhos públicos
de sempre. O código dos dois frontends importa os caminhos de
`@imagens/catalogo`, sem caminho de imagem solto pelo código.

Para adicionar uma imagem de serviço: coloque o arquivo em
`services/`, adicione o caminho em `SERVICE_IMAGES`
(`catalogo.ts`) e na lista do backend
(`backend/src/modulos/catalogo/imagens-servicos.js`). Só imagens
dessa galeria podem ser gravadas em `servicos.imagem_url`.

Detalhes e histórico em `docs/IMAGENS.md`.
