import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EpubGuardado } from '../types';

// Sem rede: repo.ts puxa sync e listas, e epubStorage puxa o supabaseClient.
vi.mock('../sync/sync', () => ({ syncNow: vi.fn(() => Promise.resolve()) }));
vi.mock('./listas', () => ({ sincronizarCatalogoDeObra: vi.fn(() => Promise.resolve()) }));
const arquivos = new Set<string>();
vi.mock('./epubStorage', () => ({
  enviarEpub: vi.fn(async (path: string) => void arquivos.add(path)),
  apagarEpubs: vi.fn(async (paths: string[]) => paths.forEach((p) => arquivos.delete(p))),
}));

const { apagarEpubs, enviarEpub } = await import('./epubStorage');
const { apagarEpubDaObra, descreverEpub, epubDesatualizado, epubsDaObra, faixaDeCapitulos, guardarEpubNaObra } = await import('./epubsObra');
const { createObra, updateObra } = await import('../db/repo');
const { db } = await import('../db/localDb');
type NovaObra = Parameters<typeof createObra>[0];

const DADOS = { publisher: 'Readhive', volume: null, primeiro: 1, ultimo: 10 };
const guardar = (id: string, over: Partial<typeof DADOS | { volume: number }> = {}, nome = 'Gato-Readhive_EN.epub') =>
  guardarEpubNaObra(id, new Blob(['epub']), nome, { ...DADOS, ...over });

async function novaObra(over: Partial<NovaObra> = {}): Promise<string> {
  return (await createObra({ titulo: 'Gato', tipo: 'Novel', ...over } as NovaObra)).id;
}
const lista = async (id: string): Promise<EpubGuardado[]> => epubsDaObra((await db.obras.get(id))!);

beforeEach(async () => {
  arquivos.clear();
  await db.obras.clear();
  await db.syncQueue.clear();
});

describe('EPUBs guardados na obra', () => {
  it('gerar a mesma combinação de novo deixa uma cópia só', async () => {
    const id = await novaObra();
    await guardar(id);
    await guardar(id, { publisher: ' readhive ' });
    await guardar(id, {}, 'Outro_Titulo-Readhive_EN.epub');
    expect(await lista(id)).toHaveLength(1);
    expect([...arquivos]).toEqual([(await lista(id))[0].path]);
    expect([...arquivos][0]).toContain('Outro_Titulo');
  });

  it('publisher ou volume diferente ganha a sua cópia, mesmo com nome de arquivo igual', async () => {
    const id = await novaObra();
    await guardar(id);
    await guardar(id, { volume: 1 });
    await guardar(id, { volume: 2 });
    await guardar(id, { publisher: '고양이' });
    await guardar(id, { volume: 2 });
    expect(await lista(id)).toHaveLength(4);
    expect(arquivos.size).toBe(4);
  });

  it('substitui a cópia de antes da lista e apaga o arquivo dela', async () => {
    const antigo = 'x/out/Gato-Readhive_EN.epub';
    arquivos.add(antigo);
    const id = await novaObra({ epub_path: antigo, kindle_site: 'Readhive', kindle_em: '2026-12-28T20:00:00Z' });
    expect((await lista(id))[0]).toMatchObject({ path: antigo, publisher: 'Readhive', volume: null });
    await guardar(id);
    expect(arquivos.has(antigo)).toBe(false);
    expect(arquivos.size).toBe(1);
    expect((await db.obras.get(id))!.epub_path).toBeNull();
  });

  it('mantém a cópia antiga quando a nova é de outro volume', async () => {
    const antigo = 'x/out/Gato-Readhive_EN.epub';
    arquivos.add(antigo);
    const id = await novaObra({ epub_path: antigo, kindle_site: 'Readhive' });
    await guardar(id, { volume: 2 });
    expect((await lista(id)).map((e) => e.path)).toContain(antigo);
    expect(arquivos.size).toBe(2);
  });

  it('marcar e desmarcar Kindle não muda os dados dos EPUBs', async () => {
    const antigo = { epub_path: 'x/out/a.epub', kindle_site: 'Readhive', kindle_primeiro_capitulo: 1, kindle_ultimo_capitulo: 127 };
    const id = await novaObra({ ...antigo, kindle_em: '2026-12-28T20:00:00Z' });
    await guardar(id, { volume: 2 });
    const antes = await lista(id);
    await updateObra(id, { kindle_em: null });
    expect(await lista(id)).toEqual(antes);
    expect(antes.map((e) => e.ultimo).sort()).toEqual([10, 127]);
  });

  it('não mexe na lista quando o envio falha', async () => {
    const id = await novaObra();
    await guardar(id);
    const antes = await lista(id);
    vi.mocked(enviarEpub).mockRejectedValueOnce(new Error('sem rede'));
    await expect(guardar(id)).rejects.toThrow('sem rede');
    expect(await lista(id)).toEqual(antes);
  });

  it('apaga só a cópia pedida, e ela continua na lista se o arquivo não sair', async () => {
    const id = await novaObra();
    await guardar(id, { volume: 1 });
    await guardar(id, { volume: 2 });
    const alvo = (await lista(id)).find((e) => e.volume === 1)!;
    vi.mocked(apagarEpubs).mockRejectedValueOnce(new Error('sem rede'));
    await expect(apagarEpubDaObra(id, alvo)).rejects.toThrow('sem rede');
    expect(await lista(id)).toHaveLength(2);
    await apagarEpubDaObra(id, alvo);
    expect((await lista(id)).map((e) => e.volume)).toEqual([2]);
    expect(arquivos.size).toBe(1);
  });

  it('manda a lista para o Supabase pela fila', async () => {
    const id = await novaObra();
    await updateObra(id, { serie: 'Saga' });
    await guardar(id, { volume: 1.5 });
    const ultima = (await db.syncQueue.toArray()).at(-1)!;
    expect(ultima.payload).toMatchObject({ serie: 'Saga', epubs: [{ publisher: 'Readhive', volume: 1.5 }] });
  });
});

describe('descrição e capítulos', () => {
  const epub = { id: '1', path: 'p', ...DADOS, volume: 2, gerado_em: '2026-12-28T15:00:00Z', tamanho: 866197 };

  it('mostra só as partes conhecidas', () => {
    expect(descreverEpub(epub)).toBe('Readhive · vol. 2 · ch. 1 to 10 · 28/12/2026 · 846 KB');
    expect(descreverEpub({ ...epub, publisher: null, volume: null, ultimo: null, gerado_em: null, tamanho: null })).toBe('No publisher');
  });

  it('tira a faixa dos números dos títulos', () => {
    expect(faixaDeCapitulos([{ numero: null }, { numero: 2 }, { numero: 10.5 }])).toEqual({ primeiro: 2, ultimo: 10.5 });
    expect(faixaDeCapitulos([{ numero: null }])).toEqual({ primeiro: null, ultimo: null });
  });

  it('avisa de capítulos novos pelo EPUB que vai mais longe, sem depender do Kindle', () => {
    const obra = { kindle_em: null, epubs: [epub, { ...epub, volume: 3, ultimo: 20 }] };
    expect(epubDesatualizado({ ...obra, ultimo_capitulo_lancado: 21 })).toBe(true);
    expect(epubDesatualizado({ ...obra, ultimo_capitulo_lancado: 20 })).toBe(false);
    expect(epubDesatualizado({ ...obra, ultimo_capitulo_lancado: null })).toBe(false);
    expect(epubDesatualizado({ epubs: null, ultimo_capitulo_lancado: 21 })).toBe(false);
  });
});
