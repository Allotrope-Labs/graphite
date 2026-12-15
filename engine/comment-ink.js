// Comment identity is semantic: neither a color change nor compilation changes it.
const COMMENT_COLOR = Object.freeze({ kind: "theme", role: "muted" });
const COMMENT_OPACITY = 0.5;
const isComment = stroke => stroke?.comment === true;
const sameInkKind = (a, b) => isComment(a) === isComment(b) && !!a?.sketch === !!b?.sketch;
const commentColor = stroke => stroke.color || (isComment(stroke) ? COMMENT_COLOR : null);

module.exports = { COMMENT_COLOR, COMMENT_OPACITY, isComment, sameInkKind, commentColor };
