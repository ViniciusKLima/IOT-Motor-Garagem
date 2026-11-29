# Atalhos (Siri, widget, Android) — `POST /api/acionar`

Função da Vercel em `web/api/acionar.mjs`. Serve para abrir o portão **sem o login Google**, com uma **chave por pessoa**.

## Como funciona
- Chamada: `POST https://iot-motor-garagem.vercel.app/api/acionar` com o cabeçalho `Authorization: Bearer <chave>`.
- Madrugada (01:00–06:00 de Brasília): corpo JSON `{"pin": "<PIN>"}`. Sem PIN, responde **428** "Está de madrugada. Diga ou digite o PIN para abrir." (exceto 30 s depois de um pulso).
- Faz as mesmas checagens das regras, grava em `/comandos` e **espera o ESP32 confirmar** (até 9 s). Responde em texto o que aconteceu:
  - 200 "Pronto, portão acionado."
  - 401/403 chave inválida/cancelada · 403 "PIN incorreto." · 428 pede PIN
  - 503 "O portão está offline agora. Use o controle remoto."
  - 504 enviado sem confirmação · 409 recusado pelo ESP32 (motivo)
- **Tentativas de PIN de madrugada:** no máximo **5 por chave** e **20 no total** a cada 15 min; passou disso, trava 15 min (responde 429). Cada tentativa é **reservada de forma atômica (transação) antes** de conferir o PIN, então pedidos simultâneos não furam o limite. Contadores em `/atalhosFalhas/{hash}` e `/atalhosFalhas/_todos` (só o servidor acessa). Comparação do PIN em tempo constante.
- Banco: `/atalhos/{sha256(chave)}` = nome (só o hash). Leitura/escrita bloqueadas. O histórico mostra o **nome** da pessoa.
- Chaves: arquivo local `atalhos-chaves.txt` (fora do git). Uma por pessoa: Vinícius, Swellen, Amauri, Fia.
- **Cancelar uma chave:** apagar a linha da pessoa em `/atalhos` no console. **Nova chave:** gerar (32 bytes aleatórios), gravar o sha256 em `/atalhos`.

## Configuração na Vercel (uma vez)
1. Firebase → ⚙️ Configurações do projeto → **Contas de serviço** → **Gerar nova chave privada** (baixa um `.json`). Esse arquivo é uma senha de administrador: não vai para o git nem para ninguém.
2. Vercel → projeto `iot-motor-garagem` → Settings → **Environment Variables** → nome `FIREBASE_SERVICE_ACCOUNT`, valor = **todo o conteúdo do `.json`**, ambiente Production → Save.
3. Fazer um novo deploy (Deployments → ⋯ → Redeploy) para a função enxergar a variável.

## iPhone (Siri, widget, CarPlay)
App **Atalhos** → **+** → nome **"Abrir portão"**:
1. **Obter Conteúdo do URL**: URL `https://iot-motor-garagem.vercel.app/api/acionar`; Mostrar Mais → Método **POST**; Cabeçalhos → `Authorization` = `Bearer <sua chave>`; Corpo da Solicitação **JSON** (pode deixar vazio).
2. **Se** "Conteúdo do URL" **contém** `PIN` →
   - **Solicitar Entrada** (Número): "PIN de madrugada";
   - **Obter Conteúdo do URL** igual ao passo 1, mas com Corpo JSON `pin` = Entrada Fornecida;
   - **Mostrar Resultado** (conteúdo do URL).
3. **Senão** → **Mostrar Resultado** (conteúdo do URL do passo 1).
- Siri: "E aí Siri, abrir portão" (o nome do atalho é a frase). Funciona no CarPlay.
- Widget: tela inicial → segurar → **+** → Atalhos → escolher "Abrir portão".
- A Siri pode pedir para destravar o iPhone antes de rodar (configuração do próprio iOS).

## Android (widget)
App **HTTP Shortcuts** (Play Store, gratuito):
- Novo atalho → Método **POST**, URL acima, Cabeçalho `Authorization: Bearer <chave>`; resposta: **mostrar como toast/diálogo**.
- Adicionar o atalho como **widget** na tela inicial (um toque).
- Madrugada: criar um 2º atalho que pergunta o PIN (variável do tipo "Prompt") e manda `{"pin": "{pin}"}` no corpo. *(Google Assistente "abrir portão": possível via "Rotinas" abrindo o atalho, a confirmar no aparelho.)*

## Multimídia Android do carro
Tem navegador: abrir `https://iot-motor-garagem.vercel.app`, entrar com a conta Google do Amauri e, se der, "Adicionar à tela inicial". Alternativa sem login: instalar o HTTP Shortcuts na central, se ela tiver Play Store.
