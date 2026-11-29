import { Component, input } from '@angular/core';

/** Página do próprio ESP32 (rede oculta "Portao-ESP32"). Funciona sem internet. */
export const URL_CONTROLE_LOCAL = 'http://192.168.4.1';

/**
 * Acesso ao controle local do ESP32.
 * - modo "aviso": cartão grande quando o celular está sem internet.
 * - modo "atalho": link discreto (tela do portão e Diagnóstico).
 */
@Component({
  selector: 'app-controle-local',
  template: `
    @if (modo() === 'aviso') {
      <section class="local-aviso" role="status">
        <div class="local-topo">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
               stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 8.5a15 15 0 0 1 20 0M5.5 12a10 10 0 0 1 13 0M9 15.5a5 5 0 0 1 6 0M12 19h.01M3 3l18 18" />
          </svg>
          <h2 class="local-titulo">Sem internet</h2>
        </div>
        <p class="local-texto">
          Dá para abrir mesmo assim: conecte o celular na rede <strong>Portao-ESP32</strong> (oculta) e toque abaixo.
        </p>
        <a class="local-botao" [href]="url" target="_blank" rel="noopener">Abrir controle local</a>
        <details class="local-passos">
          <summary>Como conectar na rede oculta</summary>
          <ol>
            <li>Ajustes → Wi-Fi → <strong>Outra…</strong></li>
            <li>Nome: <strong>Portao-ESP32</strong> · Segurança: WPA2</li>
            <li>Senha: a senha de OTA do ESP32</li>
            <li>Ignore o aviso "Sem conexão à Internet" e toque em <strong>Abrir controle local</strong>.</li>
          </ol>
        </details>
      </section>
    } @else {
      <a class="local-atalho" [href]="url" target="_blank" rel="noopener">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
             stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01" />
        </svg>
        <span>
          <span class="local-atalho-titulo">Controle local (rede do ESP32)</span>
          <span class="local-atalho-sub">Sem internet: conecte na rede Portao-ESP32 e abra 192.168.4.1</span>
        </span>
      </a>
    }
  `,
})
export class ControleLocal {
  readonly modo = input<'aviso' | 'atalho'>('atalho');
  protected readonly url = URL_CONTROLE_LOCAL;
}
