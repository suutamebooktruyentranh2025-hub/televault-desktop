/**
 * Compute responsive SVG coordinates for DashboardUploadChart at a fixed compact height.
 *
 * @param {{
 *   points?: Array<{ date?: string, fileCount?: number, bytes?: number }>,
 *   mode?: 'count' | 'bytes',
 *   containerWidth?: number,
 *   height?: number,
 * }} opts
 */
export function computeChartLayout({
  points = [],
  mode = 'count',
  containerWidth = 640,
  height = 128,
} = {}) {
  const safePoints = Array.isArray(points) ? points : [];
  const width = Math.max(280, Math.round(Number(containerWidth) || 640));
  const padLeft = 42;
  const padRight = 14;
  const padTop = 12;
  const padBottom = 22;
  const chartW = Math.max(1, width - padLeft - padRight);
  const chartH = Math.max(1, height - padTop - padBottom);

  const values = safePoints.map((d) => Number(mode === 'bytes' ? d?.bytes : d?.fileCount) || 0);
  const max = Math.max(1, ...values);
  const hasData = values.some((v) => v > 0);

  const coords = values.map((v, i) => {
    const x = padLeft + (i / Math.max(1, values.length - 1)) * chartW;
    const y = padTop + chartH - (v / max) * chartH;
    return { x, y, v, data: safePoints[i] };
  });

  const polyline = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const areaPolygon =
    coords.length > 0
      ? `${padLeft},${padTop + chartH} ${polyline} ${width - padRight},${padTop + chartH}`
      : '';

  return {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    chartW,
    chartH,
    max,
    hasData,
    coords,
    polyline,
    areaPolygon,
  };
}
