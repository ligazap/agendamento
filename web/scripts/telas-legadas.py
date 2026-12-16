"""Gera web/src/app/telas-legadas.ts a partir do menu do front atual (public/index.html e public/menu.js).
Rode da raiz do repositório: python3 web/scripts/telas-legadas.py. A busca Ctrl+K do app novo usa a lista para abrir,
no front atual, as telas que ainda não foram migradas."""
import json, re, pathlib

raiz = pathlib.Path(__file__).resolve().parents[2]
html = (raiz / 'public/index.html').read_text()
nav = html[html.index('<nav'):html.index('</nav>')]
menu = (raiz / 'public/menu.js').read_text()

grupos = {}
for gid, nome, lista in re.findall(r"\['([a-z]+)', '([^']+)', \[([^\]]*)\]\]", menu):
    for t in re.findall(r"'([a-z0-9]+)'", lista):
        grupos.setdefault(t, nome)

# Papéis que veem cada marcador (mesma regra do boot() em public/app.js)
PAPEIS = {
    'data-role="admin"': ['admin'],
    'data-admin': ['admin'],
    'data-front': ['recepcao', 'admin'],
    'data-apac-sol': ['recepcao', 'faturamento', 'admin'],
    'data-apac-fat': ['faturamento', 'admin'],
    'data-compras': ['farmacia', 'admin'],
}
telas = []
for tab, attrs, rotulo in re.findall(r'<button data-tab="([a-z0-9]+)"([^>]*)>([^<]+)</button>', nav):
    if tab == 'inicio':
        continue
    papeis = None
    for k, v in PAPEIS.items():
        if k in attrs:
            papeis = v
    telas.append({'tab': tab, 'rotulo': rotulo.strip(), 'grupo': grupos.get(tab, 'Outras telas'), **({'papeis': papeis} if papeis else {})})

saida = raiz / 'web/src/app/telas-legadas.ts'
saida.write_text(
    '// Gerado por web/scripts/telas-legadas.py a partir do menu do front atual. Não edite à mão.\n'
    "import type { Papel } from './papeis';\n\n"
    'export interface TelaLegada { tab: string; rotulo: string; grupo: string; papeis?: Papel[] }\n\n'
    f'export const TELAS_LEGADAS: TelaLegada[] = {json.dumps(telas, ensure_ascii=False, indent=2)};\n'
)
print(len(telas), 'telas')
