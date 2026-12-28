import { describe, expect, it } from 'vitest';
import { mesmoNomeCoreano } from './nomesCoreanos';

describe('mesmoNomeCoreano', () => {
  it.each([
    ['Kim Roah', '김로아'],
    ['Roah Kim', '김로아'],
    ['Monstera', '몬스테라'],
    ['Solche', '솔체'],
    ['Eungeuru', '은그루'],
    ['Lee Yeon-sun', '이연선'],
    ['Park Ji-Hoon', '박지훈'],
    ['Jang Green', '장그린'],
    ['Baekjua', '백주아'],
  ])('reconhece %s como %s', (latino, hangul) => {
    expect(mesmoNomeCoreano(latino, hangul)).toBe(true);
  });

  it.each([
    ['Dry Fish Girl', '건어물녀'],
    ['MARU COMICS', '피디님라부'],
    ['Aji', '아지'],
    ['Q10', '김로아'],
    ['Snap Studio', '三原社'],
  ])('não afirma que %s é %s', (latino, outro) => {
    expect(mesmoNomeCoreano(latino, outro)).toBe(false);
  });
});
