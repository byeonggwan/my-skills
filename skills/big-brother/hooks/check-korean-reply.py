#!/usr/bin/env python3
"""Stop 훅: 마지막 응답에 한글이 거의 없으면 한국어로 다시 쓰라고 알린다.

사용자 지시(사용자에게 하는 말은 항상 한국어)를 압축·긴 작업 뒤에도 지키게 하려는 것이다.
코드 블록·인라인 코드·URL·경로는 빼고 센다. 남은 글자가 적으면(코드만 있는 응답, 짧은 답) 검사하지 않는다.
한 번 알린 뒤(stop_hook_active)에는 다시 막지 않아 반복되지 않는다.
"""
import json
import re
import sys

MIN_LETTERS = 40      # 이보다 글자가 적으면 판단하지 않음
MIN_HANGUL_RATIO = 0.15  # 한글 / (한글 + 라틴 문자)


def last_text_from_transcript(path):
    """입력에 last_assistant_message가 없을 때: 마지막 실제 사용자 메시지 뒤 assistant text를 모은다."""
    texts = []
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                try:
                    d = json.loads(line)
                except ValueError:
                    continue
                if d.get("isSidechain"):
                    continue
                msg = d.get("message") or {}
                content = msg.get("content")
                if d.get("type") == "user":
                    blocks = content if isinstance(content, list) else [{"type": "text"}]
                    if any(b.get("type") != "tool_result" for b in blocks if isinstance(b, dict)):
                        texts = []
                elif d.get("type") == "assistant" and isinstance(content, list):
                    texts += [b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text"]
    except OSError:
        return ""
    return "\n".join(texts)


def prose(text):
    text = re.sub(r"```.*?(```|$)", " ", text, flags=re.S)  # 코드 블록(닫히지 않은 것 포함)
    text = re.sub(r"`[^`\n]*`", " ", text)                 # 인라인 코드
    text = re.sub(r"https?://\S+", " ", text)              # URL
    text = re.sub(r"[~./]?[\w.-]*/[\w./-]+", " ", text, flags=re.A)  # 경로(ASCII만)
    return text


def main():
    try:
        data = json.load(sys.stdin)
    except ValueError:
        return
    if data.get("stop_hook_active"):
        return
    text = data.get("last_assistant_message")
    if not isinstance(text, str):
        text = last_text_from_transcript(data.get("transcript_path") or "")
    body = prose(text or "")
    hangul = len(re.findall(r"[가-힣ㄱ-ㆎ]", body))
    latin = len(re.findall(r"[A-Za-z]", body))
    if hangul + latin < MIN_LETTERS or hangul / (hangul + latin) >= MIN_HANGUL_RATIO:
        return
    print(json.dumps({
        "decision": "block",
        "reason": (
            "방금 응답이 거의 영어입니다. 사용자 지시는 '사용자에게 하는 말은 항상 한국어'입니다. "
            "같은 내용을 한국어로 다시 써 주세요(코드 식별자·명령·경로는 원문 그대로). "
            "사용자가 영어를 요청했거나 사용자에게 하는 말이 아니면 그대로 끝내도 됩니다."
        ),
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
