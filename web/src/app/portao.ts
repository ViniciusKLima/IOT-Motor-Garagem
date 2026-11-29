import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { IlustracaoPortao } from './ilustracao-portao';
import { ControleLocal } from './controle-local';
import { PinMadrugada } from './pin-madrugada';
import { PortaoService } from './portao.service';

const COR = {
  verde: '#5EE0A0',
  azul: '#7AB8FF',
  ambar: '#FFC24D',
  coral: '#FF8A7A',
};

/** Tela 2: Portão (estado, ilustração e botão principal). */
@Component({
  selector: 'app-portao',
  imports: [IlustracaoPortao, PinMadrugada, ControleLocal],
  template: `
    <main class="portao">
      <section class="cartao-estado" aria-live="polite">
        <div class="estado-textos">
          <div class="rotulo">ESTADO</div>
          <div class="estado-grande" [style.color]="vista().cor">{{ vista().texto }}</div>
          <div class="apoio">{{ vista().apoio }}</div>
        </div>
        <app-ilustracao-portao [abertura]="srv.abertura()" [movendo]="movendo()" />
      </section>

      <div class="area-botao">
        <button
          type="button"
          class="botao-principal"
          [style.background]="vista().corBotao"
          [disabled]="bloqueio() !== null"
          (click)="tocar()"
        >
          {{ vista().botao }}
        </button>
        <div class="dica" [class.erro]="!!srv.erroComando()" aria-live="polite">{{ dica() }}</div>
      </div>

      @if (!srv.config().sensorInstalado) {
        <div class="aviso">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFC24D" stroke-width="2"
               stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.01" />
          </svg>
          <div>Sensor de fechamento ainda não instalado. O estado mostrado é estimado pelo último comando enviado.</div>
        </div>
      }
      <app-controle-local modo="atalho" />
      @if (pedindoPin()) {
        <app-pin-madrugada [erro]="erroPin()" [enviando]="enviandoPin()"
                           (confirmar)="confirmarPin($event)" (cancelar)="fecharPin()" />
      }
    </main>
  `,
})
export class Portao {
  protected readonly srv = inject(PortaoService);

  // ---------- confirmação de madrugada ----------
  protected readonly pedindoPin = signal(false);
  protected readonly erroPin = signal<string | null>(null);
  protected readonly enviandoPin = signal(false);
  private readonly teclado = viewChild(PinMadrugada);

  protected async tocar(): Promise<void> {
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

  protected readonly vista = computed(() => {
    const apoioEstimado = this.srv.sensorConfiavel() ? 'Lido pelo sensor' : 'Estimado pelo último comando';
    switch (this.srv.fase()) {
      case 'abrindo':
        return { texto: 'Abrindo…', cor: COR.ambar, apoio: 'Toque para parar', botao: 'Parar', corBotao: COR.coral };
      case 'fechando':
        return { texto: 'Fechando…', cor: COR.ambar, apoio: 'Toque para parar', botao: 'Parar', corBotao: COR.coral };
      case 'aberto':
        return { texto: 'Aberto', cor: COR.azul, apoio: apoioEstimado, botao: 'Fechar portão', corBotao: COR.azul };
      case 'parado':
        return {
          texto: 'Parado no meio',
          cor: COR.coral,
          apoio: 'O portão não chegou ao fim',
          botao: this.srv.ultimoDestino() === 'aberto' ? 'Fechar portão' : 'Abrir portão',
          corBotao: COR.azul,
        };
      default:
        return { texto: 'Fechado', cor: COR.verde, apoio: apoioEstimado, botao: 'Abrir portão', corBotao: COR.azul };
    }
  });

  /** Motivo para o botão estar desabilitado (null = pode tocar). */
  protected readonly bloqueio = computed(() => {
    if (!this.srv.conectado()) return 'Sem conexão com a internet.';
    if (!this.srv.espOnline()) return 'ESP32 offline. Use o controle remoto.';
    if (this.srv.pendente()) return 'Enviado. Aguardando o portão…';
    return null;
  });

  protected readonly dica = computed(() => {
    const erro = this.srv.erroComando();
    if (erro) return erro;
    const b = this.bloqueio();
    if (b) return b;
    if (this.srv.pinNecessario()) return 'De madrugada: vai pedir o PIN para confirmar.';
    if (this.vista().botao === 'Fechar portão') return 'Sem fotocélula: confira se o caminho está livre.';
    return '';
  });

  protected readonly movendo = computed(() => {
    const f = this.srv.fase();
    return f === 'abrindo' || f === 'fechando';
  });
}
