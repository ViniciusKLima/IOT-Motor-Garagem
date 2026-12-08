// Rodar (dentro de web/): node --experimental-strip-types --test testes/ceu.test.mjs testes/estado-portao.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { ceuEm } from '../src/app/ceu.ts';

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const distancia = (a, b) => Math.max(...rgb(a).map((v, i) => Math.abs(v - rgb(b)[i])));

test('13h: céu azul forte, sem tom de pôr do sol', () => {
  const c = ceuEm(13);
  for (const cor of c.ceu) {
    const [r, , b] = rgb(cor);
    assert.ok(b > r, cor);
  }
  assert.ok(c.sol && !c.lua && !c.luzesAcesas);
});

test('17h45: horizonte quente (pôr do sol)', () => {
  const [r, , b] = rgb(ceuEm(17.75).ceu[2]);
  assert.ok(r > b);
});

test('meia-noite: escuro, com estrelas, lua e luzes acesas', () => {
  const c = ceuEm(0);
  assert.ok(rgb(c.ceu[0]).every((v) => v < 40));
  assert.ok(c.estrelas > 0.9 && c.lua && !c.sol && c.luzesAcesas);
});

test('muda aos poucos: 2 minutos nunca dão salto grande de cor', () => {
  for (let m = 0; m < 24 * 60; m += 2) {
    const a = ceuEm(m / 60);
    const b = ceuEm((m + 2) / 60);
    for (let k = 0; k < 3; k++) assert.ok(distancia(a.ceu[k], b.ceu[k]) <= 12, `${m / 60}h`);
    assert.ok(distancia(a.parede, b.parede) <= 12, `${m / 60}h parede`);
  }
});

test('sol sobe e desce: mais alto perto do meio-dia', () => {
  assert.ok(ceuEm(12).sol.y < ceuEm(8).sol.y);
  assert.ok(ceuEm(12).sol.y < ceuEm(17).sol.y);
});

test('sol e lua nunca passam por trás do telhado', () => {
  // telhado da cena: bico em (180,18), beirais em y=70 de x=26 a x=334
  const telhado = (x) => (x < 26 || x > 334 ? 70 : 18 + 52 * (Math.abs(x - 180) / 154));
  for (let m = 0; m < 24 * 60; m += 5) for (const xIni of [30, 170, 200]) {
    const c = ceuEm(m / 60, -10, xIni);
    for (const a of [c.sol, c.lua]) {
      if (!a) continue;
      for (let dx = -a.r; dx <= a.r; dx += 1) {
        const baixo = a.y + Math.sqrt(a.r * a.r - dx * dx);
        assert.ok(baixo < telhado(a.x + dx), `${m / 60}h`);
      }
      assert.ok(a.x - a.r > 0 && a.x + a.r < 360 && a.y - a.r > -36, `${m / 60}h fora da tela`);
    }
  }
});
