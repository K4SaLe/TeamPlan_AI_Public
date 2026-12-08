"""TeamPlan AI 원클릭 실행기.

    python run.py           # backend/.env 에 DATABASE_URL 이 있으면 Supabase, 없으면 로컬(SQLite) 모드
    python run.py --local   # 무조건 로컬(SQLite) 모드
    python run.py --db      # 무조건 Supabase(PostgreSQL) 모드

백엔드(8000)와 프론트엔드(5173)를 함께 켜고 브라우저를 엽니다. 종료는 Ctrl+C.
"""
import os, subprocess, sys, time, socket, shutil, webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / 'backend'
FRONTEND = ROOT / 'frontend'
WIN = os.name == 'nt'
NPM = 'npm.cmd' if WIN else 'npm'
URL = 'http://127.0.0.1:5173'


def log(msg):
    print(f'[run] {msg}', flush=True)


def port_busy(port):
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(('127.0.0.1', port)) == 0


def wait_port(port, seconds, procs):
    end = time.time() + seconds
    while time.time() < end:
        if port_busy(port):
            return True
        if any(p.poll() is not None for p in procs):
            return False
        time.sleep(0.3)
    return False


def env_has_db():
    env = BACKEND / '.env'
    if not env.exists():
        return False
    for line in env.read_text(encoding='utf-8-sig').splitlines():
        k, sep, v = line.partition('=')
        if sep and k.strip() == 'DATABASE_URL' and v.strip().strip('"\''):
            return True
    return bool(os.getenv('DATABASE_URL'))


def ensure_python_deps():
    try:
        import fastapi, uvicorn, multipart, httpx, psycopg  # noqa: F401
    except ImportError:
        log('Python 패키지를 설치합니다 (최초 1회)...')
        subprocess.check_call([sys.executable, '-m', 'pip', 'install', '-r', 'requirements.txt'], cwd=BACKEND)


def ensure_node_deps():
    if not shutil.which(NPM):
        sys.exit('[run] Node.js(npm)를 찾을 수 없습니다. Node 22.12 이상을 설치하거나 PATH를 확인하세요.')
    if not (FRONTEND / 'node_modules' / '.bin').exists():
        log('프론트엔드 패키지를 설치합니다 (최초 1회, npm ci)...')
        subprocess.check_call([NPM, 'ci'], cwd=FRONTEND)


def stop(procs):
    for p in procs:
        if p.poll() is None:
            if WIN:
                subprocess.run(['taskkill', '/T', '/F', '/PID', str(p.pid)],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            else:
                p.terminate()
    for p in procs:
        try:
            p.wait(5)
        except subprocess.TimeoutExpired:
            p.kill()


def main():
    args = set(sys.argv[1:])
    use_db = '--db' in args or ('--local' not in args and env_has_db())

    for port in (8000, 5173):
        if port_busy(port):
            sys.exit(f'[run] {port} 포트가 이미 사용 중입니다. 이전에 켠 서버 터미널을 Ctrl+C로 끄고 다시 실행하세요.')

    ensure_python_deps()
    ensure_node_deps()

    if use_db:
        log('모드: Supabase(PostgreSQL) — DB 마이그레이션 확인 중...')
        subprocess.check_call([sys.executable, 'migrate.py'], cwd=BACKEND)
        backend_cmd = [sys.executable, '-m', 'uvicorn', 'main:app', '--host', '127.0.0.1',
                       '--port', '8000', '--workers', '1', '--no-access-log']
    else:
        log('모드: 로컬(SQLite, Supabase 불필요) — 데이터는 .work-local/ 에 저장됩니다.')
        backend_cmd = [sys.executable, 'run_local.py']

    procs = []
    try:
        procs.append(subprocess.Popen(backend_cmd, cwd=BACKEND))
        if not wait_port(8000, 40, procs):
            sys.exit('[run] 백엔드가 시작되지 않았습니다. 위의 오류 메시지를 확인하세요.')
        log('백엔드 OK → http://127.0.0.1:8000/api/health')

        procs.append(subprocess.Popen([NPM, 'run', 'dev'], cwd=FRONTEND))
        if not wait_port(5173, 60, procs):
            sys.exit('[run] 프론트엔드가 시작되지 않았습니다. 위의 오류 메시지를 확인하세요.')

        print('\n' + '=' * 56)
        print(f'  TeamPlan AI 실행 중 →  {URL}')
        if not use_db:
            print(f"  가입 코드: {os.getenv('TEAMPLAN_SIGNUP_CODE') or '.env 값 또는 local1234'}")
        print('  종료하려면 이 창에서 Ctrl+C')
        print('=' * 56 + '\n', flush=True)
        webbrowser.open(URL)

        while all(p.poll() is None for p in procs):
            time.sleep(0.5)
        log('서버 하나가 종료되어 모두 정리합니다.')
    except KeyboardInterrupt:
        log('종료합니다...')
    finally:
        stop(procs)


if __name__ == '__main__':
    main()
