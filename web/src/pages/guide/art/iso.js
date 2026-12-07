/**
 * Isometric geometry for the guide's scene illustrations.
 *
 * Every scene is a handful of boxes, cylinders and flat shapes in one
 * isometric projection with one light source: tops are lit, faces towards the
 * lower left are in half light, faces towards the lower right are in shade.
 * Drawing them through these helpers rather than by hand is what keeps twelve
 * illustrations in one style: the angles, the light and the rounding are the
 * same everywhere because they come from the same few lines.
 *
 * Coordinates are (x, y, z): x runs down-right, y runs down-left, z is up. A
 * box's visible faces are its top (z + h), its "left" face (the y + d side,
 * facing the lower left) and its "right" face (the x + w side, facing the lower
 * right). The output is SVG path data, as strings; nothing here touches the DOM.
 */

const COS = Math.cos(Math.PI / 6);
const SIN = 0.5;

const round = (n) => Math.round(n * 10) / 10;

/** A 3D point on the 2D drawing, given where (0, 0, 0) sits. */
export function project([x, y, z], origin) {
  return [origin[0] + (x - y) * COS, origin[1] + (x + y) * SIN - z];
}

/** Path data for a polygon through 3D points. */
export function poly(points, origin) {
  const flat = points.map((p) => project(p, origin));
  return `M${flat.map(([a, b]) => `${round(a)} ${round(b)}`).join('L')}Z`;
}

/** Path data for an open line through 3D points (for strokes). */
export function line(points, origin) {
  const flat = points.map((p) => project(p, origin));
  return `M${flat.map(([a, b]) => `${round(a)} ${round(b)}`).join('L')}`;
}

/**
 * The origin that centres a w × d × h block in a 120 × 100 drawing, with
 * `lift` extra units of height above it (a roof, an antenna) and `drop` below
 * the centre line, so the ground shadow has room.
 */
export function centre(w, d, h, { lift = 0, drop = 4 } = {}) {
  const width = (w - d) * COS;
  const top = h + lift;
  const height = (w + d) * SIN + top;
  return [60 - width / 2, 50 - height / 2 + top + drop];
}

/** The three visible faces of a box, back to front. */
export function box([x, y, z], [w, d, h], origin, tones = ['top', 'left', 'right']) {
  return [
    {
      d: poly(
        [
          [x, y + d, z],
          [x + w, y + d, z],
          [x + w, y + d, z + h],
          [x, y + d, z + h],
        ],
        origin
      ),
      tone: tones[1],
    },
    {
      d: poly(
        [
          [x + w, y, z],
          [x + w, y + d, z],
          [x + w, y + d, z + h],
          [x + w, y, z + h],
        ],
        origin
      ),
      tone: tones[2],
    },
    {
      d: poly(
        [
          [x, y, z + h],
          [x + w, y, z + h],
          [x + w, y + d, z + h],
          [x, y + d, z + h],
        ],
        origin
      ),
      tone: tones[0],
    },
  ];
}

/** A rectangle on a left-facing plane (y fixed). */
export function onLeft(y, [x0, x1], [z0, z1], origin, tone) {
  return {
    d: poly(
      [
        [x0, y, z0],
        [x1, y, z0],
        [x1, y, z1],
        [x0, y, z1],
      ],
      origin
    ),
    tone,
  };
}

/** A rectangle on a right-facing plane (x fixed). */
export function onRight(x, [y0, y1], [z0, z1], origin, tone) {
  return {
    d: poly(
      [
        [x, y0, z0],
        [x, y1, z0],
        [x, y1, z1],
        [x, y0, z1],
      ],
      origin
    ),
    tone,
  };
}

/** A rectangle on a flat plane (z fixed): a floor tile, a label on a lid. */
export function onTop(z, [x0, x1], [y0, y1], origin, tone) {
  return {
    d: poly(
      [
        [x0, y0, z],
        [x1, y0, z],
        [x1, y1, z],
        [x0, y1, z],
      ],
      origin
    ),
    tone,
  };
}

/** Points round a circle lying flat at height z, from angle a0 to a1 (degrees). */
function arc(cx, cy, z, r, a0, a1, steps = 12) {
  const out = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a), z]);
  }
  return out;
}

/**
 * An upright cylinder (a coin, a body, a wheel): its lit top and the two
 * halves of its side that face the viewer. The outline of a cylinder in this
 * projection turns at -45° and 135°, and the side nearest the viewer is at 45°.
 */
export function cylinder([cx, cy, z], r, h, origin, tones = ['top', 'left', 'right']) {
  const right = [...arc(cx, cy, z, r, -45, 45, 8), ...arc(cx, cy, z + h, r, 45, -45, 8)];
  const left = [...arc(cx, cy, z, r, 45, 135, 8), ...arc(cx, cy, z + h, r, 135, 45, 8)];
  return [
    { d: poly(right, origin), tone: tones[2] },
    { d: poly(left, origin), tone: tones[1] },
    { d: poly(arc(cx, cy, z + h, r, 0, 360, 24), origin), tone: tones[0] },
  ];
}

/** A ring standing on a right-facing plane (x fixed): a fan, a speaker cone. */
export function ringOnRight(x, cy, cz, r, origin, tone) {
  const pts = [];
  for (let i = 0; i <= 24; i += 1) {
    const a = (i / 24) * Math.PI * 2;
    pts.push([x, cy + r * Math.cos(a), cz + r * Math.sin(a)]);
  }
  return { d: poly(pts, origin), tone, line: true };
}

/** A soft ground shadow under a w × d footprint. */
export function shadow([x, y], [w, d], origin, spread = 4) {
  return {
    d: poly(
      [
        [x - spread, y - spread, 0],
        [x + w + spread, y - spread, 0],
        [x + w + spread, y + d + spread, 0],
        [x - spread, y + d + spread, 0],
      ],
      origin
    ),
    tone: 'shadow',
  };
}

/** A circle in drawing space (for things that are round from every side). */
export function circle(cx, cy, r) {
  return `M${round(cx - r)} ${round(cy)}a${round(r)} ${round(r)} 0 1 0 ${round(2 * r)} 0a${round(r)} ${round(r)} 0 1 0 ${round(-2 * r)} 0Z`;
}
