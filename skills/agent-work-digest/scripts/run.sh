#!/usr/bin/env bash
# cron 진입점. local/config.env를 읽고, 겹쳐 실행되지 않게 잠근 뒤 digest.py를 돌린다.
#   scripts/run.sh --if-due         # cron용: 매시간 불러도 하루 한 번만 처리한다(오늘 0시 전까지)
#   scripts/run.sh                  # 지난 처리 이후 ~ 오늘 0시 전 기록을 처리하고 위키 staging/에 올린다
#   scripts/run.sh --dry-run        # 올리지 않고 결과만 상태 폴더에 쓴다(커서도 그대로)
#   scripts/run.sh --since-hours 48 # 커서가 없을 때 처음 볼 범위(기본 24시간)
set -euo pipefail

skill_dir="$(cd "$(dirname "$0")/.." && pwd)"
if [ -f "$skill_dir/local/config.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$skill_dir/local/config.env"
  set +a
fi

# 이 작업이 띄우는 claude -p와 그 하위 프로세스에서 SessionEnd 훅이 다시 큐를 쌓지 않게 한다.
export AGENT_WORK_DIGEST_CHILD=1
export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"

state="${AWD_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/agent-work-digest}"
export AWD_STATE_DIR="$state"
mkdir -p "$state/logs"

exec 9>"$state/lock"
if ! flock -n 9; then
  echo "다른 다이제스트 작업이 실행 중이라 건너뜀" >&2
  exit 0
fi

log="$state/logs/$(date +%Y-%m).log"
set +e
out=$(python3 -I "$skill_dir/scripts/digest.py" --skill-dir "$skill_dir" "$@" 2>&1)
rc=$?
set -e
# --if-due로 매시간 깨어나 할 일이 없으면 아무것도 출력하지 않으므로 로그도 남기지 않는다
if [ -n "$out" ] || [ "$rc" -ne 0 ]; then
  { echo "===== $(date -Is) run.sh $*"; printf '%s\n' "$out"; echo "===== 종료 코드 $rc"; } >>"$log"
  printf '%s\n' "$out"
fi
exit "$rc"
