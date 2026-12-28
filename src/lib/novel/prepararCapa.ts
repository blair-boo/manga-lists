/** Tamanho da tela do Kindle Paperwhite 3, usado na capa e nos metadados. */
export const LARGURA_CAPA = 1072;
export const ALTURA_CAPA = 1448;

/**
 * Coloca a imagem inteira no tamanho da capa, em JPEG. Quando a proporção é
 * outra, a sobra é preenchida com a própria imagem desfocada: nada é cortado
 * nem esticado.
 */
export async function prepararCapa(imagem: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(imagem);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = LARGURA_CAPA;
    canvas.height = ALTURA_CAPA;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare the cover image.');
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, LARGURA_CAPA, ALTURA_CAPA);

    // Desfoque por redução e ampliação: ctx.filter não existe no Safari antigo.
    const mini = document.createElement('canvas');
    mini.width = 12;
    mini.height = 16;
    mini.getContext('2d')?.drawImage(bitmap, 0, 0, mini.width, mini.height);
    ctx.drawImage(mini, 0, 0, LARGURA_CAPA, ALTURA_CAPA);

    const escala = Math.min(LARGURA_CAPA / bitmap.width, ALTURA_CAPA / bitmap.height);
    const largura = Math.round(bitmap.width * escala);
    const altura = Math.round(bitmap.height * escala);
    ctx.drawImage(bitmap, Math.round((LARGURA_CAPA - largura) / 2), Math.round((ALTURA_CAPA - altura) / 2), largura, altura);

    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not prepare the cover image.'))), 'image/jpeg', 0.9)
    );
  } finally {
    bitmap.close();
  }
}
