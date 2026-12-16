---
name: korean-report-artifact
description: Use when the user asks for a Korean government-style briefing report (개조식 보고서: 제목 상자, 요약 상자, Ⅰ Ⅱ 절, □ ○ - ⇒ ※ 글머리, 격자 표, 상자 도식, 한 색상 차트, 붙임) as an HTML Artifact, an HTML file or an A4 PDF — "개조식 보고서로 써줘", "정부 보고서 양식으로", "공문서 스타일로 정리해서 Artifact로", "한 장 보고서", "보고서 PDF로 뽑을 수 있게". NOT for measurement interpretation alone, prose editing alone (writing-profile), a 화면기획서 or 테크 스펙.
---

# 개조식 보고서 Artifact

한국 부처 보고서 양식의 짧은 보고서를 HTML 한 장으로 만들어 Artifact, HTML 파일, A4 PDF 가운데 사용자가 고른 형태로 낸다. 이 양식이 통하는 이유는 독자가 요약 상자에서 결론을, □ 한 단계만 읽어 논지를, 붙임에서 근거를 찾을 수 있어서다. 사용자가 이 양식을 요청할 때만 쓴다.

원본은 gigio1023/gigio-skills의 korean-gov-report(MIT)다. 원본은 명조와 고딕을 섞어 쓰고 Artifact에서는 Google Fonts의 Noto 글꼴을 읽지만, 여기서는 모든 글을 Pretendard Variable로 쓰고 글꼴 파일을 페이지와 함께 발행한다. 기본 산출물은 Artifact다.

## 내용 먼저 정하기

양식은 흐릿한 내용을 구하지 못한다. 템플릿을 열기 전에 다음을 적는다.

- 결론 두세 문장
- 그 결론을 나르는 요점 세 개에서 여섯 개
- 독자가 내려야 할 결정

결론을 아직 모르면 분석부터 끝낸다. `~/.claude/skills/writing-profile/profile.md`와 프로젝트 용어 규칙이 이 스킬보다 앞선다. 측정 결과를 다루면 근거만큼의 강도로 쓴다. 한 번 실행은 "한 번 실행에서 관찰", 여러 번은 실행 수와 표본 수를 붙인 "측정", 계산값은 계산값이라고 쓴다.

긴 보고서이거나 근거 옆에 둘 보고서면 Markdown으로 먼저 쓴다. Markdown 사본에는 파일 경로, 커밋, 조회용 식별자를 남겨도 되지만, 보고서 본문에는 넣지 않는다. 독자가 부르는 이름으로 쓰고 근거는 붙임으로 옮긴다.

## 산출 형태 고르기

요청에 형태가 없으면 Artifact로 낸다. 사용자가 파일을 원하거나 Artifact를 쓸 수 없는 환경이면 묻는다.

| 형태 | 맞는 경우 | 만드는 법 |
| --- | --- | --- |
| Artifact | 어느 기기에서나 여는 비공개 페이지. 나중에 공유할 수 있음 | `publish_files`로 `index.html`과 글꼴을 발행 |
| HTML 파일 | 브라우저에서 혼자 읽기 | 보고서 폴더를 그대로 전달. `fonts/`를 함께 둔다 |
| A4 PDF | 인쇄, 첨부, 발송 | `print_check.mjs`가 만든 PDF, 또는 페이지를 열고 브라우저 인쇄 |

세 형태 모두 같은 HTML에서 나오므로 나중에 다른 형태가 필요해도 다시 쓰지 않는다. 화면에서는 A4 폭의 흰 종이 한 장으로 보이고 쪽 나눔과 쪽 번호는 인쇄에만 나온다.

## 쓰기

1. scratchpad에 새 폴더를 만들고 `assets/template.html`을 `index.html`로 복사한다. 글꼴을 옆에 둔다.
   ```bash
   mkdir -p <폴더>/fonts
   cp ~/.claude/skills/korean-report-artifact/assets/template.html <폴더>/index.html
   cp ~/.claude/skills/designing-with-uupm-and-shadcn/fonts/PretendardVariable.woff2 <폴더>/fonts/
   ```
2. 예시 본문을 지우고 내용을 넣는다. `<title>`, `claude:search` 메타, 날짜와 작성 부서 줄을 고치고, "예시 문서" 표시는 실제 보고서면 지운다. `<style>`은 사용자가 다른 모양을 원할 때만 고친다.
3. 블록별 마크업과 쓰임은 [components.md](references/components.md), 문장과 이름표 규칙은 [writing-rules.md](references/writing-rules.md)에 있다.
4. 독자가 □를 읽고 머릿속에서 순서, 구조, 수치 비교를 다시 그려야 하는 자리에 그림을 넣는다. 절차 도식, 현행과 개선의 쌍, 데이터 차트가 그 예다. 언제 넣고 어느 꼴을 쓰는지, 상자 도식 마크업, 한 색상 SVG 차트를 쓰는 `scripts/make_chart.py`는 [figures.md](references/figures.md)에 있다. 그림은 표와 같은 모양을 따르고 다른 차트 양식, 색 묶음, 아이콘을 들여오지 않는다.

품질을 가장 많이 정하는 규칙 세 가지:

- 요약 상자는 결론을 □ 세 개에서 여섯 개로 쓰고 그것만 읽어도 통한다. 배경과 방법은 Ⅰ절로 보낸다.
- □ 하나는 요점 하나다. 세부는 `-`, 귀결은 `⇒`, 조건과 근거는 `※`로 그 아래에 둔다. □ 줄만 읽어도 논지가 따라와야 한다.
- 모든 이름표는 독자의 분야가 이미 쓰는 용어이거나 대상의 평범한 이름이다. 쓴 사람의 추론을 읽어야 뜻이 통하는 이름표는 지어낸 것이니 바꾼다.

글자 크기는 부처 보고서처럼 단계마다 작아진다. 제목 22pt, 절 제목 17pt, □ 15pt, ○ 14pt, -와 ⇒ 13pt, ※ 12pt, 표 12pt다. 보고서가 길어지면 글자를 줄이지 말고 글을 줄인다. 본문은 A4 여섯 쪽 안쪽으로 두고 참고 표와 출처는 붙임으로 옮긴다. 제안은 제안으로 쓰고, 열린 결정은 끝 가까이의 결정 상자 하나에 질문으로 모은다.

## 검사

### □만 읽기

```bash
python3 ~/.claude/skills/korean-report-artifact/scripts/list_labels.py <폴더>/index.html --squares
```

절 제목과 □ 줄만 뽑는다. 이것만 읽어도 요약 상자의 결론까지 논지가 이어져야 한다. 표만 있고 □가 없는 절은 표가 말하는 결론을 □ 한 줄로 올린다. □에 섞인 세부는 `-`로 내린다.

### 이름표 검사

```bash
python3 ~/.claude/skills/korean-report-artifact/scripts/list_labels.py <폴더>/index.html
```

제목, 부제, 절 제목, 표와 그림 제목, 그림 상자 머리, 열 머리, 행 이름, 괄호 꼬리표를 종류별로 보여 준다. 보고서를 열지 않고 목록만 읽어, 같은 분야 동료가 각 이름표만으로 그 자리에 무엇이 있는지 알 수 있는지 본다. 실패한 이름표는 바꾼다. 한 대상은 붙임까지 한 이름으로 부른다.

### 문체 검사

```bash
python3 ~/.claude/skills/writing-profile/scripts/check_marks.py <폴더>/index.html
python3 ~/.claude/skills/korean-report-artifact/scripts/list_labels.py <폴더>/index.html --text > <폴더>/text.txt
python3 ~/.claude/skills/writing-profile/scripts/check_slop.py <폴더>/text.txt
```

`(현황)` 같은 괄호 꼬리표와 날짜의 `(화)`는 양식 표기라 둔다. 걸린 나머지는 다시 읽고 고칠지 정한다.

### 처음 읽는 사람 검토

남이 이 보고서로 결정할 것이면 `writing-profile`의 `references/cold-reader.md`대로 새 맥락 subagent에게 `text.txt` 내용을 넣고 결정권자 역할로 읽힌다.

### 인쇄와 화면 미리보기

```bash
node ~/.claude/skills/korean-report-artifact/scripts/print_check.mjs <폴더>/index.html --out=<폴더>/check
```

브라우저 인쇄와 같은 엔진으로 A4 PDF를 만들고, 쪽마다 미리보기 그림 `check/index-preview/page-N.png`와 채움 비율, 첫 줄, 끝 줄을 쓴다. 400px과 720px 화면의 가로 넘침과 Pretendard 로드도 본다. playwright-core와 pdfjs-dist가 필요하다. 전역으로 없으면 `PLAYWRIGHT_CORE`와 `PDFJS_DIST`에 다른 프로젝트의 `node_modules` 경로를 준다. 브라우저가 공유 라이브러리를 못 찾으면 그 라이브러리가 든 폴더를 `LD_LIBRARY_PATH`로 준다. 아무것도 설치하지 않고, 없으면 무엇이 없는지 보고한다.

미리보기 그림을 모두 열어 보고 다음을 고친 뒤 발행한다.

| 문제 | 고치는 법 |
| --- | --- |
| 절 제목이나 표 제목이 쪽 맨 아래에 홀로 남음 | 위 글을 줄이거나 그 블록을 `.keep`으로 묶는다 |
| 표 줄이나 상자가 쪽 사이에서 잘림 | `.keep`으로 묶는다. 반 쪽보다 긴 표는 `.keep`을 풀어 줄 사이에서 나뉘게 둔다 |
| 블록 하나가 다음 쪽으로 밀려 쪽 대부분이 빔 | 위 글을 줄이거나, 표 첫 열을 넓혀 줄 수를 줄인다 |
| 제목이 마지막 한 낱말만 다음 줄로 넘어감 | 제목을 줄이거나 `<h1 class="tight">`를 쓴다 |
| 표 첫 열이 모든 줄에서 두 줄로 꺾임 | 첫 열 `th`에 `style="width:30%"`를 주거나 행 이름을 줄인다 |
| 도식 상자 머리가 두 줄로 꺾이거나 한 줄의 상자 높이가 크게 다름 | 글을 줄이거나 넓어야 할 상자에 `st w`를 준다 |
| 차트의 값 이름표나 항목 이름표가 겹침 | 차트 JSON에 더 큰 `height`, 더 짧은 항목 이름, 또는 `"type": "hbar"`를 준다 |
| 글꼴이 Pretendard로 읽히지 않음 | 보고서 옆 `fonts/PretendardVariable.woff2`를 확인한다 |

화면 모양을 더 보려면 `designing-with-uupm-and-shadcn`의 `scripts/capture.mjs`로 넓은 화면, 720px, 400px, 다크 모드를 찍는다. 종이는 다크 모드에서도 흰색으로 둔다.

## 발행

```
publish_files: files=[{as:"index.html", path:"<폴더>/index.html"}, {as:"fonts/PretendardVariable.woff2", path:"<폴더>/fonts/PretendardVariable.woff2"}], title=<보고서 제목>, icon="document"
```

HTML 파일이나 PDF만 원하면 발행하지 않고 파일 경로를 알린다. Artifact 회신에는 결론 몇 줄, 확인하지 못한 것, URL, 인쇄하면 몇 쪽인지를 쓴다. PDF가 필요하면 페이지를 열고 브라우저 인쇄에서 "PDF로 저장"을 고르면 된다고 알린다. Artifact 안에서는 인쇄 버튼이 막히므로 페이지에 인쇄 버튼을 넣지 않는다. `print_check.mjs`가 만든 PDF 파일을 사용자가 원하면 그 파일을 보낸다. 사용자 요청 없이 공유하거나 게시하지 않는다.

## 출처

[gigio1023/gigio-skills](https://github.com/gigio1023/gigio-skills)의 `skills/additional/korean-gov-report`를 옮겼다. `assets/template.html`의 CSS와 `scripts/list_labels.py`는 원본을 고쳐 썼고, `scripts/make_chart.py`는 그대로 옮겼다. 저작권 고지는 [LICENSE.gigio-skills](LICENSE.gigio-skills)에 있다. 원본 2026-12-15 갱신분의 글자 크기, 그림 블록, 차트 스크립트, 산출 형태 선택을 반영했다. 예시 본문, `scripts/print_check.mjs`, 참고 문서의 한국어 본문은 이 저장소에서 새로 썼다.
