import { Component, input } from '@angular/core';
import { AcaoPulso } from './estado-portao';
import type { ItemHistorico } from './portao.service';

/** De onde veio um registro do histórico (define o ícone). */
export type Origem = 'site' | 'atalho' | 'manual' | 'wifi' | 'antigo';

export const NOME_ORIGEM: Record<Origem, string> = {
  site: 'Pelo site',
  atalho: 'Pelo atalho',
  manual: 'Manual',
  wifi: 'Pelo Wi-Fi do ESP32',
  antigo: 'Origem não registrada',
};

/** Final da frase "Abriu o portão, …". */
const COMPLEMENTO: Record<Origem, string> = {
  site: ', pelo site',
  atalho: ', pelo atalho',
  manual: '',
  wifi: ', pelo Wi-Fi do ESP32',
  antigo: '',
};

export function origemDe(h: ItemHistorico): Origem {
  if (h.resultado === 'manual') return 'manual';
  if (h.comandoId?.startsWith('atalho-')) return 'atalho';
  if (h.comandoId?.startsWith('site-')) return 'site';
  if (h.comandoId === 'local') return 'wifi';
  return 'antigo';
}

export function falhou(h: ItemHistorico): boolean {
  return h.resultado !== 'ok' && h.resultado !== 'manual';
}

/** O que aconteceu, em uma frase. */
export function descrever(h: ItemHistorico, acao?: AcaoPulso): string {
  if (h.resultado === 'manual') return 'Aberto pelo controle ou botão';
  const por = COMPLEMENTO[origemDe(h)];
  if (falhou(h)) return `Não executado${h.resultado ? `: ${h.resultado}` : ''}`;
  if (acao === 'abrir') return `Abriu o portão${por}`;
  if (acao === 'fechar') return `Fechou o portão${por}`;
  if (acao === 'parar') return `Parou o portão${por}`;
  return `Acionou o portão${por}`;
}

@Component({
  selector: 'app-origem',
  template: `
    <span class="origem origem-{{ tipo() }}" role="img" [attr.aria-label]="nomes[tipo()]" [title]="nomes[tipo()]">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        @switch (tipo()) {
          @case ('site') {
            <svg:circle cx="12" cy="12" r="9" />
            <svg:path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
          }
          @case ('atalho') {
            <svg:path d="M4 11v2M8 8v8M12 4v16M16 7v10M20 10v4" stroke-width="2.4" />
          }
          @case ('manual') {
            <svg:rect x="7" y="2" width="10" height="20" rx="3" />
            <svg:circle cx="12" cy="8" r="2" />
            <svg:path d="M10 14h.01M14 14h.01M10 17.5h.01M14 17.5h.01" />
          }
          @case ('wifi') {
            <svg:path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0M12 20h.01" />
          }
          @default {
            <svg:path d="M5 21V8l7-4 7 4v13M9 21v-8h6v8" />
          }
        }
      </svg>
    </span>
  `,
})
export class IconeOrigem {
  readonly tipo = input.required<Origem>();
  protected readonly nomes = NOME_ORIGEM;
}
