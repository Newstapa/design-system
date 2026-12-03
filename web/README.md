# Tapa Chart (뉴스타파 시각화 웹 도구)

AI가 만든 JSON을 붙여넣으면 뉴스타파 디자인 가이드대로 그래픽을 그리고 JPG·SVG·JSON으로 저장하는 정적 웹 페이지입니다.
페이지 안에 AI가 없고, 모든 처리는 브라우저에서 일어납니다. 서버나 API 키가 필요 없습니다.

## 미리보기에서 바로 고치기

- 모든 유형에서 제목·부제·단위·주석·출처와 본문 글자(표 칸, 숫자 카드, 텍스트 강조·대화 문장)를 눌러 바로 고칠 수 있습니다. 엔터는 줄바꿈이고, `**강조**` 표시는 유지됩니다.
- 그래프(막대·꺾은선·원) 안 글자는 누르면 그 위에 입력칸이 뜹니다. 항목 이름, 값, 계열 이름, x축 라벨, 주석을 고칠 수 있고 엔터로 반영, Esc로 취소합니다(Shift+엔터는 줄바꿈). 값은 숫자만 받으며(쉼표·단위는 자동으로 뗌) 바뀐 값으로 그래프를 다시 그립니다.
- 고친 내용은 JSON에 바로 들어가고 다운로드 파일에도 반영됩니다.
- 그래픽 위아래 **기사 본문(더미 글)**도 눌러 고치거나 실제 기사를 붙여넣을 수 있습니다. 미리보기용이라 저장 파일에는 들어가지 않습니다.

## 이미지 넣기

예시 목록에서 '이미지 (사진·캡처)'를 고르면 미리보기 자리에 '이미지 선택' 버튼이 나옵니다. 버튼으로 고르거나 그 자리에 사진을 끌어다 놓으면, 사진이 뉴스타파 틀(위 가로선, 오른쪽 위 로고, 아래 출처)에 들어갑니다. 미리보기가 비어 있을 때는 예시를 고르지 않고 바로 끌어다 놓아도 됩니다.
제목이 필요하면 JSON에 `"title"`을 넣고, 출처는 미리보기에서 눌러 고칩니다. 다운로드 팝업에서 받은 JSON에는 사진이 함께 담겨 있어서 다시 붙여넣으면 그대로 불러옵니다.

이미지를 넣은 뒤에는 미리보기 오른쪽 아래의 '이미지 교체'로 다른 사진으로 바꾸거나 '삭제'로 처음 상태로 돌아갈 수 있습니다. 이 버튼은 저장 파일에 들어가지 않습니다. 이미지형은 출처가 없어도 됩니다.

## 대화 유형의 인물 사진

대화(`type: "chat"`) 미리보기에서 사진 동그라미를 누르면 그 인물의 사진을 고를 수 있습니다. 동그라미에 사진을 끌어다 놓아도 됩니다. 미리보기의 다른 곳에 끌어다 놓으면 사진이 비어 있는 첫 인물(왼쪽)에 넣습니다.
사진은 원형으로 잘립니다. 배경을 지운 PNG를 넣으면 주황(대본형의 다른 인물은 회색) 원 위에 인물만 얹힙니다. 받은 JSON에는 사진이 함께 담깁니다.

## 처음 방문 안내

페이지를 처음 열면 '요청문 복사 → JSON 넣기 → 다운로드' 버튼을 차례로 비추는 안내가 뜹니다. '다음'으로 넘기고 마지막 '완료'나 '닫기'(Esc)로 닫습니다. '다시 보지 않기'를 체크하고 닫으면 그 브라우저에서는 다시 뜨지 않습니다. 다시 보려면 주소 뒤에 `?tour=1`을 붙입니다.

## 사용 통계 (Google Analytics 4)

측정 ID `G-BRSV6H268C`. 로컬 주소(localhost 등)에서는 보내지 않습니다. 로컬에서 시험하려면 주소 뒤에 `?ga=1`을 붙입니다.
모든 이벤트에 `designer_mode`(yes/no)가 붙어 있어 기자 사용량과 디자이너 사용량을 나눠 볼 수 있습니다.

| 이벤트 | 언제 | 함께 보내는 값 |
|---|---|---|
| copy_prompt / copy_full_guide | 요청문·전체 지침 복사 | |
| json_paste | JSON을 붙여넣어 그래픽이 그려짐 | graphic_type, warnings |
| json_error / render_error / designer_only_blocked | 붙여넣은 JSON이 잘못됨 / 그리기 실패 / 디자이너에게 넘길 유형 | graphic_type, detail |
| download_open | 다운로드 팝업 열기 | |
| graphic_download / download_error | 팝업에서 파일 하나를 받음 | file_format(jpg·svg·json), graphic_type, accent, image_height, has_title |
| image_upload | 이미지 선택·인물 사진 | method(button·drop·avatar), file_type, graphic_type(chat일 때) |
| example_load / accent_change | 예시 불러오기 / 강조색 변경 | example_name / accent |
| inline_edit / article_text_edit | 미리보기 글자 고치기 / 기사 본문 고치기(세션당 1번) | field, graphic_type |
| preview_view | PC·모바일 전환 | view |
| skill_info_open / skill_download | 스킬 안내 팝업 열기 / 스킬 zip 받기 | |
| logo_svg_download, designer_mode, tuner_copy | 로고 받기, 디자이너 모드 켜고 끄기, 변경값 복사 | enabled |
| tour_step, tour_end | 처음 방문 안내 단계 보기, 닫기 | step, how(done·close·esc), never(yes/no) |

보고서에서 `graphic_type`, `designer_mode` 같은 값으로 나눠 보려면 GA4 관리 → 맞춤 정의 → 맞춤 측정기준에 이 이름을 등록합니다(등록한 뒤부터 집계).

## 디자이너 모드

'디자인 조정' 탭, '디자인 가이드'·'GitHub' 버튼은 디자이너 모드에서만 보입니다.
왼쪽 위 **뉴스타파 로고를 2초 동안 길게 누르면** 켜지고, 한 번 더 길게 누르면 꺼집니다. 켠 상태는 새로고침해도 유지되고, 탭이나 창을 닫으면 꺼집니다.
디자이너 모드가 꺼져 있으면 '디자인 조정'에서 바꾼 값도 적용하지 않고 기본 디자인으로 그립니다(기자에게 보이는 화면과 같음).
화면에서 숨기는 것일 뿐 접근 제한(보안)은 아닙니다.

## 구조

```
design-system/
├─ web/index.html, app.js, app.css   ← 이 페이지
├─ web/vendor/html-to-image.js       ← 화면을 JPG로 바꾸는 라이브러리 (MIT)
├─ engine/                           ← 그래픽을 그리는 엔진 (스킬과 같은 파일)
├─ assets/tokens.json                ← 색·글자 크기 원본. 여기만 고치면 전체 반영
├─ assets/fonts, logo.png, maps/
├─ examples/                         ← '예시 불러오기' 목록
└─ for-ai/json-spec.md               ← 'AI 지침 복사' 버튼이 복사하는 내용
```

## 로컬에서 열기

파일을 더블클릭하면 동작하지 않습니다(브라우저 보안 때문에 tokens.json을 못 읽음). 간단한 웹 서버로 엽니다.

```
cd design-system
python3 -m http.server 8000
```

브라우저에서 http://localhost:8000/web/ 접속.

## 배포

저장소 설정 → Pages에서 `main` 브랜치 `/ (root)`를 켜면 https://newstapa.github.io/design-system/web/ 으로 열립니다. 수정 후 캐시 때문에 바로 안 바뀌면 index.html의 `?v=` 숫자를 올립니다.
