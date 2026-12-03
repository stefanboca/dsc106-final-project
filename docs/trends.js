import { drawBinnedLegend } from "./binned-legend.js";

const d3 = window.d3;
const years = d3.range(2002, 2026);
const months = d3.range(1, 13);
const shortMonth = d3.utcFormat("%b");
const monthName = d3.utcFormat("%B");
const fixed = d3.format(".2f");
const signed = d3.format("+.2f");
const monthDate = (year, month) => new Date(Date.UTC(year, month - 1, 1));

const monthColors = d3.scaleOrdinal(months, [
  "#1d5aaa", "#287f9d", "#00877e", "#3e782e", "#758214", "#a97400",
  "#d15d22", "#bc3e42", "#ad397d", "#8344a1", "#5f56b4", "#435b75",
]);
const nameOfMonth = (month) => monthName(monthDate(2002, month));

function summarizeMonths(archive) {
  const first = new Date(archive.first + "T00:00:00Z");
  const groups = d3.group(
    archive.days.flatMap((row, index) => row && Number.isFinite(row[0])
      ? [{ date: d3.utcDay.offset(first, index), area: row[0] }]
      : []),
    ({ date }) => date.getUTCFullYear(),
    ({ date }) => date.getUTCMonth() + 1,
  );
  return months.map((month) => {
    const cells = years.map((year) => {
      const days = groups.get(year)?.get(month) ?? [];
      return {
        year, month,
        area: d3.median(days, (day) => day.area),
      };
    });
    const baseline = d3.median(cells, (cell) => cell.area);
    for (const cell of cells) {
      cell.anomaly = cell.area === undefined ? undefined : cell.area - baseline;
    }
    return { month, cells, baseline };
  });
}

function describe(cell, anomaly = false) {
  const month = nameOfMonth(cell.month);
  const period = `${month} ${cell.year}`;
  if (cell.area === undefined) return `${period} · No daily area summaries`;
  const measurement = anomaly
    ? `${signed(cell.anomaly)} million km² from the ${month} median`
    : `${fixed(cell.area)} million km²`;
  return `${period} · ${measurement}`;
}

function positionTooltip(tooltip, panel, target) {
  const gap = 8;
  const bounds = panel.getBoundingClientRect();
  const originX = bounds.left + panel.clientLeft;
  const originY = bounds.top + panel.clientTop;
  const centered = target.left + (target.width - tooltip.offsetWidth) / 2 - originX;
  const left = Math.max(gap, Math.min(panel.clientWidth - tooltip.offsetWidth - gap, centered));
  const above = target.top - tooltip.offsetHeight - gap;
  const top = above >= gap ? above : target.bottom + gap;
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top - originY}px`;
}

export function createTrends(archive) {
  const rows = summarizeMonths(archive);
  const svg = d3.select("#month-trend");
  const style = getComputedStyle(svg.node());
  const left = parseFloat(style.getPropertyValue("--trend-start"));
  const end = parseFloat(style.getPropertyValue("--trend-end"));
  let pointer = null;
  let focus = null;
  let active = null;
  let returnTimer = null;
  let monthSwitch = null;
  const trend = drawMonthTrend(rows, svg, left, {
    setPointer, setFocus, lockedPointMonth, releasePoint, releaseLegend,
  });
  const heatmap = drawHeatmap(rows, setPointer, setFocus);

  function setPointer(preview) {
    clearTimeout(returnTimer);
    clearTimeout(monthSwitch?.timer);
    returnTimer = null;
    monthSwitch = null;
    pointer = preview;
    updatePreview();
  }

  function setFocus(preview) {
    focus = preview;
    if (focus && (returnTimer !== null || monthSwitch !== null)) setPointer(null);
    else updatePreview();
  }

  function delayReturn(delay, keepPreview) {
    returnTimer = setTimeout(() => {
      returnTimer = null;
      if (keepPreview?.()) return;
      pointer = null;
      updatePreview();
    }, delay);
  }

  function lockedPointMonth() {
    if (pointer?.fromLegend || pointer?.fromPoint) return pointer.month;
    return monthSwitch?.month ?? null;
  }

  function delayMonthSwitch(month, onMonthUnlock) {
    const timer = setTimeout(() => {
      monthSwitch = null;
      onMonthUnlock();
    }, 1000);
    monthSwitch = { month, timer };
  }

  function releasePoint(onMonthUnlock) {
    if (!pointer?.fromPoint) return;
    const { month } = pointer;
    setPointer({ month });
    delayReturn(2000);
    delayMonthSwitch(month, onMonthUnlock);
  }

  function releaseLegend(resumePointHover, pointerInChart) {
    if (!pointer?.fromLegend) return;
    const { month } = pointer;
    setPointer({ month });
    delayReturn(800, pointerInChart);
    delayMonthSwitch(month, () => {
      if (!resumePointHover() && pointer) setPointer(null);
    });
  }

  function updatePreview() {
    const next = pointer ?? focus;
    if (next?.month === active?.month && next?.cell === active?.cell) return;
    active = next;
    trend.preview(active);
    heatmap.preview(active);
  }

  const tooltips = document.querySelectorAll(".trend-tooltip");
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") tooltips.forEach((tooltip) => { tooltip.hidden = true; });
  });
  new ResizeObserver(([{ contentRect: { width, height } }]) => {
    if (!width || !height) return;
    const right = Math.max(left, width - end);
    const spacing = (right - left) / years.length;
    const lastIndex = years.length - 1;
    const intervals = Math.min(lastIndex, Math.max(1, Math.floor(spacing * lastIndex / 40)));
    const ticks = d3.range(intervals + 1).map((index) => years[Math.round(index * lastIndex / intervals)]);
    trend.resize(width, height, right, spacing, ticks);
    heatmap.resize(ticks);
  }).observe(svg.node());
}

function drawMonthTrend(rows, svg, left, {
  setPointer, setFocus, lockedPointMonth, releasePoint, releaseLegend,
}) {
  const top = 12;
  const hitRadius = 11;
  const tooltip = document.querySelector("#trend-tooltip");
  const panel = tooltip.closest(".trend-panel");
  const x = d3.scaleLinear().domain(d3.extent(years));
  const maxArea = d3.max(rows.flatMap((row) => row.cells), (cell) => cell.area) || 1;
  const y = d3.scaleLinear().domain([0, maxArea * 1.08]).nice(4);
  const overviewMax = y.domain()[1];
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const xAxis = svg.append("g").attr("class", "trend-axis");
  const yAxis = svg.append("g").attr("class", "trend-axis trend-y-axis")
    .attr("transform", `translate(${left},0)`);
  const clip = svg.append("defs").append("clipPath").attr("id", "month-trend-clip")
    .append("rect").attr("x", left - 4).attr("y", top);
  const data = rows.map(({ month, cells }) => {
    const max = d3.max(cells, (cell) => cell.area);
    return { month, cells, max: max > 0 ? max * 1.08 : overviewMax };
  });
  const plot = svg.append("g").attr("clip-path", "url(#month-trend-clip)");
  const medians = rows.filter(({ baseline }) => baseline !== undefined);
  const medianLines = plot.append("g").selectAll("line")
    .data(medians).join("line")
    .attr("class", "trend-median").attr("x1", left).attr("opacity", 0);
  const series = plot.selectAll(".trend-series").data(data).join("g")
    .attr("class", "trend-series")
    .attr("data-month", ({ month }) => month)
    .style("--month-color", ({ month }) => monthColors(month));
  const lines = series.append("path").attr("class", "trend-line");
  const points = series.selectAll("circle").data(({ cells }) => cells.filter((cell) => cell.area !== undefined))
    .join("circle").attr("class", "trend-dot").attr("r", 3)
    .classed("record-low", ({ month, year }) => month === 9 && year === 2012);
  const medianLabels = svg.append("g").attr("aria-hidden", "true").selectAll("text")
    .data(medians).join("text").attr("class", "trend-median-label")
    .attr("dy", -6).attr("text-anchor", "end").attr("opacity", 0).text("Median");
  const plottedPoints = points.nodes().map((node) => ({ node, cell: d3.select(node).datum() }));
  const pointByCell = new Map(plottedPoints.map(({ cell, node }) => [cell, node]));
  const line = d3.line().defined((cell) => cell.area !== undefined)
    .x(({ year }) => x(year)).y(({ area }) => y(area));

  let active = null;
  let tooltipCell = null;
  let tooltipPoint = null;
  let pointerPosition = null;
  let hitPoint = null;
  let hitOrigin;
  let right;
  let bottom;

  const legendGroup = d3.select("#month-legend");
  const legend = legendGroup.selectAll(".month-key").data(months).join("span")
    .attr("class", "month-key").attr("role", "listitem").attr("tabindex", 0)
    .attr("data-month", (month) => month).attr("aria-label", nameOfMonth)
    .style("--month-color", (month) => monthColors(month))
    .on("focus", function(_, month) {
      setFocus(this.matches(":focus-visible") ? { month } : null);
    })
    .on("blur", (event) => {
      if (!event.relatedTarget?.matches(".month-key, .heatmap-cell")) setFocus(null);
    });
  legend.append("span").attr("class", "month-swatch").attr("aria-hidden", "true");
  legend.append("span").text((month) => shortMonth(monthDate(2002, month)));
  legendGroup.on("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    const key = event.target.closest(".month-key");
    if (key) setPointer({ month: +key.dataset.month, fromLegend: true });
  }).on("pointerleave", (event) => {
    if (event.pointerType !== "touch") releaseLegend(resumePointHover, () => pointerPosition !== null);
  });

  svg.on("pointermove", (event) => {
    if (event.pointerType === "touch" || right === undefined) return;
    pointerPosition = { clientX: event.clientX, clientY: event.clientY };
    const nearest = nearestPoint(lockedPointMonth());
    if (nearest === hitPoint) return;
    if (nearest) previewPoint(nearest);
    else leavePoint();
  }).on("pointerleave", () => {
    pointerPosition = null;
    if (hitPoint) leavePoint();
  });

  function nearestPoint(month = null) {
    if (!pointerPosition) return null;
    const [px, py] = d3.pointer(pointerPosition, svg.node());
    if (px < left - hitRadius || px > right + hitRadius ||
        py < top - hitRadius || py > bottom + hitRadius) return null;
    // Keep the original hit location usable while the chart zooms around the point.
    let nearest = null;
    let distance = hitRadius;
    if (hitPoint && (month === null || hitPoint.cell.month === month)) {
      const originDistance = Math.hypot(px - hitOrigin[0], py - hitOrigin[1]);
      if (originDistance < distance) {
        nearest = hitPoint;
        distance = originDistance;
      }
    }
    for (const point of plottedPoints) {
      const { node, cell } = point;
      if (month !== null && cell.month !== month) continue;
      const cy = node.cy.baseVal.value;
      if (cy < top || cy > bottom) continue;
      const delta = Math.hypot(px - node.cx.baseVal.value, py - cy);
      if (delta < distance) {
        nearest = point;
        distance = delta;
      }
    }
    return nearest;
  }

  function previewPoint(point) {
    hitPoint = point;
    hitOrigin = d3.pointer(pointerPosition, svg.node());
    setPointer({ month: point.cell.month, cell: point.cell, fromPoint: true });
  }

  function leavePoint() {
    hitPoint = null;
    releasePoint(resumePointHover);
  }

  function resumePointHover() {
    const point = nearestPoint();
    if (!point) return false;
    previewPoint(point);
    return true;
  }

  function preview(state) {
    const month = state?.month ?? null;
    const changedMonth = active !== month;
    active = month;
    series.classed("is-muted", ({ month }) => active != null && month !== active)
      .classed("is-active", ({ month }) => month === active);
    if (changedMonth) series.order().filter(({ month }) => month === active).raise();
    legend.classed("is-muted", (month) => active != null && month !== active)
      .classed("is-active", (month) => month === active);
    tooltipCell = state?.cell;
    tooltipPoint = pointByCell.get(tooltipCell);
    points.classed("is-hovered", (cell) => cell === tooltipCell);
    if (tooltipPoint) d3.select(tooltipPoint).raise();
    tooltip.hidden = !tooltipCell;
    tooltip.textContent = tooltipCell ? describe(tooltipCell) : "";
    if (changedMonth) drawY(true);
    placeTooltip();
  }

  function placeTooltip() {
    if (tooltip.hidden || right === undefined) return;
    if (tooltipPoint) {
      positionTooltip(tooltip, panel, tooltipPoint.getBoundingClientRect());
    } else {
      const anchor = new DOMPoint(x(tooltipCell.year), bottom)
        .matrixTransform(svg.node().getScreenCTM());
      positionTooltip(tooltip, panel, new DOMRect(anchor.x, anchor.y));
    }
  }

  function drawY(animate) {
    if (right === undefined) return;
    y.domain([0, active == null ? overviewMax : data[active - 1].max]);
    const transition = animate && !reducedMotion.matches
      ? svg.transition("month-zoom").duration(300).ease(d3.easeCubicOut)
      : null;
    if (!transition) svg.interrupt("month-zoom").selectAll("*").interrupt("month-zoom");
    const update = (selection) => transition ? selection.transition(transition) : selection;
    const medianOpacity = ({ month }) => month === active ? 1 : 0;
    update(yAxis).call(d3.axisLeft(y.copy().clamp(true)).ticks(4)
      .tickSize(left - right).tickFormat(y.tickFormat(4, "~f")));
    update(medianLines)
      .attr("y1", ({ baseline }) => y(baseline))
      .attr("y2", ({ baseline }) => y(baseline))
      .attr("opacity", medianOpacity);
    update(medianLabels).attr("y", ({ baseline }) => y(baseline)).attr("opacity", medianOpacity);
    update(lines).attr("d", ({ cells }) => line(cells));
    const movingPoints = update(points).attr("cy", ({ area }) => y(area));
    if (transition) {
      movingPoints.tween("tooltip", function() {
        return () => { if (this === tooltipPoint) placeTooltip(); };
      });
    }
  }

  function resize(width, height, plotRight, spacing, ticks) {
    right = plotRight;
    bottom = height - 31;
    x.range([left + spacing / 2, right - spacing / 2]);
    y.range([bottom, top]);
    clip.attr("width", right - left + 8).attr("height", bottom - top);
    svg.attr("viewBox", `0 0 ${width} ${height}`);
    xAxis.attr("transform", `translate(0,${bottom})`)
      .call(d3.axisBottom(x).tickValues(ticks).tickFormat(d3.format("d")).tickSizeOuter(0).offset(0));
    medianLines.attr("x2", right);
    medianLabels.attr("x", right - 4);
    points.attr("cx", ({ year }) => x(year));
    drawY(false);
    placeTooltip();
  }

  return { preview, resize };
}

function drawHeatmap(rows, setPointer, setFocus) {
  const table = d3.select("#season-heatmap");
  const tooltip = document.querySelector("#heatmap-tooltip");
  const panel = tooltip.closest(".trend-panel");
  const cells = rows.flatMap((row) => row.cells);
  const difference = d3.max(cells, (cell) => Math.abs(cell.anomaly)) || 1;
  const binsPerSide = 4;
  const minimumBinWidth = difference / binsPerSide;
  const increment = d3.tickStep(0, minimumBinWidth, 2);
  const binWidth = Math.ceil(minimumBinWidth / increment) * increment;
  const boundaries = d3.range(-binsPerSide, binsPerSide + 1)
    .map((index) => Number((index * binWidth).toPrecision(12)));
  const colors = [
    ...d3.quantize((t) => d3.interpolateRdBu(t * 0.35), binsPerSide),
    ...d3.quantize((t) => d3.interpolateRdBu(0.65 + t * 0.35), binsPerSide),
  ];
  const color = d3.scaleThreshold(boundaries.slice(1, -1), colors);
  const formatBoundary = d3.format("+.3~f");
  const formatTick = (value) => value === 0 ? "0" : formatBoundary(value);
  drawBinnedLegend(".heatmap-legend", {
    boundaries, colors, formatTick,
    label: `Ice area anomaly bins with boundaries at ${boundaries.map(formatTick).join(", ")} million square kilometers.`,
  });
  const label = (cell) => describe(cell, true);
  let displayed;

  const header = table.select("thead").append("tr");
  header.append("th").attr("scope", "col").attr("aria-label", "Month");
  const yearHeaders = header.selectAll(".heatmap-year").data(years).join("th")
    .attr("class", "heatmap-year").attr("scope", "col").attr("aria-label", (year) => year);
  yearHeaders.append("span").text((year) => year);
  const tr = table.select("tbody").selectAll("tr").data(rows).join("tr");
  tr.append("th").attr("scope", "row").attr("data-month", ({ month }) => month)
    .attr("aria-label", ({ month }) => nameOfMonth(month))
    .text(({ month }) => shortMonth(monthDate(2002, month)));
  const tiles = tr.selectAll("td").data((row) => row.cells).join("td")
    .attr("class", "heatmap-cell").attr("tabindex", (cell) => cell === cells[0] ? 0 : -1)
    .classed("missing", (cell) => cell.anomaly === undefined)
    .style("--heat-color", (cell) => cell.anomaly === undefined ? null : color(cell.anomaly))
    .attr("aria-label", label)
    .on("focus", function(_, cell) {
      tiles.attr("tabindex", -1);
      this.setAttribute("tabindex", 0);
      setFocus(this.matches(":focus-visible") ? { month: cell.month, cell } : null);
    })
    .on("blur", (event) => {
      if (!event.relatedTarget?.matches(".month-key, .heatmap-cell")) setFocus(null);
    })
    .on("keydown", function(event, cell) {
      const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -years.length, ArrowDown: years.length }[event.key];
      if (!offset) return;
      event.preventDefault();
      if ((offset === -1 && cell.year === years[0]) || (offset === 1 && cell.year === years.at(-1))) return;
      tileNodes[cells.indexOf(cell) + offset]?.focus();
    });
  const tileNodes = tiles.nodes();
  table.on("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    const tile = event.target.closest(".heatmap-cell");
    const heading = event.target.closest("th[data-month]");
    const cell = tile && d3.select(tile).datum();
    const month = cell?.month ?? (heading ? +heading.dataset.month : null);
    setPointer(month ? { month, cell: cell ?? undefined } : null);
  }).on("pointerleave", () => setPointer(null));

  function preview(state) {
    const month = state?.month;
    const cell = state?.cell;
    displayed = cell && tileNodes[cells.indexOf(cell)];
    tooltip.hidden = !cell;
    tooltip.textContent = cell ? label(cell) : "";
    if (displayed) positionTooltip(tooltip, panel, displayed.getBoundingClientRect());
    tr.classed("is-hovered", (row) => row.month === month)
      .classed("is-muted", (row) => month != null && row.month !== month);
    tiles.classed("is-hovered", (tile) => tile === cell);
    yearHeaders.classed("is-hovered", (year) => year === cell?.year);
  }

  function resize(ticks) {
    yearHeaders.classed("is-labeled", (year) => ticks.includes(year));
    if (!tooltip.hidden) positionTooltip(tooltip, panel, displayed.getBoundingClientRect());
  }

  return { preview, resize };
}
