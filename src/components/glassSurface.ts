// Orthographic view of a soft, pear-shaped glass shell. Reconstruct the
// surface normal per pixel, then light the rim and the two studio reflections.
const fragment = `
precision highp float;
varying vec2 uv;
uniform float time;
uniform vec2 look;

float spot(vec2 p, vec2 width) {
  vec2 q = p / width;
  return exp(-dot(q, q));
}

void main() {
  vec2 p = uv;
  float breath = sin(time * 1.7);
  p.y *= 1.12 - 0.012 * breath;
  p.x += p.y * (.075 + .025 * sin(time)) - .025 * sin(p.y * 3. + time);
  p.x *= 1.05 + .16 * p.y + .012 * breath;
  p.y *= 1. + .13 * max(0., -p.y) * (1. - p.x * p.x);
  float r = length(p);
  float alpha = 1. - smoothstep(.991, .998, r);
  float z = sqrt(max(0., 1. - r*r));
  vec3 n = normalize(vec3(p.x, p.y + .14 * p.x*p.x, z));
  vec2 light = look * .045 + vec2(.022*sin(time), .013*cos(time));

  vec3 lavender = vec3(.784, .659, .914);
  vec3 blue = vec3(.765, .78, .957);
  vec3 pink = vec3(.89, .667, .867);
  vec3 peach = vec3(.965, .737, .729);
  vec3 col = mix(lavender, blue, smoothstep(-.85,.95,p.x + .4*p.y));
  col = mix(col, pink, .78 * spot(p - vec2(-.45,-.18),vec2(.88,.65)));
  col = mix(col, peach, .91 * spot(p - vec2(.03,-.53),vec2(.64,.55)));
  col += .06 * spot(p - vec2(.07,-.34),vec2(.57,.48));
  col += vec3(.09,.045,.005) * spot(p - vec2(.08,-.45),vec2(.43,.37));
  col += .065 * spot(p - vec2(-.3,.41),vec2(.5,.38));
  col += .055 * sin(p.y * 6. + p.x * 3. + time * .85) * vec3(.5,.45,.12);
  float fresnel = pow(1. - z, 3.8);
  col = mix(col, vec3(.49,.36,.75), .43 * smoothstep(.55,.95,r));
  col += vec3(.08,.09,.13) * smoothstep(.88,1.,r);
  col += .54 * fresnel;
  col += .19 * spot(vec2(r-.91,p.y+.51),vec2(.044,.35));
  col += .10 * spot(vec2(r-.93,p.x+.45),vec2(.026,.31));

  vec2 q = n.xy - light;
  vec2 side = mat2(.82,-.57,.57,.82)*(q-vec2(-.58,.56));
  col += .34 * spot(side, vec2(.20,.05));
  col += .12 * spot(side, vec2(.42,.19));
  col += .4 * spot(q-vec2(-.30,.75),vec2(.068,.044));
  vec2 right = mat2(.88,.48,-.48,.88)*(q-vec2(.68,.42));
  col += .35 * spot(right, vec2(.054,.21));
  col += .11 * spot(right, vec2(.19,.42));
  col += .09 * spot(q-vec2(.77,-.25),vec2(.1,.39));
  col += vec3(.12,.12,.10) * spot(q-vec2(0.,-.84),vec2(.5,.06));
  gl_FragColor = vec4(min(col,vec3(1.))*alpha,alpha);
}`;

// The CSS shell stays visible if WebGL is unavailable or the context is lost.
export function glassSurface(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", { antialias: false, depth: false, powerPreference: "low-power" });
  if (!gl) return;
  function shader(type: number, code: string) {
    const item = gl!.createShader(type);
    if (!item) return null;
    gl!.shaderSource(item, code);
    gl!.compileShader(item);
    return item;
  }
  const program = gl.createProgram();
  const vertex = shader(
    gl.VERTEX_SHADER,
    `attribute vec2 position;
    varying vec2 uv;
    void main(){uv=position; gl_Position=vec4(position,0.,1.);}`,
  );
  const pixel = shader(gl.FRAGMENT_SHADER, fragment);
  if (!program || !vertex || !pixel) return;
  gl.attachShader(program, vertex);
  gl.attachShader(program, pixel);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(pixel);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return;
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "position");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const time = gl.getUniformLocation(program, "time");
  const look = gl.getUniformLocation(program, "look");
  return {
    draw(t: number, x: number, y: number) {
      gl.uniform1f(time, t);
      gl.uniform2f(look, x, -y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
  };
}
