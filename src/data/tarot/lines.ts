/**
 * 아르카 화면의 고정 문구. 노션 원문은 출처를 적었고, 노션에 없어 앱이 정한 문구는 (임시)로 표시했다 → 기획 확인 목록.
 */
/** 노션 5.2 screen_context.greeting · 7.3: 앞의 두 문장은 누구에게나, 세 번째는 카드부터 고르는 로그인 회원에게만 */
export const ARCA_GREETING = ['마침 오셨네요.', '당신이 곧 올거라고 카드가 말해줬거든요.'] as const;
export const ARCA_GREETING_MEMBER = '우선 카드부터 뽑아보시겠어요?';
/** 노션 1.1 「공개와 질문」: 질문 없이 카드부터 고른 회원에게만 */
export const ARCA_ASK = '요즘 마음에 하나 걸리는 인연이 있나요?';
/** 노션 1.1 「공개와 질문」: 상단 프로필 아래 한 줄 */
export const ARCA_SUBTITLE = '질문에 맞춰 펼치는 연애 타로';
/** 노션 1.1 「입장 안내(07-1)」 */
export const ARCA_ENTRY_NOTE = '질문은 로그인 없이 작성할 수 있어요. 질문을 보내고 카드를 뽑으려면 로그인해 주세요.';
/** 노션 7.1: AI 캐릭터·오락 목적 명시. 문장은 (임시) */
export const ARCA_ENTRY_AI = '타로마스터 아르카는 AI 캐릭터예요. 경력과 자격은 가상 설정이고, 재미로 보는 타로예요.';
/** 노션 3절의 무료분·추가 비용. 문장은 (임시) */
export const ARCA_ENTRY_PRICE = '오늘의 연애운은 매일 1장 무료 · 자유 질문은 첫 1장 무료, 이후 1장 2크레딧';
/** 노션 2.1 화면 12·14 */
export const ARCA_READING = '카드를 읽는 중이에요…';
export const ARCA_FAILED = '카드를 읽지 못했어요';
export const ARCA_RETRY = '같은 카드로 다시 읽기';
/** 미차감 안내 (임시) */
export const ARCA_FAILED_NOTE = '무료분과 크레딧은 쓰지 않았어요.';
/** 노션 2.2 「오늘은 여기까지」의 신규 회원 안내 */
export const ARCA_CLOSE_NOTE = '대화방을 삭제하면 대화가 지워져요. 보관함에 따로 저장한 결과는 보관함에서 삭제할 수 있어요.';
/** 노션 2.1 화면 16: 연락·썸·갈등·이별과 재회 예시. 문장은 (임시) */
export const ARCA_SCOPE_EXAMPLES = ['연락이 뜸해진 그 사람, 어떤 마음일까요?', '이 썸은 어디로 흘러갈까요?', '자꾸 다투는 우리, 어떤 흐름일까요?', '헤어진 사람과 다시 이어질 수 있을까요?'] as const;

/** 상품 이름 (노션 유료 상품 BM 5절 표) */
export const ARCA_PRODUCT_LABEL = { daily: '오늘의 연애운', question: '자유 질문', heart: '상대방의 속마음', contact: '연락이 올 가능성', choice: '연락할까, 기다릴까', three: '3장 리딩', five: '관계 흐름·재회', extend: '두 장 더 펼쳐보기' } as const;
/** 1장 → 3장 확장 제안 (노션 유료 상품 BM 5절의 대사) */
export const ARCA_EXTEND_LINE = '첫 카드는 지금 당신의 마음을 비추고 있어요. 두 장을 더 펼치면 연락하는 선택과 기다리는 선택을 각각 살펴볼 수 있어요.';
/** 오늘의 연애운은 질문을 받지 않는다 (노션 유료 상품 BM 5절 「질문 입력이 없는 오늘의 연애운」). 해석 요청에 넣는 주제 */
export const ARCA_DAILY_TOPIC = '오늘의 관계 조언';

/** 생일 입력 창 (노션 7.8: 서화와 같은 레이아웃, 생년월일과 양력·음력만). 제목·안내·버튼 문구는 (임시) */
export const ARCA_BIRTH = { title: '생일 알려주기', hint: '별자리를 보려고 생년월일과 양력·음력만 받아요. 태어난 시간과 성별은 묻지 않아요. 이 대화에서만 써요.', action: '알려주기', cancel: '괜찮아요', open: '생일 입력하기', decline: '괜찮아요', declined: '괜찮아요. 카드만으로 읽어 주세요.' } as const;
/** 노션 2.2 「이 고민으로 상담하기」「상담사 추천」 */
export const ARCA_COUNSEL = { open: '이 고민으로 상담하기', primary: '소영과 보낼 말 정하기', others: '다른 캐릭터와 대화하기', recommended: 'soeun' } as const;
/** 서화로 이어가기 버튼과 기본 초안 (임시) */
export const ARCA_COMPAT = { open: '서화에게 이어서 물어보기', send: '서화에게 보내기', draft: '그 사람과의 궁합이 궁금해요.' } as const;

/** 추가 카드에 다시 쓰는 고민의 한도 (노션 아르카 7.6: 주제·관계·최근 상황·질문만 총 300자 이내, 오래된 상황부터 줄인다) */
export const ARCA_COMPACT_MAX = 300;
export function compactParts(parts: readonly string[], max = ARCA_COMPACT_MAX): string[] {
  const out = parts.map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const size = () => out.reduce((n, p) => n + p.length, 0);
  // 가장 최근 문장(지금의 질문)은 남기고 오래된 것부터 뺀다
  while (out.length > 1 && size() > max) out.shift();
  if (out.length === 1 && out[0].length > max) out[0] = out[0].slice(-max);
  return out;
}
