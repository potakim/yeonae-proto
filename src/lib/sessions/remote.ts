/**
 * 서버에 저장하는 세션 저장소 (NCP 2단계 설계 4장).
 *
 * 화면은 동기 함수(listSessions 등)로 읽기 때문에, 이 기기의 localStorage 를 화면용 사본으로 두고
 * 서버(/v1)를 기준으로 맞춘다. 상담 캐릭터 4명(기훈·고은·성현·소영)의 새 상담만 서버에 저장한다.
 * 서화·타로와 상대·저장된 분석은 아직 이 기기에만 있다 (다음 단계에서 옮긴다).
 *
 *  - 이용자 토큰: 처음 서버 상담을 만들 때 발급받아 이 기기에 둔다. 토스 로그인 전까지의 임시 식별값이다.
 *  - 보낸 말: 답을 받기 전까지 요청 ID 와 함께 이 기기에 적어 둔다. 새로고침 뒤 '답변 다시 받기'를 눌러도
 *    같은 요청 ID 로 보내므로, 서버에서 이미 끝난 요청이면 저장된 답을 그대로 받는다 (두 번 저장되지 않는다).
 *  - 서버를 쓸 수 없는 곳(Vercel 미리보기, 로컬 vite)에서는 전부 예전처럼 이 기기에만 저장한다.
 */
import { setPracticeUsage } from '../practice-client';
import { byId } from '../../data/characters';
import { getAccessCode } from '../ai/client';
import type { ChatMemo } from '../ai/chat';
import { LocalSessionStore, type RemoteReply, type RemoteReplyArgs, type Session, type SessionOrigin, type StorageLike, type StoredMsg } from './store';

const TOKEN_KEY = 'yeonae.actor.v1';
const OUTBOX_KEY = 'yeonae.outbox.v1';
const REMOTE_PERSONAS = ['hub-m', 'hub-f', 'seonghyun', 'soeun'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EMPTY_MEMO: ChatMemo = { situation: '모름', concern: '', partner: '', facts: [], pref: '' };

export const isRemoteCharacter = (characterId: string): boolean => REMOTE_PERSONAS.includes(byId(characterId)?.persona ?? '');

export class ApiError extends Error {
  status: number;
  code: string | null;
  /** 오류 응답의 나머지 값 (유료 확인의 price·credits 등) */
  data: Record<string, unknown>;
  constructor(message: string, status: number, code: string | null, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

interface RoomDto {
  id: string;
  character: string;
  title: string;
  origin: SessionOrigin;
  parentId: string | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  topic?: string | null;
  memo?: ChatMemo | null;
  episodes?: Session['episodes'];
  kind?: string;
  note?: string | null;
  noteConfirmed?: boolean;
  noteFields?: Session['noteFields'];
  notePaid?: boolean;
  handoffOpen?: boolean;
  practiceOpen?: boolean;
}
interface MessageDto {
  sender: string;
  content: string;
  card?: string;
  safety?: { category: string } | null;
  noReply?: boolean;
  handoff?: string;
  handoffClosed?: string;
  practiceOffer?: boolean;
  suggestion?: string;
  situation?: boolean;
  createdAt: string;
}
interface SendResult {
  silent: boolean;
  messages: MessageDto[];
  memo: ChatMemo | null;
  episodes?: NonNullable<Session['episodes']>;
  trial?: { left: number; total: number; advice?: number };
  turns?: import('./store').TurnInfo;
}

export interface RemoteOptions {
  fetchImpl?: typeof fetch;
  /** 처리 중인 요청을 다시 묻는 간격(ms) */
  pollMs?: number;
}

const toStored = (m: MessageDto): StoredMsg =>
  m.sender === 'user'
    ? { role: 'user', content: m.content, ...(m.noReply ? { noReply: true } : {}) }
    : {
        role: 'assistant',
        content: m.content,
        ...(m.card ? { card: m.card } : {}),
        ...(m.safety ? { safety: true } : {}),
        ...(m.sender === 'virtual_partner' ? { virtual: true } : {}),
        ...(m.sender === 'advice' ? { advice: true, ...(m.suggestion ? { suggestion: m.suggestion } : {}) } : {}),
        ...(m.sender === 'real_reply' ? { realReply: true } : {}),
        ...(m.situation ? { situation: true } : {}),
        ...(m.handoff ? { handoff: m.handoff } : {}),
        ...(m.handoffClosed ? { handoffClosed: m.handoffClosed } : {}),
        ...(m.practiceOffer ? { practiceOffer: true } : {}),
      };

export class RemoteSessionStore extends LocalSessionStore {
  /** 서버 저장을 쓸 수 있는가 (/healthz 로 확인) */
  remoteOn = false;
  /** 서버가 접근 코드를 요구하는가 */
  needsCode = false;
  private fetchImpl: typeof fetch;
  private pollMs: number;
  private creating = new Map<string, Promise<void>>();

  constructor(storage?: StorageLike | null, options: RemoteOptions = {}) {
    super(storage);
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    this.pollMs = options.pollMs ?? 2000;
  }

  /* ───────────── 서버 호출 ───────────── */

  private get token(): string | null {
    try {
      return this.storage?.getItem(TOKEN_KEY) ?? null;
    } catch {
      return null;
    }
  }
  private async ensureToken(): Promise<string> {
    const have = this.token;
    if (have) return have;
    const made = await this.raw<{ token: string }>('POST', '/v1/actors', undefined, null);
    this.storage?.setItem(TOKEN_KEY, made.token);
    return made.token;
  }
  private async raw<T>(method: string, path: string, body: unknown, token: string | null): Promise<T> {
    const res = await this.fetchImpl(path, {
      method,
      headers: { 'content-type': 'application/json', 'x-access-code': getAccessCode(), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return undefined as T;
    const j = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as { error?: string; code?: string };
    if (!res.ok) throw new ApiError(j.error ?? `HTTP ${res.status}`, res.status, j.code ?? null, j as Record<string, unknown>);
    return j as T;
  }
  /** 서버 저장이 켜져 있을 때만 쓰는 일반 호출 (오방기 등 방·메시지 밖의 기능). 꺼져 있으면 null */
  feature<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> | null {
    return this.remoteOn ? this.call<T>(method, path, body) : null;
  }
  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    try {
      return await this.raw<T>(method, path, body, await this.ensureToken());
    } catch (e) {
      // 서버가 이 토큰을 모른다 (서버 데이터가 지워졌거나 다른 기기에서 전체 삭제) → 이 기기의 서버 상담 사본도 정리한다
      if (e instanceof ApiError && e.code === 'unauthorized') {
        this.forgetRemote();
        throw new ApiError('저장된 상담을 찾을 수 없어요. 새 상담으로 다시 시작해 주세요.', 401, 'unauthorized');
      }
      throw e;
    }
  }
  private forgetRemote() {
    try {
      this.storage?.removeItem(TOKEN_KEY);
      this.storage?.removeItem(OUTBOX_KEY);
    } catch {
      /* ignore */
    }
    this.blob.sessions = this.blob.sessions.filter((s) => !s.remote);
    this.write();
  }

  /* ───────────── 시작할 때 서버와 맞추기 ───────────── */

  /** 서버 저장을 쓸 수 있는지 확인하고, 토큰이 있으면 서버의 상담 목록과 이 기기의 사본을 맞춘다 */
  async init(): Promise<void> {
    try {
      const res = await this.fetchImpl('/healthz', { method: 'GET' });
      const j = (await res.json()) as { storage?: boolean; accessCode?: boolean };
      this.remoteOn = j.storage === true;
      this.needsCode = j.accessCode === true;
    } catch {
      this.remoteOn = false; // 서버가 없는 곳 (Vercel 미리보기 등): 이 기기에만 저장한다
    }
  }

  /** 접근 코드가 맞는가 */
  async pingAccess(): Promise<boolean> {
    try {
      await this.raw('GET', '/v1/ping', undefined, null);
      return true;
    } catch {
      return false;
    }
  }

  async reconcile(): Promise<void> {
    if (!this.remoteOn || !this.token) return;
    const { rooms } = await this.call<{ rooms: RoomDto[] }>('GET', '/v1/rooms');
    const onServer = new Set(rooms.map((r) => r.id));
    // 서버에서 사라진 상담은 사본도 지운다 (아직 서버에 만들지 못한 새 상담은 남긴다)
    this.blob.sessions = this.blob.sessions.filter((s) => !s.remote || s.remoteSync === 'pending' || onServer.has(s.id));
    for (const room of rooms) {
      const cached = this.getSession(room.id);
      if (cached && cached.remoteUpdatedAt === room.updatedAt) continue;
      const detail = await this.call<{ room: RoomDto; messages: MessageDto[] }>('GET', `/v1/rooms/${room.id}`);
      const next: Session = {
        id: room.id,
        character: room.character,
        title: detail.room.title,
        origin: detail.room.origin,
        ...(detail.room.parentId ? { parentId: detail.room.parentId } : {}),
        ...(cached?.partnerId ? { partnerId: cached.partnerId } : {}),
        memo: detail.room.memo ?? EMPTY_MEMO,
        // 닫았거나 보낸 제안은 선택지를 다시 보이지 않는다
        messages: detail.messages
          .map(toStored)
          .map((m) => (m.handoff && !detail.room.handoffOpen ? { ...m, handoffDone: true } : m))
          .map((m) => (m.practiceOffer && !detail.room.practiceOpen ? { ...m, practiceDone: true } : m)),
        ...(detail.room.kind === 'practice' ? { kind: 'practice' as const, note: detail.room.note ?? null, noteConfirmed: !!detail.room.noteConfirmed, noteFields: detail.room.noteFields ?? null, notePaid: !!detail.room.notePaid } : {}),
        ...(detail.room.episodes && 'told' in detail.room.episodes ? { episodes: detail.room.episodes } : {}),
        ...(detail.room.topic ? { topic: detail.room.topic } : {}),
        pinned: detail.room.pinned,
        createdAt: Date.parse(detail.room.createdAt),
        updatedAt: Date.parse(detail.room.updatedAt),
        remote: true,
        remoteUpdatedAt: detail.room.updatedAt,
      };
      this.blob.sessions = [...this.blob.sessions.filter((s) => s.id !== room.id), next];
      this.clearOutbox(room.id);
    }
    this.write();
  }

  /* ───────────── SessionStore ───────────── */

  override createSession(input: Parameters<LocalSessionStore['createSession']>[0]) {
    if (!this.remoteOn || !isRemoteCharacter(input.character)) return super.createSession(input);
    const s = super.createSession({ ...input, remote: true, remoteSync: 'pending' });
    // crypto.randomUUID 가 없는 환경이면 서버가 받는 ID 를 만들 수 없다 → 이 기기에만 둔다
    if (!UUID.test(s.id)) {
      delete s.remote;
      delete s.remoteSync;
      this.write(false);
      return s;
    }
    void this.ensureRoom(s.id).catch(() => {});
    return s;
  }

  /** 서버에 방이 있게 한다. 만들기에 실패했던 방은 여기서 다시 만든다 */
  private ensureRoom(id: string): Promise<void> {
    const s = this.getSession(id);
    if (!s?.remote) return Promise.reject(new Error('없는 상담이에요.'));
    if (s.remoteSync !== 'pending') return Promise.resolve();
    let p = this.creating.get(id);
    if (!p) {
      const parent = s.parentId ? this.getSession(s.parentId) : undefined;
      p = this.call('POST', '/v1/rooms', {
        id,
        character: byId(s.character)?.persona ?? s.character,
        title: s.title,
        origin: s.origin,
        memo: s.memo,
        ...(s.topic ? { topic: s.topic } : {}),
        ...(parent?.remote && parent.remoteSync !== 'pending' ? { parentId: parent.id } : {}),
      })
        .then(() => {
          const now = this.getSession(id);
          if (now) delete now.remoteSync;
          this.write(false);
        })
        .finally(() => this.creating.delete(id));
      this.creating.set(id, p);
    }
    return p;
  }

  override updateSession(id: string, patch: Parameters<LocalSessionStore['updateSession']>[1]) {
    const before = this.getSession(id);
    const prev = before ? { title: before.title, pinned: !!before.pinned } : null;
    const s = super.updateSession(id, patch);
    if (s?.remote && prev) {
      const change: Record<string, unknown> = {};
      if (patch.title !== undefined && patch.title !== prev.title) change.title = s.title;
      if (patch.pinned !== undefined && !!patch.pinned !== prev.pinned) change.pinned = !!s.pinned;
      // 메시지 없이 메모만 바꾸는 것은 '기억 지우기'다. 대화 중에 바뀌는 메모는 서버가 직접 저장한다
      if (patch.memo !== undefined && patch.messages === undefined) change.memo = s.memo;
      if (Object.keys(change).length) void this.ensureRoom(id).then(() => this.call('PATCH', `/v1/rooms/${id}`, change)).catch(() => {});
    }
    return s;
  }

  override deleteSession(id: string) {
    const s = this.getSession(id);
    super.deleteSession(id);
    this.clearOutbox(id);
    if (s?.remote && s.remoteSync !== 'pending') void this.call('DELETE', `/v1/rooms/${id}`).catch(() => {});
    // 이 기기에만 있는 방(서화 등)을 지우면 그 상담에서 만든 기억도 지운다
    else if (s && this.remoteOn && this.token && UUID.test(id)) void this.call('DELETE', `/v1/memories/room/${id}`).catch(() => {});
  }

  override clearAll() {
    if (this.token) void this.raw('DELETE', '/v1/me', undefined, this.token).catch(() => {});
    try {
      this.storage?.removeItem(TOKEN_KEY);
      this.storage?.removeItem(OUTBOX_KEY);
    } catch {
      /* ignore */
    }
    super.clearAll();
  }

  /* ───────────── 메시지 전송 ───────────── */

  private outbox(): Record<string, { requestId: string; content: string }> {
    try {
      const v = JSON.parse(this.storage?.getItem(OUTBOX_KEY) ?? '{}');
      return v && typeof v === 'object' ? v : {};
    } catch {
      return {};
    }
  }
  private saveOutbox(box: Record<string, { requestId: string; content: string }>) {
    try {
      if (Object.keys(box).length) this.storage?.setItem(OUTBOX_KEY, JSON.stringify(box));
      else this.storage?.removeItem(OUTBOX_KEY);
    } catch {
      /* ignore */
    }
  }
  private clearOutbox(roomId: string) {
    const box = this.outbox();
    if (!(roomId in box)) return;
    delete box[roomId];
    this.saveOutbox(box);
  }

  /**
   * '새 대화창에서 연습하기': 현재 담당의 새 연습방을 서버에 만들고(무료) 상대 노트 초안을 받는다.
   * 방 ID 를 먼저 정해 보내므로 같은 수락의 중복 탭·재시도는 한 방이 된다.
   */
  async startPractice(parentId: string, title: string): Promise<Session> {
    const parent = this.getSession(parentId);
    if (!parent?.remote) throw new Error('이 상담방에서는 연습을 열 수 없어요.');
    await this.ensureRoom(parentId);
    const id = crypto.randomUUID();
    const r = await this.call<{ room: RoomDto; trial: { left: number; advice?: number } }>('POST', `/v1/rooms/${parentId}/practice`, { id, title });
    setPracticeUsage(r.trial);
    const t = Date.now();
    const s: Session = { id, character: parent.character, title: r.room.title, origin: 'new', parentId, memo: EMPTY_MEMO, messages: [], createdAt: t, updatedAt: t, remote: true, remoteUpdatedAt: r.room.updatedAt, kind: 'practice', note: r.room.note ?? null, noteConfirmed: !!r.room.noteConfirmed };
    this.blob.sessions.push(s);
    this.write(false);
    return s;
  }
  /** 상대 노트: confirm = 초안 확인(체험 시작), retry = 초안 다시 만들기 */
  async practiceNote(sessionId: string, action: 'confirm' | 'retry'): Promise<Session | undefined> {
    const r = await this.call<{ room: RoomDto; trial: { left: number; advice?: number } }>('POST', `/v1/rooms/${sessionId}/note`, { action });
    setPracticeUsage(r.trial);
    const s = this.getSession(sessionId);
    if (s) {
      s.note = r.room.note ?? null;
      s.noteConfirmed = !!r.room.noteConfirmed;
      this.write(false);
    }
    return s;
  }
  /** 회원의 노트 확정·수정. 비용 확인이 필요하면 ApiError(code: payment_required | insufficient_credits)가 난다 */
  async saveNote(sessionId: string, note: NonNullable<Session['noteFields']>, confirm: boolean): Promise<{ session: Session | undefined; charged: number; account: { credits: number } }> {
    const r = await this.call<{ room: RoomDto; charged: number; account: { credits: number } }>('POST', `/v1/rooms/${sessionId}/note`, { action: 'save', note, confirm });
    const s = this.getSession(sessionId);
    if (s) {
      s.note = r.room.note ?? null;
      s.noteFields = r.room.noteFields ?? null;
      s.noteConfirmed = !!r.room.noteConfirmed;
      s.notePaid = !!r.room.notePaid;
      this.write(false);
    }
    return { session: s, charged: r.charged, account: r.account };
  }

  /** 연습방에 서버가 저장한 말 한 줄을 사본에 붙인다 */
  private appendCopy(sessionId: string, m: MessageDto): StoredMsg {
    const stored = toStored(m);
    const s = this.getSession(sessionId);
    if (s) {
      s.messages = [...s.messages, stored];
      s.remoteUpdatedAt = m.createdAt;
      s.updatedAt = Date.now();
      this.write(false);
    }
    return stored;
  }
  /** 실제 답장 반영 / 새 상황으로 연습 (무료, 가상 답변으로 세지 않는다) */
  async practiceContext(sessionId: string, type: 'real_reply' | 'situation', content: string): Promise<StoredMsg> {
    const r = await this.call<{ message: MessageDto }>('POST', `/v1/rooms/${sessionId}/practice-context`, { type, content });
    return this.appendCopy(sessionId, r.message);
  }
  /** 연습 중 조언. requestId 를 다시 쓰면 같은 조언이 돌아온다 */
  async practiceAdvice(sessionId: string, requestId: string, confirm = false): Promise<StoredMsg> {
    const r = await this.call<{ message: MessageDto; usage: { left: number; advice: number }; replayed: boolean }>('POST', `/v1/rooms/${sessionId}/advice`, { requestId, ...(confirm ? { confirm: true } : {}) });
    setPracticeUsage(r.usage);
    return r.replayed ? toStored(r.message) : this.appendCopy(sessionId, r.message);
  }

  remoteReply(sessionId: string, args: RemoteReplyArgs): Promise<RemoteReply> | null {
    const s = this.getSession(sessionId);
    return s?.remote ? this.send(s.id, args) : null;
  }

  private async send(roomId: string, args: RemoteReplyArgs): Promise<RemoteReply> {
    await this.ensureRoom(roomId);
    // 같은 말을 다시 보내는 것이면 앞에서 쓴 요청 ID 를 그대로 쓴다
    const box = this.outbox();
    const pending = box[roomId];
    const requestId = pending && pending.content === args.content ? pending.requestId : crypto.randomUUID();
    box[roomId] = { requestId, content: args.content };
    this.saveOutbox(box);

    const body = { requestId, content: args.content, ...(args.topic ? { topic: args.topic } : {}), ...(args.seenParts ? { seenParts: args.seenParts } : {}), context: args.context, ...(args.confirm ? { confirm: true } : {}) };
    const post = () => this.call<SendResult>('POST', `/v1/rooms/${roomId}/messages`, body);
    let result: SendResult;
    try {
      result = await post();
    } catch (e) {
      if (!(e instanceof ApiError) || (e.code !== 'processing' && e.code !== 'superseded')) throw e;
      // 앞서 보낸 같은 요청을 서버가 아직 처리하고 있다 → 끝나기를 기다렸다가 결과를 받는다
      if (e.code === 'processing') await this.waitFor(requestId);
      result = await post();
    }
    this.clearOutbox(roomId);
    const last = result.messages[result.messages.length - 1];
    const s = this.getSession(roomId);
    if (s && last) {
      s.remoteUpdatedAt = last.createdAt;
      this.write(false);
    }
    const reply = result.messages.find((m) => m.sender !== 'user');
    if (result.trial) setPracticeUsage(result.trial);
    return {
      reply: reply?.content ?? '',
      silent: result.silent,
      card: reply?.card ?? 'none',
      memo: result.memo,
      safety: reply?.safety ?? null,
      ...(reply?.handoff ? { handoff: reply.handoff } : {}),
      ...(reply?.handoffClosed ? { handoffClosed: reply.handoffClosed } : {}),
      ...(reply?.practiceOffer ? { practiceOffer: true } : {}),
      ...(reply?.sender === 'virtual_partner' ? { virtual: true } : {}),
      ...(result.episodes && 'told' in result.episodes ? { episodes: result.episodes } : {}),
      ...(result.turns ? { turns: result.turns } : {}),
    };
  }

  private async waitFor(requestId: string): Promise<void> {
    for (let i = 0; i < 60; i += 1) {
      await new Promise((r) => setTimeout(r, this.pollMs));
      const { status } = await this.call<{ status: string }>('GET', `/v1/requests/${requestId}`);
      if (status !== 'accepted') return;
    }
    throw new Error('답이 늦어지고 있어요. 잠시 뒤 다시 받아 주세요.');
  }
}

/** 앱을 띄우기 전에 저장소를 준비한다. 서버 확인이 늦으면 기다리지 않고 이 기기의 사본으로 시작한다 */
export async function bootSessionStore(timeoutMs = 4000): Promise<RemoteSessionStore> {
  const store = new RemoteSessionStore();
  const wait = <T>(p: Promise<T>) => Promise.race([p, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
  await wait(store.init());
  return store;
}
