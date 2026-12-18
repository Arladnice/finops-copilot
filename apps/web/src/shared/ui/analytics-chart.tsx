"use client";

import { type KeyboardEvent, useId, useRef, useState } from "react";

export interface ChartSeriesPoint {
  label: string;
  value: number;
  hint?: string;
}

interface AnalyticsChartProps {
  title?: string;
  chartType: "line" | "bar";
  series: ChartSeriesPoint[];
  valueFormatter?: (value: number) => string;
  height?: number;
  accentColor?: "sky" | "rose" | "emerald";
}

const ACCENT_PALETTE = {
  sky: {
    stroke: "#38bdf8",
    fillStart: "rgba(56, 189, 248, 0.32)",
    fillEnd: "rgba(56, 189, 248, 0.02)",
    bar: "#0ea5e9",
  },
  rose: {
    stroke: "#fb7185",
    fillStart: "rgba(251, 113, 133, 0.32)",
    fillEnd: "rgba(251, 113, 133, 0.02)",
    bar: "#f43f5e",
  },
  emerald: {
    stroke: "#34d399",
    fillStart: "rgba(52, 211, 153, 0.32)",
    fillEnd: "rgba(52, 211, 153, 0.02)",
    bar: "#10b981",
  },
};

interface ChartCoordinate {
  x: number;
  y: number;
  point: ChartSeriesPoint;
}

function formatYAxisTick(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(value));
}

function buildChartGeometry(series: ChartSeriesPoint[], width: number, height: number) {
  const padLeft = 52;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 28;
  const innerWidth = width - padLeft - padRight;
  const innerHeight = height - padTop - padBottom;

  let maxVal = 0;
  for (const pt of series) {
    if (pt.value > maxVal) maxVal = pt.value;
  }
  const safeMax = maxVal > 0 ? maxVal * 1.12 : 1;

  const coordinates: ChartCoordinate[] = series.map((pt, index) => ({
    x: series.length === 1 ? padLeft + innerWidth / 2 : padLeft + (index / Math.max(series.length - 1, 1)) * innerWidth,
    y: padTop + innerHeight - (pt.value / safeMax) * innerHeight,
    point: pt,
  }));

  const linePath = coordinates
    .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");
  const firstCoord = coordinates[0];
  const lastCoord = coordinates[coordinates.length - 1];
  const areaPath =
    firstCoord && lastCoord
      ? `${linePath} L ${lastCoord.x.toFixed(1)} ${(padTop + innerHeight).toFixed(1)} L ${firstCoord.x.toFixed(1)} ${(padTop + innerHeight).toFixed(1)} Z`
      : "";

  return { padLeft, padRight, padTop, innerWidth, innerHeight, safeMax, coordinates, linePath, areaPath };
}

function ChartHeader({
  title,
  activeCoord,
  valueFormatter,
}: {
  title?: string;
  activeCoord: ChartCoordinate | null;
  valueFormatter: (value: number) => string;
}) {
  return (
    <div className="space-y-1 text-xs">
      {title ? <div className="font-medium text-slate-300">{title}</div> : null}
      <div className="flex h-6 items-center justify-end">
        {activeCoord ? (
          <span className="inline-flex h-6 max-w-full items-center truncate rounded bg-slate-800 px-2 font-mono text-[11px] whitespace-nowrap text-slate-200 tabular-nums">
            {activeCoord.point.label}: {valueFormatter(activeCoord.point.value)}
            {activeCoord.point.hint ? ` · ${activeCoord.point.hint}` : ""}
          </span>
        ) : (
          <span className="inline-flex h-6 items-center text-[11px] whitespace-nowrap text-slate-500">
            Наведите на точку для деталей
          </span>
        )}
      </div>
    </div>
  );
}

export function AnalyticsChart({
  title,
  chartType,
  series,
  valueFormatter = (v) => String(v),
  height = 200,
  accentColor = "sky",
}: AnalyticsChartProps) {
  const gradientId = useId();
  const pointRefs = useRef<Array<SVGRectElement | null>>([]);
  const [prevSeries, setPrevSeries] = useState(series);
  const [prevChartType, setPrevChartType] = useState(chartType);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [rovingIndex, setRovingIndex] = useState(0);

  if (prevSeries !== series || prevChartType !== chartType) {
    setPrevSeries(series);
    setPrevChartType(chartType);
    setHoveredIndex(null);
    setSelectedIndex(null);
    setFocusedIndex(null);
    setRovingIndex(0);
  }

  if (series.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center rounded-lg border border-slate-800 bg-slate-950/60 text-xs text-slate-500">
        Нет данных для отображения графика
      </div>
    );
  }

  const width = 640;
  const geometry = buildChartGeometry(series, width, height);
  const palette = ACCENT_PALETTE[accentColor];
  const safeRovingIndex = Math.min(Math.max(rovingIndex, 0), series.length - 1);
  const activeIndex = hoveredIndex ?? selectedIndex;
  const activeCoord = activeIndex !== null ? (geometry.coordinates[activeIndex] ?? null) : null;
  const barWidth = Math.max(8, Math.min(36, (geometry.innerWidth / series.length) * 0.62));
  const labelStride = series.length > 10 ? Math.ceil(series.length / 6) : 1;

  const yAxisTicks = [
    { ratio: 0, label: formatYAxisTick(0) },
    { ratio: 0.5, label: formatYAxisTick(geometry.safeMax * 0.5) },
    { ratio: 1, label: formatYAxisTick(geometry.safeMax) },
  ];

  const handleToggleSelect = (idx: number) => {
    setRovingIndex(idx);
    setSelectedIndex((prev) => (prev === idx ? null : idx));
  };

  const focusPointAt = (nextIndex: number) => {
    const clamped = Math.max(0, Math.min(series.length - 1, nextIndex));
    setRovingIndex(clamped);
    setSelectedIndex(clamped);
    setFocusedIndex(clamped);
    pointRefs.current[clamped]?.focus();
  };

  const handlePointKeyDown = (event: KeyboardEvent<SVGRectElement>, idx: number) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      handleToggleSelect(idx);
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusPointAt(idx + 1);
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusPointAt(idx - 1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      focusPointAt(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      focusPointAt(series.length - 1);
    }
  };

  return (
    <div className="space-y-2">
      <ChartHeader title={title} activeCoord={activeCoord} valueFormatter={valueFormatter} />

      <div className="relative w-full overflow-hidden rounded-lg border border-slate-800/80 bg-slate-950/60 p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full select-none"
          role="group"
          aria-label={title ?? "График"}
          onMouseLeave={() => setHoveredIndex(null)}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={palette.fillStart} />
              <stop offset="100%" stopColor={palette.fillEnd} />
            </linearGradient>
          </defs>

          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const yPos = geometry.padTop + geometry.innerHeight * (1 - ratio);
            return (
              <line
                key={ratio}
                x1={geometry.padLeft}
                y1={yPos}
                x2={width - geometry.padRight}
                y2={yPos}
                stroke="rgba(148, 163, 184, 0.12)"
                strokeDasharray="3 3"
              />
            );
          })}

          {yAxisTicks.map((tick) => {
            const yPos = geometry.padTop + geometry.innerHeight * (1 - tick.ratio);
            return (
              <text
                key={`y-tick-${tick.ratio}`}
                data-testid={`y-axis-tick-${tick.ratio}`}
                x={geometry.padLeft - 8}
                y={yPos + 3}
                textAnchor="end"
                fill="#64748b"
                fontSize="10"
              >
                {tick.label}
              </text>
            );
          })}

          {chartType === "line" ? (
            <>
              <path d={geometry.areaPath} fill={`url(#${gradientId})`} />
              <path d={geometry.linePath} fill="none" stroke={palette.stroke} strokeWidth="2.5" strokeLinecap="round" />
              {geometry.coordinates.map((c, idx) => {
                const isActive = activeIndex === idx;
                const isFocused = focusedIndex === idx;
                return (
                  <g key={`${c.point.label}-${c.x.toFixed(1)}`}>
                    {isFocused ? (
                      <>
                        <line
                          x1={c.x}
                          y1={geometry.padTop}
                          x2={c.x}
                          y2={geometry.padTop + geometry.innerHeight}
                          stroke="#38bdf8"
                          strokeOpacity={0.55}
                          strokeWidth={1.5}
                          strokeDasharray="3 2"
                          pointerEvents="none"
                        />
                        <circle
                          data-testid="chart-focus-indicator"
                          cx={c.x}
                          cy={c.y}
                          r={8}
                          fill="none"
                          stroke="#f8fafc"
                          strokeWidth={2}
                          pointerEvents="none"
                        />
                      </>
                    ) : null}
                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={isActive ? 5 : 3}
                      fill={isActive ? "#f8fafc" : palette.stroke}
                      stroke={palette.stroke}
                      strokeWidth={isActive ? 2 : 0}
                    />
                    <rect
                      ref={(node) => {
                        pointRefs.current[idx] = node;
                      }}
                      x={c.x - Math.max(10, geometry.innerWidth / Math.max(series.length - 1, 1) / 2)}
                      y={geometry.padTop}
                      width={Math.max(20, geometry.innerWidth / Math.max(series.length - 1, 1))}
                      height={geometry.innerHeight}
                      fill="transparent"
                      tabIndex={idx === safeRovingIndex ? 0 : -1}
                      role="button"
                      aria-pressed={selectedIndex === idx}
                      aria-label={`${c.point.label}: ${valueFormatter(c.point.value)}`}
                      className="cursor-pointer focus-visible:outline-2 focus-visible:outline-sky-300"
                      onMouseEnter={() => setHoveredIndex(idx)}
                      onClick={() => handleToggleSelect(idx)}
                      onFocus={() => {
                        setRovingIndex(idx);
                        setSelectedIndex(idx);
                        setFocusedIndex(idx);
                      }}
                      onBlur={() => {
                        setFocusedIndex((prev) => (prev === idx ? null : prev));
                        setSelectedIndex((prev) => (prev === idx ? null : prev));
                      }}
                      onKeyDown={(e) => handlePointKeyDown(e, idx)}
                    />
                  </g>
                );
              })}
            </>
          ) : (
            geometry.coordinates.map((c, idx) => {
              const slotWidth = geometry.innerWidth / series.length;
              const slotX = geometry.padLeft + idx * slotWidth;
              const barX = slotX + (slotWidth - barWidth) / 2;
              const barHeight = Math.max(2, (c.point.value / geometry.safeMax) * geometry.innerHeight);
              const barY = geometry.padTop + geometry.innerHeight - barHeight;
              const isActive = activeIndex === idx;
              const isFocused = focusedIndex === idx;
              return (
                <g key={`${c.point.label}-${c.x.toFixed(1)}`} onMouseEnter={() => setHoveredIndex(idx)}>
                  <rect
                    ref={(node) => {
                      pointRefs.current[idx] = node;
                    }}
                    x={slotX}
                    y={geometry.padTop}
                    width={slotWidth}
                    height={geometry.innerHeight}
                    fill="transparent"
                    tabIndex={idx === safeRovingIndex ? 0 : -1}
                    role="button"
                    aria-pressed={selectedIndex === idx}
                    aria-label={`${c.point.label}: ${valueFormatter(c.point.value)}`}
                    className="cursor-pointer focus-visible:outline-2 focus-visible:outline-sky-300"
                    onClick={() => handleToggleSelect(idx)}
                    onFocus={() => {
                      setRovingIndex(idx);
                      setSelectedIndex(idx);
                      setFocusedIndex(idx);
                    }}
                    onBlur={() => {
                      setFocusedIndex((prev) => (prev === idx ? null : prev));
                      setSelectedIndex((prev) => (prev === idx ? null : prev));
                    }}
                    onKeyDown={(e) => handlePointKeyDown(e, idx)}
                  />
                  <rect
                    x={barX}
                    y={barY}
                    width={barWidth}
                    height={barHeight}
                    rx={4}
                    fill={palette.bar}
                    opacity={isActive ? 1 : 0.8}
                    pointerEvents="none"
                  />
                  {isFocused ? (
                    <rect
                      data-testid="chart-focus-indicator"
                      x={barX - 2}
                      y={barY - 2}
                      width={barWidth + 4}
                      height={barHeight + 4}
                      rx={5}
                      fill="none"
                      stroke="#f8fafc"
                      strokeWidth={2}
                      pointerEvents="none"
                    />
                  ) : null}
                </g>
              );
            })
          )}

          {geometry.coordinates.map((c, idx) => {
            if (idx % labelStride !== 0 && idx !== geometry.coordinates.length - 1) {
              return null;
            }
            const slotCenter =
              chartType === "bar"
                ? geometry.padLeft +
                  idx * (geometry.innerWidth / series.length) +
                  geometry.innerWidth / series.length / 2
                : c.x;
            return (
              <text
                key={`lbl-${c.point.label}-${c.x.toFixed(1)}`}
                x={slotCenter}
                y={height - 8}
                textAnchor="middle"
                fill="#64748b"
                fontSize="10"
              >
                {c.point.label.slice(0, 10)}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
