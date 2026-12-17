import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite, SqliteRepository, type WaSqliteOptions } from '@aiao/rx-adapter-wa-sqlite';
import { BOM_ENTITIES, rxDBPluginBom } from '@aiao/rxdb-plugin-bom';

export const createBomDatabase = (databaseName: string): AiaoRx => {
  const rxdb = new AiaoRx({
    dbName: databaseName,
    entities: [...BOM_ENTITIES],
    sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
  });
  rxdb.use(rxDBPluginBom);
  rxdb.adapter(
    'wa-sqlite',
    db =>
      new AiaoRxAdapterWaSqlite(db, {
        vfs: 'IDBBatchAtomicVFS',
        async: true,
        worker: false,
        wasmPath: '/wa-sqlite/wa-sqlite-async.wasm',
        batchTimeout: 1,
        repositories: { BomRepository: SqliteRepository } as unknown as WaSqliteOptions['repositories']
      })
  );
  return rxdb;
};
