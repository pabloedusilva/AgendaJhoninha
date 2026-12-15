#!/usr/bin/env bash
# Move TODAS as imagens dos dois frontends para a pasta global única
# frontend/imagens/ e apaga as pastas de imagens antigas de cada
# frontend, deixando uma só estrutura de imagens no repositório.
#
# Por que este script existe: a publicação automática da branch não
# move nem apaga arquivos binários (PNG/JPG), então o código já
# consome só a pasta global (com transição automática enquanto os
# arquivos não foram movidos) e esta mudança física dos binários é
# feita uma única vez por aqui, com git mv/git rm, preservando o
# histórico. Idempotente: rodar de novo não faz nada.
#
# Uso, da raiz do repositório, na branch fix/imagens-servicos:
#   bash frontend/imagens/mover-para-pasta-global.sh
# Depois confira com `git status`, commite e faça push normalmente.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

GLOBAL="frontend/imagens"
APP="frontend/app/public"
DASH="frontend/admin/dashboard/public"

mkdir -p "$GLOBAL/logos" "$GLOBAL/defaults" "$GLOBAL/services" "$GLOBAL/favicon"

# Move um arquivo versionado se o destino ainda não existir; se o
# destino já existir, apaga a cópia antiga (duplicidade).
mover() {
  local origem="$1" destino="$2"
  if [ -f "$destino" ]; then
    if git ls-files --error-unmatch "$origem" >/dev/null 2>&1; then
      git rm -q "$origem"
      echo "duplicidade removida: $origem"
    fi
  elif git ls-files --error-unmatch "$origem" >/dev/null 2>&1; then
    git mv "$origem" "$destino"
    echo "movido: $origem -> $destino"
  elif [ -f "$origem" ]; then
    mv "$origem" "$destino"
    echo "movido (não versionado): $origem -> $destino"
  fi
}

# Galeria de serviços (só existia na dashboard).
for arquivo in "$DASH"/assets/images/services/*.jpg; do
  [ -e "$arquivo" ] || continue
  mover "$arquivo" "$GLOBAL/services/$(basename "$arquivo")"
done

# Logos e imagem padrão (existiam duplicadas nos dois frontends).
for nome in logo.png jhoninhadocorte.png; do
  mover "$DASH/assets/images/logos/$nome" "$GLOBAL/logos/$nome"
  mover "$APP/assets/images/logos/$nome" "$GLOBAL/logos/$nome"
done
mover "$DASH/assets/images/defaults/default.webp" "$GLOBAL/defaults/default.webp"
mover "$APP/assets/images/defaults/default.webp" "$GLOBAL/defaults/default.webp"

# Background (só existia no app do cliente).
mover "$APP/assets/images/background.png" "$GLOBAL/background.png"
mover "$DASH/assets/images/background.png" "$GLOBAL/background.png"

# Favicons versionados (duplicados nos dois frontends). Os ícones
# icon-*.png são gerados no build e ficam fora do Git.
for nome in favicon.ico favicon-16x16.png favicon-32x32.png favicon-48x48.png apple-touch-icon.png; do
  mover "$APP/favicon/$nome" "$GLOBAL/favicon/$nome"
  mover "$DASH/favicon/$nome" "$GLOBAL/favicon/$nome"
done

# Arquivos de código que a pasta global substituiu.
for obsoleto in \
  frontend/app/scripts/copiar-imagens-servicos.mjs \
  frontend/app/scripts/gerar-icones-pwa.mjs \
  frontend/admin/dashboard/scripts/gerar-icones-pwa.mjs \
  frontend/admin/dashboard/src/constants/serviceImages.ts; do
  if git ls-files --error-unmatch "$obsoleto" >/dev/null 2>&1; then
    git rm -q "$obsoleto"
    echo "obsoleto removido: $obsoleto"
  fi
done

# Pastas antigas vazias e cópias geradas fora do Git.
rm -rf "$APP/assets" "$APP/favicon" "$DASH/assets" "$DASH/favicon"

echo
echo "Pronto: imagens só em $GLOBAL/. Confira com 'git status',"
echo "commite (sugestão: refactor(imagens): centraliza imagens na pasta global)"
echo "e faça push. Depois disso, merge e deploy dos dois frontends."
