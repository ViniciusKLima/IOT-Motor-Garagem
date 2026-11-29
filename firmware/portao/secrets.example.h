// ======================================================
// MODELO DE CREDENCIAIS
// Copie este arquivo como "secrets.h" (mesma pasta) e preencha.
// O secrets.h fica fora do git (.gitignore): as senhas não vão pro GitHub.
// ======================================================

#pragma once

// Rede Wi-Fi principal: o REPETIDOR perto do portão (só 2,4 GHz)
#define WIFI_SSID "NOME_DA_REDE-EXT"
#define WIFI_PASSWORD "SENHA_DA_REDE"

// Rede reserva (opcional): o roteador da casa. Apague as 2 linhas se não tiver.
#define WIFI_SSID2 "NOME_DA_REDE"
#define WIFI_PASSWORD2 "SENHA_DA_REDE"

// Último recurso (opcional): roteador do celular (4G). Só é usado se nenhuma rede
// da casa aparecer; volta para a casa sozinho quando ela reaparecer.
// ATENÇÃO: o nome tem que ser IGUAL ao do celular (maiúsculas/minúsculas importam).
#define WIFI_SSID3 "NOME_DO_ROTEADOR_DO_CELULAR"
#define WIFI_PASSWORD3 "SENHA_DO_ROTEADOR_DO_CELULAR"

// Firebase (Console > Configurações do projeto)
#define API_KEY "COLE_A_API_KEY"
#define DATABASE_URL "https://iot-motor-garagem-default-rtdb.firebaseio.com"

// Usuário PRÓPRIO do ESP32 no Firebase Auth (o UID dele está nas regras)
#define ESP_EMAIL "esp32@portao.local"
#define ESP_PASSWORD "SENHA_LONGA_DO_ESP32"

// Senha para atualizar o código pelo Wi-Fi (OTA), escolha uma qualquer
#define OTA_PASSWORD "TROQUE_ESTA_SENHA"
