// ============================================================
// CÉU DA CENA, CONFORME A HORA (contínuo: muda um pouco a cada minuto)
//
// Pontos-chave do dia (combinados com o Vinícius em 08/12/2026). Entre dois pontos
// as cores se misturam aos poucos, sem "cortes" de horário.
// ============================================================

type Cor = [number, number, number];

interface Ponto {
  hora: number;
  /** Céu: topo, meio e horizonte. */
  ceu: [string, string, string];
  /** 0 = noite, 1 = dia claro (clareia a casa e as nuvens). */
  luz: number;
  /** 0..1: tom de nascer/pôr do sol (casa e nuvens mais quentes). */
  quente: number;
}

const PONTOS: Ponto[] = [
  { hora: 0, ceu: ['#03060f', '#0b1430', '#1a2650'], luz: 0, quente: 0 },        // noite funda
  { hora: 4.5, ceu: ['#081028', '#17244f', '#33406f'], luz: 0.05, quente: 0 },   // fim da madrugada
  { hora: 5.25, ceu: ['#1c2a5c', '#5a6a9e', '#c9a6a8'], luz: 0.25, quente: 0.3 }, // primeiras luzes, sereno
  { hora: 6, ceu: ['#3b5d9e', '#9db3d8', '#ffd2a6'], luz: 0.55, quente: 0.45 },  // amanhecendo
  { hora: 7, ceu: ['#3f86d6', '#86bdec', '#dcefff'], luz: 0.85, quente: 0.1 },   // sol bonito
  { hora: 8.25, ceu: ['#1a74de', '#46a0f0', '#bde3ff'], luz: 1, quente: 0 },     // sol forte
  { hora: 9.25, ceu: ['#1a74de', '#46a0f0', '#bde3ff'], luz: 1, quente: 0 },
  { hora: 10.25, ceu: ['#4a90d6', '#8cbfe9', '#d6eafa'], luz: 0.92, quente: 0 }, // mais ameno
  { hora: 11.25, ceu: ['#4a90d6', '#8cbfe9', '#d6eafa'], luz: 0.92, quente: 0 },
  { hora: 12, ceu: ['#0c6be0', '#3499f5', '#a9ddff'], luz: 1, quente: 0 },       // sol bem forte
  { hora: 13.25, ceu: ['#0c6be0', '#3499f5', '#a9ddff'], luz: 1, quente: 0 },
  { hora: 14.25, ceu: ['#2f82d8', '#6fb0ea', '#d4ecfb'], luz: 0.95, quente: 0 }, // tarde tranquila
  { hora: 16, ceu: ['#2f82d8', '#6fb0ea', '#d4ecfb'], luz: 0.95, quente: 0 },
  { hora: 17, ceu: ['#4372bf', '#b2b4cf', '#f8cf98'], luz: 0.8, quente: 0.5 },   // entardecendo
  { hora: 17.75, ceu: ['#4b55a8', '#d9768a', '#ffb86e'], luz: 0.6, quente: 1 },  // pôr do sol
  { hora: 18.4, ceu: ['#232c66', '#6f4a85', '#e07f68'], luz: 0.3, quente: 0.7 }, // crepúsculo
  { hora: 19.25, ceu: ['#0d1538', '#202c5c', '#45467a'], luz: 0.1, quente: 0.1 },// anoitecendo
  { hora: 20.5, ceu: ['#050a1a', '#0f1a3e', '#233163'], luz: 0, quente: 0 },     // noite
  { hora: 24, ceu: ['#03060f', '#0b1430', '#1a2650'], luz: 0, quente: 0 },
];

// Casa e chão: de noite, de dia e no tom quente do nascer/pôr do sol
const CASA = {
  noite: { parede: '#3b4456', telhado: '#2a2231', chao: '#2b3240', rua: '#171c26' },
  dia: { parede: '#dcd6ca', telhado: '#8d4a3a', chao: '#8b929c', rua: '#4a515c' },
  quente: { parede: '#d8b49a', telhado: '#7a3b31', chao: '#7d7680', rua: '#3e3a45' },
};

const NASCER = 5.75;
const POR = 18.25;
const LUA_SOBE = 18.75;
const LUA_DESCE = 5.25;

export interface Astro {
  x: number;
  y: number;
  r: number;
  cor: string;
  brilho: string;
}

export interface Ceu {
  ceu: [string, string, string];
  parede: string;
  telhado: string;
  chao: string;
  rua: string;
  nuvem: string;
  nuvemOpacidade: number;
  /** 0..1 */
  estrelas: number;
  luzesAcesas: boolean;
  sol: Astro | null;
  lua: Astro | null;
}

function rgb(h: string): Cor {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hex(c: Cor): string {
  return '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
}

export function misturar(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return hex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as Cor);
}

const limitar = (v: number) => Math.min(1, Math.max(0, v));
/** Transição suave (sem "quina" ao passar de um ponto para o outro). */
const suave = (t: number) => t * t * (3 - 2 * t);

/** Altura do astro perto do horizonte (já acima do beiral nas pontas). */
const Y_BAIXO = 22;

/** Posição num arco de um lado ao outro do céu, sempre acima do telhado (p = 0..1 do trajeto). */
function arco(p: number, yAlto: number, xIni: number, rMin: number, rMax: number): { x: number; y: number; r: number; alt: number } {
  const alt = Math.sin(Math.PI * p);
  const x = xIni + p * (330 - xIni);
  const r = rMax - (rMax - rMin) * alt;
  // altura do telhado no ponto mais alto embaixo do astro (bico em 180,18; beirais em y=70)
  const telhado = 18 + (52 * Math.max(0, Math.abs(x - 180) - r)) / 154;
  return { x, y: Math.min(Y_BAIXO - alt * (Y_BAIXO - yAlto), telhado - r - 4), r, alt };
}

/**
 * Céu para uma hora do dia (0..24, com fração: 13.5 = 13h30).
 * `yAlto` = altura do sol/lua no ponto mais alto (coordenada do desenho; menor = mais em cima).
 * `xIni` = onde o trajeto começa (mais à direita quando o cartão de estado ocupa o canto).
 */
export function ceuEm(horaBruta: number, yAlto = -10, xIni = 30): Ceu {
  const hora = ((horaBruta % 24) + 24) % 24;
  let i = 0;
  while (i < PONTOS.length - 2 && PONTOS[i + 1].hora <= hora) i++;
  const a = PONTOS[i];
  const b = PONTOS[i + 1];
  const t = suave(limitar((hora - a.hora) / (b.hora - a.hora)));
  const ceu = [0, 1, 2].map((k) => misturar(a.ceu[k], b.ceu[k], t)) as [string, string, string];
  const luz = a.luz + (b.luz - a.luz) * t;
  const quente = a.quente + (b.quente - a.quente) * t;

  const casa = (k: keyof typeof CASA.dia) =>
    misturar(misturar(CASA.noite[k], CASA.dia[k], luz), CASA.quente[k], quente * 0.6);

  let sol: Astro | null = null;
  if (hora > NASCER && hora < POR) {
    const s = arco((hora - NASCER) / (POR - NASCER), yAlto, xIni, 12, 15);
    const alto = limitar(s.alt * 1.6);
    sol = { x: s.x, y: s.y, r: s.r, cor: misturar('#ff9a3d', '#fff4b8', alto), brilho: misturar('#ffb070', '#fff6c8', alto) };
  }
  let lua: Astro | null = null;
  const noite = hora >= LUA_SOBE ? hora - LUA_SOBE : hora < LUA_DESCE ? hora + 24 - LUA_SOBE : -1;
  if (noite >= 0) {
    const m = arco(noite / (LUA_DESCE + 24 - LUA_SOBE), yAlto, xIni, 12, 13);
    lua = { x: m.x, y: m.y, r: 13, cor: '#f4ecd0', brilho: '#c9d6ff' };
  }

  return {
    ceu,
    parede: casa('parede'),
    telhado: casa('telhado'),
    chao: casa('chao'),
    rua: casa('rua'),
    nuvem: misturar(misturar('#34406a', '#ffffff', luz), '#ffc9b0', quente * 0.8),
    nuvemOpacidade: 0.45 + 0.3 * luz,
    estrelas: limitar((0.45 - luz) / 0.35),
    luzesAcesas: luz < 0.4,
    sol,
    lua,
  };
}

/** Hora atual com fração (13h30 = 13.5). */
export function horaDe(ms: number): number {
  const d = new Date(ms);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}
