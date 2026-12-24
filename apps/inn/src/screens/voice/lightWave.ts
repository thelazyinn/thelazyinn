import type { Painter } from "./VoiceWave";

export const CORNERS = "attribute vec2 at; void main() { gl_Position = vec4(at, 0.0, 1.0); }";

/** Noise that never repeats. */
export const ROLL = `float hash(vec2 at) {
  vec3 v = fract(vec3(at.xyx) * 0.1031);
  v += dot(v, v.yzx + 33.33);
  return fract((v.x + v.y) * v.z);
}
vec2 lean(vec2 cell) {
  float turned = hash(cell) * 6.28318;
  return vec2(cos(turned), sin(turned));
}
// Rolls smoothly between about -1 and 1 and never repeats, so nothing moves on a fixed path.
float roll(vec2 at) {
  vec2 cell = floor(at);
  vec2 f = fract(at);
  vec2 ease = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float low = mix(dot(lean(cell), f), dot(lean(cell + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), ease.x);
  float high = mix(
    dot(lean(cell + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)),
    dot(lean(cell + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)),
    ease.x
  );
  return mix(low, high, ease.y) * 1.5;
}`;

/** The four colours of the palette, made from two of the theme. */
export const TONES = `// Turns a colour a little way round the colour wheel.
vec3 turn(vec3 colour, float angle) {
  const vec3 axis = vec3(0.57735);
  float c = cos(angle);
  return clamp(colour * c + cross(axis, colour) * sin(angle) + axis * dot(axis, colour) * (1.0 - c), 0.0, 1.0);
}
// The same colour at full strength: a theme's dark brown glows as amber.
vec3 vivid(vec3 colour) {
  float top = max(colour.r, max(colour.g, colour.b));
  float dull = min(colour.r, min(colour.g, colour.b));
  vec3 pure = (colour - dull * 0.55) / max(top - dull * 0.55, 0.001);
  return mix(pure * 0.97, vec3(1.0), 0.12);
}
void tones(out vec3 gold, out vec3 own, out vec3 rose, out vec3 violet) {
  // A colour that is nearly yellow already turns less, or it would go lime.
  float yellow = (colourA.g - colourA.b) / max(colourA.r - colourA.b, 0.001);
  float isWarm = step(colourA.g, colourA.r) * step(colourA.b, colourA.g);
  float turned = 0.4 * (1.0 - isWarm * smoothstep(0.3, 0.75, yellow));
  gold = mix(vivid(turn(colourA, turned)), vec3(1.0), 0.1);
  own = vivid(colourA);
  rose = vivid(turn(colourB, -0.7));
  violet = vivid(turn(colourB, -1.4));
}`;

/** Runs through the four tones and back. They are neighbours on the colour wheel, so none mix to grey. */
export const BLEND = `vec3 blend(float at, vec3 gold, vec3 own, vec3 rose, vec3 violet) {
  float spot = abs(fract(at) * 2.0 - 1.0) * 3.0;
  vec3 colour = mix(gold, own, smoothstep(0.0, 1.0, spot));
  colour = mix(colour, rose, smoothstep(1.0, 2.0, spot));
  return mix(colour, violet, smoothstep(2.0, 3.0, spot));
}`;

const NOISE = `${ROLL}
${TONES}
${BLEND}
vec3 palette(float at) {
  vec3 gold, own, rose, violet;
  tones(gold, own, rose, violet);
  return blend(at, gold, own, rose, violet);
}`;

/** What every look shares. `dark` is 1 on a dark background and 0 on a light one. */
const SHARED = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 size;
uniform float time;
uniform vec3 bands;
uniform vec3 colourA;
uniform vec3 colourB;
uniform float density;
uniform float dark;

${NOISE}
float voiceOf(float n) {
  float which = mod(n, 3.0);
  return clamp(which < 0.5 ? bands.x : (which < 1.5 ? bands.y : bands.z), 0.0, 1.0);
}
// A little unevenness hides the steps in a soft gradient.
float grain() {
  return hash(gl_FragCoord.xy) - 0.5;
}
void show(vec3 colour, float alpha) {
  alpha = clamp(alpha, 0.0, 1.0);
  gl_FragColor = vec4(clamp(colour, 0.0, 1.0) * alpha, alpha);
}
`;

/** Light that rises from the bottom edge. Each part of the voice lifts a place of its own. */
const GLOW = `${SHARED}
void main() {
  vec2 at = gl_FragCoord.xy / size;
  float across = at.x * (1.4 + 0.16 * size.x / size.y);
  float loud = clamp(bands.x * 0.6 + bands.y * 0.5, 0.0, 1.0);

  float lift = 0.0;
  for (int n = 0; n < 5; n++) {
    float id = float(n);
    float side = id - 2.0;
    float voice = voiceOf(abs(side));
    float centre = 0.5 + side * 0.19 + 0.16 * roll(vec2(time * 0.26, id * 7.3 + 0.5));
    float reach = 0.11 + 0.05 * roll(vec2(id * 3.7 + 0.5, time * 0.31)) + 0.08 * voice;
    float off = (at.x - centre) / reach;
    lift += exp(-off * off) * voice * (1.0 + 0.4 * roll(vec2(time * 0.9, id * 5.1 + 0.5)));
  }
  float height = 0.13 + 0.6 * (1.0 - exp(-1.5 * lift));
  height *= 1.0 + 0.3 * roll(vec2(across * 1.7 - time * 0.35, time * 0.4));
  // The air above the light stirs, so its edge curls and never draws a line.
  float stir = roll(vec2(across * 2.1 + time * 0.3, at.y * 1.8 - time * 0.55));
  float up = max(0.0, at.y + stir * 0.16 * height);

  float beam = exp(-pow(up / height, 1.4) * 2.1);
  float bloom = exp(-up / (height * 0.9));
  float pixels = gl_FragCoord.y / density;
  float edge = exp(-pixels / (1.5 + 9.0 * height));
  float room = abs(at.x - 0.5) / (0.36 + 0.24 * loud);
  float sides = exp(-pow(room, 4.0));
  float top = smoothstep(1.0, 0.5, at.y);

  float drift = roll(vec2(across * 0.9 - time * 0.22, at.y * 0.9 + time * 0.17));
  vec3 colour = palette(at.x * 0.55 + 0.2 * drift + time * 0.035);
  float heat = edge * (0.35 + 0.5 * loud);
  colour = mix(colour, vec3(1.0, 0.98, 0.95), heat * mix(0.55, 0.75, dark));
  float strength = beam * 0.6 + bloom * 0.22 + edge * 0.4;
  show(colour + grain() * 0.02, strength * sides * top * mix(0.85, 0.8, dark) + grain() * 0.008 * beam);
}`;

/** Sheets of silk that slide over each other. Where the voice is strong they open and billow. */
const SILK = `${SHARED}
void main() {
  float wide = size.x / size.y;
  vec2 p = (gl_FragCoord.xy * 2.0 - size) / size.y;
  float pixel = 2.0 / size.y;
  float loud = clamp(bands.x * 0.6 + bands.y * 0.5, 0.0, 1.0);
  float toEnd = wide - abs(p.x);
  float ends = smoothstep(0.0, min(3.2, wide * 0.7), toEnd);

  vec3 cloth = vec3(0.0);
  float cover = 0.0;
  for (int n = 0; n < 5; n++) {
    float id = float(n);
    float way = mod(id, 2.0) * 2.0 - 1.0;
    float voice = voiceOf(id);
    float slide = p.x * (0.16 + 0.035 * id) - way * time * (0.16 + 0.035 * id);
    float bend = roll(vec2(slide, time * 0.21 + id * 9.1 + 0.5))
      + 0.24 * roll(vec2(slide * 2.3 + 4.0, time * 0.33 + id * 5.7 + 0.5));
    float swing = bend * (0.3 + 1.3 * voice + 0.5 * loud) * (0.08 + 0.92 * ends);
    float hem = 0.84 * swing / sqrt(1.0 + swing * swing);
    float open = 0.26 + 0.75 * loud + 0.24 * roll(vec2(slide * 1.4 + 8.0, time * 0.27 + id * 3.3 + 0.5));
    // A sheet only opens as far as there is room, so it never meets the edge.
    float depth = min(max(open, 0.12) * (0.25 + 0.75 * ends), 0.96 - way * hem);
    float into = (p.y - hem) * way / depth;
    float inside = smoothstep(-pixel * 1.2, pixel * 1.2, into * depth);
    float fall = max(0.0, 1.0 - max(into, 0.0));
    float sheen = 0.5 + 0.5 * roll(vec2(slide * 2.6 + id, into * 0.9 + time * 0.12));
    float fold = exp(-max(into, 0.0) * depth * 9.0);
    vec3 colour = palette(0.09 + id * 0.105 + p.x / wide * 0.12 + time * 0.025);
    colour = mix(colour, vec3(1.0, 0.98, 0.96), fold * mix(0.38, 0.5, dark) + sheen * sheen * mix(0.12, 0.26, dark));
    colour *= 1.0 - mix(0.16, 0.06, dark) * (1.0 - sheen) * (1.0 - fold);
    float veil = inside * fall * mix(sqrt(fall), 1.0, dark * 0.35) * (0.5 + 0.34 * sheen);
    cloth = mix(cloth, colour, veil / max(veil + cover * (1.0 - veil), 0.0001));
    cover = veil + cover * (1.0 - veil);
  }
  show(cloth + grain() * 0.02, cover * smoothstep(0.0, min(2.4, wide * 0.5), toEnd));
}`;

/** Beams of coloured light around one line, which turn bright where they cross. */
const PRISM = `${SHARED}
void main() {
  float wide = size.x / size.y;
  vec2 p = (gl_FragCoord.xy * 2.0 - size) / size.y;
  float pixel = 2.0 / size.y;
  float across = p.x / wide;
  float middle = max(0.0, 1.0 - across * across);
  float room = middle * sqrt(middle);
  float loud = clamp(bands.x * 0.6 + bands.y * 0.5, 0.0, 1.0);

  vec3 light = vec3(0.0);
  float sum = 0.0;
  float most = 0.0;
  for (int n = 0; n < 4; n++) {
    float id = float(n);
    float way = mod(id, 2.0) * 2.0 - 1.0;
    float voice = voiceOf(id);
    float at = p.x * (0.27 + 0.05 * id) + way * time * (0.2 + 0.045 * id);
    float bend = roll(vec2(at, time * 0.34 + id * 11.3 + 0.5))
      + 0.22 * roll(vec2(at * 2.1 + 5.0, time * 0.5 + id * 4.9 + 0.5));
    float swing = room * (bend * 1.25 + way * 0.24) * (0.12 + 1.15 * voice + 0.25 * loud);
    float crest = 0.86 * swing / sqrt(1.0 + swing * swing);
    vec3 colour = palette(0.03 + id * 0.15 + time * 0.02 + across * 0.05);

    float away = abs(p.y - crest);
    float core = pixel * 1.1 + 0.018;
    float ray = core / (away + core);
    float beam = ray * ray * 0.9 + exp(-away * 6.5) * 0.34;
    // Between the line and the beam the light is a thin veil, strongest at the beam.
    float into = p.y / (abs(crest) + 0.001) * sign(crest);
    float veil = smoothstep(-0.02, 0.25, into) * (1.0 - smoothstep(0.94, 1.06, into)) * (0.12 + 0.42 * into * into);
    veil *= smoothstep(0.02, 0.16, abs(crest));
    float strength = (beam + veil) * smoothstep(0.0, 0.3, middle) * (0.55 + 0.45 * smoothstep(0.0, 0.3, voice));
    light += colour * strength;
    sum += strength;
    most = max(most, strength);
  }
  vec3 mixed = light / max(sum, 0.0001);
  float crossing = clamp((sum - most) * 0.8, 0.0, 1.0);
  mixed = mix(mixed, vec3(1.0, 0.985, 0.97), crossing * mix(0.35, 0.85, dark));
  float cover = 1.0 - exp(-sum * mix(1.5, 1.35, dark));
  cover *= smoothstep(0.98, 0.74, abs(p.y));
  show(mixed + grain() * 0.02, cover);
}`;

const LIGHTS = { glow: GLOW, silk: SILK, prism: PRISM };
export type LightLook = keyof typeof LIGHTS;

export function compile(
  gl: WebGLRenderingContext,
  kind: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(kind);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

/** Any CSS colour as three numbers from 0 to 1. */
export function readColour(
  css: string,
  into: CanvasRenderingContext2D | null,
): [number, number, number] {
  if (!into) return [0.5, 0.5, 0.5];
  into.fillStyle = "#888";
  into.fillStyle = css;
  into.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = into.getImageData(0, 0, 1, 1).data;
  return [red / 255, green / 255, blue / 255];
}

/** Draws with the graphics chip. Null where that isn't possible. */
export function lights(canvas: HTMLCanvasElement, look: LightLook): Painter | null {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, antialias: false });
  const program = gl?.createProgram();
  if (!gl || !program || gl.isContextLost()) return null;
  const corners = compile(gl, gl.VERTEX_SHADER, CORNERS);
  const light = compile(gl, gl.FRAGMENT_SHADER, LIGHTS[look]);
  if (!corners || !light) return null;
  gl.attachShader(program, corners);
  gl.attachShader(program, light);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  // biome-ignore lint/correctness/useHookAtTopLevel: this is WebGL's useProgram, not a hook
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, "at");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const place = (name: string) => gl.getUniformLocation(program, name);
  const [size, clock, bands] = [place("size"), place("time"), place("bands")];
  const [density, dark] = [place("density"), place("dark")];
  const colours = [place("colourA"), place("colourB")] as const;
  const dot = document.createElement("canvas");
  dot.width = 1;
  dot.height = 1;
  const reader = dot.getContext("2d", { willReadFrequently: true });
  return {
    colour(a, b, ground) {
      gl.uniform3fv(colours[0], readColour(a, reader));
      gl.uniform3fv(colours[1], readColour(b, reader));
      const [red, green, blue] = readColour(ground, reader);
      gl.uniform1f(dark, 0.3 * red + 0.59 * green + 0.11 * blue < 0.5 ? 1 : 0);
    },
    paint({ width, time, levels }) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(size, canvas.width, canvas.height);
      gl.uniform1f(clock, time);
      gl.uniform1f(density, canvas.width / width);
      gl.uniform3fv(bands, levels);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    end() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(corners);
      gl.deleteShader(light);
    },
  };
}
