# Portão da garagem IoT (ESP32 + Firebase)

Abrir o portão da garagem de casa (motor Rossi, portão de correr) pelo celular/web, com login Google (lista de e-mails liberados) e registro de quem acionou. Hoje usamos controles genéricos que quebram toda hora.

## Como trabalhar neste projeto
- Responder e comentar o código em português do Brasil.
- Vinícius é desenvolvedor (Angular, Ionic, TypeScript, Firebase), mas é iniciante em eletrônica e ruim de solda: explicar ligações físicas passo a passo e **sem exigir solda** (jumpers e bornes de parafuso).
- Antes de alterar algo no Firebase (regras, usuários, configuração, hosting), anotar o estado anterior completo (com ids) em `docs/mudancas.md`, para poder reverter.
- Segurança primeiro: a parte de 110/220 V da central é perigosa. Só se mexe nos bornes de baixa tensão (BOT/GND), com o motor desligado da tomada.
- Não inventar: o que não foi confirmado está marcado como **(a confirmar)**.

## Estado atual
- [x] Em mãos: ESP32 e módulo relé 5 V (com optoacoplador).
- [x] Sensor magnético (reed) instalado no GPIO 27 (05/12/2026): ativo = fechado. O site usa o sensor; aberto vs. parado no meio ainda é estimado.
- [x] Repetidor Wi-Fi instalado perto do portão (rede `-EXT`); firmware 1.3.0 escolhe a rede mais forte. Medir o sinal novo no Diagnóstico.
- [x] Medir o sinal de Wi-Fi no ponto do motor (`firmware/portao_teste_wifi/`): −75 a −77 dBm, 0 quedas em 18 min. Suficiente, sem repetidor por ora.
- [x] Borne BOT confirmado com o teste do fio (25/11/2026): BOT + GND aciona o portão.
- [x] Site publicado e login Google funcionando: https://iot-motor-garagem.vercel.app (Vercel, projeto `iot-motor-garagem`, Root Directory `web`; cada push na `main` publica de novo).
- [x] Regras do banco publicadas (`firebase/database.rules.json`, já com o UID do ESP32).
- Protótipo visual do app (clicável): https://claude.ai/artifact/5AY6BDTKsBkCRKN25QdbL9

## Decisões fechadas
1. O ESP32 aciona a **botoeira (BOT) da central Rossi por um relé**, com contato seco. Não copiar o sinal de RF (controles Rossi são rolling code) e não soldar no controle.
2. **Sem solda**: jumpers, bornes de parafuso, protoboard ou shield com bornes.
3. **Sem fotocélula** (não usam e não querem). Cuidado extra ao fechar pelo app, sem sensor de obstáculo.
4. Login **com Google** (decidido em 25/11/2026, substituiu perfil + PIN). Quem pode abrir o portão está na lista `/permitidos` do banco (e-mail → nome), editada no console. Sem cadastro no app. Objetivo: log de **quem** abriu. O ESP32 tem usuário próprio (e-mail/senha) só para gravar online/histórico; quem valida a pessoa são as regras do banco, não o ESP32.
5. O sensor reed fica para depois (comprar). Quando chegar: 1 sensor perto do motor (portão fechado), 2º opcional.
6. Tudo o que for possível fica junto do motor, numa caixa plástica fechada.

## Arquitetura (resumo)
```
App/Web (Angular PWA, Vercel) --Firebase Auth (Google)--> Firebase RTDB
                                                                |  /comandos
ESP32 (no motor) <------ escuta /comandos, valida ---------------+
   |-- GPIO26 -> módulo relé -> COM→GND, NO→BOT (central Rossi)
   |-- (futuro) GPIO reed -> estado fechado/não fechado
   `-- escreve /estado e /historico (quem, quando, rssi)
```

## Mapa dos documentos
- @.claude/docs/hardware.md — motor, placa, ligação do relé, alimentação, sensor, cuidados.
- @.claude/docs/app-e-firebase.md — login, dados, regras, segurança dos comandos, telas.
- @.claude/docs/design-do-app.md — especificação visual detalhada do app (cores, tamanhos, estados). Reconstruir **igual ao protótipo** (`design/prototipo/Main.dc.html`).
- @.claude/docs/wifi.md — o problema do sinal no portão, como medir, soluções. Resultado do teste: estável em −75 a −77 dBm, 0 quedas em 18 min; suficiente, sem repetidor por ora.
- @.claude/docs/firmware.md — plano do firmware e o sketch de teste de Wi-Fi.
- @.claude/docs/atalhos.md — Siri/widget/Android: `POST /api/acionar` com chave por pessoa.
- @.claude/docs/roadmap.md — fases, pendências e perguntas em aberto.
