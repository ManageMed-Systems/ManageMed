// The preview uses the same CAD assembly as the GLB, with a reduced triangle count.
const vertex = `#version 300 es
in vec3 position;
uniform vec2 angles;
uniform vec2 viewport;
out vec3 point;
vec2 rotate(vec2 p, float a) {
  return mat2(cos(a), sin(a), -sin(a), cos(a)) * p;
}
void main() {
  // Positions in tenths of a millimetre, centered on the assembly.
  vec3 p = (position - vec3(1000., 1200., -1260.)) * (3.1 / 4000.);
  p.zx = rotate(p.zx, angles.x);
  p.yz = rotate(p.yz, angles.y);
  p.yz = rotate(p.yz, .143);
  point = p;
  float distance = viewport.y - p.z;
  gl_Position = vec4(p.xy * vec2(1. / viewport.x, 1.) / .306, distance - .2, distance);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 point;
uniform bool glass;
out vec4 color;
void main() {
  vec3 normal = normalize(cross(dFdx(point), dFdy(point)));
  float light = max(0., dot(normal, normalize(vec3(-.5, .8, .6))));
  float rim = pow(1. - abs(normal.z), 3.);
  vec3 body = vec3(.04, .044, .052) + .12 * light + .14 * rim;
  color = glass ? vec4(.82, .89, .96, .12 + rim * .15) : vec4(body, 1.);
}`;

function shader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
  return shader;
}

async function previewData() {
  const url = new URL('./matrix-preview.bin.gz', import.meta.url);
  // Keep each transfer small on slow links. Fall back to a regular GET on local servers.
  const size = 101627;
  const chunk = Math.ceil(size / 8);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const parts = await Promise.all(Array.from({ length: 8 }, async (_, index) => {
      const start = index * chunk;
      const end = Math.min(start + chunk, size) - 1;
      const response = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        signal: controller.signal
      });
      if (response.status !== 206 || response.headers.get('Content-Range') !== `bytes ${start}-${end}/${size}`) {
        throw Error('Range unsupported');
      }
      return response.arrayBuffer();
    }));
    return new Blob(parts).stream();
  } catch {
    controller.abort();
    const response = await fetch(url);
    if (!response.ok || !response.body) throw Error('Preview download failed');
    return response.body;
  } finally {
    clearTimeout(timer);
  }
}

export async function quickView(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
  if (!gl || typeof DecompressionStream !== 'function') throw Error('Preview unavailable');
  const stream = await previewData();
  const data = await new Response(stream.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const program = gl.createProgram();
  for (const stage of [shader(gl, gl.VERTEX_SHADER, vertex), shader(gl, gl.FRAGMENT_SHADER, fragment)]) {
    gl.attachShader(program, stage);
    gl.deleteShader(stage);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  const position = gl.getAttribLocation(program, 'position');
  const angles = gl.getUniformLocation(program, 'angles');
  const viewport = gl.getUniformLocation(program, 'viewport');
  const glass = gl.getUniformLocation(program, 'glass');
  function upload(target, values) {
    const buffer = gl.createBuffer();
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, values, gl.STATIC_DRAW);
    return buffer;
  }
  // Each material stores two counts, signed XYZ triples, then unsigned triangle indices.
  let offset = 0;
  const parts = ['body', 'glass'].map(name => {
    const [vertices, count] = new Uint32Array(data, offset, 2);
    offset += 8;
    const points = new Int16Array(data, offset, vertices * 3);
    offset += points.byteLength;
    const indices = new Uint16Array(data, offset, count);
    offset += indices.byteLength;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const positions = upload(gl.ARRAY_BUFFER, points);
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 3, gl.SHORT, false, 0, 0);
    const triangles = upload(gl.ELEMENT_ARRAY_BUFFER, indices);
    return { name, vao, positions, triangles, count };
  });
  gl.bindVertexArray(null);

  function render(width, height, yaw, pitch) {
    const ratio = Math.min(window.devicePixelRatio, 2);
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(program);
    gl.uniform2f(angles, yaw, pitch);
    gl.uniform2f(viewport, width / height, width < 500 ? 8.45 : 7.65);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const part of parts) {
      gl.uniform1i(glass, part.name === 'glass');
      gl.bindVertexArray(part.vao);
      gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_SHORT, 0);
    }
    gl.bindVertexArray(null);
  }
  function dispose() {
    for (const part of parts) {
      gl.deleteVertexArray(part.vao);
      gl.deleteBuffer(part.positions);
      gl.deleteBuffer(part.triangles);
    }
    gl.deleteProgram(program);
  }
  return { render, dispose };
}
