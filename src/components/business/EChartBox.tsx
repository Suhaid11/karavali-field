import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';

echarts.use([
  LineChart,
  BarChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  AriaComponent,
  CanvasRenderer,
]);

interface EChartBoxProps {
  option: EChartsCoreOption;
  ariaLabel: string;
  height?: number;
  onPointClick?: (params: { name?: string; seriesName?: string; dataIndex?: number }) => void;
}

/**
 * Modular Apache ECharts 6.1.0 wrapper with ResizeObserver, strict unmount dispose(),
 * keyboard-focusable container, and ARIA description.
 */
export function EChartBox({ option, ariaLabel, height = 260, onPointClick }: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const clickHandlerRef = useRef(onPointClick);
  clickHandlerRef.current = onPointClick;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    chartRef.current = chart;

    chart.on('click', (params: unknown) => {
      const p = params as { name?: string; seriesName?: string; dataIndex?: number };
      clickHandlerRef.current?.(p);
    });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!chartRef.current) return;
    chartRef.current.setOption(option, { notMerge: true });
  }, [option]);

  return (
    <div
      ref={containerRef}
      role="img"
      tabIndex={0}
      aria-label={ariaLabel}
      style={{ height }}
      className="w-full max-w-full overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-lg"
    />
  );
}
