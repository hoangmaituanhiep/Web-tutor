import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ExamTest, Submission, TestCategory } from '../types/exam';
import { formatScoreValue } from '../utils/grading';

type CategoryFilter = 'all' | TestCategory;
type ChartMode = 'trend' | 'average';

interface StudentGradeChartProps {
  tests: ExamTest[];
  submissions: Submission[];
  loading?: boolean;
  onViewSubmission: (submission: Submission) => void;
}

interface GradedPoint {
  submission: Submission;
  category: TestCategory;
  percent: number;
  timestamp: number;
  shortDate: string;
}

interface CategoryStyle {
  label: string;
  stroke: string;
  fill: string;
  pointStroke: string;
  strokeWidth: number;
  dashArray?: string;
  barFill: string;
  barStroke: string;
  shape: 'circle' | 'square' | 'diamond' | 'triangle' | 'ring';
}

const CATEGORY_ORDER: TestCategory[] = [
  'IELTS Reading',
  'IELTS Listening',
  'Writing',
  'General English',
  'Mixed',
];

const CATEGORY_STYLES: Record<TestCategory, CategoryStyle> = {
  'IELTS Reading': {
    label: 'Reading',
    stroke: '#4A5759',
    fill: '#4A5759',
    pointStroke: '#FFFFFF',
    strokeWidth: 2.5,
    barFill: '#4A5759',
    barStroke: '#4A5759',
    shape: 'circle',
  },
  'IELTS Listening': {
    label: 'Listening',
    stroke: '#B0C4B1',
    fill: '#B0C4B1',
    pointStroke: '#4A5759',
    strokeWidth: 2.75,
    barFill: '#B0C4B1',
    barStroke: '#4A5759',
    shape: 'square',
  },
  Writing: {
    label: 'Writing',
    stroke: '#EDAFB8',
    fill: '#EDAFB8',
    pointStroke: '#4A5759',
    strokeWidth: 2.75,
    barFill: '#EDAFB8',
    barStroke: '#4A5759',
    shape: 'diamond',
  },
  'General English': {
    label: 'General',
    stroke: '#4A5759',
    fill: '#F7E1D7',
    pointStroke: '#4A5759',
    strokeWidth: 2,
    dashArray: '6 4',
    barFill: '#F7E1D7',
    barStroke: '#4A5759',
    shape: 'triangle',
  },
  Mixed: {
    label: 'Mixed',
    stroke: '#B0C4B1',
    fill: '#DEDBD2',
    pointStroke: '#4A5759',
    strokeWidth: 2.25,
    dashArray: '3 3',
    barFill: '#DEDBD2',
    barStroke: '#4A5759',
    shape: 'ring',
  },
};

function inferCategory(sub: Submission, test?: ExamTest): TestCategory {
  if (test?.category) return test.category;
  const types = new Set(sub.results.map((r) => r.questionType));
  if (types.size === 0) return 'Mixed';
  if (types.size === 1 && types.has('writing')) return 'Writing';
  const hasWriting = types.has('writing');
  const hasListening = types.has('form_table') || types.has('map_labeling');
  const hasReading =
    types.has('tfng') || types.has('ynng') || types.has('matching_headings');
  const kindCount = [hasWriting, hasListening, hasReading].filter(Boolean).length;
  if (kindCount > 1) return 'Mixed';
  if (hasWriting) return 'Writing';
  if (hasListening) return 'IELTS Listening';
  if (hasReading) return 'IELTS Reading';
  return 'General English';
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function computeTicks(maxValue: number, isPercent: boolean): number[] {
  if (isPercent) return [0, 25, 50, 75, 100];
  if (maxValue === 9) return [0, 3, 6, 9];
  if (maxValue === 10) return [0, 2.5, 5, 7.5, 10];
  if (maxValue <= 0) return [0, 1];
  const step = maxValue / 4;
  return [0, step, step * 2, step * 3, maxValue].map(
    (v) => Math.round(v * 100) / 100
  );
}

function renderMarker(
  shape: CategoryStyle['shape'],
  cx: number,
  cy: number,
  r: number,
  fill: string,
  stroke: string,
  strokeWidth = 1.5
) {
  switch (shape) {
    case 'square':
      return (
        <rect
          x={cx - r * 0.85}
          y={cy - r * 0.85}
          width={r * 1.7}
          height={r * 1.7}
          rx={1.5}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      );
    case 'diamond':
      return (
        <polygon
          points={`${cx},${cy - r * 1.15} ${cx + r * 1.15},${cy} ${cx},${cy + r * 1.15} ${cx - r * 1.15},${cy}`}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      );
    case 'triangle':
      return (
        <polygon
          points={`${cx},${cy - r * 1.1} ${cx + r * 1.05},${cy + r * 0.9} ${cx - r * 1.05},${cy + r * 0.9}`}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      );
    case 'ring':
      return (
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth + 0.5}
        />
      );
    case 'circle':
    default:
      return (
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      );
  }
}

export const StudentGradeChart: React.FC<StudentGradeChartProps> = ({
  tests,
  submissions,
  loading = false,
  onViewSubmission,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<CategoryFilter>('all');
  const [chartMode, setChartMode] = useState<ChartMode>('trend');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(760);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const hasSubmissions = submissions.length > 0;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.max(320, Math.floor(el.getBoundingClientRect().width));
      setChartWidth(next);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasSubmissions, loading]);

  const testsById = useMemo(() => {
    const map = new Map<string, ExamTest>();
    for (const test of tests) {
      map.set(test.id, test);
    }
    return map;
  }, [tests]);

  const { allGraded, pendingCounts, gradedCounts } = useMemo(() => {
    const graded: GradedPoint[] = [];
    const pending: Record<TestCategory, number> = {
      'IELTS Reading': 0,
      'IELTS Listening': 0,
      Writing: 0,
      'General English': 0,
      Mixed: 0,
    };
    const counts: Record<TestCategory, number> = {
      'IELTS Reading': 0,
      'IELTS Listening': 0,
      Writing: 0,
      'General English': 0,
      Mixed: 0,
    };

    for (const sub of submissions) {
      const category = inferCategory(sub, testsById.get(sub.testId));
      if (sub.gradingStatus === 'pending_review') {
        pending[category] += 1;
        continue;
      }
      const ratio = sub.maxScale > 0 ? sub.scaledScore / sub.maxScale : 0;
      const percent = Math.max(0, Math.min(100, Math.round(ratio * 1000) / 10));
      const parsedTime = new Date(sub.submittedAt).getTime();
      graded.push({
        submission: sub,
        category,
        percent,
        timestamp: Number.isFinite(parsedTime) ? parsedTime : 0,
        shortDate: formatShortDate(sub.submittedAt),
      });
      counts[category] += 1;
    }

    graded.sort((a, b) => a.timestamp - b.timestamp);
    return { allGraded: graded, pendingCounts: pending, gradedCounts: counts };
  }, [submissions, testsById]);

  const totalPending = useMemo(
    () =>
      CATEGORY_ORDER.reduce((sum, cat) => sum + pendingCounts[cat], 0),
    [pendingCounts]
  );

  const visiblePoints = useMemo(() => {
    if (selectedCategory === 'all') return allGraded;
    return allGraded.filter((p) => p.category === selectedCategory);
  }, [allGraded, selectedCategory]);

  const visiblePending =
    selectedCategory === 'all'
      ? totalPending
      : pendingCounts[selectedCategory];

  const scaleInfo = useMemo(() => {
    const source = chartMode === 'average' ? allGraded : visiblePoints;
    if (source.length === 0) {
      return { isPercent: true, maxValue: 100, ieltsHalfBand: false };
    }
    const firstMax = source[0].submission.maxScale;
    const uniformScale =
      firstMax > 0 && source.every((p) => p.submission.maxScale === firstMax);
    if (!uniformScale) {
      return { isPercent: true, maxValue: 100, ieltsHalfBand: false };
    }
    const allHalfBand = source.every((p) => p.submission.ieltsHalfBandRounding);
    return { isPercent: false, maxValue: firstMax, ieltsHalfBand: allHalfBand };
  }, [allGraded, visiblePoints, chartMode]);

  const summary = useMemo(() => {
    if (visiblePoints.length === 0) return null;
    if (scaleInfo.isPercent) {
      const avg =
        visiblePoints.reduce((acc, p) => acc + p.percent, 0) /
        visiblePoints.length;
      const best = Math.max(...visiblePoints.map((p) => p.percent));
      return {
        avgValue: avg,
        avgLabel: `${Math.round(avg)}%`,
        bestLabel: `${Math.round(best)}%`,
        count: visiblePoints.length,
      };
    }
    const avg =
      visiblePoints.reduce((acc, p) => acc + p.submission.scaledScore, 0) /
      visiblePoints.length;
    const best = Math.max(
      ...visiblePoints.map((p) => p.submission.scaledScore)
    );
    const fmt = (v: number) =>
      scaleInfo.ieltsHalfBand
        ? v.toFixed(1)
        : Number.isInteger(v)
          ? String(v)
          : v.toFixed(2).replace(/\.?0+$/, '');
    return {
      avgValue: avg,
      avgLabel: `${fmt(avg)}/${scaleInfo.maxValue}`,
      bestLabel: `${fmt(best)}/${scaleInfo.maxValue}`,
      count: visiblePoints.length,
    };
  }, [visiblePoints, scaleInfo]);

  const categoryAverages = useMemo(() => {
    return CATEGORY_ORDER.map((category) => {
      const items = allGraded.filter((p) => p.category === category);
      if (items.length === 0) {
        return { category, count: 0, value: 0, label: '—' };
      }
      if (scaleInfo.isPercent) {
        const avg =
          items.reduce((acc, p) => acc + p.percent, 0) / items.length;
        return {
          category,
          count: items.length,
          value: avg,
          label: `${Math.round(avg)}%`,
        };
      }
      const avg =
        items.reduce((acc, p) => acc + p.submission.scaledScore, 0) /
        items.length;
      return {
        category,
        count: items.length,
        value: avg,
        label: scaleInfo.ieltsHalfBand
          ? avg.toFixed(1)
          : Number.isInteger(avg)
            ? String(avg)
            : avg.toFixed(1),
      };
    });
  }, [allGraded, scaleInfo]);

  const presentCategories = useMemo(
    () => CATEGORY_ORDER.filter((cat) => gradedCounts[cat] > 0),
    [gradedCounts]
  );

  // SVG layout math
  const chartHeight = 250;
  const padTop = 24;
  const padRight = 22;
  const padBottom = 42;
  const padLeft = 44;
  const plotW = Math.max(180, chartWidth - padLeft - padRight);
  const plotH = chartHeight - padTop - padBottom;
  const ticks = computeTicks(scaleInfo.maxValue, scaleInfo.isPercent);

  const getY = (val: number) => {
    const ratio = scaleInfo.maxValue > 0 ? val / scaleInfo.maxValue : 0;
    return padTop + plotH * (1 - Math.max(0, Math.min(1, ratio)));
  };

  const getPointValue = (point: GradedPoint) =>
    scaleInfo.isPercent ? point.percent : point.submission.scaledScore;

  const plottedPoints = useMemo(() => {
    const count = visiblePoints.length;
    return visiblePoints.map((point, index) => {
      const x =
        count === 1
          ? padLeft + plotW / 2
          : padLeft + (index / (count - 1)) * plotW;
      const val = getPointValue(point);
      const y = getY(val);
      return { ...point, index, x, y, val };
    });
  }, [visiblePoints, padLeft, plotW, plotH, scaleInfo]);

  const seriesLines = useMemo(() => {
    const groups = new Map<TestCategory, typeof plottedPoints>();
    for (const pt of plottedPoints) {
      const list = groups.get(pt.category) ?? [];
      list.push(pt);
      groups.set(pt.category, list);
    }
    return CATEGORY_ORDER.filter((cat) => groups.has(cat)).map((cat) => ({
      category: cat,
      points: groups.get(cat)!,
      style: CATEGORY_STYLES[cat],
    }));
  }, [plottedPoints]);

  const activePoint = useMemo(
    () => plottedPoints.find((p) => p.submission.id === activeId) ?? null,
    [plottedPoints, activeId]
  );

  const maxXLabels = Math.max(2, Math.floor(plotW / 76));
  const labelStep =
    plottedPoints.length > maxXLabels
      ? Math.ceil(plottedPoints.length / maxXLabels)
      : 1;

  const tooltipBox = useMemo(() => {
    if (!activePoint) return null;
    const width = 208;
    const height = 66;
    const rawX =
      activePoint.x > padLeft + plotW * 0.6
        ? activePoint.x - width - 12
        : activePoint.x + 12;
    const x = Math.max(4, Math.min(chartWidth - width - 4, rawX));
    const rawY =
      activePoint.y < padTop + height + 14
        ? activePoint.y + 12
        : activePoint.y - height - 12;
    const y = Math.max(4, Math.min(chartHeight - height - 4, rawY));
    const rawTitle = activePoint.submission.testTitle;
    const title =
      rawTitle.length > 26 ? `${rawTitle.slice(0, 25).trimEnd()}…` : rawTitle;
    const meta = `${CATEGORY_STYLES[activePoint.category].label}${
      activePoint.shortDate ? ` · ${activePoint.shortDate}` : ''
    }`;
    const scaled = `${formatScoreValue(
      activePoint.submission.scaledScore,
      activePoint.submission.ieltsHalfBandRounding
    )}/${activePoint.submission.maxScale}`;
    const detail = `${Math.round(activePoint.percent)}% · ${
      activePoint.submission.rawScore
    }/${activePoint.submission.totalPoints}`;
    return { x, y, width, height, title, meta, scaled, detail };
  }, [activePoint, padLeft, plotW, chartWidth]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold text-[#4A5759]">Grade History</h2>
        {summary ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5759]/80">
            <span>
              Avg{' '}
              <strong className="font-mono tabular-nums font-semibold text-[#4A5759]">
                {summary.avgLabel}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Best{' '}
              <strong className="font-mono tabular-nums font-semibold text-[#4A5759]">
                {summary.bestLabel}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {summary.count} {summary.count === 1 ? 'test' : 'tests'}
            </span>
            {visiblePending > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {visiblePending} pending
                </span>
              </>
            ) : null}
          </div>
        ) : visiblePending > 0 ? (
          <span className="text-xs font-mono tabular-nums text-[#4A5759]/75">
            {visiblePending} pending review
          </span>
        ) : null}
      </div>

      {loading && submissions.length === 0 ? (
        <div className="bg-white border border-[#DEDBD2] rounded-xl p-6">
          <div className="h-[250px] rounded-lg bg-[#DEDBD2]/35 animate-pulse" />
        </div>
      ) : allGraded.length === 0 ? (
        <div className="bg-white border border-[#DEDBD2] rounded-xl p-6 text-xs text-[#4A5759]/75">
          {totalPending > 0
            ? `${totalPending} finished ${totalPending === 1 ? 'test is' : 'tests are'} pending review.`
            : 'No finished exams yet.'}
        </div>
      ) : (
        <div className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-4">
          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Filter grades by exam type"
              className="flex flex-wrap items-center gap-1 p-1 bg-[#DEDBD2]/45 rounded-lg"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedCategory === 'all'}
                onClick={() => {
                  setSelectedCategory('all');
                  setActiveId(null);
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedCategory === 'all'
                    ? 'bg-[#4A5759] text-white'
                    : 'text-[#4A5759] hover:bg-[#F7E1D7]/70'
                }`}
              >
                All{' '}
                <span className="font-mono tabular-nums opacity-75">
                  {allGraded.length}
                </span>
              </button>
              {CATEGORY_ORDER.map((category) => {
                const count = gradedCounts[category];
                const isActive = selectedCategory === category;
                return (
                  <button
                    key={category}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      setSelectedCategory(category);
                      setChartMode('trend');
                      setActiveId(null);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-[#4A5759] text-white'
                        : count === 0
                          ? 'text-[#4A5759]/50 hover:text-[#4A5759] hover:bg-[#F7E1D7]/45'
                          : 'text-[#4A5759] hover:bg-[#F7E1D7]/70'
                    }`}
                  >
                    {CATEGORY_STYLES[category].label}
                    {count > 0 ? (
                      <span className="ml-1 font-mono tabular-nums opacity-75">
                        {count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label="Chart view"
              className="inline-flex items-center gap-1 p-1 bg-[#DEDBD2]/45 rounded-lg shrink-0"
            >
              <button
                type="button"
                onClick={() => {
                  setChartMode('trend');
                  setActiveId(null);
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  chartMode === 'trend'
                    ? 'bg-white text-[#4A5759]'
                    : 'text-[#4A5759]/75 hover:text-[#4A5759]'
                }`}
              >
                Trend
              </button>
              <button
                type="button"
                onClick={() => {
                  setChartMode('average');
                  setSelectedCategory('all');
                  setActiveId(null);
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  chartMode === 'average'
                    ? 'bg-white text-[#4A5759]'
                    : 'text-[#4A5759]/75 hover:text-[#4A5759]'
                }`}
              >
                By Type
              </button>
            </div>
          </div>

          {/* Chart viewport */}
          <div ref={containerRef} className="relative w-full">
            {chartMode === 'trend' && plottedPoints.length === 0 ? (
              <div className="h-[220px] flex flex-col items-center justify-center gap-2 text-xs text-[#4A5759]/75 border-t border-[#DEDBD2]/60">
                <span>
                  {visiblePending > 0
                    ? `${visiblePending} ${CATEGORY_STYLES[selectedCategory as TestCategory].label} ${visiblePending === 1 ? 'test' : 'tests'} pending review.`
                    : `No graded ${CATEGORY_STYLES[selectedCategory as TestCategory].label} tests yet.`}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedCategory('all')}
                  className="text-xs font-semibold text-[#4A5759] underline hover:opacity-75 cursor-pointer"
                >
                  Show all
                </button>
              </div>
            ) : chartMode === 'average' ? (
              <svg
                width={chartWidth}
                height={chartHeight}
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                role="img"
                aria-label="Average grade by exam type"
                className="block w-full overflow-visible"
              >
                {ticks.map((tick) => {
                  const y = getY(tick);
                  return (
                    <g key={tick}>
                      <line
                        x1={padLeft}
                        x2={padLeft + plotW}
                        y1={y}
                        y2={y}
                        stroke={tick === 0 ? '#4A5759' : '#DEDBD2'}
                        strokeOpacity={tick === 0 ? 0.35 : 0.85}
                        strokeWidth={1}
                      />
                      <text
                        x={padLeft - 8}
                        y={y + 4}
                        textAnchor="end"
                        className="fill-[#4A5759]/75 text-[11px] font-mono tabular-nums"
                      >
                        {scaleInfo.isPercent ? `${tick}%` : tick}
                      </text>
                    </g>
                  );
                })}

                {categoryAverages.map((entry, idx) => {
                  const style = CATEGORY_STYLES[entry.category];
                  const slotW = plotW / categoryAverages.length;
                  const barW = Math.min(56, Math.max(24, slotW * 0.48));
                  const x = padLeft + idx * slotW + (slotW - barW) / 2;
                  const baseY = getY(0);
                  const topY = entry.count > 0 ? getY(entry.value) : baseY;
                  const barH = Math.max(entry.count > 0 ? 4 : 0, baseY - topY);
                  const canOpen = entry.count > 0;

                  return (
                    <g
                      key={entry.category}
                      role={canOpen ? 'button' : undefined}
                      tabIndex={canOpen ? 0 : undefined}
                      aria-label={
                        canOpen
                          ? `${style.label}: average ${entry.label} across ${entry.count} tests`
                          : `${style.label}: no graded tests`
                      }
                      onClick={() => {
                        if (!canOpen) return;
                        setSelectedCategory(entry.category);
                        setChartMode('trend');
                      }}
                      onKeyDown={(e) => {
                        if (!canOpen) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedCategory(entry.category);
                          setChartMode('trend');
                        }
                      }}
                      className={
                        canOpen
                          ? 'cursor-pointer group focus:outline-none'
                          : undefined
                      }
                    >
                      <rect
                        x={x}
                        y={baseY - barH}
                        width={barW}
                        height={barH}
                        rx={6}
                        fill={style.barFill}
                        stroke={style.barStroke}
                        strokeOpacity={entry.category === 'IELTS Reading' ? 1 : 0.45}
                        strokeWidth={1}
                        className={canOpen ? 'transition-opacity group-hover:opacity-80' : undefined}
                      />
                      <text
                        x={x + barW / 2}
                        y={baseY - barH - 7}
                        textAnchor="middle"
                        className={`text-[11px] font-mono tabular-nums font-semibold ${
                          canOpen ? 'fill-[#4A5759]' : 'fill-[#4A5759]/45'
                        }`}
                      >
                        {entry.label}
                      </text>
                      <text
                        x={x + barW / 2}
                        y={baseY + 18}
                        textAnchor="middle"
                        className="fill-[#4A5759] text-[11px] font-medium"
                      >
                        {style.label}
                      </text>
                      <text
                        x={x + barW / 2}
                        y={baseY + 32}
                        textAnchor="middle"
                        className="fill-[#4A5759]/65 text-[10px] font-mono tabular-nums"
                      >
                        {entry.count}
                      </text>
                    </g>
                  );
                })}
              </svg>
            ) : (
              <svg
                width={chartWidth}
                height={chartHeight}
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                role="img"
                aria-label="Finished exam grades over time"
                className="block w-full overflow-visible"
                onMouseLeave={() => setActiveId(null)}
              >
                {/* Horizontal gridlines */}
                {ticks.map((tick) => {
                  const y = getY(tick);
                  return (
                    <g key={tick}>
                      <line
                        x1={padLeft}
                        x2={padLeft + plotW}
                        y1={y}
                        y2={y}
                        stroke={tick === 0 ? '#4A5759' : '#DEDBD2'}
                        strokeOpacity={tick === 0 ? 0.35 : 0.85}
                        strokeWidth={1}
                      />
                      <text
                        x={padLeft - 8}
                        y={y + 4}
                        textAnchor="end"
                        className="fill-[#4A5759]/75 text-[11px] font-mono tabular-nums"
                      >
                        {scaleInfo.isPercent ? `${tick}%` : tick}
                      </text>
                    </g>
                  );
                })}

                {/* Average guide line */}
                {summary ? (
                  <line
                    x1={padLeft}
                    x2={padLeft + plotW}
                    y1={getY(summary.avgValue)}
                    y2={getY(summary.avgValue)}
                    stroke="#4A5759"
                    strokeOpacity={0.28}
                    strokeDasharray="4 4"
                    strokeWidth={1}
                  />
                ) : null}

                {/* Subtle area fill in single-category mode */}
                {selectedCategory !== 'all' && plottedPoints.length >= 2 ? (
                  <polygon
                    points={[
                      `${plottedPoints[0].x},${getY(0)}`,
                      ...plottedPoints.map((p) => `${p.x},${p.y}`),
                      `${plottedPoints[plottedPoints.length - 1].x},${getY(0)}`,
                    ].join(' ')}
                    fill={CATEGORY_STYLES[selectedCategory].barFill}
                    fillOpacity={selectedCategory === 'IELTS Reading' ? 0.1 : 0.25}
                  />
                ) : null}

                {/* Active vertical hairline */}
                {activePoint ? (
                  <line
                    x1={activePoint.x}
                    x2={activePoint.x}
                    y1={padTop}
                    y2={getY(0)}
                    stroke="#4A5759"
                    strokeOpacity={0.22}
                    strokeWidth={1}
                  />
                ) : null}

                {/* Category series lines */}
                {seriesLines.map(({ category, points, style }) =>
                  points.length >= 2 ? (
                    <polyline
                      key={category}
                      fill="none"
                      stroke={style.stroke}
                      strokeWidth={style.strokeWidth}
                      strokeDasharray={style.dashArray}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={points.map((p) => `${p.x},${p.y}`).join(' ')}
                    />
                  ) : null
                )}

                {/* X-axis labels */}
                {plottedPoints.map((pt) => {
                  const isEdge = pt.index === 0 || pt.index === plottedPoints.length - 1;
                  if (!isEdge && pt.index % labelStep !== 0) return null;
                  if (
                    pt.index !== plottedPoints.length - 1 &&
                    plottedPoints.length - 1 - pt.index < labelStep * 0.5
                  ) {
                    return null;
                  }
                  return (
                    <g key={`label-${pt.submission.id}`}>
                      <text
                        x={pt.x}
                        y={getY(0) + 18}
                        textAnchor="middle"
                        className="fill-[#4A5759] text-[10px] font-mono tabular-nums"
                      >
                        #{pt.index + 1}
                      </text>
                      {pt.shortDate ? (
                        <text
                          x={pt.x}
                          y={getY(0) + 32}
                          textAnchor="middle"
                          className="fill-[#4A5759]/65 text-[10px]"
                        >
                          {pt.shortDate}
                        </text>
                      ) : null}
                    </g>
                  );
                })}

                {/* Interactive markers */}
                {plottedPoints.map((pt) => {
                  const style = CATEGORY_STYLES[pt.category];
                  const isActive = activeId === pt.submission.id;
                  const scoreText = `${formatScoreValue(
                    pt.submission.scaledScore,
                    pt.submission.ieltsHalfBandRounding
                  )}/${pt.submission.maxScale}`;
                  return (
                    <g
                      key={pt.submission.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`${pt.submission.testTitle}, ${style.label}, ${scoreText}`}
                      className="cursor-pointer focus:outline-none"
                      onMouseEnter={() => setActiveId(pt.submission.id)}
                      onFocus={() => setActiveId(pt.submission.id)}
                      onBlur={() => setActiveId(null)}
                      onClick={() => onViewSubmission(pt.submission)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onViewSubmission(pt.submission);
                        }
                      }}
                    >
                      {/* Accessible hit target */}
                      <circle cx={pt.x} cy={pt.y} r={16} fill="transparent" />
                      {isActive ? (
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={10}
                          fill="#F7E1D7"
                          fillOpacity={0.9}
                          stroke="#4A5759"
                          strokeOpacity={0.35}
                          strokeWidth={1}
                        />
                      ) : null}
                      {renderMarker(
                        style.shape,
                        pt.x,
                        pt.y,
                        isActive ? 6 : 5,
                        style.fill,
                        style.pointStroke,
                        isActive ? 1.75 : 1.5
                      )}
                      {plottedPoints.length === 1 ? (
                        <text
                          x={pt.x}
                          y={pt.y - 12}
                          textAnchor="middle"
                          className="fill-[#4A5759] text-[11px] font-mono tabular-nums font-semibold"
                        >
                          {scoreText}
                        </text>
                      ) : null}
                    </g>
                  );
                })}

                {/* Hover / Focus SVG tooltip */}
                {tooltipBox ? (
                  <g
                    transform={`translate(${tooltipBox.x}, ${tooltipBox.y})`}
                    className="pointer-events-none"
                  >
                    <rect
                      x={0}
                      y={0}
                      width={tooltipBox.width}
                      height={tooltipBox.height}
                      rx={8}
                      fill="#FFFFFF"
                      stroke="#4A5759"
                      strokeOpacity={0.28}
                      strokeWidth={1}
                    />
                    <text
                      x={12}
                      y={20}
                      className="fill-[#4A5759] text-[11px] font-bold"
                    >
                      {tooltipBox.title}
                    </text>
                    <text
                      x={12}
                      y={35}
                      className="fill-[#4A5759]/75 text-[10px]"
                    >
                      {tooltipBox.meta}
                    </text>
                    <text
                      x={12}
                      y={53}
                      className="fill-[#4A5759] text-[12px] font-mono tabular-nums font-bold"
                    >
                      {tooltipBox.scaled}
                    </text>
                    <text
                      x={tooltipBox.width - 12}
                      y={53}
                      textAnchor="end"
                      className="fill-[#4A5759]/75 text-[10px] font-mono tabular-nums"
                    >
                      {tooltipBox.detail}
                    </text>
                  </g>
                ) : null}
              </svg>
            )}
          </div>

          {/* Inline legend in multi-series view */}
          {chartMode === 'trend' &&
          selectedCategory === 'all' &&
          presentCategories.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#DEDBD2]/70 text-[11px] text-[#4A5759]/80">
              <div className="flex flex-wrap items-center gap-4">
                {presentCategories.map((category) => {
                  const style = CATEGORY_STYLES[category];
                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() => {
                        setSelectedCategory(category);
                        setActiveId(null);
                      }}
                      className="inline-flex items-center gap-1.5 hover:text-[#4A5759] transition-colors cursor-pointer"
                    >
                      <svg
                        width="16"
                        height="12"
                        viewBox="0 0 16 12"
                        aria-hidden="true"
                      >
                        <line
                          x1="0"
                          x2="16"
                          y1="6"
                          y2="6"
                          stroke={style.stroke}
                          strokeWidth="2"
                          strokeDasharray={style.dashArray}
                        />
                        {renderMarker(
                          style.shape,
                          8,
                          6,
                          3.5,
                          style.fill,
                          style.pointStroke,
                          1.2
                        )}
                      </svg>
                      <span>{style.label}</span>
                    </button>
                  );
                })}
              </div>
              {scaleInfo.isPercent ? (
                <span className="text-[#4A5759]/65">Normalized %</span>
              ) : (
                <span className="font-mono tabular-nums text-[#4A5759]/65">
                  Scale /{scaleInfo.maxValue}
                </span>
              )}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
};
