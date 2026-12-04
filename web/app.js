/* Tapa Chart — 뉴스타파 시각화 웹 도구 (A안: 페이지에 AI 없음)
 * 1) tokens.json을 읽는다  2) 붙여넣은 JSON을 엔진(NT.render)으로 그린다  3) 다운로드 버튼 하나로 JPG·SVG·JSON 저장
 * 모든 처리는 브라우저 안에서 일어나며 서버로 보내는 데이터는 없다.
 */
(function () {
    'use strict';
    var BASE = '../';
    var EXAMPLES = [
        ['bar-horizontal', '가로 막대'],
        ['bar-vertical', '세로 막대'],
        ['line', '꺾은선'],
        ['line-multi', '꺾은선 여러 개'],
        ['pie', '원그래프'],
        ['table', '표'],
        ['stat-table', '숫자 카드 + 표'],
        ['text', '텍스트 강조'],
        ['chat-interview', '대화 - 인터뷰'],
        ['chat-call', '대화 - 전화 통화'],
        ['chat-kakao', '대화 - 카카오톡'],
        ['chat-telegram', '대화 - 텔레그램'],
        ['chat-transcript', '대화 - 회의 녹취'],
    ];
    var SPEC_URL = 'https://raw.githubusercontent.com/Newstapa/design-system/main/for-ai/json-spec.md';
    var OPEN_URL = 'https://newstapa.github.io/design-system/web/#json=';
    // 복사되는 요청문은 짧게. 링크 만드는 방법 등 자세한 내용은 지침(json-spec.md)의 '그래픽 열기 링크'에 있다.
    var SHORT_PROMPT =
        '아래 지침을 읽고, JSON과 지침의 \'그래픽 열기\' 링크를 만들어 주세요. (Gemini라면 링크 없이 JSON만)\n' +
        SPEC_URL +
        '\n\n[기사 또는 데이터]\n';
    var PROMPT_TAIL =
        '\n\n---\n위 지침에 따라 아래 기사(또는 데이터)로 그래픽 JSON을 만들어 주세요.\n\n[기사 또는 데이터]\n';

    var $ = function (id) {
        return document.getElementById(id);
    };
    var specEl = $('spec'),
        msgEl = $('messages'),
        mount = $('mount'),
        scaler = $('scaler'),
        stage = $('stage');
    var accentEl = $('accent'),
        sizeEl = $('sizeInfo'),
        saveBtn = $('save'),
        emptyEl = $('empty');
    var tokens = null,
        baseTokens = null,
        geo = null,
        timer = null,
        lastTitle = 'graphic',
        renderedInput = null,
        revision = 0,
        activeSvgEditor = null;

    window.NT_LOGO_SRC = BASE + 'assets/logo.png';
    window.NT_TELEGRAM_BG = BASE + 'assets/chat/telegram-bg.jpg'; // 대화(app: telegram) 배경 무늬

    function toast(msg) {
        var t = $('toast');
        t.textContent = msg;
        t.classList.add('show');
        clearTimeout(t._h);
        t._h = setTimeout(function () {
            t.classList.remove('show');
        }, 2200);
    }
    function esc(s) {
        return String(s).replace(/[&<>]/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c];
        });
    }

    // AI 답변에 설명 문장이나 ```json 이 섞여 있어도 JSON 부분만 꺼낸다
    function extractJSON(text) {
        var fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
        if (fence) text = fence[1];
        var a = text.indexOf('{'),
            b = text.lastIndexOf('}');
        if (a < 0 || b < a) throw new Error('JSON을 찾지 못했습니다. { 로 시작하는 내용을 붙여넣어 주세요.');
        var body = text.slice(a, b + 1);
        try {
            return JSON.parse(body);
        } catch (e) {
            var m = String(e.message).match(/position (\d+)/),
                where = '';
            if (m) {
                var pos = +m[1],
                    line = body.slice(0, pos).split('\n').length;
                where = ' (' + line + '번째 줄 근처)';
            }
            throw new Error('JSON 형식 오류' + where + ': 쉼표·따옴표·괄호가 빠졌는지 확인하세요.');
        }
    }

    function showMessages(err, warns) {
        if (err) {
            msgEl.innerHTML = '<div class="err">' + esc(err) + '</div>';
            return;
        }
        if (!warns.length) {
            msgEl.innerHTML = '<div class="ok">경고 없음 — 숫자와 출처를 확인한 뒤 저장하세요.</div>';
            return;
        }
        msgEl.innerHTML =
            '<div class="warn-title">확인할 점 ' +
            warns.length +
            '개</div><ul>' +
            warns
                .map(function (w) {
                    return '<li>' + esc(w) + '</li>';
                })
                .join('') +
            '</ul>';
    }


    // 숫자 문자열과 누락값을 0으로 바꾸지 않는다. 선의 명시적 null은 끊긴 지점이다.
    function numberIssues(spec, prefix) {
        prefix = prefix || '';
        var issues = [];
        function add(message) { issues.push(prefix + message); }
        function number(v) { return typeof v === 'number' && Number.isFinite(v); }
        function rowName(v, i) { return typeof v === 'string' && v.trim() ? '‘' + v + '’' : (i + 1) + '번째 항목'; }
        if (spec.type === 'stack' && Array.isArray(spec.blocks)) {
            return spec.blocks.reduce(function (all, block, i) {
                return block && typeof block === 'object'
                    ? all.concat(numberIssues(block, prefix + (i + 1) + '번째 그래픽 · '))
                    : all;
            }, []);
        }
        if ((spec.type === 'bar' && !spec.series && !spec.grouped) || spec.type === 'pie') {
            if (!Array.isArray(spec.data) || !spec.data.length) add('data에 숫자 항목을 하나 이상 넣어 주세요.');
            else {
                var sum = 0;
                spec.data.forEach(function (row, i) {
                    var v = row && row.value, name = rowName(row && row.label, i);
                    if (!number(v)) add(name + '의 값(data[' + i + '].value)은 숫자여야 해요. 예: 1480');
                    else if (spec.type === 'pie' && v < 0) add(name + '의 값은 원그래프에서 음수일 수 없어요.');
                    else sum += v;
                });
                if (!issues.length && spec.type === 'pie' && (!Number.isFinite(sum) || sum <= 0))
                    add('원그래프 값의 합계는 0보다 큰 유한한 수여야 해요.');
            }
        }
        if (spec.type === 'line') {
            if (!Array.isArray(spec.x) || !spec.x.length) add('x에 가로축 항목을 하나 이상 넣어 주세요.');
            if (!Array.isArray(spec.series) || !spec.series.length) add('series에 계열을 하나 이상 넣어 주세요.');
            else {
                var any = false;
                spec.series.forEach(function (series, i) {
                    var name = rowName(series && series.name, i);
                    if (!series || !Array.isArray(series.values)) {
                        add(name + '에 값 목록(values)이 필요해요.');
                        return;
                    }
                    if (Array.isArray(spec.x) && series.values.length !== spec.x.length)
                        add(name + '의 값 개수(' + series.values.length + ')가 가로축 항목 수(' + spec.x.length + ')와 달라요.');
                    series.values.forEach(function (v, j) {
                        if (number(v)) any = true;
                        else if (v !== null) add(name + '의 ' + (j + 1) + '번째 값은 숫자 또는 빈 지점(null)이어야 해요.');
                    });
                });
                if (!any && !issues.length) add('꺾은선에 실제 숫자가 하나 이상 필요해요.');
            }
            ['yMin', 'yMax'].forEach(function (k) {
                if (spec[k] != null && !number(spec[k])) add(k + '은 숫자여야 해요.');
            });
        }
        return issues;
    }

    function sourceMissing(spec) {
        return spec.type !== 'text' && spec.type !== 'image' &&
            (typeof spec.source !== 'string' || !spec.source.replace(/^\s*(?:출처|자료|제공)\s*[:：]/, '').trim());
    }

    function packedSpec(spec) {
        var result = JSON.parse(JSON.stringify(spec));
        if (result.type === 'image' && window.NT_IMAGES && window.NT_IMAGES[result.image])
            result.image = window.NT_IMAGES[result.image];
        if (result.type === 'chat') (result.people || []).forEach(function (p) {
            if (p && typeof p.photo === 'string' && window.NT_IMAGES && window.NT_IMAGES[p.photo])
                p.photo = window.NT_IMAGES[p.photo];
        });
        return result;
    }

    function needsMap(spec) {
        return (
            spec.type === 'map' ||
            (spec.blocks || []).some(function (b) {
                return b.type === 'map';
            })
        );
    }

    function outSize() {
        var frame = mount.firstElementChild;
        if (!frame || !tokens) return null;
        var k = tokens.canvas.scale;
        return { w: Math.round(frame.offsetWidth * k), h: Math.round(frame.offsetHeight * k) };
    }
    function fit() {
        var sz = outSize();
        if (!sz) sizeEl.textContent = '';
        else if (sz.w) sizeEl.textContent = 'W' + sz.w + ' × H' + sz.h; // 저장 크기(px). 미리보기가 숨겨져 0으로 잴 때는 그대로 둔다
        var fig = scaler.parentElement,
            frame = mount.firstElementChild;
        if (fig.clientWidth === 0) return; // 모바일 입력 탭에서 숨겨진 미리보기
        if (!frame) {
            fig.style.height = '';
            fig.style.minHeight = '';
            return;
        }
        fig.style.minHeight = '0';
        var avail = fig.clientWidth,
            w = frame.offsetWidth,
            s = Math.min(1, avail / w);
        scaler.style.width = w + 'px';
        scaler.style.transform = 'scale(' + s + ')';
        fig.style.height = frame.offsetHeight * s + 'px';
    }

    var EMPTY_HTML = null;
    // 예시에서 '이미지'를 고르면 빈 미리보기 자리에 이미지 선택 버튼을 띄운다 (끌어다 놓기도 됨)
    var imageMode = false;
    var PICK_HTML =
        '<div class="pick">' +
        '<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-8 8"/></svg>' +
        '<button type="button" class="btn primary pick-btn">이미지 선택</button>' +
        '<p>또는 사진·캡처 파일을 여기로 끌어다 놓으세요<br><span>뉴스타파 틀(위 가로선, 로고, 출처)에 들어갑니다</span></p></div>';
    function resetEmpty() {
        if (EMPTY_HTML == null) EMPTY_HTML = emptyEl.innerHTML;
        emptyEl.innerHTML = imageMode ? PICK_HTML : EMPTY_HTML;
        emptyEl.classList.toggle('picker', imageMode);
        emptyEl.classList.remove('designer-note');
    }
    // ---------- 미리보기에서 글자 고치기 ----------
    // 모든 유형에서 켠다. 고칠 수 있는 글자에는 엔진이 data-path(JSON 경로)를 달아 둔다.
    // - HTML 글자(제목·부제·출처·표·문장 등): 그 자리에서 바로 고친다. 엔터는 줄바꿈, **강조**는 유지.
    // - 그래프 안 글자(SVG — 항목 이름·값·계열 이름·x축·주석): 누르면 그 위에 입력칸이 뜨고, 엔터로 반영한다.
    //   값(data-num)은 숫자만 받고, 바뀐 값으로 그래프를 다시 그린다.
    function isEditable(spec) {
        return !!spec;
    }
    function getPathValue(spec, path) {
        var o = spec;
        path.split('.').forEach(function (k) {
            if (o != null) o = o[/^\d+$/.test(k) ? Number(k) : k];
        });
        return o;
    }
    function parseSvgNumber(value) {
        // 입력 전체를 검사한 뒤 쉼표와 허용된 표시용 단위만 제거한다.
        var match = value.trim().match(/^([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?:[ \t]*(?:%|건|명|개|회|원))?$/);
        if (!match) return null;
        var n = Number(match[1].replace(/,/g, ''));
        return Number.isFinite(n) ? n : null;
    }
    function editSvgText(el, spec) {
        if (activeSvgEditor) activeSvgEditor(true);
        var path = el.getAttribute('data-path'),
            isNum = el.hasAttribute('data-num');
        var cur;
        try {
            cur = getPathValue(extractJSON(specEl.value), path);
        } catch (e) {}
        if (cur == null) cur = el.getAttribute('data-raw') || el.textContent;
        var r = el.getBoundingClientRect(),
            fs = Math.max(13, Math.round(r.height * 0.82));
        var box = document.createElement('textarea');
        box.className = 'svg-edit';
        box.value = String(cur);
        box.rows = String(cur).split('\n').length;
        box.spellcheck = false;
        box.setAttribute('aria-label', isNum ? '그래프 값 편집' : '그래프 글자 편집');
        box.style.left = Math.max(4, Math.min(r.left - 8, window.innerWidth - Math.max(r.width + 48, 108))) + 'px';
        box.style.top = Math.max(4, r.top - 6) + 'px';
        box.style.fontSize = fs + 'px';
        box.style.minWidth = Math.max(r.width + 40, 90) + 'px';
        document.body.appendChild(box);
        box.focus();
        box.select();
        var done = false;
        activeSvgEditor = finish;
        function returnFocus() {
            var targets = mount.querySelectorAll('svg [data-path]');
            for (var i = 0; i < targets.length; i++) {
                if (targets[i].getAttribute('data-path') === path) {
                    targets[i].focus({ preventScroll: true });
                    return;
                }
            }
        }
        function finish(save, refocus) {
            if (done) return;
            done = true;
            activeSvgEditor = null;
            var v = box.value;
            box.remove();
            if (!save || v === String(cur)) { if (refocus) returnFocus(); return; }
            if (isNum) {
                v = parseSvgNumber(v);
                if (v === null) {
                    toast('숫자를 확인해 주세요. 이전 값을 유지했어요.');
                    if (refocus) returnFocus();
                    return;
                }
            }
            var s2;
            try {
                s2 = extractJSON(specEl.value);
            } catch (e) {
                return;
            }
            setPathValue(s2, path, v);
            specEl.value = JSON.stringify(s2, null, 2);
            track('inline_edit', { field: path.replace(/\.\d+/g, '').replace(/^blocks\./, ''), graphic_type: spec.type });
            render().then(function () { if (refocus) returnFocus(); });
        }
        box.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                finish(true, true);
            }
            if (e.key === 'Escape') { e.preventDefault(); finish(false, true); }
        });
        box.addEventListener('blur', function () {
            finish(true);
        });
    }
    function plainEditable(el) {
        try {
            el.contentEditable = 'plaintext-only';
        } catch (e) {}
        if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
    }
    function insertBreak() {
        if (!document.execCommand('insertLineBreak')) document.execCommand('insertHTML', false, '<br>');
    }
    function readRich(el) {
        // 글자 + 줄바꿈 + **강조** 표시를 되살린다
        var out = '';
        (function walk(n) {
            n.childNodes.forEach(function (c) {
                if (c.nodeType === 3) out += c.nodeValue;
                else if (c.nodeName === 'BR') out += '\n';
                else if (c.nodeName === 'B' && c.classList.contains('mk')) {
                    out += '**';
                    walk(c);
                    out += '**';
                } else if (c.nodeName === 'SPAN' && c.classList.contains('rd'))
                    out += '[[' + (c.getAttribute('data-raw') || '가림') + ']]';
                else if (c.nodeName === 'DIV' || c.nodeName === 'P') {
                    if (out && !/\n$/.test(out)) out += '\n';
                    walk(c);
                } else walk(c);
            });
        })(el);
        return out
            .replace(/\u00a0/g, ' ')
            .replace(/\*\*\*\*/g, '')
            .replace(/\n+$/, '');
    }
    function setPathValue(spec, path, v) {
        var ks = path.split('.'),
            o = spec;
        if (ks[0] === 'notes' && !spec.notes && spec.note != null) {
            spec.notes = [].concat(spec.note);
            delete spec.note;
        }
        if (path === 'source') {
            spec.source = v;
            return;
        }
        for (var i = 0; i < ks.length - 1; i++) {
            var k = /^\d+$/.test(ks[i]) ? Number(ks[i]) : ks[i];
            if (o[k] == null || typeof o[k] !== 'object') return; // 없는 경로는 건드리지 않는다
            o = o[k];
        }
        var last = /^\d+$/.test(ks[ks.length - 1]) ? Number(ks[ks.length - 1]) : ks[ks.length - 1];
        o[last] = v;
    }
    function syncField(el) {
        var spec;
        try {
            spec = extractJSON(specEl.value);
        } catch (e) {
            return;
        }
        var path = el.getAttribute('data-path'), value = readRich(el);
        if (getPathValue(spec, path) === value) return;
        setPathValue(spec, path, value);
        specEl.value = JSON.stringify(spec, null, 2);
    }
    function enableEdit(spec) {
        var on = isEditable(spec);
        document.querySelector('.article-mock').classList.toggle('can-edit-graphic', on);
        if (!on) return;
        mount.querySelectorAll('[data-path]').forEach(function (el) {
            if (el.namespaceURI === 'http://www.w3.org/2000/svg') {
                // 그래프 안 글자는 마우스와 키보드로 같은 입력칸을 연다.
                el.setAttribute('tabindex', '0');
                el.setAttribute('role', 'button');
                el.setAttribute('aria-label', (el.hasAttribute('data-num') ? '값 편집: ' : '글자 편집: ') + el.textContent);
                el.addEventListener('keydown', function (e) {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    e.preventDefault();
                    editSvgText(el, spec);
                });
                el.addEventListener('click', function (e) {
                    e.stopPropagation();
                    editSvgText(el, spec);
                });
                return;
            }
            plainEditable(el);
            el.spellcheck = false;
            el.addEventListener('keydown', function (e) {
                if (e.key === 'Enter' && !e.isComposing) {
                    e.preventDefault();
                    insertBreak();
                    syncField(el);
                }
                if (e.key === 'Escape') el.blur();
            });
            el.addEventListener('paste', function (e) {
                e.preventDefault();
                document.execCommand(
                    'insertText',
                    false,
                    (e.clipboardData || window.clipboardData).getData('text/plain')
                );
            });
            el.addEventListener('input', function () {
                el.__edited = true;
                syncField(el);
            });
            el.addEventListener('blur', function () {
                syncField(el);
                if (el.__edited) {
                    el.__edited = false;
                    track('inline_edit', {
                        field: String(el.getAttribute('data-path'))
                            .replace(/\.\d+/g, '')
                            .replace(/^blocks\./, ''),
                        graphic_type: spec.type,
                    });
                }
                setTimeout(function () {
                    // 다른 글자로 옮겨 가는 중이면 그 글자를 마친 뒤 다시 그린다
                    var a = document.activeElement;
                    if (a && mount.contains(a) && a.hasAttribute('data-path')) return;
                    render();
                }, 0);
            });
        });
    }
    // ---------- 이미지 넣기 (버튼 또는 미리보기에 끌어다 놓기) ----------
    window.NT_IMAGES = window.NT_IMAGES || {};
    var uploadVia = 'button';
    // 대화 유형이면 사진을 인물(people)에 넣는다: 누른·끌어다 놓은 동그라미의 인물, 아니면 사진이 빈 첫 인물
    function chatTarget(spec, idx) {
        var ps = spec.people || [];
        if (idx != null && ps[idx]) return idx;
        for (var i = 0; i < ps.length; i++)
            if (typeof ps[i].photo !== 'string' && ps[i].photo !== false && ps[i].side !== 'right') return i;
        for (i = 0; i < ps.length; i++) if (ps[i].photo !== false && ps[i].side !== 'right') return i;
        return ps.length ? 0 : null;
    }
    function useImage(file, personIdx) {
        if (!file || !/^image\//.test(file.type)) {
            toast('이미지 파일(JPG·PNG 등)만 넣을 수 있습니다.');
            return;
        }
        var rd = new FileReader();
        rd.onload = function () {
            var name = file.name || 'image';
            window.NT_IMAGES[name] = rd.result;
            var spec = null;
            try {
                spec = extractJSON(specEl.value);
            } catch (e) {}
            if (spec && spec.type === 'chat') {
                var pi = chatTarget(spec, personIdx);
                if (pi == null) {
                    toast('people에 인물을 먼저 넣어 주세요.');
                    return;
                }
                spec.people[pi].photo = name;
                specEl.value = JSON.stringify(spec, null, 2);
                render();
                track('image_upload', { method: uploadVia, file_type: file.type, graphic_type: 'chat' });
                toast((spec.people[pi].name || '인물') + ' 사진을 넣었습니다. 다른 인물은 사진 자리를 눌러 넣으세요.');
                return;
            }
            imageMode = false;
            if (spec && spec.type === 'image') spec.image = name;
            else spec = { type: 'image', image: name };
            specEl.value = JSON.stringify(spec, null, 2);
            $('example').value = 'image';
            render();
            track('image_upload', { method: uploadVia, file_type: file.type });
            toast('이미지를 넣었습니다. 바꾸려면 미리보기 위 "이미지 교체"를 누르세요.');
        };
        rd.readAsDataURL(file);
    }
    function setupImageInput() {
        var inp = $('imageFile');
        inp.addEventListener('change', function () {
            uploadVia = 'button';
            useImage(inp.files[0]);
            inp.value = '';
        });
        emptyEl.addEventListener('click', function (e) {
            if (e.target.closest('.pick-btn')) inp.click();
        });
        // 이미지형: 미리보기 위 '이미지 교체'·'삭제' (저장 파일에는 들어가지 않음)
        $('imgReplace').addEventListener('click', function () {
            uploadVia = 'replace';
            inp.click();
        });
        $('imgDelete').addEventListener('click', function () {
            imageMode = true;
            specEl.value = '';
            $('example').value = 'image';
            render();
            track('image_delete');
        });
        mount.addEventListener('click', function (e) {
            if (e.target.closest && e.target.closest('.nt-image-empty')) inp.click();
        }); // 이미지가 빈 image 유형
        var fig = document.querySelector('.graphic');
        ['dragenter', 'dragover'].forEach(function (t) {
            fig.addEventListener(t, function (e) {
                if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0) {
                    e.preventDefault();
                    fig.classList.add('dragover');
                }
            });
        });
        ['dragleave', 'drop'].forEach(function (t) {
            fig.addEventListener(t, function () {
                fig.classList.remove('dragover');
            });
        });
        fig.addEventListener('drop', function (e) {
            if (e.dataTransfer && e.dataTransfer.files.length) {
                e.preventDefault();
                uploadVia = 'drop';
                var av = e.target.closest && e.target.closest('.nt-av');
                useImage(e.dataTransfer.files[0], av ? Number(av.getAttribute('data-person')) : null);
            }
        });
        // 대화 유형: 사진 동그라미를 누르면 그 인물 사진을 고른다
        var avInput = document.createElement('input');
        avInput.type = 'file';
        avInput.accept = 'image/*';
        avInput.hidden = true;
        document.body.appendChild(avInput);
        var avIdx = null;
        avInput.addEventListener('change', function () {
            uploadVia = 'avatar';
            useImage(avInput.files[0], avIdx);
            avInput.value = '';
        });
        mount.addEventListener('click', function (e) {
            var av = e.target.closest && e.target.closest('.nt-av');
            if (!av) return;
            avIdx = Number(av.getAttribute('data-person'));
            avInput.click();
        });
        // 이미지가 다 읽힌 뒤 크기 다시 맞추기
        mount.addEventListener(
            'load',
            function (e) {
                if (e.target.tagName === 'IMG') fit();
            },
            true
        );
    }

    function setupArticleEdit() {
        try {
            document.execCommand('defaultParagraphSeparator', false, 'p');
        } catch (e) {}
        document.querySelectorAll('.article-text').forEach(function (box) {
            box.addEventListener('paste', function (e) {
                // 서식 없이 문단만
                e.preventDefault();
                var t = (e.clipboardData || window.clipboardData).getData('text/plain');
                var html = t
                    .split(/\r?\n\s*\r?\n|\r?\n/)
                    .map(function (line) {
                        return line.trim();
                    })
                    .filter(Boolean)
                    .map(function (line) {
                        return '<p>' + esc(line) + '</p>';
                    })
                    .join('');
                document.execCommand('insertHTML', false, html || '');
            });
            box.addEventListener('input', function () {
                if (!box.querySelector('p')) box.innerHTML = '<p><br></p>';
                fit();
                track('article_text_edit', null, true);
            });
        });
    }

    var pendingPaste = false; // JSON 칸에 붙여넣은 직후 한 번만 결과를 기록
    async function render() {
        var run = ++revision, raw = specEl.value, text = raw.trim();
        renderedInput = null;
        saveBtn.disabled = true;
        $('previewIssue').hidden = true;
        if (EMPTY_HTML == null) EMPTY_HTML = emptyEl.innerHTML;
        if (!text) {
            $('imgTools').hidden = true;
            $('avatarCtl').hidden = true;
            resetEmpty();
            mount.innerHTML = '';
            emptyEl.hidden = false;
            saveBtn.disabled = true;
            msgEl.innerHTML = '';
            fit();
            return;
        }
        var spec;
        try {
            spec = extractJSON(text);
        } catch (e) {
            if (pendingPaste) {
                pendingPaste = false;
                track('json_error');
            }
            showMessages(e.message);
            mount.innerHTML = '';
            resetEmpty();
            emptyEl.hidden = false;
            $('imgTools').hidden = true;
            announceIssue(e.message);
            fit();
            return;
        }
        var errors = numberIssues(spec);
        if (errors.length) {
            var first = errors[0];
            showMessages(errors.slice(0, 6).join('\n') + (errors.length > 6 ? '\n외 ' + (errors.length - 6) + '개' : ''));
            mount.innerHTML = '';
            resetEmpty();
            emptyEl.hidden = false;
            emptyEl.textContent = '숫자를 확인하면 그래픽을 다시 그립니다.';
            $('imgTools').hidden = true;
            announceIssue(first);
            lastTitle = typeof spec.title === 'string' ? spec.title : 'graphic';
            renderedInput = raw;
            saveBtn.disabled = false; // 편집용 JSON은 받을 수 있다.
            fit();
            return;
        }
        try {
            if (needsMap(spec) && !geo) {
                geo = await (await fetch(BASE + 'assets/maps/korea-sido.geo.json')).json();
                window.NT_GEO_KOREA = geo;
            }
            if (run !== revision || raw !== specEl.value) return;
            scaler.style.transform = 'none'; // 엔진의 넘침 검사가 실제 크기로 이뤄지도록
            mount.innerHTML = '';
            var warns = NT.render(spec, tokens, mount);
            emptyEl.hidden = true;
            saveBtn.disabled = false;
            renderedInput = raw;
            resetEmpty();
            lastTitle = (spec.title || 'graphic').replace(/\n/g, ' ');
            var newAcc = tokens.accents && tokens.accents[spec.accent] ? spec.accent : tokens.defaultAccent;
            if (accentEl.value !== newAcc) {
                accentEl.value = newAcc;
                if (window.NTTuner) NTTuner.rebuild();
            }
            showMessages(null, warns);
            if (pendingPaste) {
                pendingPaste = false;
                track('json_paste', { graphic_type: spec.type, warnings: warns.length });
            }
            enableEdit(spec);
            $('imgTools').hidden = !(spec.type === 'image' && spec.image);
            $('avatarCtl').hidden = spec.type !== 'chat';
            $('avatars').value = spec.avatars === false ? 'off' : 'on';
            if (window.NTTuner) NTTuner.refreshSpec(spec);
        } catch (e) {
            if (run !== revision || raw !== specEl.value) return;
            mount.innerHTML = '';
            emptyEl.hidden = false;
            saveBtn.disabled = true;
            announceIssue((e && e.message) || String(e));
            $('imgTools').hidden = true;
            if (pendingPaste) {
                pendingPaste = false;
                track(e && e.designer ? 'designer_only_blocked' : 'render_error', {
                    graphic_type: (spec && spec.type) || 'unknown',
                    detail: String((e && e.designer) || (e && e.message) || e).slice(0, 90),
                });
            }
            if (e && e.designer) {
                emptyEl.textContent = e.message;
                emptyEl.classList.add('designer-note');
            }
            if (e && e.designer)
                msgEl.innerHTML =
                    '<div class="designer"><b>디자이너 문의가 필요한 유형</b>' + esc(e.message) + '</div>';
            else showMessages('그리기 오류: ' + ((e && e.message) || e));
        }
        fit();
    }

    function announceIssue(message) {
        var box = $('previewIssue');
        box.textContent = message;
        box.hidden = false;
    }

    function fileBase() {
        var d = new Date(),
            ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
        return ymd + '_' + lastTitle.replace(/[\\/:*?"<>|'\s]+/g, '_').slice(0, 40);
    }
    function download(blob, name) {
        var href = URL.createObjectURL(blob),
            a = document.createElement('a');
        a.href = href;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () {
            URL.revokeObjectURL(href);
        }, 5000);
    }
    var wait = function (ms) {
        return new Promise(function (r) {
            setTimeout(r, ms);
        });
    };
    // JPG(기사용) · SVG(일러스트레이터 수정용) · JSON(다시 불러오기용)을 한 번에 받는다
    // ---------- 팝업 닫기 (닫는 움직임을 보여 준 뒤 닫음) ----------
    // 팝업을 누른 버튼 자리에서, 버튼 오른쪽 끝에 맞춰 연다
    var EDGE = 16;
    function placeModal(d) {
        var btn = d.__anchor;
        if (!btn || !d.open) return;
        var r = btn.getBoundingClientRect(),
            vw = document.documentElement.clientWidth,
            vh = window.innerHeight;
        d.style.maxHeight = '';
        d.style.top = '';
        d.style.bottom = '';
        var w = d.offsetWidth,
            h = d.scrollHeight;
        var leftAlign = d.getAttribute('data-align') === 'left'; // 왼쪽에 있는 버튼(요청문 복사)은 팝업 왼쪽을 버튼 왼쪽에 맞춘다
        var right = leftAlign ? Math.max(EDGE, vw - r.left - w) : Math.max(EDGE, vw - r.right);
        if (vw - right - w < EDGE) right = Math.max(EDGE, vw - EDGE - w); // 왼쪽으로 넘치면 화면 안으로
        d.style.right = right + 'px';
        var dx = d.getBoundingClientRect().right - r.right; // 스크롤바 자리 등으로 생긴 차이를 실제로 재서 맞춘다
        if (!leftAlign && Math.abs(dx) > 0.5 && vw - (right + dx) - w >= EDGE - 0.5) {
            right += dx;
            d.style.right = right + 'px';
        }
        // 팝업 위쪽을 버튼 위쪽에 맞춰 버튼 자리에서 바로 펼친다. 아래가 모자라면 팝업 아래쪽을 버튼 아래쪽에 맞춰 위로 펼친다
        var below = vh - r.top - EDGE,
            above = r.bottom - EDGE;
        if (h <= below || below >= above) {
            d.style.top = r.top + 'px';
            d.style.maxHeight = Math.max(200, below) + 'px';
            d.classList.remove('up');
        } else {
            d.style.bottom = vh - r.bottom + 'px';
            d.style.maxHeight = Math.max(200, above) + 'px';
            d.classList.add('up');
        }
    }
    function openModal(d, btn) {
        d.__anchor = btn;
        d.classList.add('anchored');
        document.documentElement.classList.add('modal-open'); // 열려 있는 동안 뒤 페이지 스크롤 잠금 (위치를 재기 전에 먼저)
        if (d.showModal) d.showModal();
        else d.setAttribute('open', '');
        // 위아래 어디에도 다 안 들어가면(작은 화면), 버튼이 화면 위쪽에 오도록 페이지를 올린 뒤 그 아래에 연다
        var r = btn.getBoundingClientRect(),
            vh = window.innerHeight,
            h = d.scrollHeight;
        if (h > vh - r.top - EDGE && h > r.bottom - EDGE) {
            var y = window.scrollY + r.top - EDGE;
            var root = document.documentElement;
            root.classList.remove('modal-open');
            root.style.scrollBehavior = 'auto';
            window.scrollTo(0, y);
            root.classList.add('modal-open');
        }
        placeModal(d);
    }
    window.addEventListener('resize', function () {
        document.querySelectorAll('dialog.modal[open]').forEach(placeModal);
    });
    window.addEventListener(
        'scroll',
        function () {
            document.querySelectorAll('dialog.modal[open]').forEach(placeModal);
        },
        true
    );

    function closeModal(d) {
        if (!d.open || d.classList.contains('closing')) return;
        var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduce) {
            d.close();
            return;
        }
        d.classList.add('closing');
        setTimeout(function () {
            d.classList.remove('closing');
            d.close();
        }, 190);
    }
    document.querySelectorAll('dialog.modal').forEach(function (d) {
        d.addEventListener('close', function () {
            if (!document.querySelector('dialog.modal[open]')) document.documentElement.classList.remove('modal-open');
        });
        d.addEventListener('cancel', function (e) {
            e.preventDefault();
            closeModal(d);
        }); // Esc도 같은 움직임으로
    });

    // ---------- 다운로드 (팝업에서 JPG·SVG·JSON 하나씩) ----------
    function updateDownloadChecks(spec) {
        var errors = numberIssues(spec), missing = sourceMissing(spec), dlg = $('dlDialog');
        var panel = $('dlCheck'), check = $('dlSourceAck'), needsAck = missing && !errors.length;
        panel.hidden = !errors.length && !missing;
        $('dlCheckText').textContent = errors.length
            ? errors[0] + ' 숫자를 고치기 전에는 JPG·SVG를 받을 수 없어요. 편집용 JSON은 받을 수 있어요.'
            : missing ? '출처가 비어 있어요. 기사에 넣기 전에 출처를 확인해 주세요.' : '';
        $('dlSourceLabel').hidden = !needsAck;
        if (!needsAck) check.checked = false;
        dlg.querySelectorAll('[data-dl="jpg"], [data-dl="svg"]').forEach(function (b) {
            b.disabled = b.getAttribute('aria-busy') === 'true' || !!errors.length || (needsAck && !check.checked);
        });
        return errors;
    }
    async function openDownload() {
        if (activeSvgEditor) activeSvgEditor(true);
        if (document.activeElement && mount.contains(document.activeElement)) document.activeElement.blur();
        clearTimeout(timer);
        if (renderedInput !== specEl.value) await render();
        if (saveBtn.disabled || renderedInput !== specEl.value) return;
        var spec = extractJSON(specEl.value), sz = outSize(), dlg = $('dlDialog');
        $('dlSourceAck').checked = false;
        var errors = updateDownloadChecks(spec);
        $('dlSize').textContent = !errors.length && sz
            ? '저장 크기 가로 ' + sz.w.toLocaleString() + 'px × 세로 ' + sz.h.toLocaleString() + 'px · 파일 이름 ' + fileBase()
            : '편집용 파일 이름 ' + fileBase();
        openModal(dlg, saveBtn);
        track('download_open');
    }
    async function saveAs(kind, btn) {
        if (btn.disabled) return;
        var spec;
        try {
            spec = extractJSON(specEl.value);
        } catch (e) {
            toast('JSON 형식 오류를 먼저 고쳐 주세요.');
            return;
        }
        var errors = updateDownloadChecks(spec), frame = mount.firstElementChild;
        if (kind === 'json') {
            var name = fileBase() + '.json';
            download(new Blob([JSON.stringify(packedSpec(spec), null, 2) + '\n'], { type: 'application/json' }), name);
            track('graphic_download', { file_format: 'json', graphic_type: spec.type, accent: spec.accent || 'orange',
                image_height: frame ? frame.offsetHeight : 0, has_title: !!spec.title });
            toast('저장했습니다: ' + name);
            return;
        }
        if (errors.length || btn.disabled || !frame || renderedInput !== specEl.value) return;
        var label = btn.textContent;
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        btn.textContent = '저장 중…';
        var base = fileBase(),
            name = base + '.' + kind;
        // 화면의 미리보기는 그대로 두고, 화면 밖에 원본 크기 복사본을 만들어 그것으로 저장한다 (미리보기가 커졌다 작아지는 깜빡임 방지)
        var host = document.createElement('div');
        host.setAttribute('aria-hidden', 'true');
        host.style.cssText = 'position:fixed;left:-100000px;top:0;pointer-events:none;';
        var shot = frame.cloneNode(true);
        shot.removeAttribute('id');
        shot.querySelectorAll('[contenteditable]').forEach(function (el) {
            el.removeAttribute('contenteditable');
        });
        host.appendChild(shot);
        document.body.appendChild(host);
        try {
            await Promise.all(
                Array.prototype.map.call(shot.querySelectorAll('img'), function (im) {
                    return im.decode ? im.decode().catch(function () {}) : null;
                })
            );
            frame = shot;
            if (kind === 'jpg') {
                var url = await htmlToImage.toJpeg(frame, {
                    quality: tokens.canvas.quality / 100,
                    pixelRatio: tokens.canvas.scale,
                    backgroundColor: (tokens.color && tokens.color.background) || '#FFFFFF',
                    cacheBust: false,
                });
                download(await (await fetch(url)).blob(), name);
            } else if (kind === 'svg') {
                download(new Blob([NTExport.toSVG(frame, tokens.canvas.scale)], { type: 'image/svg+xml' }), name);
            }
            var sz = outSize();
            track('graphic_download', {
                file_format: kind,
                graphic_type: spec.type,
                accent: spec.accent || 'orange',
                image_height: sz.h,
                has_title: spec.title ? 'yes' : 'no',
            });
            toast('저장했습니다: ' + name);
        } catch (e) {
            track('download_error', {
                file_format: kind,
                graphic_type: spec.type,
                detail: String((e && e.message) || e).slice(0, 90),
            });
            toast(kind.toUpperCase() + ' 저장 실패: ' + ((e && e.message) || e));
        }
        host.remove();
        btn.removeAttribute('aria-busy');
        btn.disabled = false;
        btn.textContent = label;
        updateDownloadChecks(spec);
    }

    async function copyText(txt) {
        if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(txt);
        else {
            var ta = document.createElement('textarea');
            ta.value = txt;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
        }
    }
    // ---------- 사용 통계 (Google Analytics 4) ----------
    // 모든 이벤트에 designer_mode(디자이너가 쓴 기록인지)를 붙인다. 로컬 주소에서는 보내지 않는다(index.html).
    var tracked = {};
    function track(name, params, once) {
        try {
            if (once) {
                if (tracked[name]) return;
                tracked[name] = 1;
            }
            var ev = { designer_mode: isAdmin ? 'yes' : 'no' };
            if (params)
                Object.keys(params).forEach(function (k) {
                    ev[k] = params[k];
                });
            if (window.gtag) window.gtag('event', name, ev);
        } catch (e) {}
    }

    // 요청문 복사: 누르면 바로 복사하고, 요청문 내용과 쓰는 방법을 팝업으로 보여 준다(팝업 아래에서 한 번 더 복사 가능)
    // '다시 보지 않기'를 체크하면 다음부터는 팝업 없이 복사만 하고 짧은 알림만 띄운다(이 브라우저에만 저장, ?tour=1로 다시 켜짐).
    var PROMPT_POPUP_KEY = 'nt-prompt-popup-off';
    function promptPopupOff() {
        try {
            if (/[?&]tour=1/.test(location.search)) localStorage.removeItem(PROMPT_POPUP_KEY);
            return localStorage.getItem(PROMPT_POPUP_KEY) === '1';
        } catch (e) { return false; }
    }
    async function copyPrompt() {
        var copied = false;
        try {
            await copyText(SHORT_PROMPT);
            copied = true;
            track('copy_prompt');
        } catch (e) {}
        if (copied && promptPopupOff()) {
            toast('요청문을 복사했습니다. AI 새 대화창에 붙여넣고 기사나 데이터를 이어 붙이세요.');
            return;
        }
        $('promptNever').checked = promptPopupOff();
        $('promptText').textContent = SHORT_PROMPT.replace(/\n+$/, '') + '\n(여기에 기사나 데이터를 붙여넣기)';
        $('promptState').textContent = copied ? '요청문을 복사했습니다.' : '자동 복사가 되지 않았습니다. 아래 복사 버튼을 눌러 주세요.';
        $('promptState').classList.toggle('warn', !copied);
        openModal($('promptDialog'), $('copyPrompt'));
    }
    async function copyPromptAgain(btn) {
        try {
            await copyText(SHORT_PROMPT);
            track('copy_prompt', { from: 'popup' });
            $('promptState').textContent = '요청문을 복사했습니다.';
            $('promptState').classList.remove('warn');
            var label = btn.textContent;
            btn.textContent = '복사했습니다';
            setTimeout(function () {
                btn.textContent = label;
            }, 1400);
        } catch (e) {
            toast('복사 실패: ' + ((e && e.message) || e));
        }
    }
    async function copyFull() {
        try {
            var txt = await (await fetch(BASE + 'for-ai/json-spec.md')).text();
            await copyText(txt + PROMPT_TAIL);
            track('copy_full_guide');
            toast('전체 지침을 복사했습니다. AI 대화창에 붙여넣고 기사를 덧붙이세요.');
        } catch (e) {
            toast('복사 실패: ' + ((e && e.message) || e));
        }
    }

    // 강조색을 바꾸면 JSON의 accent 값을 고쳐 다시 그린다
    function changeAccent() {
        var spec;
        try {
            spec = extractJSON(specEl.value);
        } catch (e) {
            toast('먼저 JSON을 붙여넣어 주세요.');
            return;
        }
        if (accentEl.value === tokens.defaultAccent) delete spec.accent;
        else spec.accent = accentEl.value;
        specEl.value = JSON.stringify(spec, null, 2);
        render();
    }

    // 주소에는 공개 예시 이름만 넣는다. 편집한 JSON은 탐색 기록에 저장하지 않는다.
    function exampleFromAddress() {
        var name = new URLSearchParams(location.search).get('example');
        return name === 'image' || EXAMPLES.some(function (e) { return e[0] === name; }) ? name : '';
    }
    function pushExampleAddress(name) {
        if (exampleFromAddress() === name) return;
        try {
            var url = new URL(location.href);
            url.searchParams.set('example', name);
            history.pushState(null, '', url.href);
        } catch (e) {} // 주소를 바꿀 수 없는 환경에서도 예시는 열 수 있다
    }
    var exampleRequest = 0;
    async function loadExample(name, fromAddress) {
        var request = ++exampleRequest, select = $('example');
        function restoreSelection() { select.value = select.dataset.loaded || ''; }
        if (fromAddress && name === (select.dataset.loaded || '')) { restoreSelection(); return; }
        if (!name && !fromAddress) {
            // '불러오기'를 고르면 JSON 칸을 비우고 처음 화면으로
            exampleRequest++;
            select.dataset.loaded = '';
            select.value = '';
            imageMode = false;
            clearTimeout(timer);
            pendingPaste = false;
            specEl.value = '';
            try {
                var url = new URL(location.href);
                if (url.searchParams.has('example')) {
                    url.searchParams.delete('example');
                    history.pushState(null, '', url.href);
                }
            } catch (e) {}
            await render();
            track('example_clear');
            return;
        }
        var before = specEl.value;
        var text = '';
        if (name && name !== 'image') {
            try {
                var response = await fetch(BASE + 'examples/' + name + '.json');
                if (!response.ok) throw new Error('example');
                text = await response.text();
            } catch (e) {
                if (request === exampleRequest) {
                    restoreSelection();
                    toast('예시를 불러오지 못했습니다. 현재 입력은 유지했습니다.');
                }
                return;
            }
        }
        if (request !== exampleRequest) return;
        if (before !== specEl.value) { restoreSelection(); return; }
        select.dataset.loaded = name;
        select.value = name;
        imageMode = name === 'image';
        clearTimeout(timer);
        pendingPaste = false;
        specEl.value = text;
        if (!fromAddress) pushExampleAddress(name);
        await render();
        if (name) track('example_load', { example_name: name });
    }

    // ---------- 디자이너 모드 (로고 2초 길게 누르기) ----------
    // 디자인 조정·디자인 가이드·GitHub는 디자이너 모드에서만 보인다. 새로고침해도 유지되고, 탭을 닫으면 꺼진다(sessionStorage).
    // 화면에서 숨길 뿐 접근 제한(보안)은 아니다.
    var ADMIN_KEY = 'nt-admin',
        HOLD_MS = 2000,
        isAdmin = false;
    try {
        localStorage.removeItem(ADMIN_KEY);
        isAdmin = sessionStorage.getItem(ADMIN_KEY) === '1';
    } catch (e) {} // 예전(0.13.0~) localStorage 값은 지운다
    function currentTokens() {
        return isAdmin ? NTTuner.effective() : baseTokens;
    }
    function applyAdmin(on, announce) {
        isAdmin = on;
        document.body.classList.toggle('admin', on);
        document.title = (on ? 'Tapa Chart Pro' : 'Tapa Chart') + ' · 뉴스타파';
        try {
            if (on) sessionStorage.setItem(ADMIN_KEY, '1');
            else sessionStorage.removeItem(ADMIN_KEY);
        } catch (e) {}
        if (!on) {
            var j = document.querySelector('.tab[data-tab="json"]');
            if (j) j.click();
        } // 숨길 때는 JSON 탭으로
        if (baseTokens) {
            tokens = currentTokens();
            render();
        }
        if (announce) track('designer_mode', { enabled: on ? 'on' : 'off' });
        if (announce)
            toast(on ? '디자이너 모드를 켰습니다. 디자인 조정·가이드·GitHub가 보입니다.' : '디자이너 모드를 껐습니다.');
    }
    function setupAdmin() {
        applyAdmin(isAdmin, false);
        var mark = $('brandMark'),
            bar = $('topbar'),
            raf = 0,
            start = 0,
            p = 0,
            holding = false;
        var ring = bar.querySelector('.hold-ring'),
            rects = ring.querySelectorAll('rect'),
            fillRect = ring.querySelector('.fill'),
            startAt = 0;
        function sizeRing() {
            // 헤더 크기에 맞춰 테두리 사각형을 다시 잰다
            var w = bar.offsetWidth,
                hh = bar.offsetHeight,
                sw = 1,
                r = parseFloat(getComputedStyle(bar).borderTopLeftRadius) || 0;
            ring.setAttribute('viewBox', '0 0 ' + w + ' ' + hh);
            rects.forEach(function (el) {
                el.setAttribute('x', sw / 2);
                el.setAttribute('y', sw / 2);
                el.setAttribute('width', w - sw);
                el.setAttribute('height', hh - sw);
                el.setAttribute('rx', Math.max(0, r - sw / 2));
            });
            var rw = w - sw,
                rh = hh - sw,
                rr = Math.min(Math.max(0, r - sw / 2), rw / 2, rh / 2);
            var per = 2 * (rw + rh - 4 * rr) + 2 * Math.PI * rr;
            var mb = mark.getBoundingClientRect(),
                bb = bar.getBoundingClientRect();
            var sx = mb.left + mb.width / 2 - bb.left - sw / 2; // 로고 바로 위에서 출발
            startAt = (Math.min(Math.max(0, sx - rr), rw - 2 * rr) / per) * 100;
        }
        function setP(v) {
            p = v;
            fillRect.setAttribute('stroke-dasharray', (v * 100).toFixed(3) + ' ' + (100 - v * 100 + 0.001).toFixed(3));
            fillRect.setAttribute('stroke-dashoffset', (-startAt).toFixed(3));
        }
        sizeRing();
        setP(0);
        window.addEventListener('resize', sizeRing);
        function tick(now) {
            if (!holding) return;
            setP(Math.min(1, (now - start) / HOLD_MS));
            if (p >= 1) {
                finish();
                return;
            }
            raf = requestAnimationFrame(tick);
        }
        function begin(e) {
            if (e.button != null && e.button !== 0) return;
            e.preventDefault();
            sizeRing();
            holding = true;
            start = performance.now();
            bar.classList.remove('releasing');
            mark.classList.remove('pop');
            mark.classList.add('holding');
            bar.classList.add('holding');
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(tick);
        }
        function finish() {
            holding = false;
            mark.classList.remove('holding');
            bar.classList.remove('holding');
            bar.classList.add('releasing');
            void mark.offsetWidth;
            mark.classList.add('pop');
            setTimeout(function () {
                setP(0);
                mark.classList.remove('pop');
                bar.classList.remove('releasing');
            }, 450);
            if (navigator.vibrate)
                try {
                    navigator.vibrate(30);
                } catch (e) {}
            applyAdmin(!isAdmin, true);
        }
        function cancel() {
            if (!holding) return;
            holding = false;
            cancelAnimationFrame(raf);
            mark.classList.remove('holding');
            bar.classList.remove('holding');
            bar.classList.add('releasing');
            var from = p,
                t0 = performance.now();
            (function back(now) {
                // 게이지가 되감기며 사라진다
                var k = Math.min(1, (now - t0) / 250);
                setP(from * (1 - k));
                if (k < 1 && !holding) requestAnimationFrame(back);
                else if (!holding) bar.classList.remove('releasing');
            })(t0);
        }
        mark.addEventListener('pointerdown', begin);
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (t) {
            mark.addEventListener(t, cancel);
        });
        mark.addEventListener('contextmenu', function (e) {
            e.preventDefault();
        });
    }

    var setMobilePanel;
    function setupMobileWorkspace() {
        var workspace = document.querySelector('.workspace'), editor = $('editorPane'), preview = $('previewPane');
        var tabs = Array.prototype.slice.call(workspace.querySelectorAll('[data-mobile-tab]'));
        var narrow = window.matchMedia('(max-width: 900px)'), panel = 'editor';
        setMobilePanel = function (next) {
            var wasHidden = preview.hidden;
            panel = next;
            editor.hidden = narrow.matches && panel !== 'editor';
            preview.hidden = narrow.matches && panel !== 'preview';
            tabs.forEach(function (b) {
                var on = b.dataset.mobileTab === panel;
                b.setAttribute('aria-selected', String(on));
                b.tabIndex = on ? 0 : -1;
            });
            if (wasHidden && !preview.hidden && tokens && specEl.value.trim()) render();
            requestAnimationFrame(fit);
        };
        tabs.forEach(function (b, i) {
            b.addEventListener('click', function () { setMobilePanel(b.dataset.mobileTab); });
            b.addEventListener('keydown', function (e) {
                if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) === -1) return;
                e.preventDefault();
                var other = tabs[e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + 1) % tabs.length];
                setMobilePanel(other.dataset.mobileTab);
                other.focus();
            });
        });
        function applySize() { setMobilePanel(panel); }
        if (narrow.addEventListener) narrow.addEventListener('change', applySize);
        else narrow.addListener(applySize);
        $('articleToggle').addEventListener('click', function () {
            var button = this, visible = button.getAttribute('aria-expanded') !== 'true';
            button.setAttribute('aria-expanded', String(visible));
            button.textContent = visible ? '기사 본문 접기' : '기사 본문 함께 보기';
            $('stage').classList.toggle('mobile-with-article', visible);
            fit();
        });
        applySize();
        setMobilePanel.isNarrow = function () { return narrow.matches; };
    }
    async function init() {
        setupMobileWorkspace();
        var sel = $('example');
        EXAMPLES.forEach(function (e) {
            var o = document.createElement('option');
            o.value = e[0];
            o.textContent = e[1];
            sel.appendChild(o);
        });
        var io = document.createElement('option');
        io.value = 'image';
        io.textContent = '이미지 (사진·캡처)';
        sel.appendChild(io);
        specEl.addEventListener('input', function () {
            clearTimeout(timer);
            saveBtn.disabled = true;
            timer = setTimeout(render, 300);
        });
        specEl.addEventListener('paste', function () {
            pendingPaste = true;
        });
        // JSON 칸을 누르지 않아도 페이지 어디서든 ⌘V(Ctrl+V)로 붙여넣으면 JSON 칸에 넣고 그린다.
        // 다른 입력칸·고치는 중인 글자에 붙여넣을 때는 건드리지 않는다.
        document.addEventListener('paste', function (e) {
            var t = e.target;
            if (t === specEl || (t && t.closest && t.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]'))) return;
            var text = (e.clipboardData || window.clipboardData).getData('text/plain') || '';
            if (!text.trim()) return;
            e.preventDefault();
            usePastedJSON(text, 'anywhere');
        });
        $('pasteJSON').addEventListener('click', async function () {
            var text = '';
            try {
                text = await navigator.clipboard.readText();
            } catch (err) {
                toast('브라우저가 클립보드 읽기를 막았습니다. JSON 칸을 누르고 ⌘V(Ctrl+V)로 붙여넣어 주세요.');
                specEl.focus();
                return;
            }
            usePastedJSON(text, 'button');
        });
        saveBtn.addEventListener('click', openDownload);
        var pd = $('promptDialog');
        $('promptNever').addEventListener('change', function () {
            try {
                if (this.checked) localStorage.setItem(PROMPT_POPUP_KEY, '1');
                else localStorage.removeItem(PROMPT_POPUP_KEY);
            } catch (e) {}
            track('prompt_popup_never', { on: this.checked ? 'yes' : 'no' });
        });
        $('promptCopy').addEventListener('click', function () {
            copyPromptAgain($('promptCopy'));
        });
        pd.querySelectorAll('[data-close]').forEach(function (b) {
            b.addEventListener('click', function () {
                closeModal(pd);
            });
        });
        pd.addEventListener('click', function (e) {
            if (e.target === pd) closeModal(pd);
        });
        var dl = $('dlDialog');
        $('dlSourceAck').addEventListener('change', function () {
            try { updateDownloadChecks(extractJSON(specEl.value)); } catch (e) {}
        });
        dl.querySelectorAll('[data-dl]').forEach(function (b) {
            b.addEventListener('click', function () {
                saveAs(b.getAttribute('data-dl'), b);
            });
        });
        dl.querySelectorAll('[data-close]').forEach(function (b) {
            b.addEventListener('click', function () {
                closeModal(dl);
            });
        });
        dl.addEventListener('click', function (e) {
            if (e.target === dl) closeModal(dl);
        });
        $('saveLogo').addEventListener('click', async function () {
            try {
                download(await (await fetch(BASE + 'assets/newstapa-logo.svg')).blob(), 'newstapa-logo.svg');
                toast('뉴스타파 로고 SVG를 저장했습니다.');
                track('logo_svg_download');
            } catch (e) {
                toast('로고 저장 실패: ' + ((e && e.message) || e));
            }
        });
        $('copyPrompt').addEventListener('click', copyPrompt);
        $('copyFull').addEventListener('click', copyFull);
        window.addEventListener('resize', fit);
        setupArticleEdit();
        setupImageInput();
        // 스킬 적용 방법 팝업
        var dlg = $('skillDialog');
        $('skillZip').addEventListener('click', function () {
            track('skill_download');
        });
        $('skillInfo').addEventListener('click', function () {
            track('skill_info_open');
            openModal(dlg, $('skillInfo'));
        });
        dlg.querySelectorAll('[data-close]').forEach(function (b) {
            b.addEventListener('click', function () {
                closeModal(dlg);
            });
        });
        dlg.addEventListener('click', function (e) {
            if (e.target === dlg) closeModal(dlg);
        }); // 바깥(어두운 배경) 누르면 닫기
        // PC / 모바일 미리보기 전환
        var article = document.querySelector('.article-mock');
        function setView(v) {
            article.classList.toggle('is-mobile', v === 'mobile');
            document.querySelectorAll('.view-tab').forEach(function (x) {
                var on = x.getAttribute('data-view') === v;
                x.classList.toggle('active', on);
                x.setAttribute('aria-selected', on);
            });
            try {
                localStorage.setItem('nt-preview-view', v);
            } catch (e) {}
            if (setView.ready) track('preview_view', { view: v });
            fit();
        }
        document.querySelectorAll('.view-tab').forEach(function (b) {
            b.addEventListener('click', function () {
                setView(b.getAttribute('data-view'));
            });
        });
        try {
            if (localStorage.getItem('nt-preview-view') === 'mobile') setView('mobile');
        } catch (e) {}
        setView.ready = true;
        baseTokens = await (await fetch(BASE + 'assets/tokens.json')).json();
        tokens = baseTokens;
        NTTuner.init({
            root: $('tab-tune'),
            base: baseTokens,
            getAccent: function () {
                return accentEl.value || baseTokens.defaultAccent;
            },
            onChange: function () {
                tokens = currentTokens();
                render();
            },
            spec: {
                get: function () {
                    try {
                        return extractJSON(specEl.value);
                    } catch (e) {
                        toast('JSON 형식 오류를 먼저 고쳐 주세요.');
                        return null;
                    }
                },
                set: function (s) {
                    specEl.value = JSON.stringify(s, null, 2);
                    render();
                },
            },
            copy: async function (txt) {
                if (!txt) {
                    toast('바뀐 값이 없습니다.');
                    return;
                }
                try {
                    await copyText(txt);
                    track('tuner_copy');
                    toast('변경값을 복사했습니다. Claude에 붙여넣으면 지침에 반영합니다.');
                } catch (e) {
                    toast('복사 실패: ' + ((e && e.message) || e));
                }
            },
            download: download,
        });
        tokens = currentTokens();
        NTTuner.refreshSpec(null);
        setupAdmin();
        document.querySelectorAll('.tab[data-tab]').forEach(function (b) {
            b.addEventListener('click', function () {
                document.querySelectorAll('.tab[data-tab]').forEach(function (x) {
                    var on = x === b;
                    x.classList.toggle('active', on);
                    x.setAttribute('aria-selected', on);
                });
                $('tab-json').hidden = b.getAttribute('data-tab') !== 'json';
                $('tab-tune').hidden = b.getAttribute('data-tab') !== 'tune';
            });
        });
        Object.keys(tokens.accents || {}).forEach(function (k) {
            var o = document.createElement('option');
            o.value = k;
            o.textContent = tokens.accents[k].label;
            accentEl.appendChild(o);
        });
        accentEl.value = tokens.defaultAccent;
        // 대화 유형: 프로필(사진·빈 프로필) 보이기/숨기기 → JSON의 avatars 값
        $('avatars').addEventListener('change', function () {
            var spec;
            try {
                spec = extractJSON(specEl.value);
            } catch (e) {
                return;
            }
            if ($('avatars').value === 'off') spec.avatars = false;
            else delete spec.avatars;
            specEl.value = JSON.stringify(spec, null, 2);
            render();
            track('chat_avatars', { value: $('avatars').value });
        });
        accentEl.addEventListener('change', function () {
            changeAccent();
            NTTuner.rebuild();
            track('accent_change', { accent: accentEl.value });
        });
        await document.fonts.load('700 20px "Pretendard Variable"');
        await document.fonts.ready;
        var initialExample = exampleFromAddress();
        function loadAddressExample() { return loadExample(exampleFromAddress(), true); }
        sel.addEventListener('change', function () { loadExample(sel.value); });
        window.addEventListener('popstate', loadAddressExample);
        window.addEventListener('hashchange', function () { loadHashJSON(); });
        var fromLink = await loadHashJSON();
        if (!fromLink) {
            if (initialExample) await loadAddressExample();
            else if (specEl.value.trim()) await render();
        }
        window.NT_APP_READY = true;
        if ((!initialExample && !fromLink) || /[?&]tour=1/.test(location.search)) startTour();
    }

    // 복사해 둔 AI 답변(JSON 앞뒤에 설명 글이 있어도 됨)을 JSON 칸에 넣고 그린다
    async function usePastedJSON(text, via) {
        var spec;
        try {
            spec = extractJSON(text);
        } catch (e) {
            track('json_paste_anywhere', { via: via, ok: 'no' });
            toast('복사한 내용에서 JSON을 찾지 못했습니다. AI 답변의 JSON 부분을 복사했는지 확인해 주세요.');
            return;
        }
        specEl.value = JSON.stringify(spec, null, 2);
        var sel = $('example');
        sel.value = '';
        sel.dataset.loaded = '';
        pendingPaste = true;
        await render();
        track('json_paste_anywhere', { via: via, ok: 'yes', graphic_type: spec.type || 'unknown' });
        toast('붙여넣은 JSON으로 그래픽을 그렸습니다. 숫자와 출처를 확인한 뒤 다운로드하세요.');
    }

    // ---------- AI가 준 '그래픽 열기' 링크 (#json=…) ----------
    // AI가 JSON을 주소 뒤 #json= 에 담아 링크로 주면, 열자마자 JSON 칸에 넣고 그린다.
    // # 뒤는 서버로 보내지지 않는다. 읽은 뒤에는 주소에서 지워(편집 중인 JSON은 주소·탐색 기록에 남기지 않는다는 원칙) 새로고침·공유에 남지 않게 한다.
    // AI가 인코딩을 조금 틀려도 최대한 읽는다: 정상 %XX 묶음만 풀기, 공백 대신 + 를 쓴 경우, 인코딩 없이 붙인 경우.
    function decodeHashJSON(raw) {
        var tries = [];
        // 띄어쓰기를 + 로 바꾼 링크(%20이 하나도 없는 경우)는 + 를 먼저 띄어쓰기로 읽는다
        if (raw.indexOf('+') >= 0 && !/%20/i.test(raw)) tries.push(raw.replace(/\+/g, '%20'));
        tries.push(raw);
        var out = [];
        tries.forEach(function (t) {
            try { out.push(decodeURIComponent(t)); } catch (e) {}
            // 일부가 깨진 경우: 올바른 UTF-8 묶음(%XX…)만 한 글자씩 풀고 깨진 부분은 그대로 둔다
            out.push(t.replace(/%[0-7][0-9A-F]|%[CD][0-9A-F]%[89AB][0-9A-F]|%E[0-9A-F](?:%[89AB][0-9A-F]){2}|%F[0-7](?:%[89AB][0-9A-F]){3}/gi, function (m) {
                try { return decodeURIComponent(m); } catch (e) { return m; }
            }));
        });
        // 두 번 인코딩된 링크(%257B…)는 한 번 더 푼다
        out.slice().forEach(function (t) {
            if (/^%7B|%22/i.test(t)) { try { out.push(decodeURIComponent(t)); } catch (e) {} }
        });
        tries = out;
        for (var i = 0; i < tries.length; i++) {
            try { return extractJSON(tries[i]); } catch (e) {}
        }
        return null;
    }
    async function loadHashJSON() {
        var m = location.hash.match(/^#(?:json|j)=([\s\S]+)$/),
            q = location.search.match(/[?&](?:json|j)=([^&]*(?:&(?!(?:example|tour|ga)=)[^&]*)*)/);
        if (!m && !q) return false;
        var spec = decodeHashJSON(m ? m[1] : q[1]);
        try {
            var clean = new URL(location.href);
            clean.hash = '';
            clean.searchParams.delete('json');
            clean.searchParams.delete('j');
            history.replaceState(null, '', clean.pathname + clean.search);
        } catch (e) {}
        if (!spec) {
            track('json_link', { ok: 'no' });
            toast('링크에 담긴 JSON을 읽지 못했습니다. AI 답변의 JSON을 복사해 붙여넣어 주세요.');
            return false;
        }
        pendingPaste = false;
        specEl.value = JSON.stringify(spec, null, 2);
        var sel = $('example');
        sel.value = '';
        sel.dataset.loaded = '';
        await render();
        track('json_link', { ok: 'yes', graphic_type: spec.type || 'unknown' });
        toast('AI가 준 링크로 그래픽을 열었습니다. 숫자와 출처를 확인한 뒤 다운로드하세요.');
        return true;
    }

    // ---------- 처음 방문 안내 (요청문 복사 → JSON 넣기 → 다운로드) ----------
    // 해당 버튼만 밝게 비추고 나머지는 어둡게. '다시 보지 않기'를 체크하고 닫으면 이 브라우저에서는 다시 띄우지 않는다.
    // 주소 뒤에 ?tour=1을 붙이면 체크와 상관없이 다시 볼 수 있다.
    var TOUR_KEY = 'nt-tour-off';
    var TOUR = [
        { el: '#copyPrompt', title: '요청문 복사', text: '사용중인 AI 대화창에 붙여 넣고 안내에 따르세요.' },
        {
            el: '#spec',
            title: 'JSON 넣기',
            text: 'AI가 답한 JSON을 복사하여 이 곳에 붙여넣으세요.',
        },
        { el: '#save', title: '다운로드', text: '그래픽을 확인한 뒤 이미지(JPG)를 받으세요.' },
    ];
    function startTour() {
        var force = /[?&]tour=1/.test(location.search),
            off = false;
        try {
            off = localStorage.getItem(TOUR_KEY) === '1';
        } catch (e) {}
        if (off && !force) return;
        var i = 0;
        var shade = document.createElement('div');
        shade.className = 'tour-shade'; // 클릭 막기
        var spot = document.createElement('div');
        spot.className = 'tour-spot';
        var tip = document.createElement('div');
        tip.className = 'tour-tip';
        tip.setAttribute('role', 'dialog');
        tip.setAttribute('aria-live', 'polite');
        tip.innerHTML =
            '<div class="tour-step"></div><div class="tour-title"></div><p class="tour-text"></p>' +
            '<div class="tour-foot"><label class="tour-never"><input type="checkbox"> 다시 보지 않기</label>' +
            '<span class="tour-btns"><button type="button" class="tour-close">닫기</button><button type="button" class="btn primary tour-next">다음</button></span></div>';
        document.body.appendChild(shade);
        document.body.appendChild(spot);
        document.body.appendChild(tip);
        var never = tip.querySelector('input');
        function place() {
            var t = document.querySelector(TOUR[i].el);
            if (!t) return;
            var r = t.getBoundingClientRect(),
                pad = 8,
                vh = window.innerHeight,
                vw = window.innerWidth;
            var top = Math.max(4, r.top - pad),
                bottom = Math.min(vh - 4, r.bottom + pad);
            spot.style.left = r.left - pad + 'px';
            spot.style.top = top + 'px';
            spot.style.width = r.width + pad * 2 + 'px';
            spot.style.height = Math.max(0, bottom - top) + 'px';
            var tw = Math.min(340, vw - 24),
                th = tip.offsetHeight;
            tip.style.width = tw + 'px';
            var left = Math.min(Math.max(12, r.left), vw - tw - 12);
            var y;
            if (bottom + 14 + th <= vh - 8)
                y = bottom + 14; // 아래에
            else if (top - 14 - th >= 8)
                y = top - 14 - th; // 위에
            else y = vh - th - 12; // 칸이 크면 화면 아래쪽에
            tip.style.left = left + 'px';
            tip.style.top = y + 'px';
        }
        function show() {
            var s = TOUR[i],
                t = document.querySelector(s.el);
            if (setMobilePanel && setMobilePanel.isNarrow()) setMobilePanel(i === 2 ? 'preview' : 'editor');
            tip.querySelector('.tour-step').textContent = i + 1 + ' / ' + TOUR.length;
            tip.querySelector('.tour-title').textContent = s.title;
            tip.querySelector('.tour-text').textContent = s.text;
            tip.querySelector('.tour-next').textContent = i === TOUR.length - 1 ? '완료' : '다음';
            if (t) {
                var r = t.getBoundingClientRect();
                if (r.top < 70 || r.bottom > window.innerHeight - 160)
                    t.scrollIntoView({ block: r.height > window.innerHeight * 0.5 ? 'start' : 'center' });
            }
            requestAnimationFrame(function () {
                place();
                requestAnimationFrame(place);
            });
            track('tour_step', { step: i + 1 });
        }
        function end(how) {
            var neverOn = never.checked;
            if (neverOn) {
                try {
                    localStorage.setItem(TOUR_KEY, '1');
                } catch (e) {}
            }
            track('tour_end', { how: how, step: i + 1, never: neverOn ? 'yes' : 'no' });
            if (!specEl.value.trim() && setMobilePanel && setMobilePanel.isNarrow()) setMobilePanel('editor');
            [shade, spot, tip].forEach(function (el) {
                el.classList.add('out');
            });
            setTimeout(function () {
                shade.remove();
                spot.remove();
                tip.remove();
            }, 200);
            window.removeEventListener('resize', place);
            window.removeEventListener('scroll', place, true);
            document.removeEventListener('keydown', onKey);
            window.scrollTo(0, 0);
        }
        function onKey(e) {
            if (e.key === 'Escape') end('esc');
        }
        tip.querySelector('.tour-next').addEventListener('click', function () {
            if (i < TOUR.length - 1) {
                i++;
                show();
            } else end('done');
        });
        tip.querySelector('.tour-close').addEventListener('click', function () {
            end('close');
        });
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        document.addEventListener('keydown', onKey);
        show();
        tip.querySelector('.tour-next').focus({ preventScroll: true });
    }
    init().catch(function (e) {
        showMessages(
            '초기화 오류: ' +
                ((e && e.message) || e) +
                ' — 웹 서버로 열었는지 확인하세요 (파일을 직접 열면 동작하지 않습니다).'
        );
    });
})();
