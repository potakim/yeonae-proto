/** Drizzle 스키마. 표의 실제 정의는 infra/migrations/*.sql 이고, 여기는 그 모양을 타입으로 옮긴 것이다 */
import { boolean, bigint, customType, date, integer, smallint, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Uint8Array }>({
  dataType: () => 'bytea',
  toDriver: (v) => v,
  fromDriver: (v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength),
});
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  tossUserKey: bigint('toss_user_key', { mode: 'bigint' }).unique(),
  scopes: text('scopes').array().notNull().default([]),
  gender: text('gender'),
  nameEnc: bytea('name_enc'),
  birthdayEnc: bytea('birthday_enc'),
  createdAt: at('created_at').notNull().defaultNow(),
  unlinkedAt: at('unlinked_at'),
});

export const actors = pgTable('actors', {
  id: uuid('id').primaryKey(),
  kind: text('kind').notNull(),
  userId: uuid('user_id'),
  tokenHash: bytea('token_hash').unique(),
  mergedInto: uuid('merged_into'),
  createdAt: at('created_at').notNull().defaultNow(),
  lastSeenAt: at('last_seen_at').notNull().defaultNow(),
});

export const partners = pgTable('partners', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  aliasEnc: bytea('alias_enc').notNull(),
  noteEnc: bytea('note_enc'),
  createdAt: at('created_at').notNull().defaultNow(),
});

export const rooms = pgTable('rooms', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  character: text('character').notNull(),
  kind: text('kind').notNull().default('chat'),
  titleEnc: bytea('title_enc').notNull(),
  origin: text('origin').notNull().default('new'),
  parentId: uuid('parent_id'),
  partnerId: uuid('partner_id'),
  topicEnc: bytea('topic_enc'),
  worry: jsonb('worry').notNull().default({}),
  /** 연습방 전용 상대 노트 (다른 방·공통 기억과 분리) */
  noteEnc: bytea('note_enc'),
  noteConfirmedAt: at('note_confirmed_at'),
  notePaidAt: at('note_paid_at'),
  memoEnc: bytea('memo_enc'),
  episodes: jsonb('episodes').notNull().default({}),
  draftEnc: bytea('draft_enc'),
  pinned: boolean('pinned').notNull().default(false),
  nextSeq: integer('next_seq').notNull().default(1),
  createdAt: at('created_at').notNull().defaultNow(),
  updatedAt: at('updated_at').notNull().defaultNow(),
});

export const messages = pgTable('messages', {
  id: uuid('id').primaryKey(),
  roomId: uuid('room_id').notNull(),
  seq: integer('seq').notNull(),
  sender: text('sender').notNull(),
  contentEnc: bytea('content_enc').notNull(),
  meta: jsonb('meta').notNull().default({}),
  requestId: uuid('request_id'),
  createdAt: at('created_at').notNull().defaultNow(),
});

export const requests = pgTable('requests', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  roomId: uuid('room_id'),
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  attempt: integer('attempt').notNull().default(1),
  result: jsonb('result'),
  error: text('error'),
  createdAt: at('created_at').notNull().defaultNow(),
  finishedAt: at('finished_at'),
});

export const births = pgTable('births', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  owner: text('owner').notNull(),
  partnerId: uuid('partner_id'),
  scope: text('scope').notNull().default('seohwa'),
  dataEnc: bytea('data_enc').notNull(),
  updatedAt: at('updated_at').notNull().defaultNow(),
});

export const savedResults = pgTable('saved_results', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  type: text('type').notNull(),
  sourceCharacter: text('source_character').notNull(),
  partnerId: uuid('partner_id'),
  titleEnc: bytea('title_enc').notNull(),
  summaryEnc: bytea('summary_enc'),
  dataEnc: bytea('data_enc'),
  createdAt: at('created_at').notNull().defaultNow(),
});

export const characterPrefs = pgTable(
  'character_prefs',
  {
    actorId: uuid('actor_id').notNull(),
    character: text('character').notNull(),
    favorite: boolean('favorite').notNull().default(false),
    proactive: boolean('proactive').notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.actorId, t.character] })],
);

/** 서화 오방기: 이용자·한국 날짜당 한 건 */
export const obangDraws = pgTable(
  'obang_draws',
  {
    actorId: uuid('actor_id').notNull(),
    kstDate: date('kst_date', { mode: 'string' }).notNull(),
    color: text('color').notNull(),
    slot: smallint('slot').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.actorId, t.kstDate] })],
);

/** 서화의 결과형 풀이: 오늘의 연애운(날짜당 한 건), 연애 성향 기본 분석(한 건) */
export const seohwaReadings = pgTable(
  'seohwa_readings',
  {
    actorId: uuid('actor_id').notNull(),
    kind: text('kind').notNull(),
    period: text('period').notNull(),
    conditionSig: text('condition_sig').notNull().default(''),
    contentEnc: bytea('content_enc').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.actorId, t.kind, t.period] })],
);

/** 발급한 디지털 부적 */
export const talismans = pgTable('talismans', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  requestId: uuid('request_id').notNull(),
  compatRef: uuid('compat_ref'),
  talismanId: text('talisman_id').notNull(),
  name: text('name').notNull(),
  hanja: text('hanja').notNull(),
  contentEnc: bytea('content_enc').notNull(),
  paid: integer('paid').notNull().default(0),
  createdAt: at('created_at').notNull().defaultNow(),
});

/** 상담 기억: 방마다 최신 요약 한 건 (고민 주제·관계 상황 요약·마지막 상담 시각) */
export const memories = pgTable('memories', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  roomRef: uuid('room_ref').notNull(),
  character: text('character').notNull(),
  topic: text('topic'),
  summaryEnc: bytea('summary_enc').notNull(),
  lastAt: at('last_at').notNull(),
  createdAt: at('created_at').notNull().defaultNow(),
});

/** 이용자 설정: 상담 기억 시트 노출 여부와 상담 기억 켜짐/꺼짐 */
export const actorSettings = pgTable('actor_settings', {
  actorId: uuid('actor_id').primaryKey(),
  memorySheetShownAt: at('memory_sheet_shown_at'),
  memoryOn: boolean('memory_on').notNull().default(false),
  memoryChangedAt: at('memory_changed_at'),
  /** 비로그인 연습 체험: 정상 저장된 가상 답변 수 (방을 지워도 유지) */
  practiceReplies: integer('practice_replies').notNull().default(0),
  adviceUsed: integer('advice_used').notNull().default(0),
  /** 서버가 확정한 크레딧 잔액 */
  credits: integer('credits').notNull().default(0),
  /** 시험용 로그인으로 회원이 된 이용자 */
  devMember: boolean('dev_member').notNull().default(false),
  compatFreeUsed: boolean('compat_free_used').notNull().default(false),
  talismanFreeUsed: boolean('talisman_free_used').notNull().default(false),
  /** 아르카: 자유 질문 최초 1장 무료를 썼는가, 후속 채팅에서 정상 저장된 답 수 */
  tarotFreeUsed: boolean('tarot_free_used').notNull().default(false),
  tarotFollowTurns: integer('tarot_follow_turns').notNull().default(0),
  /** 일반 상담 턴 집계 (server/v1/turns.ts) */
  anonTurns: integer('anon_turns').notNull().default(0),
  anonFirst: text('anon_first'),
  anonSecond: text('anon_second'),
  memberSince: date('member_since', { mode: 'string' }),
  sharedUsed: integer('shared_used').notNull().default(0),
  dailyUsed: integer('daily_used').notNull().default(0),
  dailyDate: date('daily_date', { mode: 'string' }),
  seohwaTurns: integer('seohwa_turns').notNull().default(0),
  /** 이해인 자유 상담 최초 3턴 중 쓴 수 */
  haeinTurns: integer('haein_turns').notNull().default(0),
  /** 진실우: 계정당 첫 조사 무료를 썼는가 */
  kakaoFreeUsed: boolean('kakao_free_used').notNull().default(false),
});

/** 진실우의 카톡 조사: 기기에서 집계한 숫자와 AI 해설 (원문 없음) */
export const kakaoCases = pgTable('kakao_cases', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  roomRef: uuid('room_ref'),
  tier: text('tier').notNull(),
  validCount: integer('valid_count').notNull(),
  benefit: text('benefit').notNull(),
  paid: integer('paid').notNull().default(0),
  explainUsed: boolean('explain_used').notNull().default(false),
  contentEnc: bytea('content_enc').notNull(),
  createdAt: at('created_at').notNull().defaultNow(),
});

/** 서화 결혼운 상세 풀이: 같은 원국·같은 조회 기간의 결과 한 건 */
export const seohwaMarriage = pgTable(
  'seohwa_marriage',
  {
    actorId: uuid('actor_id').notNull(),
    conditionSig: text('condition_sig').notNull(),
    period: text('period').notNull(),
    owned: text('owned').notNull().default(''),
    fullReport: boolean('full_report').notNull().default(false),
    paid: integer('paid').notNull().default(0),
    contentEnc: bytea('content_enc').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.actorId, t.conditionSig, t.period] })],
);

/** 이해인 선생님의 두 사람 성향 비교 결과 */
export const haeinCompares = pgTable('haein_compares', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  mode: text('mode').notNull(),
  paid: integer('paid').notNull().default(0),
  /** 유료 결과의 설명 1회를 썼는가 */
  explainUsed: boolean('explain_used').notNull().default(false),
  contentEnc: bytea('content_enc').notNull(),
  createdAt: at('created_at').notNull().defaultNow(),
});

/** 상담사별 전용 4턴 중 쓴 수 */
export const counselorTurns = pgTable(
  'counselor_turns',
  {
    actorId: uuid('actor_id').notNull(),
    character: text('character').notNull(),
    used: integer('used').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.actorId, t.character] })],
);

/** 아르카 타로 회차: 서버가 추첨한 카드 배열과 확정 여부 */
export const tarotRounds = pgTable('tarot_rounds', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  roomRef: uuid('room_ref'),
  product: text('product').notNull(),
  originId: uuid('origin_id'),
  kstDate: date('kst_date', { mode: 'string' }).notNull(),
  cards: jsonb('cards').$type<{ id: number; reversed: boolean }[]>().notNull(),
  revealedAt: at('revealed_at'),
  benefit: text('benefit').notNull(),
  price: integer('price').notNull().default(0),
  questionEnc: bytea('question_enc'),
  lastStatus: text('last_status'),
  readingEnc: bytea('reading_enc'),
  paid: integer('paid'),
  confirmedAt: at('confirmed_at'),
  explainUsed: boolean('explain_used').notNull().default(false),
  createdAt: at('created_at').notNull().defaultNow(),
});

/** 아르카 후속 채팅의 답 (요청 ID 별 한 건) */
export const tarotTurns = pgTable('tarot_turns', {
  id: uuid('id').primaryKey(),
  actorId: uuid('actor_id').notNull(),
  roundId: uuid('round_id').notNull(),
  contentEnc: bytea('content_enc').notNull(),
  paid: integer('paid'),
  counted: text('counted'),
  createdAt: at('created_at').notNull().defaultNow(),
});
