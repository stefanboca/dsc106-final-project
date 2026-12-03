// Timeline gestures and viewport adapted from DSC 106 Project 3.
const d3 = window.d3;
const DAY = 86400000;
const HEIGHT = 168;
const TOP = 12;
const BASE = 139;
const DETAIL_DAYS = 32;

function buildDateLayers(first, last) {
  const stop = d3.utcDay.offset(last);
  const yearStarts = d3.utcYear.range(first, stop);
  const monthStarts = d3.utcMonth.range(d3.utcMonth.floor(first), stop);
  const halfMonths = monthStarts.flatMap((month) => [month, d3.utcDay.offset(month, 14)])
    .filter((date) => date >= first && date <= last);
  const mondays = d3.utcMonday.range(first, stop).filter((date) => {
    const next = d3.bisectLeft(halfMonths, date);
    return (next === 0 || date - halfMonths[next - 1] >= 4 * DAY)
      && (next === halfMonths.length || halfMonths[next] - date >= 4 * DAY);
  });
  // Each finer layer keeps the calendar dates already present in the coarser one.
  return [
    ...[20, 10, 5].map((step) => d3.utcYear.every(step).range(first, stop)),
    yearStarts.filter((date) => [0, 2].includes(date.getUTCFullYear() % 5)),
    yearStarts,
    ...[6, 3, 1].map((step) => d3.utcMonth.every(step).range(first, stop)),
    halfMonths,
    [...halfMonths, ...mondays].sort(d3.ascending),
    d3.utcDay.range(first, stop),
  ].map((dates) => ({
    dates,
    minDays: d3.min(dates.slice(1), (date, i) => (+date - dates[i]) / DAY) ?? Infinity,
  }));
}

export function createTimeline({ onDate, rows }) {
  const calendar = document.querySelector("#calendar-date");
  const previous = document.querySelector("#previous-date");
  const next = document.querySelector("#next-date");
  const viewport = document.querySelector("#timeline-viewport");
  const svg = d3.select("#temperature-timeline");
  const readout = viewport.querySelector(".timeline-readout");
  const tooltip = document.querySelector("#timeline-tooltip");
  const readoutDate = readout.querySelector("time");
  const readoutValue = readout.querySelector("strong");
  const [tooltipDate, tooltipMean, tooltipRange] = tooltip.children;
  const humanDate = d3.utcFormat("%b %-d, %Y");
  function showReadout() {
    const day = daily[selectedIndex];
    readoutDate.textContent = humanDate(dateAt(selectedIndex));
    readoutValue.textContent = day ? `${day.mean.toFixed(1)} °C` : "No observation";
  }
  let currentBand;
  const firstDay = new Date(calendar.min + "T00:00:00Z");
  const lastDay = new Date(calendar.max + "T00:00:00Z");
  const dateLayers = buildDateLayers(firstDay, lastDay);
  const daySpan = d3.utcDay.count(firstDay, lastDay);
  const formatDate = d3.utcFormat("%Y-%m-%d");
  let selectedIndex = d3.utcDay.count(
    firstDay,
    new Date(calendar.value + "T00:00:00Z"),
  );
  const dateAt = (index) => new Date(+firstDay + index * DAY);
  const selectedDate = () => formatDate(dateAt(selectedIndex));
  const daily = rows.map((row, index) => {
    const [, mean, , p10, , , , p90] = row ?? [];
    return mean === undefined ? null : { index, date: dateAt(index), mean, p10, p90 };
  });

  let timelineWidth = 0;
  let pixelsPerDay = 14;
  let viewStart = selectedIndex;
  const timelineMargin = { left: 42, right: 12 };
  const plotWidth = () =>
    Math.max(1, timelineWidth - timelineMargin.left - timelineMargin.right);
  const visibleSpan = () => plotWidth() / pixelsPerDay;
  const timeScale = d3.scaleUtc();

  function clampView() {
    pixelsPerDay = Math.max(
      plotWidth() / (daySpan + 1),
      Math.min(80, pixelsPerDay),
    );
    viewStart = Math.max(
      -0.5,
      Math.min(daySpan + 0.5 - visibleSpan(), viewStart),
    );
    timeScale
      .domain([dateAt(viewStart), dateAt(viewStart + visibleSpan())])
      .range([timelineMargin.left, timelineWidth - timelineMargin.right]);
  }

  const clipId = "timeline-plot-clip";
  const clip = svg.append("defs").append("clipPath").attr("id", clipId).append("rect");
  const grid = svg.append("g");
  const marks = svg.append("g").attr("clip-path", `url(#${clipId})`);
  const axis = svg.append("g").attr("class", "timeline-date-axis").attr("font-family", "sans-serif");
  const labelMeasure = axis.append("text").attr("visibility", "hidden");
  const labelWidth = (date) => labelMeasure.text(humanDate(date)).node().getComputedTextLength();
  let labelSpacing;
  const playhead = svg.append("g").attr("pointer-events", "none");
  playhead.attr("class", "timeline-playhead");
  const selectedDot = playhead.append("circle").attr("class", "selected-day-dot").attr("r", 5);
  playhead.append("line").attr("y1", 7).attr("y2", BASE)
    .attr("stroke", "var(--accent)").attr("stroke-width", 1.5);
  playhead.append("path").attr("d", d3.symbol(d3.symbolTriangle).size(30)())
    .attr("transform", "translate(0,6) rotate(180)").attr("fill", "var(--accent)");

  const hoverHead = svg.append("g").attr("class", "timeline-hover").attr("pointer-events", "none").attr("display", "none");
  hoverHead.append("line").attr("y1", TOP).attr("y2", BASE);
  const hoverDot = hoverHead.append("circle").attr("r", 4);

  let previewX = null;
  let tooltipIndex = null;
  let tooltipDismissed = false;
  let touchReadout = false;
  let keyboardReadout = false;
  let frame = null;
  let renderedView;
  function dayIndexAtX(x) {
    return d3.utcDay.count(firstDay, d3.utcDay.round(timeScale.invert(x)));
  }

  function renderTooltip(index) {
    const day = index === null ? null : daily[index];
    if (index !== tooltipIndex) {
      tooltipIndex = index;
      tooltipDismissed = false;
      tooltipDate.textContent = index === null ? "" : humanDate(dateAt(index));
      tooltipMean.textContent = day ? `Mean · ${day.mean.toFixed(1)} °C` : "No observation";
      tooltipRange.textContent = day
        ? `Shaded range (10th–90th percentiles) · ${day.p10.toFixed(1)} to ${day.p90.toFixed(1)} °C`
        : "";
    }
    tooltip.hidden = index === null || tooltipDismissed || index < viewStart || index > viewStart + visibleSpan();
    if (tooltip.hidden) return;
    const chart = svg.node();
    const pointY = day ? currentBand(day.mean) : (TOP + BASE) / 2;
    const anchor = new DOMPoint(timeScale(dateAt(index)), pointY).matrixTransform(chart.getScreenCTM());
    const bounds = viewport.getBoundingClientRect();
    const chartBounds = chart.getBoundingClientRect();
    const originY = bounds.top + viewport.clientTop;
    const x = anchor.x - bounds.left - viewport.clientLeft;
    const y = anchor.y - originY;
    const gap = 8;
    const left = Math.max(gap, Math.min(viewport.clientWidth - tooltip.offsetWidth - gap, x - tooltip.offsetWidth / 2));
    const above = y - tooltip.offsetHeight - gap;
    const top = above >= chartBounds.top - originY ? above : y + gap;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${Math.min(top, chartBounds.bottom - originY - tooltip.offsetHeight - gap)}px`;
  }

  function renderPreview() {
    const inPlot =
      previewX !== null &&
      previewX >= timelineMargin.left &&
      previewX <= timelineWidth - timelineMargin.right;
    const index = inPlot
      ? Math.max(0, Math.min(daySpan, dayIndexAtX(previewX)))
      : selectedIndex;
    renderTooltip(inPlot || touchReadout || keyboardReadout ? index : null);
    if (index === selectedIndex) {
      hoverHead.attr("display", "none");
      return;
    }
    const day = daily[index];
    hoverHead.attr("transform", `translate(${timeScale(dateAt(index))},0)`)
      .attr("display", null);
    hoverDot.attr("display", day ? null : "none");
    if (day) hoverDot.attr("cy", currentBand(day.mean));
  }

  function drawTimeline() {
    if (!timelineWidth) return;
    clampView();
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      const view = `${timelineWidth}/${viewStart}/${pixelsPerDay}`;
      if (view !== renderedView) {
        renderTimeline();
        renderedView = view;
      }
      renderPreview();
      const day = daily[selectedIndex];
      selectedDot.attr("cy", day && currentBand ? currentBand(day.mean) : 0).attr("display", day ? null : "none");
      playhead.attr("transform", `translate(${timeScale(dateAt(selectedIndex))},0)`)
        .attr("display", selectedIndex < viewStart || selectedIndex > viewStart + visibleSpan() ? "none" : null);
    });
  }

  function renderGrid(scale) {
    const ticks = grid.selectAll("g").data(scale.ticks(4)).join("g")
      .attr("transform", (value) => `translate(0,${scale(value)})`);
    ticks.selectAll("line").data((value) => [value]).join("line")
      .attr("x1", timelineMargin.left).attr("x2", timelineWidth - timelineMargin.right)
      .attr("stroke", "#dce7e8");
    ticks.selectAll("text").data((value) => [value]).join("text")
      .attr("x", timelineMargin.left - 5).attr("y", 3).attr("text-anchor", "end")
      .text((value) => `${d3.format("~g")(value)}°`);
  }

  function temperatureScale([low = -1, high = 1]) {
    const padding = low === high ? 0.5 : 0;
    return d3.scaleLinear([low - padding, high + padding], [BASE, TOP]).nice(4);
  }

  function renderBand(days, x, y) {
    const area = d3.area().defined(Boolean).x(x)
      .y0((day) => y(day.p10)).y1((day) => y(day.p90));
    const line = d3.line().defined(Boolean).x(x).y((day) => y(day.mean));
    marks.selectAll(".temperature-band").data([days]).join("path")
      .attr("class", "temperature-band").attr("fill", "#bdd9dd").attr("d", area);
    marks.selectAll(".temperature-mean").data([days]).join("path")
      .attr("class", "temperature-mean").attr("fill", "none")
      .attr("stroke", "#245668").attr("stroke-width", 1.6).attr("d", line);
    const isolated = days.filter((day, index) => day && !days[index - 1] && !days[index + 1]);
    marks.selectAll(".temperature-spread").data(isolated, (d) => d.index).join("line")
      .attr("class", "temperature-spread").attr("stroke", "#7eaeb9")
      .attr("x1", x).attr("x2", x)
      .attr("y1", (d) => y(d.p10)).attr("y2", (d) => y(d.p90));
    const step = Math.max(1, Math.ceil(3 / pixelsPerDay));
    const markedDays = days.filter((day) => day && day.index % step === 0);
    marks.selectAll(".temperature-point")
      .data(markedDays, (d) => d.index).join("circle")
      .attr("class", "temperature-point").attr("fill", "#245668")
      .attr("r", Math.min(2, Math.max(0.7, pixelsPerDay / 4)))
      .attr("cx", x).attr("cy", (d) => y(d.mean));
  }

  function renderDateAxis(first, last) {
    labelSpacing ??= d3.max(d3.range(12), (month) =>
      labelWidth(new Date(Date.UTC(2000, month, 28))),
    ) + 10;
    let dates = dateLayers[0].dates;
    for (const layer of dateLayers) {
      if (layer.minDays * pixelsPerDay < labelSpacing) break;
      dates = layer.dates;
    }
    const start = d3.bisectLeft(dates, dateAt(first));
    const end = d3.bisectRight(dates, dateAt(last));
    const ticks = dates.slice(start, end)
      .filter((date) => timeScale(date) + labelWidth(date) <= timelineWidth);
    labelMeasure.text("");
    axis.attr("transform", `translate(0,${BASE + 7})`).call(
      d3.axisBottom(timeScale).tickValues(ticks).tickFormat(humanDate).tickSize(4).offset(0),
    );
    axis.selectAll(".tick text").attr("text-anchor", "start");
  }

  function renderTimeline() {
    const first = Math.max(0, Math.ceil(viewStart));
    const last = Math.min(daySpan, Math.floor(viewStart + visibleSpan()));
    const days = daily.slice(first, last + 1);
    const band = temperatureScale([
      d3.min(days, (day) => day && Math.min(day.p10, day.mean)),
      d3.max(days, (day) => day && Math.max(day.p90, day.mean)),
    ]);
    currentBand = band;
    const x = (d) => timeScale(d.date);
    svg.attr("viewBox", `0 0 ${timelineWidth} ${HEIGHT}`);
    clip.attr("x", timelineMargin.left).attr("y", TOP - 1)
      .attr("width", plotWidth()).attr("height", BASE - TOP + 2);
    renderGrid(band);
    renderBand(days, x, band);
    renderDateAxis(first, last);
  }

  function selectDay(index, { reveal = true } = {}) {
    const previousIndex = selectedIndex;
    selectedIndex = Math.max(0, Math.min(daySpan, Math.round(index)));
    if (
      reveal &&
      (selectedIndex < viewStart || selectedIndex > viewStart + visibleSpan())
    ) {
      viewStart = selectedIndex - visibleSpan() / 2;
    }
    syncDate();
    if (selectedIndex !== previousIndex) onDate(selectedDate());
  }

  function syncDate() {
    calendar.value = selectedDate();
    readoutDate.dateTime = calendar.value;
    previous.disabled = selectedIndex === 0;
    next.disabled = selectedIndex === daySpan;
    showReadout();
    drawTimeline();
  }

  function selectDate(date) {
    selectDay(d3.utcDay.count(firstDay, new Date(date + "T00:00:00Z")));
  }

  calendar.addEventListener("change", () => {
    if (calendar.validity.valid) selectDate(calendar.value);
    else calendar.value = selectedDate();
  });
  previous.addEventListener("click", () => selectDay(selectedIndex - 1));
  next.addEventListener("click", () => selectDay(selectedIndex + 1));

  function zoomTimeline(factor, anchorX) {
    const x = Math.max(
      timelineMargin.left,
      Math.min(timelineWidth - timelineMargin.right, anchorX),
    );
    const anchorDay = viewStart + (x - timelineMargin.left) / pixelsPerDay;
    pixelsPerDay = Math.max(
      plotWidth() / (daySpan + 1),
      Math.min(80, pixelsPerDay * factor),
    );
    viewStart = anchorDay - (x - timelineMargin.left) / pixelsPerDay;
    drawTimeline();
  }
  viewport.addEventListener(
    "wheel",
    (event) => {
      const zooming = event.ctrlKey || event.metaKey;
      const raw = zooming
        ? Math.abs(event.deltaX) > Math.abs(event.deltaY)
          ? event.deltaX
          : event.deltaY
        : event.deltaX || (event.shiftKey ? event.deltaY : 0);
      if (!raw) return;
      event.preventDefault();
      const [x] = d3.pointer(event, svg.node());
      previewX = svg.node().contains(event.target) ? x : null;
      const delta =
        raw *
        (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? plotWidth() : 1);
      if (zooming)
        zoomTimeline(
          Math.exp(-Math.max(-250, Math.min(250, delta)) * 0.004),
          x,
        );
      else {
        viewStart += delta / pixelsPerDay;
        drawTimeline();
      }
    },
    { passive: false },
  );
  let scrubPointer = null;
  const timelineTouches = new Map();
  let touchSession = null;
  let touchGesture = null;
  let touchCommit = null;
  function scrubAtX(x) {
    const bounded = Math.max(
      timelineMargin.left,
      Math.min(timelineWidth - timelineMargin.right, x),
    );
    selectDay(dayIndexAtX(bounded), { reveal: false });
  }
  function captureTimelinePointer(event) {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* pointer already released */
    }
  }
  function beginTouchGesture() {
    clearTimeout(touchCommit);
    touchCommit = null;
    touchSession.hadMultiple = true;
    const [a, b] = [...timelineTouches.values()];
    const centerX = (a.x + b.x) / 2;
    touchGesture = {
      distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      scale: pixelsPerDay,
      anchorDay: viewStart + (centerX - timelineMargin.left) / pixelsPerDay,
    };
  }
  function moveTouchGesture() {
    const [a, b] = [...timelineTouches.values()];
    const centerX = (a.x + b.x) / 2;
    const distance = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    pixelsPerDay = Math.max(
      plotWidth() / (daySpan + 1),
      Math.min(80, (touchGesture.scale * distance) / touchGesture.distance),
    );
    viewStart =
      touchGesture.anchorDay - (centerX - timelineMargin.left) / pixelsPerDay;
    drawTimeline();
  }
  function finishTimelinePointer(event) {
    if (timelineTouches.has(event.pointerId)) {
      clearTimeout(touchCommit);
      touchCommit = null;
      // A two-finger gesture never turns into a scrub as fingers lift one by one.
      if (
        event.type === "pointerup" &&
        timelineTouches.size === 1 &&
        !touchSession.hadMultiple &&
        touchSession.eligible
      ) {
        touchReadout = true;
        scrubAtX(d3.pointer(event, event.currentTarget)[0]);
      }
      timelineTouches.delete(event.pointerId);
      if (timelineTouches.size >= 2) beginTouchGesture();
      else touchGesture = null;
      if (!timelineTouches.size) touchSession = null;
    }
    if (event.pointerId === scrubPointer) scrubPointer = null;
  }
  svg
    .on("pointerdown", (event) => {
      if (event.button !== 0) return;
      const [x, y] = d3.pointer(event, event.currentTarget);
      keyboardReadout = false;
      touchReadout = false;
      if (event.pointerType === "touch") {
        event.preventDefault();
        if (!timelineTouches.size)
          touchSession = {
            start: { x, y },
            active: false,
            hadMultiple: false,
            eligible:
              x >= timelineMargin.left &&
              x <= timelineWidth - timelineMargin.right,
          };
        timelineTouches.set(event.pointerId, { x, y });
        captureTimelinePointer(event);
        viewport.focus({ preventScroll: true });
        if (timelineTouches.size >= 2) beginTouchGesture();
        return;
      }
      if (x < timelineMargin.left) return;
      event.preventDefault();
      scrubPointer = event.pointerId;
      viewport.focus({ preventScroll: true });
      captureTimelinePointer(event);
      scrubAtX(x);
    })
    .on("pointermove", (event) => {
      const [x, y] = d3.pointer(event, event.currentTarget);
      if (timelineTouches.has(event.pointerId)) {
        event.preventDefault();
        timelineTouches.set(event.pointerId, { x, y });
        if (timelineTouches.size >= 2 && touchGesture) moveTouchGesture();
        else if (!touchSession.hadMultiple && touchSession.eligible) {
          if (touchSession.active) scrubAtX(x);
          else if (
            !touchCommit &&
            Math.hypot(x - touchSession.start.x, y - touchSession.start.y) >= 4
          ) {
            // Give the second finger a short arrival window before committing a scrub.
            touchCommit = setTimeout(() => {
              touchCommit = null;
              if (timelineTouches.size === 1 && !touchSession?.hadMultiple) {
                touchSession.active = true;
                scrubAtX([...timelineTouches.values()][0].x);
              }
            }, 60);
          }
        }
      } else if (event.pointerType !== "touch") {
        keyboardReadout = false;
        touchReadout = false;
        previewX = x;
        if (event.pointerId === scrubPointer) scrubAtX(x);
        else drawTimeline();
      }
    })
    .on("pointerup pointercancel lostpointercapture", finishTimelinePointer)
    .on("pointerleave.readout", () => {
      previewX = null;
      drawTimeline();
    });
  viewport.addEventListener("focus", () => {
    keyboardReadout = scrubPointer === null && !timelineTouches.size && viewport.matches(":focus-visible");
    drawTimeline();
  });
  viewport.addEventListener("blur", () => {
    touchReadout = false;
    keyboardReadout = false;
    drawTimeline();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !tooltip.hidden) {
      tooltipDismissed = true;
      tooltip.hidden = true;
    }
  });
  window.addEventListener("blur", () => {
    clearTimeout(touchCommit);
    touchCommit = null;
    timelineTouches.clear();
    touchSession = null;
    touchGesture = null;
    scrubPointer = null;
    previewX = null;
    touchReadout = false;
    keyboardReadout = false;
    drawTimeline();
  });

  function stepDateWithArrow(event) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const target = event.target;
    if (
      target instanceof Element &&
      (target.isContentEditable ||
        target.closest('input, textarea, select, [role="textbox"]'))
    )
      return;
    const step = event.shiftKey ? 7 : 1;
    event.preventDefault();
    keyboardReadout = true;
    selectDay(selectedIndex + (event.key === "ArrowRight" ? step : -step));
  }
  viewport.addEventListener("keydown", stepDateWithArrow);
  viewport.addEventListener("keydown", (event) => {
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      selectDay(event.key === "Home" ? 0 : daySpan);
    } else if (["+", "=", "-"].includes(event.key)) {
      event.preventDefault();
      zoomTimeline(
        event.key === "-" ? 0.8 : 1.25,
        timelineMargin.left + plotWidth() / 2,
      );
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      viewStart += visibleSpan() * (event.key === "PageDown" ? 0.8 : -0.8);
      drawTimeline();
    } else {
      return;
    }
    keyboardReadout = true;
  });

  new ResizeObserver(([entry]) => {
    const span = timelineWidth ? visibleSpan() : DETAIL_DAYS;
    const center = timelineWidth ? viewStart + span / 2 : selectedIndex;
    timelineWidth = Math.floor(entry.contentRect.width);
    if (!timelineWidth) return;
    pixelsPerDay = plotWidth() / span;
    viewStart = center - span / 2;
    drawTimeline();
  }).observe(svg.node());
  document.querySelector("#timeline-status").hidden = true;
  syncDate();
  return { selectedDate };
}
