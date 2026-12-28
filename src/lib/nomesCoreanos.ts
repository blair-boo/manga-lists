/**
 * Compara um nome em hangul com um em escrita latina pelo som das consoantes.
 * As romanizações variam muito nas vogais ("Jung", "Jeong", "Chung") e pouco
 * nas consoantes, então só elas entram na conta.
 */

// Na ordem do Unicode. K, T, P e C juntam os sons que as romanizações trocam
// entre si (g/k, d/t, b/p, j/ch); "nk" é o "ng" do fim da sílaba.
const INICIAIS = ['k', 'k', 'n', 't', 't', 'r', 'm', 'p', 'p', 's', 's', '', 'c', 'c', 'c', 'k', 't', 'p', 'h'];
const FINAIS = [
  '', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'r', 'k', 'm', 'p', 'r', 'r', 'p', 'r',
  'm', 'p', 'p', 't', 't', 'nk', 't', 't', 'k', 't', 'p', 't',
];

const semRepetir = (consoantes: string) => consoantes.replace(/(.)\1+/g, '$1');

/** Consoantes de um nome todo em hangul; null quando há outra escrita no meio. */
function consoantesDoHangul(nome: string): string | null {
  const silabas = [...nome.normalize('NFC').replace(/\s+/g, '')];
  if (silabas.length === 0 || !silabas.every((s) => s >= '가' && s <= '힣')) return null;
  const sons = silabas.map((s) => {
    const indice = s.charCodeAt(0) - 0xac00;
    return INICIAIS[Math.floor(indice / 588)] + FINAIS[indice % 28];
  });
  return semRepetir(sons.join(''));
}

function consoantesDoLatino(palavras: string[]): string {
  const sons = palavras.map((p) =>
    p
      // Sobrenomes cuja grafia usual não segue a pronúncia (이, 임, 박).
      .replace(/^(lee|rhee)$/, 'i')
      .replace(/^lim$/, 'im')
      .replace(/^park$/, 'pak')
      .replace(/ch|j|z/g, 'C')
      .replace(/sh/g, 's')
      .replace(/x/g, 'ks')
      // "h" mudo no fim da sílaba ("Roah", "Ahbin").
      .replace(/([aeiou])h(?![aeiouyw])/g, '$1')
      .replace(/[gqc]/g, 'k')
      .replace(/d/g, 't')
      .replace(/[bfv]/g, 'p')
      .replace(/l/g, 'r')
      .replace(/[^kntrmpshC]/g, '')
      .toLowerCase()
  );
  return semRepetir(sons.join(''));
}

/** O nome latino é a romanização do nome em hangul, com o sobrenome antes ou depois. */
export function mesmoNomeCoreano(latino: string, hangul: string): boolean {
  const alvo = consoantesDoHangul(hangul);
  // Uma consoante só ("Aji", "Ara") casa com nomes demais para servir de prova.
  if (!alvo || alvo.length < 2) return false;
  const palavras = latino.normalize('NFD').replace(/[\u0300-\u036f'’-]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (palavras.some((p) => /\d/.test(p))) return false;
  return palavras.some((_, i) => consoantesDoLatino([...palavras.slice(i), ...palavras.slice(0, i)]) === alvo);
}
