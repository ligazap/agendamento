#!/usr/bin/env bash
# Chromium do teste de tela no CI. O runner já traz o Chrome e, com ele, as bibliotecas: basta baixar o navegador.
# O apt do --with-deps só entra se o navegador não abrir. Ele já levou 16 min para baixar 22 MB de fontes e estourou o tempo do job.
set -uo pipefail
abre() { node -e "require('playwright').chromium.launch().then((b) => b.close()).catch((e) => { console.error(e.message.split('\n').slice(0, 8).join('\n')); process.exit(1); })"; }
for i in 1 2 3; do
  timeout 180 npx playwright install chromium && abre && { echo 'Chromium pronto, sem apt'; exit 0; }
  sleep 5
done
echo 'O navegador não abriu: instalando as bibliotecas do sistema'
for i in 1 2 3; do timeout 300 npx playwright install --with-deps chromium && abre && exit 0; sleep 15; done
exit 1
