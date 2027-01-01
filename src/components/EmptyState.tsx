import { Play } from "lucide-react";

interface EmptyStateProps {
  demoStepCount: number;
  onStartDemo: () => void;
}

/** Hero shown on the empty board (IDLE, nothing loading). */
export function EmptyState({ demoStepCount, onStartDemo }: EmptyStateProps) {
  return (
    <div className="empty-layer">
      <div className="empty-inner">
        <div className="empty-copy">
          <p className="empty-eyebrow">
            <span className="eyebrow-rule" />
            极简黑板式算法教练
          </p>
          <h1>
            别听一屏大道理，
            <br />
            <span className="headline-mark">先看一笔。</span>
          </h1>
          <p className="empty-lead">
            教练每步只画一组板书、说一句完整的话。卡住了，就拿起红笔在图上圈出来，直接问。
          </p>
          <div className="empty-actions">
            <button type="button" className="empty-demo-btn" data-board-ui onClick={onStartDemo}>
              <span className="empty-demo-icon">
                <Play size={14} fill="currentColor" strokeWidth={0} />
              </span>
              看一段演示
              <span className="empty-demo-meta">合并果子 · {demoStepCount} 笔</span>
            </button>
            <span className="empty-hint">或在下方输入题目，回车开讲</span>
          </div>
        </div>

        <div className="empty-sketch" aria-hidden="true">
          <svg viewBox="0 0 348 264" role="presentation">
            <rect
              x="10"
              y="8"
              width="328"
              height="248"
              rx="20"
              fill="#fffdf7"
              stroke="#e6dcc8"
              strokeWidth="1.6"
            />
            <text x="34" y="42" className="sketch-kicker">
              教练的板书节奏
            </text>
            <path
              d="M33 54c42-4 94-4 146 0"
              fill="none"
              stroke="#e8dfcc"
              strokeWidth="2"
              strokeLinecap="round"
            />

            <g transform="rotate(-2 174 126)">
              <path
                d="M38 98c1-5 6-7 13-7h48c8 0 12 2 12 8v38c0 6-4 8-12 8H52c-9 0-14-3-14-9z"
                fill="#e7f0fa"
                stroke="#1971c2"
                strokeWidth="2.4"
                strokeLinejoin="round"
              />
              <text x="75" y="125" textAnchor="middle" className="sketch-node">
                痛点
              </text>

              <path
                d="M148 99c1-5 6-7 13-7h46c8 0 12 2 12 8v38c0 6-4 8-12 8h-46c-9 0-14-3-14-9z"
                fill="#fff3df"
                stroke="#e8590c"
                strokeWidth="2.4"
                strokeLinejoin="round"
              />
              <text x="184" y="125" textAnchor="middle" className="sketch-node">
                试错
              </text>

              <path
                d="M256 99c1-5 6-7 13-7h44c8 0 12 2 12 8v38c0 6-4 8-12 8h-44c-9 0-14-3-14-9z"
                fill="#e6f4f1"
                stroke="#0c8599"
                strokeWidth="2.4"
                strokeLinejoin="round"
              />
              <text x="290" y="125" textAnchor="middle" className="sketch-node">
                转向
              </text>
            </g>

            <path
              d="M126 112c7-3 12-2 17 1m-6-6 6 6-7 4"
              fill="none"
              stroke="#55635b"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M233 112c7-3 12-2 17 1m-6-6 6 6-7 4"
              fill="none"
              stroke="#55635b"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* hand-drawn red circle around “试错” */}
            <path
              d="M140 120c-6-24 20-40 52-38 29 2 46 17 43 38-3 22-27 34-56 32-27-2-43-15-39-38"
              fill="none"
              stroke="#e03131"
              strokeWidth="4"
              strokeLinecap="round"
              opacity="0.92"
            />
            <path
              d="M143 107c8-17 32-27 59-23 22 3 35 14 35 28"
              fill="none"
              stroke="#e03131"
              strokeWidth="2.2"
              strokeLinecap="round"
              opacity="0.72"
            />
            <text x="243" y="81" className="sketch-question">
              ?
            </text>

            <text x="34" y="196" className="sketch-caption">
              一次只走一步，说完就停。
            </text>
            <g transform="rotate(-3 100 222)">
              <rect x="34" y="209" width="108" height="28" rx="7" fill="#fff1b8" />
              <text x="88" y="228" textAnchor="middle" className="sketch-sticky">
                卡住就圈出来
              </text>
            </g>
            <path
              d="M188 222c30 5 63 5 98-1"
              fill="none"
              stroke="#d8cdb6"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray="3 7"
            />
            <g transform="rotate(24 300 214)">
              <rect x="284" y="208" width="42" height="9" rx="4.5" fill="#e03131" />
              <path d="M326 208l8 3v4l-8 3z" fill="#f3c1b8" />
              <rect x="274" y="208" width="12" height="9" rx="3" fill="#2c3a33" />
            </g>
          </svg>
        </div>
      </div>
    </div>
  );
}
