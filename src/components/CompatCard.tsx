import SaveAnalysisButton from './SaveAnalysisButton';

/** 채팅 안에 남는 궁합 결과 (대화 기록에 함께 저장된다) */
export interface CompatCardData {
  label: string;
  score: number;
  grade: string;
  meaning: string;
  headline: string;
  summary: string;
  chemistry: string;
  communication: string;
  conflict: string;
  advice: string;
  closing: string;
}

/** 궁합 결과 카드 (노션 서화 1.5·1.6): 채팅 안에서 결과를 보고 같은 방에서 이어 묻는다 */
export default function CompatCard({ data }: { data: CompatCardData }) {
  const blocks: [string, string][] = [
    ['총평', data.summary],
    ['끌림과 잘 맞는 점', data.chemistry],
    ['대화와 생활', data.communication],
    ['부딪히는 지점', data.conflict],
    ['서화의 조언', data.advice],
  ];
  return (
    <article className="compat-card" aria-label={`${data.label}와의 궁합`}>
      <header>
        <span className="compat-card-score">
          {data.score}
          <small>점</small>
        </span>
        <span>
          <strong>{data.headline}</strong>
          <em>
            {data.label} · {data.grade}
          </em>
        </span>
      </header>
      {blocks
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <div key={k} className="reading-block">
            <div className="reading-label">{k}</div>
            <p>{v}</p>
          </div>
        ))}
      {data.closing && <p className="closing">“{data.closing}”</p>}
      <SaveAnalysisButton
        type="match"
        sourceCharacter="saju-master"
        title="궁합 결과"
        partnerAlias={data.label === '그 사람' ? '' : data.label}
        summary={`궁합 ${data.score}점(${data.grade}). ${data.summary}`}
        data={{ score: data.score, grade: data.grade }}
      />
      <p className="hint">AI가 사주 계산값을 바탕으로 쓴 풀이예요. 재미와 참고용으로 봐 주세요.</p>
    </article>
  );
}
