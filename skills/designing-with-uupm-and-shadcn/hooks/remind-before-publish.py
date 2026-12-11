#!/usr/bin/env python3
"""PreToolUse 훅: Artifact 페이지를 발행하기 직전, 디자인 스킬을 읽었는지와 캡처를 봤는지 확인해 빠진 것만 알린다.

막지 않는다(알림만). 이 세션에서 디자인 스킬을 불러왔고 이미지(.png 등)를 Read로 본 적이 있으면 아무것도 하지 않는다.
그래서 디자인 순서를 지킨 세션에는 부담이 없고, 건너뛴 세션에만 한 번씩 보인다.
등록: settings.json hooks.PreToolUse, matcher "mcp__claude-artifacts__publish_files|mcp__claude-artifacts__publish_version|mcp__claude-artifacts__edit_version".
"""
import json
import sys

SKILL = "designing-with-uupm-and-shadcn"
IMG = (".png", ".jpg", ".jpeg", ".webp")


def scan(path):
    skill = seen = False
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                if SKILL in line:
                    skill = True
                if not seen and '"Read"' in line and any(e in line for e in IMG):
                    try:
                        d = json.loads(line)
                    except ValueError:
                        continue
                    for b in (d.get("message") or {}).get("content") or []:
                        if isinstance(b, dict) and b.get("type") == "tool_use" and b.get("name") == "Read" \
                                and str((b.get("input") or {}).get("file_path", "")).lower().endswith(IMG):
                            seen = True
    except OSError:
        return True, True  # 기록을 못 읽으면 조용히 둔다
    return skill, seen


def main():
    try:
        data = json.load(sys.stdin)
    except ValueError:
        return
    skill, seen = scan(data.get("transcript_path") or "")
    if skill and seen:
        return
    miss = []
    if not skill:
        miss.append(f"디자인 스킬({SKILL})을 아직 불러오지 않았습니다. 새 페이지나 모양을 바꾸는 발행이면 먼저 불러 읽으세요")
    if not seen:
        miss.append("발행 전 캡처를 본 기록이 없습니다. 그 스킬의 '발행 전 캡처와 점검표' 절대로 넓은 화면·720px·400px·다크 모드를 찍어 보고 점검표로 고친 뒤 발행하세요")
    msg = "Artifact 발행 전 확인: " + " / ".join(miss) + ". 데이터만 바뀌는 재게시(감시 걸기 등)라면 무시해도 됩니다."
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": msg}}, ensure_ascii=False))


main()
