#!/usr/bin/env python3
"""글에서 profile.md의 형식 규칙에 걸릴 만한 곳을 찾는다.

사용:
    python3 check_marks.py <파일.md|파일.html|파일.txt> [--json]

찾는 것:
    middle_dot   문장부호로 쓴 가운뎃점(·, ㆍ)
    dash         문장 안의 대시(—, –, 앞뒤에 공백이 있는 -)
    paren_aside  한글이 든 괄호 덧붙임. 날짜의 요일 "(화)"와 줄 첫머리의 짧은 꼬리표 "(현황)"은 뺀다
    paren_other  그 밖의 괄호. 식별자, 약어, 출처면 그대로 둔다
    alias        내부 별칭으로 보이는 표기(B안, 1차 안, M2, c1, run-b). 종이 크기 A3, A4, A5, B4, B5는 뺀다

코드 블록, 인라인 코드, 링크 주소, URL은 건너뛴다. HTML은 style과 script를 빼고 글만 읽는다.
검토용 목록이다. 결과가 있다고 고쳐야 하는 것은 아니고, 0건이어도 글이 좋다는 뜻은 아니다.
종료 코드는 늘 0이다. 표준 라이브러리만 쓴다.
"""
from __future__ import annotations

import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

FENCE_RE = re.compile(r"^\s*(```|~~~)")
MASK_RES = [
    re.compile(r"`[^`]*`"),
    re.compile(r"\]\([^)]*\)"),
    re.compile(r"https?://\S+"),
    re.compile(r"\$[^$\n]+\$"),
]
CHECKS = [
    ("middle_dot", re.compile(r"[·ㆍ]")),
    ("dash", re.compile(r"[—–]|(?<=\S) - (?=\S)")),
    ("paren_aside", re.compile(r"\([^()\n]*[가-힣][^()\n]*\)")),
    ("paren_other", re.compile(r"\([^()\n가-힣]+\)")),
    ("alias", re.compile(r"(?<![A-Za-z0-9_가-힣-])(?:[A-Z]안|[0-9]차\s?안|(?!(?:A[3-5]|B[45])(?![0-9]))[A-Z][0-9]{1,2}|[a-z][0-9]|run-[a-z0-9]+)(?![A-Za-z0-9_-])")),
]
ORDER = [name for name, _ in CHECKS]
FORMAT_PAREN_RE = re.compile(r"\((?:월|화|수|목|금|토|일)\)")
BLOCK_TAGS = {"p", "li", "tr", "td", "th", "h1", "h2", "h3", "h4", "div", "section", "br", "summary", "caption"}


class TextOf(HTMLParser):
    """HTML의 보이는 글을 블록마다 한 줄로 모은다. code 안의 글은 백틱으로 감싸 건너뛰게 한다."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.skip = 0
        self.lines: list[str] = []
        self.cur: list[str] = []

    def flush(self) -> None:
        line = re.sub(r"\s+", " ", "".join(self.cur)).strip()
        if line:
            self.lines.append(line)
        self.cur = []

    def handle_starttag(self, tag, attrs):
        if tag in ("style", "script"):
            self.skip += 1
        elif tag in BLOCK_TAGS:
            self.flush()
        elif tag in ("code", "pre"):
            self.cur.append("`")

    def handle_endtag(self, tag):
        if tag in ("style", "script"):
            self.skip -= 1
        elif tag in BLOCK_TAGS:
            self.flush()
        elif tag in ("code", "pre"):
            self.cur.append("`")

    def handle_data(self, data):
        if not self.skip:
            self.cur.append(data)


def lines_of(path: Path) -> list[str]:
    text = path.read_text(encoding="utf-8")
    if path.suffix.lower() in (".html", ".htm"):
        parser = TextOf()
        parser.feed(text)
        parser.close()
        parser.flush()
        return parser.lines
    return text.splitlines()


def mask(line: str) -> str:
    for pattern in MASK_RES:
        line = pattern.sub(lambda m: " " * len(m.group(0)), line)
    return line


def analyze(lines: list[str]) -> list[dict]:
    hits: list[dict] = []
    in_fence = False
    for no, line in enumerate(lines, start=1):
        if FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        masked = mask(line)
        for name, pattern in CHECKS:
            for m in pattern.finditer(masked):
                if name == "paren_aside" and (FORMAT_PAREN_RE.fullmatch(m.group(0)) or (masked[: m.start()].strip(" -*>#|") == "" and len(m.group(0)) <= 10)):
                    continue  # 날짜의 요일 표기와 줄 첫머리의 짧은 꼬리표 "(현황)"은 양식 표기다
                hits.append({"line": no, "col": m.start() + 1, "kind": name, "match": m.group(0), "text": line.strip()[:120]})
    return hits


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 1:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    path = Path(args[0])
    hits = analyze(lines_of(path))
    if "--json" in sys.argv[1:]:
        print(json.dumps(hits, ensure_ascii=False, indent=2))
        return 0
    for h in hits:
        print(f"{h['line']}:{h['col']}  {h['kind']}  {h['match']}  | {h['text']}")
    counts = ", ".join(f"{k}={sum(1 for h in hits if h['kind'] == k)}" for k in ORDER)
    print(f"찾은 곳: {len(hits)} ({counts})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
