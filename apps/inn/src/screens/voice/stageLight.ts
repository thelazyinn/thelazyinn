import { CORNERS, compile, NOISE } from "./lightWave";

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

const SOURCE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 size;
uniform float density;
uniform float time;
uniform vec3 colourA;
uniform vec3 colourB;
uniform vec4 ball[2];
uniform vec4 home[2];
uniform vec4 moves[2];
uniform vec3 tintA[2];
uniform vec3 tintB[2];
uniform sampler2D face0;
uniform sampler2D face1;
uniform vec4 ring[3];
uniform vec3 voice;
uniform vec3 own;
uniform vec4 mood;

${NOISE}

vec4 light = vec4(0.0);
void add(vec3 colour, float amount) {
  amount = max(amount, 0.0);
  light.rgb += colour * amount;
  light.a += amount * 0.75;
}
// Paints over everything drawn so far.
void cover(vec3 colour, float amount) {
  amount = clamp(amount, 0.0, 1.0);
  light = vec4(mix(light.rgb, colour, amount), mix(min(light.a, 1.0), 1.0, amount));
}
float loudness(vec3 bands) {
  return clamp(bands.x * 0.6 + bands.y * 0.5 + bands.z * 0.2, 0.0, 1.0);
}

// The narrator has no body. Their voice moves through mist that fills the room.
void room(vec2 p) {
  float narrates = mood.x;
  float loud = loudness(voice) * narrates;
  vec2 q = (p - size * vec2(0.5, 0.56)) / size.y;
  vec2 slow = vec2(roll(q * 1.3 + time * 0.05), roll(q * 1.3 + vec2(7.3, 2.1) - time * 0.04));
  float mist = 0.5 + 0.5 * roll(q * 1.7 + slow * 1.5 + vec2(time * 0.03, -time * 0.06));
  float body = mist * mist * (3.0 - 2.0 * mist);
  vec2 centre = 0.24 * vec2(roll(vec2(time * 0.13, 1.5)), roll(vec2(4.5, time * 0.11)));
  float reach = exp(-length((q - centre) * vec2(1.25, 0.95)) * (2.6 - 0.9 * loud));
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

  // Dust that hangs in the light.
  for (int n = 0; n < 2; n++) {
    float id = float(n);
    vec2 at = q * (11.0 + id * 8.0) + vec2(sin(time * 0.09 + id) * 0.8, -time * (0.11 + 0.07 * id) * (1.0 + narrates));
    at += slow * 0.8;
    vec2 cell = floor(at);
    float one = hash(cell + id * 17.0);
    vec2 spot = fract(at) - 0.5 - (vec2(hash(cell + 3.1), hash(cell + 8.7)) - 0.5) * 0.6;
    float grow = 0.03 + 0.07 * one * one;
    float speck = smoothstep(grow, grow * 0.15, length(spot));
    float twinkle = 0.5 + 0.5 * sin(time * (0.5 + one * 1.3) + one * 40.0);
    float strength = (0.10 + narrates * (0.35 + 0.9 * loud)) * twinkle * step(0.45, one);
    add(mix(colour, vec3(1.0, 0.95, 0.88), 0.6), speck * strength * (0.25 + 1.6 * reach));
  }
}

// How far out the skin of a bubble is in one direction. A voice presses it outwards.
float skin(vec2 way, float speaks, float id) {
  float deep = roll(way * 1.1 + vec2(time * 0.32, id * 9.0 + 0.5));
  float middle = roll(way * 1.35 + vec2(id * 5.0 + 0.5, time * 0.8));
  return 1.0 + 0.022 * deep + 0.010 * middle
    + speaks * (0.055 * voice.x + (0.055 * voice.x + 0.025 * voice.y) * middle);
}

float melt(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

void bubble(vec2 p, vec4 here, vec4 from, vec4 how, vec3 one, vec3 two, sampler2D face, float id) {
  float shown = here.w;
  if (shown < 0.004 || here.z < 1.0) return;
  float speaks = how.z;
  float thinks = how.w;
  float loud = loudness(voice) * speaks;
  vec2 d = p - here.xy;
  // Moving fast, a drop is long and thin.
  float speed = min(length(how.xy), 0.26);
  if (speed > 0.001) {
    vec2 along = normalize(how.xy);
    float forward = dot(d, along);
    vec2 aside = d - along * forward;
    d = along * forward / (1.0 + speed) + aside * (1.0 + speed * 0.7);
  }
  float far = length(d);
  vec2 way = far > 0.001 ? d / far : vec2(0.0, 1.0);
  float edge = here.z * skin(way, speaks, id);
  float r = far / edge;

  // The light it gives off, in the colours of its own picture.
  float swirl = roll(way * 1.5 + vec2(time * 0.21, id * 4.0) - r * 0.35);
  float curl = roll(way * 1.8 - r * vec2(0.5, 0.8) + vec2(id, time * 0.42));
  vec3 tint = mix(one, two, clamp(0.5 + 0.75 * swirl, 0.0, 1.0));
  float out_ = max(0.0, r - 1.0);
  float lift = 1.0 + 0.45 * way.y;
  float span = (0.30 + 0.12 * thinks + speaks * (0.25 + 0.75 * loud)) * lift * (1.0 + 0.4 * swirl + 0.3 * curl);
  float halo = exp(-out_ / max(span, 0.08));
  float wide = exp(-out_ / (1.1 + 0.9 * loud));
  add(tint, shown * halo * (0.26 + 0.14 * thinks + speaks * (0.18 + 0.55 * loud)));
  add(mix(tint, two, 0.4), shown * wide * (0.06 + speaks * (0.04 + 0.15 * loud)));
  // The voice travels outwards.
  float ripple = pow(0.5 + 0.5 * cos(r * 7.0 - time * 4.4 + swirl * 1.3), 3.0);
  add(mix(tint, vec3(1.0), 0.25), shown * speaks * ripple * loud * exp(-out_ * 1.7) * smoothstep(1.0, 1.25, r) * 0.2);

  // What still hangs on to where it came from.
  float inside = far - edge;
  if (from.w > 0.01) {
    float rest = length(p - from.xy) - from.z * from.w;
    float drop = melt(inside, rest, here.z * 0.85 * from.w + 1.0);
    float glass = smoothstep(1.2 * density, -1.2 * density, drop) * step(0.0, inside);
    float rim = smoothstep(-5.0 * density, 0.0, drop);
    cover(mix(tint * 0.35, mix(tint, vec3(1.0), 0.4), rim), glass * (0.45 + 0.5 * rim) * shown * smoothstep(0.12, 0.5, from.w));
  }

  float body = smoothstep(0.9 * density, -0.9 * density, inside) * shown;
  if (body < 0.003) return;
  vec2 n = d / edge;
  float rr = min(dot(n, n), 1.0);
  float z = sqrt(1.0 - rr);
  // A ball of glass bends the picture most near its edge.
  vec2 bent = n * (0.90 + 0.10 * rr * rr);
  bent += 0.012 * speaks * loud * vec2(roll(n * 3.0 + time), roll(n * 3.0 - time));
  vec3 colour = texture2D(face, bent * vec2(0.5, 0.5) + 0.5).rgb;
  float grey = dot(colour, vec3(0.3, 0.59, 0.11));

  // Thinking clouds the glass, with light moving through it.
  float fog = 0.5 + 0.5 * roll(n * 1.6 + vec2(roll(n * 1.2 + time * 0.35), time * 0.3) * 1.4);
  vec3 cloud = mix(one, two, fog) * (0.25 + 0.75 * fog);
  colour = mix(colour, mix(vec3(grey), colour, 0.6) * 0.62 + cloud * 0.5, thinks * 0.75);

  colour *= 0.9 + 0.22 * n.y;
  colour *= mix(1.0, 0.42, smoothstep(0.5, 1.0, sqrt(rr)));
  float facing = pow(1.0 - z, 2.6);
  vec3 film = 0.5 + 0.5 * cos(6.28318 * (vec3(0.0, 0.33, 0.67) + z * 1.4 + 0.25 * swirl + n.y * 0.35 + time * 0.03));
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
}

// The person's own voice: sheets of light along the bottom.
void water(vec2 p) {
  float listens = mood.y;
  float writes = mood.z;
  float loud = loudness(own);
  float x = p.x / size.x;
  float across = p.x / (430.0 * density);
  float ends = smoothstep(0.0, 0.16, x) * smoothstep(1.0, 0.84, x);
  float power = 0.16 + 0.84 * max(listens, writes * 0.6);
  for (int n = 0; n < 4; n++) {
    float id = float(n);
    float band = id < 0.5 ? own.x : (id < 1.5 ? own.y : own.z);
    float drift = time * (0.22 + 0.13 * id) * (mod(id, 2.0) * 2.0 - 1.0);
    float swell = roll(vec2(across * (1.1 + 0.55 * id) + drift, time * 0.23 + id * 6.1));
    float peak = roll(vec2(across * (2.7 + 0.9 * id) - drift * 2.1, time * 0.7 + id * 3.3));
    float height = 7.0 + 13.0 * swell;
    height += listens * (10.0 + 92.0 * band * (0.45 + 0.75 * peak + 0.35 * swell));
    float sweep = fract(time * 0.42 + id * 0.08) * 1.5 - 0.25;
    height += writes * 34.0 * exp(-pow((x - sweep) / 0.13, 2.0));
    float crest = mood.w + (height * (0.35 + 0.65 * ends) - 16.0) * density;
    float under = (crest - p.y) / density;
    vec3 colour = palette(x * 0.55 + id * 0.17 + 0.12 * swell + time * 0.02);
    float fill = under > 0.0 ? exp(-under / (22.0 + 40.0 * listens * (0.3 + loud))) : 0.0;
    // The crest catches the light in places, like silk.
    float silk = 0.25 + 0.75 * smoothstep(-0.3, 0.7, roll(vec2(across * 2.2 - drift * 3.0, id * 4.7 + time * 0.3)));
    float line = exp(-abs(under) / 0.9) * silk;
    float glow = exp(-abs(under) / (9.0 + 16.0 * band * listens));
    add(colour, power * (fill * (0.10 + 0.17 * listens * (0.35 + loud))) * (0.35 + 0.65 * ends));
    add(mix(colour, vec3(1.0, 0.97, 0.93), 0.35 + 0.3 * loud), power * ends * (line * 0.7 + glow * silk * 0.2));
  }
  float bed = exp(-p.y / density / (70.0 + 130.0 * loud));
  add(palette(x * 0.55 + time * 0.02), listens * bed * (0.08 + 0.26 * loud));
}

void main() {
  vec2 p = gl_FragCoord.xy;
  room(p);
  water(p);
  for (int n = 0; n < 3; n++) {
    vec4 one = ring[n];
    if (one.w > 0.004) {
      float wave = (length(p - one.xy) - one.z) / (10.0 * density + one.z * 0.12);
      add(mix(palette(0.2 + time * 0.02), vec3(1.0), 0.3), exp(-wave * wave) * one.w);
    }
  }
  bubble(p, ball[0], home[0], moves[0], tintA[0], tintB[0], face0, 0.0);
  bubble(p, ball[1], home[1], moves[1], tintA[1], tintB[1], face1, 1.0);
  // Bright places roll off softly, as they do on film.
  vec3 colour = 1.0 - exp(-light.rgb * 1.25);
  colour = mix(light.rgb, colour, smoothstep(0.35, 1.1, max(light.r, max(light.g, light.b))));
  colour += (hash(p + fract(time) * 61.0) - 0.5) * 0.014;
  float alpha = clamp(max(light.a, max(colour.r, max(colour.g, colour.b))), 0.0, 1.0);
  gl_FragColor = vec4(clamp(colour, 0.0, alpha), alpha);
}`;

export type StageLight = {
  resize: (width: number, height: number, density: number) => void;
  theme: (a: Colour, b: Colour) => void;
  face: (at: 0 | 1, face: Face) => void;
  paint: (scene: Scene) => void;
  end: () => void;
};

/** Draws the whole stage of voice mode. Null where there is no graphics chip to do it. */
export function stageLight(canvas: HTMLCanvasElement): StageLight | null {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, antialias: false });
  const program = gl?.createProgram();
  if (!gl || !program || gl.isContextLost()) return null;
  const corners = compile(gl, gl.VERTEX_SHADER, CORNERS);
  const paints = compile(gl, gl.FRAGMENT_SHADER, SOURCE);
  if (!corners || !paints) return null;
  gl.attachShader(program, corners);
  gl.attachShader(program, paints);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error("The stage can't be drawn", gl.getShaderInfoLog(paints));
    return null;
  }
  // biome-ignore lint/correctness/useHookAtTopLevel: this is WebGL's useProgram, not a hook
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, "at");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const places = new Map<string, WebGLUniformLocation | null>();
  const place = (name: string) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
    return places.get(name) ?? null;
  };
  const textures = [0, 1].map((slot) => {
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
    gl.uniform1i(place(`face${slot}`), slot);
    return texture;
  });
  let density = 1;

  return {
    resize(width, height, scale) {
      density = scale;
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(place("size"), canvas.width, canvas.height);
      gl.uniform1f(place("density"), scale);
    },
    theme(a, b) {
      gl.uniform3fv(place("colourA"), a);
      gl.uniform3fv(place("colourB"), b);
    },
    face(slot, { picture, colours }) {
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindTexture(gl.TEXTURE_2D, textures[slot] ?? null);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform3fv(place(`tintA[${slot}]`), colours[0]);
      gl.uniform3fv(place(`tintB[${slot}]`), colours[1]);
    },
    paint({ height, time, balls, rings, voice, own, narrates, listens, writes, floor }) {
      const up = (y: number) => (height - y) * density;
      balls.forEach((ball, slot) => {
        const { x, y, size, home, pull, shown, speaks, thinks } = ball;
        gl.uniform4f(place(`ball[${slot}]`), x * density, up(y), size * density, shown);
        gl.uniform4f(
          place(`home[${slot}]`),
          home.x * density,
          up(home.y),
          home.size * density,
          home.hold,
        );
        gl.uniform4f(place(`moves[${slot}]`), pull.x, -pull.y, speaks, thinks);
      });
      rings.forEach(({ x, y, age, strength }, slot) => {
        gl.uniform4f(place(`ring[${slot}]`), x * density, up(y), age * density, strength);
      });
      gl.uniform1f(place("time"), time);
      gl.uniform3fv(place("voice"), voice);
      gl.uniform3fv(place("own"), own);
      gl.uniform4f(place("mood"), narrates, listens, writes, up(floor));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    end() {
      for (const texture of textures) gl.deleteTexture(texture);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(corners);
      gl.deleteShader(paints);
    },
  };
}
