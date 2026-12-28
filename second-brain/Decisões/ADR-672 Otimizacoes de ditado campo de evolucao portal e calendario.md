---
tipo: decisao
status: aceita
data: 2026-12-28
projeto: "[[Croft]]"
tags: [adr, interface, portal, clinico]
---
# ADR-672: Otimizações — ditado por voz, campo de evolução, portal permanente, visual e calendário retroativo

## Contexto
Cinco pontos levantados pelo uso real, todos sobre recursos que já existem e precisavam ser afinados:
1. **Ditado por voz** (ADR-364): o botão do microfone aparecia, mas a transcrição não chegava ao campo (sem retorno parcial, erros silenciosos).
2. **Campo de evolução**: o `textarea` tinha altura fixa; textos longos ficavam espremidos, dificultando revisar a evolução inteira.
3. **Portal do paciente** (ADR-090): o link vencia em 7 dias, obrigando a recepção a gerar outro; e o acesso não saía junto do comprovante no ato do agendamento.
4. **Visual** do portal, do comprovante e da evolução do PEP: funcional, mas sem o acabamento esperado em ambiente hospitalar profissional (referências Tasy/Amigo).
5. **Calendário do novo agendamento**: só avançava; não dava para navegar meses anteriores para consultar atendimentos passados.

## Decisão (só interface + leitura/validade no backend; sem migration)
- **Ditado robusto** (`public/recursos.js`): resultados parciais ao vivo (`interimResults`), o texto reconhecido é acrescentado ao campo em tempo real, mensagens de erro em português por código (permissão negada, sem fala, sem microfone, rede) num `small.dit-aviso`, e `try/catch` no `start()`. O recurso segue desligado por padrão (`lsDitado`).
- **Campo que cresce** (`public/app.js` + `public/style.css`): `textarea.ta-grow` ajusta a altura ao conteúdo (até 60% da altura da janela), sem barra interna e sem quebrar o texto; aplicado aos campos dos modais `ask`.
- **Portal sem expirar para quem usa** (`src/services/portal.ts`): validade passa a **1 ano** e é **renovada a cada acesso e a cada novo agendamento** (janela deslizante); o link só vence após **1 ano de inatividade**. Revogar/bloquear continuam sendo o controle de segurança (LGPD).
- **Portal emitido no ato do agendamento** (`src/services/comprovante.ts`, rota do comprovante, `portal.garantirLink`): ao emitir o comprovante, o sistema garante um link do portal para o paciente — **reaproveita** o link ativo que ele já usa (só renova a validade) ou **cria um novo** se não houver, sem trocar o link em uso. A URL (quando nova) entra no comprovante impresso e na mensagem de WhatsApp. Nunca derruba o agendamento: sem data de nascimento ou com óbito, apenas não libera.
- **Visual**: portal, comprovante e evolução ganham paleta clínica (faixa de marca, cartões com sombra suave, tipografia e espaçamento), tudo por variáveis de CSS (tema escuro preservado). A evolução passa a mostrar o SOAP com rótulos coloridos (S/O/A/P) e cabeçalho do atendimento.
- **Calendário retroativo** (`public/app.js`, `nvIrMes`): navega meses anteriores (piso de 24 meses) **só para visualização**; marcar no passado segue bloqueado (dias passados em `is-passado`, backend recusa).

## Consequências
- `public/recursos.js`, `public/app.js`, `public/style.css`, `public/visual.css`, `src/services/portal.ts`, `src/services/comprovante.ts`, `src/routes/api.ts`, `src/routes/portal.ts`. Sem migration, sem tabela nem campo novo (`portal_links.expires_at` já existia). Nada pago (ADR-006).
