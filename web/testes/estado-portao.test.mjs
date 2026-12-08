// Rodar (dentro de web/): node --experimental-strip-types --test testes/ceu.test.mjs testes/estado-portao.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { faseComSensor, reproduzir } from '../src/app/estado-portao.ts';

const CURSO = 9000;
const T = 1_000_000;
const p = (id, seg, fechadoAntes) => ({ id, ts: T + seg * 1000, fechadoAntes });
const rodar = (...pulsos) => reproduzir(pulsos, CURSO);
const acoes = (r) => [...r.acoes.values()];
// sensorDesde = segundo em que o sensor mudou pela última vez
const fase = (r, seg, sensor, sensorDesde = -100) =>
  faseComSensor(r.m, T + seg * 1000, CURSO, sensor, T + sensorDesde * 1000);

test('teste real de 08/12: abre, para com o sensor ainda encostado, fecha', () => {
  const r = rodar(p('a', 0, true), p('b', 2.9, true));
  assert.deepEqual(acoes(r), ['abrir', 'parar']);
  assert.equal(fase(r, 3, true), 'parado'); // sensor ainda não soltou
  assert.equal(fase(r, 5, false, 3.2), 'parado');
  const r2 = rodar(p('a', 0, true), p('b', 2.9, true), p('c', 45, false));
  assert.deepEqual(acoes(r2), ['abrir', 'parar', 'fechar']);
  assert.equal(fase(r2, 46, false, 3.2), 'fechando');
  assert.equal(fase(r2, 50, true, 49), 'fechado');
});

test('parado no começo com o ímã ainda encostado: o toque seguinte fecha', () => {
  const r = rodar(p('a', 0, true), p('b', 2, true), p('c', 20, true));
  assert.deepEqual(acoes(r), ['abrir', 'parar', 'fechar']);
});

test('abrindo: o sensor demora a soltar e a tela continua abrindo', () => {
  assert.equal(fase(rodar(p('a', 0, true)), 3, true), 'abrindo');
});

test('fechando um pouco mais devagar que o previsto não pisca "aberto"', () => {
  const r = rodar(p('a', 0, true), p('b', 30, false));
  assert.equal(fase(r, 40, false, 3), 'fechando');
  assert.equal(fase(r, 41, true, 40.5), 'fechado');
  assert.equal(fase(r, 60, false, 3), 'aberto'); // nunca chegou
});

test('toque depois do tempo previsto, com o portão ainda fechando, é "parar"', () => {
  const r = rodar(p('a', 0, true), p('b', 30, false), p('c', 40, false));
  assert.deepEqual(acoes(r), ['abrir', 'fechar', 'parar']);
});

test('parado no meio e fechado pelo controle: vira fechado, e o próximo toque abre', () => {
  const r = rodar(p('a', 0, true), p('b', 6, false));
  assert.equal(fase(r, 30, true, 25), 'fechado');
  assert.deepEqual(acoes(rodar(p('a', 0, true), p('b', 6, false), p('c', 40, true))), ['abrir', 'parar', 'abrir']);
});

test('parado bem no começo e fechado pelo controle: o sensor encostou depois, então fechou', () => {
  const r = rodar(p('a', 0, true), p('b', 3.8, false));
  assert.equal(fase(r, 30, true, 20), 'fechado');
});

test('aberto pelo controle: sensor solto com estimativa fechada', () => {
  assert.equal(fase(rodar(), 10, false, 5), 'aberto');
  assert.deepEqual(acoes(rodar(p('a', 100, false))), ['fechar']);
});
