import { Icon, type IconName } from './Icon';

export type Tab = 'home' | 'talk' | 'intro' | 'my';

/** 하단 탭은 홈·대화·마이 세 개다 (노션 최종기획안 1.1) */
const TABS: { key: Tab; label: string; icon: IconName }[] = [
  { key: 'home', label: '홈', icon: 'house' },
  { key: 'talk', label: '대화', icon: 'message' },
  { key: 'my', label: '마이', icon: 'user' },
];

export default function BottomTab({ active, onChange }: { active: Tab; onChange: (t: Tab) => void }) {
  return (
    <nav className="bottom-tab" aria-label="하단 탭">
      {TABS.map((t) => (
        <button key={t.key} className={active === t.key ? 'active' : ''} onClick={() => onChange(t.key)} aria-current={active === t.key ? 'page' : undefined}>
          <span className="tab-icon" aria-hidden>
            <Icon name={t.icon} size={22} />
          </span>
          <span className="tab-label">{t.label}</span>
        </button>
      ))}
    </nav>
  );
}
