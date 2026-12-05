# Mudanças em plataformas

Anotar aqui o estado ANTERIOR (com ids) antes de qualquer alteração no Firebase, para poder reverter.

## 25/11/2026: troca do login perfil + PIN por login com Google

### Estado ANTERIOR (para reverter)
- **Regras do RTDB:** as de `firebase/database.rules.json` no commit `8db493a` (com `/perfis` de leitura pública), com `UID_ESP32` trocado pelo UID real do ESP32 **(a confirmar no console)**.
- **Authentication:** provedor **E-mail/senha** ativo; **criação de contas desligada** (Configurações → Ações do usuário). Usuários:
  - `Ku6wtAkAeqMxk59RaWYFkjhMG9k2`: Vinícius (e-mail/senha, PIN como senha)
  - `T7kcYLtTk8gcKW0MRCBcm1OcVP02`: Fia (e-mail/senha, PIN como senha)
  - `go4gdu12mLhwfm6LmPXeY3d9Zuy1`: Amauri (e-mail/senha, PIN como senha)
  - ESP32: `esp32@portao.local` (UID **a confirmar** no console; é o mesmo das regras).
- **Dados:** `/perfis/{uid}` = `{ nome, email }` dos 3 usuários acima; `/config` = `{ sensorInstalado: false, tempoCursoMs: 15000 }`.
- **Site:** `authDomain` = `iot-motor-garagem.firebaseapp.com`.

### Mudança
- Ativar provedor **Google**; **religar** a criação de contas (senão contas Google novas não entram). Quem pode abrir é decidido pela lista `/permitidos`.
- Importar `/permitidos` (arquivo local `permitidos.json`, fora do git) e publicar as novas regras (trocar `UID_ESP32` de novo).
- Adicionar `iot-motor-garagem.vercel.app` em Authentication → Configurações → Domínios autorizados, e o redirect URI do Google (ver `app-e-firebase.md`).
- Depois de testado: apagar `/perfis` e os 3 usuários e-mail/senha acima. **Manter** o usuário do ESP32 e o provedor E-mail/senha (o ESP32 usa).

### Estado REAL encontrado no console (25/11/2026, antes das alterações pelo Claude)
Diferente do anotado acima (aquilo era o planejado). Conta Google dona do projeto: a 2ª conta do Chrome (`/u/1/`).
- **Authentication:** nenhum usuário. Provedores: **E-mail/senha desativado**, **Google ativado**. (Os UIDs listados acima não existem mais.)
- **Dados (raiz do RTDB):** só 3 nós soltos na raiz (chaves = e-mails Google de Amauri, Fia e Vinícius, com `,` no lugar de `.`), de um import feito na raiz; cada um `{ nome }`. Não havia `/perfis` nem `/config`.
- **Regras publicadas:** a 1ª versão (commit `2d7cf92`: `/perfis` com leitura pública, `config`/`estado` com `auth != null`), com o texto literal `UID_ESP32` (nunca trocado).

### Alterações feitas pelo Claude (25/11/2026)
- **Regras do RTDB:** publicada a versão do commit `17ad388` (`/permitidos`, só login Google). `UID_ESP32` continua literal: o usuário do ESP32 ainda não existe. Conferido: sem login, `/perfis`, `/permitidos` e `/config` dão "Permission denied".
- **Google Cloud → cliente OAuth "Web client (auto created by Google Service)":** antes tinha origens `http://localhost`, `http://localhost:5000`, `https://iot-motor-garagem.firebaseapp.com` e redirect só `https://iot-motor-garagem.firebaseapp.com/__/auth/handler`. **Adicionados** a origem `https://iot-motor-garagem.vercel.app` e o redirect `https://iot-motor-garagem.vercel.app/__/auth/handler`.
- **Sem mudança (já estavam certos):** provedor Google ativado; criação de contas ligada; domínio `iot-motor-garagem.vercel.app` autorizado.
- **Feito pelo Vinícius:** importou `banco-inicial.json` (`/permitidos` + `/config`); login com Google testado e funcionando (25/11/2026).
- **Feito pelo Vinícius:** ativou E-mail/senha e criou `esp32@portao.local` (UID `VH2QhwXbGwhya40QFhiY58C6iEV2`).
- **Claude:** republicou as regras trocando só `UID_ESP32` por esse UID (6 lugares). O arquivo do repositório já tem o UID real.

## 25/11/2026: tempo de curso do portão
- `/config/tempoCursoMs`: **antes 15000**, agora **9000** (o portão leva 9 s para abrir ou fechar). Alterado pelo Claude no console.

## 25/11/2026: log técnico do ESP32 (`/logs`)
- **Antes:** regras do commit `a07d014` (sem o nó `/logs`).
- **Mudança:** regra nova `/logs` (leitura: quem está em `/permitidos` com login Google; escrita: só o UID do ESP32), `.indexOn: ["n"]`. Resto igual.

## 25/11/2026: nova pessoa liberada
- **Antes:** `/permitidos` com 3 pessoas (Vinícius, Fia, Amauri).
- **Mudança:** adicionada **Swellen** (e-mail Google dela, a pedido do Vinícius). Para reverter: apagar a chave dela em `/permitidos`.

## 29/11/2026: PIN de madrugada (1h às 6h)
- **Antes:** regras do commit `46a0a2b` (com `/logs`, sem `/segredos`); nó `/segredos` não existia.
- **Mudança:** criado `/segredos/pinMadrugada` (texto; **valor não anotado aqui**: está só no banco e com o Vinícius). Nó `/segredos` com `.read: false` e `.write: false` (só as regras e o console enxergam).
- Regras: `/comandos/$id` exige `pin` igual a `/segredos/pinMadrugada` quando a hora de Brasília (UTC−3) está entre 01:00 e 06:00, **exceto** nos 30 s depois de um pulso (`/estado/ultimoPulsoTs`), para dar para parar/fechar. Campo `pin` aceito no comando.
- Para reverter: publicar as regras do commit `46a0a2b` e apagar `/segredos`.

## 29/11/2026: atalhos (Siri / widget) com chave por pessoa
- **Antes:** regras do commit `8263e04` (com `/segredos`; `historico` com `.indexOn: ["ts"]`); nó `/atalhos` não existia.
- **Mudança nas regras:** `/atalhos` com `.read: false` e `.write: false`; `historico.indexOn` = `["ts", "comandoId"]`.
- **Dados:** `/atalhos/{sha256 da chave}` = nome (Vinícius, Swellen, Amauri, Fia). Só o hash fica no banco; as chaves estão no arquivo local `atalhos-chaves.txt` (fora do git). Para cancelar alguém: apagar a linha dela em `/atalhos`.
- **Vercel:** função `web/api/acionar.mjs` + variável `FIREBASE_SERVICE_ACCOUNT` (conta de serviço do Firebase, criada pelo Vinícius; o JSON não vai para o git).
- Para reverter: apagar `/atalhos`, publicar as regras do commit `8263e04`, remover a variável e a função.

## 05/12/2026: sensor reed instalado (GPIO 27)
- `/config/sensorInstalado`: **antes `false`**, agora **`true`** (alterado pelo Claude no console, tipo booleano). Para reverter: voltar para `false` (o site também considera instalado quando o ESP32 manda `/estado/sensorFechado`).
- Regras **sem mudança**. Novos campos (sem regra nova): `/estado/sensorFechado`, `sensorTs`, `sensorTrocas` e `fechadoAntes` em cada pulso `ok` do `/historico`.
