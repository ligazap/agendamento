---
tipo: decisao
status: aceita
data: 2026-12-25
projeto: "[[LigaSystem]]"
tags: [adr, pacientes]
---
# ADR-535: Foto do paciente

## Contexto
A recepção e a enfermagem não tinham como conferir a identidade pela foto.

## Decisão
- Foto pela câmera do computador (`getUserMedia`; `Permissions-Policy: camera=(self)`) ou por arquivo, reduzida no navegador para JPEG de até 480 px.
- Tabela `patient_photos` (jpeg/png/webp, 100 B a 300 KB, sha256); troca guarda a anterior como removida.
- `GET/POST /patients/:id/foto` e `/foto/remover`; corpo de até 3 MB só nessas rotas.

## Consequências
- Foto no cabeçalho da ficha.
