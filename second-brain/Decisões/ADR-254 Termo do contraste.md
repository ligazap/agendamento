---
tipo: decisao
status: aceita
data: 2026-12-20
projeto: "[[LigaSystem]]"
tags: [adr, agenda, contraste, consentimento]
---
# ADR-254: Termo do contraste

## Contexto
O termo de consentimento do contraste era papel avulso: ninguém sabia se o paciente já tinha assinado nem até quando valia, e o exame começava sem ele.

## Decisão
- **Configuração (admin):** validade do termo (1 a 24 meses); uma ativa; só desativada. Sem ela, a regra não vale e o registro é recusado (422 `TERMO_NAO_CONFIGURADO`).
- **Registro (equipe):** contraste (iodado ou gadolínio), canal (papel ou eletrônico), quem assinou e o vínculo; validade calculada; imutável.
- **Tipo do exame:** gadolínio na ressonância; iodado nos demais preparos com contraste.
- **Aviso na marcação** sem termo válido na data; **check-in** sem termo: 422 `TERMO_CONTRASTE_PENDENTE`.
- **Painel do dia:** exames com contraste e o termo de cada um; histórico por paciente.

## Consequências
- **Migration 208:** `contrast_consent_settings`, `contrast_consents`.
- **API:** `GET/POST /api/v1/contrast-consent-settings` (+`/:id/deactivate`), `GET/POST /api/v1/patients/:id/contrast-consents`, `GET /api/v1/contrast-consents?data=`.
- **Aba "Termo do contraste"** (Preparo e confirmação).
- e2e 98zzzzzzzzzj.
