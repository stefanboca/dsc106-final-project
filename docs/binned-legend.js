const d3 = window.d3;

export function drawBinnedLegend(selector, { boundaries, colors, label, formatTick }) {
  const width = 265;
  const position = d3.scaleLinear()
    .domain([boundaries[0], boundaries.at(-1)])
    .range([14, width - 22]);
  const svg = d3.select(selector)
    .attr("role", "img").attr("aria-label", label)
    .append("svg").attr("viewBox", `0 0 ${width} 32`).attr("aria-hidden", "true");

  svg.selectAll("rect").data(d3.pairs(boundaries)).join("rect")
    .attr("x", ([low]) => position(low)).attr("y", 1)
    .attr("width", ([low, high]) => position(high) - position(low))
    .attr("height", 8).attr("fill", (_, index) => colors[index]);
  svg.append("g").attr("transform", "translate(0,10)")
    .attr("color", "#4d656f")
    .call(d3.axisBottom(position).tickValues(boundaries).tickSize(3).offset(0).tickFormat(formatTick))
    .call((axis) => axis.select(".domain").remove());
}
