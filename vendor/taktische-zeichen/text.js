import { applyFontStyles, calculateTextWidth } from "./font.js";
export function renderText(svg, text) {
    return applyFontStyles(svg.registerText().textNode("text", text)).attr("stroke", "none");
}
export function createTextSymbol(text) {
    const width = calculateTextWidth(text);
    return {
        size: [width, getTextHeight(text)],
        render: (svg) => renderText(svg, text)
            .attr("x", "0")
            .attr("y", "21.5")
            .attr("fill", "currentColor"),
        cover: false,
    };
}
function getTextHeight(text) {
    return ["g", "j", "p", "q", "y"].some((letter) => text.includes(letter))
        ? 28
        : 21.5;
}
