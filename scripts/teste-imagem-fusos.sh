#!/bin/sh
# Teste de regressão: a imagem de produção (Dockerfile) precisa reconhecer
# nomes de fuso IANA. Sem a base de fusos, o PocketBase troca qualquer nome
# por UTC e salvar um Avanço com planejamento falha com "Fuso planejado do
# Avanço inválido" — o erro visto em produção em 30/11/2026.
set -eu
imagem="${1:-pegada-teste-fusos}"
docker build -q -t "$imagem" . >/dev/null
nome="pegada-sonda-fuso-$$"
docker run -d --rm --name "$nome" -p 127.0.0.1:18090:8080 \
  -v "$(pwd)/scripts/sonda-fuso:/sonda:ro" \
  "$imagem" /pb/pocketbase serve --http=0.0.0.0:8080 --dir=/tmp/pb_data --hooksDir=/sonda >/dev/null
trap 'docker stop "$nome" >/dev/null 2>&1 || true' EXIT
resposta=""
for i in $(seq 1 30); do
  resposta="$(curl -sf http://127.0.0.1:18090/sonda-fuso || true)"
  [ -n "$resposta" ] && break
  sleep 1
done
echo "Fusos na imagem: $resposta"
for n in America/Sao_Paulo America/Manaus Europe/Lisbon UTC; do
  case "$resposta" in
    *"\"$n\":\"$n\""*) ;;
    *) echo "FALHOU: a imagem não reconhece o fuso $n" >&2; exit 1 ;;
  esac
done
echo "ok: a imagem de produção reconhece os fusos IANA"
