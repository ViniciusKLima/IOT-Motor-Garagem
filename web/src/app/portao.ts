import { Component, computed, inject, output, signal, viewChild } from '@angular/core';
import { CenaPortao, ceuDaHora } from './cena-portao';
import { ControleLocal } from './controle-local';
import { PinMadrugada } from './pin-madrugada';
import { PortaoService } from './portao.service';
import { IconeOrigem, descrever, falhou, origemDe } from './registro';

const COR = {
  verde: '#5EE0A0',
  azul: '#7AB8FF',
  ambar: '#FFC24D',
  coral: '#FF8A7A',
  cinza: '#9AA6B2',
};

type Icone = 'subir' | 'descer' | 'parar';

/** Tela do portão: a cena da casa, o botão e a última atividade. */
@Component({
  selector: 'app-portao',
  imports: [CenaPortao, PinMadrugada, ControleLocal, IconeOrigem],
  template: `
    <main class="portao">
      <section class="palco" [style.--cor]="vista().cor" aria-live="polite">
        <app-cena-portao [abertura]="srv.abertura()" [movendo]="movendo()" [ceu]="ceu()" />
        <div class="placa">
          <span class="placa-luz" [class.pulsando]="movendo() || conectando()" aria-hidden="true"></span>
          <div>
            <div class="placa-estado">{{ vista().texto }}</div>
            <div class="placa-apoio">{{ vista().apoio }}</div>
          </div>
        </div>
        @if (movendo()) {
          <div class="progresso" aria-hidden="true"><i [style.width.%]="progresso()"></i></div>
        }
      </section>

      <section class="comando">
        <button type="button" class="acionar" [class.ocupado]="girando()" [style.--cor]="vista().corBotao"
                [disabled]="bloqueio() !== null" (click)="tocar()">
          <span class="acionar-icone" aria-hidden="true">
            @if (girando()) {
              <span class="rodinha"></span>
            } @else {
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"
                   stroke-linecap="round" stroke-linejoin="round">
                @switch (vista().icone) {
                  @case ('subir') { <svg:path d="M12 19V5M5 12l7-7 7 7" /> }
                  @case ('descer') { <svg:path d="M12 5v14M5 12l7 7 7-7" /> }
                  @default { <svg:rect x="6" y="6" width="12" height="12" rx="2" /> }
                }
              </svg>
            }
          </span>
          <span class="acionar-texto">{{ rotuloBotao() }}</span>
        </button>
        <p class="dica" [class.erro]="!!srv.erroComando()" aria-live="polite">{{ dica() }}</p>
      </section>

      <section class="ultimas">
        <div class="ultimas-topo">
          <h2 class="titulo-secao">Última atividade</h2>
          <button type="button" class="botao-leve" (click)="verHistorico.emit()">Ver tudo</button>
        </div>
        @if (!srv.historicoCarregado()) {
          <div class="esqueleto-lista"><i></i><i></i></div>
        } @else if (ultimas().length === 0) {
          <div class="cartao vazio">Nada por aqui ainda.</div>
        } @else {
          <ul class="lista cartao">
            @for (l of ultimas(); track l.id) {
              <li class="item" [class.falhou]="l.falhou">
                <app-origem [tipo]="l.origem" />
                <div class="item-textos">
                  <span class="item-nome">{{ l.nome }}</span>
                  <span class="item-acao">{{ l.texto }}</span>
                </div>
                <span class="item-hora">{{ l.quando }}</span>
              </li>
            }
          </ul>
        }
        <app-controle-local modo="atalho" />
      </section>

      @if (pedindoPin()) {
        <app-pin-madrugada [erro]="erroPin()" [enviando]="enviandoPin()"
                           (confirmar)="confirmarPin($event)" (cancelar)="fecharPin()" />
      }
    </main>
  `,
})
export class Portao {
  protected readonly srv = inject(PortaoService);
  readonly verHistorico = output<void>();

  private readonly fmtHora = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
  private readonly fmtData = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });

  // ---------- confirmação de madrugada ----------
  protected readonly pedindoPin = signal(false);
  protected readonly erroPin = signal<string | null>(null);
  protected readonly enviandoPin = signal(false);
  private readonly teclado = viewChild(PinMadrugada);

  protected async tocar(): Promise<void> {
    navigator.vibrate?.(35);
    if (this.srv.pinNecessario()) {
      this.abrirPin();
      return;
    }
    // Se o banco pedir PIN (ex.: virou 1h agora), abre o teclado
    if ((await this.srv.acionar()) === 'pin') this.abrirPin();
  }

  private abrirPin(): void {
    this.erroPin.set(null);
    this.pedindoPin.set(true);
  }

  protected fecharPin(): void {
    this.pedindoPin.set(false);
    this.enviandoPin.set(false);
  }

  protected async confirmarPin(pin: string): Promise<void> {
    this.enviandoPin.set(true);
    const r = await this.srv.acionar(pin);
    this.enviandoPin.set(false);
    if (r === 'ok') {
      this.fecharPin();
    } else if (r === 'pin') {
      this.erroPin.set('PIN incorreto. Tente de novo.');
      this.teclado()?.limpar();
    } else {
      this.erroPin.set('Não foi possível enviar. Confira a internet.');
      this.teclado()?.limpar();
    }
  }

  /** Ainda buscando o estado (abrindo o app ou voltando para ele). */
  protected readonly conectando = computed(() => this.srv.conectando());

  protected readonly ceu = computed(() => ceuDaHora(new Date(this.srv.agoraServidor()).getHours()));

  protected readonly vista = computed(() => {
    const apoioEstimado = this.conectando()
      ? 'Atualizando…'
      : this.srv.sensorConfiavel()
        ? 'Confirmado pelo sensor'
        : 'Estimado pelo último comando';
    type Vista = { texto: string; cor: string; apoio: string; botao: string; corBotao: string; icone: Icone };
    const v = ((): Vista => {
      switch (this.srv.fase()) {
        case 'abrindo':
          return { texto: 'Abrindo', cor: COR.ambar, apoio: 'Toque para parar', botao: 'Parar', corBotao: COR.coral, icone: 'parar' };
        case 'fechando':
          return { texto: 'Fechando', cor: COR.ambar, apoio: 'Toque para parar', botao: 'Parar', corBotao: COR.coral, icone: 'parar' };
        case 'aberto':
          return { texto: 'Aberto', cor: COR.azul, apoio: apoioEstimado, botao: 'Fechar portão', corBotao: COR.azul, icone: 'descer' };
        case 'parado': {
          const fechar = this.srv.ultimoDestino() === 'aberto';
          return {
            texto: 'Parado no meio',
            cor: COR.coral,
            apoio: 'O portão não chegou ao fim',
            botao: fechar ? 'Fechar portão' : 'Abrir portão',
            corBotao: COR.azul,
            icone: fechar ? 'descer' : 'subir',
          };
        }
        default:
          return { texto: 'Fechado', cor: COR.verde, apoio: apoioEstimado, botao: 'Abrir portão', corBotao: COR.azul, icone: 'subir' };
      }
    })();
    // Sem nenhuma informação ainda: não afirma "Fechado"
    if (this.srv.estado() === null) return { ...v, texto: 'Conectando', cor: COR.cinza, apoio: 'Falando com o portão…' };
    return v;
  });

  /** Motivo para o botão estar desabilitado (null = pode tocar). */
  protected readonly bloqueio = computed(() => {
    if (this.srv.semInternet()) return 'Sem conexão com a internet.';
    if (this.srv.pendente()) return 'Enviado. Aguardando o portão…';
    if (!this.srv.espOnline()) {
      return this.conectando() ? 'Conectando ao portão…' : 'ESP32 offline. Use o controle remoto.';
    }
    return null;
  });

  protected readonly girando = computed(
    () => !!this.srv.pendente() || (this.conectando() && !this.srv.espOnline()),
  );

  protected readonly rotuloBotao = computed(() => {
    if (this.srv.pendente()) return 'Enviando…';
    if (this.conectando() && !this.srv.espOnline()) return 'Conectando…';
    return this.vista().botao;
  });

  protected readonly dica = computed(() => {
    const erro = this.srv.erroComando();
    if (erro) return erro;
    const b = this.bloqueio();
    if (b) return b;
    if (this.srv.pinNecessario()) return 'De madrugada: vai pedir o PIN para confirmar.';
    if (this.vista().botao === 'Fechar portão') return 'Sem fotocélula: confira se o caminho está livre.';
    return this.movendo() ? '' : 'Um toque aciona o portão.';
  });

  protected readonly movendo = computed(() => {
    const f = this.srv.fase();
    return f === 'abrindo' || f === 'fechando';
  });

  protected readonly progresso = computed(() => {
    const a = this.srv.abertura();
    return 100 * (this.srv.fase() === 'fechando' ? 1 - a : a);
  });

  protected readonly ultimas = computed(() => {
    const acoes = this.srv.acoes();
    const hoje = new Date().toDateString();
    return [...this.srv.historico()]
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 4)
      .map((h) => ({
        id: h.id,
        nome: h.nome,
        texto: descrever(h, acoes.get(h.id)),
        falhou: falhou(h),
        origem: origemDe(h),
        quando: new Date(h.ts).toDateString() === hoje ? this.fmtHora.format(h.ts) : this.fmtData.format(h.ts),
      }));
  });
}
