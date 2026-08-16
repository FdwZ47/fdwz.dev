const MAX_BUFFER_PIXELS = 8_000_000
const EFFECT_LOOP_SECONDS = 60

const vertexShaderSource = `
attribute vec2 a_position;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

const fragmentShaderSource = `
#extension GL_OES_standard_derivatives : enable
precision __FLOAT_PRECISION__ float;

uniform vec2 u_bufferResolution;
uniform vec2 u_cssResolution;
uniform float u_time;

const float PI = 3.141592653589793;
const float TWO_PI = 6.283185307179586;
const vec3 STAR_COLOR = vec3(0.3215686275, 0.3529411765, 0.5215686275);
const vec3 STAR_GLOW_COLOR = vec3(0.6117647059, 0.5686274510, 0.9882352941);
const vec3 DARK_WAVE_COLOR = vec3(0.0745098039, 0.0862745098, 0.1411764706);
const vec3 LIGHT_WAVE_COLOR = vec3(0.1725490196, 0.2, 0.3294117647);

vec4 premultiplied(vec3 color, float alpha) {
  return vec4(color * alpha, alpha);
}

vec4 compositeOver(vec4 base, vec4 layer) {
  return layer + base * (1.0 - layer.a);
}

float conicOpacity(float angle) {
  float degrees = angle * 180.0 / PI;

  if (degrees < 60.0) return 0.0;
  if (degrees < 120.0) return mix(0.0, 0.25, (degrees - 60.0) / 60.0);
  if (degrees < 180.0) return mix(0.25, 0.5, (degrees - 120.0) / 60.0);
  if (degrees < 240.0) return mix(0.5, 0.25, (degrees - 180.0) / 60.0);
  if (degrees < 300.0) return mix(0.25, 0.0, (degrees - 240.0) / 60.0);
  return 0.0;
}

vec2 starTrailsLayers(vec2 cssPoint) {
  // Keep trail geometry in highp so dash/glow math stays stable on mobile GPUs.
  highp vec2 point = (cssPoint - vec2(u_cssResolution.x * 0.5, u_cssResolution.y)) / 24.0;
  highp float radius = length(point);
  float ringIndex = floor(radius / 3.5 + 0.5);

  if (ringIndex < 1.0 || ringIndex > 15.0) return vec2(0.0);

  highp float ringRadius = ringIndex * 3.5;
  float radialDistanceCss = abs(radius - ringRadius) * 24.0;

  // A 5px Gaussian is visually exhausted after three standard deviations.
  // Rejecting the rest avoids angular, dash, and glow work across most pixels.
  if (radialDistanceCss > 15.0) return vec2(0.0);

  // Guarantee at least ~1 CSS px of radial AA so thin rings do not turn into
  // stippled dots when the canvas is displayed on high-DPR mobile screens.
  float halfRingCss = 0.6;
  float halfRing = halfRingCss / 24.0;
  float ringAntialias = max(fwidth(radius), halfRing * 0.35);
  float ring = 1.0 - smoothstep(halfRing, halfRing + ringAntialias, abs(radius - ringRadius));

  highp float pathAngle = mod(atan(point.y, point.x) + TWO_PI, TWO_PI);
  highp float arcLength = mod(pathAngle * ringRadius, 105.0);
  highp float circularGapDistance = abs(mod(arcLength - 102.5 + 52.5, 105.0) - 52.5);
  float dashAntialias = max(ringRadius * fwidth(pathAngle), 0.01);
  float dash = smoothstep(-dashAntialias, dashAntialias, circularGapDistance - 2.5);

  // CSS conic gradients start at twelve o'clock and increase clockwise.
  float cssAngle = mod(pathAngle + 0.5 * PI, TWO_PI);
  float rotation = u_time * TWO_PI / 15.0;
  float gradientAngle = mod(cssAngle + rotation - 0.38 * PI / 180.0 + TWO_PI, TWO_PI);
  float conic = conicOpacity(gradientAngle) * 0.7;

  // Analytic equivalent of drop-shadow(0 0 5px #9C91FC). The 0.095519
  // coefficient is the peak Gaussian coverage of the original 1.2px stroke.
  float radialRatio = radialDistanceCss / 5.0;
  float radialGlow = 0.095519 * exp(-0.5 * radialRatio * radialRatio);
  highp float signedDashDistanceCss = (circularGapDistance - 2.5) * 24.0;
  float dashGlow = smoothstep(-15.0, 15.0, signedDashDistanceCss);

  return vec2(ring * dash * conic, radialGlow * dashGlow * conic);
}

float wavePoint(float phase, float offset, float speed, float amplitude, float height) {
  float sine = sin((phase + offset) * speed);
  return sine * sine * amplitude + height;
}

float cubicX(float value) {
  return value * value * value - 1.5 * value * value + 1.5 * value;
}

float cubicXDerivative(float value) {
  return 3.0 * value * value - 3.0 * value + 1.5;
}

float cubicY(float start, float control, float end, float value) {
  float inverse = 1.0 - value;
  return inverse * inverse * inverse * start
    + 3.0 * inverse * inverse * value * control
    + 3.0 * inverse * value * value * control
    + value * value * value * end;
}

float waveBoundary(
  vec2 cssPoint,
  float bottom,
  float height,
  float amplitude,
  float speed
) {
  // The SVG version updates its path at 30fps. Quantizing only the wave phase
  // keeps that motion unchanged while the star trail can still render at 60fps.
  float waveTime = floor(u_time * 30.0) / 30.0;
  float phase = waveTime * PI;
  float y0 = wavePoint(phase, 0.0, speed, amplitude, height);
  float y1 = wavePoint(phase, 2.0, speed, amplitude, height);
  float y2 = wavePoint(phase, 4.0, speed, amplitude, height);
  float y3 = wavePoint(phase, 6.0, speed, amplitude, height);
  float y4 = wavePoint(phase, 4.0, speed, amplitude, height);

  float control0 = 2.0 * y1 - y0;
  float control1 = 2.0 * y1 - control0;
  float control2 = 2.0 * y2 - control1;
  float control3 = 2.0 * y3 - control2;

  float scaledX = clamp(cssPoint.x / max(u_cssResolution.x, 1.0) * 4.0, 0.0, 4.0);
  float segment = min(floor(scaledX), 3.0);
  float targetX = scaledX - segment;
  if (scaledX >= 4.0) targetX = 1.0;

  float curveTime = targetX;
  for (int iteration = 0; iteration < 4; iteration++) {
    curveTime = clamp(
      curveTime - (cubicX(curveTime) - targetX) / cubicXDerivative(curveTime),
      0.0,
      1.0
    );
  }

  float start = y0;
  float control = control0;
  float end = y1;

  if (segment > 0.5 && segment < 1.5) {
    start = y1;
    control = control1;
    end = y2;
  } else if (segment > 1.5 && segment < 2.5) {
    start = y2;
    control = control2;
    end = y3;
  } else if (segment > 2.5) {
    start = y3;
    control = control3;
    end = y4;
  }

  float svgTop = u_cssResolution.y - bottom - 170.0;
  return svgTop + cubicY(start, control, end, curveTime);
}

float approximateErf(float value) {
  float signValue = sign(value);
  float squared = value * value;
  float exponent = -squared * (1.2732395447 + 0.147 * squared) / (1.0 + 0.147 * squared);
  return signValue * sqrt(max(0.0, 1.0 - exp(exponent)));
}

float dropShadowOpacity(float cssY, float boundary) {
  float normalized = (cssY - (boundary - 15.0)) / (10.0 * 1.4142135624);
  return 0.5 * (1.0 + approximateErf(normalized));
}

float waveFillOpacity(float cssY, float boundary, float elementBottom) {
  float antialias = max(fwidth(cssY), 0.25);
  float topEdge = smoothstep(boundary - antialias, boundary + antialias, cssY);
  float bottomEdge = 1.0 - smoothstep(elementBottom - antialias, elementBottom + antialias, cssY);
  return topEdge * bottomEdge;
}

void main() {
  vec2 cssPoint = gl_FragCoord.xy * u_cssResolution / u_bufferResolution;
  cssPoint.y = u_cssResolution.y - cssPoint.y;

  vec2 starLayers = starTrailsLayers(cssPoint);
  vec4 color = premultiplied(STAR_GLOW_COLOR, starLayers.y);
  color = compositeOver(color, premultiplied(STAR_COLOR, starLayers.x));

  // Wave geometry and glow cannot reach above this bottom strip. Skipping the
  // cubic and Gaussian work elsewhere keeps most fragments extremely cheap.
  if (cssPoint.y > u_cssResolution.y - 320.0) {
    float darkBoundary = waveBoundary(cssPoint, 100.0, 30.0, 10.0, 0.35);
    float darkShadow = dropShadowOpacity(cssPoint.y, darkBoundary);
    float darkFill = waveFillOpacity(cssPoint.y, darkBoundary, u_cssResolution.y - 100.0);
    color = compositeOver(color, premultiplied(DARK_WAVE_COLOR, darkShadow));
    color = compositeOver(color, premultiplied(DARK_WAVE_COLOR, darkFill));

    float lightBoundary = waveBoundary(cssPoint, -20.0, 5.0, 20.0, 0.15);
    float lightShadow = dropShadowOpacity(cssPoint.y, lightBoundary);
    float lightFill = waveFillOpacity(cssPoint.y, lightBoundary, u_cssResolution.y + 20.0);
    color = compositeOver(color, premultiplied(LIGHT_WAVE_COLOR, lightShadow));
    color = compositeOver(color, premultiplied(LIGHT_WAVE_COLOR, lightFill));
  }

  gl_FragColor = color;
}
`

export type ManaflowRenderer = {
  resize: (cssWidth: number, cssHeight: number, requestedScale: number) => number
  render: (elapsedMilliseconds: number) => void
  finish: () => void
  destroy: () => void
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
) {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('Unable to allocate a WebGL shader.')

  gl.shaderSource(shader, source)
  gl.compileShader(shader)

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || 'Unknown shader compilation error.'
    gl.deleteShader(shader)
    throw new Error(message)
  }

  return shader
}

function createProgram(
  gl: WebGLRenderingContext,
  vertexShader: WebGLShader,
  fragmentShader: WebGLShader,
) {
  const program = gl.createProgram()
  if (!program) throw new Error('Unable to allocate a WebGL program.')

  gl.attachShader(program, vertexShader)
  gl.attachShader(program, fragmentShader)
  gl.linkProgram(program)

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) || 'Unknown WebGL link error.'
    gl.deleteProgram(program)
    throw new Error(message)
  }

  return program
}

function getUniform(
  gl: WebGLRenderingContext,
  program: WebGLProgram,
  name: string,
) {
  const location = gl.getUniformLocation(program, name)
  if (location == null) throw new Error(`Missing WebGL uniform: ${name}`)
  return location
}

export function createManaflowRenderer(
  canvas: HTMLCanvasElement | OffscreenCanvas,
): ManaflowRenderer {
  const contextOptions: WebGLContextAttributes = {
    alpha: true,
    antialias: false,
    depth: false,
    failIfMajorPerformanceCaveat: true,
    powerPreference: 'low-power',
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    stencil: false,
  }

  const gl = canvas.getContext('webgl', contextOptions) as WebGLRenderingContext | null

  if (!gl) throw new Error('WebGL is unavailable.')
  if (!gl.getExtension('OES_standard_derivatives')) {
    throw new Error('WebGL standard derivatives are unavailable.')
  }

  const highPrecision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)
  const floatPrecision = highPrecision?.precision ? 'highp' : 'mediump'
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexShaderSource)
  const fragmentShader = compileShader(
    gl,
    gl.FRAGMENT_SHADER,
    fragmentShaderSource.replace('__FLOAT_PRECISION__', floatPrecision),
  )
  const program = createProgram(gl, vertexShader, fragmentShader)

  gl.deleteShader(vertexShader)
  gl.deleteShader(fragmentShader)
  gl.useProgram(program)

  const positionLocation = gl.getAttribLocation(program, 'a_position')
  if (positionLocation < 0) throw new Error('Missing WebGL position attribute.')

  const positionBuffer = gl.createBuffer()
  if (!positionBuffer) throw new Error('Unable to allocate a WebGL buffer.')

  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer)
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([
      -1, -1,
      1, -1,
      -1, 1,
      -1, 1,
      1, -1,
      1, 1,
    ]),
    gl.STATIC_DRAW,
  )
  gl.enableVertexAttribArray(positionLocation)
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0)

  const bufferResolutionUniform = getUniform(gl, program, 'u_bufferResolution')
  const cssResolutionUniform = getUniform(gl, program, 'u_cssResolution')
  const timeUniform = getUniform(gl, program, 'u_time')
  const maximumViewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array

  let cssWidth = 1
  let cssHeight = 1
  let destroyed = false

  function resize(width: number, height: number, requestedScale: number) {
    cssWidth = Math.max(1, width)
    cssHeight = Math.max(1, height)

    const pixelBudgetScale = Math.sqrt(MAX_BUFFER_PIXELS / (cssWidth * cssHeight))
    const viewportScale = Math.min(
      maximumViewport[0] / cssWidth,
      maximumViewport[1] / cssHeight,
    )
    const effectiveScale = Math.max(
      1.0,
      Math.min(requestedScale, pixelBudgetScale, viewportScale),
    )
    const bufferWidth = Math.max(1, Math.round(cssWidth * effectiveScale))
    const bufferHeight = Math.max(1, Math.round(cssHeight * effectiveScale))

    if (canvas.width !== bufferWidth) canvas.width = bufferWidth
    if (canvas.height !== bufferHeight) canvas.height = bufferHeight

    gl.viewport(0, 0, bufferWidth, bufferHeight)
    gl.useProgram(program)
    gl.uniform2f(bufferResolutionUniform, bufferWidth, bufferHeight)
    gl.uniform2f(cssResolutionUniform, cssWidth, cssHeight)

    return Math.min(bufferWidth / cssWidth, bufferHeight / cssHeight)
  }

  function render(elapsedMilliseconds: number) {
    if (destroyed || gl.isContextLost()) return

    gl.useProgram(program)
    gl.uniform1f(
      timeUniform,
      (elapsedMilliseconds / 1000) % EFFECT_LOOP_SECONDS,
    )
    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }

  function destroy() {
    if (destroyed) return
    destroyed = true

    if (!gl.isContextLost()) {
      gl.deleteBuffer(positionBuffer)
      gl.deleteProgram(program)
    }
  }

  function finish() {
    if (!destroyed && !gl.isContextLost()) gl.finish()
  }

  return { resize, render, finish, destroy }
}
