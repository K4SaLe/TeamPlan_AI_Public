"""Manual recovery for soft-deleted projects. Default operation only counts objects."""
import argparse
from fastapi import HTTPException
from db import db
from storage import cleanup


def clean_project(pid, apply=False, stopped=False):
    if apply and not stopped:
        raise ValueError('진행 중인 전송이 모두 끝난 뒤 실행하세요.')
    with db() as c:
        project=c.execute('SELECT deleted_at FROM projects WHERE id=%s',(pid,)).fetchone()
        if not project or not project['deleted_at']:
            raise ValueError('논리 삭제된 프로젝트만 지정할 수 있습니다.')
        files=c.execute("""SELECT d.id,d.storage_key FROM deliverables d JOIN tasks t ON t.id=d.task_id
            WHERE t.project_id=%s AND d.kind='file' AND d.status<>'removed' ORDER BY d.id""",(pid,)).fetchall()
    failed=[]
    if apply:
        for row in files:
            if not row['storage_key'] or not cleanup(row['id'],row['storage_key']):
                failed.append(row['id'])
    return {'project_id':pid,'apply':apply,'count':len(files),'failed_ids':failed}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project_id',type=int)
    parser.add_argument('--apply',action='store_true')
    parser.add_argument('--transfers-stopped',action='store_true')
    args=parser.parse_args()
    try:
        result=clean_project(args.project_id,args.apply,args.transfers_stopped)
    except (ValueError,HTTPException) as exc:
        parser.exit(1,str(exc)+'\n')
    print(result)
    if result['failed_ids']: raise SystemExit(1)
