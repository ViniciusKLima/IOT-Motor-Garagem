import { Component, computed, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { ControleLocal } from './controle-local';
import { Diagnostico } from './diagnostico';
import { Entrar } from './entrar';
import { Historico } from './historico';
import { Portao } from './portao';
import { PortaoService } from './portao.service';

@Component({
  selector: 'app-root',
  imports: [Entrar, Portao, Historico, Diagnostico, ControleLocal],
  host: { '(document:keydown.escape)': 'menu.set(false)' },
  template: `
    @if (carregandoApp()) {
      <div class="abertura" role="status">
        <div class="abertura-portao" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
        <p>Abrindo o portão da garagem…</p>
      </div>
    } @else {
      <div class="tela">
        <header class="cabecalho">
          <div class="marca">
            <img src="icons/icon.svg" alt="" width="40" height="40" />
            <h1>Garagem</h1>
          </div>

          @if (srv.liberado()) {
            <nav class="navegacao" aria-label="Navegação">
              <button type="button" [class.ativa]="aba() === 'portao'" (click)="ir('portao')"
                      [attr.aria-current]="aba() === 'portao' ? 'page' : null">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M3 21V9l9-5 9 5v12M7 21v-8h10v8M7 17h10" />
                </svg>
                <span>Portão</span>
              </button>
              <button type="button" [class.ativa]="aba() === 'historico'" (click)="ir('historico')"
                      [attr.aria-current]="aba() === 'historico' ? 'page' : null">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" />
                </svg>
                <span>Histórico</span>
              </button>
              <button type="button" [class.ativa]="aba() === 'diagnostico'" (click)="ir('diagnostico')"
                      [attr.aria-current]="aba() === 'diagnostico' ? 'page' : null">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M3 12h4l3-8 4 16 3-8h4" />
                </svg>
                <span>Sistema</span>
              </button>
            </nav>

            <div class="cabecalho-direita">
              <button type="button" class="pilula" (click)="ir('diagnostico')"
                      [attr.aria-label]="chip().texto + '. Abrir diagnóstico'">
                <span class="bolinha" [style.background]="chip().cor"></span>
                <span>{{ chip().texto }}</span>
              </button>
              <button type="button" class="avatar" (click)="menu.set(!menu())" [attr.aria-expanded]="menu()"
                      [attr.aria-label]="'Conta de ' + srv.acesso()?.nome">
                {{ inicial() }}
              </button>
              @if (menu()) {
                <div class="menu-fundo" (click)="menu.set(false)"></div>
                <div class="menu-conta">
                  <span>Entrou como <strong>{{ srv.acesso()?.nome }}</strong></span>
                  <button type="button" (click)="sair()">Sair desta conta</button>
                </div>
              }
            </div>
          }
        </header>

        @if (srv.semInternet()) {
          <app-controle-local modo="aviso" />
        }

        @if (!srv.configurado) {
          <main class="aviso-config">
            <h2 class="titulo-secao">Falta configurar</h2>
            <p>Cole o <code>firebaseConfig</code> do seu projeto em
              <code>web/src/environments/environment.ts</code> e publique de novo.</p>
          </main>
        } @else if (!srv.liberado()) {
          <app-entrar />
        } @else if (aba() === 'portao') {
          <app-portao (verHistorico)="ir('historico')" />
        } @else if (aba() === 'historico') {
          <app-historico />
        } @else {
          <app-diagnostico />
        }
      </div>
    }
  `,
})
export class App {
  protected readonly srv = inject(PortaoService);
  protected readonly aba = signal<'portao' | 'historico' | 'diagnostico'>('portao');
  protected readonly menu = signal(false);

  constructor() {
    // App instalado (PWA): quando sai versão nova do site, recarrega sozinho
    // (sem esperar a pessoa fechar e abrir de novo). Não recarrega no meio de um comando.
    const sw = inject(SwUpdate);
    if (!sw.isEnabled) return;
    sw.versionUpdates.subscribe((ev) => {
      if (ev.type === 'VERSION_READY' && !this.srv.pendente()) document.location.reload();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void sw.checkForUpdate().catch(() => undefined);
    });
  }

  /** Ainda descobrindo quem está logado. */
  protected readonly carregandoApp = computed(
    () => this.srv.configurado && (this.srv.usuario() === undefined || (!!this.srv.usuario() && this.srv.acesso() === undefined)),
  );

  protected readonly inicial = computed(() => this.srv.acesso()?.nome.charAt(0).toUpperCase() ?? '');

  protected ir(aba: 'portao' | 'historico' | 'diagnostico'): void {
    this.menu.set(false);
    this.aba.set(aba);
    window.scrollTo(0, 0);
  }

  protected sair(): void {
    this.menu.set(false);
    this.aba.set('portao');
    void this.srv.sair();
  }

  protected readonly chip = computed(() => {
    if (this.srv.semInternet()) return { cor: '#9AA6B2', texto: 'Sem internet' };
    if (this.srv.espOnline()) return { cor: '#5EE0A0', texto: 'Online' };
    if (this.srv.conectando()) return { cor: '#FFC24D', texto: 'Conectando' };
    return { cor: '#FF8A7A', texto: 'Offline' };
  });
}
