from pathlib import Path
from db import db, global_lock

MIGRATIONS = sorted(Path(__file__).with_name('migrations').glob('*.sql'))
SCHEMA = MIGRATIONS[0]
VERSION = len(MIGRATIONS)

def apply_pending(c, version):
    if not 0 <= version <= VERSION:
        raise RuntimeError('지원하지 않는 DB 버전입니다.')
    for path in MIGRATIONS[version:]:
        # Migration files contain ordinary DDL statements, no function bodies.
        for sql in path.read_text(encoding='utf-8').split(';'):
            if sql.strip():
                c.execute(sql)

def migrate():
    with db() as c:
        global_lock(c,71001)
        c.execute('CREATE SCHEMA IF NOT EXISTS teamplan')
        c.execute('REVOKE ALL ON SCHEMA teamplan FROM PUBLIC')
        exists=c.execute("SELECT to_regclass('teamplan.schema_version') AS name").fetchone()['name']
        version=c.execute('SELECT max(version) AS v FROM schema_version').fetchone()['v'] if exists else 0
        apply_pending(c,version)

if __name__=='__main__':
    migrate()
    print(f'TeamPlan schema v{VERSION} ready')
