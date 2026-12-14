import Dexie, { type EntityTable } from 'dexie';
import type {
  Fonte,
  ListaItem,
  Obra,
  ReaderCapitulo,
  ReaderFonte,
  ReaderObra,
  SyncQueueItem,
} from '../types';

interface MetaItem {
  key: string;
  value: string;
}

class LocalDb extends Dexie {
  obras!: EntityTable<Obra, 'id'>;
  fontes!: EntityTable<Fonte, 'id'>;
  listas!: EntityTable<ListaItem, 'id'>;
  syncQueue!: EntityTable<SyncQueueItem, 'id'>;
  meta!: EntityTable<MetaItem, 'key'>;
  // Os nomes destas tabelas TÊM que ser iguais aos do Supabase: applyMutation
  // (sync.ts) faz `supabase.from(item.entity)` direto com o nome da entidade.
  reader_obras!: EntityTable<ReaderObra, 'id'>;
  reader_fontes!: EntityTable<ReaderFonte, 'id'>;
  reader_capitulos!: EntityTable<ReaderCapitulo, 'id'>;

  constructor() {
    super('manga-lists');
    this.version(1).stores({
      obras: 'id, titulo, tipo, status_leitura, status_publicacao, atualizado_em',
      fontes: 'id, obra_id, status_aprovacao',
      listas: 'id, categoria',
      syncQueue: '++id, entity, recordId, createdAt',
      meta: 'key',
    });
    // v2 declara SÓ as tabelas novas — o Dexie funde este bloco sobre o v1, que
    // precisa continuar aqui: apagá-lo zeraria as instalações existentes.
    this.version(2).stores({
      reader_obras: 'id, obra_id, concluido, estado, atualizado_em',
      reader_fontes: 'id, reader_obra_id, ordem',
      reader_capitulos: 'id, reader_obra_id, obra_id, estado, disponivel_em',
    });
    // v3 só acrescenta o índice de `chave` (a identidade do capítulo passou a
    // ser ela, não a URL — ver migration 0022). Os blocos anteriores continuam
    // aqui: o Dexie funde as versões, e apagá-los zeraria instalações antigas.
    this.version(3).stores({
      reader_capitulos: 'id, reader_obra_id, obra_id, estado, disponivel_em, chave',
    });
  }
}

export const db = new LocalDb();

export async function getLastSyncedAt(entity: string): Promise<string | null> {
  const row = await db.meta.get(`lastSyncedAt:${entity}`);
  return row?.value ?? null;
}

export async function setLastSyncedAt(entity: string, iso: string): Promise<void> {
  await db.meta.put({ key: `lastSyncedAt:${entity}`, value: iso });
}

export async function enqueueMutation(item: Omit<SyncQueueItem, 'id' | 'createdAt'>): Promise<void> {
  await db.syncQueue.add({ ...item, createdAt: new Date().toISOString() });
}

// Tempo máximo de uma leitura trivial do IndexedDB antes de considerar a
// conexão travada. Uma leitura de uma linha leva milissegundos.
const TEMPO_MAXIMO_LEITURA_LOCAL_MS = 4_000;

async function leituraRespondeu(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), TEMPO_MAXIMO_LEITURA_LOCAL_MS);
  });
  try {
    return await Promise.race([db.meta.get('saude').then(() => true), limite]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Confere se o IndexedDB ainda responde e, se não, fecha e reabre a conexão.
 *
 * No iOS, quando o app vai pro fundo (ex.: troca pra aba do comix.to pra usar o
 * bookmarklet), o Safari pode derrubar ou congelar a conexão com o IndexedDB.
 * Na volta, toda leitura/escrita do Dexie fica pendurada sem erro: o sync fica
 * em "Syncing…" pra sempre, salvar fica em "Saving…" e as listas não carregam.
 * Reabrir a conexão resolve quando a causa é a conexão perdida. Se ainda assim
 * não responder, outra aba do app provavelmente está segurando uma transação
 * (aba congelada no fundo) e só fechar essa aba resolve: devolve false.
 */
export async function verificarBancoLocal(): Promise<boolean> {
  if (await leituraRespondeu()) return true;
  console.warn('IndexedDB não respondeu, reabrindo a conexão');
  try {
    db.close();
    await db.open();
  } catch (err) {
    console.error('Falha ao reabrir o IndexedDB', err);
    return false;
  }
  return leituraRespondeu();
}
