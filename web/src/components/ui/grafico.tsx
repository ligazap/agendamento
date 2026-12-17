import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';
import { usePreferencias } from '@/app/preferencias';
import { cn } from '@/lib/cn';

echarts.use([BarChart, LineChart, PieChart, GridComponent, TooltipComponent, SVGRenderer]);

/** Lê um token de cor do tema atual (para o gráfico seguir o claro/escuro). */
export function cor(token: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || '#888';
}

/**
 * Gráfico leve (ECharts, só as partes usadas, desenho em SVG). `opcoes` recebe as cores do tema já resolvidas.
 * Leitores de tela leem o `resumo` (o gráfico é decorativo para eles).
 */
export function Grafico({ opcoes, resumo, className }: { opcoes: (c: typeof cor) => EChartsCoreOption; resumo: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const { escuroAtivo, densidade } = usePreferencias();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const g = echarts.init(el, undefined, { renderer: 'svg' });
    const reduzir = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    g.setOption({
      animation: !reduzir, animationDuration: 650, animationEasing: 'cubicOut',
      textStyle: { fontFamily: 'Inter Variable, system-ui, sans-serif', color: cor('--ink-3') },
      tooltip: { backgroundColor: cor('--surface'), borderColor: cor('--line'), textStyle: { color: cor('--ink'), fontSize: 12 } },
      ...opcoes(cor),
    });
    const ro = new ResizeObserver(() => g.resize());
    ro.observe(el);
    return () => { ro.disconnect(); g.dispose(); };
  }, [opcoes, escuroAtivo, densidade]);
  return (
    <figure className={cn('m-0', className)}>
      <div ref={ref} aria-hidden className="h-full w-full" />
      <figcaption className="sr-only">{resumo}</figcaption>
    </figure>
  );
}
