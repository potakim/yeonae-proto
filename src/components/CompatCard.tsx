import SaveAnalysisButton from './SaveAnalysisButton';
import { josa } from '../lib/compat/compat';
import TalismanOffer, { type TalismanState, type TalismanSuggestRes } from './TalismanOffer';

/** 채팅 안에 남는 궁합 결과 (대화 기록에 함께 저장된다). 풀이 문장은 서화의 궁합 단계 답변이다 */
export interface CompatCardData {
  label: string;
  score: number;
  grade: string;
  /** 결과 ID — 부적 제안 상태를 이 결과에 묶는다 (이전에 저장된 결과에는 없다) */
  id?: string;
  /** 부적 제안·선택 상태 (노션 서화 1.7.5) */
  talisman?: TalismanState;
  /** 서화의 풀이 */
  text?: string;
  // 이전 형식(2026-12-14 이전에 저장된 결과)
  headline?: string;
  summary?: string;
  chemistry?: string;
  communication?: string;
  conflict?: string;
  advice?: string;
  closing?: string;
}
const legacyText = (d: CompatCardData) => [d.summary, d.chemistry, d.communication, d.conflict, d.advice, d.closing].filter(Boolean).join('\n\n');
export const compatTextOf = (d: CompatCardData) => d.text ?? legacyText(d);
/** '지훈과의', '그 사람과의' */
export const withLabel = (label: string) => `${josa(label, '과/와')}의`;
/**
 * 다른 상담사에게 보낼 초안: 사용자의 말로 쓰고, 서화의 풀이는 인용으로 구분한다. 서화가 되물은 문장은 뺀다.
 * 사용자가 고친 뒤 직접 보낸다.
 */
export function handoffDraftOf(d: CompatCardData): string {
  const said = compatTextOf(d)
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .filter((x) => x && !x.endsWith('?'))
    .join(' ')
    .slice(0, 240);
  return `서화에게 ${withLabel(d.label)} 궁합을 봤어(${d.score}점). 서화가 해 준 말: “${said}”\n우리 둘의 차이를 어떻게 맞춰 가면 좋을지 얘기하고 싶어.`;
}

/**
 * 궁합 결과 (노션 서화 1.5·1.6): 채팅 안에서 결과를 보고 같은 방에서 이어 간다.
 * 하단 행동: 서화에게 더 물어보기(초안만 채움) · 기훈과 우리 둘의 차이 풀어보기(전달 내용 확인 후 이동) · 결과 저장
 */
export default function CompatCard({
  data,
  onAsk,
  onHandoff,
  talisman,
}: {
  data: CompatCardData;
  onAsk?: () => void;
  onHandoff?: () => void;
  /** 부적 제안 (서화 궁합 결과에만). auto: 이 결과에서 자동 제안을 해도 되는지 */
  talisman?: { auto: boolean; suggest: () => Promise<TalismanSuggestRes>; onChange: (next: TalismanState) => void; issue?: Parameters<typeof TalismanOffer>[0]['issue']; onContinue?: () => void };
}) {
  const text = compatTextOf(data);
  return (
    <article className="compat-card" aria-label={`${withLabel(data.label)} 궁합`}>
      <header>
        <span className="compat-card-score">
          {data.score}
          <small>점</small>
        </span>
        <span>
          <strong>{data.headline ?? `${withLabel(data.label)} 궁합`}</strong>
          <em>
            {data.label} · {data.grade}
          </em>
        </span>
      </header>
      {text.split(/\n{2,}/).map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      <div className="compat-card-actions">
        {onAsk && (
          <button className="btn-secondary" onClick={onAsk}>
            서화에게 더 물어보기
          </button>
        )}
        {onHandoff && (
          <button className="btn-secondary" onClick={onHandoff}>
            기훈과 우리 둘의 차이 풀어보기
          </button>
        )}
      </div>
      <SaveAnalysisButton
        type="match"
        sourceCharacter="saju-master"
        title="궁합 결과"
        partnerAlias={data.label === '그 사람' ? '' : data.label}
        summary={`궁합 ${data.score}점(${data.grade}). ${text.replace(/\s+/g, ' ')}`}
        data={{ score: data.score, grade: data.grade }}
      />
      {talisman && data.id && <TalismanOffer value={data.talisman} auto={talisman.auto} suggest={talisman.suggest} onChange={talisman.onChange} issue={talisman.issue} onContinue={talisman.onContinue} />}
      <p className="hint">AI가 사주 계산값을 바탕으로 쓴 풀이예요. 재미와 참고용으로 봐 주세요.</p>
    </article>
  );
}
