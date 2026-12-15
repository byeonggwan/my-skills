---
name: writing-profile
description: Use when writing, revising, or reviewing Korean prose a colleague will read — "글 다듬어줘", "AI 티 빼줘", "문체 봐줘", "처음 읽는 사람 기준으로 검토해줘", a Jira issue or comment, a Confluence page, an Artifact document — and as the shared style reference that document skills point to. The standing rules live in profile.md, which CLAUDE.md already loads.
---

# 글쓰기 프로필과 교정

글은 독자의 일을 위해 쓴다. 독자에게 필요한 사실과 관계를 고르고, 쓸모 있는 순서로 설명하고, 근거가 실제로 말하는 강도를 지킨다. 잘 쓴 글은 작성 대화 없이도 독자가 결정 이유와 mechanism을 되살리게 한다.

늘 지키는 규칙은 [profile.md](profile.md)에 있고 `~/.claude/CLAUDE.md`가 불러온다. 이 스킬은 그 규칙을 적용하는 절차, 교정 사례, 검사 도구, 글 쓰는 곳별 규칙을 담는다.

## 작업 범위

| 작업 | 고치는 범위 |
| --- | --- |
| 새 글 | 받은 사실과 확인한 출처로 쓰고 독자에게 맞는 구조를 고른다 |
| 부분 교정 | 지목한 구절이나 결함 유형만 고친다. 문법, 지시 대상, 일관성 때문에 필요한 옆 수정만 더한다 |
| 전체 개정 | 범위 안에서 재배치, 병합, 삭제, 재작성을 한다. 의미, 중요한 세부, 목소리, 보호하라고 한 구절은 지킨다 |
| 검토 | 중요한 지적과 고친 문장을 돌려준다. 수정이나 게시는 함께 요청받았을 때만 한다 |

사용자가 마지막으로 고친 판이 기준이다. 사용자가 일부러 지운 것은 다른 자리에 같은 기능으로 되살리지 않는다. 작성자에게 남긴 메모는 고칠 방향일 뿐 본문 문장이 되지 않는다.

부분 교정은 고친 구간을 원문과 비교해 행위자, 조건, 단위, 숫자, 출처, 확실성이 바뀌지 않았는지 본다.

## 의미가 먼저

- 남긴 주장마다 행위자, 동작, 대상, 조건, 범위, 시점, 부정, 요구 수준, 불확실성을 지킨다. "재시도할 준비를 해야 한다"를 "재시도한다"로, 기록이 없음을 일이 없었다는 증거로 바꾸지 않는다.
- 덧붙이는 맥락은 근거가 있어야 한다. 문장을 다듬는다고 원인, 기준, 예, 측정값을 지어내지 않는다. 배경지식은 출처의 주장과 구분해 쓴다. 계산은 도구로 한다.
- 줄일 때는 반복 안내, 되풀이한 주장, 작업 과정 서술, 독자의 일에 쓸모없는 목록을 지운다. 독자가 결과를 이해하는 데 필요한 이론, mechanism, 예, 수식, 그림, 숫자는 남긴다.
- "AI 티 빼줘"는 문장마다 하는 일을 정한다. 빈 안내, 면피, 되풀이, 필요한 조건 가운데 앞의 셋만 지운다. 지운 문장이 사실 사이를 잇고 있었다면 근거가 받치는 관계로 다시 잇는다. 통과한 문장은 손대지 않고 돌려준다.

한국어 문장 수준의 판단은 [korean-writing.md](references/korean-writing.md), 자주 고치는 유형은 [correction-cases.md](references/correction-cases.md)를 본다.

## 구조

주제, 발견, 결정으로 열고 독자의 질문 순서로 절을 나눈다.

- 문장은 원인, mechanism, 해석, trade-off를 전개한다.
- 목록은 나란한 사실이나 행동을 묶고, 번호 목록은 절차를 보인다.
- 표는 공통 속성을 비교하거나 정확히 찾아보게 한다.

표 칸에 문단을 넣거나, 이어진 추론을 형식 때문에 조각내지 않는다.

## 이름표 검사

이름표는 자리를 가리키는 짧은 글이다. 절 제목, 표 제목, 열 머리, 행 이름, 글머리 꼬리표가 모두 이름표다. 독자는 본문보다 이름표를 먼저 훑는다.

1. 문서의 이름표만 뽑아 목록으로 둔다. HTML이면 `korean-report-artifact`의 `scripts/list_labels.py`가 뽑아 준다.
2. 본문을 보지 않고 목록만 읽는다. 같은 분야 동료가 각 이름표만 보고 그 자리에 무엇이 있는지 알 수 있어야 한다.
3. 실패한 이름표는 분야 표준 용어나 그 대상의 평범한 이름으로 바꾼다.

| 지어낸 이름표 | 문제 | 바꾼 이름 |
| --- | --- | --- |
| 찾는 단위 | 대상이 아니라 쓴 사람의 질문을 말한다 | 대상 |
| 일의 위치 | 과정 단계를 막연한 공간 비유로 부른다 | 수행 단계 |
| 1차 안, B안 | 내부 별칭이다 | 저장 시점 전체 검사 |
| 기타 사항 | 아무것도 가리키지 않는다 | 항목을 나누거나 공통점으로 이름 짓는다 |

문서 전체에서 한 대상은 한 이름으로 부른다.

## 처음 읽는 사람 검토

독자가 쓴 사람에게 묻지 못하고 이 글만 보고 행동할 문서는 내보내기 전에 [cold-reader.md](references/cold-reader.md)대로 새 맥락의 subagent에게 읽힌다. 설계 문서, 테크 스펙, 화면기획서, 리뷰 문서, 보고서, 다른 팀에 보내는 요청 이슈가 여기에 든다. 짧은 댓글이나 부분 교정은 평소의 마지막 읽기로 충분하다.

## 검사 도구

표준 라이브러리만 쓰는 Python 3 스크립트다. 답할 질문이 있을 때 돌린다. 숫자는 다시 읽을 곳을 가리킬 뿐 문서의 좋고 나쁨을 정하지 않는다. 결과가 0건이어도 쓸모나 정확성을 말해 주지 않는다.

```bash
python3 ~/.claude/skills/writing-profile/scripts/check_marks.py <파일>   # 가운뎃점, 대시, 괄호, 내부 별칭
python3 ~/.claude/skills/writing-profile/scripts/check_slop.py <파일>    # 연결어미 뒤 쉼표, 문장 첫머리 접속어
python3 ~/.claude/skills/writing-profile/scripts/check_draft.py <파일>   # 자기 소개 문장, 상태 단서, 부정형 정의, 대화 흔적, 긴 표 칸
```

입력은 Markdown이다. HTML은 `list_labels.py <파일> --text > 본문.txt`로 글만 뽑아 넘긴다. Jira나 Confluence에 올릴 글은 올리기 전에 Markdown 초안 파일로 돌린다.

## 글 쓰는 곳

Jira 이슈와 댓글, Confluence, Artifact, 대화 응답의 세부 규칙은 [places.md](references/places.md)에 있다. 각 문서 스킬이 그 파일을 가리킨다.

## 출처

[gigio1023/gigio-skills](https://github.com/gigio1023/gigio-skills)의 copydesk, write-issue, work-status, results-report를 한국어로 다시 쓰고 줄였다. `scripts/check_slop.py`와 `scripts/check_draft.py`는 원본을 그대로 복사했다. 저작권 고지는 [LICENSE.gigio-skills](LICENSE.gigio-skills)에 있다. `scripts/check_marks.py`는 이 저장소에서 새로 썼다.
