---
name: agent-work-digest
description: Use when setting up, running, debugging, or tuning the nightly job that turns AI coding agent session records (Claude Code transcripts, auto memory) into one daily digest file in the LLM wiki's staging/ folder without being asked — "다이제스트 설정", "자동 위키 저장", "세컨드 브레인 수확기", "다이제스트가 안 올라가", "보류된 다이제스트", "입력원 추가(Codex 등)". Not for saving one conversation on request; that is add-to-llm-wiki.
---

# Agent Work Digest

에이전트와 한 작업 기록에서 오래 남길 만한 것(결정, 트러블슈팅, 재사용 기술 지식, 완료한 일)만 골라, 하루에 파일 하나(`staging/YYYY-MM-DD-agent-work-digest.md`)로 LLM 위키 저장소에 올린다. 사용자가 요청하지 않아도 매일 밤 cron으로 돈다.

**사람 검토 없이 위키 원본에 들어간다고 가정한다**(위키의 staging 자동 승격). 그래서 넣는 쪽이 품질과 안전을 지킨다: 기준은 엄격하게, 애매하면 넣지 않음, 넣을 것이 없는 날은 파일을 만들지 않음, 비밀값 검사에 하나라도 걸리면 올리지 않고 로컬에 보류.

## 구성

| 경로 | 역할 |
| --- | --- |
| `hooks/enqueue-session.sh` | `SessionEnd` 훅(async). 끝난 세션의 기록 경로만 큐에 한 줄 추가. 요약하지 않음 |
| `scripts/run.sh` | cron 진입점. `local/config.env` 읽기, 잠금, 재귀 방지 환경변수, 로그 |
| `scripts/digest.py` | 수집 → 1단계 추출 → 2단계 정리·중복 제거 → 마크다운 → 비밀값 검사 → 업로드/보류 → 커서 저장 |
| `prompts/extract.md`, `prompts/compose.md` | 두 단계의 시스템 프롬프트(넣는 기준·빼는 기준) |
| `secret-patterns.default.txt` | 범용 차단 정규식(사설·공인 IP, 주소 속 계정, 개인 키, 키=값, 이메일) |
| `local/`(추적 안 함) | `config.env`(위키 저장소 등), `secret-patterns.txt`(사내 도메인 등 환경 전용 차단 패턴) |

상태는 `~/.local/state/agent-work-digest/`(`AWD_STATE_DIR`)에 둔다: `cursor.json`(파일별 읽은 위치), `queue.jsonl`, `runs.jsonl`(실행마다 결과·비용), `held/`(보류된 다이제스트), `dry-run/`, `logs/`.

## 동작 요점

- **수집**: 지난 실행 이후 바뀐 `~/.claude/projects/*/*.jsonl`과 큐에 든 기록을 파일별 바이트 커서부터 읽는다. 하위 에이전트 기록(`isSidechain`), 도구 입출력, 사고 과정, `<system-reminder>`는 버리고 사용자 말·에이전트 답·세션 알림만 남긴다. 오래 열려 있는 세션도 SessionEnd를 기다리지 않고 매일 처리된다(큐는 보조 신호).
- **두 단계 LLM**: 1단계(`AWD_EXTRACT_MODEL`, 기본 sonnet)가 묶음별로 후보를 뽑고, 2단계(`AWD_COMPOSE_MODEL`, 기본 opus)가 위키 `index.md`·`indexes/*`와 최근 14일 다이제스트 제목을 보고 중복을 빼고 최대 `AWD_MAX_ITEMS`개로 줄인다. 둘 다 `--json-schema`로 구조화 출력.
- **재귀 방지**: `claude -p`에 `--settings '{"disableAllHooks":true}'`, `--tools ""`, `--strict-mcp-config`, `--no-session-persistence`(이 작업의 대화가 기록에 남지 않음), 그리고 `AGENT_WORK_DIGEST_CHILD=1`(훅이 이 값을 보면 아무것도 안 함).
- **하루 경계**: 오늘 0시 이후의 메시지·메모리 변경은 다음 날로 넘긴다(파일 커서도 그 줄 앞에서 멈춤).
- **커서**: 업로드 성공, 넣을 것 없음, 보류일 때 저장한다. 업로드나 LLM 호출이 실패하면 저장하지 않아 다음 밤에 다시 처리한다. `--dry-run`은 커서를 건드리지 않는다.
- **비밀값 검사**: `gitleaks stdin`과 정규식(기본 + `local/`)을 최종 마크다운에 돌린다. 걸리면 `held/`에 파일과 `.problems.txt`를 남기고 종료 코드 3. gitleaks가 없으면 보류한다(`AWD_ALLOW_NO_GITLEAKS=1`로만 끔).

## 설치

1. `gitleaks`를 PATH(예: `~/.local/bin`)에 둔다. GitHub 릴리스의 checksums로 확인한다.
2. `local/config.env`를 만든다.
   ```bash
   LLM_WIKI_REPO=owner/llm-wiki   # 필수
   AWD_TZ=Asia/Seoul              # 날짜 기준 시간대(서버가 UTC일 때)
   ```
   cron에는 대화형 로그인이 없으므로 `claude setup-token`으로 장기 토큰을 만들어 같은 파일에 `CLAUDE_CODE_OAUTH_TOKEN=...`으로 넣고 `chmod 600`으로 둔다(API 키를 쓰면 `ANTHROPIC_API_KEY`). 토큰을 셸 기록에 남기지 않으려면:
   ```bash
   read -rs t && printf 'CLAUDE_CODE_OAUTH_TOKEN=%s\n' "$t" >> local/config.env && unset t
   ```
3. `local/secret-patterns.txt`에 사내 도메인·호스트 이름 정규식을 한 줄에 하나씩 둔다.
4. 시험: `scripts/run.sh --collect-only --since-hours 24`(LLM 없이 수집만) → `scripts/run.sh --dry-run --since-hours 24`(LLM까지, 업로드 없이 `dry-run/`에 씀). 오늘 기록까지 보려면 `--include-today`.
5. `~/.claude/settings.json`의 `hooks`에 추가:
   ```json
   "SessionEnd": [{"hooks": [{"type": "command", "async": true, "timeout": 10,
     "command": "bash \"$HOME/.claude/skills/agent-work-digest/hooks/enqueue-session.sh\""}]}]
   ```
6. crontab: 매시간 `--if-due`로 부른다. 컴퓨터가 밤에 꺼져 있어도 켜진 뒤 첫 정시에 밀린 날을 처리한다.
   ```
   7 * * * * $HOME/.claude/skills/agent-work-digest/scripts/run.sh --if-due >/dev/null 2>&1
   ```
   `--if-due`는 오늘 이미 처리했거나 `AWD_EARLIEST_HOUR`(기본 4시, `AWD_TZ` 기준) 전이거나 오늘 `AWD_MAX_FAILURES_PER_DAY`(기본 3)번 실패했으면 아무것도 하지 않는다. 처리 범위는 지난 처리의 끝부터 **오늘 0시 전까지**라서 하루가 닫힌 뒤에만 들어가고, 다이제스트 날짜는 어제다. 며칠 밀렸으면 한 파일에 몰아서 넣고 머리말에 기간을 적는다.

첫 정식 실행은 커서가 없어 어제 하루(오늘 0시 전 24시간)만 본다.

## 설정값(환경변수 또는 `local/config.env`)

| 변수 | 기본 | 뜻 |
| --- | --- | --- |
| `LLM_WIKI_REPO` | (필수) | 올릴 위키 저장소 `owner/name` |
| `AWD_WIKI_BRANCH` | `main` | |
| `AWD_SOURCES` | `claude_code,claude_memory` | 쓸 입력원 |
| `AWD_EXTRACT_MODEL` / `AWD_COMPOSE_MODEL` | `sonnet` / `opus` | |
| `AWD_MAX_BUDGET_USD` | `3` | `claude -p` 호출 하나당 상한 |
| `AWD_MAX_ITEMS` | `12` | 하루 최대 항목 수 |
| `AWD_CHUNK_CHARS` / `AWD_SESSION_CHAR_CAP` | `120000` / `40000` | 1단계 묶음 크기, 세션 하나 최대 글자 수(넘으면 앞 1/4·뒤 3/4만) |
| `AWD_EXCLUDE_PROJECTS` | 없음 | 제외할 `~/.claude/projects` 하위 폴더 이름 정규식 |
| `AWD_EARLIEST_HOUR` / `AWD_MAX_FAILURES_PER_DAY` | `4` / `3` | `--if-due`가 처리를 시작하는 시각, 하루 재시도 상한 |
| `AWD_TZ`, `AWD_FILE_SLUG`, `AWD_STATE_DIR`, `AWD_CLAUDE_BIN` | | |

## 입력원 추가(Codex, agy 등)

`digest.py`에 `collect_<이름>(ctx)`를 만들어 `SOURCES`에 넣고 `AWD_SOURCES`에 이름을 더한다. 함수는 `{"source","title","where","first_ts","last_ts","text"}` 목록을 돌려주고, 다음에 이어 읽을 위치를 `ctx.cursor["<이름>"]`에 남긴다. `text`에는 사람 말과 에이전트 답만 넣고 도구 출력은 뺀다. 프롬프트의 줄 머리표(`[사용자]`, `[Claude]` 등)를 맞추면 기준이 그대로 적용된다.

## 점검

| 증상 | 확인 |
| --- | --- |
| 아무것도 안 올라감 | `runs.jsonl` 마지막 줄의 `outcome`. "넣을 것 없음"은 정상. 실패가 반복되면 `failures.json`과 `logs/` |
| 보류됨(종료 코드 3) | `held/<날짜>-agent-work-digest.md.problems.txt`. 고친 뒤 `add-to-llm-wiki`로 직접 올리거나 지운다. 오탐이면 정규식을 고친다 |
| 같은 내용이 반복됨 | 2단계 입력의 "최근 14일 다이제스트" 목록이 비었는지(`LLM_WIKI_REPO`·`gh auth`) |
| 비용 | `runs.jsonl`의 `cost_usd`(구독 사용 시엔 환산값) |

## 하지 말 것

- 이 작업이 `wiki/`나 `raw/`를 직접 쓰게 바꾸지 않는다. `staging/`만 쓴다.
- 비밀값 검사를 끄거나, 보류된 파일을 검사 없이 올리지 않는다.
- 위키 저장소 이름·사내 주소·차단 패턴을 이 공개 저장소의 추적 파일에 넣지 않는다(`local/`에 둔다).
