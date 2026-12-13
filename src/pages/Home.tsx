import { useEffect, useRef, useState } from 'react';
import NicknameDialog from '../components/NicknameDialog';
import { useNickname } from '../lib/nickname';
import type { HubCharacter } from '../App';
import { CHARACTERS, COUNSELOR_MAIN, COUNSELOR_MORE, SECTIONS, hubOf, nameOf, visibleCharacters, type Character } from '../data/characters';
import { todaysConcerns } from '../data/concerns';
import { searchHome } from '../lib/home-search';
import CharacterRow, { Avatar } from '../components/CharacterRow';
import ConcernSheet from '../components/ConcernSheet';
import { Icon, type IconName } from '../components/Icon';
import { useSessionStore } from '../lib/sessions/context';
import { formatWhen, type Session } from '../lib/sessions/store';

interface Props {
  hub: HubCharacter;
  favorites: { ids: string[]; toggle: (id: string) => void; has: (id: string) => boolean };
  onOpen: (c: Character) => void;
  /** 이어서 상담 — 그 상담을 바로 연다 */
  onResume: (c: Character, s: Session) => void;
  /** 고른 고민을 입력창에 채워 상담방을 연다 (보내기는 사용자가 누른다) */
  onTopic: (text: string) => void;
}

function Section({
  icon,
  title,
  note,
  children,
  defaultOpen = true,
}: {
  icon: IconName;
  title: string;
  /** 제목 옆에 붙는 한 줄 (첫 방문의 기능별 무료 범위) */
  note?: string;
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
        {note && <span className="section-note">{note}</span>}
        <span className={`section-chev${open ? ' open' : ''}`} aria-hidden>
          <Icon name="down" size={18} />
        </span>
      </button>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

/** 연애 상담 카드에서 네 명을 펼쳐 봤는지. 상담사를 고른 뒤 뒤로 돌아와도 펼친 상태로 보여 준다 (노션 최종기획안 4.2) */
const MORE_KEY = 'yeonae.home.counselors';
const readMore = () => {
  try {
    return sessionStorage.getItem(MORE_KEY) === 'open';
  } catch {
    return false;
  }
};

export default function Home({ hub, favorites, onOpen, onResume, onTopic }: Props) {
  const store = useSessionStore();
  const [concernSheet, setConcernSheet] = useState(false);
  // 검색 (9차 리뷰 12): 돋보기를 누르면 상단이 입력창으로 바뀌고, 입력한 단어와 맞는 상담사·고민만 남긴다
  const [searching, setSearching] = useState(false);
  const nickname = useNickname();
  const [nickOpen, setNickOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searching) searchRef.current?.focus();
  }, [searching]);
  const closeSearch = () => {
    setQuery('');
    setSearching(false);
  };
  const [more, setMoreState] = useState(readMore);
  const setMore = (open: boolean) => {
    setMoreState(open);
    try {
      sessionStorage.setItem(MORE_KEY, open ? 'open' : 'closed');
    } catch {
      /* 저장 실패는 무시 */
    }
  };
  // 이어서 상담: 사용자가 한 번이라도 말한 상담 중 최근 것 (캐릭터별 1개, 최대 2개)
  const recent: { s: Session; c: Character }[] = [];
  for (const s of store.listSessions().sort((a, b) => b.updatedAt - a.updatedAt)) {
    const c = CHARACTERS.find((x) => x.id === s.character);
    if (!c || recent.some((r) => r.c.id === c.id) || !s.messages.some((m) => m.role === 'user')) continue;
    recent.push({ s, c });
    if (recent.length === 2) break;
  }
  // 첫 방문: 아직 한 번도 상담을 보낸 적이 없다
  const firstVisit = recent.length === 0;
  const [day] = useState(() => Math.floor((Date.now() + 9 * 3600_000) / 86_400_000)); // 한국 시간 기준 날짜 번호
  const concerns = todaysConcerns(firstVisit, day);
  const counselor = hubOf(hub);
  const visible = visibleCharacters();
  const q = searching ? query.trim() : '';
  const found = searchHome(q, visible, hub);
  const favs = favorites.ids.map((id) => visible.find((c) => c.id === id)).filter(Boolean) as Character[];
  const pickOf = (ids: string[]) => ids.map((id) => visible.find((c) => c.id === id)).filter(Boolean) as Character[];
  const moreNames = pickOf(COUNSELOR_MORE).map((c) => nameOf(c, hub)).join(', ');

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

      {/* 내 정보 — 첫 방문 '처음 오셨네요', 재방문은 닉네임 (노션 최종기획안 1.1). 닉네임은 앱에서 입력받는다. 성별·나이는 묻지 않는다 */}
      <div className="me-card">
        <span className="me-avatar" aria-hidden>
          <Icon name="user" size={26} />
        </span>
        <span className="me-text">
          <strong>{firstVisit ? '처음 오셨네요' : nickname ? `${nickname}님` : '다시 오셨네요'}</strong>
          <span>{firstVisit ? '연애 고민을 AI 상담사와 이야기하거나 사주·카톡 분석·MBTI·타로로 살펴볼 수 있어요' : '이어서 이야기하거나 새 고민을 꺼내 보세요'}</span>
        </span>
        {!firstVisit && (
          <button className="btn-text me-nick" onClick={() => setNickOpen(true)}>
            {nickname ? '바꾸기' : '닉네임 정하기'}
          </button>
        )}
      </div>
      {nickOpen && <NicknameDialog current={nickname} onClose={() => setNickOpen(false)} />}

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
                {recent.map(({ s, c }, i) => (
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
                ))}
              </div>
            </section>
          )}

          <Section icon="star" title="즐겨찾기">
            {favs.length === 0 ? (
              <p className="empty">자주 찾는 캐릭터를 즐겨찾기해 보세요</p>
            ) : (
              favs.map((c, i) => <CharacterRow key={c.id} c={c} hub={hub} onOpen={onOpen} showStar favorite onToggleFavorite={favorites.toggle} last={i === favs.length - 1} />)
            )}
          </Section>

          {/* 다섯 가지 기능. 카드는 각 서비스의 시작 화면만 연다 (풀이·검사·분석을 바로 실행하는 길은 두지 않는다) */}
          {SECTIONS.map((s) => {
            const note = firstVisit ? s.free : undefined;
            if (s.key === 'counsel') {
              const list = [...pickOf(COUNSELOR_MAIN), ...(more ? pickOf(COUNSELOR_MORE) : [])];
              return (
                <Section key={s.key} icon={s.icon} title={s.title} note={note}>
                  {list.map((c) => (
                    <CharacterRow key={c.id} c={c} hub={hub} onOpen={onOpen} />
                  ))}
                  <button className="btn-text counselor-more" onClick={() => setMore(!more)} aria-expanded={more}>
                    {more ? '접기' : `다른 상담사 보기 · ${moreNames}`}
                  </button>
                </Section>
              );
            }
            const list = visible.filter((c) => c.category === s.key);
            return (
              <Section key={s.key} icon={s.icon} title={s.title} note={note}>
                {list.map((c, i) => (
                  <CharacterRow key={c.id} c={c} hub={hub} onOpen={onOpen} last={i === list.length - 1} />
                ))}
              </Section>
            );
          })}
        </>
      )}

      <p className="foot-note">AI가 만든 의견이며 전문 상담을 대신하지 않아요.</p>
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
