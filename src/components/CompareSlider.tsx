import React, { useState } from 'react';

interface CompareSliderProps {
  leftSrc: string;
  rightSrc: string;
  leftLabel: string;
  rightLabel: string;
  caption: string;
}

export const CompareSlider: React.FC<CompareSliderProps> = ({
  leftSrc,
  rightSrc,
  leftLabel,
  rightLabel,
  caption,
}) => {
  const [pos, setPos] = useState(50);

  return (
    <div className="compare-wrap">
      <div className="compare-stage">
        <img src={rightSrc} alt={rightLabel} className="compare-img" draggable={false} />
        <div
          className="compare-overlay"
          style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
        >
          <img src={leftSrc} alt={leftLabel} className="compare-img" draggable={false} />
        </div>
        <div className="compare-divider" style={{ left: `${pos}%` }}>
          <div className="compare-handle">‹›</div>
        </div>
        <span className="compare-badge compare-badge-left">{leftLabel}</span>
        <span className="compare-badge compare-badge-right">{rightLabel}</span>
        <input
          type="range"
          min={2}
          max={98}
          value={pos}
          onChange={(e) => setPos(Number(e.target.value))}
          aria-label="Kéo thanh so sánh Trước và Sau"
          className="compare-range"
        />
      </div>
      <p className="compare-caption">{caption}</p>
    </div>
  );
};
