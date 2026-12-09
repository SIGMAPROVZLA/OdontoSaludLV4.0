import React, { useMemo } from 'react';
import { generateQrMatrix, qrMatrixToSvgPath } from '../../utils/qrSvg';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  className?: string;
  ariaLabel?: string;
}

export const QrCodeSvg: React.FC<QrCodeSvgProps> = ({
  value,
  size = 160,
  className = '',
  ariaLabel = 'Código QR',
}) => {
  const { viewBoxSize, pathData } = useMemo(() => {
    const matrix = generateQrMatrix(value);
    const quiet = 2;
    return {
      viewBoxSize: matrix.length + quiet * 2,
      pathData: qrMatrixToSvgPath(matrix),
    };
  }, [value]);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`-2 -2 ${viewBoxSize} ${viewBoxSize}`}
      role="img"
      aria-label={ariaLabel}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect x={-2} y={-2} width={viewBoxSize} height={viewBoxSize} fill="#ffffff" />
      <path d={pathData} fill="#0f172a" />
    </svg>
  );
};
