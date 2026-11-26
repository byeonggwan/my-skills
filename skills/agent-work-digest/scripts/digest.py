#!/usr/bin/env python3
"""에이전트 작업 기록에서 오래 남길 만한 것만 골라 LLM 위키 staging/에 하루 파일 하나로 올린다.

흐름: 입력원(source)별 수집 -> 크기별 묶음 -> 1단계 추출(claude -p) -> 2단계 정리·중복 제거(claude -p)
-> 마크다운 작성 -> 비밀값 검사(gitleaks + 정규식) -> 업로드 또는 보류 -> 커서 저장.

입력원을 늘리려면 collect_<이름>(ctx) 함수를 만들어 SOURCES에 넣는다. 함수는 Unit 목록을 돌려주고,
ctx.cursor[<이름>]에 다음 실행 때 이어 읽을 위치를 남긴다.
표준 라이브러리만 쓴다(Python 3.8 호환).
"""
import argparse
import base64
import glob
import json
import os
import re
import subprocess
import sys
import tempfile
import time

CATEGORY_TITLES = [
    ("decision", "결정"),
    ("troubleshooting", "트러블슈팅"),
    ("tech", "기술 지식"),
    ("milestone", "완료한 일"),
]
CATEGORIES = [c for c, _ in CATEGORY_TITLES]


def env(name, default=""):
    v = os.environ.get(name, "")
    return v if v != "" else default


def log(msg):
    print("[{}] {}".format(time.strftime("%H:%M:%S"), msg), flush=True)


# ---------------------------------------------------------------- 설정·상태

class Ctx(object):
    def __init__(self, args):
        self.args = args
        self.skill_dir = os.path.abspath(args.skill_dir)
        self.state_dir = os.path.expanduser(
            env("AWD_STATE_DIR", os.path.join(env("XDG_STATE_HOME", "~/.local/state"), "agent-work-digest")))
        self.projects_dir = os.path.expanduser(env("AWD_CLAUDE_PROJECTS_DIR", "~/.claude/projects"))
        self.exclude_projects = env("AWD_EXCLUDE_PROJECTS", "")
        self.sources = [s.strip() for s in env("AWD_SOURCES", "claude_code,claude_memory").split(",") if s.strip()]
        self.extract_model = env("AWD_EXTRACT_MODEL", "sonnet")
        self.compose_model = env("AWD_COMPOSE_MODEL", "opus")
        self.budget = env("AWD_MAX_BUDGET_USD", "3")
        self.chunk_chars = int(env("AWD_CHUNK_CHARS", "120000"))
        self.session_cap = int(env("AWD_SESSION_CHAR_CAP", "40000"))
        self.max_items = int(env("AWD_MAX_ITEMS", "12"))
        self.earliest_hour = int(env("AWD_EARLIEST_HOUR", "4"))
        self.max_failures = int(env("AWD_MAX_FAILURES_PER_DAY", "3"))
        self.slug = env("AWD_FILE_SLUG", "agent-work-digest")
        self.repo = env("LLM_WIKI_REPO", "")
        self.branch = env("AWD_WIKI_BRANCH", "main")
        self.claude_bin = env("AWD_CLAUDE_BIN", "claude")
        self.run_started = time.time()
        self.cursor = {}
        self.since_ts = 0.0
        self.until_ts = 0.0  # 이 시각(기본: 오늘 0시) 이후 기록은 다음 실행으로 넘긴다
        self.queue = []
        self.cost = 0.0
        self.wiki_links = {}  # 페이지 이름 -> 인덱스에 적힌 그대로의 wikilink


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (IOError, OSError, ValueError):
        return default


def save_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def read_queue(ctx):
    path = os.path.join(ctx.state_dir, "queue.jsonl")
    out = []
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass
    except (IOError, OSError):
        pass
    return out


def trim_queue(ctx):
    """이번 실행 시작 전에 들어온 항목을 지운다. 실행 중 새로 들어온 항목은 남긴다."""
    path = os.path.join(ctx.state_dir, "queue.jsonl")
    keep = [q for q in read_queue(ctx) if q.get("ts", 0) >= ctx.run_started]
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        for q in keep:
            f.write(json.dumps(q, ensure_ascii=False) + "\n")
    os.replace(path + ".tmp", path)


# ---------------------------------------------------------------- 입력원: Claude Code 대화 기록

TS_RE = re.compile(r"^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)")
SYSTEM_REMINDER_RE = re.compile(r"<system-reminder>.*?</system-reminder>", re.S)
NOTICE_PREFIXES = ("<cross-session-message", "<agent-message", "<task-notification",
                   "<side-sessions-event", "<ci-monitor-event")
SKIP_PREFIXES = ("<local-command", "<bash-", "[Request interrupted", "Caveat:")
TAG_RE = re.compile(r"</?[a-zA-Z][\w-]*(\s[^>]*)?>")


def parse_ts(s):
    m = TS_RE.match(s or "")
    if not m:
        return 0.0
    import calendar
    y, mo, d, h, mi, se = (int(x) for x in m.groups())
    return float(calendar.timegm((y, mo, d, h, mi, se, 0, 0, 0)))


def clip(text, n):
    text = text.strip()
    return text if len(text) <= n else text[:n] + " …(생략)"


def user_line(content):
    if isinstance(content, list):
        if any(isinstance(b, dict) and b.get("type") == "tool_result" for b in content):
            return None
        text = "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    else:
        text = content or ""
    text = SYSTEM_REMINDER_RE.sub("", text).strip()
    if not text or text.startswith(SKIP_PREFIXES):
        return None
    if text.startswith("<command-name>"):
        name = re.search(r"<command-name>(.*?)</command-name>", text, re.S)
        args = re.search(r"<command-args>(.*?)</command-args>", text, re.S)
        return "[명령] {} {}".format(name.group(1).strip() if name else "",
                                    clip(args.group(1), 500) if args else "").strip()
    if text.startswith(NOTICE_PREFIXES):
        return "[세션 알림] " + clip(TAG_RE.sub("", text), 800)
    return "[사용자] " + clip(text, 2500)


def assistant_line(content):
    if not isinstance(content, list):
        return None
    text = "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text").strip()
    return "[Claude] " + clip(text, 2000) if text else None


def cap_lines(lines, cap):
    total = sum(len(l) + 1 for l in lines)
    if total <= cap:
        return lines
    head, tail, used = [], [], 0
    for l in lines:
        if used + len(l) > cap * 0.25:
            break
        head.append(l)
        used += len(l) + 1
    used = 0
    for l in reversed(lines[len(head):]):
        if used + len(l) > cap * 0.75:
            break
        tail.append(l)
        used += len(l) + 1
    tail.reverse()
    return head + ["…(중간 {}줄 생략)".format(len(lines) - len(head) - len(tail))] + tail


def collect_claude_code(ctx):
    cur = ctx.cursor.setdefault("claude_code", {})
    excl = re.compile(ctx.exclude_projects) if ctx.exclude_projects else None
    paths = set()
    for p in glob.glob(os.path.join(ctx.projects_dir, "*", "*.jsonl")):
        try:
            if os.path.getmtime(p) >= ctx.since_ts - 300:
                paths.add(os.path.abspath(p))
        except OSError:
            pass
    for q in ctx.queue:
        if q.get("source", "claude_code") == "claude_code" and q.get("transcript_path"):
            p = os.path.abspath(os.path.expanduser(q["transcript_path"]))
            if os.path.isfile(p):
                paths.add(p)

    units = []
    for path in sorted(paths):
        project = os.path.basename(os.path.dirname(path))
        if excl and excl.search(project):
            continue
        size = os.path.getsize(path)
        known = path in cur
        off = cur.get(path, 0)
        if off > size:
            off, known = 0, False
        lines, title, cwd, first_ts, last_ts, n_user = [], "", "", 0.0, 0.0, 0
        with open(path, "rb") as f:
            f.seek(off)
            pos = off
            for raw in f:
                if not raw.endswith(b"\n"):
                    break  # 쓰는 중인 마지막 줄은 다음 실행에서 읽는다
                pos += len(raw)
                if not (b'"type":"user"' in raw or b'"type":"assistant"' in raw or b'"custom-title"' in raw):
                    continue
                try:
                    d = json.loads(raw.decode("utf-8", "replace"))
                except ValueError:
                    continue
                if d.get("type") == "custom-title":
                    title = d.get("customTitle") or title
                    continue
                if d.get("isSidechain") or d.get("isMeta"):
                    continue
                ts = parse_ts(d.get("timestamp"))
                if ts and ts >= ctx.until_ts:
                    pos -= len(raw)  # 아직 닫히지 않은 날의 기록: 여기서 멈추고 다음 실행에서 읽는다
                    break
                if not known and ts and ts < ctx.since_ts:
                    continue
                msg = d.get("message") or {}
                if d.get("type") == "user":
                    line = user_line(msg.get("content"))
                    if line and line.startswith("[사용자]"):
                        n_user += 1
                else:
                    line = assistant_line(msg.get("content"))
                if not line:
                    continue
                cwd = cwd or d.get("cwd", "")
                first_ts = first_ts or ts
                last_ts = ts or last_ts
                lines.append(line)
        cur[path] = pos
        if n_user == 0:
            continue
        if not title:
            first_user = next((l for l in lines if l.startswith("[사용자]")), "")
            title = clip(first_user[len("[사용자] "):].replace("\n", " "), 60)
        units.append({
            "source": "claude_code",
            "title": title,
            "where": cwd or project,
            "first_ts": first_ts,
            "last_ts": last_ts,
            "text": "\n".join(cap_lines(lines, ctx.session_cap)),
        })
    return units


# ---------------------------------------------------------------- 입력원: Claude Code auto memory

def collect_claude_memory(ctx):
    cur = ctx.cursor.setdefault("claude_memory", {})
    by_project = {}
    for p in glob.glob(os.path.join(ctx.projects_dir, "*", "memory", "*.md")):
        if os.path.basename(p) == "MEMORY.md":
            continue
        try:
            mt = os.path.getmtime(p)
        except OSError:
            continue
        prev = cur.get(p)
        if mt >= ctx.until_ts:
            continue  # 오늘 바뀐 메모리는 다음 실행에서 본다
        if (prev is not None and mt <= prev) or (prev is None and mt < ctx.since_ts):
            cur[p] = max(mt, prev or 0)
            continue
        cur[p] = mt
        try:
            with open(p, encoding="utf-8", errors="replace") as f:
                body = f.read()
        except (IOError, OSError):
            continue
        project = os.path.basename(os.path.dirname(os.path.dirname(p)))
        by_project.setdefault(project, []).append((mt, os.path.basename(p), body))
    units = []
    for project, files in sorted(by_project.items()):
        files.sort()
        text = "\n\n".join("[메모리 파일 {}]\n{}".format(name, clip(body, 6000)) for _, name, body in files)
        units.append({
            "source": "claude_memory",
            "title": "auto memory 갱신 {}건".format(len(files)),
            "where": project,
            "first_ts": files[0][0],
            "last_ts": files[-1][0],
            "text": text,
        })
    return units


SOURCES = {
    "claude_code": collect_claude_code,
    "claude_memory": collect_claude_memory,
}


# ---------------------------------------------------------------- LLM 호출

ITEM_PROPS = {
    "category": {"type": "string", "enum": CATEGORIES},
    "title": {"type": "string"},
    "project": {"type": "string"},
    "summary": {"type": "string"},
    "why_keep": {"type": "string"},
    "evidence": {"type": "string"},
}


def schema(extra=None):
    props = dict(ITEM_PROPS)
    props.update(extra or {})
    return {
        "type": "object",
        "properties": {"items": {"type": "array", "items": {
            "type": "object", "properties": props, "required": sorted(props.keys())}}},
        "required": ["items"],
    }


def call_claude(ctx, model, prompt_name, user_input, json_schema):
    prompt_path = os.path.join(ctx.skill_dir, "prompts", prompt_name)
    work = os.path.join(ctx.state_dir, "work")
    os.makedirs(work, exist_ok=True)
    cmd = [
        ctx.claude_bin, "-p",
        "--model", model,
        "--output-format", "json",
        "--json-schema", json.dumps(json_schema),
        "--system-prompt-file", prompt_path,
        "--tools", "",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--disable-slash-commands",
        "--settings", json.dumps({"disableAllHooks": True}),
        "--max-budget-usd", str(ctx.budget),
    ]
    child_env = dict(os.environ, AGENT_WORK_DIGEST_CHILD="1")
    r = subprocess.run(cmd, input=user_input, capture_output=True, text=True, cwd=work,
                       env=child_env, timeout=3600)
    try:
        out = json.loads(r.stdout)
    except ValueError:
        raise RuntimeError("claude -p 출력 해석 실패(종료 {}): {} {}".format(
            r.returncode, r.stdout[-500:], r.stderr[-500:]))
    ctx.cost += float(out.get("total_cost_usd") or 0)
    if out.get("is_error") or r.returncode != 0:
        raise RuntimeError("claude -p 오류: {}".format(str(out.get("result") or out)[:800]))
    data = out.get("structured_output")
    if data is None:
        text = out.get("result") or ""
        m = re.search(r"\{.*\}", text, re.S)
        data = json.loads(m.group(0)) if m else {"items": []}
    items = data.get("items") or []
    return [i for i in items if isinstance(i, dict) and i.get("category") in CATEGORIES]


def fmt_ts(ts):
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(ts)) if ts else "?"


def render_units(units):
    parts = []
    for u in units:
        parts.append("### 기록 {} | {} | {} | 위치 {} | {} ~ {}\n{}".format(
            u["idx"], u["source"], u["title"], u["where"], fmt_ts(u["first_ts"]), fmt_ts(u["last_ts"]), u["text"]))
    return "\n\n".join(parts)


def chunk_units(units, limit):
    chunks, cur, size = [], [], 0
    for u in units:
        n = len(u["text"]) + 200
        if cur and size + n > limit:
            chunks.append(cur)
            cur, size = [], 0
        cur.append(u)
        size += n
    if cur:
        chunks.append(cur)
    return chunks


# ---------------------------------------------------------------- 위키 맥락(중복 제거용)

def gh(args, input_text=None):
    return subprocess.run(["gh"] + args, input=input_text, capture_output=True, text=True, timeout=120)


def gh_file(ctx, path):
    r = gh(["api", "repos/{}/contents/{}?ref={}".format(ctx.repo, path, ctx.branch), "--jq", ".content"])
    if r.returncode != 0:
        return None
    return base64.b64decode(r.stdout.strip()).decode("utf-8", "replace")


def gh_list(ctx, path):
    r = gh(["api", "repos/{}/contents/{}?ref={}".format(ctx.repo, path, ctx.branch), "--jq", ".[].name"])
    return r.stdout.split() if r.returncode == 0 else []


WIKILINK_RE = re.compile(r"\[\[([^\]|#]+)(?:\|([^\]]+))?\]\]")


def wiki_context(ctx, digest_date):
    if not ctx.repo:
        return "(위키 저장소가 설정되지 않아 기존 위키 목록 없음)"
    parts = []
    index = gh_file(ctx, "wiki/index.md")
    if index:
        parts.append("## wiki/index.md\n" + index)
    for name in gh_list(ctx, "wiki/indexes"):
        body = gh_file(ctx, "wiki/indexes/" + name)
        if body:
            parts.append("## wiki/indexes/{}\n{}".format(name, body))
    # 최근 14일 다이제스트의 항목 제목(이미 넣은 것을 다시 넣지 않게)
    cutoff = time.strftime("%Y-%m-%d", time.localtime(time.time() - 14 * 86400))
    recent = []
    for folder in ("staging", "raw"):
        for name in gh_list(ctx, folder):
            if name.endswith("-{}.md".format(ctx.slug)) or re.search(r"-{}-\d+\.md$".format(re.escape(ctx.slug)), name):
                if name[:10] >= cutoff and name[:10] != digest_date:
                    body = gh_file(ctx, "{}/{}".format(folder, name)) or ""
                    heads = [l[4:] for l in body.splitlines() if l.startswith("### ")]
                    recent.append("- {}: {}".format(name, " / ".join(heads)))
    parts.append("## 최근 14일 다이제스트에 이미 넣은 항목\n" + ("\n".join(recent) or "(없음)"))
    text = "\n\n".join(parts)
    for m in WIKILINK_RE.finditer(text):
        target, alias = m.group(1).strip(), (m.group(2) or "").strip()
        name = alias or target.rsplit("/", 1)[-1]
        ctx.wiki_links.setdefault(name, m.group(0))
    return clip(text, 80000)


# ---------------------------------------------------------------- 마크다운

def render_digest(ctx, digest_date, items, n_units):
    titles = dict(CATEGORY_TITLES)
    lines = [
        "> 작성: Claude (자동화: {}) · {} · 근거: 에이전트 작업 기록 {}건 분석({})".format(
            ctx.slug, digest_date, n_units, ", ".join(ctx.sources)),
        "> 사람이 직접 쓴 1차 기록이 아님.",
        "",
        "# {} 에이전트 작업 기록 다이제스트".format(digest_date),
        "",
        "기간 {} ~ {} 에이전트와 한 작업 가운데 오래 남길 만한 것만 자동으로 골랐다. 항목 {}개.".format(
            fmt_ts(ctx.since_ts), fmt_ts(ctx.until_ts), len(items)),
    ]
    for cat in CATEGORIES:
        group = [i for i in items if i["category"] == cat]
        if not group:
            continue
        lines += ["", "## " + titles[cat]]
        for i in group:
            lines += ["", "### " + i["title"].strip(), ""]
            if i.get("project"):
                lines.append("- 프로젝트: " + i["project"].strip())
            lines.append("- 남기는 이유: " + i["why_keep"].strip())
            # 인덱스에 실제로 있는 페이지만, 인덱스에 적힌 링크 모양 그대로 단다(같은 이름의 raw 파일과 헷갈리지 않게)
            related = []
            for r in i.get("related_wiki") or []:
                name = r.strip().strip("[]").split("|")[-1].rsplit("/", 1)[-1]
                link = ctx.wiki_links.get(name)
                if link and link not in related:
                    related.append(link)
            if related:
                lines.append("- 관련 위키: " + ", ".join(related))
            lines.append("- 근거: " + i["evidence"].strip())
            lines += ["", i["summary"].strip()]
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------- 비밀값 검사

def load_patterns(ctx):
    pats = []
    for path in (os.path.join(ctx.skill_dir, "secret-patterns.default.txt"),
                 os.path.join(ctx.skill_dir, "local", "secret-patterns.txt")):
        try:
            with open(path, encoding="utf-8") as f:
                for line in f:
                    line = line.rstrip("\n")
                    if line.strip() and not line.lstrip().startswith("#"):
                        pats.append((os.path.basename(path), re.compile(line)))
        except (IOError, OSError):
            pass
    return pats


def secret_scan(ctx, text):
    """문제 목록을 돌려준다. 빈 목록이면 통과."""
    problems = []
    for src, rx in load_patterns(ctx):
        for m in rx.finditer(text):
            s = m.group(0)
            problems.append("정규식({}) `{}` 일치: {}***".format(src, rx.pattern[:60], s[:4]))
    with tempfile.TemporaryDirectory() as td:
        report = os.path.join(td, "r.json")
        try:
            r = subprocess.run(["gitleaks", "stdin", "--no-banner", "--redact", "--exit-code", "1",
                                "--report-format", "json", "--report-path", report],
                               input=text, capture_output=True, text=True, timeout=120)
        except OSError:
            if env("AWD_ALLOW_NO_GITLEAKS") != "1":
                problems.append("gitleaks를 찾을 수 없음(AWD_ALLOW_NO_GITLEAKS=1이면 건너뜀)")
            return problems
        if r.returncode == 1:
            for f in load_json(report, []):
                problems.append("gitleaks {} (줄 {})".format(f.get("RuleID"), f.get("StartLine")))
            if not problems:
                problems.append("gitleaks가 누출을 보고함")
        elif r.returncode != 0:
            problems.append("gitleaks 실행 오류: " + r.stderr[-300:])
    return problems


# ---------------------------------------------------------------- 업로드

def upload(ctx, digest_date, markdown):
    existing = set(gh_list(ctx, "staging"))
    name = "{}-{}.md".format(digest_date, ctx.slug)
    n = 2
    while name in existing:
        name = "{}-{}-{}.md".format(digest_date, ctx.slug, n)
        n += 1
    body = {
        "message": "add staging: {} (자동화: {})".format(name[:-3], ctx.slug),
        "content": base64.b64encode(markdown.encode("utf-8")).decode("ascii"),
        "branch": ctx.branch,
    }
    r = gh(["api", "-X", "PUT", "repos/{}/contents/staging/{}".format(ctx.repo, name), "--input", "-"],
           json.dumps(body))
    if r.returncode != 0:
        raise RuntimeError("업로드 실패: " + (r.stderr or r.stdout)[-500:])
    return "staging/" + name


# ---------------------------------------------------------------- 실행

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skill-dir", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    ap.add_argument("--dry-run", action="store_true", help="올리지 않고 커서도 저장하지 않는다")
    ap.add_argument("--since-hours", type=float, default=24.0, help="커서가 없을 때 끝 시각에서 거슬러 볼 범위")
    ap.add_argument("--include-today", action="store_true", help="오늘 0시 이후 기록까지 포함(시험용)")
    ap.add_argument("--if-due", action="store_true",
                    help="cron용: 오늘 이미 처리했거나 AWD_EARLIEST_HOUR 전이면 아무것도 안 하고 끝낸다")
    ap.add_argument("--date", help="다이제스트 날짜(YYYY-MM-DD). 기본은 끝 시각의 전날(어제)")
    ap.add_argument("--collect-only", action="store_true", help="LLM을 부르지 않고 수집 결과만 보여 준다")
    args = ap.parse_args()

    if env("AWD_TZ"):
        os.environ["TZ"] = env("AWD_TZ")
        time.tzset()
    ctx = Ctx(args)
    os.makedirs(ctx.state_dir, exist_ok=True)
    cursor_path = os.path.join(ctx.state_dir, "cursor.json")
    ctx.cursor = load_json(cursor_path, {})
    lt = time.localtime(ctx.run_started)
    midnight = time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1))
    ctx.until_ts = ctx.run_started if args.include_today else midnight
    first_run = "last_until" not in ctx.cursor
    ctx.since_ts = ctx.cursor.get("last_until") or (ctx.until_ts - args.since_hours * 3600)
    if args.dry_run or args.collect_only:
        ctx.since_ts = ctx.until_ts - args.since_hours * 3600 if first_run else ctx.since_ts
    ctx.queue = read_queue(ctx)
    digest_date = args.date or time.strftime("%Y-%m-%d", time.localtime(ctx.until_ts - 1))
    fail_path = os.path.join(ctx.state_dir, "failures.json")
    fails = load_json(fail_path, {})

    if args.if_due:
        if ctx.cursor.get("last_until", 0) >= ctx.until_ts:
            return 0  # 오늘 이미 처리함(로그를 남기지 않음)
        if lt.tm_hour < ctx.earliest_hour:
            return 0
        if fails.get("until") == ctx.until_ts and fails.get("count", 0) >= ctx.max_failures:
            log("오늘 {}번 실패해 내일 다시 시도".format(fails["count"]))
            return 0

    if not (args.dry_run or args.collect_only) and not ctx.repo:
        log("LLM_WIKI_REPO가 비어 있어 중단")
        return 1

    units = []
    for name in ctx.sources:
        fn = SOURCES.get(name)
        if not fn:
            log("알 수 없는 입력원 건너뜀: " + name)
            continue
        got = fn(ctx)
        log("입력원 {}: {}건".format(name, len(got)))
        units += got
    units.sort(key=lambda u: u["first_ts"])
    for i, u in enumerate(units, 1):
        u["idx"] = i
    chunks = chunk_units(units, ctx.chunk_chars)
    total_chars = sum(len(u["text"]) for u in units)
    log("다이제스트 날짜 {} · 범위 {} ~ {} · 기록 {}건 · {}자 · 묶음 {}개".format(
        digest_date, fmt_ts(ctx.since_ts), fmt_ts(ctx.until_ts), len(units), total_chars, len(chunks)))

    run_rec = {"date": digest_date, "started": int(ctx.run_started), "units": len(units),
               "chars": total_chars, "chunks": len(chunks), "dry_run": args.dry_run}

    def finish(outcome, extra=None, save_cursor=True):
        run_rec.update({"outcome": outcome, "cost_usd": round(ctx.cost, 4)})
        run_rec.update(extra or {})
        with open(os.path.join(ctx.state_dir, "runs.jsonl"), "a", encoding="utf-8") as f:
            f.write(json.dumps(run_rec, ensure_ascii=False) + "\n")
        if save_cursor and not (args.dry_run or args.collect_only):
            ctx.cursor["last_run"] = ctx.run_started
            ctx.cursor["last_until"] = ctx.until_ts
            save_json(cursor_path, ctx.cursor)
            if os.path.exists(fail_path):
                os.remove(fail_path)
            trim_queue(ctx)
        log("결과 {} · 비용 ${:.4f}".format(outcome, ctx.cost))

    if args.collect_only:
        out = os.path.join(ctx.state_dir, "collected-{}.txt".format(digest_date))
        with open(out, "w", encoding="utf-8") as f:
            f.write(render_units(units))
        log("수집 결과: " + out)
        return 0

    if not units:
        finish("기록 없음")
        return 0

    candidates = []
    header = "다이제스트 날짜: {}\n아래는 이 기간의 에이전트 작업 기록이다.\n\n".format(digest_date)
    for i, chunk in enumerate(chunks, 1):
        got = call_claude(ctx, ctx.extract_model, "extract.md", header + render_units(chunk), schema())
        log("1단계 묶음 {}/{}: 후보 {}개 (누적 ${:.4f})".format(i, len(chunks), len(got), ctx.cost))
        candidates += got
    run_rec["candidates"] = len(candidates)

    items = []
    if candidates:
        compose_input = "다이제스트 날짜: {}\n최대 항목 수: {}\n\n# 후보\n{}\n\n# 기존 위키 목록\n{}".format(
            digest_date, ctx.max_items, json.dumps({"items": candidates}, ensure_ascii=False, indent=1),
            wiki_context(ctx, digest_date))
        items = call_claude(ctx, ctx.compose_model, "compose.md", compose_input,
                            schema({"related_wiki": {"type": "array", "items": {"type": "string"}}}))
        items = items[:ctx.max_items]
        log("2단계: 최종 {}개 (누적 ${:.4f})".format(len(items), ctx.cost))
    run_rec["items"] = len(items)

    if not items:
        finish("넣을 것 없음")
        return 0

    markdown = render_digest(ctx, digest_date, items, len(units))
    problems = secret_scan(ctx, markdown)

    if args.dry_run:
        out_dir = os.path.join(ctx.state_dir, "dry-run")
        os.makedirs(out_dir, exist_ok=True)
        out = os.path.join(out_dir, "{}-{}.md".format(digest_date, ctx.slug))
        with open(out, "w", encoding="utf-8") as f:
            f.write(markdown)
        for p in problems:
            log("비밀값 검사 걸림: " + p)
        finish("시험 실행(검사 {})".format("통과" if not problems else "걸림 {}건".format(len(problems))),
               {"path": out}, save_cursor=False)
        log("결과 파일: " + out)
        return 0

    if problems:
        held_dir = os.path.join(ctx.state_dir, "held")
        os.makedirs(held_dir, exist_ok=True)
        out = os.path.join(held_dir, "{}-{}.md".format(digest_date, ctx.slug))
        with open(out, "w", encoding="utf-8") as f:
            f.write(markdown)
        with open(out + ".problems.txt", "w", encoding="utf-8") as f:
            f.write("\n".join(problems) + "\n")
        for p in problems:
            log("비밀값 검사 걸림: " + p)
        finish("보류", {"path": out})
        return 3

    path = upload(ctx, digest_date, markdown)
    finish("업로드", {"path": path})
    log("올림: https://github.com/{}/blob/{}/{}".format(ctx.repo, ctx.branch, path))
    return 0


def record_failure():
    """같은 날 실패가 반복되면 --if-due가 그날은 더 시도하지 않게 센다."""
    state = os.path.expanduser(
        env("AWD_STATE_DIR", os.path.join(env("XDG_STATE_HOME", "~/.local/state"), "agent-work-digest")))
    path = os.path.join(state, "failures.json")
    lt = time.localtime()
    midnight = time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1))
    data = load_json(path, {})
    if data.get("until") != midnight:
        data = {"until": midnight, "count": 0}
    data["count"] += 1
    try:
        save_json(path, data)
    except (IOError, OSError):
        pass


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # cron 로그에 원인을 남기고 커서는 그대로 둔다
        log("실패: {}".format(e))
        if "--dry-run" not in sys.argv and "--collect-only" not in sys.argv:
            record_failure()
        sys.exit(1)
