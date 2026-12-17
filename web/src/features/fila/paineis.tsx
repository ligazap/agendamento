import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, MonitorPlay, Plus } from 'lucide-react';
import { alterarChegadaPainel, buscarPaineis, criarPainel, revogarPainel, type Painel } from '@/api/fila';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/field';
import { Modal } from '@/components/ui/dialog';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useAviso } from '@/components/ui/toast';

type Sala = { id: string; nome: string };

/** Painéis de TV (só admin): criar, mostrar ou tirar o QR da chegada pelo portal e revogar. */
export function PaineisTv({ salas }: { salas: Sala[] }) {
  const cliente = useQueryClient();
  const avisar = useAviso();
  const q = useQuery({ queryKey: ['fila-paineis'], queryFn: buscarPaineis });
  const [novo, setNovo] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [revogar, setRevogar] = useState<Painel | null>(null);
  const nomeSala = (id: string) => salas.find((s) => s.id === id)?.nome ?? 'sala inativa';
  const recarregar = () => void cliente.invalidateQueries({ queryKey: ['fila-paineis'] });

  const qr = useMutation({
    mutationFn: (p: Painel) => alterarChegadaPainel(p.id, !p.chegada_pelo_portal),
    onSuccess: (p) => { avisar(p.chegada_pelo_portal ? 'A TV passa a mostrar o QR da chegada' : 'QR da chegada retirado da TV', { tipo: 'ok' }); recarregar(); },
    onError: (e) => avisar(e.message, { tipo: 'erro' }),
  });
  const rev = useMutation({
    mutationFn: (p: Painel) => revogarPainel(p.id),
    onSuccess: () => { avisar('Painel revogado', { tipo: 'ok' }); setRevogar(null); recarregar(); },
  });

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2"><MonitorPlay className="size-5 text-brand" aria-hidden />Painéis de TV</CardTitle>
          <CardDescription>O link abre na TV sem login e se atualiza sozinho. Só a administração vê esta parte.</CardDescription>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setNovo(true)}><Plus aria-hidden />Novo painel</Button>
      </CardHeader>
      <CardContent>
        {q.isPending ? <Skeleton className="h-16" /> : q.isError ? <p role="alert" className="text-sm text-danger">{q.error.message}</p> : (
          q.data.paineis.length ? (
            <ul className="divide-y divide-line" aria-label="Painéis de TV">
              {q.data.paineis.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-48 flex-1">
                    <p className="font-medium text-ink">{p.nome}</p>
                    <p className="text-xs text-ink-3">
                      {p.salas.length ? p.salas.map(nomeSala).join(', ') : 'Todas as salas'} · {p.mostrar_nome ? 'senha e nome' : 'só a senha'}
                      {p.chegada_pelo_portal ? ' · QR da chegada' : ''}
                    </p>
                  </div>
                  <StatusBadge status={p.revogado ? 'revogado' : 'ativo'} />
                  {p.revogado ? null : (
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="ghost" carregando={qr.isPending && qr.variables?.id === p.id} onClick={() => qr.mutate(p)}>
                        {p.chegada_pelo_portal ? 'Tirar o QR da chegada' : 'Mostrar o QR da chegada'}
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => { rev.reset(); setRevogar(p); }} aria-label={`Revogar ${p.nome}`}>Revogar</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-ink-3">Nenhum painel.</p>
        )}
      </CardContent>

      {novo ? <NovoPainel salas={salas} aoFechar={() => setNovo(false)} aoCriar={(l) => { setNovo(false); setLink(l); recarregar(); }} /> : null}

      <Modal aberto={!!link} aoMudar={(v) => { if (!v) setLink(null); }} titulo="Link do painel"
        descricao="Abra este link no navegador da TV, em tela cheia. Ele não aparece de novo."
        rodape={<Button onClick={() => setLink(null)}>Pronto</Button>}>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-md border border-line bg-surface-2 px-3 py-2 text-sm">{link}</code>
          <Button variant="secondary" size="sm" onClick={() => { void navigator.clipboard?.writeText(link ?? '').then(() => avisar('Link copiado', { tipo: 'ok' })); }}>
            <Copy aria-hidden />Copiar
          </Button>
        </div>
      </Modal>

      <Modal aberto={!!revogar} aoMudar={(v) => { if (!v) setRevogar(null); }} titulo="Revogar o painel?"
        descricao={revogar ? `${revogar.nome}: a TV que usa este link para de funcionar.` : undefined}
        rodape={<>
          <Button variant="secondary" onClick={() => setRevogar(null)}>Voltar</Button>
          <Button variant="danger" carregando={rev.isPending} onClick={() => revogar && rev.mutate(revogar)}>Revogar painel</Button>
        </>}>
        {rev.isError ? <p role="alert" className="text-sm font-medium text-danger">{rev.error.message}</p> : null}
      </Modal>
    </Card>
  );
}

function NovoPainel({ salas, aoFechar, aoCriar }: { salas: Sala[]; aoFechar: () => void; aoCriar: (link: string) => void }) {
  const [nome, setNome] = useState('');
  const [escolhidas, setEscolhidas] = useState<string[]>([]);
  const [mostrarNome, setMostrarNome] = useState('nao');
  const [chegada, setChegada] = useState('nao');
  const criar = useMutation({
    mutationFn: () => criarPainel({ nome: nome.trim(), salas: escolhidas, mostrar_nome: mostrarNome === 'sim', chegada_pelo_portal: chegada === 'sim' }),
    onSuccess: (p) => aoCriar(p.link),
  });
  const enviar = (ev: FormEvent) => { ev.preventDefault(); if (nome.trim().length >= 2) criar.mutate(); };
  const marcar = (id: string, v: boolean) => setEscolhidas((x) => (v ? [...x, id] : x.filter((y) => y !== id)));

  return (
    <Modal aberto aoMudar={(v) => { if (!v) aoFechar(); }} titulo="Novo painel de TV" largura="lg"
      descricao="Depois de criar, copie o link: ele aparece uma vez só."
      rodape={<>
        <Button variant="secondary" onClick={aoFechar}>Voltar</Button>
        <Button type="submit" form="formPainel" carregando={criar.isPending} disabled={nome.trim().length < 2}>Criar painel</Button>
      </>}>
      <form id="formPainel" onSubmit={enviar} className="grid gap-4" aria-label="Novo painel de TV">
        <Field rotulo="Nome" obrigatorio dica="Ex.: TV da recepção, térreo.">
          {(p) => <Input {...p} value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="off" autoFocus />}
        </Field>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-[0.8125rem] font-medium text-ink-2">Salas (nenhuma marcada = todas)</legend>
          <div className="grid max-h-48 gap-1.5 overflow-y-auto rounded-md border border-line p-2 sm:grid-cols-2">
            {salas.map((s) => (
              <label key={s.id} className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-surface-2">
                <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={escolhidas.includes(s.id)} onChange={(e) => marcar(s.id, e.target.checked)} />
                {s.nome}
              </label>
            ))}
            {!salas.length ? <p className="text-sm text-ink-3">Nenhuma sala ativa no catálogo.</p> : null}
          </div>
        </fieldset>
        <Field rotulo="O que aparece na TV">
          {(p) => (
            <Select {...p} value={mostrarNome} onChange={(e) => setMostrarNome(e.target.value)}>
              <option value="nao">Só a senha e a sala</option>
              <option value="sim">Senha, sala, primeiro nome e inicial do sobrenome</option>
            </Select>
          )}
        </Field>
        <Field rotulo="Chegada pelo portal">
          {(p) => (
            <Select {...p} value={chegada} onChange={(e) => setChegada(e.target.value)}>
              <option value="nao">Não mostrar o QR</option>
              <option value="sim">Mostrar o QR: o paciente lê com o celular e pega a senha</option>
            </Select>
          )}
        </Field>
        {criar.isError ? <p role="alert" className="text-sm font-medium text-danger">{criar.error.message}</p> : null}
      </form>
    </Modal>
  );
}
