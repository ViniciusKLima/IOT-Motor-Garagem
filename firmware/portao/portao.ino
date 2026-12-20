/*
  ======================================================
  PORTÃO DA GARAGEM - FIRMWARE DO ESP32
  ======================================================
  O que ele faz:
  - Escuta /comandos no Firebase (o site grava { uid, nome, acao, ts }).
  - Valida cada comando: hora certa (NTP), idade < 10 s, não repetido,
    intervalo mínimo de 2 s entre pulsos.
  - Dá um PULSO de 500 ms no relé (GPIO 26) = apertar a botoeira (BOT)
    da central Rossi. A central alterna abrir / parar / fechar.
  - Grava o resultado em /historico e apaga o comando.
  - SENSOR REED no GPIO 27 (ímã perto = FECHADO): publica /estado/sensorFechado
    na hora que muda e grava "fechadoAntes" em cada pulso do /historico.
  - Publica /estado a cada 5 s: é o "ESP32 online" do site, com dados
    técnicos (sinal, tempo ligado, motivo do reinício, quedas de Wi-Fi...).
  - LOG TÉCNICO em /logs (últimos 200 eventos): ligou, reiniciou e por quê,
    Wi-Fi caiu/voltou, erros do Firebase, comandos recebidos/recusados,
    pulsos. Sem internet, guarda na memória e envia quando voltar.
    O site mostra em: toque no chip "ESP32 online" → Diagnóstico.
  - Atualização pelo Wi-Fi (OTA) com senha.

  - WI-FI DE EMERGÊNCIA: se ficar 1 min sem internet, cria a rede
    "Portao-ESP32" (senha = OTA_PASSWORD do secrets.h). No celular, conecte
    nela e abra http://192.168.4.1 para ver o estado e o log (só leitura).
    Desliga sozinho depois de 5 min funcionando. Com internet, a mesma
    página abre no IP da casa (aparece no Diagnóstico do site).

  Placa: "ESP32 Dev Module", Partition Scheme "Minimal SPIFFS (1.9MB APP
  with OTA)". Serial Monitor: 115200.
  Bibliotecas: "Firebase Arduino Client Library for ESP8266 and ESP32"
  (Mobizt, 4.4.x) e "ArduinoJson" (7.x).

  TESTE PELO CABO: no Serial Monitor, digite  p  + Enter para dar
  um pulso no relé, e  s  + Enter para ver o estado.

  Contrato com o site: .claude/docs/app-e-firebase.md
  ======================================================
*/

#include <WiFi.h>
#include <ArduinoOTA.h>
#include <WebServer.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <Firebase_ESP_Client.h>
#include "addons/TokenHelper.h"
#include <time.h>
#include <sys/time.h>
#include <stdarg.h>
#include <esp_system.h>
#include <esp_task_wdt.h>

#include "secrets.h"  // WIFI_SSID, WIFI_PASSWORD, (WIFI_SSID2, WIFI_PASSWORD2), API_KEY, DATABASE_URL, ESP_EMAIL, ESP_PASSWORD, OTA_PASSWORD

const char* FW_VERSAO = "1.8.1";

// ======================================================
// CONFIGURAÇÃO (confira com o seu hardware)
// ======================================================

// Relé que fecha BOT com GND na central
const int RELE_PIN = 26;

// Nível que LIGA o relé (testado: ativo-BAIXO).
// TESTE: tire e volte a energia; o portão NÃO pode mexer.
const int RELE_LIGA = LOW;
const int RELE_DESLIGA = (RELE_LIGA == LOW) ? HIGH : LOW;

const unsigned long PULSO_MS = 500;          // como apertar o botão
const unsigned long INTERVALO_MIN_MS = 2000; // entre dois pulsos
const long long IDADE_MAX_MS = 10000;        // comando mais velho que isso é recusado
const long long FUTURO_MAX_MS = 5000;        // tolerância de relógio para o futuro

// Sensor reed (instalado em 05/12/2026). Deixe -1 se for tirado.
// Ligação: reed entre o pino e o GND (usa INPUT_PULLUP, sem resistor).
// Ímã perto (sensor ATIVO) = portão FECHADO; ímã afastado = NÃO fechado.
const int SENSOR_PIN = 27;
// Tempo estável antes de aceitar a mudança (filtra tremida/ruído de ferro e motor).
const unsigned long SENSOR_DEBOUNCE_MS = 400;
// Com sensor: se o portão estava fechado e continuar fechado tanto tempo
// depois do pulso, registra "pulso dado mas o portão não saiu do lugar".
const unsigned long SENSOR_CONFIRMA_MS = 5000;

// LED da placa: desligado (pedido do Vinícius). Mude para true se quiser
// o LED mostrando o estado (rápido = sem Wi-Fi; 1 s = conectando; curto a cada 2 s = ok).
const bool LED_STATUS = false;
#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif
const int LED_PIN = LED_BUILTIN;

// Tempos
const unsigned long ESTADO_INTERVALO_MS = 10000;   // "estou vivo" no banco (o site considera offline após 30 s)
const unsigned long CHECAGEM_INTERVALO_MS = 6000;  // relê /comandos mesmo sem aviso da escuta (reserva)
const unsigned long WIFI_RETRY_MS = 20000;         // força nova tentativa de Wi-Fi
const unsigned long SEM_FIREBASE_REINICIA_MS = 10UL * 60UL * 1000UL; // 10 min sem sucesso = reinicia
// Cão de guarda (1.8.1): tarefa própria, independente do loop e da biblioteca do Firebase
const unsigned long LOOP_PARADO_REINICIA_MS = 40UL * 1000UL;        // loop sem dar sinal de vida = reinicia
const unsigned long FIREBASE_MUDO_REINICIA_MS = 4UL * 60UL * 1000UL; // Wi-Fi ok mas Firebase mudo = reinicia
const uint32_t TWDT_MS = 90UL * 1000UL;                              // watchdog de hardware (reserva do reserva)
const unsigned long TRAVA_ESPERA_MS = 8000;                          // esperar a trava mais que isso = travou
const unsigned long LOG_REPETIDO_MS = 5UL * 60UL * 1000UL;  // não repetir o mesmo aviso antes disso
const int SINAL_FRACO_DBM = -80;
// Com sinal abaixo disso, a cada 10 min confere se a outra rede conhecida está bem melhor
const int SINAL_TROCA_DBM = -75;
const int TROCA_GANHO_DBM = 10;  // só troca se a outra rede estiver pelo menos 10 dB melhor
const unsigned long TROCA_INTERVALO_MS = 10UL * 60UL * 1000UL;
// Se a escuta de comandos cair, relê /comandos a cada 3 s (por 1 min) para não perder toques
const unsigned long CHECAGEM_RAPIDA_MS = 3000;

// Wi-Fi de emergência (página de log no próprio ESP32)
const char* AP_SSID = "Portao-ESP32";  // rede própria, OCULTA e sempre ligada; senha: OTA_PASSWORD (secrets.h)

// ======================================================
// ESTADO
// ======================================================

FirebaseData fbdo;    // leituras e escritas
FirebaseData stream;  // escuta /comandos
FirebaseAuth auth;
FirebaseConfig config;
Preferences prefs;    // memória que sobrevive ao reinício (contador do log, motivo do reinício)

bool firebaseIniciado = false;
bool firebaseConectouUmaVez = false;
bool streamIniciado = false;
volatile bool precisaChecar = true;  // a tarefa da escuta também marca
bool ntpIniciado = false;
bool horaLogada = false;
bool lacunaVerificada = false;  // já conferiu quanto tempo ficou sem sinal antes de ligar

unsigned long ultimoPulso = 0;
bool jaPulsou = false;
long long ultimoPulsoEpochMs = 0;
int pulsos = 0;
unsigned long ultimoEstado = 0;
unsigned long ultimaChecagem = 0;
unsigned long ultimaTentativaWifi = 0;
volatile unsigned long ultimoSucessoFirebase = 0;
volatile bool otaEmCurso = false;
volatile unsigned long otaInicioMs = 0;

// A escuta de comandos roda numa tarefa própria; esta trava protege o que as duas tarefas
// mexem (pulso, sensor, log, filas). É recursiva: quem já tem a trava pode pegar de novo.
// Histórico dos comandos: a decisão (e o pulso) acontece na tarefa da escuta; a gravação
// no banco fica para o loop. Cada item guarda tudo do instante do pulso.
struct HistPend {
  String id;
  String nome;
  String resultado;
  long long ts;       // hora real do pulso / da recusa (0 = sem hora: usa a do servidor)
  bool temSensor;
  bool fechadoAntes;
  uint8_t falhas;
};
SemaphoreHandle_t trava = nullptr;
// Etapas gravadas na RTC_NOINIT (sobrevivem a reinício por software/watchdog/panic, não a falta de luz).
// Depois de um reinício, o log diz em que etapa cada tarefa estava: é o que faltou para achar o travamento.
#define RTC_MAGICO 0x5A17C0DEu
RTC_NOINIT_ATTR uint32_t rtcMagico;
RTC_NOINIT_ATTR volatile uint8_t etapaLoop;    // 0 = fora, ver nomeEtapaLoop()
RTC_NOINIT_ATTR volatile uint8_t etapaEscuta;  // 0 = parada
volatile unsigned long batimentoLoop = 0;      // o loop atualiza a cada volta
volatile bool travaPresa = false;              // alguém esperou a trava além do limite
volatile unsigned long travaPresaMs = 0;

const char* nomeEtapaLoop(uint8_t e) {
  switch (e) {
    case 1:  return "sensor/serial";
    case 2:  return "wifi";
    case 3:  return "rede propria (AP)";
    case 4:  return "OTA";
    case 5:  return "firebase: preparo";
    case 6:  return "firebase: gravar historico";
    case 7:  return "firebase: publicar estado";
    case 8:  return "firebase: ler comandos";
    case 9:  return "firebase: apagar comando";
    case 10: return "firebase: acionamento local";
    case 11: return "firebase: gravar log";
    case 12: return "firebase: iniciar escuta";
    default: return "fora do loop";
  }
}
const char* nomeEtapaEscuta(uint8_t e) {
  switch (e) {
    case 1:  return "recebeu evento";
    case 2:  return "decidindo comando";
    case 3:  return "dando o pulso";
    case 4:  return "gravando na fila";
    default: return "parada";
  }
}

struct Travado {
  bool tem = false;
  Travado() {
    if (!trava) return;
    tem = xSemaphoreTakeRecursive(trava, pdMS_TO_TICKS(TRAVA_ESPERA_MS)) == pdTRUE;
    if (!tem) {  // nunca esperar para sempre: segue sem a trava e avisa o cão de guarda
      travaPresa = true;
      travaPresaMs = millis();
    }
  }
  ~Travado() { if (tem) xSemaphoreGiveRecursive(trava); }
};

// Wi-Fi (as flags vêm do evento, que roda em outra tarefa; o log é feito no loop)
volatile bool evWifiConectou = false;
volatile bool evWifiCaiu = false;
volatile int evWifiMotivo = 0;
bool wifiConectadoAntes = false;
unsigned long wifiConectadoDesde = 0;
unsigned long wifiForaDesde = 0;
unsigned long wifiForaTotalMs = 0;
int wifiQuedas = 0;
int wifiUltimoMotivo = 0;
unsigned long ultimoAvisoSemWifi = 0;
unsigned long ultimoAvisoSinalFraco = 0;

// Erros do Firebase (contados; o log é resumido para não lotar)
int errosFirebase = 0;
int errosDesdeUltimoLog = 0;
unsigned long ultimoLogErroFirebase = 0;
unsigned long ultimoLogStream = 0;
unsigned long ultimaFalhaStream = 0;  // para a releitura rápida de /comandos

// ---------- redes Wi-Fi conhecidas (secrets.h) ----------
struct Rede {
  const char* ssid;
  const char* senha;
  bool ultimoRecurso;  // true = só usa se nenhuma rede da casa aparecer (ex.: 4G do celular)
};
const Rede REDES[] = {
  {WIFI_SSID, WIFI_PASSWORD, false},
#ifdef WIFI_SSID2
  {WIFI_SSID2, WIFI_PASSWORD2, false},
#endif
#ifdef WIFI_SSID3
  {WIFI_SSID3, WIFI_PASSWORD3, true},
#endif
};
const int QTD_REDES = sizeof(REDES) / sizeof(REDES[0]);
int redeAtual = 0;
int tentativaRede = 0;
unsigned long ultimaConferenciaTroca = 0;

// ids já processados (evita executar duas vezes se o apagar falhar)
const int IDS_MAX = 16;
String idsFeitos[IDS_MAX];
int idsPos = 0;

// sensor (com debounce)
bool sensorFechado = false;
bool sensorLido = false;
// O sensor é lido numa tarefa própria: o loop pode ficar segundos preso numa conversa com o
// Firebase, e sem isso a mudança do portão era vista (e datada) tarde.
struct MudancaSensor {
  bool fechado;
  unsigned long ms;
};
QueueHandle_t filaSensor = nullptr;
bool sensorMudou = false;
bool conferirSensorAposPulso = false;
long long sensorTsEpoch = 0;          // quando mudou (hora real, se houver NTP)
unsigned long sensorTrocas = 0;       // quantas vezes mudou desde que ligou (muitas = sensor mal posicionado)
bool pulsoFechadoAntes = false;       // sensor no instante do último pulso (vai no histórico)
bool pulsoTemSensor = false;

// abertura manual = o sensor soltou sem o ESP32 ter dado pulso (controle remoto, botão, na mão)
const unsigned long MANUAL_APOS_PULSO_MS = 15000;  // soltou até 15 s depois de um pulso = foi o comando
const unsigned long MANUAL_CONFIRMA_MS = 3000;     // precisa ficar aberto (e antes, fechado) 3 s: ignora tremida
bool manualSuspeita = false;
unsigned long manualDesde = 0;
unsigned long fechadoDesde = 0;

// ======================================================
// HORA (NTP)
// ======================================================

bool horaValida() {
  return time(nullptr) > 1700000000;  // depois de nov/2023 = sincronizou
}

long long agoraMs() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  return (long long)tv.tv_sec * 1000LL + tv.tv_usec / 1000;
}

String duracao(unsigned long ms) {
  unsigned long s = ms / 1000;
  char b[32];
  if (s < 60) snprintf(b, sizeof(b), "%lus", s);
  else if (s < 3600) snprintf(b, sizeof(b), "%lumin %lus", s / 60, s % 60);
  else if (s < 86400) snprintf(b, sizeof(b), "%luh %lumin", s / 3600, (s / 60) % 60);
  else snprintf(b, sizeof(b), "%lud %luh", s / 86400, (s / 3600) % 24);
  return String(b);
}

// ======================================================
// LOG TÉCNICO
// Cada evento vai para o Serial e para uma fila na memória (40 eventos).
// Quando há Firebase, a fila é enviada para /logs/{0..199} (anel: o 201º
// sobrescreve o 1º). Campos: n (sequência), ts (hora), nivel, msg, up.
// ======================================================

enum NivelLog { INFO, AVISO, ERRO };

const char* nomeNivel(int n) {
  return n == ERRO ? "erro" : (n == AVISO ? "aviso" : "info");
}

struct Evento {
  unsigned long ms;
  long long epochMs;  // 0 = ainda sem hora certa (calculada no envio)
  uint8_t nivel;
  char msg[120];
};

const int EVENTOS_MAX = 40;
const uint32_t LOGS_SLOTS = 200;
Evento eventos[EVENTOS_MAX];
int evIni = 0;
int evQtd = 0;
int eventosPerdidos = 0;
uint32_t logSeq = 0;

// Cópia dos últimos eventos para a página do Wi-Fi de emergência
const int LOCAL_MAX = 60;
char logLocal[LOCAL_MAX][160];
int localPos = 0;
int localQtd = 0;

String carimbo() {
  if (horaValida()) {
    time_t t = time(nullptr) - 3 * 3600;  // horário de Brasília (UTC-3)
    struct tm tmv;
    gmtime_r(&t, &tmv);
    char b[24];
    strftime(b, sizeof(b), "%d/%m %H:%M:%S", &tmv);
    return String(b);
  }
  return "ligado ha " + duracao(millis());
}

void logar(int nivel, const char* fmt, ...) {
  Travado t;
  char msg[120];
  va_list args;
  va_start(args, fmt);
  vsnprintf(msg, sizeof(msg), fmt, args);
  va_end(args);
  Serial.printf("[%s] %s\n", nomeNivel(nivel), msg);
  snprintf(logLocal[localPos], sizeof(logLocal[0]), "%s|%s|%s", carimbo().c_str(), nomeNivel(nivel), msg);
  localPos = (localPos + 1) % LOCAL_MAX;
  if (localQtd < LOCAL_MAX) localQtd++;

  if (evQtd == EVENTOS_MAX) {  // fila cheia: descarta o mais antigo
    evIni = (evIni + 1) % EVENTOS_MAX;
    evQtd--;
    eventosPerdidos++;
  }
  Evento& e = eventos[(evIni + evQtd) % EVENTOS_MAX];
  e.ms = millis();
  e.epochMs = horaValida() ? agoraMs() : 0;
  e.nivel = nivel;
  strlcpy(e.msg, msg, sizeof(e.msg));
  evQtd++;
}

void enviarLogs() {
  Evento e;
  {
    Travado t;
    if (eventosPerdidos > 0) {
      int p = eventosPerdidos;
      eventosPerdidos = 0;
      logar(AVISO, "%d eventos antigos do log foram descartados (muito tempo sem internet)", p);
    }
    if (evQtd == 0) return;
    e = eventos[evIni];
  }
  long long ts = e.epochMs ? e.epochMs : agoraMs() - (long long)(millis() - e.ms);
  JsonDocument d;
  d["n"] = logSeq;
  d["ts"] = ts;
  d["nivel"] = nomeNivel(e.nivel);
  d["msg"] = e.msg;
  d["up"] = e.ms / 1000;
  String s;
  serializeJson(d, s);
  FirebaseJson j;
  j.setJsonData(s);
  String caminho = "/logs/" + String(logSeq % LOGS_SLOTS);
  if (!Firebase.RTDB.setJSON(&fbdo, caminho.c_str(), &j)) {
    Serial.printf("[log] nao enviou: %s\n", fbdo.errorReason().c_str());
    return;  // tenta de novo na próxima volta
  }
  logSeq++;
  prefs.putUInt("logSeq", logSeq);
  Travado t;
  // tira da fila só se ainda for o mesmo evento (com a fila cheia o mais antigo é descartado)
  if (evQtd > 0 && eventos[evIni].ms == e.ms && strcmp(eventos[evIni].msg, e.msg) == 0) {
    evIni = (evIni + 1) % EVENTOS_MAX;
    evQtd--;
  }
}

void erroFirebase(const char* onde, const String& motivo) {
  errosFirebase++;
  errosDesdeUltimoLog++;
  Serial.printf("[firebase] erro em %s: %s\n", onde, motivo.c_str());
  if (ultimoLogErroFirebase == 0 || millis() - ultimoLogErroFirebase > LOG_REPETIDO_MS) {
    logar(ERRO, "Falha no Firebase (%s): %s [%d erro(s) desde o ultimo aviso]", onde, motivo.c_str(),
          errosDesdeUltimoLog);
    errosDesdeUltimoLog = 0;
    ultimoLogErroFirebase = millis();
  }
}

// ======================================================
// RELÉ
// ======================================================

void releDesligadoSeguro() {
  // Define o nível ANTES de virar saída: o relé não dá pulso ao ligar.
  digitalWrite(RELE_PIN, RELE_DESLIGA);
  pinMode(RELE_PIN, OUTPUT);
  digitalWrite(RELE_PIN, RELE_DESLIGA);
}

void cuidarSensor();

void darPulso() {
  Travado t;
  cuidarSensor();  // usa a leitura mais nova do sensor
  Serial.println(">>> PULSO no rele (BOT)");
  bool fechadoNoPulso = sensorFechado;
  bool temSensorNoPulso = (SENSOR_PIN >= 0 && sensorLido);
  digitalWrite(RELE_PIN, RELE_LIGA);
  delay(PULSO_MS);
  digitalWrite(RELE_PIN, RELE_DESLIGA);
  ultimoPulso = millis();
  ultimoPulsoEpochMs = horaValida() ? agoraMs() : 0;
  jaPulsou = true;
  pulsos++;
  pulsoTemSensor = temSensorNoPulso;
  pulsoFechadoAntes = fechadoNoPulso;
  // Com sensor: se estava fechado, confere se saiu do lugar
  conferirSensorAposPulso = (SENSOR_PIN >= 0 && sensorLido && sensorFechado);
}

// ======================================================
// LED (opcional)
// ======================================================

void atualizarLed() {
  if (!LED_STATUS) return;
  unsigned long t = millis();
  bool acende;
  if (WiFi.status() != WL_CONNECTED) acende = ((t / 150) % 2) == 0;
  else if (!firebaseIniciado || !Firebase.ready() || !streamIniciado) acende = ((t / 500) % 2) == 0;
  else acende = (t % 2000) < 80;
  digitalWrite(LED_PIN, acende ? HIGH : LOW);
}

// ======================================================
// WI-FI
// ======================================================

const char* motivoWifi(int r) {
  switch (r) {
    case 2:   return "autenticacao expirou";
    case 8:   return "conexao encerrada";
    case 15:  return "falha no handshake (senha errada ou sinal fraco)";
    case 200: return "perdeu o sinal do roteador";
    case 201: return "rede nao encontrada (roteador desligado, longe ou nome errado)";
    case 202: return "autenticacao falhou (senha incorreta?)";
    case 204: return "handshake expirou";
    default:  return "outro motivo";
  }
}

// Roda em outra tarefa: só marca flags; o log é feito no loop.
void eventoWifi(WiFiEvent_t evento, WiFiEventInfo_t info) {
  if (evento == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    evWifiConectou = true;
  } else if (evento == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    evWifiMotivo = info.wifi_sta_disconnected.reason;
    evWifiCaiu = true;
  }
}

// Procura as redes conhecidas e devolve a de sinal mais forte (-1 = nenhuma visível).
int melhorRede(int* rssiMelhor, int* rssiDe) {
  int n = WiFi.scanNetworks();
  int melhor = -1;
  int melhorRssi = -1000;
  for (int r = 0; r < QTD_REDES; r++) rssiDe[r] = -1000;
  for (int i = 0; i < n; i++) {
    for (int r = 0; r < QTD_REDES; r++) {
      if (WiFi.SSID(i) == REDES[r].ssid && WiFi.RSSI(i) > rssiDe[r]) rssiDe[r] = WiFi.RSSI(i);
    }
  }
  WiFi.scanDelete();
  // 1º: a melhor rede da casa; 2º: só se nenhuma da casa aparecer, a de último recurso
  for (int passo = 0; passo < 2 && melhor < 0; passo++) {
    for (int r = 0; r < QTD_REDES; r++) {
      if (REDES[r].ultimoRecurso != (passo == 1)) continue;
      if (rssiDe[r] > -1000 && rssiDe[r] > melhorRssi) {
        melhorRssi = rssiDe[r];
        melhor = r;
      }
    }
  }
  *rssiMelhor = melhorRssi;
  return melhor;
}

// Conecta na rede conhecida de sinal mais forte. Se nenhuma aparecer, alterna entre elas.
void conectarMelhorRede() {
  int rssiDe[4];
  int rssi = -1000;
  int r = melhorRede(&rssi, rssiDe);
  if (r < 0) {
    r = tentativaRede % QTD_REDES;
    tentativaRede++;
    Serial.printf("[wifi] nenhuma rede conhecida visivel; tentando \"%s\"\n", REDES[r].ssid);
  } else {
    Serial.printf("[wifi] escolhida \"%s\" (%d dBm)\n", REDES[r].ssid, rssi);
  }
  redeAtual = r;
  WiFi.begin(REDES[r].ssid, REDES[r].senha);
}

void iniciarWifi() {
  WiFi.persistent(false);
  WiFi.mode(WIFI_AP_STA);  // cliente da casa + rede própria oculta
  WiFi.setHostname("portao-esp32");
  WiFi.onEvent(eventoWifi);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);  // resposta mais rápida e conexão mais estável
  ligarRedePropria();
  conectarMelhorRede();
  ultimaTentativaWifi = millis();
  wifiForaDesde = millis();
}

// Conectado mas com sinal ruim: a outra rede conhecida está bem melhor? Então troca.
void conferirTrocaDeRede() {
  bool noUltimoRecurso = REDES[redeAtual].ultimoRecurso;
  if (QTD_REDES < 2 || (!noUltimoRecurso && WiFi.RSSI() >= SINAL_TROCA_DBM)) return;
  // no 4G do celular, confere a cada 2 min se a rede da casa voltou
  unsigned long intervalo = noUltimoRecurso ? 2UL * 60UL * 1000UL : TROCA_INTERVALO_MS;
  if (ultimaConferenciaTroca != 0 && millis() - ultimaConferenciaTroca < intervalo) return;
  ultimaConferenciaTroca = millis();
  int rssiDe[4];
  int rssi = -1000;
  int atual = WiFi.RSSI();
  int r = melhorRede(&rssi, rssiDe);
  bool voltarParaCasa = noUltimoRecurso && r >= 0 && !REDES[r].ultimoRecurso;
  if (r >= 0 && r != redeAtual && (voltarParaCasa || rssi >= atual + TROCA_GANHO_DBM)) {
    logar(INFO, "Trocando de rede: \"%s\" (%d dBm) -> \"%s\" (%d dBm)", REDES[redeAtual].ssid, atual, REDES[r].ssid,
          rssi);
    redeAtual = r;
    WiFi.disconnect();
    WiFi.begin(REDES[r].ssid, REDES[r].senha);
    ultimaTentativaWifi = millis();
  }
}

void cuidarWifi() {
  // --- eventos vindos da outra tarefa ---
  if (evWifiCaiu) {
    evWifiCaiu = false;
    wifiUltimoMotivo = evWifiMotivo;
    if (wifiConectadoAntes) {
      wifiConectadoAntes = false;
      wifiQuedas++;
      wifiForaDesde = millis();
      ultimoAvisoSemWifi = millis();
      logar(AVISO, "Wi-Fi caiu (queda %d desde que ligou): %s", wifiQuedas, motivoWifi(wifiUltimoMotivo));
    }
  }
  if (evWifiConectou) {
    evWifiConectou = false;
    if (!wifiConectadoAntes) {
      wifiConectadoAntes = true;
      wifiConectadoDesde = millis();
      unsigned long fora = millis() - wifiForaDesde;
      if (wifiQuedas == 0) {
        logar(INFO, "Wi-Fi %s conectado em %s (sinal %d dBm, canal %d, IP %s)", WiFi.SSID().c_str(), duracao(fora).c_str(), WiFi.RSSI(),
              WiFi.channel(), WiFi.localIP().toString().c_str());
      } else {
        wifiForaTotalMs += fora;
        logar(INFO, "Wi-Fi voltou (%s) depois de %s fora (sinal %d dBm)", WiFi.SSID().c_str(), duracao(fora).c_str(), WiFi.RSSI());
      }
    }
  }

  if (WiFi.status() == WL_CONNECTED) {
    if (!ntpIniciado) {
      configTime(0, 0, "pool.ntp.org", "time.google.com");
      ntpIniciado = true;
      Serial.println("[hora] sincronizando (NTP)...");
    }
    if (!horaLogada && horaValida()) {
      horaLogada = true;
      logar(INFO, "Hora sincronizada pela internet");
    }
    // sinal fraco (aviso no máximo a cada 30 min)
    int rssi = WiFi.RSSI();
    if (rssi < SINAL_FRACO_DBM && (ultimoAvisoSinalFraco == 0 || millis() - ultimoAvisoSinalFraco > 6 * LOG_REPETIDO_MS)) {
      ultimoAvisoSinalFraco = millis();
      logar(AVISO, "Sinal Wi-Fi fraco: %d dBm (abaixo de %d pode cair)", rssi, SINAL_FRACO_DBM);
    }
    conferirTrocaDeRede();
    return;
  }

  // --- sem Wi-Fi ---
  if (millis() - ultimoAvisoSemWifi > LOG_REPETIDO_MS) {
    ultimoAvisoSemWifi = millis();
    logar(AVISO, "Ainda sem Wi-Fi ha %s (ultimo motivo: %s)", duracao(millis() - wifiForaDesde).c_str(),
          motivoWifi(wifiUltimoMotivo));
  }
  if (millis() - ultimaTentativaWifi >= WIFI_RETRY_MS) {
    ultimaTentativaWifi = millis();
    Serial.println("[wifi] sem conexao ha 20 s, procurando a melhor rede...");
    WiFi.disconnect();
    conectarMelhorRede();
  }
}

// ======================================================
// REDE PRÓPRIA DO ESP32 (OCULTA, SEMPRE LIGADA)
// Nome: Portao-ESP32 (oculta: no celular, Wi-Fi > Outra rede > digitar o nome)
// Senha: OTA_PASSWORD (secrets.h). Página: http://192.168.4.1
// - Mostra estado e log (também abre pelo IP da casa, só leitura).
// - Botão "Acionar portão": SÓ funciona para quem está conectado na rede do
//   ESP32 (pelo IP da casa ele recusa). Serve para abrir sem internet.
// ======================================================

WebServer servidor(80);
bool servidorIniciado = false;

// Acionamentos pela rede própria e aberturas manuais: vão para /historico quando o Firebase estiver ok
const int LOCAIS_MAX = 20;
unsigned long locaisMs[LOCAIS_MAX];
long long locaisEpoch[LOCAIS_MAX];
bool locaisManual[LOCAIS_MAX];  // true = abertura manual vista pelo sensor
int locaisQtd = 0;

String escapar(const char* t) {
  String r;
  for (const char* c = t; *c; c++) {
    if (*c == '<') r += "&lt;";
    else if (*c == '>') r += "&gt;";
    else if (*c == '&') r += "&amp;";
    else r += *c;
  }
  return r;
}

bool pedidoPelaRedeDoEsp() {
  return servidor.client().localIP() == WiFi.softAPIP();
}

const char* motivoReinicio();

void paginaLog() {
  bool ok = WiFi.status() == WL_CONNECTED;
  bool local = pedidoPelaRedeDoEsp();
  String aviso = servidor.hasArg("ok") ? "Pulso dado no portao." : (servidor.hasArg("espera") ? "Aguarde 2 s entre toques." : "");
  String h;
  h.reserve(12000);
  h += "<!doctype html><html lang='pt-BR'><head><meta charset='utf-8'>"
       "<meta name='viewport' content='width=device-width,initial-scale=1'>"
       "<title>Portao - ESP32</title><style>body{font-family:system-ui,sans-serif;background:#12161c;color:#e8ecf1;"
       "margin:0;padding:16px}h1{font-size:22px;margin:0 0 12px}.c{background:#1b212a;border-radius:14px;padding:14px;"
       "margin:0 0 12px;font-size:14px;line-height:1.6}.k{color:#9aa6b2}ol{list-style:none;margin:0;padding:0}"
       "li{padding:8px 10px;border-left:3px solid transparent;border-top:1px solid #2a3340;font-size:13px}"
       "li.aviso{border-left-color:#ffc24d}li.erro{border-left-color:#ff8a7a}.t{color:#9aa6b2;margin-right:8px}"
       ".b{display:block;width:100%;height:64px;border:0;border-radius:16px;background:#7ab8ff;color:#0b1014;"
       "font-size:18px;font-weight:700;margin:0 0 8px}.m{color:#5ee0a0;margin:0 0 12px;font-weight:600}"
       "a{color:#7ab8ff}</style></head><body><h1>Portao - ESP32</h1>";
  if (local) {
    h += "<form method='POST' action='/acionar'><button class='b' type='submit'>Acionar portao</button></form>"
         "<p class='k' style='font-size:12px;margin:0 0 12px'>Um toque = um aperto no botao do motor (abre, para ou fecha)."
         " Sem fotocelula: confira se o caminho esta livre.</p>";
  }
  if (aviso.length()) h += "<p class='m'>" + aviso + "</p>";
  h += "<div class='c'><b style='color:" + String(ok ? "#5ee0a0" : "#ff8a7a") + "'>" +
       String(ok ? "Wi-Fi conectado" : "SEM Wi-Fi (tentando)") + "</b><br>";
  h += "<span class='k'>Rede:</span> " + (ok ? WiFi.SSID() : String("--")) + "<br>";
  h += "<span class='k'>Sinal:</span> " + (ok ? String(WiFi.RSSI()) + " dBm" : String("--")) + " &nbsp; ";
  h += "<span class='k'>IP:</span> " + (ok ? WiFi.localIP().toString() : String("--")) + "<br>";
  h += "<span class='k'>Firebase:</span> " +
       String(firebaseIniciado && Firebase.ready() ? "ok" : "nao conectado") + " &nbsp; ";
  h += "<span class='k'>Hora:</span> " + String(horaValida() ? "ok" : "sem hora") + "<br>";
  h += "<span class='k'>Ligado ha:</span> " + duracao(millis()) + " &nbsp; ";
  h += "<span class='k'>Quedas de Wi-Fi:</span> " + String(wifiQuedas) + "<br>";
  h += "<span class='k'>Pulsos:</span> " + String(pulsos) + " &nbsp; ";
  if (SENSOR_PIN >= 0 && sensorLido) {
    h += "<span class='k'>Sensor do portao:</span> " + String(sensorFechado ? "FECHADO" : "aberto (fora do fechado)") +
         " &nbsp; <span class='k'>Trocas:</span> " + String(sensorTrocas) + "<br>";
  }
  h += "<span class='k'>Firmware:</span> " + String(FW_VERSAO) + "<br>";
  h += "<span class='k'>Ultimo reinicio:</span> " + String(motivoReinicio()) + "</div>";
  h += "<div class='c' style='padding:0'><ol>";
  for (int i = 0; i < localQtd; i++) {  // mais novo primeiro
    int idx = (localPos - 1 - i + LOCAL_MAX) % LOCAL_MAX;
    const char* linha = logLocal[idx];
    const char* p1 = strchr(linha, '|');
    const char* p2 = p1 ? strchr(p1 + 1, '|') : nullptr;
    if (!p1 || !p2) continue;
    String quando = String(linha).substring(0, p1 - linha);
    String nivel = String(p1 + 1).substring(0, p2 - p1 - 1);
    h += "<li class='" + nivel + "'><span class='t'>" + quando + "</span>" + escapar(p2 + 1) + "</li>";
  }
  h += "</ol></div><p class='k' style='font-size:12px'><a href='/'>Atualizar</a></p></body></html>";
  servidor.send(200, "text/html; charset=utf-8", h);
}

void acionarLocal() {
  if (!pedidoPelaRedeDoEsp()) {
    servidor.send(403, "text/plain; charset=utf-8", "So funciona conectado na rede do ESP32 (Portao-ESP32).");
    return;
  }
  servidor.sendHeader("Location", "/");
  if (jaPulsou && millis() - ultimoPulso < INTERVALO_MIN_MS) {
    servidor.sendHeader("Location", "/?espera=1");
    servidor.send(303);
    return;
  }
  darPulso();
  logar(INFO, "PULSO pelo Wi-Fi proprio do ESP32 (%s)", WiFi.status() == WL_CONNECTED ? "com internet" : "sem internet");
  guardarPendente(false, millis());
  servidor.sendHeader("Location", "/?ok=1");
  servidor.send(303);
}

void iniciarServidor() {
  if (servidorIniciado) return;
  servidor.on("/", HTTP_GET, paginaLog);
  servidor.on("/acionar", HTTP_POST, acionarLocal);
  servidor.begin();
  servidorIniciado = true;
}

void ligarRedePropria() {
  // canal 1, oculta (ssid_hidden = 1), até 4 aparelhos. Com Wi-Fi conectado,
  // o canal acompanha o do roteador automaticamente.
  WiFi.softAP(AP_SSID, OTA_PASSWORD, 1, 1, 4);
  iniciarServidor();
  logar(INFO, "Rede propria %s ligada (oculta), pagina http://192.168.4.1", AP_SSID);
}

void cuidarAp() {
  if (servidorIniciado) servidor.handleClient();
}

// ======================================================
// OTA (atualizar pelo Wi-Fi)
// Arduino IDE > Ferramentas > Porta > "portao-esp32" (porta de rede)
// ======================================================

bool otaIniciado = false;

void cuidarOta() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (!otaIniciado) {
    ArduinoOTA.setHostname("portao-esp32");
    ArduinoOTA.setPassword(OTA_PASSWORD);
    // O padrão do ArduinoOTA é 1 s sem receber dados e ele desiste (o envio caía em 30-60%).
    // 20 s aguenta qualquer soluço do Wi-Fi ou da gravação na memória.
    ArduinoOTA.setTimeout(20000);
    ArduinoOTA.onStart([]() {
      otaEmCurso = true;  // a escuta (outra tarefa) passa a ignorar comandos
      otaInicioMs = millis();
      digitalWrite(RELE_PIN, RELE_DESLIGA);
      prefs.putString("motivoRest", "atualizacao do codigo pelo Wi-Fi (OTA)");
      Serial.println("[ota] recebendo codigo novo...");
    });
    // Durante o envio o loop fica dentro do handle(): avisa o cão de guarda que está vivo
    ArduinoOTA.onProgress([](unsigned int, unsigned int) {
      batimentoLoop = millis();
      esp_task_wdt_reset();
    });
    ArduinoOTA.onError([](ota_error_t e) {
      Serial.printf("[ota] erro %u\n", e);
      otaEmCurso = false;  // envio falhou: volta a aceitar comandos
    });
    ArduinoOTA.begin();
    otaIniciado = true;
    Serial.println("[ota] pronto (porta de rede: portao-esp32)");
  }
  ArduinoOTA.handle();
}

// ======================================================
// SENSOR REED
// ======================================================

// Coisas que aconteceram e ainda vão para o /historico (ficam na memória se estiver sem internet)
void guardarPendente(bool manual, unsigned long quandoMs) {
  Travado t;
  if (locaisQtd >= LOCAIS_MAX) return;
  locaisMs[locaisQtd] = quandoMs;
  locaisEpoch[locaisQtd] = horaValida() ? agoraMs() - (long long)(millis() - quandoMs) : 0;
  locaisManual[locaisQtd] = manual;
  locaisQtd++;
}

// Roda em paralelo ao loop: só lê o pino, filtra a tremida e põe as mudanças na fila
void tarefaSensor(void*) {
  bool bruto = digitalRead(SENSOR_PIN) == LOW;  // ímã perto = contato fechado = LOW
  bool estavel = bruto;
  bool primeira = true;
  unsigned long mudouEm = millis();
  for (;;) {
    bool agora = digitalRead(SENSOR_PIN) == LOW;
    if (agora != bruto) {
      bruto = agora;
      mudouEm = millis();
    }
    if (millis() - mudouEm > SENSOR_DEBOUNCE_MS && (primeira || bruto != estavel)) {
      estavel = bruto;
      primeira = false;
      MudancaSensor m = {estavel, millis()};
      xQueueSend(filaSensor, &m, 0);
    }
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}

void iniciarSensor() {
  if (SENSOR_PIN < 0) return;
  pinMode(SENSOR_PIN, INPUT_PULLUP);
  filaSensor = xQueueCreate(32, sizeof(MudancaSensor));
  xTaskCreate(tarefaSensor, "sensor", 2048, nullptr, 1, nullptr);
}

void registrarAberturaManual() {
  manualSuspeita = false;
  logar(INFO, "Portao aberto manualmente (sem comando do app: controle remoto, botao ou na mao)");
  guardarPendente(true, manualDesde);
}

void cuidarSensor() {
  if (SENSOR_PIN < 0 || !filaSensor) return;
  Travado t;
  MudancaSensor m;
  while (xQueueReceive(filaSensor, &m, 0) == pdTRUE) {
    bool primeira = !sensorLido;
    sensorFechado = m.fechado;
    sensorLido = true;
    sensorMudou = true;
    sensorTsEpoch = horaValida() ? agoraMs() - (long long)(millis() - m.ms) : 0;
    if (!primeira) sensorTrocas++;
    if (m.fechado) {
      // fechou de novo antes de 3 s = tremida; depois disso a abertura foi de verdade
      if (manualSuspeita && m.ms - manualDesde >= MANUAL_CONFIRMA_MS) registrarAberturaManual();
      manualSuspeita = false;
      fechadoDesde = m.ms;
    } else {
      conferirSensorAposPulso = false;  // saiu do lugar: o pulso funcionou
      long desdePulso = (long)(m.ms - ultimoPulso);
      bool foiComando = jaPulsou && desdePulso >= 0 && desdePulso <= (long)MANUAL_APOS_PULSO_MS;
      if (!primeira && !foiComando && m.ms - fechadoDesde >= MANUAL_CONFIRMA_MS) {
        manualSuspeita = true;
        manualDesde = m.ms;
      }
    }
    logar(INFO, "Sensor: portao %s%s", sensorFechado ? "FECHADO (sensor ativo)" : "ABERTO / fora do fechado (sensor separado)",
          primeira ? " [leitura inicial]" : "");
  }
  if (manualSuspeita && millis() - manualDesde >= MANUAL_CONFIRMA_MS) registrarAberturaManual();
  if (conferirSensorAposPulso && millis() - ultimoPulso > SENSOR_CONFIRMA_MS) {
    conferirSensorAposPulso = false;
    if (sensorFechado) {
      logar(ERRO, "Pulso dado, mas o portao continuou fechado apos %lus: confira fios BOT/GND, rele e central",
            SENSOR_CONFIRMA_MS / 1000);
    }
  }
}

// ======================================================
// FIREBASE
// ======================================================

void iniciarFirebase() {
  Serial.println("[firebase] iniciando...");
  config.api_key = API_KEY;
  config.database_url = DATABASE_URL;
  config.token_status_callback = tokenStatusCallback;
  config.timeout.serverResponse = 5 * 1000;
  config.timeout.socketConnection = 10 * 1000;

  // Usuário próprio do ESP32 (as regras só deixam ELE ler /comandos)
  auth.user.email = ESP_EMAIL;
  auth.user.password = ESP_PASSWORD;

  fbdo.setBSSLBufferSize(4096, 1024);
  stream.setBSSLBufferSize(2048, 512);
  stream.keepAlive(5, 5, 1);

  Firebase.reconnectNetwork(true);
  Firebase.begin(&config, &auth);
  firebaseIniciado = true;
  ultimoSucessoFirebase = millis();
}

bool jaFeito(const String& id) {
  for (int i = 0; i < IDS_MAX; i++)
    if (idsFeitos[i] == id) return true;
  return false;
}

void marcarFeito(const String& id) {
  idsFeitos[idsPos] = id;
  idsPos = (idsPos + 1) % IDS_MAX;
}

const int HIST_MAX = 10;
HistPend histFila[HIST_MAX];
int histQtd = 0;

const int APAGAR_MAX = 8;
String apagarFila[APAGAR_MAX];
int apagarQtd = 0;

bool gravarHistorico(const HistPend& h) {
  JsonDocument d;
  d["nome"] = h.nome;
  d["acao"] = "acionar";
  // Hora do PULSO (não a da gravação): se o banco demorar, o site não erra a posição do portão
  if (h.ts > 0) d["ts"] = h.ts;
  else d["ts"][".sv"] = "timestamp";
  d["resultado"] = h.resultado;
  d["comandoId"] = h.id;
  // Com sensor: como estava o portão no instante do pulso (o site usa para não errar abrir/fechar)
  if (h.resultado == "ok" && h.temSensor) d["fechadoAntes"] = h.fechadoAntes;
  String s;
  serializeJson(d, s);
  FirebaseJson j;
  j.setJsonData(s);
  String caminho = "/historico/" + h.id;  // chave = id do comando: tentar de novo não duplica
  if (Firebase.RTDB.setJSON(&fbdo, caminho.c_str(), &j)) return true;
  erroFirebase("gravar historico", fbdo.errorReason());
  return false;
}

// Grava o mais antigo da fila (1 por volta). Desiste depois de 5 falhas.
void enviarHistorico() {
  HistPend h;
  {
    Travado t;
    if (histQtd == 0) return;
    h = histFila[0];
  }
  bool ok = gravarHistorico(h);
  if (ok) ultimoSucessoFirebase = millis();
  Travado t;
  if (!ok && ++histFila[0].falhas < 5) return;
  if (!ok) logar(ERRO, "Historico do comando de %s nao foi gravado (5 tentativas)", h.nome.c_str());
  for (int i = 1; i < histQtd; i++) histFila[i - 1] = histFila[i];
  histQtd--;
}

// Acionamentos feitos pela rede própria (sem internet) vão para o Histórico quando der.
void enviarAcionamentosLocais() {
  long long ts;
  bool manual;
  {
    Travado t;
    if (locaisQtd == 0) return;
    ts = locaisEpoch[0] ? locaisEpoch[0] : agoraMs() - (long long)(millis() - locaisMs[0]);
    manual = locaisManual[0];
  }
  JsonDocument d;
  d["nome"] = manual ? "Manual" : "Wi-Fi do ESP32";
  d["acao"] = manual ? "manual" : "acionar";
  d["ts"] = ts;
  d["resultado"] = manual ? "manual" : "ok";
  d["comandoId"] = manual ? "manual" : "local";
  String s;
  serializeJson(d, s);
  FirebaseJson j;
  j.setJsonData(s);
  if (!Firebase.RTDB.pushJSON(&fbdo, "/historico", &j)) {
    erroFirebase("gravar acionamento local", fbdo.errorReason());
    return;
  }
  Travado t;
  for (int i = 1; i < locaisQtd; i++) {
    locaisMs[i - 1] = locaisMs[i];
    locaisEpoch[i - 1] = locaisEpoch[i];
    locaisManual[i - 1] = locaisManual[i];
  }
  locaisQtd--;
}

void apagarComando(const String& id) {
  String caminho = "/comandos/" + id;
  if (!Firebase.RTDB.deleteNode(&fbdo, caminho.c_str())) erroFirebase("apagar comando", fbdo.errorReason());
}

void apagarDepois(const String& id) {
  Travado t;
  for (int i = 0; i < apagarQtd; i++)
    if (apagarFila[i] == id) return;
  if (apagarQtd < APAGAR_MAX) apagarFila[apagarQtd++] = id;
}

unsigned long ultimoLogReleitura = 0;

// Roda na tarefa da escuta (na hora em que o comando chega) ou no loop (releitura).
// Não fala com o banco: só decide, dá o pulso e deixa o histórico na fila.
void processarComando(const String& id, const String& nome, const String& acao, long long ts, bool releitura) {
  if (!releitura) etapaEscuta = 2;
  Travado t;
  if (jaFeito(id)) {  // já executado: só tenta apagar de novo
    apagarDepois(id);
    return;
  }
  marcarFeito(id);
  if (releitura && (ultimoLogReleitura == 0 || millis() - ultimoLogReleitura > LOG_REPETIDO_MS)) {
    ultimoLogReleitura = millis();
    logar(AVISO, "Comando lido pela releitura antes da escuta (a escuta atrasou ou caiu)");
  }

  const char* resultado = "ok";
  long long idade = horaValida() ? agoraMs() - ts : 0;

  if (acao != "acionar") resultado = "acao invalida";
  else if (!horaValida()) resultado = "sem hora certa";
  else if (idade > IDADE_MAX_MS) resultado = "comando antigo";
  else if (idade < -FUTURO_MAX_MS) resultado = "relogio adiantado";
  else if (jaPulsou && millis() - ultimoPulso < INTERVALO_MIN_MS) resultado = "toque repetido";

  if (strcmp(resultado, "ok") == 0) {
    if (!releitura) etapaEscuta = 3;
    darPulso();
    if (!releitura) etapaEscuta = 4;
    logar(INFO, "Comando de %s: PULSO dado no rele (chegou %lld ms depois do toque)", nome.c_str(), idade);
  } else {
    logar(AVISO, "Comando de %s recusado: %s (idade %lld ms)", nome.c_str(), resultado, idade);
  }
  if (histQtd < HIST_MAX) {
    bool ok = strcmp(resultado, "ok") == 0;
    HistPend& h = histFila[histQtd++];
    h.id = id;
    h.nome = nome;
    h.resultado = resultado;
    h.ts = ok ? ultimoPulsoEpochMs : (horaValida() ? agoraMs() : 0);
    h.temSensor = ok && pulsoTemSensor;
    h.fechadoAntes = pulsoFechadoAntes;
    h.falhas = 0;
  }
  apagarDepois(id);
}

// Processa um objeto { id: {uid, nome, acao, ts}, ... } (do mais antigo para o mais novo)
void processarLista(JsonObject lista, bool releitura) {
  for (JsonPair kv : lista) {
    if (!kv.value().is<JsonObject>()) continue;
    JsonObject c = kv.value().as<JsonObject>();
    String id = kv.key().c_str();
    String nome = c["nome"] | "?";
    String acao = c["acao"] | "";
    long long ts = (long long)(c["ts"] | 0.0);
    processarComando(id, nome, acao, ts, releitura);
  }
}

// A escuta roda numa TAREFA PRÓPRIA da biblioteca (não no loop): um envio lento ao banco
// (estado, log, histórico) não atrasa mais o comando. Antes, cada "timed out" de 5 s no
// loop deixava o toque de "parar" esperando, e às vezes ele chegava "antigo".
volatile unsigned long escutaCaiuEm = 0;

struct EtapaEscuta {
  EtapaEscuta() { etapaEscuta = 1; }
  ~EtapaEscuta() { etapaEscuta = 0; }
};

void aoReceberEscuta(FirebaseStream data) {
  EtapaEscuta etapa;
  ultimoSucessoFirebase = millis();
  if (otaEmCurso) return;
  if (data.dataTypeEnum() != firebase_rtdb_data_type_json) return;  // null = apagaram um comando
  String caminho = data.dataPath();
  JsonDocument doc;
  if (deserializeJson(doc, data.jsonString()) || !doc.is<JsonObject>()) {
    precisaChecar = true;
    return;
  }
  if (caminho == "/") {  // lista inteira (ao começar a escutar)
    processarLista(doc.as<JsonObject>(), false);
  } else if (caminho.length() > 1 && caminho.indexOf('/', 1) < 0) {  // um comando novo: "/<id>"
    JsonDocument um;
    um[caminho.substring(1)] = doc.as<JsonObject>();
    processarLista(um.as<JsonObject>(), false);
  } else {
    precisaChecar = true;  // evento estranho: confere lendo o banco
  }
}

void aoCairEscuta(bool tempoEsgotado) {
  if (tempoEsgotado) escutaCaiuEm = millis();  // a biblioteca reconecta sozinha
}

bool checarComandos() {
  if (!Firebase.RTDB.getJSON(&fbdo, "/comandos")) {
    String erro = fbdo.errorReason();
    // /comandos vazio (ninguém tocou no botão): não é erro
    if (fbdo.httpCode() == 404 || erro.indexOf("not found") >= 0 || erro.indexOf("path not exist") >= 0) return true;
    erroFirebase("ler comandos", erro);
    return false;
  }

  String payload = fbdo.payload();
  if (payload.length() == 0 || payload == "null") return true;

  JsonDocument doc;
  if (deserializeJson(doc, payload)) {
    logar(ERRO, "Comando com JSON invalido no banco (ignorado)");
    return true;
  }

  processarLista(doc.as<JsonObject>(), true);
  return true;
}

const char* motivoReinicio();

bool publicarEstado() {
  JsonDocument d;
  d["visto"][".sv"] = "timestamp";
  d["rssi"] = WiFi.RSSI();
  d["ip"] = WiFi.localIP().toString();
  d["rede"] = WiFi.SSID();
  d["fw"] = FW_VERSAO;
  d["uptimeS"] = millis() / 1000;
  d["reinicio"] = motivoReinicio();
  d["quedasWifi"] = wifiQuedas;
  d["foraWifiS"] = wifiForaTotalMs / 1000;
  d["errosFirebase"] = errosFirebase;
  d["heap"] = ESP.getFreeHeap();
  {
    Travado t;
    d["pulsos"] = pulsos;
    if (ultimoPulsoEpochMs) d["ultimoPulsoTs"] = ultimoPulsoEpochMs;
    if (SENSOR_PIN >= 0 && sensorLido) {
      d["sensorFechado"] = sensorFechado;
      d["sensorTrocas"] = sensorTrocas;
      if (sensorTsEpoch) d["sensorTs"] = sensorTsEpoch;
    }
  }
  String s;
  serializeJson(d, s);
  FirebaseJson j;
  j.setJsonData(s);
  if (Firebase.RTDB.updateNode(&fbdo, "/estado", &j)) return true;
  erroFirebase("publicar estado", fbdo.errorReason());
  return false;
}

// Na primeira conexão depois de ligar: quanto tempo ficou sem dar sinal?
void verificarLacuna() {
  lacunaVerificada = true;
  if (!Firebase.RTDB.get(&fbdo, "/estado/visto")) return;  // primeira vez na vida: nada a comparar
  long long visto = atoll(fbdo.payload().c_str());
  if (visto <= 0 || !horaValida()) return;
  long long lacuna = agoraMs() - visto;
  if (lacuna > 60000) {
    logar(AVISO, "Ficou %s sem dar sinal antes de ligar (sem energia, sem internet ou reiniciando)",
          duracao((unsigned long)(lacuna > 4000000000LL ? 4000000000LL : lacuna)).c_str());
  }
}

void cuidarFirebase() {
  if (!firebaseIniciado) {
    if (WiFi.status() == WL_CONNECTED && horaValida()) iniciarFirebase();
    return;
  }

  // Muito tempo sem conseguir falar com o Firebase: reinicia do zero.
  // (seguro: ao ligar, o relé fica desligado e comandos velhos são recusados)
  if (millis() - ultimoSucessoFirebase > SEM_FIREBASE_REINICIA_MS) {
    char m[100];
    snprintf(m, sizeof(m), "10 min sem conseguir falar com o Firebase (Wi-Fi %s)",
             WiFi.status() == WL_CONNECTED ? "conectado" : "desconectado");
    prefs.putString("motivoRest", m);
    Serial.println("[firebase] 10 min sem sucesso, reiniciando o ESP32...");
    delay(200);
    ESP.restart();
  }

  etapaLoop = 5;
  if (!Firebase.ready()) return;

  if (!firebaseConectouUmaVez) {
    firebaseConectouUmaVez = true;
    logar(INFO, "Conectado ao Firebase (login do ESP32 ok)");
  }
  if (!lacunaVerificada) verificarLacuna();

  if (!streamIniciado) {
    etapaLoop = 12;
    if (Firebase.RTDB.beginStream(&stream, "/comandos")) {
      Firebase.RTDB.setStreamCallback(&stream, aoReceberEscuta, aoCairEscuta);
      streamIniciado = true;
      precisaChecar = true;
      logar(INFO, "Escutando comandos do site (tarefa propria)");
    } else {
      erroFirebase("iniciar escuta de comandos", stream.errorReason());
      return;
    }
  }

  unsigned long caiu = escutaCaiuEm;
  if (caiu != 0 && caiu != ultimaFalhaStream) {
    ultimaFalhaStream = caiu;
    if (ultimoLogStream == 0 || millis() - ultimoLogStream > LOG_REPETIDO_MS) {
      ultimoLogStream = millis();
      logar(AVISO, "Escuta de comandos ficou sem resposta do servidor (reconectando sozinha)");
    }
  }

  // Escuta com problema no último minuto: relê /comandos a cada 3 s
  bool escutaInstavel = ultimaFalhaStream != 0 && millis() - ultimaFalhaStream < 60000;
  unsigned long intervalo = escutaInstavel ? CHECAGEM_RAPIDA_MS : CHECAGEM_INTERVALO_MS;
  // No máximo UMA conversa com o banco por volta. O histórico vai primeiro: é ele que
  // confirma o toque no site (tira o "Enviando…").
  if (histQtd > 0) {
    etapaLoop = 6;
    enviarHistorico();
  } else if (sensorMudou || millis() - ultimoEstado >= ESTADO_INTERVALO_MS) {
    sensorMudou = false;
    ultimoEstado = millis();
    etapaLoop = 7;
    if (publicarEstado()) ultimoSucessoFirebase = millis();
  } else if (precisaChecar || millis() - ultimaChecagem >= intervalo) {
    precisaChecar = false;
    etapaLoop = 8;
    if (checarComandos()) ultimoSucessoFirebase = millis();
    ultimaChecagem = millis();  // conta do FIM: uma leitura lenta não toma todas as voltas
  } else if (apagarQtd > 0) {
    etapaLoop = 9;
    String id;
    {
      Travado t;
      id = apagarFila[0];
      for (int i = 1; i < apagarQtd; i++) apagarFila[i - 1] = apagarFila[i];
      apagarQtd--;
    }
    apagarComando(id);  // se falhar, a releitura acha o comando e agenda de novo
  } else if (locaisQtd > 0) {
    etapaLoop = 10;
    enviarAcionamentosLocais();
  } else if (!jaPulsou || millis() - ultimoPulso > 15000) {
    etapaLoop = 11;
    enviarLogs();  // o log espera: logo depois de um toque costuma vir outro (parar / fechar)
  }
}

// ======================================================
// SERIAL (teste de bancada)
// ======================================================

const char* motivoReinicio();

void cuidarSerial() {
  if (!Serial.available()) return;
  char c = Serial.read();
  if (c == 'p' || c == 'P') {
    darPulso();
    logar(INFO, "Pulso de teste pelo cabo USB (Serial)");
  } else if (c == 's' || c == 'S') {
    Serial.printf("[status] fw=%s wifi=%s rssi=%d hora=%s firebase=%s stream=%s quedas=%d pulsos=%d "
                  "erros=%d logs_na_fila=%d heap=%u ligado_ha=%s\n",
                  FW_VERSAO, WiFi.status() == WL_CONNECTED ? "ok" : "NAO", WiFi.RSSI(), horaValida() ? "ok" : "NAO",
                  firebaseIniciado && Firebase.ready() ? "ok" : "NAO", streamIniciado ? "ok" : "NAO", wifiQuedas,
                  pulsos, errosFirebase, evQtd, ESP.getFreeHeap(), duracao(millis()).c_str());
  }
}

// ======================================================
// SETUP / LOOP
// ======================================================

const char* motivoReinicio() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "ligou na energia (faltou luz ou foi religado)";
    case ESP_RST_SW:       return "reiniciou por software";
    case ESP_RST_PANIC:    return "TRAVOU (erro no codigo)";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:      return "watchdog (travou e reiniciou)";
    case ESP_RST_BROWNOUT: return "QUEDA DE TENSAO (fonte fraca ou mau contato)";
    case ESP_RST_EXT:      return "botao reset";
    default:               return "outro";
  }
}

// Cão de guarda: tarefa própria que NÃO depende do loop nem do Firebase. Se o loop parar de
// dar sinal, se alguém ficar preso na trava ou se o Firebase ficar mudo com o Wi-Fi ok,
// anota o motivo e reinicia. (Na 1.8.0 o reinício dos 10 min morava dentro do loop: com o
// loop preso, ele nunca rodava e o ESP32 ficou horas offline.)
void reiniciarPorGuarda(const char* motivo) {
  digitalWrite(RELE_PIN, RELE_DESLIGA);
  prefs.putString("motivoRest", motivo);
  Serial.printf("[guarda] %s. Reiniciando...\n", motivo);
  Serial.flush();
  delay(100);
  ESP.restart();
}

void tarefaCao(void*) {
  unsigned long wifiOkDesde = millis();
  bool wifiAntes = false;
  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(1000));
    unsigned long agora = millis();
    bool wifiOk = WiFi.status() == WL_CONNECTED;
    if (wifiOk && !wifiAntes) wifiOkDesde = agora;  // contagem do silêncio começa quando o Wi-Fi volta
    wifiAntes = wifiOk;

    if (otaEmCurso && agora - otaInicioMs < 5UL * 60UL * 1000UL) continue;  // atualização em andamento

    char m[120];
    if (agora - batimentoLoop > LOOP_PARADO_REINICIA_MS) {
      snprintf(m, sizeof(m), "loop parado ha %lus na etapa '%s' (escuta: '%s')", (agora - batimentoLoop) / 1000,
               nomeEtapaLoop(etapaLoop), nomeEtapaEscuta(etapaEscuta));
      reiniciarPorGuarda(m);
    }
    if (travaPresa) {
      snprintf(m, sizeof(m), "trava presa (loop: '%s', escuta: '%s')", nomeEtapaLoop(etapaLoop),
               nomeEtapaEscuta(etapaEscuta));
      reiniciarPorGuarda(m);
    }
    if (firebaseIniciado && wifiOk) {
      unsigned long ref = ultimoSucessoFirebase > wifiOkDesde ? ultimoSucessoFirebase : wifiOkDesde;
      if (agora - ref > FIREBASE_MUDO_REINICIA_MS) {
        snprintf(m, sizeof(m), "Firebase mudo ha %lus com Wi-Fi ok (loop: '%s', escuta: '%s')", (agora - ref) / 1000,
                 nomeEtapaLoop(etapaLoop), nomeEtapaEscuta(etapaEscuta));
        reiniciarPorGuarda(m);
      }
    }
  }
}

void setup() {
  releDesligadoSeguro();  // PRIMEIRA coisa: relé desligado
  trava = xSemaphoreCreateRecursiveMutex();
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW);  // LED apagado
  iniciarSensor();

  Serial.begin(115200);
  delay(200);
  Serial.println();
  Serial.println("=== Portao da garagem (ESP32) ===");
  Serial.println("Teste: digite p (pulso) ou s (status) no Serial Monitor.");

  prefs.begin("portao", false);
  logSeq = prefs.getUInt("logSeq", 0);

  esp_reset_reason_t r = esp_reset_reason();
  bool grave = (r == ESP_RST_PANIC || r == ESP_RST_INT_WDT || r == ESP_RST_TASK_WDT || r == ESP_RST_WDT ||
                r == ESP_RST_BROWNOUT);
  logar(grave ? ERRO : INFO, "ESP32 ligou (firmware %s). Motivo: %s", FW_VERSAO, motivoReinicio());
  String motivoAnterior = prefs.getString("motivoRest", "");
  if (motivoAnterior.length()) {
    logar(AVISO, "Reinicio pedido pelo proprio ESP32: %s", motivoAnterior.c_str());
    prefs.remove("motivoRest");
  }

  // Onde cada tarefa estava antes deste reinício (só existe se não foi falta de luz)
  if (rtcMagico == RTC_MAGICO && (etapaLoop != 0 || etapaEscuta != 0) && r != ESP_RST_POWERON) {
    logar(AVISO, "Antes de reiniciar: loop em '%s', escuta em '%s'", nomeEtapaLoop(etapaLoop),
          nomeEtapaEscuta(etapaEscuta));
  }
  rtcMagico = RTC_MAGICO;
  etapaLoop = 0;
  etapaEscuta = 0;

  iniciarWifi();

  batimentoLoop = millis();
  xTaskCreate(tarefaCao, "guarda", 4096, nullptr, 2, nullptr);
  // Watchdog de hardware no loop: reserva caso a própria tarefa guarda não consiga agir
  esp_task_wdt_config_t cfg;
  cfg.timeout_ms = TWDT_MS;
  cfg.idle_core_mask = 0;
  cfg.trigger_panic = true;
  if (esp_task_wdt_reconfigure(&cfg) != ESP_OK) esp_task_wdt_init(&cfg);
  esp_task_wdt_add(NULL);
}

void loop() {
  batimentoLoop = millis();
  esp_task_wdt_reset();
  etapaLoop = 1;
  atualizarLed();
  cuidarSerial();
  cuidarSensor();
  etapaLoop = 2;
  cuidarWifi();
  etapaLoop = 3;
  cuidarAp();
  etapaLoop = 4;
  cuidarOta();
  cuidarFirebase();  // marca as próprias etapas
  etapaLoop = 0;
}
