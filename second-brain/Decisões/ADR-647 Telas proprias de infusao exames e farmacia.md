# ADR-647 — Telas próprias: Central de Infusão, Exames e Validação farmacêutica

## Contexto
Três submódulos abriam a **Agenda genérica** só com um filtro (`ir: { agType }`): "Central de Infusão" e "Farmácia"
caíam na agenda de medicação, e "Exames (Imagem e Análises Clínicas)" na agenda de exames. O usuário estranhava a
duplicidade (clico em X e vou parar na Agenda). Tasy e Amigo dão a cada um a sua **worklist**: mapa de poltronas da
infusão, lista de exames do dia por situação e fila de validação da farmácia. Novo foco: telas próprias.

## Decisão (só leitura; nenhuma tabela ou migração)
Três abas novas na interface, todas reusando `GET /appointments?data=&tipo=&status=` (nenhuma rota nova):
- **Central de Infusão** (`infusao`): agendamentos de `medicacao` do dia **agrupados por poltrona**, com protocolo
  terapêutico, status e o parecer da validação farmacêutica. É o mapa das poltronas em uso.
- **Exames do dia** (`examesdia`): worklist dos agendamentos de `exame`, filtrável por situação (agendado, em
  atendimento, realizado…), com sala/equipamento, convênio e situação.
- **Validação farmacêutica** (`validacaofarmacia`): fila das infusões do dia com validação **pendente**, com alertas de
  estoque; o botão **Validar** reusa o mesmo fluxo da agenda (`PATCH /appointments/:id/pharma-validation`), restrito a
  farmácia e admin.
- `navegacao.js` passa a apontar os três itens de menu para as abas próprias (sem mais `ir` para a Agenda).

## Consequências
- Acaba a sensação de duplicidade: cada submódulo abre a sua tela, não a Agenda.
- `npm run -s check`: typecheck ok; e2e **4138 OK / 0 falhas** (nova seção: `GET /appointments` filtra por tipo e traz a
  validação farmacêutica no registro). Contrato LigaZap ok.
- Interface sem arquivo novo (abas em `public/app.js`/`index.html`); nenhuma rota nova. Como `index.html` mudou, o
  service worker sobe para `croft-interface-v49`.
