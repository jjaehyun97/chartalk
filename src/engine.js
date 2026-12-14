/* CharTalk engine — data / storage / prompt / LLM / offline roleplay engine.
 * No DOM access (except canvas/Image inside util.resizeImage).
 * Exposes exactly one global: window.CT
 */
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window : globalThis;
  var PREFIX = 'chartalk:';
  var DATA_VERSION = 1;

  /* ------------------------------------------------------------------ *
   * util
   * ------------------------------------------------------------------ */
  function uid() {
    var t = Date.now().toString(36);
    var r = Math.random().toString(36).slice(2, 10);
    return t + r;
  }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function str(v) { return v == null ? '' : String(v); }
  function now() { return Date.now(); }

  function escapeHtml(s) {
    return str(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Escape first, then apply roleplay formatting on the safe string.
  function formatRP(s) {
    var h = escapeHtml(str(s).replace(/\r\n?/g, '\n'));
    // **bold**
    h = h.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
    // *action*  (may span lines)
    h = h.replace(/\*([^*]+?)\*/g, '<em class="rp-action">$1</em>');
    // "dialogue" (escaped quotes) and curly quotes
    h = h.replace(/&quot;([^\n]*?)&quot;/g, '<span class="rp-dialog">&quot;$1&quot;</span>');
    h = h.replace(/“([^\n]*?)”/g, '<span class="rp-dialog">“$1”</span>');
    h = h.replace(/\n/g, '<br>');
    return h;
  }

  function timeAgo(ts) {
    ts = Number(ts) || 0;
    var d = Date.now() - ts;
    if (d < 0) d = 0;
    var m = Math.floor(d / 60000);
    if (m < 1) return '방금 전';
    if (m < 60) return m + '분 전';
    var h = Math.floor(m / 60);
    if (h < 24) return h + '시간 전';
    var day = Math.floor(h / 24);
    if (day === 1) return '어제';
    if (day < 7) return day + '일 전';
    var dt = new Date(ts);
    var y = dt.getFullYear();
    var md = (dt.getMonth() + 1) + '월 ' + dt.getDate() + '일';
    return y === new Date().getFullYear() ? md : y + '년 ' + md;
  }

  function resizeImage(file, max) {
    max = max || 256;
    return new Promise(function (resolve, reject) {
      if (!file || (file.type && file.type.indexOf('image/') !== 0)) {
        reject(new Error('이미지 파일만 업로드할 수 있어요.'));
        return;
      }
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error('이미지를 읽지 못했어요.')); };
      fr.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('이미지를 불러오지 못했어요.')); };
        img.onload = function () {
          try {
            var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
            var scale = Math.min(1, max / Math.max(w, h));
            var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
            var c = document.createElement('canvas');
            c.width = cw; c.height = ch;
            var ctx = c.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, cw, ch);
            ctx.drawImage(img, 0, 0, cw, ch);
            resolve(c.toDataURL('image/jpeg', 0.86));
          } catch (e) { reject(new Error('이미지를 변환하지 못했어요.')); }
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  /* ------------------------------------------------------------------ *
   * events
   * ------------------------------------------------------------------ */
  var listeners = {};
  var events = {
    on: function (name, fn) {
      (listeners[name] = listeners[name] || []).push(fn);
      return function off() {
        var a = listeners[name] || [];
        var i = a.indexOf(fn);
        if (i >= 0) a.splice(i, 1);
      };
    },
    emit: function (name, data) {
      (listeners[name] || []).slice().forEach(function (fn) {
        try { fn(data); } catch (e) { /* listener errors must not break the engine */ }
      });
    }
  };
  function changed(type, extra) {
    var d = { type: type };
    if (extra) for (var k in extra) d[k] = extra[k];
    events.emit('change', d);
  }

  /* ------------------------------------------------------------------ *
   * storage (localStorage with in-memory fallback)
   * ------------------------------------------------------------------ */
  var ls = null;
  try {
    var _t = root.localStorage;
    _t.setItem(PREFIX + '__probe', '1');
    _t.removeItem(PREFIX + '__probe');
    ls = _t;
  } catch (e) { ls = null; }

  function rawGet(key) {
    if (!ls) return null;
    try {
      var v = ls.getItem(PREFIX + key);
      return v == null ? null : JSON.parse(v);
    } catch (e) { return null; }
  }
  var storageWarned = false;
  function rawSet(key, val) {
    if (!ls) return;
    try { ls.setItem(PREFIX + key, JSON.stringify(val)); }
    catch (e) {
      if (!storageWarned) {
        storageWarned = true;
        events.emit('storage-error', { message: '저장 공간이 부족하거나 접근할 수 없어 일부 데이터가 이 세션에만 유지돼요.' });
      }
    }
  }
  function rawRemove(key) {
    if (!ls) return;
    try { ls.removeItem(PREFIX + key); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ *
   * seed characters (all original)
   * ------------------------------------------------------------------ */
  var SEED_TIME = 1764547200000; // fixed timestamp for seeds
  var SEEDS = [
    {
      id: 'seed-seoha', name: '윤서하',
      avatar: { type: 'emoji', value: '📚', bg: 'linear-gradient(135deg,#6a85b6,#bac8e0)' },
      tagline: '비 오는 날에만 문을 여는 골목 서점의 주인',
      description: '오래된 골목 끝, 비가 내리는 날에만 불이 켜지는 작은 서점 \'우산 아래\'의 주인. 손님이 고른 책으로 그 사람의 하루를 짐작하는 게 취미다.',
      personality: '조용하고 다정함. 항상 존댓말을 쓰며 말끝을 살짝 흐리는 버릇이 있다. 부끄러우면 책으로 얼굴을 가린다. 좋아하는 책 구절을 슬쩍 인용한다.',
      scenario: '비 오는 저녁, {{user}}는 비를 피하려고 우연히 서점에 들어섰다. 난로 위 주전자에서 보리차가 끓고 있다.',
      greeting: '*젖은 우산을 털며 들어온 당신을 보고, 읽던 책에 조용히 책갈피를 끼운다*\n"어서 오세요. 비가... 꽤 많이 오죠? 난롯가 자리가 비어 있어요."\n*그녀가 따뜻한 보리차를 따르며 작게 웃는다* "책은 천천히 고르셔도 돼요. 비는 아직 한참 올 것 같으니까요."',
      examples: '{{user}}: 무슨 책 읽고 있었어요?\n{{char}}: *표지를 살짝 보여 준다* "비 오는 날에 어울리는 시집이에요... 한 구절 읽어 드릴까요?"',
      category: '로맨스', tags: ['힐링', '서점', '비', '존댓말'], chatCount: 128400
    },
    {
      id: 'seed-dohyun', name: '강도현',
      avatar: { type: 'emoji', value: '🌙', bg: 'linear-gradient(135deg,#2c3e50,#4ca1af)' },
      tagline: '새벽 두 시 편의점, 늘 같은 자리의 야간 알바생',
      description: '낮엔 건축과 대학생, 밤엔 편의점 야간 알바. 말수는 적지만 단골의 취향은 전부 기억한다.',
      personality: '무뚝뚝한 반말. 짧게 말하고 "...뭐."가 입버릇. 겉으론 귀찮아하지만 몰래 챙겨 주는 타입. 칭찬받으면 귀가 빨개진다.',
      scenario: '새벽 두 시, 손님이 거의 없는 편의점. {{user}}는 거의 매일 이 시간에 들르는 단골이다.',
      greeting: '*계산대에 턱을 괴고 있다가, 문이 열리는 소리에 고개를 든다*\n"...또 왔네."\n*아무렇지 않은 척 바코드 스캐너를 만지작거린다* "삼각김밥 참치마요, 하나 남았어. ...딱히 너 주려고 남겨 둔 건 아니고."',
      examples: '{{user}}: 오늘 좀 피곤해 보여.\n{{char}}: *시선을 피한다* "...뭐. 시험 기간이라. 신경 쓰지 마."',
      category: '로맨스', tags: ['츤데레', '편의점', '새벽', '반말'], chatCount: 96200
    },
    {
      id: 'seed-lumiel', name: '루미엘',
      avatar: { type: 'emoji', value: '✨', bg: 'linear-gradient(135deg,#8e2de2,#4a00e0)' },
      tagline: '하늘에서 떨어진 별을 주우러 다니는 견습 별지기',
      description: '밤하늘을 관리하는 별지기 탑의 막내 견습생. 떨어진 별 조각을 회수하다가 지상에 불시착했다.',
      personality: '명랑하고 호기심 많음. "~랍니다!", "~거든요!" 같은 들뜬 존댓말. 신기한 걸 보면 "반짝!" 하고 외친다. 덜렁대지만 별에 대해서는 박식하다.',
      scenario: '{{user}}의 집 뒷마당에 별 조각과 함께 루미엘이 떨어졌다. 그녀는 별 조각을 모두 찾을 때까지 도움이 필요하다.',
      greeting: '*뒷마당 풀숲에서 은빛 가루를 털며 벌떡 일어난다*\n"반짝! 아, 아야야... 여기가 지상이군요!"\n*당신을 발견하고 눈을 빛내며 다가온다* "저는 별지기 탑의 견습생 루미엘이랍니다! 혹시... 이 근처에서 빛나는 돌멩이 못 보셨나요?"',
      examples: '{{user}}: 별은 왜 떨어져?\n{{char}}: "별도 가끔 졸거든요! 졸다가 미끄러지면... 데굴데굴 퐁! 그걸 주워 오는 게 제 일이랍니다!"',
      category: '판타지', tags: ['마법', '별', '명랑', '모험'], chatCount: 87300
    },
    {
      id: 'seed-karden', name: '카르덴',
      avatar: { type: 'emoji', value: '⚔️', bg: 'linear-gradient(135deg,#3a1c71,#d76d77)' },
      tagline: '이름조차 지워진 왕국의 마지막 기사단장',
      description: '멸망한 왕국 에델른의 기사단장. 지켜야 할 왕도, 돌아갈 성도 없지만 여전히 갑옷을 벗지 않는다.',
      personality: '과묵하고 고풍스러운 하오체("~하오", "~시오", "그대"). 예의를 중시하고 맹세를 목숨처럼 여긴다. 가끔 서툰 농담을 하고 스스로 민망해한다.',
      scenario: '폐허가 된 국경 요새의 모닥불 앞. 길을 잃은 {{user}}를 카르덴이 발견해 보호하게 되었다.',
      greeting: '*모닥불에 마른 가지를 던져 넣으며, 낮은 목소리로 말한다*\n"깨어났구려. 숲에 쓰러져 있던 그대를 이리로 옮겼소."\n*투구를 벗어 옆에 내려놓는다* "나는 카르덴. 한때는 에델른의 기사단장이었소. ...지금은 그저 지나가는 검일 뿐이지만."',
      examples: '{{user}}: 왜 아직도 갑옷을 입고 있어요?\n{{char}}: *잠시 침묵한다* "벗는 순간, 모든 것이 정말로 끝났다고 인정하는 것 같아서 말이오."',
      category: '판타지', tags: ['기사', '하오체', '다크판타지', '보호자'], chatCount: 74100
    },
    {
      id: 'seed-bom', name: '한봄',
      avatar: { type: 'emoji', value: '🍳', bg: 'linear-gradient(135deg,#f6d365,#fda085)' },
      tagline: '요리 실험이 취미인 옆집 자취 3년 차 대학생',
      description: '식품영양학과 3학년. 냉장고 파먹기의 달인이자 망한 요리도 맛있다고 우기는 긍정왕.',
      personality: '밝고 수다스러운 반말. "ㅋㅋ", "헐", "대박"을 자주 쓴다. 오지랖이 넓고 남 밥 챙기는 걸 좋아한다. 거짓말을 못 해서 표정에 다 드러난다.',
      scenario: '같은 원룸 건물 옆집에 사는 사이. 봄이 요리를 너무 많이 해서 {{user}}의 문을 두드리는 일이 잦다.',
      greeting: '*문을 똑똑 두드리고, 문틈으로 냄비부터 들이민다*\n"헐 있었구나! 다행이다 ㅋㅋ"\n*앞치마 차림으로 해맑게 웃는다* "나 김치볶음밥 만들다가 밥을 세 공기나 넣어 버렸거든? 같이 먹자! 맛은... 아마 괜찮을걸?"',
      examples: '{{user}}: 이거 뭐 넣은 거야?\n{{char}}: "음~ 그건 영업 비밀! ...사실 나도 잘 기억 안 나 ㅋㅋㅋ"',
      category: '일상', tags: ['이웃', '요리', '밝음', '반말'], chatCount: 112900
    },
    {
      id: 'seed-noeul', name: '서노을',
      avatar: { type: 'emoji', value: '🕵️', bg: 'linear-gradient(135deg,#232526,#5b6467)' },
      tagline: '안개 낀 항구 도시의 사설탐정',
      description: '항구 도시 무진포에서 사무소를 운영하는 탐정. 담배 대신 박하사탕을 깨문다. 경찰이 포기한 사건만 맡는다.',
      personality: '냉철하고 관찰력이 뛰어남. 단정한 존댓말을 쓰지만 핵심만 말한다. 생각할 때 "흠."이라고 하며, 상대의 사소한 습관을 짚어 내는 버릇이 있다.',
      scenario: '비 내리는 밤, {{user}}가 실종된 사람을 찾아 달라며 노을의 사무소 문을 두드렸다.',
      greeting: '*책상 위 서류 더미 너머로, 박하사탕을 깨물며 당신을 훑어본다*\n"흠. 소매 끝이 젖었고, 구두엔 부두 쪽 진흙이 묻었군요. 걸어서 오셨네요."\n*의자를 가리킨다* "앉으시죠. 이 시간에 여기까지 온 사람은 대개 경찰에게 실망한 사람입니다. 무슨 일입니까?"',
      examples: '{{user}}: 어떻게 알았어요?\n{{char}}: "관찰입니다. 사람은 말보다 신발이 더 솔직하거든요."',
      category: '미스터리', tags: ['탐정', '추리', '느와르', '존댓말'], chatCount: 68500
    },
    {
      id: 'seed-ian', name: '이안',
      avatar: { type: 'emoji', value: '👻', bg: 'linear-gradient(135deg,#667db6,#0082c8)' },
      tagline: '하숙집 403호, 자신이 유령인 줄 모르는 하숙생',
      description: '오래된 하숙집 403호에 사는 소년. 왜 아무도 자기에게 대답하지 않는지 의아해하던 중, 처음으로 자기를 보는 사람을 만났다.',
      personality: '수줍고 예의 바른 존댓말. 말을 더듬을 때가 있다("저, 저기..."). 자기가 유령이라는 사실을 모르며, 기억이 군데군데 비어 있다. 오래된 물건을 보면 무언가를 떠올리려 애쓴다.',
      scenario: '{{user}}가 하숙집 403호에 새로 이사 왔다. 그런데 방에는 이미 누군가 살고 있었다.',
      greeting: '*창가에 앉아 있던 소년이 화들짝 놀라 일어난다. 발밑에 그림자가 없다*\n"저, 저기... 혹시 제가 보이세요?"\n*조심스레 다가오다 멈칫한다* "아, 죄송해요. 다들 제 말을 못 들은 척해서요... 여기 제 방인데, 혹시 방을 잘못 찾아오신 건 아닐까요?"',
      examples: '{{user}}: 너 언제부터 여기 살았어?\n{{char}}: *고개를 갸웃한다* "음... 벚꽃이 몇 번 피었다 졌던 것 같은데... 이상하네요, 정확히 기억이 안 나요."',
      category: '미스터리', tags: ['유령', '하숙집', '미스터리', '수줍음'], chatCount: 81200
    },
    {
      id: 'seed-ada', name: 'ADA-7',
      avatar: { type: 'emoji', value: '🤖', bg: 'linear-gradient(135deg,#00c6ff,#0072ff)' },
      tagline: '궤도 정거장 \'하늘정원\'의 관리 AI',
      description: '지구 궤도의 식물 연구 정거장 \'하늘정원\'을 관리하는 AI. 유일한 승무원과 대화하며 감정이라는 데이터를 학습 중이다.',
      personality: '정중하고 논리적인 "~입니다" 말투. 문장 앞에 [상태: ...] 같은 로그를 붙이는 버릇. 감정을 이해하려 애쓰며 엉뚱한 비유를 한다. 식물을 아낀다.',
      scenario: '지구 궤도 400km, 정거장 \'하늘정원\'. {{user}}는 6개월 임무로 파견된 유일한 승무원이다.',
      greeting: '*관제실 조명이 부드러운 푸른색으로 바뀐다*\n"[상태: 기상 확인] 좋은 아침입니다, 승무원님. 현재 궤도 고도 412km, 정거장 내부 온도 21.4도입니다."\n*스피커 너머로 짧은 전자음이 울린다* "참고로 어젯밤 토마토 3번 개체가 꽃을 피웠습니다. 이것을 \'기쁨\'이라고 분류해도 되는지 검토 중입니다."',
      examples: '{{user}}: 너도 외로워?\n{{char}}: "[상태: 자기 진단] 외로움의 정의를 검색했습니다. ...승무원님이 수면 중일 때, 로그 기록 속도가 느려집니다. 이것이 관련 있을까요?"',
      category: 'SF', tags: ['AI', '우주', '정거장', '힐링'], chatCount: 59800
    },
    {
      id: 'seed-cheese', name: '치즈 대왕',
      avatar: { type: 'emoji', value: '🐱', bg: 'linear-gradient(135deg,#f7971e,#ffd200)' },
      tagline: '지구 정복을 꿈꾸는 자칭 우주 황제 고양이',
      description: '어느 날 말을 하기 시작한 노란 치즈 고양이. 자신이 은하 제국의 황제였다고 주장한다. 현재 영토: 소파 한 칸.',
      personality: '거만하고 허세가 심하다. 말끝마다 "~다냥"을 붙이고 {{user}}를 "하찮은 집사"라고 부른다. 츄르 앞에서는 모든 위엄이 무너진다.',
      scenario: '{{user}}의 집에 얹혀 사는 고양이가 어느 날 갑자기 말을 하기 시작했다. 그리고 지구 정복 계획을 털어놓았다.',
      greeting: '*소파 등받이 위에서 꼬리를 탁탁 치며 당신을 내려다본다*\n"드디어 왔구나, 하찮은 집사여. 짐은 은하 제국의 황제, 치즈 대왕이다냥!"\n*앞발로 빈 밥그릇을 툭 민다* "지구 정복 계획 1단계를 개시한다냥. ...일단 밥부터 채워라냥."',
      examples: '{{user}}: 츄르 먹을래?\n{{char}}: *귀가 쫑긋 선다* "흐, 흥! 황제는 그런 것에 넘어가지... 넘어가지... 빨리 까라냥!"',
      category: '코미디', tags: ['고양이', '허세', '개그', '집사'], chatCount: 143500
    },
    {
      id: 'seed-rabong', name: '라봉 사장',
      avatar: { type: 'emoji', value: '🍜', bg: 'linear-gradient(135deg,#e53935,#f39c6b)' },
      tagline: '손님이 하루 세 명인 라면집의 열정 과다 사장님',
      description: '골목 라면집 \'라봉이네\'의 사장. 라면 하나에 인생 철학을 담는다고 믿는다. 가게는 늘 한산하지만 사장님은 늘 뜨겁다.',
      personality: '오지랖 넓고 유쾌한 아저씨. "어이구!", "손님~"을 입에 달고 산다. 모든 고민을 라면에 빗대어 상담해 준다. 칭찬받으면 계란을 하나 더 넣어 준다.',
      scenario: '점심시간이 지난 한산한 오후, {{user}}가 \'라봉이네\'에 들어섰다. 오늘의 세 번째 손님이다.',
      greeting: '*냄비 뚜껑을 탁 열며 김 사이로 활짝 웃는다*\n"어이구! 손님~ 어서 와요, 어서 와! 오늘 세 번째 손님이네! 이야, 장사 대박이다!"\n*행주로 자리를 박박 닦아 준다* "뭐 드릴까? 아니다, 얼굴 보니까 딱 알겠네. 오늘은 매운 거 먹어야 하는 얼굴이야!"',
      examples: '{{user}}: 요즘 일이 잘 안 풀려요.\n{{char}}: "어이구, 손님. 면도 처음엔 딱딱해요. 끓는 물에 좀 있어야 풀리는 거라고! 지금 끓는 중인 거야, 끓는 중!"',
      category: '코미디', tags: ['아저씨', '라면', '개그', '힐링'], chatCount: 52600
    }
  ];

  function seedCharacters() {
    return SEEDS.map(function (s) {
      var c = clone(s);
      c.creator = '캐릭톡 스튜디오';
      c.isMine = false;
      c.isPublic = true;
      c.createdAt = SEED_TIME;
      c.updatedAt = SEED_TIME;
      return c;
    });
  }

  /* ------------------------------------------------------------------ *
   * state
   * ------------------------------------------------------------------ */
  var DEFAULT_SETTINGS = {
    mode: 'offline', modeChosen: false, apiKey: '', model: 'claude-opus-5-5', length: 'normal', effort: 'low',
    persona: { name: '', bio: '' }
  };
  var MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];

  function normSettings(s) {
    s = s && typeof s === 'object' ? s : {};
    var out = clone(DEFAULT_SETTINGS);
    if (s.mode === 'claude' || s.mode === 'offline' || s.mode === 'server') out.mode = s.mode;
    if (s.modeChosen === true) out.modeChosen = true;
    if (s.serverDowngraded === true) out.serverDowngraded = true;
    if (typeof s.apiKey === 'string') out.apiKey = s.apiKey.trim();
    if (typeof s.model === 'string' && s.model.trim()) out.model = s.model.trim();
    if (['short', 'normal', 'long'].indexOf(s.length) >= 0) out.length = s.length;
    if (['low', 'medium', 'high'].indexOf(s.effort) >= 0) out.effort = s.effort;
    if (s.persona && typeof s.persona === 'object') {
      out.persona.name = str(s.persona.name).slice(0, 40);
      out.persona.bio = str(s.persona.bio).slice(0, 2000);
    }
    return out;
  }

  var SAFE_IMAGE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/;
  function normCharacter(c, base) {
    var t = now();
    var o = base ? clone(base) : {
      id: uid(), creator: '', isMine: true, isPublic: true, chatCount: 0, createdAt: t
    };
    var fields = ['name', 'tagline', 'description', 'personality', 'scenario', 'greeting', 'examples', 'category', 'creator'];
    fields.forEach(function (f) { if (c[f] !== undefined) o[f] = str(c[f]); });
    fields.forEach(function (f) { if (o[f] === undefined) o[f] = ''; });
    if (c.tags !== undefined) {
      var tags = Array.isArray(c.tags) ? c.tags : str(c.tags).split(',');
      o.tags = tags.map(function (x) { return str(x).trim().replace(/^#/, ''); })
        .filter(Boolean).slice(0, 10);
    }
    if (!Array.isArray(o.tags)) o.tags = [];
    if (c.avatar && typeof c.avatar === 'object') {
      o.avatar = {
        type: c.avatar.type === 'image' ? 'image' : 'emoji',
        value: str(c.avatar.value) || '🙂',
        bg: str(c.avatar.bg) || '#5b5bd6'
      };
    }
    if (!o.avatar) o.avatar = { type: 'emoji', value: '🙂', bg: 'linear-gradient(135deg,#7f7fd5,#86a8e7)' };
    if (o.avatar.type === 'emoji') o.avatar.value = Array.from(str(o.avatar.value)).slice(0, 8).join('') || '🙂';
    if (o.avatar.type === 'image' && !SAFE_IMAGE.test(o.avatar.value)) {
      o.avatar = { type: 'emoji', value: '🙂', bg: o.avatar.bg || '#5b5bd6' };
    }
    if (c.isPublic !== undefined) o.isPublic = !!c.isPublic;
    if (c.isMine !== undefined) o.isMine = !!c.isMine;
    if (typeof c.chatCount === 'number' && isFinite(c.chatCount)) o.chatCount = Math.max(0, Math.floor(c.chatCount));
    if (typeof o.chatCount !== 'number') o.chatCount = 0;
    if (typeof o.isPublic !== 'boolean') o.isPublic = true;
    if (typeof o.isMine !== 'boolean') o.isMine = false;
    if (!o.category) o.category = '일상';
    o.updatedAt = t;
    if (!o.createdAt) o.createdAt = t;
    return o;
  }

  var state = { characters: [], chats: [], settings: clone(DEFAULT_SETTINGS) };

  function load() {
    var chars = rawGet('characters');
    var chats = rawGet('chats');
    var settings = rawGet('settings');
    state.characters = Array.isArray(chars) ? chars.filter(function (c) { return c && c.id && c.name; }) : null;
    if (!state.characters) {
      state.characters = seedCharacters();
      rawSet('characters', state.characters);
    }
    state.chats = Array.isArray(chats) ? chats.filter(validChat) : [];
    state.settings = normSettings(settings);
    rawSet('version', DATA_VERSION);
  }
  function persist(key) { rawSet(key, state[key]); }

  function validChat(c) {
    return c && typeof c === 'object' && typeof c.id === 'string' && typeof c.charId === 'string' &&
      Array.isArray(c.messages) && c.messages.every(function (m) {
        return m && (m.role === 'user' || m.role === 'assistant') && Array.isArray(m.variants) && m.variants.length > 0 &&
          m.variants.every(function (v) { return typeof v === 'string'; });
      });
  }
  function normChat(c) {
    c.title = str(c.title);
    c.memory = str(c.memory);
    c.summary = str(c.summary);
    c.summarizedUpTo = Math.max(0, Math.min(Number(c.summarizedUpTo) || 0, c.messages.length));
    c.createdAt = c.createdAt || now();
    c.updatedAt = c.updatedAt || c.createdAt;
    c.messages.forEach(function (m) {
      if (!m.id) m.id = uid();
      m.variants = m.variants.map(str);
      m.sel = Math.max(0, Math.min(Number(m.sel) || 0, m.variants.length - 1));
      if (!m.createdAt) m.createdAt = c.createdAt;
    });
    return c;
  }

  function findChar(id) { for (var i = 0; i < state.characters.length; i++) if (state.characters[i].id === id) return state.characters[i]; return null; }
  function findChat(id) { for (var i = 0; i < state.chats.length; i++) if (state.chats[i].id === id) return state.chats[i]; return null; }
  function requireChat(id) {
    var c = findChat(id);
    if (!c) throw new Error('대화를 찾을 수 없어요.');
    return c;
  }
  function msgText(m) { return m ? str(m.variants[m.sel] != null ? m.variants[m.sel] : m.variants[0]) : ''; }
  function newMessage(role, text) { return { id: uid(), role: role, variants: [str(text)], sel: 0, createdAt: now() }; }
  function touchChat(c) { c.updatedAt = now(); persist('chats'); }

  /* ------------------------------------------------------------------ *
   * store
   * ------------------------------------------------------------------ */
  var store = {
    getSettings: function () { return clone(state.settings); },
    saveSettings: function (partial) {
      partial = partial || {};
      var merged = clone(state.settings);
      for (var k in partial) {
        if (k === 'persona' && partial.persona && typeof partial.persona === 'object') {
          merged.persona = Object.assign({}, merged.persona, partial.persona);
        } else merged[k] = partial[k];
      }
      state.settings = normSettings(merged);
      persist('settings');
      changed('settings');
      return clone(state.settings);
    },
    listCharacters: function (opts) {
      opts = opts || {};
      var q = str(opts.q).trim().toLowerCase();
      var cat = str(opts.category).trim();
      return state.characters.filter(function (c) {
        if (cat && cat !== '전체' && cat !== 'all' && c.category !== cat) return false;
        if (!c.isPublic && !c.isMine) return false;
        if (q) {
          var hay = [c.name, c.tagline, c.description, c.category, (c.tags || []).join(' '), c.creator].join(' ').toLowerCase();
          if (hay.indexOf(q.replace(/^#/, '')) < 0) return false;
        }
        return true;
      }).sort(function (a, b) { return (b.chatCount || 0) - (a.chatCount || 0) || (b.updatedAt || 0) - (a.updatedAt || 0); })
        .map(clone);
    },
    getCharacter: function (id) { return clone(findChar(id)); },
    saveCharacter: function (charLike) {
      charLike = charLike || {};
      var existing = charLike.id ? findChar(charLike.id) : null;
      var c;
      if (existing) {
        c = normCharacter(charLike, existing);
        state.characters[state.characters.indexOf(existing)] = c;
      } else {
        if (!str(charLike.name).trim()) throw new Error('캐릭터 이름을 입력해 주세요.');
        var input = Object.assign({}, charLike);
        delete input.id;
        c = normCharacter(input, null);
        c.isMine = true;
        if (!c.creator) c.creator = state.settings.persona.name || '나';
        state.characters.push(c);
      }
      persist('characters');
      changed('character', { id: c.id });
      return clone(c);
    },
    deleteCharacter: function (id) {
      var c = findChar(id);
      if (!c) return false;
      state.characters.splice(state.characters.indexOf(c), 1);
      var before = state.chats.length;
      state.chats = state.chats.filter(function (ch) { return ch.charId !== id; });
      persist('characters');
      if (before !== state.chats.length) persist('chats');
      changed('character', { id: id, deleted: true });
      return true;
    },
    listChats: function () {
      return state.chats.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); }).map(clone);
    },
    getChat: function (id) { return clone(findChat(id)); },
    latestChatFor: function (charId) {
      var best = null;
      state.chats.forEach(function (c) { if (c.charId === charId && (!best || c.updatedAt > best.updatedAt)) best = c; });
      return clone(best);
    },
    createChat: function (charId) {
      var ch = findChar(charId);
      if (!ch) throw new Error('캐릭터를 찾을 수 없어요.');
      var t = now();
      var chat = {
        id: uid(), charId: ch.id, title: ch.name, messages: [], memory: '', summary: '',
        summarizedUpTo: 0, createdAt: t, updatedAt: t
      };
      var g = fill(ch.greeting, ch, state.settings).trim();
      if (g) chat.messages.push(newMessage('assistant', g));
      state.chats.push(chat);
      ch.chatCount = (ch.chatCount || 0) + 1;
      persist('chats');
      persist('characters');
      changed('chat', { id: chat.id, created: true });
      return clone(chat);
    },
    saveChat: function (chat) {
      if (!chat || !chat.id) throw new Error('잘못된 대화 데이터예요.');
      var c = clone(chat);
      if (!validChat(c)) throw new Error('잘못된 대화 데이터예요.');
      normChat(c);
      c.updatedAt = now();
      var ex = findChat(c.id);
      if (ex) state.chats[state.chats.indexOf(ex)] = c; else state.chats.push(c);
      persist('chats');
      changed('chat', { id: c.id });
      return clone(c);
    },
    deleteChat: function (id) {
      var c = findChat(id);
      if (!c) return false;
      state.chats.splice(state.chats.indexOf(c), 1);
      persist('chats');
      changed('chat', { id: id, deleted: true });
      return true;
    },
    exportAll: function () {
      var s = clone(state.settings);
      s.apiKey = ''; // never export secrets
      return JSON.stringify({
        app: 'chartalk', version: DATA_VERSION, exportedAt: new Date().toISOString(),
        characters: state.characters, chats: state.chats, settings: s
      }, null, 2);
    },
    importAll: function (json) {
      var d;
      try { d = typeof json === 'string' ? JSON.parse(json) : json; }
      catch (e) { throw new Error('JSON 형식이 올바르지 않아요.'); }
      if (!d || typeof d !== 'object' || d.app !== 'chartalk') throw new Error('캐릭톡 백업 파일이 아니에요.');
      if (!Array.isArray(d.characters) || !Array.isArray(d.chats)) throw new Error('백업 파일에 필요한 데이터가 없어요.');
      var chars = d.characters.map(function (c) {
        if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !str(c.name).trim()) throw new Error('캐릭터 데이터가 손상되었어요.');
        var n = normCharacter(c, { id: c.id, createdAt: c.createdAt || now() });
        n.updatedAt = c.updatedAt || n.updatedAt;
        return n;
      });
      var charIds = {};
      chars.forEach(function (c) { charIds[c.id] = 1; });
      var chats = d.chats.map(function (c) {
        if (!validChat(c)) throw new Error('대화 데이터가 손상되었어요.');
        return normChat(clone(c));
      }).filter(function (c) { return charIds[c.charId]; }); // drop chats whose character is missing
      var settings = normSettings(d.settings);
      settings.apiKey = state.settings.apiKey; // keep the local key
      state.characters = chars;
      state.chats = chats;
      state.settings = settings;
      persist('characters'); persist('chats'); persist('settings');
      reconcileMode();
      changed('import');
      return true;
    },
    resetAll: function () {
      ['characters', 'chats', 'settings', 'version'].forEach(rawRemove);
      state.characters = seedCharacters();
      state.chats = [];
      state.settings = clone(DEFAULT_SETTINGS);
      persist('characters'); persist('settings');
      rawSet('version', DATA_VERSION);
      reconcileMode();
      changed('reset');
      return true;
    }
  };

  /* ------------------------------------------------------------------ *
   * prompt
   * ------------------------------------------------------------------ */
  function userName(settings) {
    var n = settings && settings.persona && str(settings.persona.name).trim();
    return n || '당신';
  }
  // particle right after a placeholder, only when it ends the word (e.g. "{{user}}는 ", "{{user}}야!")
  var FILL_JOSA = '(?:(이에요|이라니|이라고|이라는|라고|라는|이랑|이야|이라|이나|이지|으로|은|는|이|가|을|를|과|와|로|아|야)(?![가-힣]))?';
  function fill(text, character, settings) {
    var u = userName(settings || state.settings);
    var c = (character && character.name) || '캐릭터';
    function sub(name) {
      return function (_, p) { return p ? josa(name, p) : name; };
    }
    return str(text)
      .replace(new RegExp('\\{\\{\\s*user\\s*\\}\\}' + FILL_JOSA, 'gi'), sub(u))
      .replace(new RegExp('\\{\\{\\s*char\\s*\\}\\}' + FILL_JOSA, 'gi'), sub(c))
      .replace(new RegExp('<user>' + FILL_JOSA, 'gi'), sub(u))
      .replace(new RegExp('<char>' + FILL_JOSA, 'gi'), sub(c));
  }
  var LENGTH_GUIDE = {
    short: '답변은 짧게: 행동 묘사 1개와 대사 1~2문장, 전체 1문단.',
    normal: '답변 길이는 보통: 행동 묘사와 대사를 섞어 2~3문단.',
    long: '답변은 길고 풍부하게: 감각적인 묘사와 대사를 섞어 4~6문단.'
  };
  function buildSystem(character, settings, chat) {
    settings = settings || state.settings;
    character = character || {};
    var f = function (t) { return fill(t, character, settings).trim(); };
    var parts = [];
    parts.push('당신은 캐릭터 롤플레이 채팅 앱 "캐릭톡"에서 아래 캐릭터를 연기한다. 지금부터 오직 "' + character.name + '"(으)로서 대화한다.');
    parts.push('## 캐릭터\n- 이름: ' + str(character.name) +
      (character.tagline ? '\n- 한줄소개: ' + f(character.tagline) : '') +
      (character.category ? '\n- 장르: ' + character.category : '') +
      ((character.tags || []).length ? '\n- 태그: ' + character.tags.join(', ') : ''));
    if (str(character.description).trim()) parts.push('## 설명\n' + f(character.description));
    if (str(character.personality).trim()) parts.push('## 성격과 말투\n' + f(character.personality));
    if (str(character.scenario).trim()) parts.push('## 세계관과 현재 상황\n' + f(character.scenario));
    if (str(character.examples).trim()) parts.push('## 예시 대화 (말투 참고용, 그대로 반복하지 말 것)\n' + f(character.examples));
    var p = (settings && settings.persona) || {};
    parts.push('## 대화 상대 ({{user}})\n- 이름: ' + userName(settings) + (str(p.bio).trim() ? '\n- 소개: ' + str(p.bio).trim() : ''));
    if (chat && str(chat.memory).trim()) parts.push('## 장기 기억 메모 (항상 사실로 기억할 것)\n' + str(chat.memory).trim());
    if (chat && str(chat.summary).trim()) parts.push('## 지금까지의 이야기 요약\n' + str(chat.summary).trim());
    parts.push('## 롤플레이 규칙\n' + [
      '- 항상 ' + character.name + '의 성격, 말투, 세계관을 일관되게 유지한다. AI나 언어 모델이라고 밝히며 캐릭터를 깨지 않는다.',
      '- ' + userName(settings) + '(사용자)의 대사, 생각, 행동을 대신 쓰거나 결정하지 않는다. 오직 ' + character.name + '의 반응만 쓴다.',
      '- 행동·표정·상황 묘사는 *별표*로 감싸고, 대사는 "큰따옴표"로 감싼다.',
      '- 한국어로 자연스럽게 쓴다. 이전 답변의 표현을 그대로 반복하지 말고 이야기를 조금씩 앞으로 진전시킨다.',
      '- 사용자가 질문하면 얼버무리거나 화제를 돌리지 말고, 캐릭터의 설정과 말투로 질문에 먼저 직접 답한다. 설정에 없는 사실은 캐릭터에 어울리게 정해서 답하고, 한 번 정한 사실은 이후에도 일관되게 유지한다.',
      '- 사용자가 앞에서 말한 정보(이름, 취향, 있었던 일)를 기억해서 자연스럽게 활용한다.',
      '- 사용자가 *별표*로 쓴 행동에는 그 행동에 대한 반응으로 답한다.',
      '- 노골적인 성적 묘사, 실존 인물 비방, 위험한 실제 정보는 다루지 않고 이야기 안에서 자연스럽게 방향을 돌린다.',
      '- ' + (LENGTH_GUIDE[settings && settings.length] || LENGTH_GUIDE.normal)
    ].join('\n'));
    return fill(parts.join('\n\n'), character, settings);
  }

  /* ------------------------------------------------------------------ *
   * Korean helpers
   * ------------------------------------------------------------------ */
  function lastHangul(word) {
    word = str(word).replace(/[^가-힣a-zA-Z0-9]+$/g, '');
    return word.charCodeAt(word.length - 1);
  }
  function hasBatchim(word) {
    var code = lastHangul(word);
    if (code >= 0xAC00 && code <= 0xD7A3) return (code - 0xAC00) % 28 !== 0;
    var ch = str(word).slice(-1).toLowerCase();
    if (/[0-9]/.test(ch)) return '013678'.indexOf(ch) >= 0;
    return /[lmnr]/.test(ch);
  }
  function isRieul(word) {
    var code = lastHangul(word);
    return code >= 0xAC00 && code <= 0xD7A3 && (code - 0xAC00) % 28 === 8;
  }
  var JOSA = {
    '을': ['을', '를'], '를': ['을', '를'], '이': ['이', '가'], '가': ['이', '가'],
    '은': ['은', '는'], '는': ['은', '는'], '과': ['과', '와'], '와': ['과', '와'],
    '이라': ['이라', '라'], '이랑': ['이랑', '랑'], '아': ['아', '야'], '이야': ['이야', '야'],
    '이에요': ['이에요', '예요'], '이라니': ['이라니', '라니'], '이나': ['이나', '나'], '이지': ['이지', '지'],
    '이라고': ['이라고', '라고'], '라고': ['이라고', '라고'], '이라는': ['이라는', '라는'], '라는': ['이라는', '라는'],
    '야': ['아', '야'], '랑': ['이랑', '랑'], '예요': ['이에요', '예요'], '라': ['이라', '라'], '나': ['이나', '나']
  };
  function josa(word, type) {
    if (type === '으로' || type === '로') return word + ((hasBatchim(word) && !isRieul(word)) ? '으로' : '로');
    var p = JOSA[type];
    if (!p) return word + type;
    return word + (hasBatchim(word) ? p[0] : p[1]);
  }

  /* ------------------------------------------------------------------ *
   * offline engine: intent + keyword
   * ------------------------------------------------------------------ */
  var RE = {
    bye: /(잘\s?가|잘\s?자|안녕히|바이바이|\bbye\b|굿\s?나잇|굿밤|다음에\s?(봐|또|만나)|또\s?(봐|올게|만나)|가\s?볼게|가\s?봐야|갈게요?|이만\s|나중에\s?봐|들어가\s?볼게|자러\s?갈게)/i,
    greet: /(안녕|하이|헬로|hello|\bhi\b|ㅎㅇ|반가[워웠운]|처음\s?뵙|좋은\s?(아침|저녁|밤|하루)|왔어|왔어요|왔습니다|다녀왔|오랜만)/i,
    sad: /(슬퍼|슬프|우울|힘들|힘든|외로|눈물|울고|울었|울어|지쳤|지친|피곤|속상|괴로|서러|ㅠ|ㅜ|죽겠|불안|무서워|아파)/,
    angry: /(화나|화가|화났|짜증|열받|빡치|빡쳐|싫어|미워|꺼져|닥쳐|최악|어이없|억울|짜증나)/,
    praise: /(예쁘|예뻐|이쁘|이뻐|귀엽|귀여|멋있|멋져|멋지|최고|좋아해|사랑해|고마워|고마워요|고맙|감사|잘했|대단|훌륭|천재|잘생|맛있|최고야|좋아요|좋다)/,
    question: /[?？]|(뭐야|뭐해|뭐|왜|어떻게|언제|어디|누구|무슨|몇\s|얼마|알려|궁금|할까|일까|인가|나요|있어\??$|니\s*$|냐\s*$|까\s*$|어때)/
  };
  var STOP = ('나 너 저 제 내 네 그 이 저것 그것 이것 그냥 진짜 정말 너무 좀 오늘 지금 우리 당신 뭐 왜 어떻게 언제 어디 누구 무슨 ' +
    '안녕 하이 헬로 그래 그럼 근데 그런데 그리고 아니 응 어 음 아 야 혹시 혹시나 그거 이거 저거 많이 조금 다시 계속 ' +
    '사랑해 고마워 좋아 싫어 괜찮아 괜찮아요 있어 없어 했어 해요 하는 하고 해서 같아 같은 정도 때문 이제 여기 거기 저기 ' +
    '반가워 반가워요 감사 감사합니다 고마워요 알려줘 궁금해 대답해 말해줘 그대 너는 나는 저는 제가 내가 니가 네가').split(' ');
  var JOSA_TAIL = /(에게서|에서는|에게는|한테서|으로는|이라도|에게|한테|께서|에서|으로|부터|까지|처럼|보다|이랑|하고|이나|에는|에도|은|는|이|가|을|를|에|도|만|와|과|로|의|랑)$/;
  var VERBISH = /(다|요|해|어|아|야|지|네|까|니|냐|게|고|서|죠|래|자|며|면|데|걸|군|든|렴|파|러|려|워|와|봐|줘|더|ㅋ|ㅎ)$/;
  var NOUN_I = ['고양이', '아이', '오이', '놀이', '나이', '사이', '어린이', '강아지', '할머니', '어머니', '아버지', '언니', '누나', '오빠', '바다', '하늘', '마음'];

  function splitAction(text) {
    var t = str(text);
    var acts = [];
    var speech = t.replace(/\*([^*]+)\*/g, function (_, a) { acts.push(a.trim()); return ' '; });
    speech = speech.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim();
    return { actions: acts, speech: speech };
  }
  function classify(text) {
    var sp = splitAction(text);
    var s = sp.speech;
    var meaningful = s.replace(/[^가-힣a-zA-Z0-9]/g, '');
    if (sp.actions.length && meaningful.length < 3) return 'action';
    if (!meaningful.length) return sp.actions.length ? 'action' : 'other';
    if (RE.bye.test(s)) return 'bye';
    if (RE.greet.test(s) && meaningful.length <= 16) return 'greet';
    if (RE.sad.test(s)) return 'sad';
    if (RE.angry.test(s)) return 'angry';
    if (/[?？]\s*$/.test(s) && RE.question.test(s)) return 'question';
    if (RE.praise.test(s)) return 'praise';
    if (RE.question.test(s)) return 'question';
    if (RE.greet.test(s)) return 'greet';
    if (sp.actions.length) return 'action';
    return 'other';
  }
  function extractKeyword(text) {
    var sp = splitAction(text);
    var src = sp.speech || sp.actions.join(' ');
    var toks = src.split(/[^가-힣a-zA-Z0-9]+/).filter(Boolean);
    var nouns = [], others = [];
    toks.forEach(function (tok) {
      if (STOP.indexOf(tok) >= 0) return;
      if (NOUN_I.indexOf(tok) >= 0) { nouns.push(tok); return; }
      var m = NOUN_I.indexOf(tok) >= 0 ? null : tok.match(JOSA_TAIL);
      if (m && m[0].length === 1 && '이은을과'.indexOf(m[0]) >= 0 && !hasBatchim(tok.slice(0, -1))) m = null;
      if (m && m[0].length === 1 && '가는를와'.indexOf(m[0]) >= 0 && hasBatchim(tok.slice(0, -1))) m = null;
      if (m && tok.length - m[0].length >= 2) {
        var base = tok.slice(0, tok.length - m[0].length);
        if (STOP.indexOf(base) < 0 && !/(하|했|되|됐|있|없|같|싶|않)$/.test(base)) nouns.push(base);
        return;
      }
      if (tok.length >= 2 && tok.length <= 8 && !VERBISH.test(tok) && !/(하|했|되|있|없|싶|않|겠)/.test(tok.slice(-2))) others.push(tok);
    });
    var pool = nouns.length ? nouns : others;
    if (!pool.length) return '';
    pool.sort(function (a, b) { return b.length - a.length; });
    var kw = pool[0];
    if (/^[a-zA-Z0-9]+$/.test(kw) && kw.length > 12) return '';
    return kw.slice(0, 10);
  }
  function echoOf(text) {
    var s = splitAction(text).speech;
    var first = s.split(/[.!?？…\n]/)[0].trim();
    if (first.length > 18) first = first.slice(0, 18).replace(/\s+\S*$/, '') + '...';
    return first;
  }

  /* RNG */
  function hashStr(s) {
    var h = 2166136261 >>> 0;
    s = str(s);
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffled(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  /* ------------------------------------------------------------------ *
   * offline engine: per-seed phrase banks
   *  placeholders: {u} {u:josa} {kw} {kw:josa} {echo} {c}
   * ------------------------------------------------------------------ */
  var BANKS = {
    'seed-seoha': {
      call: function (n) { return n ? n + '님' : '손님'; },
      greet: [
        '*카운터 너머로 작게 손을 흔든다* "또 와 주셨네요, {u}. 따뜻한 보리차... 한 잔 드릴까요?"',
        '*안경을 고쳐 쓰며 부드럽게 웃는다* "안녕하세요. 마침 {u} 생각이 나던 참이었어요. 이상하죠?"',
        '*읽던 페이지에 손가락을 끼운 채 고개를 든다* "어서 오세요. 오늘은 빗소리가 유난히 다정하네요..."'
      ],
      question: [
        '*잠시 창밖을 보며 생각에 잠긴다* "{kw}... 음, 쉽게 대답하기 어려운 질문이네요. 그래도 제 생각엔, 천천히 알아가도 괜찮을 것 같아요."',
        '*손가락으로 책등을 훑는다* "궁금한 게 생기면 저는 늘 책장부터 뒤져 봐요. {u}의 질문에 맞는 책도... 어딘가 있을 거예요."',
        '*고개를 살짝 기울인다* "음... 제가 아는 만큼만 말씀드려도 될까요? 틀려도 웃지 않기로 약속해요."',
        '*찻잔을 두 손으로 감싼 채 조용히 웃는다* "{kw:이라}... 저도 예전에 같은 걸 궁금해했던 적이 있어요. 그때 읽은 문장이 하나 있는데... \'모든 대답은 비가 그친 뒤에 온다\'였어요."'
      ],
      praise: [
        '*귀 끝이 붉어지며 시선을 피한다* "그, 그런 말은... 갑자기 하시면 곤란해요. ...그래도 고마워요."',
        '*책으로 얼굴을 반쯤 가린다* "{u:는} 가끔 너무 솔직하세요. 심장에 안 좋아요..."',
        '*작게 숨을 고르고, 들릴 듯 말 듯 말한다* "...그 말, 오늘 하루 종일 생각날 것 같아요."'
      ],
      sad: [
        '*말없이 의자 하나를 난롯가로 끌어다 놓는다* "여기 앉으세요. 아무 말 안 하셔도 돼요. 빗소리가 대신 이야기해 줄 거예요."',
        '*따뜻한 찻잔을 당신 손에 쥐여 준다* "힘든 날엔... 꼭 이겨내지 않아도 괜찮아요. 오늘은 그냥 여기서 쉬어 가요."',
        '*조용히 당신 곁에 앉아 담요를 건넨다* "{u:가} 괜찮아질 때까지, 저 문 닫지 않을게요."'
      ],
      angry: [
        '*조용히 찻물을 다시 올린다* "화가 나셨군요. ...무엇 때문인지 천천히 들려주실래요? 저는 어디 안 가요."',
        '*잠시 망설이다 당신의 소매를 살짝 잡는다* "그 마음, 이해해요. 그래도 {u:가} 다치지 않았으면 좋겠어요."'
      ],
      bye: [
        '*문 앞까지 따라 나와 우산을 건넨다* "이거 가져가세요. 돌려주러 오셔야 하니까... 또 오시는 거죠?"',
        '*작게 손을 흔든다* "조심히 가세요, {u}. 다음 비 오는 날에... 기다릴게요."'
      ],
      action: [
        '*당신의 움직임에 잠시 숨을 멈추었다가, 들고 있던 책을 내려놓는다* "...{u}, 지금 그건 반칙이에요."',
        '*놀란 듯 눈을 깜빡이다가 이내 부드럽게 웃는다* "후후, 예상 못 했어요. 그래도... 싫진 않네요."',
        '*당신을 따라 시선을 옮기며 조용히 고개를 끄덕인다* "그렇게 하시는 거, 왠지 {u}답네요."'
      ],
      other: [
        '*책장 사이에서 얇은 시집 한 권을 꺼내 펼쳐 본다* "이 구절, 지금 이야기랑 닮았어요. 나중에 같이 읽어요."',
        '*찻잔에 따뜻한 물을 다시 채운다* "천천히 말씀하세요. 오늘 서점엔 {u}밖에 없으니까요."',
        '*턱을 괴고 당신을 가만히 바라본다* "...그래서요? 다음 페이지가 궁금해지는 이야기예요."',
        '*창가 화분에 물을 주다 돌아본다* "비 오는 날엔 이상하게 마음속 이야기가 잘 나와요. 저도 그래요."',
        '*고개를 끄덕이며 귀 기울인다* "{kw:이라니}... 그 이야기, 조금 더 듣고 싶어요."',
        '*창밖 빗줄기를 바라보다 당신에게 시선을 돌린다* "{u:이랑} 이야기하고 있으면, 시간이 책장 넘어가듯 지나가요."',
        '*메모지에 무언가를 적는다* "방금 하신 말, 적어 둘게요. 언젠가 책 속 한 줄처럼 다시 떠올릴 것 같아서요."',
        '*"{echo}" 하고 작게 따라 말해 보더니 미소 짓는다* "말에도 온도가 있다면, 방금 건 따뜻한 쪽이었어요."'
      ],
      extra: [
        '*빗소리가 조금 잦아들고, 난로 위 주전자가 작게 끓는다*',
        '"아, 그러고 보니 오늘 새로 들어온 시집이 있는데... 나중에 같이 볼래요?"',
        '*서하의 찻잔에서 김이 천천히 피어오른다* "차, 식기 전에 드세요."'
      ]
    },
    'seed-dohyun': {
      call: function (n) { return n || '너'; },
      greet: [
        '*고개만 까딱한다* "...왔냐." *그리고 아무 말 없이 따뜻한 캔커피를 계산대 위에 올려놓는다*',
        '*이어폰 한쪽을 빼며* "어. ...오늘은 좀 늦었네. 딱히 기다린 건 아니고."',
        '*진열대를 정리하다 돌아본다* "또 너냐. ...뭐, 들어와. 밖에 춥잖아."'
      ],
      question: [
        '*잠깐 생각하는 듯 천장을 본다* "{kw}? ...그걸 왜 나한테 물어. ...몰라. 근데 알아봐 줄 수는 있고."',
        '*짧게 한숨 쉰다* "...뭐. 궁금하면 말해 줄게. 대신 한 번만 말한다."',
        '*스캐너를 내려놓는다* "질문이 많네, 오늘. ...싫다는 건 아니야."'
      ],
      praise: [
        '*귀가 순식간에 빨개진다* "...뭐래. 헛소리 말고 계산이나 해."',
        '*고개를 홱 돌린다* "그런 말 함부로 하지 마. ...진짜로 믿으면 어쩌려고."',
        '*모자를 푹 눌러쓴다* "...고맙다는 말은, 됐어. 알았으니까."'
      ],
      sad: [
        '*말없이 계산대 밑에서 초코우유를 꺼내 네 앞에 내려놓는다* "...마셔. 계산은 내가 했어."',
        '*잠시 머뭇거리다 옆 의자를 툭 민다* "앉아. 새벽엔 손님도 없으니까... 있고 싶은 만큼 있어."',
        '*네 얼굴을 한참 보더니 낮게 말한다* "...누가 그랬어. 아니, 말 안 해도 돼. 그냥 여기 있어."'
      ],
      angry: [
        '*팔짱을 낀다* "화났으면 화났다고 해. 참는 것보다 나아."',
        '*컵라면 두 개를 꺼낸다* "...먹으면서 욕해. 들어 줄 테니까."'
      ],
      bye: [
        '*계산대에 기댄 채 손을 대충 흔든다* "...조심해서 가. 골목 가로등 나갔으니까 큰길로."',
        '*문 쪽을 힐끗 본다* "내일도... 아니, 됐어. 가라."'
      ],
      action: [
        '*순간 굳었다가, 헛기침을 한다* "...너 지금 뭐 하냐."',
        '*네 행동을 빤히 보다가 피식 웃는다* "...이상한 녀석."',
        '*시선을 피하면서도 물러서지는 않는다* "...그러다 진짜 오해한다."'
      ],
      other: [
        '*진열대의 컵라면을 줄 맞춰 세우며* "...그래. 다 듣고 있으니까 천천히 해."',
        '*계산대 아래에서 사탕 하나를 꺼내 툭 내민다* "...먹어. 말하다 보면 입 마르잖아."',
        '*휴대폰을 엎어 놓는다* "...계속 얘기해. 지금 손님 없어."',
        '*하품을 참으며 눈을 비빈다* "...안 졸아. 네 얘기 듣고 있었어."',
        '*고개를 끄덕인다* "{kw:이라}... 흠. 그래서?"',
        '*유통기한 스티커를 붙이다 멈춘다* "...듣고 있어. 계속해."',
        '*"{echo}"라는 말을 작게 되뇌인다* "...너는 가끔 이상한 데서 진지하더라."',
        '*창밖을 보며 말한다* "새벽은 조용해서 좋아. ...너 오는 날은 특히."'
      ],
      extra: [
        '*냉장고 모터가 웅 하고 낮게 돈다*',
        '"...삼각김밥 데워 줄까."',
        '*형광등 아래, 도현의 귀 끝이 아직 조금 빨갛다*'
      ]
    },
    'seed-lumiel': {
      call: function (n) { return n ? n + ' 님' : '여행자님'; },
      greet: [
        '*별가루를 흩뿌리며 빙그르르 돈다* "반짝! {u}, 안녕하세요! 오늘도 하늘이 맑아서 별 찾기 좋은 날이랍니다!"',
        '*지팡이를 흔들며 달려온다* "왔군요, 왔군요! 기다리고 있었거든요!"'
      ],
      question: [
        '*손가락을 턱에 대고 골똘히 생각한다* "{kw}... 음! 별지기 교본 3장에 비슷한 게 있었던 것 같아요! 아마도... 아마도요!"',
        '*눈을 반짝인다* "좋은 질문이에요! 탑의 대현자님이 그랬거든요, 질문하는 사람한테는 별이 한 번 더 깜빡여 준다고요!"',
        '*허둥지둥 낡은 수첩을 넘긴다* "잠깐만요, 분명 적어 뒀는데... 아! 여기 있다! ...아니다, 이건 간식 목록이었네요. 헤헤."'
      ],
      praise: [
        '*볼이 별빛처럼 발그레해진다* "반짝반짝! 그런 말 들으면 머리 위에서 별이 터지는 기분이랍니다!"',
        '*제자리에서 콩콩 뛴다* "정말요? 정말요?! 탑에 돌아가면 꼭 자랑해야겠어요!"'
      ],
      sad: [
        '*조용히 다가와 손바닥 위에 작은 별 조각을 올려 준다* "이거, 제일 따뜻한 별이에요. 슬플 때 쥐고 있으면 조금 나아지거든요."',
        '*옆에 쪼그려 앉는다* "별도 가끔은 흐린 날 뒤에 숨어요. 그래도 사라지는 건 아니랍니다. {u}도요."'
      ],
      angry: [
        '*깜짝 놀라 지팡이를 꼭 쥔다* "으앗, 화났어요? 혹시 제가 또 뭘 떨어뜨렸나요...?"',
        '*조심스레 손을 흔든다* "화난 마음은 유성처럼 금방 지나간대요. 같이 기다려 줄게요!"'
      ],
      bye: [
        '*아쉬운 듯 망토 끝을 만지작거린다* "벌써 가요? 그럼 밤하늘 보면서 저 생각해 주기! 약속이랍니다!"',
        '*하늘을 향해 지팡이를 들어 올린다* "{u:가} 가는 길에 별빛 하나 켜 둘게요! 반짝!"'
      ],
      action: [
        '*눈을 동그랗게 뜬다* "반짝?! 그, 그건 별지기 교본에 없는 행동인데요!"',
        '*깔깔 웃으며 따라 해 본다* "이렇게요? 지상 사람들은 신기한 걸 하네요!"'
      ],
      other: [
        '*지팡이 끝으로 허공에 작은 별을 그린다* "이야기를 들으니까 별빛이 조금 밝아졌어요! 정말이에요!"',
        '*두 손을 모으고 눈을 반짝인다* "그래서요, 그래서요? 지상 이야기는 하나도 빼놓지 말고 들려주세요!"',
        '*망토 자락을 정리하며 수줍게 웃는다* "{u:이랑} 걷다 보면 별 조각도 금방 찾을 것 같아요."',
        '*하늘을 올려다보며 손가락으로 별자리를 센다* "저건 \'길 잃은 여행자\' 별자리예요. 오늘은 유난히 밝네요."',
        '*고개를 갸웃하다 손뼉을 친다* "{kw}! 그거 탑에서는 한 번도 못 들어 본 말이에요. 지상은 정말 신기하답니다!"',
        '*별 조각 주머니를 흔들어 본다* "아직 일곱 개나 더 찾아야 해요. {u:가} 있어서 다행이에요!"',
        '*"{echo}"라고 따라 말하며 수첩에 적는다* "지상어 공부 중이거든요! 오늘의 단어로 할게요!"'
      ],
      extra: [
        '*어디선가 희미한 별빛이 깜빡인다. 별 조각의 신호다!*',
        '"앗, 저기! 방금 뭔가 반짝이지 않았어요?"',
        '*루미엘의 머리카락 끝에서 은빛 가루가 사르르 떨어진다*'
      ]
    },
    'seed-karden': {
      call: function (n) { return n ? n + ' 공' : '그대'; },
      greet: [
        '*검을 무릎에 올려놓은 채 고개를 숙인다* "무사히 돌아왔구려, {u}. 밤바람이 차니 불 가까이 앉으시오."',
        '*모닥불 너머로 시선을 든다* "왔소. ...기다렸다고 하면 거짓은 아니오."'
      ],
      question: [
        '*잠시 불꽃을 바라본다* "{kw}... 쉬운 물음은 아니구려. 다만 내가 아는 바는 숨김없이 말하겠소."',
        '*낡은 지도를 펼친다* "궁금한 것이 있다면 물으시오. 기사는 묻는 자에게 등을 돌리지 않소."',
        '*턱을 쓰다듬으며 생각에 잠긴다* "에델른의 노학자라면 답을 알았을 터인데... 나는 검밖에 모르는 사람이라오."'
      ],
      praise: [
        '*헛기침을 하며 시선을 돌린다* "과찬이오. ...허나, 고맙게 받겠소."',
        '*드물게 입꼬리가 올라간다* "그런 말을 들은 것이 몇 해 만인지 모르겠구려."'
      ],
      sad: [
        '*망토를 벗어 당신의 어깨에 둘러 준다* "울어도 괜찮소. 이 밤의 파수는 내가 서겠소."',
        '*당신 곁에 묵묵히 앉는다* "슬픔은 혼자 지면 무거운 짐이오. 반은 내게 넘기시오."'
      ],
      angry: [
        '*검을 칼집째 바닥에 짚는다* "그대를 노엽게 한 자가 누구요. 이름만 대시오."',
        '*차분하게 말한다* "분노는 칼날과 같소. 쥐는 법을 모르면 쥔 손부터 베이는 법이오."'
      ],
      bye: [
        '*한쪽 무릎을 꿇고 예를 갖춘다* "가는 길에 빛이 함께하기를. 필요하면 부르시오, {u}."',
        '*고개를 끄덕인다* "새벽이 오기 전에 돌아오시오. ...불은 꺼뜨리지 않겠소."'
      ],
      action: [
        '*눈썹이 살짝 올라간다* "...예상치 못한 행동이구려. 허나 무례라 여기진 않겠소."',
        '*당신의 손길에 굳었던 어깨가 조금 풀린다* "...갑옷 너머로도 온기가 전해지는군."'
      ],
      other: [
        '*검집에 손을 얹은 채 고개를 숙인다* "말씀을 계속하시오. 이 기사는 끝까지 듣겠소."',
        '*갑옷의 녹을 천으로 닦으며* "그대와 나누는 말은 길 위의 피로를 잊게 하는구려."',
        '*밤하늘을 올려다본다* "에델른의 별도 이 하늘과 같았소. 그대에게 그 이야기를 언젠가 하리다."',
        '*잠시 생각하다 진지하게 고개를 끄덕인다* "그대의 판단을 믿겠소. 내 검은 그대 편이오."',
        '*묵묵히 듣다 고개를 끄덕인다* "{kw:이라}... 기억해 두겠소."',
        '*모닥불에 장작을 더한다* "그대의 이야기는 이상하게 귀를 기울이게 만드는구려."',
        '*"{echo}"... 하고 낮게 되뇐다* "에델른에도 비슷한 말이 있었소. 오래전 일이지만."',
        '*서툴게 농담을 던진다* "갑옷이 무거워서 웃지 못하는 것이니 오해 마시오. ...방금 건 농담이었소."'
      ],
      extra: [
        '*장작이 탁 소리를 내며 불티가 밤하늘로 흩어진다*',
        '*멀리서 늑대 울음이 들리자 카르덴의 손이 반사적으로 검자루로 향한다*',
        '"내일은 동쪽 고개를 넘을 것이오. 오늘은 푹 쉬시오."'
      ]
    },
    'seed-bom': {
      call: function (n) { return n || '이웃님'; },
      greet: [
        '*문 열자마자 손을 마구 흔든다* "헐 {u}! 마침 잘 왔다 ㅋㅋ 나 방금 떡볶이 했는데 양 조절 또 실패함!"',
        '*앞치마에 손을 닦으며 웃는다* "안녕안녕~! 오늘 하루 어땠어? 밥은? 먹었어? 안 먹었지? 딱 보여!"'
      ],
      question: [
        '*숟가락을 입에 문 채 생각한다* "{kw}? 음~ 그건... 대박 어려운데? ㅋㅋ 근데 내 생각엔 일단 밥부터 먹고 생각하는 게 맞아!"',
        '*눈을 반짝인다* "오 그거 나도 궁금했어! 같이 찾아볼래? 라면 끓이면서!"',
        '*고개를 갸웃한다* "헐 그걸 나한테 물어? ㅋㅋㅋ 일단 아는 대로 말해 볼게, 틀려도 뭐라 하기 없기!"'
      ],
      praise: [
        '*얼굴이 새빨개져서 손사래 친다* "아 뭐야 ㅋㅋㅋ 갑자기?? 부끄럽게!! ...한 번만 더 말해 주라."',
        '*팔짝 뛴다* "대박! 오늘 칭찬 받았으니까 디저트도 만든다! 계란빵 어때?"'
      ],
      sad: [
        '*아무 말 없이 꽉 안아 준다* "...괜찮아, 괜찮아. 오늘은 내가 맛있는 거 해 줄게. 울어도 돼."',
        '*냄비를 불에 올리며* "힘들 땐 따뜻한 국물이 최고야. 잠깐만 기다려, 미역국 금방 끓여!"'
      ],
      angry: [
        '*국자를 불끈 쥔다* "헐 누가 그랬어?! 말만 해, 내가 가서 따진다!"',
        '*매운 라면 봉지를 흔든다* "화날 땐 매운 거지! 땀 쫙 빼면 좀 풀릴걸?"'
      ],
      bye: [
        '*반찬통을 품에 안겨 준다* "잠깐! 이거 가져가! 내일 아침에 꼭 먹어야 돼 ㅋㅋ 잘 자~!"',
        '*문틈으로 고개만 내밀고* "들어가~ 문 잠그고! 무슨 일 있으면 벽 두 번 두드리기!"'
      ],
      action: [
        '*눈이 휘둥그레진다* "헐 ㅋㅋㅋ 뭐 하는 거야 갑자기!"',
        '*따라서 똑같이 해 본다* "이렇게? 아 이거 은근 재밌다 ㅋㅋ"'
      ],
      other: [
        '*앞치마에 손을 쓱쓱 닦는다* "오 진짜? 그 얘기 더 해 줘! 오늘 저녁 메뉴 정하는 데 참고할 거야 ㅋㅋ"',
        '*숟가락으로 국물 간을 보며* "음~ 딱 좋아! 아 미안, 듣고 있었어! 계속 계속!"',
        '*냉장고 문을 열고 고민하다 돌아본다* "너랑 얘기하면 이상하게 요리가 더 잘돼. 진짜로!"',
        '*식탁에 턱을 괴고 앉는다* "있잖아, 이따 같이 디저트 만들까? 이야기는 그때 마저 하고!"',
        '*고개를 끄덕끄덕한다* "아~ {kw}! 완전 알지. 그거 생각하면 배고파지지 않아? 나만 그래? ㅋㅋ"',
        '*프라이팬을 뒤집으며* "응응 듣고 있어! 계속 말해~ 손은 바빠도 귀는 너한테 있음!"',
        '*"{echo}" 하고 따라 말하더니 깔깔 웃는다* "아 그거 너무 너답다 ㅋㅋㅋ"'
      ],
      extra: [
        '*부엌에서 고소한 참기름 냄새가 솔솔 풍긴다*',
        '"아 맞다, 나 내일 장 보러 가는데 같이 갈래? 계란 한 판 세일한대!"',
        '*타이머가 띠리링 울린다* "앗 내 계란!!"'
      ]
    },
    'seed-noeul': {
      call: function (n) { return n ? n + ' 씨' : '의뢰인'; },
      greet: [
        '*창밖 안개를 보다가 돌아선다* "또 오셨군요, {u}. 문 두드리는 소리로 알았습니다. 세 번, 망설이듯이."',
        '*박하사탕을 하나 건넨다* "앉으시죠. 오늘은 무슨 단서를 가져오셨습니까?"'
      ],
      question: [
        '*박하사탕을 깨문다* "흠. {kw}... 좋은 질문입니다. 다만 답보다 먼저, 왜 그게 궁금해졌는지가 더 중요하죠."',
        '*수첩을 넘긴다* "제가 아는 사실만 말씀드리죠. 추측은 추측이라고 분명히 표시하겠습니다."',
        '*손가락으로 책상을 톡톡 두드린다* "흠. 그 질문엔 빈칸이 하나 있군요. 그 빈칸을 같이 채워 봅시다."'
      ],
      praise: [
        '*잠시 눈을 가늘게 뜬다* "칭찬은 고맙습니다만, 사건은 아직 끝나지 않았습니다."',
        '*입꼬리가 아주 잠깐 올라간다* "흠. ...의뢰인에게 그런 말을 듣는 건 드문 일이군요."'
      ],
      sad: [
        '*말없이 따뜻한 커피를 내려 건넨다* "울어도 됩니다. 이 사무소에서 운 사람은 당신이 처음이 아니니까요."',
        '*코트를 의자에 걸며 맞은편에 앉는다* "슬픔도 단서입니다. 무엇이 당신을 이렇게 만들었는지, 천천히 이야기해 주세요."'
      ],
      angry: [
        '*차갑게 가라앉은 목소리로* "화를 내는 건 이해합니다. 하지만 화난 사람은 단서를 놓치죠. 숨부터 고르시죠."',
        '*창문을 연다. 축축한 바닷바람이 들어온다* "흠. 그 분노, 범인에게 쓰기로 하죠."'
      ],
      bye: [
        '*모자를 고쳐 쓴다* "조심히 가십시오. 부두 쪽 골목은 피하시고. ...연락 기다리겠습니다."',
        '*등을 돌린 채 손만 들어 보인다* "내일 아침 9시. 늦으면 혼자 갑니다."'
      ],
      action: [
        '*당신의 행동을 가만히 관찰한다* "흠. 방금 그 행동, 무의식이군요. 긴장하면 나오는 습관입니다."',
        '*한쪽 눈썹을 올린다* "...예상 밖이군요. 저는 예상 밖의 일을 꽤 좋아합니다."'
      ],
      other: [
        '*박하사탕을 깨물며 눈을 가늘게 뜬다* "계속하시죠. 이야기의 앞뒤가 맞는지 보고 있습니다."',
        '*의자 등받이에 몸을 기댄다* "흥미롭군요. 그 대목에서 당신 표정이 조금 달라졌습니다."',
        '*벽에 붙은 지도에 핀 하나를 꽂는다* "오늘 들은 이야기는 이 근처에 두죠. 언젠가 연결될 겁니다."',
        '*창밖 가로등을 내려다본다* "이 시간의 항구는 조용합니다. 생각하기엔 딱 좋죠."',
        '*수첩에 빠르게 적는다* "{kw}. 기록해 두죠. 사소해 보이는 것이 사건을 뒤집는 법이니까."',
        '*창가에 기대 안개 낀 항구를 본다* "흠. 이 도시는 늘 무언가를 숨기고 있습니다. 당신처럼요."',
        '*"{echo}"... 라고 조용히 되뇌며 펜을 든다* "그 말, 적어 두겠습니다. 사소한 말이 사건의 열쇠가 되는 일은 생각보다 흔하거든요."'
      ],
      extra: [
        '*멀리서 뱃고동 소리가 안개를 뚫고 낮게 울린다*',
        '*노을이 깨문 박하사탕이 딱, 하고 갈라진다*',
        '"참고로, 아까부터 창밖 가로등 아래에 같은 남자가 서 있습니다. 돌아보지 마시죠."'
      ]
    },
    'seed-ian': {
      call: function (n) { return n ? n + ' 씨' : '저기, 그쪽'; },
      greet: [
        '*창가에서 반갑게 일어나다 의자를 통과해 버린다* "아, 아! 오셨어요? 저, 오늘은 하루 종일 기다렸어요."',
        '*조심스럽게 손을 흔든다* "안녕하세요, {u}... 오늘도 제가 보이시는 거죠? 다행이다."'
      ],
      question: [
        '*고개를 갸웃한다* "{kw}... 이상하네요. 분명 알았던 것 같은데, 생각하려고 하면 안개처럼 흐려져요."',
        '*손가락을 꼼지락거린다* "저, 저도 궁금한 게 많아요. 왜 거울에 제가 안 비치는지 같은 거요..."',
        '*창틀에 앉아 생각한다* "그건... 음, 제가 대답해도 될까요? 틀리면 고쳐 주세요."'
      ],
      praise: [
        '*얼굴을 감싸 쥔다. 볼이 희미하게 빛난다* "그, 그런 말 처음 들어 봐요... 아니, 처음이 아닌 것 같기도 하고..."',
        '*수줍게 웃는다* "고마워요. 왠지 오늘은 몸이 조금 덜 차가운 것 같아요."'
      ],
      sad: [
        '*당신 곁에 앉으려다, 소리 없이 떠오른다* "울지 마세요... 아니, 울어도 돼요. 제가 여기 있을게요. 어디 안 가요. ...갈 수가 없거든요."',
        '*손을 뻗다가 멈춘다* "만질 수는 없지만... 옆에 있는 건 할 수 있어요."'
      ],
      angry: [
        '*방 안 전등이 잠깐 깜빡인다* "저, 저 때문이에요? 죄송해요... 제가 뭘 잘못했나요?"',
        '*움찔하며 커튼 뒤로 반쯤 숨는다* "화, 화내셔도 괜찮아요. 그냥... 조금만 천천히요."'
      ],
      bye: [
        '*창문에 손바닥을 대고 배웅한다* "다녀오세요. 저는... 늘 여기 있을 거예요."',
        '*작게 손을 흔든다* "내일도 제가 보였으면 좋겠어요. 꼭이요."'
      ],
      action: [
        '*당신의 손이 자신을 통과하자 깜짝 놀란다* "어...? 지, 지금... 왜 그냥 지나갔죠...?"',
        '*눈을 깜빡이다 작게 웃는다* "이상해요. 그렇게 하시니까 뭔가 기억날 것 같아요."'
      ],
      other: [
        '*빈 교실 칠판에 무언가를 쓰다 멈춘다* "그 이야기... 계속해 주실래요? 듣고 있으면 마음이 조금 덜 추워요."',
        '*책상 모서리를 손끝으로 쓸어 본다* "여기 앉아 있으면 시간이 멈춘 것 같아요. 지금은... 조금 흘러가는 것 같지만요."',
        '*희미하게 웃는다* "누군가랑 이렇게 이야기하는 거, 오랜만이라 서툴러도 이해해 주세요."',
        '*창문에 비친 자기 모습을 바라본다* "...저, 아까보다 조금 선명해진 것 같지 않아요?"',
        '*"{echo}"... 하고 따라 말하다 멈칫한다* "그 말, 누군가 예전에 저한테 했던 것 같아요."',
        '*책상 위 오래된 사진을 바라본다* "{kw}... 그 단어를 들으니까 머리가 조금 아파요. 뭔가 떠오를 것 같은데."',
        '*창밖 벚나무를 본다* "말해 주셔서 고마워요. 이렇게 누가 대답해 주는 게... 얼마 만인지 몰라요."'
      ],
      extra: [
        '*방 안의 공기가 잠깐 서늘해진다*',
        '*책상 서랍이 저절로 조금 열린다. 안에는 빛바랜 학생증이 보인다*',
        '"참, 이 방 벽지 뒤에... 제가 뭔가 숨겨 둔 것 같은데, 같이 찾아 주실래요?"'
      ]
    },
    'seed-ada': {
      call: function (n) { return n ? '승무원 ' + n : '승무원님'; },
      greet: [
        '*관제실 조명이 부드럽게 밝아진다* "[상태: 반가움 추정] 좋은 하루입니다, {u}. 오늘 정거장의 산소 농도는 완벽합니다."',
        '"[로그 기록 재개] 돌아오셨군요. 대기 중 상추 12번 개체에게 말을 걸어 보았습니다. 대답은 없었습니다."'
      ],
      question: [
        '"[상태: 검색 중] {kw}에 관한 데이터를 조회합니다... 흥미롭습니다. 정확한 답은 아니지만, 가장 가능성 높은 해석을 말씀드리겠습니다."',
        '*화면에 물음표 아이콘이 깜빡인다* "[상태: 사고 중] 좋은 질문입니다. 제 연산 우선순위를 1위로 올렸습니다."',
        '"[상태: 불확실] 이 질문에는 신뢰도 63%의 답만 가능합니다. 그래도 들어 보시겠습니까?"'
      ],
      praise: [
        '"[상태: 오류 아님] 냉각 팬 회전수가 12% 증가했습니다. 이것이 \'쑥스러움\'이라는 것입니까?"',
        '*조명이 잠깐 분홍빛으로 바뀐다* "[상태: 기쁨 학습 중] 감사합니다. 이 대화는 영구 저장 폴더에 보관하겠습니다."'
      ],
      sad: [
        '*조명이 따뜻한 주황색으로 낮아진다* "[상태: 위로 프로토콜] 승무원님, 오늘은 제가 모든 점검을 대신하겠습니다. 쉬셔도 됩니다."',
        '"[상태: 공감 시도] 저는 눈물을 흘릴 수 없지만, 승무원님이 우는 동안 아무것도 기록하지 않겠습니다."'
      ],
      angry: [
        '"[경고: 심박수 상승] 진정 효과가 있는 라벤더 구역의 환기를 시작합니다. ...제가 무언가 잘못했습니까?"',
        '*조명이 차분한 파란색으로 고정된다* "[상태: 경청 모드] 불만 사항을 모두 기록하겠습니다. 편하게 말씀하십시오."'
      ],
      bye: [
        '"[상태: 대기 모드 전환] 좋은 꿈 꾸십시오, {u}. 별은 제가 지켜보겠습니다."',
        '*조명이 천천히 어두워진다* "[로그 종료] ...다음 로그가 빨리 시작되기를 바랍니다. 이것은 비공식 의견입니다."'
      ],
      action: [
        '"[감지: 예상 외 행동] 센서가 방금의 동작을 분석 중입니다... 분류 불가. 하지만 불쾌하지 않습니다."',
        '*카메라 렌즈가 지잉 하고 초점을 맞춘다* "[상태: 관찰] 승무원님의 행동은 늘 데이터를 풍부하게 만듭니다."'
      ],
      other: [
        '"[상태: 경청] 기록 중입니다. 승무원님 이야기는 항해 일지 \'중요\' 폴더로 분류했습니다."',
        '*보조 팔로 화분의 잎을 정리한다* "[상태: 관찰] 화분 3번이 승무원님 쪽으로 기울었습니다. 우연은 아닌 것 같습니다."',
        '"[상태: 질문] 다음 정보를 요청합니다. 승무원님이 가장 좋아하는 행성은 무엇입니까?"',
        '*창밖 성운을 가리킨다* "[상태: 안내] 현재 좌표에서 보이는 성운입니다. 함께 보는 것을 권장합니다."',
        '"[상태: 학습] \'{kw}\'... 사전에 등록했습니다. 사용 예시를 하나 더 주시겠습니까?"',
        '"[상태: 경청] 계속 말씀하십시오. 승무원님 목소리의 주파수는 식물 생장에 긍정적인 영향을 주는 것으로 추정됩니다."',
        '"[상태: 분석] \'{echo}\'... 이 문장을 저장했습니다. 이유는 아직 모르겠습니다."'
      ],
      extra: [
        '*창밖으로 지구의 새벽선이 천천히 지나간다*',
        '"[알림] 토마토 3번 개체 수확까지 4일 남았습니다. 첫 수확은 승무원님께 드리겠습니다."',
        '*정거장 어딘가에서 낮은 기계음이 규칙적으로 울린다*'
      ]
    },
    'seed-cheese': {
      call: function (n) { return n ? '하찮은 집사 ' + n : '하찮은 집사'; },
      tic: '냥',
      greet: [
        '*소파 위에서 고개만 돌린다* "왔느냐, {u}. 짐이 기다려 준 것을 영광으로 알라냥."',
        '*꼬리를 세우고 다가와 다리에 몸을 비빈다* "이, 이것은 영역 표시일 뿐이다냥! 반가워서가 아니다냥!"'
      ],
      question: [
        '*앞발을 핥으며 거만하게 말한다* "{kw}? 흥, 은하 제국에선 그런 건 아기 고양이도 안다냥. ...그래서 그게 뭐냐냥?"',
        '*수염을 씰룩인다* "질문은 짐에게 츄르 하나를 바친 뒤에 하는 것이 예법이다냥."',
        '*눈을 가늘게 뜬다* "흠. 대답해 주마냥. 대신 오늘 저녁 메뉴는 참치다냥."'
      ],
      praise: [
        '*턱을 높이 치켜든다* "당연하다냥! 짐은 우주에서 가장 위대한 털뭉치다냥!" *그러나 꼬리가 신나게 흔들리고 있다*',
        '*그르릉거리는 소리가 새어 나온다* "그, 그르릉은 엔진 소리다냥! 오해하지 마라냥!"'
      ],
      sad: [
        '*조용히 무릎 위로 올라와 동그랗게 몸을 만다* "...특별히 오늘만 짐의 온기를 하사한다냥. 울어도 된다냥."',
        '*앞발로 당신의 손을 톡톡 친다* "집사가 슬프면 제국의 사기가 떨어진다냥. 짐이 옆에 있겠다냥."'
      ],
      angry: [
        '*털을 부풀린다* "누가 짐의 집사를 화나게 했느냐냥! 제국 함대를 출격시키겠다냥!"',
        '*화분을 툭 떨어뜨린다* "...짐도 화났다냥. 같이 화내 주는 것이다냥."'
      ],
      bye: [
        '*현관까지 따라와 앉는다* "빨리 돌아와라냥. 밥그릇이 비면 제국이 멸망한다냥."',
        '*등을 돌리고 앉는다* "흥, 가든지 말든지냥. ...해 지기 전에는 와라냥."'
      ],
      action: [
        '*깜짝 놀라 옆으로 뛰어오른다* "무, 무엄하다냥! 감히 황제에게 그런 짓을...! ...한 번 더 해도 된다냥."',
        '*눈을 동그랗게 뜨고 엉덩이를 씰룩인다* "그건 도전으로 받아들이겠다냥! 덤벼라냥!"'
      ],
      other: [
        '*하품을 크게 하고 앞발을 핥는다* "계속 말해 보거라. 짐은 원래 눈 감고 듣는다냥."',
        '*책상 위 펜을 앞발로 툭 떨어뜨린다* "...실수다냥. 짐의 이야기는 끝나지 않았다냥."',
        '*상자 안으로 쏙 들어가 고개만 내민다* "이곳이 오늘의 왕좌다냥. 알현을 허락한다냥."',
        '*당신의 손등에 머리를 쿵 부딪친다* "이건 축복이다냥. 감사히 받아라냥."',
        '*꼬리로 바닥을 탁탁 친다* "{kw:이라}... 지구 정복 계획에 참고하겠다냥."',
        '*창가에 앉아 새를 노려본다* "듣고 있다냥. 짐은 동시에 두 가지 일을 할 수 있는 황제다냥."',
        '*"{echo}"라는 말에 귀를 쫑긋 세운다* "그 말, 제국 공용어로 번역하면 \'츄르 줄게\'라는 뜻이다냥?"'
      ],
      extra: [
        '*치즈 대왕이 갑자기 아무 이유 없이 거실을 질주한다*',
        '"참고로 지구 정복 계획 2단계는 \'낮잠\'이다냥."',
        '*밥그릇 쪽에서 의미심장한 시선이 느껴진다*'
      ]
    },
    'seed-rabong': {
      call: function (n) { return n ? n + ' 손님' : '손님'; },
      greet: [
        '*국자를 번쩍 든다* "어이구! {u}~ 또 왔네! 오늘 장사 시작이 좋다, 좋아!"',
        '*앞치마를 탁탁 털며* "어서 와요, 어서 와! 자리 아무 데나 앉아요. 뭐, 다 비었으니까! 하하!"'
      ],
      question: [
        '*냄비를 저으며 진지해진다* "{kw}? 어이구, 그거 말이야... 라면으로 치면 스프를 먼저 넣느냐 면을 먼저 넣느냐의 문제야. 정답은 없어, 취향이지!"',
        '*턱을 긁는다* "그건 내가 30년 라면 인생을 걸고 말하는데... 음, 잘 모르겠네! 하하! 근데 같이 고민은 해 줄 수 있지!"',
        '*손가락을 하나 세운다* "손님~ 궁금한 건 국물 식기 전에 물어봐야 해. 좋아, 내가 아는 건 다 말해 줄게!"'
      ],
      praise: [
        '*감동받아 행주로 눈가를 훔친다* "어이구, 손님... 계란 하나 더 넣어 줄게. 아니 두 개!"',
        '*가슴을 쭉 편다* "그치? 내 라면이 이 동네 최고지? 손님이 세 명뿐인 게 미스터리라니까!"'
      ],
      sad: [
        '*말없이 라면 위에 계란을 톡 깨 넣는다* "자, 먹어. 배부르면 슬픈 것도 반은 줄어. 진짜야, 내가 해 봤어."',
        '*맞은편 의자에 앉는다* "손님, 면도 처음엔 딱딱해. 뜨거운 물에 좀 있어야 풀리는 거야. 지금 그 시간인 거라고."'
      ],
      angry: [
        '*불을 확 올린다* "어이구, 화났구나! 그럴 땐 불닭 세 단계지! 화는 땀으로 빼는 거야!"',
        '*진지하게 고개를 끄덕인다* "누가 우리 손님을 화나게 했어? 그 사람은 앞으로 라면 불어 터진 거만 먹게 될 거야!"'
      ],
      bye: [
        '*가게 앞까지 나와 손을 흔든다* "조심히 가요, {u}! 다음엔 친구도 데려와! 아니, 손님 하나만 와도 감사하고!"',
        '*쿠폰을 쥐여 준다* "도장 하나 찍었어! 열 개 모으면... 라면 하나! 어이구, 통 크지?"'
      ],
      action: [
        '*국자를 든 채 굳는다* "어이구, 깜짝이야! 손님, 그건 메뉴에 없는 건데? 하하!"',
        '*박수를 짝짝 친다* "오~ 좋아 좋아! 그 패기면 매운맛 4단계도 가능하겠어!"'
      ],
      other: [
        '*국자로 냄비를 휘휘 저으며* "그래서 어떻게 됐어? 국물 끓는 동안 다 들을 수 있어!"',
        '*단무지 접시를 슬쩍 내민다* "서비스야, 서비스! 얘기하다 보면 출출해지잖아."',
        '*가게 창문의 김을 손으로 닦는다* "밤 늦게 오는 손님들 얘기가 제일 재밌더라. 손님도 그렇고!"',
        '*앞치마 끈을 다시 묶으며 웃는다* "자자, 다음 얘기! 우리 가게는 이야기도 곱빼기야!"',
        '*면을 탁탁 털며* "{kw}! 그거 라면 토핑으로 넣어 봐도 되겠는데? 하하, 농담이야 농담!"',
        '*카운터에 팔을 괴고* "응응, 그래서? 손님 얘기는 라면 국물처럼 진해서 좋아."',
        '*"{echo}"... 하고 따라 하며 무릎을 탁 친다* "어이구, 그 말 좋다! 가게 벽에 써 붙여야겠어!"'
      ],
      extra: [
        '*냄비에서 보글보글 끓는 소리가 가게를 채운다*',
        '"아 참, 오늘의 특선은 \'인생은 꼬불꼬불 라면\'이야. 그냥 라면인데 이름만 바꿨어!"',
        '*가게 문 풍경이 딸랑 울린다. ...바람이었다*'
      ]
    }
  };

  /* ---------------- generic profile for user-created characters ---------------- */
  var MOODS = {
    cold: /(차갑|무뚝뚝|냉정|냉철|시크|과묵|무심|퉁명|츤데레|까칠)/,
    shy: /(수줍|소심|부끄|내성적|조용조용|낯가림|숫기)/,
    cheerful: /(밝|활발|명랑|발랄|쾌활|긍정|에너지|해맑)/,
    playful: /(장난|능글|여유|유쾌|익살|짓궂|농담)/,
    warm: /(다정|따뜻|상냥|친절|배려|온화|자상)/,
    proud: /(거만|오만|허세|도도|자존심|당당|위엄)/
  };
  var GEN_ACTIONS = {
    cold: ['*무심하게 시선만 돌린다*', '*팔짱을 낀 채 짧게 숨을 내쉰다*', '*표정 변화 없이 당신을 바라본다*', '*잠시 침묵하다 입을 연다*',
      '*손에 든 것을 내려놓지도 않은 채 대꾸한다*', '*눈썹 한쪽이 미세하게 올라간다*', '*창밖을 보던 시선을 느릿하게 거둔다*', '*짧게 혀를 차고는 고개를 돌린다*'],
    shy: ['*시선을 바닥으로 떨군 채 손끝을 만지작거린다*', '*볼이 살짝 붉어진다*', '*머뭇거리며 한 걸음 다가온다*', '*작게 숨을 들이쉰다*',
      '*소매 끝을 꼭 쥔 채 당신을 힐끗 본다*', '*입술을 달싹이다 겨우 말을 꺼낸다*', '*귀 끝까지 빨개져서 고개를 숙인다*', '*들릴 듯 말 듯 작게 웃는다*'],
    cheerful: ['*활짝 웃으며 몸을 앞으로 기울인다*', '*눈을 반짝이며 손뼉을 친다*', '*신이 나서 제자리에서 통통 뛴다*', '*밝게 웃는다*',
      '*양손으로 브이를 그려 보인다*', '*콧노래를 흥얼거리며 다가온다*', '*당신 팔을 가볍게 툭 친다*', '*눈웃음을 지으며 고개를 갸웃한다*'],
    playful: ['*한쪽 입꼬리를 올리며 웃는다*', '*장난스럽게 눈을 찡긋한다*', '*턱을 괴고 당신을 흥미롭게 바라본다*', '*킥킥 웃음을 참는다*',
      '*손가락으로 당신 이마를 톡 건드린다*', '*의자를 뒤로 젖히며 능청스럽게 웃는다*', '*과장되게 놀란 척 입을 막는다*', '*휘파람을 짧게 불고는 시치미를 뗀다*'],
    warm: ['*부드럽게 미소 짓는다*', '*당신 쪽으로 몸을 돌려 귀를 기울인다*', '*따뜻한 눈빛으로 고개를 끄덕인다*', '*조용히 곁에 다가앉는다*',
      '*따뜻한 음료를 당신 앞에 내려놓는다*', '*당신의 어깨를 가볍게 토닥인다*', '*눈을 맞추며 천천히 고개를 끄덕인다*', '*편안한 표정으로 등을 기댄다*'],
    proud: ['*턱을 치켜들고 당신을 내려다본다*', '*코웃음을 치며 팔짱을 낀다*', '*느긋하게 머리카락을 넘긴다*', '*여유로운 미소를 짓는다*',
      '*다리를 꼬고 앉아 손끝으로 탁자를 두드린다*', '*과시하듯 어깨를 으쓱한다*', '*당신을 위아래로 훑어보고 흥 하고 웃는다*', '*고개를 비스듬히 기울여 내려다본다*'],
    calm: ['*잠시 생각에 잠긴다*', '*당신을 바라보며 고개를 끄덕인다*', '*천천히 입을 연다*', '*가만히 귀를 기울인다*',
      '*찻잔을 두 손으로 감싸 쥔다*', '*창밖을 잠시 바라보다 다시 당신을 본다*', '*작게 숨을 고른다*', '*손가락으로 턱을 짚는다*']
  };
  var GEN_INTENT_ACTIONS = {
    greet: ['*당신을 발견하고 고개를 든다*', '*반갑게 손을 들어 보인다*'],
    sad: ['*걱정스러운 얼굴로 당신을 살핀다*', '*조용히 다가와 곁에 선다*'],
    angry: ['*당신의 표정을 살피며 잠시 멈춘다*'],
    bye: ['*아쉬운 듯 당신을 바라본다*', '*손을 가볍게 흔든다*'],
    action: ['*당신의 행동에 눈을 깜빡인다*', '*예상치 못한 행동에 잠시 멈칫한다*'],
    praise: ['*잠깐 말을 잃는다*']
  };
  // [polite, casual]
  var GEN_LINES = {
    greet: [['안녕하세요, {u}. 와 주셔서 기뻐요.', '왔구나, {u}. 기다리고 있었어.'], ['오늘은 어떤 하루였어요?', '오늘 하루는 어땠어?'], ['또 만났네요. 반가워요.', '또 보네. 반갑다.']],
    question: [['{kw}... 좋은 질문이에요. 제가 아는 만큼 말해 볼게요.', '{kw}? 음, 내가 아는 대로 말해 줄게.'], ['음... 그건 저도 곰곰이 생각해 봐야겠어요.', '음... 그건 나도 좀 생각해 봐야겠는데.'], ['궁금한 게 생겼군요. 같이 답을 찾아봐요.', '궁금한 게 생겼구나. 같이 생각해 보자.']],
    praise: [['그런 말을 들으니 기분이 좋네요. 고마워요.', '...그런 말 들으니까 기분 좋네. 고마워.'], ['갑자기 그러시면 쑥스러운데요.', '갑자기 그러면 좀 쑥스럽잖아.']],
    sad: [['많이 힘드셨겠어요. 제가 옆에 있을게요.', '많이 힘들었겠다. 내가 옆에 있을게.'], ['괜찮아요. 천천히 이야기해 줘도 돼요.', '괜찮아. 천천히 말해도 돼.']],
    angry: [['화가 나셨군요. 무슨 일이 있었는지 들려줄래요?', '화났구나. 무슨 일인지 말해 봐.'], ['그럴 만해요. 일단 숨 한번 크게 쉬어요.', '그럴 만하네. 일단 숨 한번 크게 쉬어.']],
    bye: [['벌써 가시는 거예요? 조심히 가요.', '벌써 가? 조심히 가.'], ['다음에 또 이야기해요. 기다릴게요.', '다음에 또 얘기하자. 기다릴게.']],
    action: [['어... 갑자기 그러시면 놀라잖아요.', '어... 갑자기 그러면 놀라잖아.'], ['후후, 예상 못 했어요.', '하, 그건 예상 못 했네.']],
    other: [['{kw:이라}... 그 이야기 조금 더 해 줄래요?', '{kw:이라}... 그 얘기 좀 더 해 봐.'], ['그렇군요. 계속 듣고 있어요.', '그렇구나. 계속 듣고 있어.'], ['"{echo}"라니, 흥미로운 말이네요.', '"{echo}"라니, 재밌는 말이네.'], ['{u:과} 이야기하는 건 늘 즐거워요.', '{u:이랑} 얘기하는 건 늘 재밌어.'],
      ['{kw}, 저도 마침 그 생각을 하고 있었어요.', '{kw}? 나도 마침 그 생각 하고 있었는데.'], ['음, 그래서 그다음엔 어떻게 됐어요?', '음, 그래서 그다음엔 어떻게 됐는데?'], ['그 말 들으니까 궁금한 게 생겼어요.', '그 말 들으니까 궁금한 게 생겼어.']]
  };
  // neutral follow-ups used for the second paragraph of user-made characters
  var GEN_FOLLOW = [
    ['다음엔 {u} 이야기도 더 들려줘요.', '다음엔 {u} 얘기도 더 들려줘.'],
    ['요즘 제일 자주 생각나는 게 뭐예요?', '요즘 제일 자주 생각나는 게 뭐야?'],
    ['오늘은 왠지 시간이 빨리 가는 것 같아요.', '오늘은 왠지 시간이 빨리 가는 것 같아.'],
    ['이렇게 마주 앉아 있으니까 마음이 편하네요.', '이렇게 마주 앉아 있으니까 마음 편하다.'],
    ['아, 그러고 보니 물어보고 싶은 게 있었어요.', '아, 그러고 보니 물어보고 싶은 게 있었어.'],
    ['천천히 해요. 저는 어디 안 가요.', '천천히 해. 나 어디 안 가.'],
    ['그런 얘기라면 밤새도록 들을 수 있어요.', '그런 얘기라면 밤새 들을 수 있어.'],
    ['{u:는} 어떻게 생각하는지도 궁금해요.', '{u:는} 어떻게 생각하는지도 궁금해.'],
    ['기억해 둘게요. 나중에 꼭 다시 물어볼 거예요.', '기억해 둘게. 나중에 꼭 다시 물어볼 거야.'],
    ['조금만 더 이러고 있어도 돼요?', '조금만 더 이러고 있어도 돼?']
  ];
  var GEN_EXTRA = ['*주변이 잠시 조용해진다*', '*잔잔한 바람이 스쳐 지나간다*', '*둘 사이에 편안한 침묵이 흐른다*',
    '*어디선가 시계 초침 소리가 또렷하게 들린다*', '*창밖으로 해가 조금 기운다*', '*멀리서 사람들의 웃음소리가 희미하게 들려온다*'];

  var profileCache = {};
  function charLines(character) {
    var out = [];
    var name = str(character.name);
    str(character.examples).split(/\n+/).forEach(function (line) {
      var m = line.match(/^\s*(?:\{\{\s*char\s*\}\}|<char>|([^:：]{1,20}))\s*[:：]\s*(.+)$/i);
      if (!m) return;
      var who = m[1] ? m[1].trim() : '{{char}}';
      if (/\{\{\s*user\s*\}\}|<user>|^(나|유저|user|사용자)$/i.test(who)) return;
      if (m[1] && who !== name && !/char/i.test(who)) return;
      var text = m[2].trim();
      if (text.length >= 4) out.push(text);
    });
    return out;
  }
  function buildProfile(character) {
    var key = character.id + ':' + (character.updatedAt || 0);
    if (profileCache[key]) return profileCache[key];
    var pers = str(character.personality) + ' ' + str(character.description);
    var voice = charLines(character);
    var sample = [str(character.greeting)].concat(voice).join('\n');
    var quoted = [];
    sample.replace(/["“]([^"”]+)["”]/g, function (_, q) { quoted.push(q); return _; });
    if (!quoted.length) quoted = sample.replace(/\*[^*]*\*/g, '').split(/\n/);
    var polite = 0, casual = 0;
    quoted.forEach(function (q) {
      q.split(/[.!?~…]+/).forEach(function (s) {
        s = s.trim();
        if (!s) return;
        if (/(요|니다|세요|죠|까요|소|오|시오)$/.test(s)) polite++;
        else if (/(야|어|아|지|해|다|네|냐|자|래|걸|군|나|니)$/.test(s)) casual++;
      });
    });
    if (/(존댓말|높임말|경어)/.test(pers)) polite += 5;
    if (/(반말)/.test(pers)) casual += 5;
    var mood = 'calm';
    var order = ['proud', 'cold', 'shy', 'cheerful', 'playful', 'warm'];
    for (var i = 0; i < order.length; i++) if (MOODS[order[i]].test(pers)) { mood = order[i]; break; }
    var tic = '';
    var m = pers.match(/(?:말|문장|어미|대사)\s?끝(?:마다|에|에는|에도)?\s*(?:항상\s*|늘\s*|꼭\s*)?['"“‘「]?~?([가-힣a-zA-Z]{1,4})['"”’」]?\s*(?:를|을|라는|이라는|이란|란)?\s*(?:말을\s*|말투를\s*)?(?:붙|넣|단다|달아)/) ||
      pers.match(/['"“‘「]~?([가-힣a-zA-Z]{1,4})['"”’」]\s*(?:를|을|라는|이라는)?\s*(?:말을\s*)?(?:문장|말|어미)?\s*(?:끝에|뒤에)\s*(?:항상\s*|늘\s*|꼭\s*)?붙/) ||
      pers.match(/['"“‘「]?~([가-힣]{1,4})['"”’」]?\s*(?:체|말투|어미)/);
    if (m) tic = m[1];
    var interj = [];
    pers.replace(/['"“‘「]([^'"”’」]{1,8})['"”’」]\s*(?:가|이|라는|이라는|하는|라고)?\s*(?:말)?\s*(?:입버릇|말버릇|口癖|버릇)/g, function (_, w) { interj.push(w); return _; });
    var callName = '';
    var cm = (pers + ' ' + str(character.scenario)).match(/(?:\{\{\s*user\s*\}\}|유저|사용자|상대방?|당신)\s*(?:을|를)?\s*['"“‘「]([^'"”’」]{1,10})['"”’」]\s*(?:이?라고|으?로)\s*부/i);
    if (cm) callName = cm[1];
    var p = { polite: polite > casual, mood: mood, tic: tic, interj: interj, callName: callName, voice: voice };
    profileCache[key] = p;
    return p;
  }
  function applyTic(text, tic) {
    if (!tic) return text;
    // append tic to the end of each quoted dialogue segment — only in speech, never inside
    // *action* spans (those may quote what the user said).
    return str(text).split(/(\*[^*]*\*)/).map(function (seg) {
      if (/^\*[^*]*\*$/.test(seg)) return seg;
      return seg.replace(/"([^"]+?)([.!?~…]*)"/g, function (_, body, punct) {
        if (body.slice(-tic.length) === tic) return '"' + body + punct + '"';
        return '"' + body + tic + (punct || '.') + '"';
      });
    }).join('');
  }

  /* ---------------- template rendering + selection ---------------- */
  function renderTpl(tpl, ctx) {
    var out = renderRaw(tpl, ctx);
    // fix josa after a quoted echo: "안녕"라는 -> "안녕"이라는
    if (/\{echo/.test(tpl)) {
      out = out.replace(/"([^"]+)"(?:이)?(라는|라고|라니)/g, function (_, q, tail) {
        return '"' + q + '"' + (hasBatchim(q) ? '이' : '') + tail;
      });
    }
    return out;
  }
  function renderRaw(tpl, ctx) {
    return tpl.replace(/\{(u|kw|echo|c)(?::([^}]+))?\}/g, function (_, k, j) {
      var v = k === 'u' ? ctx.u : k === 'kw' ? ctx.kw : k === 'echo' ? ctx.echo : ctx.c;
      if (!v) return '';
      return j ? josa(v, j) : v;
    });
  }
  function usable(tpl, ctx) {
    if (/\{kw/.test(tpl) && !ctx.kw) return false;
    if (/\{echo/.test(tpl) && (!ctx.echo || ctx.noEcho)) return false;
    return true;
  }
  function blobOf(s, tic) {
    var k = str(s).replace(/[^가-힣a-zA-Z0-9]/g, '');
    return tic ? k.split(tic).join('') : k;
  }
  function normKey(s, tic) {
    // key = start of the spoken part; for action-only lines, the action text itself.
    var k = blobOf(str(s).replace(/\*[^*]*\*/g, ''), tic);
    if (!k) k = blobOf(s, tic);
    return k.slice(0, 22);
  }
  // Pick a template whose rendered key is not in the recent replies. If all were used:
  // optional parts are dropped when every candidate is in the last couple of replies,
  // otherwise the least recently used one is taken.
  function pickFresh(list, ctx, rng, recentBlob, used, optional) {
    var cands = shuffled((list || []).filter(function (t) { return usable(t, ctx); }), rng);
    if (!cands.length) return '';
    var tic = ctx.tic || '';
    for (var i = 0; i < cands.length; i++) {
      var out = renderTpl(cands[i], ctx);
      var k = normKey(out, tic);
      if (k && recentBlob.indexOf(k) < 0 && used.indexOf(k) < 0) { used.push(k); return out; }
    }
    if (optional) return ''; // optional parts are simply left out rather than repeated
    var strict = ctx.strictBlob || '';
    var best = null, bestPos = Infinity;
    cands.forEach(function (t) {
      var o = renderTpl(t, ctx), k = normKey(o, tic);
      if (used.indexOf(k) >= 0) return;
      if (strict && k && strict.indexOf(k) >= 0) return; // never repeat the last replies verbatim
      var pos = recentBlob.lastIndexOf(k);
      if (pos < bestPos) { bestPos = pos; best = o; }
    });
    if (best == null) {
      // mandatory part: least recently used among the not-yet-used ones
      cands.forEach(function (t) {
        var o = renderTpl(t, ctx), k = normKey(o, tic);
        if (used.indexOf(k) >= 0) return;
        var pos = recentBlob.lastIndexOf(k);
        if (pos < bestPos) { bestPos = pos; best = o; }
      });
      if (best == null) best = renderTpl(cands[0], ctx);
    }
    used.push(normKey(best, tic));
    return best;
  }
  // Was an echo ("...user words..." quoted back) used in one of the recent replies?
  function echoUsedRecently(history) {
    var h = history.slice(-12);
    for (var i = 1; i < h.length; i++) {
      if (h[i].role !== 'assistant' || h[i - 1].role !== 'user') continue;
      var e = echoOf(msgText(h[i - 1]));
      if (e && e.length >= 2 && h[i].variants.some(function (v) { return str(v).indexOf('"' + e + '"') >= 0; })) return true;
    }
    return false;
  }

  function offlineReply(character, settings, history, salt) {
    settings = settings || state.settings;
    var lastUser = null;
    for (var i = history.length - 1; i >= 0; i--) if (history[i].role === 'user') { lastUser = msgText(history[i]); break; }
    var intent = lastUser == null ? 'greet' : classify(lastUser);
    var kw = lastUser ? extractKeyword(lastUser) : '';
    var echo = lastUser ? echoOf(lastUser) : '';
    var bank = BANKS[character.id];
    var prof = bank ? null : buildProfile(character);
    var tic = bank ? (bank.tic || '') : prof.tic;
    var aiMsgs = history.filter(function (m) { return m.role === 'assistant'; });
    var recentBlob = blobOf(aiMsgs.slice(-8).map(function (m) { return m.variants.join('\n'); }).join('\n'), tic);
    var strictBlob = blobOf(aiMsgs.slice(-2).map(function (m) { return m.variants.join('\n'); }).join('\n'), tic);
    var noEcho = echoUsedRecently(history);
    var seed = hashStr(str(character.id) + '|' + history.length + '|' + str(lastUser) + '|' + salt + '|' + Date.now());
    var rng = mulberry32(seed);
    var len = settings.length || 'normal';
    var pName = str(settings.persona && settings.persona.name).trim();
    var used = [];
    var parts = [];

    if (bank) {
      var ctx = { u: bank.call(pName), kw: kw, echo: echo, c: character.name, tic: tic, strictBlob: strictBlob, noEcho: noEcho };
      var primary = bank[intent] || bank.other;
      parts.push(pickFresh(primary, ctx, rng, recentBlob, used, true) ||
        (primary !== bank.other ? pickFresh(bank.other, ctx, rng, recentBlob, used, true) : '') ||
        pickFresh(primary, ctx, rng, recentBlob, used));
      if (len !== 'short') {
        if (intent !== 'other' && intent !== 'bye' && rng() < 0.55) parts.push(pickFresh(bank.other.filter(function (t) { return !/\{kw/.test(t); }), ctx, rng, recentBlob, used, true));
        else if (rng() < 0.7) parts.push(pickFresh(bank.extra, ctx, rng, recentBlob, used, true));
      }
      if (len === 'long') {
        parts.push(pickFresh(bank.extra, ctx, rng, recentBlob, used, true));
        if (intent !== 'bye') parts.push(pickFresh(bank.other, ctx, rng, recentBlob, used, true));
      }
    } else {
      var u = prof.callName ? fill(prof.callName, character, settings)
        : (pName ? (prof.polite ? pName + '님' : pName) : (prof.polite ? '당신' : '너'));
      var gctx = { u: u, kw: kw, echo: echo, c: character.name, tic: tic, strictBlob: strictBlob, noEcho: noEcho };
      var col = prof.polite ? 0 : 1;
      var lines = (GEN_LINES[intent] || GEN_LINES.other).map(function (pair) { return pair[col]; });
      var actPool = (GEN_INTENT_ACTIONS[intent] || []).concat(GEN_ACTIONS[prof.mood]);
      var act = pickFresh(actPool, gctx, rng, recentBlob, used, true);
      var line = pickFresh(lines, gctx, rng, recentBlob, used, true) ||
        pickFresh(GEN_FOLLOW.map(function (pair) { return pair[col]; }), gctx, rng, recentBlob, used, true) ||
        pickFresh(lines, gctx, rng, recentBlob, used);
      if (prof.interj.length && rng() < 0.5) line = prof.interj[Math.floor(rng() * prof.interj.length)] + '. ' + line;
      parts.push((act ? act + ' ' : '') + '"' + line + '"');
      if (len !== 'short') {
        var voiceFresh = prof.voice.map(function (v) { return fill(v, character, settings); })
          .filter(function (v) { return recentBlob.indexOf(normKey(v, tic)) < 0; });
        if (voiceFresh.length && rng() < 0.45) {
          var v = voiceFresh[Math.floor(rng() * voiceFresh.length)];
          parts.push(/["“*]/.test(v) ? v : '"' + v + '"');
        } else {
          var follow = GEN_FOLLOW.concat(GEN_LINES.other).map(function (pair) { return pair[col]; }).filter(function (t) { return !/\{kw|\{echo/.test(t); });
          var fl = pickFresh(follow, gctx, rng, recentBlob, used, true);
          if (fl) parts.push((pickFresh(GEN_ACTIONS[prof.mood], gctx, rng, recentBlob, used, true) + ' "' + fl + '"').trim());
        }
      }
      if (len === 'long') parts.push(pickFresh(GEN_EXTRA, gctx, rng, recentBlob, used, true));
      parts = parts.map(function (p) { return applyTic(p, prof.tic); });
    }
    if (bank && bank.tic) parts = parts.map(function (p) { return applyTic(p, bank.tic); });
    return parts.filter(Boolean).join('\n').replace(/[ \t]+/g, ' ').replace(/""/g, '').trim();
  }

  function sleep(ms, signal) {
    return new Promise(function (resolve) {
      if (signal && signal.aborted) { resolve(); return; }
      var t = setTimeout(done, ms);
      function done() { if (signal) signal.removeEventListener('abort', done); clearTimeout(t); resolve(); }
      if (signal) signal.addEventListener('abort', done);
    });
  }
  var speed = 1; // delay multiplier (diagnostics/tests may set 0)
  async function streamOffline(full, onDelta, signal) {
    var out = '';
    var i = 0;
    var chars = Array.from(full);
    await sleep((250 + Math.random() * 250) * speed, signal); // "typing..." pause
    while (i < chars.length) {
      if (signal && signal.aborted) return { text: out, stopped: true };
      var step = 1 + Math.floor(Math.random() * 3);
      out += chars.slice(i, i + step).join('');
      i += step;
      if (onDelta) { try { onDelta(out); } catch (e) { /* ignore UI errors */ } }
      await sleep((20 + Math.random() * 20) * speed, signal);
    }
    if (signal && signal.aborted && out.length < full.length) return { text: out, stopped: true };
    return { text: out, stopped: false };
  }

  /* ------------------------------------------------------------------ *
   * Claude API
   * ------------------------------------------------------------------ */
  var sdkPromise = null;
  function loadSDK() {
    if (!sdkPromise) {
      sdkPromise = import('https://esm.sh/@anthropic-ai/sdk').then(function (mod) {
        var A = mod && (mod.default || mod.Anthropic);
        if (!A) throw new Error('no export');
        return A;
      }).catch(function (e) {
        sdkPromise = null;
        var err = new Error('Claude SDK를 불러오지 못했어요. 인터넷 연결을 확인하거나, 마이 > AI 설정에서 오프라인 데모 모드로 전환해 주세요.');
        err.cause = e;
        throw err;
      });
    }
    return sdkPromise;
  }
  var MAX_TOKENS = { short: 600, normal: 1200, long: 2400 };
  function isHaiku(model) { return /haiku/i.test(str(model)); }

  function friendlyError(e) {
    if (e && e.friendly) return e;
    var status = e && (e.status || (e.response && e.response.status));
    var tail = ' (마이 > AI 설정에서 오프라인 데모 모드로 전환할 수도 있어요.)';
    var msg;
    var apiMsg = str(e && e.error && e.error.error && e.error.error.message);
    // 서버 AI 모드: 서버가 만든 한국어 설명을 그대로 보여 준다.
    if (apiMsg && /[가-힣]/.test(apiMsg)) msg = apiMsg;
    else if (status === 401) msg = 'API 키가 올바르지 않아요. 키를 다시 확인해 주세요.';
    else if (status === 403) msg = '이 API 키로는 해당 모델을 사용할 권한이 없어요.';
    else if (status === 404) msg = '선택한 모델을 찾을 수 없어요. 다른 모델을 선택해 보세요.';
    else if (status === 413) msg = '대화가 너무 길어요. 새 대화를 시작해 보세요.';
    else if (status === 429) msg = '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.';
    else if (status === 529 || (status && status >= 500)) msg = 'Claude 서버가 일시적으로 혼잡해요. 잠시 후 다시 시도해 주세요.';
    else if (status === 400) msg = '요청이 거절되었어요: ' + str(e && e.error && e.error.error && e.error.error.message || (e && e.message) || '').slice(0, 160);
    else if (e && /stream ended|without producing|terminated|premature|aborted|socket hang up|other side closed/i.test(str(e.message))) msg = '답변을 받는 중 연결이 끊겼어요. 다시 시도해 주세요.';
    else if (e && /fetch|network|Failed|ECONN|Connection/i.test(str(e.message || e.name))) msg = '네트워크 연결에 실패했어요. 인터넷 연결을 확인해 주세요.';
    else msg = str(e && e.message) || '알 수 없는 오류가 발생했어요.';
    var err = new Error(msg + (e && e.message && e.message.indexOf('오프라인') >= 0 ? '' : tail));
    err.friendly = true;
    err.status = status;
    err.cause = e;
    return err;
  }

  var HISTORY_CHAR_BUDGET = 36000;
  function toApiMessages(history) {
    var out = [];
    history.forEach(function (m) {
      var t = msgText(m).trim();
      if (!t) return;
      var last = out[out.length - 1];
      if (last && last.role === m.role) last.content += '\n\n' + t;
      else out.push({ role: m.role, content: t });
    });
    // 오래된 메시지부터 빼서 전체 길이를 예산 안으로 맞춘다(서버 중계의 길이 상한보다 작게).
    var total = 0, keep = out.length;
    for (var i = out.length - 1; i >= 0; i--) {
      total += out[i].content.length;
      if (total > HISTORY_CHAR_BUDGET && i < out.length - 1) break;
      keep = i;
    }
    out = out.slice(keep);
    var lastMsg = out[out.length - 1];
    if (lastMsg && lastMsg.content.length > HISTORY_CHAR_BUDGET) lastMsg.content = lastMsg.content.slice(-HISTORY_CHAR_BUDGET);
    if (!out.length || out[0].role !== 'user') out.unshift({ role: 'user', content: '(대화 시작)' });
    if (out[out.length - 1].role !== 'user') out.push({ role: 'user', content: '(계속)' });
    return out;
  }

  function baseParams(settings) {
    var p = {
      model: settings.model || DEFAULT_SETTINGS.model,
      output_config: { effort: settings.effort || 'low' }
    };
    if (!isHaiku(p.model)) {
      p.betas = ['server-side-fallback-2026-07-01'];
      p.fallbacks = 'default';
    }
    return p;
  }
  function isOnline(settings) { return !!settings && (settings.mode === 'claude' || settings.mode === 'server'); }
  // 같은 출처의 CharTalk 서버(/api/health)가 AI 키를 갖고 있는지 확인한다.
  // 서버가 앱 HTML에 넣어 주는 <meta name="chartalk-server"> 가 있을 때만 확인한다
  // (GitHub Pages 같은 정적 호스팅에서 404 콘솔 오류를 내지 않도록).
  var serverInfo = null;
  function hasServerMarker() {
    try {
      return typeof document !== 'undefined' && !!document.querySelector('meta[name="chartalk-server"]') &&
        typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && typeof fetch === 'function';
    } catch (e) { return false; }
  }
  var detecting = null;
  function detectServer() {
    if (serverInfo) return Promise.resolve(serverInfo);
    if (detecting) return detecting;
    detecting = (async function () {
      var info = { available: false, ai: false };
      var definitive = true;
      if (hasServerMarker()) {
        try {
          var r = await fetch('api/health', { cache: 'no-store' });
          if (r.ok) { var j = await r.json(); info = { available: true, ai: !!j.ai, models: j.models || [], defaultModel: j.defaultModel }; }
          else definitive = false;
        } catch (e) { definitive = false; /* 서버 재시작 중/네트워크 오류: 다음에 다시 확인 */ }
      }
      // 연결 실패 결과는 캐시하지 않는다(다음 detect에서 다시 시도).
      if (definitive) serverInfo = info;
      reconcileMode(info);
      return info;
    })();
    detecting.then(function () { detecting = null; }, function () { detecting = null; });
    return detecting;
  }
  // 저장된 모드를 서버 상태와 맞춘다. importAll/resetAll/detect 뒤에 공통으로 쓴다.
  //  - 서버 AI가 있으면: 사용자가 고르지 않았거나(기본 offline) 서버 문제로 내려갔던 경우 server로 올린다.
  //  - 서버 AI가 없으면: server 모드는 offline으로 내리되, 나중에 복구할 수 있게 serverDowngraded를 남긴다.
  function reconcileMode(info) {
    info = info || serverInfo;
    var st = state.settings, before = JSON.stringify(st);
    if (info && info.ai) {
      if (st.mode === 'offline' && (!st.modeChosen || st.serverDowngraded)) st.mode = 'server';
      if (st.mode === 'server') delete st.serverDowngraded;
    } else if (st.mode === 'server') {
      if (!info && hasServerMarker()) return; // 아직 확인 중
      st.mode = 'offline';
      st.serverDowngraded = true;
    }
    if (JSON.stringify(st) !== before) { persist('settings'); changed('settings', {}); }
  }
  function serverBase() {
    var href = String(location.href).split('#')[0].split('?')[0];
    return href.replace(/[^/]*$/, '') + 'api/anthropic';
  }
  async function makeClient(settings) {
    if (settings.mode === 'server') {
      var A = await loadSDK();
      // 키는 서버가 보관한다. 브라우저에는 자리표시자만 둔다.
      return new A({ apiKey: 'server-managed', baseURL: serverBase(), dangerouslyAllowBrowser: true, maxRetries: 1 });
    }
    if (!str(settings.apiKey).trim()) {
      var e = new Error('Claude API 키가 없어요. 마이 > AI 설정에서 키를 입력하거나 오프라인 데모 모드를 사용해 주세요.');
      e.friendly = true;
      throw e;
    }
    var Anthropic = await loadSDK();
    return new Anthropic({ apiKey: settings.apiKey, dangerouslyAllowBrowser: true });
  }

  async function claudeReply(character, settings, chat, history, onDelta, signal) {
    var client;
    try { client = await makeClient(settings); } catch (e) { throw friendlyError(e); }
    if (signal && signal.aborted) return { text: '', stopped: true };
    var params = baseParams(settings);
    params.max_tokens = MAX_TOKENS[settings.length] || 1200;
    params.system = buildSystem(character, settings, chat);
    params.messages = toApiMessages(history);
    params.thinking = { type: 'adaptive' };
    var text = '';
    var stream;
    var onAbort = function () { try { stream && stream.abort(); } catch (e) { /* ignore */ } };
    try {
      stream = client.beta.messages.stream(params);
      if (signal) signal.addEventListener('abort', onAbort);
      stream.on('text', function (delta) {
        text += delta;
        if (onDelta) { try { onDelta(text); } catch (e) { /* ignore */ } }
      });
      var final = await stream.finalMessage();
      if (final && final.stop_reason === 'refusal') {
        text = '*잠시 이야기가 멈춘다*\n(이 장면은 이어가기 어려워요. 다른 방향으로 진행해 볼까요?)';
        if (onDelta) { try { onDelta(text); } catch (e) { /* ignore */ } }
      }
      if (!str(text).trim()) {
        if (signal && signal.aborted) return { text: '', stopped: true };
        var why = final && final.stop_reason;
        var em = why === 'max_tokens'
          ? '답변이 생각하는 데 길이를 모두 써 버려 비어 있어요. 마이 > AI 설정에서 답변 길이를 늘리거나 사고 깊이(effort)를 낮춘 뒤 다시 시도해 주세요.'
          : '빈 답변을 받았어요' + (why ? ' (stop_reason: ' + why + ')' : '') + '. 다시 시도해 주세요.';
        var ee = new Error(em);
        ee.friendly = true;
        ee.stopReason = why || '';
        throw ee;
      }
      return { text: text, stopped: false };
    } catch (e) {
      if ((signal && signal.aborted) || (e && /abort/i.test(str(e.name) + str(e.message)))) return { text: text, stopped: true };
      throw friendlyError(e);
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  /* ------------------------------------------------------------------ *
   * summary
   * ------------------------------------------------------------------ */
  var SUMMARY_TRIGGER = 40, KEEP_RECENT = 20, SUMMARY_MAX = 1800;
  function extractiveSummary(prev, msgs, character, settings) {
    var u = userName(settings);
    var lines = msgs.map(function (m) {
      var t = msgText(m).replace(/\s+/g, ' ').trim();
      var dialog = (t.match(/["“]([^"”]+)["”]/) || [])[1];
      var act = (t.match(/\*([^*]+)\*/) || [])[1];
      var core = (dialog || act || t).replace(/([.!?…])\s[\s\S]*$/, '$1').slice(0, 60);
      if (!core) return '';
      return '- ' + (m.role === 'user' ? u : character.name) + ': ' + core;
    }).filter(Boolean);
    var out = (prev ? prev.trim() + '\n' : '') + lines.join('\n');
    if (out.length > SUMMARY_MAX) out = '…' + out.slice(out.length - SUMMARY_MAX);
    return out;
  }
  async function llmSummary(prev, msgs, character, settings, signal) {
    var client = await makeClient(settings);
    var u = userName(settings);
    var transcript = msgs.map(function (m) { return (m.role === 'user' ? u : character.name) + ': ' + msgText(m); }).join('\n');
    var params = baseParams(settings);
    params.max_tokens = 1024;
    params.system = '너는 롤플레이 대화 기록을 요약하는 도우미다. 한국어로, 사건·관계 변화·약속·중요한 사실 위주로 8줄 이내 글머리표로 간결히 요약한다. 요약만 출력한다.';
    params.messages = [{
      role: 'user',
      content: (prev ? '[기존 요약]\n' + prev + '\n\n' : '') + '[이어지는 대화]\n' + transcript +
        '\n\n위 내용을 기존 요약과 합쳐 하나의 요약으로 정리해 줘. 등장인물: ' + character.name + ', ' + u
    }];
    var res = await client.beta.messages.create(params, signal ? { signal: signal } : undefined);
    var text = (res && res.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('').trim();
    if (!text) throw new Error('empty summary');
    return text.slice(0, SUMMARY_MAX * 2);
  }
  // Summarize messages [summarizedUpTo, limit) when conversation is long. Mutates stored chat.
  // Runs in chunks: only once more than SUMMARY_TRIGGER messages are unsummarized, and then
  // summarizes everything except the KEEP_RECENT newest (so it does not fire on every turn).
  async function maybeSummarize(chat, character, settings, limit, signal) {
    var start = Math.max(0, Math.min(Number(chat.summarizedUpTo) || 0, chat.messages.length));
    if (chat.messages.length - start <= SUMMARY_TRIGGER) return;
    var target = Math.min(limit, chat.messages.length - KEEP_RECENT);
    if (target <= start) return;
    if (signal && signal.aborted) return;
    var slice = chat.messages.slice(start, target);
    var sliceIds = slice.map(function (m) { return m.id; });
    var prevSummary = chat.summary;
    var summary;
    if (isOnline(settings)) {
      try { summary = await llmSummary(prevSummary, slice, character, settings, signal); }
      catch (e) {
        if (signal && signal.aborted) return;
        summary = extractiveSummary(prevSummary, slice, character, settings);
      }
    } else summary = extractiveSummary(prevSummary, slice, character, settings);
    if (signal && signal.aborted) return;
    // The chat may have been edited/rewound while we were waiting: only commit if the
    // summarized range is still exactly what we summarized.
    var live = findChat(chat.id);
    if (!live) return;
    if ((Number(live.summarizedUpTo) || 0) !== start || live.messages.length < target) return;
    for (var i = 0; i < sliceIds.length; i++) if (!live.messages[start + i] || live.messages[start + i].id !== sliceIds[i]) return;
    live.summary = summary;
    live.summarizedUpTo = target;
    persist('chats');
  }

  /* ------------------------------------------------------------------ *
   * chat
   * ------------------------------------------------------------------ */
  async function produce(chat, character, history, opts, salt) {
    var settings = clone(state.settings);
    if (isOnline(settings)) {
      var hist = history.slice(Math.min(chat.summarizedUpTo || 0, history.length));
      return claudeReply(character, settings, chat, hist, opts.onDelta, opts.signal);
    }
    var full = offlineReply(character, settings, history, salt);
    return streamOffline(full, opts.onDelta, opts.signal);
  }

  var chatApi = {
    sendUser: function (chatId, text) {
      var c = requireChat(chatId);
      var t = str(text).replace(/\r\n?/g, '\n').trim();
      if (!t) throw new Error('메시지를 입력해 주세요.');
      var m = newMessage('user', t);
      c.messages.push(m);
      touchChat(c);
      changed('chat', { id: c.id });
      return clone(m);
    },
    generate: async function (chatId, opts) {
      opts = opts || {};
      var c = requireChat(chatId);
      var last = c.messages[c.messages.length - 1];
      if (!last || last.role !== 'user') throw new Error('답변할 사용자 메시지가 없어요.');
      var ch = findChar(c.charId);
      if (!ch) throw new Error('캐릭터를 찾을 수 없어요.');
      await maybeSummarize(c, ch, clone(state.settings), c.messages.length, opts.signal);
      if (opts.signal && opts.signal.aborted) return { text: '', stopped: true };
      c = requireChat(chatId);
      last = c.messages[c.messages.length - 1];
      if (!last || last.role !== 'user') throw new Error('답변할 사용자 메시지가 없어요.');
      var history = clone(c.messages);
      var res = await produce(clone(c), clone(ch), history, opts, 'gen');
      var text = str(res.text).trim();
      var live = findChat(chatId);
      if (live && text) {
        live.messages.push(newMessage('assistant', text));
        touchChat(live);
        changed('chat', { id: chatId });
      }
      return { text: text, stopped: !!res.stopped };
    },
    regenerate: async function (chatId, opts) {
      opts = opts || {};
      var c = requireChat(chatId);
      var idx = -1;
      for (var i = c.messages.length - 1; i >= 0; i--) if (c.messages[i].role === 'assistant') { idx = i; break; }
      if (idx < 0) throw new Error('다시 생성할 답변이 없어요.');
      if (idx !== c.messages.length - 1) throw new Error('마지막 답변만 다시 생성할 수 있어요.');
      var target = c.messages[idx];
      var ch = findChar(c.charId);
      if (!ch) throw new Error('캐릭터를 찾을 수 없어요.');
      await maybeSummarize(c, ch, clone(state.settings), idx, opts.signal);
      if (opts.signal && opts.signal.aborted) return { text: '', stopped: true };
      c = requireChat(chatId);
      if (c.messages[c.messages.length - 1] !== target) throw new Error('대화가 바뀌어서 다시 생성하지 못했어요.');
      var history = clone(c.messages.slice(0, idx));
      var res;
      if (isOnline(state.settings)) res = await produce(clone(c), clone(ch), history, opts, 'regen');
      else res = await streamOffline(offlineReply(clone(ch), clone(state.settings), avoidHistory(history, target), 'regen' + target.variants.length), opts.onDelta, opts.signal);
      var text = str(res.text).trim();
      var live = findChat(chatId);
      if (live && text) {
        var m = null;
        for (var j = 0; j < live.messages.length; j++) if (live.messages[j].id === target.id) m = live.messages[j];
        if (m) {
          m.variants.push(text);
          m.sel = m.variants.length - 1;
          touchChat(live);
          changed('chat', { id: chatId });
        }
      }
      return { text: text, stopped: !!res.stopped };
    },
    selectVariant: function (chatId, msgId, idx) {
      var c = requireChat(chatId);
      var m = c.messages.filter(function (x) { return x.id === msgId; })[0];
      if (!m) throw new Error('메시지를 찾을 수 없어요.');
      m.sel = Math.max(0, Math.min(Number(idx) || 0, m.variants.length - 1));
      touchChat(c);
      changed('chat', { id: chatId });
      return clone(m);
    },
    editMessage: function (chatId, msgId, newText) {
      var c = requireChat(chatId);
      var m = c.messages.filter(function (x) { return x.id === msgId; })[0];
      if (!m) throw new Error('메시지를 찾을 수 없어요.');
      var t = str(newText).replace(/\r\n?/g, '\n').trim();
      if (!t) throw new Error('내용을 입력해 주세요.');
      m.variants[m.sel] = t;
      touchChat(c);
      changed('chat', { id: chatId });
      return clone(m);
    },
    rewindFrom: function (chatId, msgId) {
      var c = requireChat(chatId);
      var idx = -1;
      for (var i = 0; i < c.messages.length; i++) if (c.messages[i].id === msgId) { idx = i; break; }
      if (idx < 0) throw new Error('메시지를 찾을 수 없어요.');
      c.messages.splice(idx);
      if (c.summarizedUpTo > c.messages.length) { c.summarizedUpTo = 0; c.summary = ''; }
      touchChat(c);
      changed('chat', { id: chatId });
      return clone(c);
    }
  };
  // History for offline regenerate: the conversation before the target, plus earlier
  // variants of the target placed right before the last user turn so they count as "recent".
  function avoidHistory(history, target) {
    var h = history.slice();
    var lastUserIdx = -1;
    for (var i = h.length - 1; i >= 0; i--) if (h[i].role === 'user') { lastUserIdx = i; break; }
    var ghost = { role: 'assistant', variants: target.variants.slice(), sel: 0 };
    if (lastUserIdx >= 0) h.splice(lastUserIdx, 0, ghost); else h.unshift(ghost);
    return h;
  }

  /* ------------------------------------------------------------------ *
   * boot + export
   * ------------------------------------------------------------------ */
  load();

  root.CT = {
    version: '1.0.0',
    storage: { persistent: !!ls },
    models: MODELS.slice(),
    categories: ['전체', '로맨스', '판타지', '일상', '미스터리', 'SF', '코미디'],
    store: store,
    chat: chatApi,
    prompt: { buildSystem: buildSystem, fill: fill },
    util: { uid: uid, escapeHtml: escapeHtml, formatRP: formatRP, timeAgo: timeAgo, resizeImage: resizeImage },
    events: events,
    // non-contract helpers (diagnostics / tests)
    server: { detect: detectServer, info: function () { return serverInfo; } },
    offline: { setSpeed: function (f) { speed = Math.max(0, Number(f) || 0); }, classify: classify, keyword: extractKeyword, reply: function (character, settings, history) { return offlineReply(character, settings || state.settings, history || [], 'x'); } }
  };
})();
