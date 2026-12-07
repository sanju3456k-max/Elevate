import React from 'react';

interface HtmlNotesSplitDividerProps {
  isResizing: boolean;
  onStartResize: (e: React.MouseEvent | React.TouchEvent | React.PointerEvent) => void;
}

export const HtmlNotesSplitDivider: React.FC<HtmlNotesSplitDividerProps> = ({
  isResizing,
  onStartResize
}) => {
  return (
    <div
      onPointerDown={onStartResize}
      onMouseDown={onStartResize}
      onTouchStart={onStartResize}
      className={`split-divider relative select-none ${isResizing ? 'active' : ''}`}
      title="Drag to resize Editor and Preview panes"
      style={{
        width: '8px',
        flex: '0 0 8px',
        minWidth: '8px',
        maxWidth: '8px',
        zIndex: 30,
        touchAction: 'none',
      }}
    >
      {/* Expanded invisible touch target (28px wide) for effortless finger/stylus dragging on Android tablets */}
      <div
        aria-hidden="true"
        className="absolute inset-y-0 -left-2.5 -right-2.5 z-30"
        style={{ touchAction: 'none' }}
      />
      <div className="split-divider-handle pointer-events-none" />
    </div>
  );
};
