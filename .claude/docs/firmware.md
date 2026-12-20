# Firmware (plano)

## Sketch de teste (já pronto)
`firmware/portao_teste_wifi/portao_teste_wifi.ino`: só testa o Wi-Fi.
- LED da placa: **uma piscada curta a cada 2 s = conectado**; **pisca rápido o tempo todo = sem Wi-Fi**; apagado direto = travado/sem energia. Se o LED não piscar, trocar o pino `LED_PIN` (2, 5, 13...).
- Log em português com o **motivo de cada falha** (senha errada, rede não encontrada, perdeu o sinal...), sinal em dBm com mínimo e máximo, quedas, tentativas falhas, motivo do último reinício (inclui "queda de tensão (fonte fraca)").
- Scan inicial mostrando se a rede aparece e em qual canal (revela rede só de 5 GHz).
- Cria o Wi-Fi próprio `PortaoTeste` para ler o estado no celular sem notebook.
- Reforça a reconexão: depois de 20 s sem conectar, tenta de novo do zero.
- Compilado em 25/11/2026 (core 3.3.13), sem erros.

## Firmware final (pronto, compilado em 25/11/2026)
`firmware/portao/portao.ino`. Compilado com o core ESP32 3.3.13, Firebase Arduino Client (Mobizt) 4.4.17 e ArduinoJson 7.4.3, **sem erros nem avisos**. Ainda **não testado na placa**.

O que faz: escuta `/comandos` (stream + releitura a cada 30 s), valida (hora NTP, idade < 10 s, id não repetido, 2 s entre pulsos), dá o pulso de 500 ms no GPIO 26, grava `/historico` (`resultado`, `comandoId`) e apaga o comando; publica `/estado` (`visto`, `rssi`, `ip`) a cada 5 s; OTA com senha; reinicia sozinho após 10 min sem conseguir falar com o Firebase; relé desligado **antes** de virar saída.

### Como carregar
1. Copiar `firmware/portao/secrets.example.h` para `firmware/portao/secrets.h` e preencher Wi-Fi, `API_KEY`, e-mail/senha do usuário do ESP32 e uma senha de OTA. O `secrets.h` não vai para o git.
2. Arduino IDE → placa **ESP32 Dev Module** → **Ferramentas → Partition Scheme → "Minimal SPIFFS (1.9MB APP with OTA/190KB SPIFFS)"**. Obrigatório: no esquema padrão o programa ocupa 99% e não sobra espaço para mudanças.
3. Enviar pelo USB e abrir o Serial Monitor (115200).
4. **Teste de bancada (sem ligar na central):** digitar `p` + Enter → o relé deve estalar uma vez (meio segundo). `s` + Enter mostra Wi-Fi, hora e Firebase.
5. **Teste de energia:** tirar e voltar o USB algumas vezes: o relé **não pode** estalar sozinho. Se estalar ou ficar ligado direto, trocar `RELE_LIGA` para `HIGH` (e conferir o jumper/alimentação do módulo, ver `hardware.md`).
6. Pelo site, tocar no botão: o Serial mostra `[comando] ... ok` e `>>> PULSO`, e o Histórico do site mostra o comando.
7. Só então ligar o relé na central (COM→GND, NO→BOT, motor fora da tomada ao mexer nos bornes).
8. Depois de instalado: atualizar pelo Wi-Fi em **Ferramentas → Porta → portao-esp32** (pede a senha de OTA).

### Configurações no topo do código
- `RELE_LIGA` (LOW/HIGH), `PULSO_MS` (500), `INTERVALO_MIN_MS` (2000), `IDADE_MAX_MS` (10000).
- `SENSOR_PIN = 27` (reed instalado em 05/12/2026) e `config/sensorInstalado = true`.

## Log técnico e diagnóstico (firmware 1.1.0)
- **LED da placa desligado** (`LED_STATUS = false`; mude para `true` para o LED mostrar o estado).
- Eventos vão para o Serial e para **`/logs/{0..199}`** (anel com os últimos 200; `{ n, ts, nivel: info|aviso|erro, msg, up }`). Sem internet, até 40 eventos ficam na memória e são enviados quando voltar. O contador `n` fica na memória flash (sobrevive a reinício).
- O que é registrado: ligou + motivo do reinício (falta de luz, fonte fraca, travamento); quanto tempo ficou sem sinal antes de ligar; Wi-Fi conectou/caiu (motivo)/voltou (tempo fora); "ainda sem Wi-Fi" a cada 5 min; sinal fraco (< −80 dBm, a cada 30 min); hora sincronizada; conectou no Firebase; erros do Firebase (resumidos a cada 5 min); escuta de comandos caiu; cada comando **executado (PULSO dado)** ou **recusado (motivo)**; pulso de teste pelo USB; reinício pedido pelo próprio ESP32 (10 min sem Firebase, OTA).
- Com sensor reed: se o portão estava fechado e continua fechado 5 s depois do pulso → erro "pulso dado, mas o portão continuou fechado".
- `/estado` também traz: `fw`, `uptimeS`, `reinicio`, `quedasWifi`, `foraWifiS`, `pulsos`, `ultimoPulsoTs`, `errosFirebase`, `heap`, `ip`.
- No site: tocar no chip **"ESP32 online/offline"** → tela **Diagnóstico** (situação, ficha técnica, ajuda "o portão não abriu?" e o log com filtro "Avisos e erros").

## Rede própria do ESP32 (firmware 1.4.0; substituiu o "Wi-Fi de emergência" da 1.2.0)
- Rede **`Portao-ESP32`**, **oculta** e **sempre ligada**, senha = `OTA_PASSWORD` do `secrets.h`. No iPhone: Ajustes → Wi-Fi → **Outra…** → nome `Portao-ESP32`, segurança WPA2, a senha.
- Página **http://192.168.4.1**: botão **"Acionar portão"** (um pulso no BOT, respeita os 2 s entre toques) + estado + últimos 60 eventos.
- O botão **só funciona para quem está conectado na rede do ESP32** (pelo IP da casa a página abre, mas o acionamento é recusado). Serve para abrir **sem internet**.
- Acionamentos feitos assim entram no log e vão para o **Histórico** do site como **"Wi-Fi do ESP32"** quando a internet voltar (até 10 guardados).
- Limitação: o canal da rede própria acompanha o da rede em que o ESP32 está; quando ele troca de rede ou procura o roteador, o celular pode cair da `Portao-ESP32` por alguns segundos.

## Duas redes e releitura rápida (firmware 1.3.0)
- `secrets.h`: `WIFI_SSID`/`WIFI_PASSWORD` = **repetidor** (`-EXT`, principal), `WIFI_SSID2`/`WIFI_PASSWORD2` = **roteador** (reserva) e `WIFI_SSID3`/`WIFI_PASSWORD3` = **roteador do celular (4G)**, **último recurso** (1.4.0): só é usado se nenhuma rede da casa aparecer, e a cada 2 min o ESP32 confere se a casa voltou para sair do 4G.
- Ao ligar e a cada nova tentativa, o ESP32 faz um scan e entra na rede conhecida de **sinal mais forte**; se nenhuma aparecer, alterna entre elas.
- Conectado com sinal **< −75 dBm**: a cada 10 min confere se a outra rede está **≥ 10 dB melhor** e troca.
- Se a escuta de comandos cair, relê `/comandos` a cada **3 s** por 1 min (antes eram 30 s), para o toque não chegar "antigo".
- `/estado.rede` = nome da rede; o Diagnóstico mostra "(repetidor)" ou "(roteador da casa)". O log registra em qual rede conectou e as trocas.

## Resposta mais rápida (firmware 1.5.0 + site)
- O ESP32 usa o comando que **já chega pela escuta** (evento `put` em `/comandos/<id>`) e dá o pulso na hora, **sem reler o banco**. A releitura (30 s, ou 3 s com a escuta instável) fica de reserva.
- `/estado` a cada **10 s** (antes 5 s) e log enviado **1 evento por volta** do loop: menos tráfego disputando com o comando.
- Site: **não** anima antes da confirmação (decisão do Vinícius: mostrar só o que aconteceu). Enquanto espera, mostra "Enviado. Aguardando o portão…"; o estado muda quando o ESP32 grava o pulso no histórico. Offline só após 30 s sem sinal.

## Sensor reed de fechado (firmware 1.6.0)
- Reed entre **GPIO 27 e GND** (`INPUT_PULLUP`). **Ímã perto (sensor ativo) = FECHADO**; ímã afastado = **não fechado**. Filtro de 400 ms contra tremida (ferro e motor em volta).
- `/estado`: `sensorFechado` (true/false), `sensorTs` (quando mudou), `sensorTrocas` (quantas vezes mudou desde que ligou; número alto sem o portão mexer = sensor mal posicionado). Publica na hora que muda.
- Cada pulso `ok` no `/historico` leva `fechadoAntes` (sensor na hora do pulso): o site usa para se realinhar e não errar abrir/fechar quando alguém usa o controle remoto.
- Se o portão estava fechado e continua 5 s depois do pulso → erro no log ("confira fios BOT/GND, relé e central").
- Limitação: um único sensor só sabe "fechado" ou "não fechado". "Aberto" vs "parado no meio" continua pela estimativa. Fio solto no GPIO 27 lê como "não fechado".
- Diagnóstico do site e a página 192.168.4.1 mostram o sensor e a contagem de trocas.

## Atualização pelo Wi-Fi (OTA) caindo no meio (firmware 1.6.1)
- Sintoma (05/12/2026): o envio parava em 30–66% com `WinError 10054/10053`, com sinal bom (−57 dBm), sem VPN. Causa: o `ArduinoOTA` do núcleo 3.3.13 desiste se ficar **1 s** sem receber dados (`_ota_timeout = 1000`). Na 1.6.1 o tempo é de **20 s** (`ArduinoOTA.setTimeout(20000)`) e a escuta do Firebase é encerrada ao começar o envio.
- A **primeira** instalação da 1.6.1 precisa ser pelo **USB** (a versão em campo ainda tem o limite de 1 s). Depois dela, o envio pelo Wi-Fi deve passar.
- Firewall: liberar o Arduino IDE (rede privada) para o ESP32 conseguir conectar de volta no notebook.

## Abertura manual no Histórico (firmware 1.7.0)
- O sensor soltar (fechado → aberto) **sem pulso do ESP32 nos 15 s anteriores** grava em `/historico`: `{ nome: "Manual", acao: "manual", resultado: "manual", comandoId: "manual" }`.
- Contra tremida: precisa ter ficado fechado 3 s antes e continuar aberto 3 s depois. A leitura inicial (ao ligar) não conta.
- Sem internet, fica na memória (até 20, junto com os acionamentos pela rede própria) e é enviado depois. Perde-se se faltar energia antes do envio.
- Só registra **abertura**; fechamento manual não é registrado.

## Demora e "comando antigo" (08/12/2026, firmware 1.7.0)
- Visto no log da 1.6.1: ~600 erros `response payload read timed out` por dia (cada um trava ~5 s). Como o loop fazia várias gravações seguidas, o toque esperava 7 a 50 s e era recusado. O aviso "continuou fechado após 5 s" aparecia por o sensor ser lido tarde.
- 1.7.0: no máximo **uma conversa com o banco por volta** (escuta primeiro); apagar comando e log ficam para depois; sensor lido numa **tarefa separada**; histórico do comando em `/historico/{comandoId}` com até 3 novas tentativas.
- A causa dos timeouts em si **não foi determinada** (repetidor e sinal que cai a −84 dBm são suspeitos). Ainda não testado na placa.

## Ferramentas
Arduino IDE (placa "ESP32 Dev Module", Serial 115200). O PlatformIO também serve se o Vinícius preferir.

## Escuta que para de entregar (firmware 1.7.1, 08/12/2026)
- Visto na 1.7.0: nenhum pulso depois de reiniciar; os comandos só eram achados pela releitura de 30 s e recusados como "comando antigo" (14 a 71 s). A escuta não acusava erro. **Causa não determinada.**
- 1.7.1: releitura de `/comandos` a cada **4 s** e, se ela achar um comando que a escuta não entregou, a escuta é reaberta (fica no log). Testado na placa em 08/12: comandos chegando em 0,3 a 0,4 s.

## Escuta em tarefa própria (firmware 1.8.0, 08/12/2026)
- Visto na 1.7.1 (log de 13:00): cada "response payload read timed out" travava o loop por 5 s. Como a escuta era lida no loop, o toque de **parar** chegava 2 a 4,5 s atrasado ou 45 s depois ("comando antigo"); o histórico (que confirma o toque no site) atrasou até 71 s e o `/estado` parou, então o site mostrou **offline**.
- 1.8.0: a escuta roda numa **tarefa própria da biblioteca** (`setStreamCallback`), que decide e dá o pulso na hora, sem falar com o banco. Gravações ficam no loop, com o **histórico primeiro**. Uma trava (mutex recursivo) protege pulso, sensor, log e filas.
- O histórico grava `ts` = **hora do pulso** (antes era a hora da gravação) e o `fechadoAntes` daquele pulso.
- Releitura de `/comandos` a cada 6 s (3 s com a escuta instável). Compilado sem avisos; **ainda não testado na placa**.
- A causa dos timeouts em si continua **não determinada**.

## Cão de guarda (firmware 1.8.1, 20/12/2026)
- Visto na 1.8.0 (log e banco de 19–20/12): às 22:03:37 o ESP32 deu o pulso, publicou `/estado` 1 s depois, apagou o comando e **calou para sempre** (13+ h sem sinal, sem log de reinício). O `loop()` ficou preso; o reinício de "10 min sem Firebase" morava dentro do `loop()` e nunca rodou. Antes disso, 21:35–21:48: Firebase mudo com Wi-Fi forte (−51 dBm); ali o reinício por software funcionou. Causa exata do travamento **(a confirmar)**: suspeita de disputa entre a tarefa da escuta e o `loop()` na biblioteca/TLS.
- 1.8.1 não tenta adivinhar a causa: garante que **nenhum travamento dure**.
  - Tarefa `guarda` (independente do loop e da biblioteca): reinicia se o loop ficar **40 s** sem dar sinal, se alguém esperar a trava **8 s** (a trava agora tem tempo limite, nunca espera para sempre) ou se o Firebase ficar mudo **4 min** com o Wi-Fi conectado (conta só depois que o Wi-Fi volta).
  - Watchdog de hardware (`esp_task_wdt`, 90 s) no loop, como reserva. Durante OTA o loop avisa o andamento; `onError` do OTA volta a aceitar comandos (antes ficava ignorando comandos para sempre se o envio falhasse).
  - Etapas gravadas na RTC_NOINIT (sobrevivem a reinício, não a falta de luz): depois do reinício o log traz "Antes de reiniciar: loop em '...', escuta em '...'" e o motivo ("loop parado há Ns na etapa ..."). É o que mostra **onde** travou.
- Efeito colateral: se a internet da casa cair com o Wi-Fi ligado, o ESP32 reinicia a cada ~4 min (e a rede `Portao-ESP32` some ~1 min a cada vez).
