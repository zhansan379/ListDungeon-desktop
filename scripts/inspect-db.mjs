import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

const file = path.join(
  process.env.APPDATA ?? '',
  'com.listdungeon.desktop',
  process.argv[2] ?? 'listdungeon-mock.db',
);
const db = new DatabaseSync(file, { readOnly: true });
const version = db.prepare('PRAGMA user_version').get();
const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
  .all()
  .map((row) => row.name);
const count = (sql) => db.prepare(sql).get().n;
const result = {
  file,
  user_version: version.user_version,
  tables,
  counts: {
    task: count('SELECT COUNT(*) AS n FROM task WHERE deleted_at IS NULL'),
    deck: count('SELECT COUNT(*) AS n FROM deck WHERE deleted_at IS NULL'),
    card: count('SELECT COUNT(*) AS n FROM card WHERE deleted_at IS NULL'),
    review: count('SELECT COUNT(*) AS n FROM review'),
    event: count('SELECT COUNT(*) AS n FROM action_event'),
  },
};
console.log(JSON.stringify(result, null, 2));
db.close();
