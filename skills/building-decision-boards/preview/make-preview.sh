#!/bin/sh
# 통합 대기함 미리보기: 발행 때 붙는 문서 틀 + 고정 데이터(fixture.js) + 가짜 저장소(mock.js)를 붙인다.
# 사용: sh make-preview.sh <unified-board.html> <미리보기 폴더>
#   미리보기 폴더에 fixture.js(window.FIXTURE = {items, projects, status, decisions, live})를 먼저 만들어 둔다.
#   fixture는 db_list로 읽은 실제 데이터라 저장소에 넣지 않는다(scratchpad에 둔다).
set -e
here=$(dirname "$0"); dir=$2
cp "$here/mock.js" "$dir/mock.js"
mkdir -p "$dir/fonts"; cp "$here/../../designing-with-uupm-and-shadcn/fonts/PretendardVariable.woff2" "$dir/fonts/"
{ printf '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}[hidden]{display:none!important}</style><script src="fixture.js"></script><script src="mock.js"></script></head><body>\n'; cat "$1"; printf '</body></html>'; } > "$dir/preview.html"
echo "$dir/preview.html"
