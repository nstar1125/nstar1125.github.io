// Reader for the packed scene file (scene.bin): a static point cloud, people as meshes per frame, and cameras.
// No dependencies. Needs DecompressionStream (Chrome 80+, Firefox 113+, Safari 16.4+).
//
//   import { loadScene } from './scene_codec.js';
//   const scene = await loadScene('./static/data/egobody_s8/scene_15fps.bin', (fraction) => { ... });
//
// Result (metres, y up, floor at y = 0, cameras look down their -z):
//   scene.fps, scene.frameCount
//   scene.points  { count, spacing, positions: Float32Array(3n), colors: Uint8Array(3n) }   one cloud for all frames;
//                 spacing is the grid the cloud was thinned to (three.js PointsMaterial: size of about 2.2 x spacing closes the gaps)
//   scene.humans  { count, vertices, index: Uint16Array, colors: ['#rrggbb', ...],
//                   frames: [frame][person] -> Float32Array(3 * vertices) }
//   scene.cameras { width, height, list: [{ name, color, K: [fx, fy, cx, cy], c2w: 16 numbers, row-major }] }
// Colours are 8-bit sRGB, as in the input video. three.js expects linear vertex colours: pass them through
// srgbToLinear() below, or the cloud comes out washed.
// The file layout is described in README.md next to the data.

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// A block of `total` signed residuals: all low bytes first, then all high bytes, zigzag-coded.
function reader(body, offset, total) {
  return (j) => {
    const z = body[offset + j] | (body[offset + total + j] << 8);
    return (z >>> 1) ^ -(z & 1);
  };
}

export async function decodeScene(buffer) {
  const bytes = new Uint8Array(buffer);
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'HSC1') throw new Error('Not a scene file');
  const headLength = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headLength)));
  if (head.version !== 1) throw new Error(`Unknown scene file version ${head.version}`);
  const body = await inflate(bytes.subarray(8 + headLength));

  // Points: per axis, the difference to the previous point.
  const P = head.points;
  const n = P.count;
  const positions = new Float32Array(n * 3);
  const colors = new Uint8Array(n * 3);
  let read = reader(body, P.pos[0], n * 3);
  for (let c = 0; c < 3; c += 1) {
    let acc = 0;
    for (let i = 0; i < n; i += 1) {
      acc += read(c * n + i);
      positions[i * 3 + c] = P.origin[c] + P.step * acc;
    }
    acc = 0;
    for (let i = 0; i < n; i += 1) {
      acc = (acc + body[P.col[0] + c * n + i]) & 255;
      colors[i * 3 + c] = acc;
    }
  }

  // Faces: the difference to the previous index, shared by every person and frame.
  const H = head.humans;
  const index = new Uint16Array(H.faces.count * 3);
  read = reader(body, H.faces.data[0], index.length);
  for (let i = 0, acc = 0; i < index.length; i += 1) {
    acc += read(i);
    index[i] = acc;
  }

  // People: the change since the previous frame, minus the same change at the previous vertex.
  const T = head.frames;
  const V = H.vertices;
  const frames = [];
  for (let t = 0; t < T; t += 1) {
    frames.push(Array.from({ length: H.count }, () => new Float32Array(V * 3)));
  }
  read = reader(body, H.pos[0], 3 * T * H.count * V);
  const q = new Int32Array(H.count * V);
  let j = 0;
  for (let c = 0; c < 3; c += 1) {
    q.fill(0);
    for (let t = 0; t < T; t += 1) {
      for (let p = 0; p < H.count; p += 1) {
        const out = frames[t][p];
        let acc = 0;
        for (let v = 0; v < V; v += 1) {
          acc += read(j);
          j += 1;
          const k = p * V + v;
          q[k] += acc;
          out[v * 3 + c] = H.origin[c] + H.step * q[k];
        }
      }
    }
  }

  return {
    name: head.name,
    fps: head.fps,
    frameCount: T,
    points: { count: n, spacing: P.spacing, positions, colors },
    humans: { count: H.count, vertices: V, index, colors: H.colors, frames },
    cameras: head.cameras,
  };
}

// 8-bit sRGB colours -> linear floats, for renderers that work in linear light (three.js).
export function srgbToLinear(colors) {
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    const c = i / 255;
    table[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  const out = new Float32Array(colors.length);
  for (let i = 0; i < colors.length; i += 1) out[i] = table[colors[i]];
  return out;
}

// Fetches and decodes; onProgress gets the downloaded share, 0 to 1.
export async function loadScene(url, onProgress) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const total = Number(response.headers.get('content-length')) || 0;
  if (!onProgress || !total || !response.body) return decodeScene(await response.arrayBuffer());
  const data = new Uint8Array(total);
  const stream = response.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    if (got + value.length > total) return decodeScene(await (await fetch(url)).arrayBuffer());
    data.set(value, got);
    got += value.length;
    onProgress(got / total);
  }
  return decodeScene(data.subarray(0, got));
}
