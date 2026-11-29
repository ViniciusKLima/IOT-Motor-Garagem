// ============================================================
// POST /api/acionar  (função da Vercel)
// Para atalhos sem login Google: Siri (iPhone), widget, Android.
//
// Cabeçalho:  Authorization: Bearer <chave da pessoa>
// Corpo JSON (opcional): { "pin": "123456" }  -> só de madrugada (1h-6h)
//
// Faz as MESMAS checagens das regras do banco:
//   - chave válida: /atalhos/{sha256(chave)} = "Nome" (só o hash fica no banco)
//   - madrugada (01:00-06:00 de Brasília): exige o PIN de /segredos/pinMadrugada,
//     exceto nos 30 s depois de um pulso (para dar para parar/fechar)
//   - ESP32 online (/estado/visto recente)
// Grava o comando em /comandos e ESPERA o ESP32 confirmar em /historico.
// Responde em texto (a Siri lê em voz alta) o que de fato aconteceu.
//
// Variável de ambiente na Vercel: FIREBASE_SERVICE_ACCOUNT = JSON da conta de serviço.
// ============================================================

import { createHash, timingSafeEqual } from 'node:crypto';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';

const DATABASE_URL = 'https://iot-motor-garagem-default-rtdb.firebaseio.com';
const ESPERA_CONFIRMACAO_MS = 9000;
const OFFLINE_APOS_MS = 30000;
// PIN errado: depois de 5 tentativas, a chave fica travada por 15 min (contra chute do PIN)
const MAX_ERROS_PIN = 5;
const TRAVA_PIN_MS = 15 * 60 * 1000;

function pinIgual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function banco() {
  if (!getApps().length) {
    const conta = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
    initializeApp({ credential: cert(conta), databaseURL: DATABASE_URL });
  }
  return getDatabase();
}

/** 01:00 às 05:59 no horário de Brasília (UTC-3). Igual às regras do banco. */
function madrugada(agora) {
  const msNoDia = (((agora - 3 * 3600000) % 86400000) + 86400000) % 86400000;
  return msNoDia >= 1 * 3600000 && msNoDia < 6 * 3600000;
}

function esperarConfirmacao(db, comandoId) {
  const consulta = db.ref('historico').orderByChild('comandoId').equalTo(comandoId);
  return new Promise((resolve) => {
    const aoChegar = (snap) => {
      clearTimeout(limite);
      consulta.off('child_added', aoChegar);
      resolve(snap.val());
    };
    const limite = setTimeout(() => {
      consulta.off('child_added', aoChegar);
      resolve(null);
    }, ESPERA_CONFIRMACAO_MS);
    consulta.on('child_added', aoChegar);
  });
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const responder = (status, texto) => res.status(status).send(texto);

  if (req.method !== 'POST') return responder(405, 'Use POST.');
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) return responder(500, 'Servidor sem configuração do Firebase.');

  const cabecalho = String(req.headers['authorization'] || '');
  const chave = cabecalho.startsWith('Bearer ') ? cabecalho.slice(7).trim() : '';
  if (chave.length < 32) return responder(401, 'Chave ausente ou inválida.');

  const db = banco();
  const hash = createHash('sha256').update(chave).digest('hex');
  const nome = (await db.ref(`atalhos/${hash}`).get()).val();
  if (typeof nome !== 'string' || !nome) return responder(403, 'Chave inválida ou cancelada.');

  const agora = Date.now();
  const [vistoSnap, ultimoPulsoSnap] = await Promise.all([
    db.ref('estado/visto').get(),
    db.ref('estado/ultimoPulsoTs').get(),
  ]);

  if (madrugada(agora)) {
    const ultimo = ultimoPulsoSnap.val();
    const pulsoRecente = typeof ultimo === 'number' && agora - ultimo < 30000;
    if (!pulsoRecente) {
      const corpo = typeof req.body === 'object' && req.body ? req.body : {};
      const falhasRef = db.ref(`atalhosFalhas/${hash}`);
      const falhas = (await falhasRef.get()).val() || { n: 0, ate: 0 };
      if (falhas.ate && agora < falhas.ate) {
        const min = Math.ceil((falhas.ate - agora) / 60000);
        return responder(429, `PIN errado muitas vezes. Tente de novo em ${min} min ou use o controle remoto.`);
      }
      const pin = String(corpo.pin ?? '').trim();
      if (!pin) return responder(428, 'Está de madrugada. Diga ou digite o PIN para abrir.');
      const certo = (await db.ref('segredos/pinMadrugada').get()).val();
      if (!pinIgual(pin, certo)) {
        const n = (falhas.ate && agora >= falhas.ate ? 0 : falhas.n || 0) + 1;
        const travar = n >= MAX_ERROS_PIN;
        await falhasRef.set({ n: travar ? 0 : n, ate: travar ? agora + TRAVA_PIN_MS : 0, ultima: agora });
        return responder(403, travar ? 'PIN incorreto. Atalho travado por 15 minutos.' : 'PIN incorreto.');
      }
      if (falhas.n) await falhasRef.remove();
    }
  }

  const visto = vistoSnap.val();
  if (typeof visto !== 'number' || agora - visto > OFFLINE_APOS_MS) {
    return responder(503, 'O portão está offline agora. Use o controle remoto.');
  }

  const novo = db.ref('comandos').push();
  await novo.set({ uid: `atalho-${hash.slice(0, 8)}`, nome, acao: 'acionar', ts: agora });

  const resultado = await esperarConfirmacao(db, novo.key);
  if (!resultado) return responder(504, 'Comando enviado, mas o portão não confirmou. Confira se ele mexeu.');
  if (resultado.resultado === 'ok') return responder(200, 'Pronto, portão acionado.');
  return responder(409, `O portão recusou o comando: ${resultado.resultado}.`);
}
