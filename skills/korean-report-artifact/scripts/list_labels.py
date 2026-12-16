#!/usr/bin/env python3
"""보고서 HTML의 이름표를 종류별로 뽑거나, 태그를 걷은 글을 뽑는다.

사용: list_labels.py report.html           # 이름표를 종류별로
      list_labels.py report.html --text    # 태그를 걷은 글, 블록마다 한 줄
      list_labels.py report.html --squares # 절 제목과 □ 줄만. □만 읽어도 논지가 이어지는지 본다

이름표는 제목, 부제, 절 제목, 소제목, 표 제목, 그림 제목(.fcap), 그림 상자 머리(.flow 안의 .hd), 열 머리,
행 이름(td.k), 접는 절 제목(summary), 상자 제목(.cap), 굵은 괄호 꼬리표 "(현황)"이다. --text는 <code> 안의 글을 백틱으로 감싸 식별자 검사가 코드로 보게 한다.
korean-report-artifact 말고 다른 Artifact에도 쓸 수 있다. 표준 라이브러리만 쓴다.

원본: gigio1023/gigio-skills skills/additional/korean-gov-report/scripts/list_labels.py
Copyright (c) 2026 gigio1023, MIT License (LICENSE.gigio-skills). 출력을 한국어로 바꾸고 h3, h4, summary, caption을 더했다.
그림 제목과 그림 상자 머리는 원본의 2026-12-15 갱신을 따랐다.
"""
from __future__ import annotations

import re
import sys
from html.parser import HTMLParser
from pathlib import Path

BLOCK_TAGS = {"li", "tr", "h1", "h2", "h3", "h4", "div", "p", "td", "th", "table", "ul", "ol", "section", "summary", "caption"}
SKIP_TAGS = {"style", "script", "title"}


class Collector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.stack: list[tuple[str, str]] = []
        self.labels: dict[str, list[str]] = {}
        self.buffers: list[tuple[str, int, list[str]]] = []
        self.text: list[str] = []
        self.line: list[str] = []

    def kind(self, tag: str, classes: str) -> str | None:
        names = classes.split()
        if tag == "h1":
            return "제목"
        if tag == "div" and "pre" in names:
            return "부제"
        if tag == "h2":
            return "절 제목"
        if tag in ("h3", "h4"):
            return "소제목"
        if (tag == "div" and ("tcap" in names or "cap" in names or "fcap" in names)) or tag == "caption":
            return "표와 상자 제목"
        if tag == "div" and "hd" in names and any("flow" in c.split() for _, c in self.stack):
            return "그림 상자 머리"
        if tag == "summary":
            return "접는 절 제목"
        if tag == "th":
            return "열 머리"
        if tag == "td" and "k" in names:
            return "행 이름"
        if tag == "b":
            return "bold"
        return None

    def flush_line(self) -> None:
        line = re.sub(r"\s+", " ", "".join(self.line)).strip()
        if line:
            self.text.append(line)
        self.line = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        classes = dict(attrs).get("class") or ""
        if tag == "br":
            self.line.append(" ")
            for _, _, parts in self.buffers:
                parts.append(" ")
            return
        self.stack.append((tag, classes))
        if tag == "span" and "tx" in classes.split():
            self.line.append(" ")
            for _, _, parts in self.buffers:
                parts.append(" ")
        if tag in BLOCK_TAGS:
            self.flush_line()
        if tag == "code":
            self.line.append("`")
        kind = self.kind(tag, classes)
        if kind:
            self.buffers.append((kind, len(self.stack), []))

    def handle_endtag(self, tag: str) -> None:
        while self.stack:
            depth = len(self.stack)
            popped, _ = self.stack.pop()
            if self.buffers and self.buffers[-1][1] == depth:
                kind, _, parts = self.buffers.pop()
                value = re.sub(r"\s+", " ", "".join(parts)).strip()
                if kind == "bold":
                    if re.fullmatch(r"\(.+\)", value):
                        self.labels.setdefault("괄호 꼬리표", []).append(value)
                elif value:
                    self.labels.setdefault(kind, []).append(value)
            if popped == "code":
                self.line.append("`")
            if popped == tag:
                break
        if tag in BLOCK_TAGS:
            self.flush_line()

    def handle_data(self, data: str) -> None:
        if any(tag in SKIP_TAGS for tag, _ in self.stack):
            return
        self.line.append(data)
        for _, _, parts in self.buffers:
            parts.append(data)


class Squares(HTMLParser):
    """절 제목, 요약 상자 제목, □ 줄(ul.sq > li)의 첫 문장만 모은다. 그 아래 세부(-, ⇒, ※)는 뺀다."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.stack: list[tuple[str, str]] = []
        self.target: int | None = None
        self.kind = ""
        self.buf: list[str] = []
        self.out: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag == "br":
            return
        classes = (dict(attrs).get("class") or "").split()
        if tag == "span" and "tx" in classes and self.target is not None:
            self.buf.append(" ")
        parent = self.stack[-1] if self.stack else ("", "")
        self.stack.append((tag, " ".join(classes)))
        if self.target is None:
            if tag == "li" and parent[0] == "ul" and "sq" in parent[1].split():
                self.target, self.kind, self.buf = len(self.stack), "□ ", []
            elif tag in ("h2", "h3") or (tag == "div" and "cap" in classes):
                self.target, self.kind, self.buf = len(self.stack), "", []

    def handle_endtag(self, tag):
        while self.stack:
            depth = len(self.stack)
            popped, _ = self.stack.pop()
            if self.target == depth:
                text = re.sub(r"\s+", " ", "".join(self.buf)).strip()
                if text:
                    self.out.append(self.kind + text if self.kind else "\n" + text)
                self.target = None
            if popped == tag:
                break

    def handle_data(self, data):
        if self.target is None:
            return
        nested = any(t in ("ul", "ol", "div") for t, _ in self.stack[self.target:])
        if not nested and not any(t in SKIP_TAGS for t, _ in self.stack):
            self.buf.append(data)


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):  # 한국어가 아닌 Windows에서 파이프로 받을 때
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    args = [arg for arg in sys.argv[1:] if not arg.startswith("--")]
    if len(args) != 1:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    path = Path(args[0])
    if not path.is_file():
        print(f"오류: 파일이 아니다: {path}", file=sys.stderr)
        return 1
    if "--squares" in sys.argv[1:]:
        squares = Squares()
        squares.feed(path.read_text(encoding="utf-8"))
        squares.close()
        print("\n".join(squares.out).strip())
        return 0
    collector = Collector()
    collector.feed(path.read_text(encoding="utf-8"))
    collector.close()
    collector.flush_line()
    if "--text" in sys.argv[1:]:
        print("\n".join(collector.text))
        return 0
    order = ("제목", "부제", "절 제목", "소제목", "표와 상자 제목", "그림 상자 머리", "접는 절 제목", "열 머리", "행 이름", "괄호 꼬리표")
    for kind in order:
        values = collector.labels.get(kind, [])
        if not values:
            continue
        print(f"[{kind}] {len(values)}")
        seen: set[str] = set()
        for value in values:
            if value not in seen:
                seen.add(value)
                print(f"  {value}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
