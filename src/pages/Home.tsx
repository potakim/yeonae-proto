import { useEffect, useRef, useState } from 'react';
import type { HubCharacter } from '../App';
import { CHARACTERS, SECTIONS, byId, hubOf, nameOf, visibleFor, type Character } from '../data/characters';
import { todaysConcerns } from '../data/concerns';
import { isOn } from '../lib/flags';
import { searchHome } from '../lib/home-search';
import CharacterRow, { Avatar } from '../components/CharacterRow';
import ConcernSheet from '../components/ConcernSheet';
import { Icon, type IconName } from '../components/Icon';
import { useSessionStore } from '../lib/sessions/context';
import { formatWhen, type Session } from '../lib/sessions/store';

interface Props {
  hub: HubCharacter;
  setHub: (h: HubCharacter) => void;
  age: number | null;
  setAge: (v: number | null) => void;
  favorites: { ids: string[]; toggle: (id: string) => void; has: (id: string) => boolean };
  onOpen: (c: Character) => void;
  /** 이어서 상담 — 그 상담을 바로 연다 */
  onResume: (c: Character, s: Session) => void;
  /** 고른 고민을 입력창에 채워 상담방을 연다 (보내기는 사용자가 누른다) */
  onTopic: (text: string) => void;
  /** 카톡 분석 예시의 '캡처 올리기' — 스크린샷 탭이 선택된 채로 연다 */
  onCapture: (c: Character) => void;
}

function Section({
  icon,
  title,
  children,
  defaultOpen = true,
}: {
  icon: IconName;
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="section">
      <button className="section-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="section-icon" aria-hidden>
          <Icon name={icon} size={18} />
        </span>
        <span className="section-title">{title}</span>
        <span className={`section-chev${open ? ' open' : ''}`} aria-hidden>
          <Icon name="down" size={18} />
        </span>
      </button>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

/** 카톡 분석 예시 — 어떤 식으로 읽어 주는지 보여 주는 가상의 대화 (실제 사용자 대화가 아니다) */
function KakaoExample({ onUpload }: { onUpload: () => void }) {
  return (
    <div className="kakao-example">
      <div className="kakao-example-head">
        <span>분석 예시</span>
        <span>가상의 대화</span>
      </div>
      <div className="kakao-example-chat" aria-label="카톡 대화 예시">
        <span className="kx-date">11월 24일 일요일</span>
        <div className="kx-row me">
          <small>오후 11:38</small>
          <span className="kx-bubble me">오늘 전시 재밌었어요</span>
        </div>
        <div className="kx-row">
          <span className="kx-bubble them mark">저도요 ㅎㅎ 다음엔 어디 갈지 정했어요?</span>
          <small>오후 11:42</small>
        </div>
      </div>
      <p className="kakao-example-note">
        <i aria-hidden />
        <strong>질문으로 끝맺음</strong> · 대화를 이어가려는 신호
      </p>
      <button className="btn-primary" onClick={onUpload}>
        <Icon name="upload" size={18} />
        캡처 올리기
      </button>
    </div>
  );
}

export default function Home({ hub, setHub, age, setAge, favorites, onOpen, onResume, onTopic, onCapture }: Props) {
  const store = useSessionStore();
  const [concernSheet, setConcernSheet] = useState(false);
  // 검색 (9차 리뷰 12): 돋보기를 누르면 상단이 입력창으로 바뀌고, 입력한 단어와 맞는 상담사·고민만 남긴다
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searching) searchRef.current?.focus();
  }, [searching]);
  const closeSearch = () => {
    setQuery('');
    setSearching(false);
  };
  // 이어서 상담: 사용자가 한 번이라도 말한 상담 중 최근 것 (캐릭터별 1개, 최대 2개)
  const recent: { s: Session; c: Character }[] = [];
  for (const s of store.listSessions().sort((a, b) => b.updatedAt - a.updatedAt)) {
    const c = CHARACTERS.find((x) => x.id === s.character);
    if (!c || recent.some((r) => r.c.id === c.id) || !s.messages.some((m) => m.role === 'user')) continue;
    recent.push({ s, c });
    if (recent.length === 2) break;
  }
  const [day] = useState(() => Math.floor((Date.now() + 9 * 3600_000) / 86_400_000)); // 한국 시간 기준 날짜 번호
  const concerns = todaysConcerns(recent.length === 0, day);
  const counselor = hubOf(hub);
  const introOn = isOn('intro_tab');
  const visible = visibleFor(hub, introOn);
  const q = searching ? query.trim() : '';
  const found = searchHome(q, visible, hub);
  const favs = favorites.ids.map((id) => visible.find((c) => c.id === id)).filter(Boolean) as Character[];

  return (
    <div className="home">
      <header className="home-head">
        <span className="logo" aria-hidden>
          ♥
        </span>
        {searching ? (
          <>
            <input
              ref={searchRef}
              className="home-search"
              type="text"
              enterKeyHint="search"
              placeholder="상담사나 고민을 검색해 보세요"
              aria-label="상담사·고민 검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && closeSearch()}
            />
            <button className="icon-btn" aria-label="검색어 지우기" onClick={closeSearch}>
              <Icon name="close" size={20} />
            </button>
          </>
        ) : (
          <>
            <h1>모두의 연애</h1>
            <button className="icon-btn" aria-label="검색" onClick={() => setSearching(true)}>
              <Icon name="search" size={20} />
            </button>
          </>
        )}
      </header>

      {/* 내 프로필 카드 — 프로토타입: 성별·나이를 임시로 입력받는다 (실서비스는 토스 로그인 성별·생년월일) */}
      <div className="me-card">
        <span className="me-avatar" aria-hidden>
          <Icon name="user" size={26} />
        </span>
        <span className="me-text">
          <strong>user_name</strong>
          <span>연애 고민, 언제든 얘기해요</span>
        </span>
        <span className="me-settings">
          <span className="segmented mini" role="tablist" aria-label="내 성별">
            {(['형', '언니'] as const).map((h) => (
              <button key={h} role="tab" aria-selected={hub === h} className={hub === h ? 'active' : ''} onClick={() => setHub(h)}>
                {h === '형' ? '남성' : '여성'}
              </button>
            ))}
          </span>
          <label className="me-age">
            <input
              type="text"
              inputMode="numeric"
              maxLength={2}
              placeholder="나이"
              aria-label="내 나이 (선택)"
              value={age ?? ''}
              onChange={(e) => {
                const n = Number(e.target.value.replace(/\D/g, ''));
                setAge(e.target.value === '' ? null : Number.isInteger(n) && n > 0 ? n : age);
              }}
            />
            <span>세</span>
          </label>
        </span>
      </div>

      {q ? (
        <>
          <Section icon="user" title={`상담사 (${found.characters.length})`}>
            {found.characters.length === 0 ? (
              <p className="empty">맞는 상담사가 없어요</p>
            ) : (
              found.characters.map((c, i) => <CharacterRow key={c.id} c={c} hub={hub} onOpen={onOpen} last={i === found.characters.length - 1} />)
            )}
          </Section>
          <Section icon="heart" title={`고민 주제 (${found.concerns.length})`}>
            {found.concerns.length === 0 ? (
              <p className="empty">맞는 고민 주제가 없어요</p>
            ) : (
              found.concerns.map((x) => (
                <button key={x} className="sheet-row" onClick={() => onTopic(x)}>
                  <strong>{x}</strong>
                </button>
              ))
            )}
          </Section>
        </>
      ) : (
        <>
          {/* 상담사를 아직 고르지 않은 사람도 첫 화면에서 고민으로 시작할 수 있게 위로 올렸다 (9차 리뷰 11) */}
      <Section icon="heart" title="오늘의 고민">
        <div className="reco-scroll">
          {concerns.map((x, i) => (
            <button key={x} className={`reco-card${i === 1 ? ' violet' : ''}`} onClick={() => onTopic(x)}>
              <span className="reco-label">오늘의 고민</span>
              <strong>{x}</strong>
              <span>이 고민 고르기</span>
            </button>
          ))}
        </div>
        <button className="btn-text concern-more" onClick={() => setConcernSheet(true)}>
          다른 고민 보기
        </button>
      </Section>

      {recent.length > 0 && (
        <section className="section resume">
          <div className="section-head static">
            <span className="section-title">이어서 상담</span>
          </div>
          <div className="section-body">
            {recent.map(({ s, c }, i) => {
              return (
                <button key={s.id} className={`chat-list-row${i === recent.length - 1 ? ' last' : ''}`} onClick={() => onResume(c, s)}>
                  <Avatar c={c} size={48} />
                  <span className="chat-list-text">
                    <strong>{nameOf(c, hub)}</strong>
                    {/* 옆 사람에게 상담 내용이 보이지 않게 본문·제목은 목록에 쓰지 않는다 (9차 리뷰 01) */}
                    <span>눌러서 이어가기</span>
                  </span>
                  <span className="chat-list-meta">
                    <span>{formatWhen(s.updatedAt)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <Section icon="star" title="즐겨찾기">
        {favs.length === 0 ? (
          <p className="empty">자주 찾는 캐릭터를 즐겨찾기해 보세요</p>
        ) : (
          favs.map((c, i) => (
            <CharacterRow key={c.id} c={c} hub={hub} onOpen={onOpen} showStar favorite onToggleFavorite={favorites.toggle} last={i === favs.length - 1} />
          ))
        )}
      </Section>

      {SECTIONS.filter((s) => !s.flag || introOn).map((s) => {
        const list = visible.filter((c) => c.category === s.key);
        return (
          <Section key={s.key} icon={s.icon} title={s.title}>
            {list.map((c, i) => (
              <CharacterRow key={c.id} c={c} hub={hub} onOpen={onOpen} last={i === list.length - 1} />
            ))}
            {s.key === 'kakao' && byId('yeosachin') && <KakaoExample onUpload={() => onCapture(byId('yeosachin')!)} />}
          </Section>
        );
      })}

        </>
      )}

      <p className="foot-note">
        사주·성격유형·궁합·카톡 통계는 코드로 계산하고, 풀이와 대화는 생성형 AI가 써요. 재미와 참고용으로 봐 주세요.
      </p>
      {concernSheet && (
        <ConcernSheet
          who={nameOf(counselor, hub)}
          onClose={() => setConcernSheet(false)}
          onPick={(x) => {
            setConcernSheet(false);
            onTopic(x);
          }}
        />
      )}
    </div>
  );
}
