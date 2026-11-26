#!/usr/bin/env bash
# SessionEnd 훅(async). 끝난 세션의 기록 위치만 큐에 한 줄 덧붙이고 바로 끝낸다.
# 요약은 하지 않는다. 매일 밤 scripts/run.sh가 큐와 최근에 바뀐 기록을 함께 읽어 처리한다.
# 다이제스트 작업이 띄운 claude -p 안에서는 아무것도 하지 않는다(재귀 방지).
set -u
[ -n "${AGENT_WORK_DIGEST_CHILD:-}" ] && exit 0

state="${AWD_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/agent-work-digest}"
mkdir -p "$state" 2>/dev/null || exit 0

python3 -I -c '
import json, sys, time
try:
    d = json.load(sys.stdin)
except Exception:
    sys.exit(0)
rec = {
    "source": "claude_code",
    "session_id": d.get("session_id", ""),
    "transcript_path": d.get("transcript_path", ""),
    "cwd": d.get("cwd", ""),
    "reason": d.get("reason", ""),
    "ts": int(time.time()),
}
if rec["transcript_path"]:
    print(json.dumps(rec, ensure_ascii=False))
' >>"$state/queue.jsonl" 2>/dev/null
exit 0
