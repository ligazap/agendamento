---
tipo: decisao
status: aceita
data: 2026-12-26
projeto: "[[Croft]]"
tags: [adr, clinico]
---
# ADR-632: PEP otimizado

## Contexto
O Prontuário Eletrônico já reunia muita informação (alergias, problemas CID-10, evoluções SOAP assinadas, linha do tempo e dezenas de alertas oncológicos), mas tudo caía num bloco só de etiquetas, e evoluir/emitir documentos exigia sair da tela. Inspirado no Tasy e no Amigo, a otimização é de leitura e de fluxo.

## Decisão (só interface)
- **Resumo clínico no topo**: um painel com quatro cartões — Alergias, Problemas ativos, Em tratamento (quimioterapia, dieta, profilaxia, cateteres) e Última evolução — acima da faixa de alertas, que continua.
- **Atalhos de documentos**: no prontuário aberto, botões para Atestado, Receita, Pedido de exames, Encaminhamento e Relatório, que levam direto à tela do documento.
- **Modelos de evolução**: ao criar a evolução, escolhe-se um modelo (Consulta oncológica 1ª vez, Retorno em quimioterapia, Intercorrência, Orientação ou em branco) que já preenche o SOAP, tudo editável. Modelos no navegador, sem banco (ADR-006).

## Consequências
- `public/app.js` e `public/style.css` (cartões por variáveis do tema, claro e escuro). Sem backend: aproveita `GET /records`. A evolução segue assinada e imutável (correção por adendo).
