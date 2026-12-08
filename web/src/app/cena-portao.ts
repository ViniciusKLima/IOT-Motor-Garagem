import { Component, computed, input } from '@angular/core';

let instancia = 0;

export type Ceu = 'manha' | 'tarde' | 'noite';

/** Céu pela hora do aparelho: manhã 5h–12h, tarde 12h–18h, noite 18h–5h. */
export function ceuDaHora(hora: number): Ceu {
  if (hora >= 5 && hora < 12) return 'manha';
  if (hora >= 12 && hora < 18) return 'tarde';
  return 'noite';
}

interface Paleta {
  /** Céu: topo, meio e horizonte. */
  ceu: [string, string, string];
  /** Brilho em volta do sol ou da lua. */
  brilho: string;
  astro: string;
  nuvem: string;
  parede: string;
  telhado: string;
  chao: string;
  rua: string;
}

const CORES: Record<Ceu, Paleta> = {
  // manhã: azul vivo, limpo
  manha: {
    ceu: ['#1170e0', '#3d9cf2', '#b4e1ff'],
    brilho: '#fff6c8', astro: '#fff1a6', nuvem: '#ffffff',
    parede: '#dcd6ca', telhado: '#8d4a3a', chao: '#8b929c', rua: '#4a515c',
  },
  // tarde: céu dourado puxando para o rosa
  tarde: {
    ceu: ['#4b5bb0', '#d9788a', '#ffc27a'],
    brilho: '#ffd08a', astro: '#ffad4d', nuvem: '#ffe1d0',
    parede: '#cdb7a6', telhado: '#7a3b31', chao: '#7d7680', rua: '#3e3a45',
  },
  // noite: azul-marinho com estrelas e lua
  noite: {
    ceu: ['#040814', '#101b3d', '#2b3a6e'],
    brilho: '#c9d6ff', astro: '#f4ecd0', nuvem: '#3a4670',
    parede: '#3b4456', telhado: '#2a2231', chao: '#2b3240', rua: '#171c26',
  },
};

/**
 * A frente da casa com o portão de correr.
 * abertura: 0 = fechado, 1 = aberto (a folha corre para a esquerda, para o lado do motor).
 * O céu e o chão passam das bordas do desenho, então a cena preenche qualquer formato.
 */
@Component({
  selector: 'app-cena-portao',
  template: `
    <svg class="cena" [class.movendo]="movendo()" [class.espiar]="espiar()" viewBox="0 0 360 232"
         preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <linearGradient [attr.id]="id + 'ceu'" gradientUnits="userSpaceOnUse" x1="0" y1="-40" x2="0" y2="200">
          <stop offset="0" [attr.stop-color]="c().ceu[0]" />
          <stop offset="0.55" [attr.stop-color]="c().ceu[1]" />
          <stop offset="1" [attr.stop-color]="c().ceu[2]" />
        </linearGradient>
        <linearGradient [attr.id]="id + 'dentro'" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#0b0e14" />
          <stop offset="1" stop-color="#242b38" />
        </linearGradient>
        <radialGradient [attr.id]="id + 'luz'">
          <stop offset="0" stop-color="#ffd98a" stop-opacity="0.85" />
          <stop offset="1" stop-color="#ffd98a" stop-opacity="0" />
        </radialGradient>
        <radialGradient [attr.id]="id + 'brilho'">
          <stop offset="0" [attr.stop-color]="c().brilho" stop-opacity="0.55" />
          <stop offset="1" [attr.stop-color]="c().brilho" stop-opacity="0" />
        </radialGradient>
        <clipPath [attr.id]="id + 'vao'">
          <rect x="70" y="92" width="220" height="108" />
        </clipPath>
      </defs>

      <rect x="-800" y="-900" width="1960" height="1100" [attr.fill]="'url(#' + id + 'ceu)'" />

      <!-- sol ou lua, com brilho em volta -->
      <circle [attr.cx]="astro().x" [attr.cy]="astro().y" [attr.r]="astro().r * 4" [attr.fill]="'url(#' + id + 'brilho)'" />
      @if (ceu() === 'noite') {
        <g fill="#dfe8ff">
          <circle cx="22" cy="18" r="1.2" /><circle cx="66" cy="34" r="0.8" /><circle cx="118" cy="10" r="1" />
          <circle cx="232" cy="26" r="0.9" /><circle cx="268" cy="8" r="1.3" /><circle cx="344" cy="46" r="0.9" />
          <circle cx="-30" cy="40" r="1" /><circle cx="392" cy="12" r="1" /><circle cx="180" cy="-20" r="1.1" />
          <circle cx="160" cy="30" r="0.7" opacity="0.7" /><circle cx="300" cy="64" r="0.7" opacity="0.6" />
          <circle cx="40" cy="62" r="0.7" opacity="0.6" /><circle cx="-70" cy="10" r="0.9" /><circle cx="430" cy="40" r="0.8" />
        </g>
        <path d="M322 14a13 13 0 1 0 11 20 10 10 0 0 1-11-20z" [attr.fill]="c().astro" />
      } @else {
        <circle [attr.cx]="astro().x" [attr.cy]="astro().y" [attr.r]="astro().r" [attr.fill]="c().astro" />
      }
      <g [attr.fill]="c().nuvem" [attr.opacity]="ceu() === 'noite' ? 0.5 : 0.7">
        <path d="M28 40a12 12 0 0 1 22-6 10 10 0 0 1 15 8 8 8 0 0 1-2 15H30a9 9 0 0 1-2-17z" />
        <path d="M238 20a9 9 0 0 1 17-4 8 8 0 0 1 11 7 6 6 0 0 1-1 11h-26a7 7 0 0 1-1-14z" />
      </g>

      <!-- chão e rua -->
      <rect x="-800" y="200" width="1960" height="600" [attr.fill]="c().rua" />
      <rect x="-800" y="200" width="1960" height="14" [attr.fill]="c().chao" />
      <path d="M70 200h220l22 14H48z" fill="#000000" opacity="0.16" />

      <!-- casa -->
      <path d="M26 70 180 18l154 52z" [attr.fill]="c().telhado" />
      <path d="M26 70 180 18l154 52" fill="none" stroke="#000000" stroke-opacity="0.25" stroke-width="5" stroke-linejoin="round" />
      <rect x="40" y="68" width="280" height="132" [attr.fill]="c().parede" />
      <rect x="40" y="68" width="280" height="7" fill="#000000" opacity="0.18" />

      <!-- dentro da garagem -->
      <rect x="70" y="92" width="220" height="108" [attr.fill]="'url(#' + id + 'dentro)'" />
      <ellipse class="luz-garagem" cx="180" cy="100" rx="105" ry="80" [attr.fill]="'url(#' + id + 'luz)'"
               [style.opacity]="luzInterna()" [attr.clip-path]="'url(#' + id + 'vao)'" />
      <!-- carro -->
      <g>
        <ellipse cx="180" cy="196" rx="74" ry="5" fill="#000000" opacity="0.45" />
        <path d="M136 158l12-24c2-4 5-6 10-6h44c5 0 8 2 10 6l12 24z" fill="#33486b" />
        <path d="M146 154l9-18c1-2 3-3 5-3h40c2 0 4 1 5 3l9 18z" fill="#9fc3e8" opacity="0.8" />
        <rect x="122" y="155" width="116" height="30" rx="10" fill="#3d5782" />
        <rect x="130" y="164" width="22" height="8" rx="4" fill="#fff1bd" />
        <rect x="208" y="164" width="22" height="8" rx="4" fill="#fff1bd" />
        <rect x="162" y="170" width="36" height="9" rx="2" fill="#e8ecf1" opacity="0.9" />
        <rect x="128" y="182" width="20" height="14" rx="4" fill="#10141b" />
        <rect x="212" y="182" width="20" height="14" rx="4" fill="#10141b" />
      </g>

      <!-- folha do portão -->
      <g [attr.clip-path]="'url(#' + id + 'vao)'">
        <g class="folha" [style.transform]="transformacao()" [style.transition]="transicao()">
          <rect x="70" y="92" width="220" height="108" fill="#0d1118" opacity="0.28" />
          @for (x of barras; track x) {
            <rect [attr.x]="x" y="94" width="6" height="104" rx="2" fill="#5c6a7e" />
            <rect [attr.x]="x" y="94" width="2" height="104" fill="#8796ab" />
          }
          <rect x="70" y="92" width="220" height="8" fill="#6d7c92" />
          <rect x="70" y="141" width="220" height="7" fill="#6d7c92" />
          <rect x="70" y="192" width="220" height="8" fill="#6d7c92" />
          <rect x="284" y="92" width="6" height="108" fill="#7e8da3" />
        </g>
      </g>

      <!-- moldura, trilho e motor -->
      <path d="M64 86h232v114h-6V92H70v108h-6z" fill="#1d232e" />
      <rect x="40" y="199" width="280" height="3" fill="#1d232e" />
      <rect x="46" y="176" width="20" height="23" rx="4" fill="#252d3a" />
      <rect x="50" y="181" width="12" height="3" rx="1.5" fill="#7ab8ff" opacity="0.8" />

      <!-- sinaleira -->
      <circle class="sinal-halo" cx="55" cy="167" r="13" [attr.fill]="'url(#' + id + 'luz)'" />
      <path class="sinal" d="M49 171a6 6 0 0 1 12 0z" />

      <!-- arandelas -->
      @for (x of arandelas; track x) {
        @if (ceu() === 'noite') {
          <circle [attr.cx]="x" cy="112" r="24" [attr.fill]="'url(#' + id + 'luz)'" />
        }
        <rect [attr.x]="x - 4" y="102" width="8" height="14" rx="3" fill="#252d3a" />
        <rect [attr.x]="x - 2.5" y="106" width="5" height="7" rx="1.5" [attr.fill]="ceu() === 'noite' ? '#ffe3a3' : '#cfd6df'" />
      }

      <!-- planta -->
      <path d="M318 200l-4-18h20l-4 18z" fill="#b5654a" />
      <g fill="#3f8f6a"><circle cx="318" cy="176" r="9" /><circle cx="330" cy="174" r="10" /><circle cx="325" cy="165" r="9" /></g>
    </svg>
  `,
})
export class CenaPortao {
  readonly abertura = input(0);
  readonly movendo = input(false);
  readonly ceu = input<Ceu>('noite');
  /** Tela de login: o portão abre um pouco e fecha, uma vez. */
  readonly espiar = input(false);

  protected readonly id = `cena${instancia++}-`;
  protected readonly barras = Array.from({ length: 13 }, (_, i) => 76 + i * 16.5);
  protected readonly arandelas = [55, 305];

  protected readonly c = computed(() => CORES[this.ceu()]);
  /** Sol alto de manhã, mais baixo e maior à tarde; a lua fica no alto. */
  protected readonly astro = computed(() => {
    switch (this.ceu()) {
      case 'manha': return { x: 318, y: 26, r: 13 };
      case 'tarde': return { x: 326, y: 50, r: 16 };
      default: return { x: 326, y: 26, r: 13 };
    }
  });
  private readonly a = computed(() => Math.min(1, Math.max(0, this.abertura())));
  protected readonly transformacao = computed(() => `translateX(${(-this.a() * 212).toFixed(2)}px)`);
  protected readonly luzInterna = computed(() => (this.movendo() ? 0.9 : this.a() * 0.9));
  protected readonly transicao = computed(() =>
    this.movendo() ? 'transform 280ms linear' : 'transform 600ms cubic-bezier(0.3, 0.7, 0.3, 1)',
  );
}
