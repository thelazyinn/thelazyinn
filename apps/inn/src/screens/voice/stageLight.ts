import { BLEND, compile, ROLL, TONES } from "./lightWave";

type Colour = readonly [number, number, number];

/** One bubble with someone in it. Places and sizes are in CSS pixels from the top left. */
export type Ball = {
  x: number;
  y: number;
  size: number;
  /** Where it dripped from, and how much still hangs on there, 0 to 1. */
  home: { x: number; y: number; size: number; hold: number };
  /** Which way it is moving, as a stretch. */
  pull: { x: number; y: number };
  shown: number;
  speaks: number;
  thinks: number;
};
export type Ring = { x: number; y: number; age: number; strength: number };

export type Scene = {
  width: number;
  height: number;
  time: number;
  balls: readonly [Ball, Ball];
  rings: readonly [Ring, Ring, Ring];
  /** The voice that is heard, and the person's own, low to high. */
  voice: Float32Array;
  own: Float32Array;
  narrates: number;
  listens: number;
  writes: number;
  /** The height at which the person's wave runs. */
  floor: number;
};

export type Face = { picture: HTMLCanvasElement; colours: readonly [Colour, Colour] };

/**
 * The light is drawn in steps, so that every point only does work that shows. Mist and glow change
 * slowly from place to place, so they are drawn small and stretched. The waves have one shape for
 * each column. Only what has fine detail is worked out for every point of the screen.
 *
 * The first two share one sheet, because changing what is drawn on costs as much as the drawing:
 * the waves lie in the lowest rows, and the small picture starts above them.
 */
const WAVES = 4;
const ABOVE = WAVES + 1;
/** Each point of the small picture stands for this many on the screen, both ways. */
const SOFT = 6;

/** Everything about one frame, shared by the three steps. Its order is the order in `paint`. */
const FRAME = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
layout(std140) uniform Frame {
  vec4 screen;
  vec4 bandsHeard;
  vec4 bandsOwn;
  vec4 mood;
  vec4 themeA;
  vec4 themeB;
  vec4 ball[2];
  vec4 home[2];
  vec4 moves[2];
  vec4 tintA[2];
  vec4 tintB[2];
  vec4 ring[3];
};
#define size screen.xy
#define density screen.z
#define time screen.w
#define voice bandsHeard.xyz
#define mine bandsOwn.xyz
#define colourA themeA.rgb
#define colourB themeB.rgb
`;
const FRAME_SIZE = 4 * (6 + 2 * 5 + 3);

/** What is the same for the whole screen is worked out here, once for each frame. */
const CORNERS = `${FRAME}
in vec2 at;
flat out vec3 gold;
flat out vec3 amber;
flat out vec3 rose;
flat out vec3 violet;
flat out vec2 middle;
${ROLL}
${TONES}
void main() {
  tones(gold, amber, rose, violet);
  middle = 0.24 * vec2(roll(vec2(time * 0.13, 1.5)), roll(vec2(4.5, time * 0.11)));
  gl_Position = vec4(at, 0.0, 1.0);
}`;

const SHARED = `${FRAME}
flat in vec3 gold;
flat in vec3 amber;
flat in vec3 rose;
flat in vec3 violet;
flat in vec2 middle;

${ROLL}
${BLEND}
vec3 palette(float at) {
  return blend(at, gold, amber, rose, violet);
}
float loudness(vec3 bands) {
  return clamp(bands.x * 0.6 + bands.y * 0.5 + bands.z * 0.2, 0.0, 1.0);
}

vec4 light = vec4(0.0);
void add(vec3 colour, float amount) {
  amount = max(amount, 0.0);
  light += vec4(colour, 0.75) * amount;
}
`;

/** Where a point is, seen from a bubble, and the light that the bubble gives off there. */
const BUBBLE = `
struct Look {
  vec2 d;
  vec2 way;
  float far;
  float edge;
  float r;
  float swirl;
  vec3 tint;
};
bool isThere(int n) {
  return ball[n].w >= 0.004 && ball[n].z >= 1.0;
}
// How far out the skin of a bubble is in one direction. A voice presses it outwards.
float skin(vec2 way, float speaks, float id) {
  float deep = roll(way * 1.1 + vec2(time * 0.32, id * 9.0 + 0.5));
  float middle = roll(way * 1.35 + vec2(id * 5.0 + 0.5, time * 0.8));
  return 1.0 + 0.022 * deep + 0.010 * middle
    + speaks * (0.055 * voice.x + (0.055 * voice.x + 0.025 * voice.y) * middle);
}
Look look(vec2 p, int n) {
  Look it;
  float id = float(n);
  vec4 how = moves[n];
  it.d = p - ball[n].xy;
  // Moving fast, a drop is long and thin.
  float speed = min(length(how.xy), 0.26);
  if (speed > 0.001) {
    vec2 along = normalize(how.xy);
    float forward = dot(it.d, along);
    vec2 aside = it.d - along * forward;
    it.d = along * forward / (1.0 + speed) + aside * (1.0 + speed * 0.7);
  }
  it.far = length(it.d);
  it.way = it.far > 0.001 ? it.d / it.far : vec2(0.0, 1.0);
  it.edge = ball[n].z * skin(it.way, how.z, id);
  it.r = it.far / it.edge;
  // The light it gives off is in the colours of its own picture.
  it.swirl = roll(it.way * 1.5 + vec2(time * 0.21, id * 4.0) - it.r * 0.35);
  it.tint = mix(tintA[n].rgb, tintB[n].rgb, clamp(0.5 + 0.75 * it.swirl, 0.0, 1.0));
  return it;
}
void glow(Look it, int n) {
  float shown = ball[n].w;
  float speaks = moves[n].z;
  float thinks = moves[n].w;
  float loud = loudness(voice) * speaks;
  float r = it.r;
  float curl = roll(it.way * 1.8 - r * vec2(0.5, 0.8) + vec2(float(n), time * 0.42));
  // Goes on a little way under the glass, so the small picture has no crease along its edge.
  float out_ = max(-0.06, r - 1.0);
  float lift = 1.0 + 0.45 * it.way.y;
  float span = (0.30 + 0.12 * thinks + speaks * (0.25 + 0.75 * loud)) * lift * (1.0 + 0.4 * it.swirl + 0.3 * curl);
  float halo = exp(-out_ / max(span, 0.08));
  float wide = exp(-out_ / (1.1 + 0.9 * loud));
  add(it.tint, shown * halo * (0.26 + 0.14 * thinks + speaks * (0.18 + 0.55 * loud)));
  add(mix(it.tint, tintB[n].rgb, 0.4), shown * wide * (0.06 + speaks * (0.04 + 0.15 * loud)));
  // The voice travels outwards.
  float ripple = pow(0.5 + 0.5 * cos(r * 7.0 - time * 4.4 + it.swirl * 1.3), 3.0);
  add(mix(it.tint, vec3(1.0), 0.25), shown * speaks * ripple * loud * exp(-out_ * 1.7) * smoothstep(1.0, 1.25, r) * 0.2);
}
`;

/** The first step: mist, rays and glow, drawn small. The second picture is what the dust needs. */
const AIR = `${SHARED}
${BUBBLE}
uniform float small;
layout(location = 0) out vec4 soft;
layout(location = 1) out vec4 air;

// The narrator has no body. Their voice moves through mist that fills the room.
vec4 room(vec2 p) {
  float narrates = mood.x;
  float loud = loudness(voice) * narrates;
  vec2 q = (p - size * vec2(0.5, 0.56)) / size.y;
  vec2 slow = vec2(roll(q * 1.3 + time * 0.05), roll(q * 1.3 + vec2(7.3, 2.1) - time * 0.04));
  float mist = 0.5 + 0.5 * roll(q * 1.7 + slow * 1.5 + vec2(time * 0.03, -time * 0.06));
  float body = mist * mist * (3.0 - 2.0 * mist);
  float reach = exp(-length((q - middle) * vec2(1.25, 0.95)) * (2.6 - 0.9 * loud));
  vec3 colour = palette(0.18 + 0.32 * slow.x + 0.18 * mist + time * 0.012);

  if (narrates > 0.01) {
    // Folds of the mist, one behind the other. The near one is lit, the far one is only deep.
    float near = 0.5 + 0.5 * roll(q * 2.6 + slow * 1.9 + vec2(-time * 0.05, -time * 0.1));
    float fold = smoothstep(0.35, 0.95, near) * body;
    vec3 deep = colour * colour * 1.1;
    add(deep, narrates * reach * body * (0.34 + 0.5 * loud));
    add(mix(colour, palette(0.62 + 0.2 * slow.y), 0.4), narrates * reach * fold * (0.1 + 0.8 * loud));
    // A lamp somewhere above. Its rays turn slowly, and the voice opens them.
    vec2 lamp = q - vec2(0.10 * sin(time * 0.07), 0.78);
    float turn = atan(lamp.x, -lamp.y);
    float rays = 0.55 * roll(vec2(turn * 5.0 + time * 0.05, time * 0.10)) + 0.45 * roll(vec2(turn * 11.0 - time * 0.07, 3.0 + time * 0.13));
    rays = smoothstep(-0.05, 0.75, rays) * exp(-length(lamp) * (1.7 - 0.5 * loud)) * smoothstep(1.3, 0.2, abs(turn));
    add(mix(colour, vec3(1.0, 0.95, 0.86), 0.45), narrates * rays * (0.2 + 0.85 * loud) * (0.45 + 0.55 * mist));
  }
  // A little is always there, so the room never goes dead.
  add(colour, 0.055 * body * reach);

  return vec4(slow, reach, mist);
}

void main() {
  vec2 p = (gl_FragCoord.xy - vec2(0.0, float(${ABOVE}))) * small;
  air = room(p);
  for (int n = 0; n < 2; n++) {
    if (!isThere(n)) continue;
    float loud = loudness(voice) * moves[n].z;
    // Farther out than this its light is too weak to see.
    if (length(p - ball[n].xy) / ball[n].z > 2.0 + 8.0 * (1.1 + 0.9 * loud)) continue;
    glow(look(p, n), n);
  }
  soft = light;
}`;

/** The second step: the shape of the person's own waves, one row for each and a point a column. */
const SHAPES = `${SHARED}
layout(location = 0) out vec4 shape;
layout(location = 1) out vec4 shade;

void main() {
  float listens = mood.y;
  float x = gl_FragCoord.x / size.x;
  float across = gl_FragCoord.x / (430.0 * density);
  float ends = smoothstep(0.0, 0.16, x) * smoothstep(1.0, 0.84, x);
  float id = floor(gl_FragCoord.y);
  float band = id < 0.5 ? mine.x : (id < 1.5 ? mine.y : mine.z);
  float drift = time * (0.22 + 0.13 * id) * (mod(id, 2.0) * 2.0 - 1.0);
  float swell = roll(vec2(across * (1.1 + 0.55 * id) + drift, time * 0.23 + id * 6.1));
  float peak = roll(vec2(across * (2.7 + 0.9 * id) - drift * 2.1, time * 0.7 + id * 3.3));
  float height = 7.0 + 13.0 * swell;
  height += listens * (10.0 + 92.0 * band * (0.45 + 0.75 * peak + 0.35 * swell));
  float sweep = fract(time * 0.42 + id * 0.08) * 1.5 - 0.25;
  height += mood.z * 34.0 * exp(-pow((x - sweep) / 0.13, 2.0));
  // The crest catches the light in places, like silk.
  float silk = 0.25 + 0.75 * smoothstep(-0.3, 0.7, roll(vec2(across * 2.2 - drift * 3.0, id * 4.7 + time * 0.3)));
  shape = vec4(height * (0.35 + 0.65 * ends) - 16.0, silk, ends, 9.0 + 16.0 * band * listens);
  shade = vec4(palette(x * 0.55 + id * 0.17 + 0.12 * swell + time * 0.02), 1.0);
}`;

/** What the last step does everywhere: it stretches the soft light and adds dust and grain. */
const screenWith = (tools: string, details: string) => `${SHARED}
uniform sampler2D sheet;
uniform sampler2D under;
uniform float small;
out vec4 shows;

// Dust that hangs in the light.
void dust(vec2 p, vec4 air) {
  float narrates = mood.x;
  vec2 q = (p - size * vec2(0.5, 0.56)) / size.y;
  for (int n = 0; n < 2; n++) {
    float id = float(n);
    vec2 at = q * (11.0 + id * 8.0) + vec2(sin(time * 0.09 + id) * 0.8, -time * (0.11 + 0.07 * id) * (1.0 + narrates));
    at += air.xy * 0.8;
    vec2 cell = floor(at);
    float one = hash(cell + id * 17.0);
    if (one < 0.45) continue;
    vec2 spot = fract(at) - 0.5 - (vec2(hash(cell + 3.1), hash(cell + 8.7)) - 0.5) * 0.6;
    float grow = 0.03 + 0.07 * one * one;
    float from = length(spot);
    if (from >= grow) continue;
    float speck = smoothstep(grow, grow * 0.15, from);
    float twinkle = 0.5 + 0.5 * sin(time * (0.5 + one * 1.3) + one * 40.0);
    float strength = (0.10 + narrates * (0.35 + 0.9 * loudness(voice) * narrates)) * twinkle;
    vec3 colour = palette(0.18 + 0.32 * air.x + 0.18 * air.w + time * 0.012);
    add(mix(colour, vec3(1.0, 0.95, 0.88), 0.6), speck * strength * (0.25 + 1.6 * air.z));
  }
}

${tools}
void main() {
  vec2 p = gl_FragCoord.xy;
  vec2 at = max(p / small, vec2(0.5)) + vec2(0.0, float(${ABOVE}));
  // Past the last point on the right the sheet is empty.
  at.x = min(at.x, ceil(size.x / small) - 0.5);
  at /= vec2(textureSize(sheet, 0));
  light = texture(sheet, at);
  dust(p, texture(under, at));
  // The room under a listening microphone is lit from below.
  if (mood.y > 0.001) {
    float loud = loudness(mine);
    float bed = mood.y * exp(-p.y / density / (70.0 + 130.0 * loud)) * (0.08 + 0.26 * loud);
    if (bed > 0.0003) add(palette(p.x / size.x * 0.55 + time * 0.02), bed);
  }
  for (int n = 0; n < 3; n++) {
    vec4 one = ring[n];
    if (one.w > 0.004) {
      float wave = (length(p - one.xy) - one.z) / (10.0 * density + one.z * 0.12);
      add(mix(palette(0.2 + time * 0.02), vec3(1.0), 0.3), exp(-wave * wave) * one.w);
    }
  }
  ${details}
  // Bright places roll off softly, as they do on film.
  vec3 colour = light.rgb;
  float peak = max(light.r, max(light.g, light.b));
  if (peak > 0.35) colour = mix(colour, 1.0 - exp(-colour * 1.25), smoothstep(0.35, 1.1, peak));
  colour += (hash(p + fract(time) * 61.0) - 0.5) * 0.014;
  float alpha = clamp(max(light.a, max(colour.r, max(colour.g, colour.b))), 0.0, 1.0);
  shows = vec4(clamp(colour, 0.0, alpha), alpha);
}`;
const PLAIN = screenWith("", "");

/** What is sharp. It is only drawn in boxes around the waves and the bubbles. */
const DETAILS = `
${BUBBLE}
uniform sampler2D face0;
uniform sampler2D face1;

// Paints over everything drawn so far.
void cover(vec3 colour, float amount) {
  amount = clamp(amount, 0.0, 1.0);
  light = vec4(mix(light.rgb, colour, amount), mix(min(light.a, 1.0), 1.0, amount));
}

// The person's own voice: sheets of light along the bottom.
void water(vec2 p) {
  float listens = mood.y;
  float loud = loudness(mine);
  // Above this no crest or glow can be seen.
  if (p.y < bandsOwn.w) {
    float power = 0.16 + 0.84 * max(listens, mood.z * 0.6);
    float depth = 22.0 + 40.0 * listens * (0.3 + loud);
    float filled = power * (0.10 + 0.17 * listens * (0.35 + loud));
    float height = (p.y - mood.w) / density;
    for (int n = 0; n < ${WAVES}; n++) {
      ivec2 at = ivec2(int(p.x), n);
      vec4 shape = texelFetch(sheet, at, 0);
      vec3 colour = texelFetch(under, at, 0).rgb;
      float under = shape.x - height;
      float away = abs(under);
      if (under > 0.0) add(colour, filled * exp(-under / depth) * (0.35 + 0.65 * shape.z));
      float line = exp(-away / 0.9) * 0.7 + exp(-away / shape.w) * 0.2;
      add(mix(colour, vec3(1.0, 0.97, 0.93), 0.35 + 0.3 * loud), power * shape.z * shape.y * line);
    }
  }
}

void bubble(vec2 p, int id) {
  if (!isThere(id)) return;
  vec4 here = ball[id];
  vec4 from = home[id];
  bool hangs = from.w > 0.01;
  float reach = here.z * 1.7 + 2.0 * density;
  vec2 between = hangs ? (here.xy + from.xy) * 0.5 : here.xy;
  if (hangs) reach = max(reach, from.z + 2.0 * density) + length(here.xy - from.xy) * 0.5;
  if (length(p - between) > reach) return;

  float shown = here.w;
  float speaks = moves[id].z;
  float thinks = moves[id].w;
  float loud = loudness(voice) * speaks;
  vec3 one = tintA[id].rgb;
  vec3 two = tintB[id].rgb;
  Look it = look(p, id);
  vec2 way = it.way;
  vec3 tint = it.tint;

  // What still hangs on to where it came from.
  float inside = it.far - it.edge;
  if (hangs) {
    float rest = length(p - from.xy) - from.z * from.w;
    float k = here.z * 0.85 * from.w + 1.0;
    float h = max(k - abs(inside - rest), 0.0) / k;
    float drop = min(inside, rest) - h * h * k * 0.25;
    float glass = smoothstep(1.2 * density, -1.2 * density, drop) * step(0.0, inside);
    float rim = smoothstep(-5.0 * density, 0.0, drop);
    cover(mix(tint * 0.35, mix(tint, vec3(1.0), 0.4), rim), glass * (0.45 + 0.5 * rim) * shown * smoothstep(0.12, 0.5, from.w));
  }

  float body = smoothstep(0.9 * density, -0.9 * density, inside) * shown;
  if (body < 0.003) return;
  vec2 n = it.d / it.edge;
  float rr = min(dot(n, n), 1.0);
  float z = sqrt(1.0 - rr);
  // A ball of glass bends the picture most near its edge.
  vec2 bent = n * (0.90 + 0.10 * rr * rr);
  bent += 0.012 * speaks * loud * vec2(roll(n * 3.0 + time), roll(n * 3.0 - time));
  vec2 at = bent * 0.5 + 0.5;
  // Read at the size it is shown, because the edge of a branch can't tell the size by itself.
  float shrink = max(0.0, log2(float(textureSize(face0, 0).x) / (2.0 * it.edge)));
  vec3 colour = (id == 0 ? textureLod(face0, at, shrink) : textureLod(face1, at, shrink)).rgb;
  float grey = dot(colour, vec3(0.3, 0.59, 0.11));

  // Thinking clouds the glass, with light moving through it.
  float fog = 0.5 + 0.5 * roll(n * 1.6 + vec2(roll(n * 1.2 + time * 0.35), time * 0.3) * 1.4);
  vec3 cloud = mix(one, two, fog) * (0.25 + 0.75 * fog);
  colour = mix(colour, mix(vec3(grey), colour, 0.6) * 0.62 + cloud * 0.5, thinks * 0.75);

  colour *= 0.9 + 0.22 * n.y;
  colour *= mix(1.0, 0.42, smoothstep(0.5, 1.0, sqrt(rr)));
  float facing = pow(1.0 - z, 2.6);
  vec3 film = 0.5 + 0.5 * cos(6.28318 * (vec3(0.0, 0.33, 0.67) + z * 1.4 + 0.25 * it.swirl + n.y * 0.35 + time * 0.03));
  vec3 rimLight = mix(tint, film, 0.42) * (0.75 + 0.85 * loud + 0.3 * thinks);
  colour = mix(colour, rimLight, facing * 0.72);
  colour += tint * facing * facing * (0.35 + 0.9 * loud);
  // Light runs round the rim while it thinks.
  float turned = 0.5 + 0.5 * dot(way, vec2(cos(time * 2.3), sin(time * 2.3)));
  float other = 0.5 + 0.5 * dot(way, vec2(cos(time * 2.3 + 2.7), sin(time * 2.3 + 2.7)));
  colour += mix(tint, vec3(1.0), 0.55) * smoothstep(0.62, 0.98, rr) * thinks * (pow(turned, 12.0) * 1.15 + pow(other, 18.0) * 0.55);
  // A window above it, and its reflection below.
  vec2 pane = mat2(0.82, 0.57, -0.57, 0.82) * (n - vec2(-0.40, 0.60));
  float shine = smoothstep(1.0, 0.0, length(pane * vec2(3.0, 7.5)));
  colour += vec3(1.0, 0.99, 0.97) * shine * 0.5;
  float below = pow(max(0.0, dot(way, vec2(0.62, -0.785))), 9.0) * smoothstep(0.70, 0.90, rr) * smoothstep(1.0, 0.93, rr);
  colour += mix(tint, vec3(1.0), 0.5) * below * 0.42;
  cover(colour, body);
  // The second one also shines on the first.
  if (id == 0 && isThere(1)) {
    vec4 before = light;
    light = vec4(0.0);
    glow(look(p, 1), 1);
    light = before + light * body;
  }
}

`;
const FINE = screenWith(DETAILS, "water(p); bubble(p, 0); bubble(p, 1);");

/** How far up the waves reach with their glow, in CSS pixels above the floor. */
const waveTop = ({ listens, writes, own }: Scene) => {
  const loud = Math.max(...own);
  const highest = 4 + listens * (10 + 143 * loud) + writes * 34;
  return highest + 5.5 * (9 + 16 * loud * listens);
};

/** The box around a bubble, and around what still hangs on to where it came from. */
function boxOf({ x, y, size, home, shown }: Ball) {
  if (shown < 0.004 || size <= 0) return null;
  const reach = size * 1.7 + 2;
  const box = { left: x - reach, right: x + reach, top: y - reach, bottom: y + reach };
  if (home.hold <= 0.01) return box;
  const rest = home.size + 2;
  return {
    left: Math.min(box.left, home.x - rest),
    right: Math.max(box.right, home.x + rest),
    top: Math.min(box.top, home.y - rest),
    bottom: Math.max(box.bottom, home.y + rest),
  };
}

export type StageLight = {
  resize: (width: number, height: number, density: number) => void;
  theme: (a: Colour, b: Colour) => void;
  face: (at: 0 | 1, face: Face) => void;
  paint: (scene: Scene) => void;
  end: () => void;
};

type Step = { program: WebGLProgram; place: (name: string) => WebGLUniformLocation | null };

/** Two pictures that are drawn on together and read by the last step. */
function createSheet(gl: WebGL2RenderingContext) {
  const room = gl.createFramebuffer();
  const pictures = [gl.createTexture(), gl.createTexture()] as const;
  const open = () => gl.bindFramebuffer(gl.FRAMEBUFFER, room);
  open();
  pictures.forEach((picture, at) => {
    gl.activeTexture(gl.TEXTURE2 + at);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const spot = gl.COLOR_ATTACHMENT0 + at;
    gl.framebufferTexture2D(gl.FRAMEBUFFER, spot, gl.TEXTURE_2D, picture, 0);
  });
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  return {
    open,
    resize(width: number, height: number) {
      const { RGBA16F, RGBA, HALF_FLOAT } = gl;
      pictures.forEach((_, at) => {
        gl.activeTexture(gl.TEXTURE2 + at);
        gl.texImage2D(gl.TEXTURE_2D, 0, RGBA16F, width, height, 0, RGBA, HALF_FLOAT, null);
      });
    },
    isReady() {
      open();
      return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    },
    end() {
      gl.deleteFramebuffer(room);
      for (const picture of pictures) gl.deleteTexture(picture);
    },
  };
}

/** Draws the whole stage of voice mode. Null where there is no graphics chip to do it. */
export function stageLight(canvas: HTMLCanvasElement): StageLight | null {
  const gl = canvas.getContext("webgl2", {
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
  });
  if (!gl || gl.isContextLost()) return null;
  if (
    !gl.getExtension("EXT_color_buffer_float") &&
    !gl.getExtension("EXT_color_buffer_half_float")
  ) {
    return null;
  }
  const corners = compile(gl, gl.VERTEX_SHADER, CORNERS);
  const build = (source: string): Step | null => {
    const paints = compile(gl, gl.FRAGMENT_SHADER, source);
    const program = gl.createProgram();
    if (!corners || !paints) return null;
    gl.attachShader(program, corners);
    gl.attachShader(program, paints);
    gl.bindAttribLocation(program, 0, "at");
    gl.linkProgram(program);
    gl.deleteShader(paints);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error("The stage can't be drawn", gl.getProgramInfoLog(program));
      return null;
    }
    gl.uniformBlockBinding(program, gl.getUniformBlockIndex(program, "Frame"), 0);
    return { program, place: (name) => gl.getUniformLocation(program, name) };
  };
  const air = build(AIR);
  const shapes = build(SHAPES);
  const plain = build(PLAIN);
  const fine = build(FINE);
  gl.deleteShader(corners);
  if (!air || !shapes || !plain || !fine) return null;

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const values = new Float32Array(FRAME_SIZE);
  const frame = gl.createBuffer();
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, frame);
  gl.bufferData(gl.UNIFORM_BUFFER, values.byteLength, gl.DYNAMIC_DRAW);

  const sheet = createSheet(gl);
  sheet.resize(1, 1);
  if (!sheet.isReady()) return null;

  const faces = [0, 1].map((slot) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([40, 34, 30, 255]),
    );
    return texture;
  });
  // biome-ignore lint/correctness/useHookAtTopLevel: this is WebGL's useProgram, not a hook
  const use = ({ program }: Step) => gl.useProgram(program);
  for (const step of [air, plain, fine]) {
    use(step);
    gl.uniform1f(step.place("small"), SOFT);
    ["face0", "face1", "sheet", "under"].forEach((name, slot) => {
      gl.uniform1i(step.place(name), slot);
    });
  }
  let density = 1;
  const soft = { width: 1, height: 1 };
  const colours: [Colour, Colour] = [
    [1, 1, 1],
    [1, 1, 1],
  ];
  const tints: [Face["colours"], Face["colours"]] = [colours, colours];

  return {
    resize(width, height, scale) {
      density = scale;
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      soft.width = Math.max(1, Math.ceil(canvas.width / SOFT));
      soft.height = Math.max(1, Math.ceil(canvas.height / SOFT));
      sheet.resize(Math.max(1, canvas.width), soft.height + ABOVE);
    },
    theme(a, b) {
      colours[0] = a;
      colours[1] = b;
    },
    face(slot, { picture, colours: own }) {
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindTexture(gl.TEXTURE_2D, faces[slot] ?? null);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      tints[slot] = own;
    },
    paint(scene) {
      const { width, height, time, balls, rings, voice, own, floor } = scene;
      const { narrates, listens, writes } = scene;
      const waves = floor - waveTop(scene);
      const up = (y: number) => (height - y) * density;
      let at = 0;
      const put = (a: number, b: number, c: number, d = 0) => {
        values[at] = a;
        values[at + 1] = b;
        values[at + 2] = c;
        values[at + 3] = d;
        at += 4;
      };
      put(canvas.width, canvas.height, density, time);
      put(voice[0] ?? 0, voice[1] ?? 0, voice[2] ?? 0);
      put(own[0] ?? 0, own[1] ?? 0, own[2] ?? 0, up(waves));
      put(narrates, listens, writes, up(floor));
      for (const colour of colours) put(...colour);
      for (const { x, y, size, shown } of balls) put(x * density, up(y), size * density, shown);
      for (const { home } of balls) {
        put(home.x * density, up(home.y), home.size * density, home.hold);
      }
      for (const { pull, speaks, thinks } of balls) put(pull.x, -pull.y, speaks, thinks);
      for (const [one] of tints) put(...one);
      for (const [, two] of tints) put(...two);
      for (const { x, y, age, strength } of rings) {
        put(x * density, up(y), age * density, strength);
      }
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, values);

      sheet.open();
      // Without this the chip first fetches what was drawn here the last time.
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.viewport(0, ABOVE, soft.width, soft.height);
      use(air);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.viewport(0, 0, canvas.width, WAVES);
      use(shapes);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      use(plain);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      use(fine);
      gl.enable(gl.SCISSOR_TEST);
      const strip = { left: 0, right: width, top: waves, bottom: height };
      for (const box of [strip, ...balls.map(boxOf)]) {
        if (!box) continue;
        const left = Math.floor(box.left * density);
        const bottom = Math.floor(up(box.bottom));
        const wide = Math.ceil(box.right * density) - left;
        gl.scissor(left, bottom, Math.max(0, wide), Math.max(0, Math.ceil(up(box.top)) - bottom));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.SCISSOR_TEST);
    },
    end() {
      sheet.end();
      for (const texture of faces) gl.deleteTexture(texture);
      gl.deleteBuffer(buffer);
      gl.deleteBuffer(frame);
      for (const { program } of [air, shapes, plain, fine]) gl.deleteProgram(program);
    },
  };
}
