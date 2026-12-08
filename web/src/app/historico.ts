import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { reproduzir } from './estado-portao';
import { ItemHistorico, PortaoService } from './portao.service';
import { IconeOrigem, descrever, falhou, origemDe } from './registro';

/** Quantos registros aparecem sem escolher um dia. */
const MINIMO_RECENTES = 15;

function chaveDia(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function inicialMaiuscula(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Histórico: lista (recentes ou de um dia) ao lado do calendário de uso do mês. */
@Component({
  selector: 'app-historico',
  imports: [IconeOrigem],
  template: `
    <main class="historico">
      <aside class="hist-lado">
        <section class="cartao calendario" aria-label="Calendário de uso">
          <div class="cal-topo">
            <button type="button" class="cal-seta" (click)="mudarMes(-1)" aria-label="Mês anterior">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
                   stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <h2 class="cal-mes">{{ nomeMes() }}</h2>
            <button type="button" class="cal-seta" (click)="mudarMes(1)" [disabled]="noMesAtual()" aria-label="Próximo mês">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
                   stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
            </button>
          </div>
          <div class="cal-grade" [class.carregando-cal]="!srv.mesCarregado()">
            @for (s of semana; track $index) {
              <span class="cal-semana" aria-hidden="true">{{ s }}</span>
            }
            @for (v of vazios(); track v) {
              <span></span>
            }
            @for (d of dias(); track d.chave) {
              <button type="button" class="cal-dia nivel-{{ d.nivel }}" [class.hoje]="d.chave === hoje"
                      [class.escolhido]="d.chave === diaEscolhido()" [disabled]="d.futuro"
                      [attr.aria-pressed]="d.chave === diaEscolhido()" [attr.aria-label]="d.rotulo"
                      [title]="d.rotulo" (click)="escolher(d.chave)">
                {{ d.numero }}
              </button>
            }
          </div>
          <div class="cal-legenda" aria-hidden="true">
            Menos uso
            <i class="nivel-1"></i><i class="nivel-2"></i><i class="nivel-3"></i><i class="nivel-4"></i>
            Mais uso
          </div>
        </section>

        <section class="cartao resumo-mes">
          <div class="numeros">
            <div><strong>{{ totalMes() }}</strong><span>usos no mês</span></div>
            <div><strong>{{ diasComUso() }}</strong><span>dias com uso</span></div>
            <div [class.alerta]="falhasMes() > 0"><strong>{{ falhasMes() }}</strong><span>falharam</span></div>
          </div>
          @if (pessoas().length) {
            <ul class="ranking">
              @for (p of pessoas(); track p.nome) {
                <li>
                  <button type="button" [class.ativo]="pessoa() === p.nome" [attr.aria-pressed]="pessoa() === p.nome"
                          (click)="filtrarPessoa(p.nome)">
                    <span class="rank-nome">{{ p.nome }}</span>
                    <span class="rank-barra"><i [style.width.%]="p.pct"></i></span>
                    <span class="rank-n">{{ p.n }}</span>
                  </button>
                </li>
              }
            </ul>
          }
        </section>
      </aside>

      <section class="hist-lista" aria-live="polite">
        <div class="hist-topo">
          <div>
            <h2 class="titulo-secao">{{ tituloLista() }}</h2>
            <p class="sub-secao">{{ subtituloLista() }}</p>
          </div>
          @if (diaEscolhido() || pessoa()) {
            <button type="button" class="botao-leve" (click)="limpar()">Ver recentes</button>
          }
        </div>

        @if (diaEscolhido() && marcas().length) {
          <div class="linha-do-dia" aria-hidden="true">
            <div class="trilha">
              @for (m of marcas(); track m.id) {
                <i [style.left.%]="m.pct" [class.falhou]="m.falhou"></i>
              }
            </div>
            <div class="horas"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>24h</span></div>
          </div>
        }

        @if (carregando()) {
          <div class="esqueleto-lista" aria-label="Carregando">
            <i></i><i></i><i></i><i></i>
          </div>
        } @else if (grupos().length === 0) {
          <div class="cartao vazio">
            @if (diaEscolhido()) {
              Ninguém usou o portão nesse dia. Toque em um dia colorido do calendário.
            } @else {
              Nenhum registro ainda. Os próximos acionamentos aparecem aqui.
            }
          </div>
        } @else {
          @for (g of grupos(); track g.chave) {
            @if (!diaEscolhido()) {
              <h3 class="dia-titulo">{{ g.titulo }}</h3>
            }
            <ul class="lista cartao">
              @for (l of g.linhas; track l.id) {
                <li class="item" [class.falhou]="l.falhou">
                  <app-origem [tipo]="l.origem" />
                  <div class="item-textos">
                    <span class="item-nome">{{ l.nome }}</span>
                    <span class="item-acao">{{ l.texto }}</span>
                  </div>
                  <span class="item-hora">{{ l.hora }}</span>
                </li>
              }
            </ul>
          }
        }
      </section>
    </main>
  `,
})
export class Historico {
  protected readonly srv = inject(PortaoService);

  protected readonly semana = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
  protected readonly hoje = chaveDia(Date.now());
  protected readonly mes = signal({ ano: new Date().getFullYear(), mes: new Date().getMonth() });
  protected readonly diaEscolhido = signal<string | null>(null);
  protected readonly pessoa = signal('');

  private readonly fmtHora = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
  private readonly fmtDia = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  private readonly fmtMes = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' });

  constructor() {
    effect(() => this.srv.escutarMes(this.mes().ano, this.mes().mes));
    inject(DestroyRef).onDestroy(() => this.srv.pararMes());
  }

  // ---------- calendário ----------
  protected readonly nomeMes = computed(() =>
    inicialMaiuscula(this.fmtMes.format(new Date(this.mes().ano, this.mes().mes, 1))),
  );

  protected readonly noMesAtual = computed(() => {
    const agora = new Date();
    return this.mes().ano === agora.getFullYear() && this.mes().mes === agora.getMonth();
  });

  protected readonly vazios = computed(() =>
    Array.from({ length: new Date(this.mes().ano, this.mes().mes, 1).getDay() }, (_, i) => i),
  );

  private readonly doMes = computed(() => this.srv.mesItens().filter((h) => !this.pessoa() || h.nome === this.pessoa()));

  /** Uso = o que de fato mexeu no portão (pulso executado ou abertura manual). */
  private readonly usoPorDia = computed(() => {
    const m = new Map<string, number>();
    for (const h of this.doMes()) {
      if (falhou(h)) continue;
      const k = chaveDia(h.ts);
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  });

  protected readonly dias = computed(() => {
    const { ano, mes } = this.mes();
    const uso = this.usoPorDia();
    const maximo = Math.max(1, ...uso.values());
    return Array.from({ length: new Date(ano, mes + 1, 0).getDate() }, (_, i) => {
      const data = new Date(ano, mes, i + 1);
      const chave = chaveDia(data.getTime());
      const n = uso.get(chave) ?? 0;
      const quanto = n === 0 ? 'sem uso' : n === 1 ? '1 uso' : `${n} usos`;
      return {
        chave,
        numero: i + 1,
        nivel: n === 0 ? 0 : Math.max(1, Math.ceil((n / maximo) * 4)),
        futuro: chave > this.hoje,
        rotulo: `${this.fmtDia.format(data)}: ${quanto}`,
      };
    });
  });

  protected readonly totalMes = computed(() => [...this.usoPorDia().values()].reduce((a, b) => a + b, 0));
  protected readonly diasComUso = computed(() => this.usoPorDia().size);
  protected readonly falhasMes = computed(() => this.doMes().filter(falhou).length);

  protected readonly pessoas = computed(() => {
    const m = new Map<string, number>();
    for (const h of this.srv.mesItens()) if (!falhou(h)) m.set(h.nome, (m.get(h.nome) ?? 0) + 1);
    const lista = [...m].sort((a, b) => b[1] - a[1]);
    const maximo = lista[0]?.[1] ?? 1;
    return lista.map(([nome, n]) => ({ nome, n, pct: (n / maximo) * 100 }));
  });

  // ---------- lista ----------
  /** Com dia ou pessoa escolhida, lê do mês; sem nada, os mais recentes. */
  private readonly visiveis = computed<ItemHistorico[]>(() => {
    const dia = this.diaEscolhido();
    const pessoa = this.pessoa();
    const maisNovos = (l: ItemHistorico[]) => [...l].sort((a, b) => b.ts - a.ts);
    if (dia) return maisNovos(this.doMes().filter((h) => chaveDia(h.ts) === dia));
    if (pessoa) return maisNovos(this.doMes());
    const recentes = maisNovos(this.srv.historico());
    if (!recentes.length) return [];
    const ultimoDia = chaveDia(recentes[0].ts);
    const noUltimoDia = recentes.filter((h) => chaveDia(h.ts) === ultimoDia).length;
    return recentes.slice(0, Math.max(MINIMO_RECENTES, noUltimoDia));
  });

  protected readonly carregando = computed(() =>
    this.diaEscolhido() || this.pessoa() ? !this.srv.mesCarregado() : !this.srv.historicoCarregado(),
  );

  /** Abrir / fechar / parar de cada registro, refeito a partir dos pulsos carregados. */
  private readonly acoes = computed(() => {
    const todos = new Map<string, ItemHistorico>();
    for (const h of [...this.srv.mesItens(), ...this.srv.historico()]) todos.set(h.id, h);
    const pulsos = [...todos.values()].filter((h) => h.resultado === 'ok').sort((a, b) => a.ts - b.ts);
    return reproduzir(pulsos, Math.max(1000, this.srv.config().tempoCursoMs || 9000)).acoes;
  });

  protected readonly grupos = computed(() => {
    const acoes = this.acoes();
    const grupos: { chave: string; titulo: string; linhas: ReturnType<Historico['linha']>[] }[] = [];
    for (const h of this.visiveis()) {
      const chave = chaveDia(h.ts);
      let g = grupos[grupos.length - 1];
      if (!g || g.chave !== chave) {
        g = { chave, titulo: this.tituloDia(chave, h.ts), linhas: [] };
        grupos.push(g);
      }
      g.linhas.push(this.linha(h, descrever(h, acoes.get(h.id))));
    }
    return grupos;
  });

  protected readonly marcas = computed(() =>
    this.visiveis().map((h) => {
      const d = new Date(h.ts);
      return { id: h.id, pct: ((d.getHours() * 60 + d.getMinutes()) / 1440) * 100, falhou: falhou(h) };
    }),
  );

  protected readonly tituloLista = computed(() => {
    const dia = this.diaEscolhido();
    if (dia) {
      const [a, m, d] = dia.split('-').map(Number);
      return this.tituloDia(dia, new Date(a, m - 1, d).getTime());
    }
    return this.pessoa() ? this.pessoa() : 'Atividade recente';
  });

  protected readonly subtituloLista = computed(() => {
    if (this.carregando()) return 'Carregando…';
    const n = this.visiveis().length;
    const base = n === 1 ? '1 registro' : `${n} registros`;
    if (this.diaEscolhido()) return this.pessoa() ? `${base} de ${this.pessoa()}` : base;
    return this.pessoa() ? `${base} em ${this.nomeMes().toLowerCase()}` : `Últimos ${base}`;
  });

  protected escolher(chave: string): void {
    this.diaEscolhido.set(this.diaEscolhido() === chave ? null : chave);
  }

  protected filtrarPessoa(nome: string): void {
    this.pessoa.set(this.pessoa() === nome ? '' : nome);
  }

  protected mudarMes(passo: number): void {
    const d = new Date(this.mes().ano, this.mes().mes + passo, 1);
    this.diaEscolhido.set(null);
    this.mes.set({ ano: d.getFullYear(), mes: d.getMonth() });
  }

  protected limpar(): void {
    this.diaEscolhido.set(null);
    this.pessoa.set('');
  }

  private linha(h: ItemHistorico, texto: string) {
    return {
      id: h.id,
      nome: h.nome,
      texto,
      hora: this.fmtHora.format(h.ts),
      falhou: falhou(h),
      origem: origemDe(h),
    };
  }

  private tituloDia(chave: string, ts: number): string {
    if (chave === this.hoje) return 'Hoje';
    if (chave === chaveDia(Date.now() - 86400000)) return 'Ontem';
    return inicialMaiuscula(this.fmtDia.format(ts));
  }
}
