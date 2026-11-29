import { Component, ElementRef, afterNextRender, inject, input, output, signal } from '@angular/core';

/**
 * Confirmação de madrugada (1h às 6h): pede o PIN de 6 dígitos antes de acionar.
 * Quem confere o PIN são as regras do banco; aqui só coletamos os dígitos.
 */
@Component({
  selector: 'app-pin-madrugada',
  host: { '(document:keydown)': 'tecla($event)' },
  template: `
    <div class="pin-fundo" (click)="cancelar.emit()"></div>
    <section class="pin-folha" role="dialog" aria-modal="true" aria-labelledby="pin-titulo">
      <div class="pin-lua" aria-hidden="true">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
             stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /></svg>
      </div>
      <h2 id="pin-titulo" class="pin-titulo">Está de madrugada</h2>
      <p class="pin-texto">Entre 1h e 6h, digite o PIN para confirmar que quer acionar o portão.</p>

      <div class="pontos" role="img" [attr.aria-label]="digitos().length + ' de 6 dígitos digitados'">
        @for (i of seis; track i) {
          <span class="ponto" [class.cheio]="i < digitos().length"></span>
        }
      </div>
      <p class="ajuda" [class.erro]="!!erro()" aria-live="polite">
        {{ enviando() ? 'Enviando…' : (erro() ?? 'PIN de 6 dígitos') }}
      </p>

      <div class="teclado">
        @for (t of teclas; track $index) {
          @if (t === '') {
            <span></span>
          } @else if (t === 'apagar') {
            <button type="button" class="tecla" aria-label="Apagar" (click)="apagar()" [disabled]="enviando()">←</button>
          } @else {
            <button type="button" class="tecla" [attr.aria-label]="'Dígito ' + t" (click)="digitar(t)"
                    [disabled]="enviando()">{{ t }}</button>
          }
        }
      </div>
      <button type="button" class="link pin-cancelar" (click)="cancelar.emit()">Cancelar</button>
    </section>
  `,
})
export class PinMadrugada {
  /** Mensagem de erro vinda de fora (ex.: "PIN incorreto"). Limpa os dígitos quando muda. */
  readonly erro = input<string | null>(null);
  readonly enviando = input(false);
  readonly confirmar = output<string>();
  readonly cancelar = output<void>();

  protected readonly seis = [0, 1, 2, 3, 4, 5];
  protected readonly teclas = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'apagar'];
  protected readonly digitos = signal('');

  constructor() {
    const el: ElementRef<HTMLElement> = inject(ElementRef);
    afterNextRender(() => el.nativeElement.querySelector<HTMLButtonElement>('.tecla')?.focus());
  }

  /** Chamado pelo pai quando o PIN foi recusado. */
  limpar(): void {
    this.digitos.set('');
  }

  protected digitar(d: string): void {
    if (this.enviando() || this.digitos().length >= 6) return;
    this.digitos.update((p) => p + d);
    if (this.digitos().length === 6) {
      const pin = this.digitos();
      setTimeout(() => this.confirmar.emit(pin), 150);
    }
  }

  protected apagar(): void {
    this.digitos.update((p) => p.slice(0, -1));
  }

  protected tecla(e: KeyboardEvent): void {
    if (e.key === 'Escape') this.cancelar.emit();
    else if (/^[0-9]$/.test(e.key)) this.digitar(e.key);
    else if (e.key === 'Backspace') this.apagar();
  }
}
