import { createFontStyle } from "./font.js";
export class Element {
    name;
    attributes = {};
    styles = {};
    constructor(name) {
        this.name = name;
    }
    attr(key, value) {
        if (value !== undefined)
            this.attributes[key] = value.toString();
        return this;
    }
    style(key, value) {
        if (value !== undefined)
            this.styles[key] = value.toString();
        return this;
    }
    renderTag(autoClose) {
        let tag = `<${this.name}`;
        const attributes = this.renderAttributes();
        if (attributes)
            tag += ` ${attributes}`;
        if (autoClose)
            tag += " /";
        tag += ">";
        return tag;
    }
    renderAttributes() {
        const attrs = this.attributes;
        const style = Object.entries(this.styles)
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([key, value]) => `${key}:${value}`)
            .join(";");
        if (style)
            attrs.style = style;
        return Object.entries(attrs)
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([key, value]) => `${key}="${value}"`)
            .join(" ");
    }
}
export class Leaf extends Element {
    render() {
        return this.renderTag(true);
    }
}
export class Container extends Element {
    children = [];
    push(child) {
        this.children.push(child);
        return this;
    }
    render() {
        if (!this.children.length)
            return this.renderTag(true);
        return (this.renderTag(false) +
            this.children.map((c) => c.render()).join("") +
            `</${this.name}>`);
    }
}
export class TextNode extends Element {
    text;
    constructor(name, text) {
        super(name);
        this.text = text;
    }
    render() {
        return (this.renderTag(false) + "<![CDATA[" + this.text + `]]></${this.name}>`);
    }
}
export class SVG extends Container {
    options;
    isTextRegistered = false;
    defs = new Container("defs");
    constructor(options) {
        super("svg");
        this.options = options;
        this.attr("xmlns", "http://www.w3.org/2000/svg");
        this.push(this.defs);
    }
    def(element) {
        this.defs.push(element);
        return this;
    }
    registerText() {
        if (!this.isTextRegistered && !this.options?.skipFontRegistration) {
            this.def(createFontStyle(this));
            this.isTextRegistered = true;
        }
        return this;
    }
    g() {
        return new Container("g");
    }
    path(d) {
        return new Leaf("path").attr("d", d);
    }
    circle(center, radius) {
        return new Leaf("circle")
            .attr("cx", center[0])
            .attr("cy", center[1])
            .attr("r", radius);
    }
    rect(pos, size) {
        return new Leaf("rect")
            .attr("x", pos[0])
            .attr("y", pos[1])
            .attr("width", size[0])
            .attr("height", size[1]);
    }
    line(start, end) {
        return new Leaf("line")
            .attr("x1", start[0])
            .attr("y1", start[1])
            .attr("x2", end[0])
            .attr("y2", end[1]);
    }
    mask(id) {
        return new Container("mask").attr("id", id);
    }
    clipPath(id) {
        return new Container("clipPath").attr("id", id);
    }
    use(href) {
        return new Leaf("use").attr("href", href);
    }
    textNode(name, content) {
        return new TextNode(name, content);
    }
    render() {
        return '<?xml version="1.0" encoding="UTF-8"?>\n' + super.render();
    }
}
