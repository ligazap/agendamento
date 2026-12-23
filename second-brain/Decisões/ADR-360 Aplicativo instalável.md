---
tipo: decisao
status: aceita
data: 2026-12-23
projeto: "[[LigaSystem]]"
tags: [adr, interface, aplicativo]
---
# ADR-360: Aplicativo instalável

Parte da leva 3 de melhorias de interface (ADR-360 a ADR-369). Nada pago nem externo (ADR-006).

## Contexto
No posto e na recepção o sistema ficava numa aba do navegador, perdida entre outras. Com internet instável, recarregar a página podia deixar a tela em branco.

## Decisão
- **Manifesto:** `manifest.webmanifest` com nome, cores e ícones PNG (192 e 512) gerados no projeto, e atalhos para Agenda, Pacientes e Novo agendamento.
- **Service worker** (`public/sw.js`): cuida só dos arquivos da interface, com a rede primeiro e a cópia local apenas se a rede cair. Assim nenhuma publicação nova fica presa no cache.
- **Fora do cache:** API, portal, `/painel`, `/app` e qualquer pedido que não seja GET vão direto à rede. Dado de paciente nunca vai para o cache.
- **Instalar:** o botão aparece quando o navegador oferece a instalação; a busca geral tem a mesma ação.

## Consequências
- **Arquivo novo:** um arquivo novo da interface entra na lista `SHELL` do `sw.js`.
- **Teste:** o e2e confere o manifesto, os ícones e que o SW não intercepta API nem portal.
