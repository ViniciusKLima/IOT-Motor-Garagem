import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { ItemHistorico, PortaoService } from './portao.service';

interface Linha {
  id: string;
  nome: string;
  texto: string;
  hora: string;
  falhou: boolean;
  origem: Origem;
}

/** De onde veio o registro (define o ícone). */
type Origem = 'site' | 'atalho' | 'manual' | 'wifi' | 'antigo';

const NOME_ORIGEM: Record<Origem, string> = {
  site: 'Pelo site',
  atalho: 'Pelo atalho (Siri ou widget)',
  manual: 'Manual',
  wifi: 'Pelo Wi-Fi do ESP32',
  antigo: 'Origem não registrada',
};

function origemDe(h: ItemHistorico): Origem {
  if (h.resultado === 'manual') return 'manual';
  if (h.comandoId?.startsWith('atalho-')) return 'atalho';
  if (h.comandoId?.startsWith('site-')) return 'site';
  if (h.comandoId === 'local') return 'wifi';
  return 'antigo';
}

/** Tela 3: Histórico (quem acionou e quando), com filtro por pessoa e por dia. */
@Component({
  selector: 'app-historico',
  template: `
    <main class="historico">
      <h2 class="historico-titulo">Quem acionou o portão</h2>

      <div class="filtros">
        <label class="filtro">
          <span class="filtro-rotulo">Pessoa</span>
          <select class="campo-filtro" [value]="pessoa()" (change)="pessoa.set($any($event.target).value)">
            <option value="">Todas</option>
            @for (n of nomes(); track n) {
              <option [value]="n">{{ n }}</option>
            }
          </select>
        </label>
        <label class="filtro">
          <span class="filtro-rotulo">Dia</span>
          <input type="date" class="campo-filtro" [value]="dia()" [max]="hoje"
                 (change)="dia.set($any($event.target).value)" />
        </label>
      </div>

      <div class="resumo">
        <span>{{ resumo() }}</span>
        @if (pessoa() || dia()) {
          <button type="button" class="link" (click)="limpar()">Limpar filtros</button>
        }
      </div>

      @if (!srv.historicoTelaCarregado()) {
        <div class="cartao-vazio">Carregando…</div>
      } @else if (grupos().length === 0) {
        <div class="cartao-vazio">
          @if (pessoa() || dia()) {
            Nenhum acionamento com esses filtros. Troque a pessoa ou o dia.
          } @else {
            Nenhum comando ainda. Volte ao controle e toque no botão.
          }
        </div>
      } @else {
        <div class="grupos">
        @for (g of grupos(); track g.chave) {
          <section class="grupo-dia">
            <h3 class="dia-titulo">{{ g.titulo }}</h3>
            <ul class="lista">
              @for (l of g.linhas; track l.id) {
                <li class="item" [class.falhou]="l.falhou">
                  <span class="origem origem-{{ l.origem }}" role="img" [attr.aria-label]="nomeOrigem[l.origem]"
                        [title]="nomeOrigem[l.origem]">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                         stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      @switch (l.origem) {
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
                          <svg:circle cx="12" cy="12" r="3" />
                        }
                      }
                    </svg>
                  </span>
                  <div class="item-textos">
                    <span class="item-nome">{{ l.nome }}</span>
                    <span class="item-acao">{{ l.texto }}</span>
                  </div>
                  <span class="item-hora">{{ l.hora }}</span>
                </li>
              }
            </ul>
          </section>
        }
        </div>
      }
    </main>
  `,
})
export class Historico {
  protected readonly srv = inject(PortaoService);
  protected readonly nomeOrigem = NOME_ORIGEM;

  protected readonly pessoa = signal('');
  protected readonly dia = signal('');
  protected readonly hoje = this.chaveDia(Date.now());

  private readonly fmtHora = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
  private readonly fmtDia = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  private readonly fmtDiaAno = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  constructor() {
    // Troca de dia = nova consulta no banco (o filtro de pessoa é feito aqui mesmo).
    effect(() => this.srv.filtrarHistorico(this.dia() || null));
    inject(DestroyRef).onDestroy(() => this.srv.pararFiltroHistorico());
  }

  /** Nomes que aparecem no histórico carregado (para o filtro). */
  protected readonly nomes = computed(() =>
    [...new Set(this.srv.historicoTela().map((h) => h.nome))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
  );

  private readonly filtrados = computed(() => {
    const p = this.pessoa();
    return this.srv
      .historicoTela()
      .filter((h) => !p || h.nome === p)
      .sort((a, b) => b.ts - a.ts);
  });

  protected readonly resumo = computed(() => {
    const n = this.filtrados().length;
    if (n === 0) return '';
    const base = n === 1 ? '1 registro' : `${n} registros`;
    return this.dia() ? base : `${base} recentes`;
  });

  protected readonly grupos = computed(() => {
    const acoes = this.srv.acoes();
    const grupos: { chave: string; titulo: string; linhas: Linha[] }[] = [];
    for (const h of this.filtrados()) {
      const chave = this.chaveDia(h.ts);
      let g = grupos[grupos.length - 1];
      if (!g || g.chave !== chave) {
        g = { chave, titulo: this.tituloDia(h.ts, chave), linhas: [] };
        grupos.push(g);
      }
      g.linhas.push({
        id: h.id,
        nome: h.nome,
        texto: this.texto(h, acoes.get(h.id)),
        hora: this.fmtHora.format(h.ts),
        falhou: h.resultado !== 'ok' && h.resultado !== 'manual',
        origem: origemDe(h),
      });
    }
    return grupos;
  });

  protected limpar(): void {
    this.pessoa.set('');
    this.dia.set('');
  }

  private chaveDia(ts: number): string {
    const d = new Date(ts);
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${m}-${dd}`;
  }

  private tituloDia(ts: number, chave: string): string {
    if (chave === this.hoje) return 'Hoje';
    if (chave === this.chaveDia(Date.now() - 86400000)) return 'Ontem';
    const mesmoAno = new Date(ts).getFullYear() === new Date().getFullYear();
    const t = (mesmoAno ? this.fmtDia : this.fmtDiaAno).format(ts);
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  private texto(h: ItemHistorico, acao?: string): string {
    if (h.resultado === 'manual') return 'Portão aberto manualmente (controle ou botão)';
    const origem = this.origem(h);
    if (h.resultado !== 'ok') return `Não executado${h.resultado ? `: ${h.resultado}` : ''}${origem}`;
    if (acao === 'abrir') return `Abriu o portão${origem}`;
    if (acao === 'fechar') return `Fechou o portão${origem}`;
    if (acao === 'parar') return `Parou o portão${origem}`;
    return `Acionou o portão${origem}`;
  }

  /** De onde veio o comando. Registros antigos (sem prefixo no id) ficam sem essa informação. */
  private origem(h: ItemHistorico): string {
    if (h.comandoId?.startsWith('atalho-')) return ' · pelo atalho';
    if (h.comandoId?.startsWith('site-')) return ' · pelo site';
    return '';
  }
}
