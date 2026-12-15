# Imagens do AgendaJhoninha

Estrutura única e global das imagens, igual nos dois frontends
(app do cliente e dashboard), para o mesmo caminho funcionar nas
duas origens:

```text
frontend/<app|admin/dashboard>/public/assets/images/
  logos/      logo.png e jhoninhadocorte.png
  defaults/   default.webp (imagem padrão)
  services/   galeria de imagens dos serviços (servico-*.jpg)
frontend/<app|admin/dashboard>/public/favicon/  ícones do PWA
```

## Galeria de serviços

- Fonte da verdade: `frontend/admin/dashboard/public/assets/images/services/`,
  a galeria do modal de adicionar/editar serviço.
- O app do cliente espelha essa pasta em todo dev/build do Vite
  (plugin `galeria-servicos` em `frontend/app/vite.config.ts` e
  `scripts/copiar-imagens-servicos.mjs` no build), então
  `/assets/images/services/...` resolve nas duas origens sem
  depender de comando específico do Render. As cópias do app não
  ficam versionadas (`.gitignore`).
- Só caminhos da galeria são gravados (`servicos.imagem_url`):
  backend valida e normaliza (`modulos/catalogo/imagens-servicos.js`),
  a API sempre devolve o caminho canônico e os frontends resolvem
  variações antigas para o mesmo caminho. Fora da galeria, imagem
  padrão. Nenhuma URL externa entra.
- Para adicionar imagem nova: arquivo na pasta da dashboard,
  caminho em `constants/serviceImages.ts` (dashboard) e em
  `backend/src/modulos/catalogo/imagens-servicos.js`.
