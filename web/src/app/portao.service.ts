import { Injectable, computed, signal } from '@angular/core';
import { FirebaseApp, initializeApp } from 'firebase/app';
import {
  Auth,
  GoogleAuthProvider,
  User,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getRedirectResult,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  Database,
  Unsubscribe,
  getDatabase,
  goOffline,
  goOnline,
  limitToLast,
  onValue,
  orderByChild,
  push,
  query,
  ref,
  set,
  startAt,
  endAt,
  DataSnapshot,
} from 'firebase/database';
import { environment } from '../environments/environment';
import { AcaoPulso, Fase, aberturaEm, faseEm, reproduzir } from './estado-portao';

// ============================================================
// Estrutura do banco (ver .claude/docs/app-e-firebase.md):
//   /permitidos/{email} { nome }   e-mail com ',' no lugar de '.'
//                       (lista de quem pode abrir; editada no console)
//   /config             { sensorInstalado, tempoCursoMs }
//   /comandos/{id}      { uid, nome, acao: 'acionar', ts }   <- este app
//   /estado             { visto, rssi, sensorFechado? }      <- ESP32
//   /historico/{id}     { nome, acao, ts, resultado, comandoId? } <- ESP32
//     comandoId 'site-…' / 'atalho-…' / 'local' = origem; resultado 'manual' = aberto por fora
// ============================================================

export interface Acesso {
  nome: string;
}

/** Chave de /permitidos: e-mail em minúsculas com ',' no lugar de '.' (o RTDB não aceita '.'). */
export function chaveEmail(email: string): string {
  return email.trim().toLowerCase().replaceAll('.', ',');
}

export interface EstadoEsp {
  /** Timestamp do servidor gravado pelo ESP32 a cada ~5 s. */
  visto?: number;
  rssi?: number;
  /** true = sensor ativo (ímã perto) = portão fechado; false = separado = não fechado. */
  sensorFechado?: boolean;
  /** Quando o sensor mudou pela última vez (hora real). */
  sensorTs?: number;
  /** Quantas vezes o sensor mudou desde que o ESP32 ligou (muitas = sensor mal posicionado). */
  sensorTrocas?: number;
  ip?: string;
  /** Nome da rede Wi-Fi em que o ESP32 está (repetidor ou roteador). */
  rede?: string;
  /** Versão do firmware. */
  fw?: string;
  /** Segundos desde que ligou. */
  uptimeS?: number;
  /** Motivo do último reinício (texto do ESP32). */
  reinicio?: string;
  quedasWifi?: number;
  foraWifiS?: number;
  pulsos?: number;
  ultimoPulsoTs?: number;
  errosFirebase?: number;
  heap?: number;
}

/** Evento do log técnico do ESP32 (/logs/{0..199}). */
export interface EventoLog {
  n: number;
  ts: number;
  nivel: 'info' | 'aviso' | 'erro';
  msg: string;
  /** Segundos desde que o ESP32 ligou, na hora do evento. */
  up: number;
}

export interface ConfigApp {
  sensorInstalado: boolean;
  tempoCursoMs: number;
}

export interface ItemHistorico {
  id: string;
  nome: string;
  acao: string;
  ts: number;
  /** 'ok' = o pulso foi dado. 'manual' = o sensor viu abrir sem comando. Outro texto = recusado (motivo). */
  resultado?: string;
  comandoId?: string;
  /** Sensor no instante do pulso (true = estava fechado). Só em pulsos com sensor instalado. */
  fechadoAntes?: boolean;
}

/** ESP32 sem dar sinal por mais que isso = offline. */
const OFFLINE_APOS_MS = 30000;  // o ESP32 avisa a cada 10 s
/** Depois de um pulso, tempo que o sensor pode demorar para soltar (portão começando a abrir). */
const SENSOR_SOLTAR_MS = 6000;
/** Tempo máximo esperando o ESP32 confirmar um comando no /historico. */
const ESPERA_CONFIRMACAO_MS = 12000;
/** Sem resposta do banco nesse tempo, manda o mesmo comando também por HTTPS. */
const REENVIO_HTTPS_MS = 1500;
/** App escondido por mais que isso = reconecta ao voltar (o iPhone deixa a conexão morta). */
const RECONECTAR_APOS_MS = 20000;
/** O portão leva 9 s para abrir ou fechar por completo (medido em 25/11/2026). */
const CONFIG_PADRAO: ConfigApp = { sensorInstalado: false, tempoCursoMs: 9000 };

// ---------- memória do aparelho: o app abre mostrando o último estado conhecido ----------
const CHAVE_CACHE = 'portao.cache.v1';
/** Marca que há um login por redirecionamento para concluir. */
const CHAVE_REDIRECT = 'portao.redirect';
/** Tempo mostrando "Conectando" antes de afirmar que o ESP32 está offline. */
const CARENCIA_MS = 7000;

interface Cache {
  uid: string;
  nome: string;
  estado?: EstadoEsp | null;
  config?: ConfigApp;
  historico?: ItemHistorico[];
}

function lerCache(): Cache | null {
  try {
    const c = JSON.parse(localStorage.getItem(CHAVE_CACHE) ?? 'null') as Cache | null;
    return c?.uid && c.nome ? c : null;
  } catch {
    return null;
  }
}

function guardarCache(dados: Partial<Cache>): void {
  try {
    localStorage.setItem(CHAVE_CACHE, JSON.stringify({ ...lerCache(), ...dados }));
  } catch {
    // sem espaço ou navegação privada: só perde o atalho de abertura
  }
}

function lerHistorico(s: DataSnapshot): ItemHistorico[] {
  const itens: ItemHistorico[] = [];
  s.forEach((filho) => {
    const v = filho.val() ?? {};
    itens.push({
      id: filho.key!,
      nome: String(v.nome ?? '?'),
      acao: String(v.acao ?? ''),
      ts: Number(v.ts) || 0,
      resultado: v.resultado,
      comandoId: v.comandoId,
      fechadoAntes: typeof v.fechadoAntes === 'boolean' ? v.fechadoAntes : undefined,
    });
  });
  return itens;
}

@Injectable({ providedIn: 'root' })
export class PortaoService {
  /** false enquanto o environment.ts ainda tem os valores de exemplo. */
  readonly configurado = !environment.firebase.apiKey.startsWith('COLE');

  private auth?: Auth;
  private db?: Database;
  private escutasLogado: Unsubscribe[] = [];
  private pararAcesso?: Unsubscribe;

  // ---------- estado bruto ----------
  /** undefined = ainda verificando se já havia alguém logado. */
  readonly usuario = signal<User | null | undefined>(undefined);
  /** undefined = conferindo a lista /permitidos; null = sem acesso. */
  readonly acesso = signal<Acesso | null | undefined>(undefined);
  readonly entrando = signal(false);
  /** Navegador conectado ao Firebase (.info/connected). */
  readonly conectado = signal(false);
  /** Desde quando o Firebase está desconectado (para não piscar o aviso na abertura). */
  private readonly desconectadoDesde = signal(Date.now());
  private readonly offset = signal(0);
  private readonly relogio = signal(Date.now());
  readonly estado = signal<EstadoEsp | null>(null);
  readonly config = signal<ConfigApp>(CONFIG_PADRAO);
  readonly historico = signal<ItemHistorico[]>([]);
  readonly historicoCarregado = signal(false);
  readonly pendente = signal<{ id: string; desde: number; tsServidor: number } | null>(null);
  /** Registros do mês aberto no calendário do Histórico. */
  readonly mesItens = signal<ItemHistorico[]>([]);
  readonly mesCarregado = signal(false);
  private pararHistoricoMes?: Unsubscribe;
  /** Início da última (re)conexão: dá um tempo antes de dizer que está offline. */
  private readonly reconectandoDesde = signal(Date.now());
  /** Log técnico do ESP32 (só carrega com a tela de Diagnóstico aberta). */
  readonly logs = signal<EventoLog[]>([]);
  readonly logsCarregados = signal(false);
  private pararLogs?: Unsubscribe;
  readonly erroComando = signal<string | null>(null);
  readonly erroLogin = signal<string | null>(null);

  // ---------- derivados ----------
  /** "Agora" no relógio do servidor (não depende da hora do celular). */
  readonly agoraServidor = computed(() => this.relogio() + this.offset());

  /** Sem falar com o Firebase há mais de 5 s: mostra o caminho pelo controle local. */
  readonly semInternet = computed(
    () => this.configurado && !this.conectado() && this.relogio() - this.desconectadoDesde() > 5000,
  );

  /** Logado E na lista de permitidos. */
  readonly liberado = computed(() => !!this.usuario() && !!this.acesso());

  readonly espOnline = computed(() => {
    const visto = this.estado()?.visto;
    return typeof visto === 'number' && this.agoraServidor() - visto < OFFLINE_APOS_MS;
  });

  /** Buscando o estado: acabou de abrir ou de voltar e ainda não chegou sinal novo. */
  readonly conectando = computed(
    () => !this.espOnline() && this.relogio() - this.reconectandoDesde() < CARENCIA_MS,
  );

  private readonly cursoMs = computed(() => Math.max(1000, this.config().tempoCursoMs || CONFIG_PADRAO.tempoCursoMs));

  /** Sensor instalado: marcado no banco OU o ESP32 já está mandando a leitura dele. */
  readonly sensorInstalado = computed(
    () => this.config().sensorInstalado || typeof this.estado()?.sensorFechado === 'boolean',
  );

  /** Só confia no sensor se ele estiver instalado E o ESP32 estiver online (leitura recente). */
  readonly sensorConfiavel = computed(
    () => this.sensorInstalado() && this.espOnline() && typeof this.estado()?.sensorFechado === 'boolean',
  );

  /** Reproduz os pulsos executados (do mais antigo ao mais novo). */
  private readonly reproducao = computed(() => {
    // Só pulsos CONFIRMADOS pelo ESP32 (nada de animar antes da hora)
    const pulsos = this.historico()
      .filter((h) => h.resultado === 'ok')
      .map((h) => ({ id: h.id, ts: h.ts, fechadoAntes: h.fechadoAntes }))
      .sort((a, b) => a.ts - b.ts);
    return reproduzir(pulsos, this.cursoMs());
  });

  /** O que cada item do histórico fez (abrir / fechar / parar). */
  readonly acoes = computed<Map<string, AcaoPulso>>(() => this.reproducao().acoes);

  /** Hora do último pulso confirmado (0 = nenhum). */
  private readonly ultimoPulsoOk = computed(() =>
    this.historico().reduce((m, h) => (h.resultado === 'ok' && h.ts > m ? h.ts : m), 0),
  );

  readonly fase = computed<Fase>(() => {
    const t = this.agoraServidor();
    let f = faseEm(this.reproducao().m, t, this.cursoMs());
    // Com o sensor reed instalado, ele manda no que é FATO:
    //  - sensor ativo = fechado (mesmo que tenha fechado pelo controle ou antes do tempo estimado);
    //  - sensor separado e a estimativa achava fechado = foi aberto por fora (controle).
    const sensor = this.estado()?.sensorFechado;
    if (this.sensorConfiavel() && typeof sensor === 'boolean') {
      if (sensor) {
        // Logo depois de um pulso de abrir o sensor ainda leva um instante para soltar
        const recente = t - this.ultimoPulsoOk() < SENSOR_SOLTAR_MS;
        if (!(f === 'abrindo' && recente)) f = 'fechado';
      } else if (f === 'fechado') {
        f = 'aberto';
      }
    }
    return f;
  });

  /** 0 = fechado, 1 = aberto (para a ilustração). */
  readonly abertura = computed(() => {
    const f = this.fase();
    if (f === 'fechado') return 0;
    if (f === 'aberto') return 1;
    return aberturaEm(this.reproducao().m, this.agoraServidor(), this.cursoMs());
  });

  /** Destino do último movimento (para o rótulo de "Parado no meio"). */
  readonly ultimoDestino = computed(() => this.reproducao().m.destino);

  constructor() {
    if (!this.configurado) return;
    const app: FirebaseApp = initializeApp(environment.firebase);
    // Sem o "popupRedirectResolver" aqui o app não espera o iframe do Google para saber quem
    // está logado (era parte da demora ao abrir). Ele só é usado na hora de entrar.
    this.auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
    this.db = getDatabase(app);
    const db = this.db;

    onValue(ref(db, '.info/connected'), (s) => {
      const ok = s.val() === true;
      if (!ok && this.conectado()) this.desconectadoDesde.set(Date.now());
      this.conectado.set(ok);
    });
    onValue(ref(db, '.info/serverTimeOffset'), (s) => this.offset.set(Number(s.val()) || 0));

    // Voltando ao app depois de um tempo: abre uma conexão nova antes do próximo toque
    let escondidoEm = 0;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        escondidoEm = Date.now();
      } else if (escondidoEm && Date.now() - escondidoEm > RECONECTAR_APOS_MS) {
        escondidoEm = 0;
        this.relogio.set(Date.now());
        this.reconectandoDesde.set(Date.now());
        goOffline(db);
        goOnline(db);
      }
    });

    // Volta do login por redirecionamento (celular / app instalado)
    if (localStorage.getItem(CHAVE_REDIRECT)) {
      localStorage.removeItem(CHAVE_REDIRECT);
      getRedirectResult(this.auth, browserPopupRedirectResolver).catch((e) => this.erroLogin.set(this.mensagemErro(e)));
    }

    onAuthStateChanged(this.auth, (u) => {
      this.usuario.set(u);
      this.pararEscutas();
      this.pararAcesso?.();
      this.pararAcesso = undefined;
      this.acesso.set(u ? undefined : null);
      if (!u) return;
      this.reconectandoDesde.set(Date.now());

      // Já conhecido neste aparelho: mostra o app na hora e confere a lista em segundo plano
      // (quem manda são as regras do banco, não esta tela).
      let escutando = false;
      const cache = lerCache();
      if (cache?.uid === u.uid) {
        this.estado.set(cache.estado ?? null);
        this.config.set({ ...CONFIG_PADRAO, ...cache.config });
        if (cache.historico?.length) {
          this.historico.set(cache.historico);
          this.historicoCarregado.set(true);
        }
        this.acesso.set({ nome: cache.nome });
        escutando = true;
        this.escutarLogado(db);
      }
      void this.buscarEstado(u);

      const email = u.email ?? '';
      this.pararAcesso = onValue(
        ref(db, `permitidos/${chaveEmail(email)}`),
        (s) => {
          const nome = s.val()?.nome;
          if (typeof nome === 'string' && nome) {
            this.acesso.set({ nome });
            this.erroLogin.set(null);
            guardarCache({ uid: u.uid, nome });
            if (!escutando) {
              escutando = true;
              this.escutarLogado(db);
            }
          } else {
            this.semAcesso(email);
          }
        },
        () => this.semAcesso(email),
      );
    });

    // Relógio da tela (anima o portão e o chip online/offline).
    setInterval(() => {
      this.relogio.set(Date.now());
      const p = this.pendente();
      if (p && Date.now() - p.desde > ESPERA_CONFIRMACAO_MS) {
        this.pendente.set(null);
        this.erroComando.set('O ESP32 não confirmou o comando. Confira se o portão mexeu.');
      }
    }, 250);
  }

  /** Pede o estado por HTTPS enquanto a conexão em tempo real ainda está abrindo. */
  private async buscarEstado(u: User): Promise<void> {
    try {
      const token = await u.getIdToken();
      const r = await fetch(`${environment.firebase.databaseURL}/estado.json?auth=${token}`);
      if (!r.ok) return;
      const novo = (await r.json()) as EstadoEsp | null;
      if (novo?.visto && novo.visto > (this.estado()?.visto ?? 0) && this.usuario() === u) this.estado.set(novo);
    } catch {
      // sem rede: a conexão em tempo real tenta sozinha
    }
  }

  private escutarLogado(db: Database): void {
    this.escutasLogado.push(
      onValue(ref(db, 'estado'), (s) => {
        this.estado.set(s.val());
        guardarCache({ estado: s.val() });
      }),
      onValue(ref(db, 'config'), (s) => {
        this.config.set({ ...CONFIG_PADRAO, ...(s.val() ?? {}) });
        guardarCache({ config: this.config() });
      }),
      onValue(query(ref(db, 'historico'), orderByChild('ts'), limitToLast(50)), (s) => {
        const itens = lerHistorico(s);
        this.historico.set(itens);
        this.historicoCarregado.set(true);
        guardarCache({ historico: itens });
        const p = this.pendente();
        if (p && itens.some((i) => i.comandoId === p.id)) this.pendente.set(null);
      }),
    );
  }

  /** Registros de um mês inteiro (mes: 0 = janeiro), no fuso do aparelho. */
  escutarMes(ano: number, mes: number): void {
    if (!this.db || !this.usuario()) return;
    this.pararHistoricoMes?.();
    this.mesCarregado.set(false);
    this.mesItens.set([]);
    const inicio = new Date(ano, mes, 1).getTime();
    const fim = new Date(ano, mes + 1, 1).getTime() - 1;
    this.pararHistoricoMes = onValue(
      query(ref(this.db, 'historico'), orderByChild('ts'), startAt(inicio), endAt(fim)),
      (s) => {
        this.mesItens.set(lerHistorico(s));
        this.mesCarregado.set(true);
      },
      () => this.mesCarregado.set(true),
    );
  }

  escutarLogs(): void {
    if (!this.db || !this.usuario()) return;
    this.pararLogs?.();
    this.logsCarregados.set(false);
    this.pararLogs = onValue(
      ref(this.db, 'logs'),
      (s) => {
        const lista: EventoLog[] = [];
        s.forEach((filho) => {
          const v = filho.val() ?? {};
          lista.push({
            n: Number(v.n) || 0,
            ts: Number(v.ts) || 0,
            nivel: v.nivel === 'erro' || v.nivel === 'aviso' ? v.nivel : 'info',
            msg: String(v.msg ?? ''),
            up: Number(v.up) || 0,
          });
        });
        lista.sort((a, b) => b.n - a.n);
        this.logs.set(lista);
        this.logsCarregados.set(true);
      },
      () => this.logsCarregados.set(true),
    );
  }

  pararEscutaLogs(): void {
    this.pararLogs?.();
    this.pararLogs = undefined;
  }

  pararMes(): void {
    this.pararHistoricoMes?.();
    this.pararHistoricoMes = undefined;
  }

  private pararEscutas(): void {
    this.escutasLogado.forEach((parar) => parar());
    this.escutasLogado = [];
    this.pararMes();
    this.pararEscutaLogs();
    this.logs.set([]);
    this.mesItens.set([]);
    this.mesCarregado.set(false);
    this.estado.set(null);
    this.historico.set([]);
    this.historicoCarregado.set(false);
    this.pendente.set(null);
    this.erroComando.set(null);
  }

  private semAcesso(email: string): void {
    this.acesso.set(null);
    this.erroLogin.set(`O e-mail ${email} ainda não tem acesso ao portão. Peça para liberarem.`);
    void this.sair(false);
  }

  private mensagemErro(e: unknown): string {
    const codigo = (e as { code?: string })?.code ?? '';
    if (codigo === 'auth/network-request-failed') return 'Sem internet. Tente de novo.';
    if (codigo === 'auth/user-disabled') return 'Esta conta está desativada.';
    if (codigo === 'auth/unauthorized-domain') return 'Este endereço não está autorizado no Firebase.';
    return 'Não foi possível entrar com o Google. Tente de novo.';
  }

  /** App instalado na tela inicial (PWA): popup costuma falhar, usa redirecionamento. */
  private emModoApp(): boolean {
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  }

  /** Entra com a conta Google. */
  async entrar(): Promise<void> {
    if (!this.auth || this.entrando()) return;
    this.erroLogin.set(null);
    this.entrando.set(true);
    const provedor = new GoogleAuthProvider();
    provedor.setCustomParameters({ prompt: 'select_account' });
    try {
      if (this.emModoApp()) {
        localStorage.setItem(CHAVE_REDIRECT, '1');
        await signInWithRedirect(this.auth, provedor, browserPopupRedirectResolver);
        return; // a página sai e volta logada
      }
      await signInWithPopup(this.auth, provedor, browserPopupRedirectResolver);
    } catch (e: unknown) {
      const codigo = (e as { code?: string })?.code ?? '';
      if (codigo === 'auth/popup-blocked' || codigo === 'auth/operation-not-supported-in-this-environment') {
        localStorage.setItem(CHAVE_REDIRECT, '1');
        await signInWithRedirect(this.auth, provedor, browserPopupRedirectResolver);
        return;
      }
      if (codigo !== 'auth/popup-closed-by-user' && codigo !== 'auth/cancelled-popup-request') {
        this.erroLogin.set(this.mensagemErro(e));
      }
    } finally {
      this.entrando.set(false);
    }
  }

  /** limparErro = false mantém a mensagem de "sem acesso" na tela. */
  async sair(limparErro = true): Promise<void> {
    if (limparErro) this.erroLogin.set(null);
    localStorage.removeItem(CHAVE_CACHE);
    if (this.auth) await signOut(this.auth);
  }

  /** Grava um comando "acionar" (um pulso no BOT). */
  /** Madrugada (1h às 6h, horário de Brasília) pelo relógio do servidor: exige PIN. Igual às regras do banco. */
  readonly madrugada = computed(() => {
    const msNoDia = (((this.agoraServidor() - 3 * 3600000) % 86400000) + 86400000) % 86400000;
    return msNoDia >= 1 * 3600000 && msNoDia < 6 * 3600000;
  });

  /** De madrugada, precisa de PIN agora? (não pede nos 30 s depois de um pulso, para dar para parar/fechar) */
  readonly pinNecessario = computed(() => {
    if (!this.madrugada()) return false;
    const ultimo = this.estado()?.ultimoPulsoTs;
    return !(typeof ultimo === 'number' && this.agoraServidor() - ultimo < 25000);
  });

  /**
   * Grava um comando "acionar" (um pulso no BOT).
   * De madrugada precisa do PIN (as regras do banco conferem).
   * Devolve 'ok', 'pin' (falta PIN ou PIN errado) ou 'erro'.
   */
  async acionar(pin?: string): Promise<'ok' | 'pin' | 'erro'> {
    const u = this.usuario();
    const a = this.acesso();
    if (!this.db || !u || !a || this.pendente()) return 'erro';
    // O prefixo do id marca a origem (aparece no Histórico como "pelo site")
    const novo = ref(this.db, `comandos/site-${push(ref(this.db, 'comandos')).key}`);
    this.erroComando.set(null);
    this.pendente.set({ id: novo.key!, desde: Date.now(), tsServidor: Date.now() + this.offset() });
    const comando: Record<string, string | number> = { uid: u.uid, nome: a.nome, acao: 'acionar', ts: Date.now() + this.offset() };
    if (pin) comando['pin'] = pin;
    try {
      await this.enviarComando(novo.key!, comando, set(novo, comando));
      return 'ok';
    } catch {
      this.pendente.set(null);
      if (this.madrugada()) return 'pin';
      this.erroComando.set('O servidor recusou o comando. Confira a internet e tente de novo.');
      return 'erro';
    }
  }

  /**
   * Garante a entrega: se a conexão em tempo real não confirmar logo, grava o MESMO comando
   * (mesmo id) por HTTPS. Não aciona duas vezes: o banco não deixa sobrescrever e o ESP32
   * ignora id repetido. Só falha se os dois caminhos falharem.
   */
  private enviarComando(id: string, comando: object, tempoReal: Promise<void>): Promise<void> {
    let respondido = false;
    const marcar = () => (respondido = true);
    tempoReal.then(marcar, marcar);
    const porHttps = new Promise<void>((ok, falha) => {
      setTimeout(async () => {
        if (respondido) return falha(new Error('já respondido'));
        try {
          const token = await this.usuario()!.getIdToken();
          const url = `${environment.firebase.databaseURL}/comandos/${id}.json?auth=${token}`;
          const r = await fetch(url, { method: 'PUT', body: JSON.stringify(comando) });
          if (r.ok) ok();
          else falha(new Error(`HTTP ${r.status}`));
        } catch (e) {
          falha(e);
        }
      }, REENVIO_HTTPS_MS);
    });
    return Promise.any([tempoReal, porHttps]);
  }
}
