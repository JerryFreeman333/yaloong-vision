import React from 'react';
import './graphics-recovery.css';

export function GraphicsRecovery({message,onDrawing,onRetry}) {
  return <div className="graphics-recovery" role="alert">
    <p>{message}</p>
    <div><button onClick={onDrawing}>查看本地工艺图</button>
      <button onClick={onRetry}>重试三维工位</button>
      <a href="./?return=gallery">返回功能图库</a></div>
  </div>;
}
