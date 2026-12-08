// ============================================================
// ESTIMATIVA DO ESTADO DO PORTÃO (movimento) + sensor de fechado
//
// A central Rossi alterna a cada pulso no BOT:
//   fechado --pulso--> abrindo --(tempo de curso)--> aberto
//   aberto  --pulso--> fechando --(tempo de curso)--> fechado
//   em movimento --pulso--> parado no meio
//   parado no meio --pulso--> vai para o lado OPOSTO ao último destino
//
// O app reproduz essa máquina a partir do /historico (pulsos que o ESP32
// realmente executou, de qualquer pessoa). Começa supondo "fechado".
// Controles remotos não aparecem no histórico. Por isso o sensor reed (portão
// FECHADO ou não) corrige a estimativa: cada pulso do histórico traz
// `fechadoAntes` (como o sensor estava na hora do pulso) e a máquina se
// realinha com isso antes de aplicar o pulso.
//
// O sensor não é instantâneo: ao abrir, o ímã leva uns 3 a 4 s para se afastar
// (medido em 08/12/2026), e ao fechar o portão pode chegar um pouco depois do
// tempo de curso. Nesses intervalos a leitura NÃO desmente o movimento.
// ============================================================

export type Destino = 'aberto' | 'fechado';
export type AcaoPulso = 'abrir' | 'fechar' | 'parar';
export type Fase = 'fechado' | 'abrindo' | 'fechando' | 'aberto' | 'parado';

export interface Movimento {
  /** 0 = fechado, 1 = aberto, medido no instante `desde`. */
  abertura: number;
  /** Para onde está indo (ou para onde ia quando parou). */
  destino: Destino;
  movendo: boolean;
  /** Timestamp (ms, relógio do servidor) em que este trecho começou. */
  desde: number;
}

export const INICIAL: Movimento = { abertura: 0, destino: 'fechado', movendo: false, desde: 0 };

/** Abrindo há menos que isso, o sensor ainda pode ler "fechado". */
const SOLTAR_MOVENDO_MS = 6000;
/** Parado depois de abrir menos que isso (em tempo de curso), o ímã pode ter ficado encostado. */
const SOLTAR_PARADO_MS = 4000;
/** Passou o tempo de fechar e o sensor ainda não encostou: espera mais isso antes de desistir. */
const CHEGAR_MS = 6000;

/** O sensor ainda pode estar dizendo "fechado" por causa do começo de uma abertura? */
function aindaEncostado(s: Movimento, t: number, cursoMs: number): boolean {
  if (s.destino !== 'aberto') return false;
  if (s.movendo) return t - s.desde < SOLTAR_MOVENDO_MS;
  return s.abertura > 0 && s.abertura * cursoMs <= SOLTAR_PARADO_MS;
}

/** A estimativa acabou de "fechar", mas o portão real pode estar terminando o curso. */
function quaseFechado(s: Movimento, t: number): boolean {
  return !s.movendo && s.abertura <= 0 && s.desde > 0 && t - s.desde < CHEGAR_MS;
}

function limitar(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** Abertura (0..1) no instante t. */
export function aberturaEm(m: Movimento, t: number, cursoMs: number): number {
  if (!m.movendo) return m.abertura;
  const sentido = m.destino === 'aberto' ? 1 : -1;
  return limitar(m.abertura + (sentido * Math.max(0, t - m.desde)) / cursoMs);
}

/** Se o movimento já terminou no instante t, devolve o portão parado no fim. */
export function assentar(m: Movimento, t: number, cursoMs: number): Movimento {
  if (!m.movendo) return m;
  const alvo = m.destino === 'aberto' ? 1 : 0;
  const restante = Math.abs(alvo - m.abertura) * cursoMs;
  if (t - m.desde >= restante) {
    return { abertura: alvo, destino: m.destino, movendo: false, desde: m.desde + restante };
  }
  return m;
}

/** Aplica um pulso no BOT no instante t. */
export function pulso(
  m: Movimento,
  t: number,
  cursoMs: number,
  fechadoAntes?: boolean,
): { m: Movimento; acao: AcaoPulso } {
  let s = assentar(m, t, cursoMs);
  if (fechadoAntes === true && !aindaEncostado(s, t, cursoMs)) {
    // O sensor dizia "fechado": o portão estava fechado (mesmo que tenha sido fechado pelo controle).
    s = { abertura: 0, destino: 'fechado', movendo: false, desde: t };
  } else if (fechadoAntes === false && quaseFechado(s, t)) {
    // Ainda estava terminando de fechar: este toque para o portão.
    return { m: { abertura: 0.1, destino: 'fechado', movendo: false, desde: t }, acao: 'parar' };
  } else if (fechadoAntes === false && !s.movendo && s.abertura <= 0) {
    // O sensor dizia "não fechado", mas a estimativa achava fechado: alguém abriu pelo controle.
    s = { abertura: 1, destino: 'aberto', movendo: false, desde: t };
  }
  if (s.movendo) {
    return {
      m: { abertura: aberturaEm(s, t, cursoMs), destino: s.destino, movendo: false, desde: t },
      acao: 'parar',
    };
  }
  let destino: Destino;
  if (s.abertura <= 0) destino = 'aberto';
  else if (s.abertura >= 1) destino = 'fechado';
  else destino = s.destino === 'aberto' ? 'fechado' : 'aberto';
  return {
    m: { abertura: s.abertura, destino, movendo: true, desde: t },
    acao: destino === 'aberto' ? 'abrir' : 'fechar',
  };
}

export function faseEm(m: Movimento, t: number, cursoMs: number): Fase {
  const s = assentar(m, t, cursoMs);
  if (s.movendo) return s.destino === 'aberto' ? 'abrindo' : 'fechando';
  if (s.abertura <= 0) return 'fechado';
  if (s.abertura >= 1) return 'aberto';
  return 'parado';
}

/**
 * O que mostrar na tela: a estimativa, corrigida pelo sensor de "fechado".
 * `sensorTs` = quando o sensor mudou pela última vez.
 */
export function faseComSensor(
  m: Movimento,
  t: number,
  cursoMs: number,
  sensor: boolean,
  sensorTs?: number,
): Fase {
  const s = assentar(m, t, cursoMs);
  const f = faseEm(m, t, cursoMs);
  if (sensor) {
    // Encostou DEPOIS de o portão parar: fecharam pelo controle.
    const encostouDepois = !s.movendo && sensorTs !== undefined && sensorTs > s.desde + 1000;
    if ((f === 'abrindo' || f === 'parado') && aindaEncostado(s, t, cursoMs) && !encostouDepois) return f;
    return 'fechado';
  }
  if (f !== 'fechado') return f;
  return quaseFechado(s, t) ? 'fechando' : 'aberto';
}

/** Reproduz uma lista de pulsos (em ordem crescente de tempo). */
export function reproduzir(
  pulsos: { id: string; ts: number; fechadoAntes?: boolean }[],
  cursoMs: number,
): { m: Movimento; acoes: Map<string, AcaoPulso> } {
  let m = INICIAL;
  const acoes = new Map<string, AcaoPulso>();
  for (const p of pulsos) {
    const r = pulso(m, p.ts, cursoMs, p.fechadoAntes);
    m = r.m;
    acoes.set(p.id, r.acao);
  }
  return { m, acoes };
}
