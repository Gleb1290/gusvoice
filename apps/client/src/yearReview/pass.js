const passBell = (() => {
  const regions = {
    body: [1444, 459, 108, 89],
    clapper: [1486, 525, 24, 34],
    rope: [1483, 551, 30, 82],
    patch: [1439, 457, 118, 181],
  };
  const hinge = [1497, 461, 0];
  const clapperPivot = [1498, 519, -3];
  const ropeOrigin = [1497.5, 554, 0];
  const output = [1412, 457, 168, 186];
  const duration = 4.12;
  const step = 1 / 360;
  const axis = [0.26, 0, 0.965608];
  const camera = 1050;

  // Separate the cap from the fixed brass link. Keep the dark rolled edge and
  // the painted opening with the shell, and lift the tongue out of the opening.
  const bodyPath = 'M1492 461 C1496 460 1500 460 1504 462 L1507 465 '
    + 'C1513 465 1524 471 1527 477 C1528 492 1528 504 1532 515 '
    + 'C1536 523 1545 524 1547.7 534 C1549 539 1538 542 1526 544 '
    + 'C1511 547.6 1483 547.6 1467 544 C1457 542 1448 540 1446.8 536 '
    + 'C1445.8 531 1451 526 1456 521 C1464 513 1465 494 1467.7 479 '
    + 'C1468.5 473 1481 467 1489 466 Z';
  const tonguePath = 'M1495.5 528 Q1498.5 526.7 1500.2 528.4 L1501.2 535.5 '
    + 'C1508.1 537.7 1507.5 546.8 1501.4 549.7 L1501.3 551.1 '
    + 'Q1504.5 555.3 1500.6 558.6 L1493.8 558.4 Q1490 555 1493.4 551.2 '
    + 'L1493.4 550 C1486.7 545.8 1488 538.5 1494.2 535.8 Z';
  const ropePath = 'M1494.5 553 C1497 552 1500.9 553.8 1502.5 556.1 '
    + 'C1504.5 559.2 1502 562.2 1502 564 C1503 570 1501 578 1502.2 585 '
    + 'C1508.4 585.2 1510 591.4 1510.1 595.7 C1510.1 598.9 1507.9 601.5 1505.6 603.4 '
    + 'C1506.2 608.4 1512 616.1 1511 623.2 C1510.6 627 1506.7 627.5 1503.5 626 '
    + 'C1503 631 1496.3 630.9 1493.7 628.7 C1492 628 1492.3 625.6 1492.3 625.1 '
    + 'C1487.6 627 1484.5 623.8 1485.8 618.6 C1486.3 612 1490.4 605 1490.6 602.5 '
    + 'C1486.4 601.5 1484.9 598 1485.5 594.4 C1485.9 589.7 1490.1 585.6 1494.4 584.9 '
    + 'C1493.4 578.7 1494.1 570.1 1494 565 C1492.7 562.9 1490.7 558.1 1492 556 Z '
    + 'M1502.2 604.4 Q1501.4 611.3 1503.7 617.7 Q1504.4 620.2 1506.4 621.6 '
    + 'Q1507.3 619.7 1505.7 615 Q1503.8 607.8 1502.2 604.4 Z '
    + 'M1494.2 604.3 Q1490.3 615 1491.7 618.5 Q1493.1 612.4 1494.2 604.3 Z';

  let art;

  function surface(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext('2d', { willReadFrequently: true });
  }

  function mask(region, outline) {
    const [x, y, w, h] = region;
    const ctx = surface(w, h);
    ctx.translate(-x, -y);
    ctx.fill(new Path2D(outline), 'evenodd');
    return ctx.getImageData(0, 0, w, h).data;
  }

  function sample(image, x, y, channel) {
    return image.data[(y * image.width + x) * 4 + channel];
  }

  function substrate(image) {
    const [x0, y0, w, h] = regions.patch;
    // Each shape's coverage is unioned independently at overlapping joints.
    const masks = [bodyPath, tonguePath, ropePath].map(path => mask(regions.patch, path));
    const distance = new Float32Array(w * h).fill(100);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!masks.some(layer => layer[p * 4 + 3] > 4)) continue;
        for (let dy = -4; dy <= 4; dy++) {
          for (let dx = -4; dx <= 4; dx++) {
            if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
            const q = p + dy * w + dx;
            distance[q] = Math.min(distance[q], Math.hypot(dx, dy));
          }
        }
      }
    }

    // Follow the oblique strata and also interpolate across their width. The
    // interpolation restores light at the original edge before adding grain.
    const strata = [[1, 0], [1, -2], [1, 2]];
    const behindRope = [[1, 0], [2, -1], [2, 1]];
    function edgeColor(px, py, channel) {
      if (py < 600) return sample(image, px, py, channel);
      // The rope hangs against soft blue distance. Avoid dragging a single
      // snow glint sideways across the gap left by the tassels.
      let color = 0, weightSum = 0;
      for (let dy = -3; dy <= 3; dy++) {
        const lx = px - x0, ly = py + dy - y0;
        if (lx >= 0 && lx < w && ly >= 0 && ly < h && distance[ly * w + lx] < 4) continue;
        const weight = 4 - Math.abs(dy);
        color += weight * sample(image, px, py + dy, channel);
        weightSum += weight;
      }
      return color / weightSum;
    }

    const outputCtx = surface(w, h);
    const pixels = outputCtx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (distance[p] >= 4) continue;
        const values = [0, 0, 0];
        let weightSum = 0;
        for (const [dx, dy] of y0 + y > 577 ? behindRope : strata) {
          const edges = [-1, 1].map(sign => {
            let xx = x, yy = y, n = 0;
            do {
              xx += sign * dx;
              yy += sign * dy;
              n++;
            } while (xx >= 0 && xx < w && yy >= 0 && yy < h && distance[yy * w + xx] < 4);
            return [x0 + xx, y0 + yy, n];
          });
          const [a, b] = edges;
          const weight = (dy === -2 || dy === 0 && y0 + y > 577 ? 1.7 : 1) / Math.sqrt((a[2] + b[2]) * Math.hypot(dx, dy));
          weightSum += weight;
          for (let c = 0; c < 3; c++) {
            values[c] += weight * (
              edgeColor(a[0], a[1], c) * b[2] + edgeColor(b[0], b[1], c) * a[2]
            ) / (a[2] + b[2]);
          }
        }
        const donorX = x0 + x - 116;
        const donorY = y0 + y - 11;
        for (let c = 0; c < 3; c++) {
          const grain = sample(image, donorX, donorY, c) - (
            sample(image, donorX - 3, donorY, c) + sample(image, donorX + 3, donorY, c)
            + sample(image, donorX, donorY - 3, c) + sample(image, donorX, donorY + 3, c)
          ) / 4;
          pixels.data[p * 4 + c] = values[c] / weightSum
            + Math.max(-13, Math.min(13, grain)) * 0.37;
        }
        let alpha = distance[p] <= 1.45 ? 1 : Math.max(0, (3.85 - distance[p]) / 2.4);
        // Keep the clean hinge pixels at the overlap with the brass crown.
        const gy = y0 + y;
        if (gy < 462) alpha *= Math.max(0, (gy - 460) / 2);
        pixels.data[p * 4 + 3] = 255 * alpha;
      }
    }
    outputCtx.putImageData(pixels, 0, 0);
    return { canvas: outputCtx.canvas, data: pixels.data };
  }

  function texture(image, region, outline, patch, removeTongue) {
    const [x0, y0, w, h] = region;
    const coverage = mask(region, outline);
    const opening = removeTongue ? mask(region, tonguePath) : null;
    const pixels = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const alpha = coverage[p + 3] / 255;
        if (!alpha) continue;
        const gx = x0 + x, gy = y0 + y;
        const under = ((gy - regions.patch[1]) * regions.patch[2] + gx - regions.patch[0]) * 4;
        for (let c = 0; c < 3; c++) {
          let color = sample(image, gx, gy, c);
          if (opening && gy >= 527 && Math.abs(gx - 1498) <= 10) {
            const hide = Math.max(opening[p + 3], 255 * Math.max(0, 1 - Math.abs(gx - 1498) / 8)) / 255;
            // Reconstruct the inner bowl with adjacent strokes of the same
            // row. The original, unaltered clapper is composited over this.
            const left = sample(image, 1487, gy, c);
            const right = sample(image, 1508, gy, c);
            color += ((left * (1508 - gx) + right * (gx - 1487)) / 21 - color) * hide;
          }
          // Unmix the cool rock already present in the painted edge pixels.
          const background = patch.data[under + c];
          const unmixed = (color - (1 - alpha) * background) / Math.max(0.52, alpha);
          pixels[p + c] = Math.max(0, Math.min(255, unmixed)) * alpha;
        }
        pixels[p + 3] = alpha;
      }
    }
    return { x: x0, y: y0, w, h, pixels };
  }

  function rotate(x, y, z, angle) {
    const sin = -Math.sin(angle), cos = Math.cos(angle);
    const dot = axis[0] * x + axis[2] * z;
    return [
      x * cos - axis[2] * y * sin + axis[0] * dot * (1 - cos),
      y * cos + (axis[2] * x - axis[0] * z) * sin,
      z * cos + axis[0] * y * sin + axis[2] * dot * (1 - cos),
    ];
  }

  function project(x, y, z) {
    const scale = camera / (camera - z);
    return [hinge[0] + (x - hinge[0]) * scale, hinge[1] + (y - hinge[1]) * scale];
  }

  function move(x, y, depth, pivot, angle, shift) {
    // Undo the rest camera projection before rotating the volume. This maps
    // every original brushstroke back to its exact position at zero angle.
    const back = 1 - depth / camera;
    const wx = hinge[0] + (x - hinge[0]) * back;
    const wy = hinge[1] + (y - hinge[1]) * back;
    const moved = rotate(wx - pivot[0], wy - pivot[1], depth - pivot[2], angle);
    return project(
      pivot[0] + moved[0] + shift[0], pivot[1] + moved[1] + shift[1], pivot[2] + moved[2] + shift[2],
    );
  }

  function shellDepth(x, y) {
    const radius = y < 475 ? 12 + Math.max(0, y - 464) * 1.6
      : 29 + Math.max(0, y - 508) * 0.71;
    const u = Math.min(1, Math.abs(x - 1497) / radius);
    // Smaller visible depth at the back of the mouth, where the tongue enters.
    const bowl = Math.max(0, Math.min(1, (y - 526) / 18));
    return Math.sqrt(1 - u * u) * radius * (0.74 - bowl * 0.88);
  }

  function bellMotion() {
    const frames = [];
    let angle = 0, speed = 0, tongue = 0, tongueSpeed = 0;
    for (let t = 0; t <= duration + step; t += step) {
      frames.push({ angle, tongue });
      // A short finite push, followed by gravity and damping at the hook.
      const drive = t < 0.125 ? 45 * Math.sin(Math.PI * t / 0.125) : 0;
      const acceleration = drive - 5.2 * speed - 36 * Math.sin(angle);
      speed += acceleration * step;
      angle += speed * step;
      // The short clapper has its own gravity and angular inertia. The rim
      // bounds relative travel and takes energy out of each metal contact.
      // The first contact occurs 0.108 seconds after the push begins.
      tongueSpeed += (-3.7 * tongueSpeed - 118 * Math.sin(tongue) - 0.27 * acceleration) * step;
      tongue += tongueSpeed * step;
      const clearance = 0.166;
      if (Math.abs(tongue - angle) > clearance) {
        const side = Math.sign(tongue - angle);
        const relativeSpeed = tongueSpeed - speed;
        if (side * relativeSpeed > 0) {
          tongueSpeed = speed - relativeSpeed * 0.31;
        }
        tongue = angle + side * clearance;
      }
    }
    return frames;
  }

  function clapperShift(angle) {
    const joint = rotate(clapperPivot[0] - hinge[0], clapperPivot[1] - hinge[1], clapperPivot[2], angle);
    return [
      hinge[0] + joint[0] - clapperPivot[0],
      hinge[1] + joint[1] - clapperPivot[1],
      joint[2] - clapperPivot[2],
    ];
  }

  function ropeJoint(angle, tongue) {
    const shift = clapperShift(angle);
    const rel = rotate(
      ropeOrigin[0] - clapperPivot[0], ropeOrigin[1] - clapperPivot[1], -clapperPivot[2], tongue,
    );
    return rel.map((value, i) => value + clapperPivot[i] + shift[i]);
  }

  function ropeMotion(frames) {
    const lengths = [11, 12, 10, 14, 15, 13];
    const nodes = [ropeOrigin.slice()];
    for (const length of lengths) {
      const [x, y, z] = nodes.at(-1);
      nodes.push([x, y + length, z]);
    }
    const last = nodes.map(point => point.slice());
    for (const frame of frames) {
      nodes[0] = ropeJoint(frame.angle, frame.tongue);
      for (let i = 1; i < nodes.length; i++) {
        const point = nodes[i];
        const damping = i === 4 ? 0.983 : 0.99;
        const previous = point.slice();
        for (let j = 0; j < 3; j++) point[j] += (point[j] - last[i][j]) * damping;
        point[1] += 880 * step * step;
        last[i] = previous;
      }
      for (let iteration = 0; iteration < 15; iteration++) {
        for (let i = 1; i < nodes.length; i++) {
          const a = nodes[i - 1], b = nodes[i];
          const delta = b.map((coordinate, j) => coordinate - a[j]);
          const distance = Math.hypot(...delta);
          const correction = (distance - lengths[i - 1]) / distance;
          const share = i === 1 ? 0 : i === 4 ? 0.62 : i === 5 ? 0.36 : 0.5;
          for (let j = 0; j < 3; j++) {
            a[j] += delta[j] * correction * share;
            b[j] -= delta[j] * correction * (1 - share);
          }
        }
      }
      frame.nodes = nodes.map(point => point.slice());
    }
    return lengths;
  }

  function composite(destination, source, mx, my, x, y) {
    const tx = x - source.x - 0.5, ty = y - source.y - 0.5;
    const ix = Math.floor(tx), iy = Math.floor(ty);
    if (ix < 0 || iy < 0 || ix + 1 >= source.w || iy + 1 >= source.h) return;
    const fx = tx - ix, fy = ty - iy;
    const a = (iy * source.w + ix) * 4;
    const b = a + source.w * 4;
    const data = source.pixels;
    const read = c => (data[a + c] * (1 - fx) + data[a + 4 + c] * fx) * (1 - fy)
      + (data[b + c] * (1 - fx) + data[b + 4 + c] * fx) * fy;
    const alpha = read(3);
    if (alpha < 0.003) return;
    const index = ((my - output[1]) * output[2] + mx - output[0]) * 4;
    const behind = destination[index + 3] / 255 * (1 - alpha);
    const total = alpha + behind;
    for (let c = 0; c < 3; c++) destination[index + c] = (read(c) + destination[index + c] * behind) / total;
    destination[index + 3] = 255 * total;
  }

  function rigid(destination, source, pivot, angle, shift, depth) {
    const padding = source === art.body ? 18 : 8;
    const middle = move(source.x + source.w / 2, source.y + source.h / 2, 0, pivot, angle, shift);
    const dx = middle[0] - source.x - source.w / 2;
    const dy = middle[1] - source.y - source.h / 2;
    for (let y = Math.max(output[1], Math.floor(source.y + dy - padding));
      y < Math.min(output[1] + output[3], source.y + source.h + dy + padding); y++) {
      for (let x = Math.max(output[0], Math.floor(source.x + dx - padding));
        x < Math.min(output[0] + output[2], source.x + source.w + dx + padding); x++) {
        let u = x + 0.5 - dx, v = y + 0.5 - dy;
        // Invert the projected relief. Tilts are small enough that the
        // visible face has a single intersection over this aperture.
        for (let iteration = 0; iteration < 3; iteration++) {
          const mapped = move(u, v, depth(u, v), pivot, angle, shift);
          u += x + 0.5 - mapped[0];
          v += y + 0.5 - mapped[1];
        }
        composite(destination, source, x, y, u, v);
      }
    }
  }

  function flexible(destination, source, points, lengths) {
    let sourceY = ropeOrigin[1];
    // Inverse mapping across an inextensible polyline. Shared transverse
    // sections close the joints without overlap or gaps when they bend.
    const projected = points.map(point => project(...point));
    const edges = projected.map(([x, y], i) => {
      const a = projected[Math.max(0, i - 1)];
      const b = projected[Math.min(projected.length - 1, i + 1)];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return [x, y, (b[1] - a[1]) / length, -(b[0] - a[0]) / length];
    });
    for (let i = 0; i < lengths.length; i++) {
      const a = edges[i], b = edges[i + 1];
      const width = 15;
      const minY = i === 0 ? -3 : 0;
      const maxY = i === lengths.length - 1 ? 4 : 0;
      const vx = b[0] - a[0], vy = b[1] - a[1];
      for (let y = Math.max(output[1], Math.floor(Math.min(a[1], b[1]) - 9));
        y < Math.min(output[1] + output[3], Math.max(a[1], b[1]) + 9); y++) {
        for (let x = Math.max(output[0], Math.floor(Math.min(a[0], b[0]) - width));
          x < Math.min(output[0] + output[2], Math.max(a[0], b[0]) + width); x++) {
          const rx = x + 0.5 - a[0], ry = y + 0.5 - a[1];
          let s = (rx * vx + ry * vy) / (vx * vx + vy * vy), u = 0;
          for (let j = 0; j < 3; j++) {
            const nx = a[2] + s * (b[2] - a[2]), ny = a[3] + s * (b[3] - a[3]);
            const determinant = nx * vy - ny * vx;
            if (Math.abs(determinant) < 0.001) break;
            u = (rx * vy - ry * vx) / determinant;
            s = (nx * ry - ny * rx) / determinant;
          }
          const along = s * lengths[i];
          if (along >= minY && along < lengths[i] + maxY) {
            composite(destination, source, x, y, ropeOrigin[0] + u, sourceY + along);
          }
        }
      }
      sourceY += lengths[i];
    }
  }

  function init(image) {
    const ctx = surface(1672, 941);
    ctx.drawImage(image, 0, 0, 1672, 941);
    const pixels = ctx.getImageData(0, 0, 1672, 941);
    const patch = substrate(pixels);
    const frames = bellMotion();
    const lengths = ropeMotion(frames);
    const frame = surface(output[2], output[3]);
    art = {
      patch: patch.canvas,
      body: texture(pixels, regions.body, bodyPath, patch, true),
      tongue: texture(pixels, regions.clapper, tonguePath, patch, false),
      rope: texture(pixels, regions.rope, ropePath, patch, false),
      frames, lengths, frame,
      buffer: frame.createImageData(output[2], output[3]),
    };
  }

  function draw(ctx, t, elapsed, dir) {
    if (!art || !(elapsed > 0 && elapsed < duration)) return;
    const position = elapsed / step;
    const index = Math.floor(position);
    const fraction = position - index;
    const current = art.frames[index], next = art.frames[index + 1];
    const mix = (a, b) => a + (b - a) * fraction;
    const sign = dir < 0 ? -1 : 1;
    const angle = sign * mix(current.angle, next.angle);
    const tongue = sign * mix(current.tongue, next.tongue);
    const points = current.nodes.map((point, i) => [
      ropeOrigin[0] + sign * (mix(point[0], next.nodes[i][0]) - ropeOrigin[0]),
      mix(point[1], next.nodes[i][1]),
      mix(point[2], next.nodes[i][2]),
    ]);
    points[0] = ropeJoint(angle, tongue);
    const pixels = art.buffer.data;
    pixels.fill(0);
    rigid(pixels, art.body, hinge, angle, [0, 0, 0], shellDepth);
    rigid(pixels, art.tongue, clapperPivot, tongue, clapperShift(angle), () => 1.5);
    flexible(pixels, art.rope, points, art.lengths);
    art.frame.putImageData(art.buffer, 0, 0);

    const smooth = x => x * x * (3 - 2 * x);
    const opacity = smooth(Math.min(1, elapsed / 0.072, (duration - elapsed) / 0.42));
    // Work in the master PNG's 941-row pixel coordinates, then map them
    // to the 940-row scene just as the base painting is mapped.
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    ctx.scale(1, 940 / 941);
    const alpha = ctx.globalAlpha;
    if (opacity < 1) {
      // Flatten first so the original does not show through the substrate
      // and the moving part independently during the handoff.
      const transition = art.transition ??= surface(output[2], output[3]);
      transition.clearRect(0, 0, output[2], output[3]);
      transition.drawImage(art.patch, regions.patch[0] - output[0], regions.patch[1] - output[1]);
      transition.drawImage(art.frame.canvas, 0, 0);
      ctx.globalAlpha = alpha * opacity;
      ctx.drawImage(transition.canvas, output[0], output[1]);
    } else {
      ctx.drawImage(art.patch, regions.patch[0], regions.patch[1]);
      ctx.drawImage(art.frame.canvas, output[0], output[1]);
    }
    ctx.restore();
  }

  return { init, draw };
})();

;// Pass rendering in the coordinate system of the original painting.
// red: falling curtains, green: tide / rapids, blue: impact vapour in front of rock
const passEngine=(()=>{
 const W=1672,H=941,c=document.createElement('canvas'),out=document.createElement('canvas');
 c.width=out.width=W;c.height=out.height=H;
 const ctx=out.getContext('2d',{alpha:false});
 let gl,shader=null,ready=false,failure='',prepared=false,time,events,reply,base,lost=false;
 function materials(){return $('peakMats')}
 function prepare(img){
   if(!img?.naturalWidth)return;base=img;passBell.init(img);
   prepared=true;
   gl=c.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:false,premultipliedAlpha:false,depth:false,stencil:false});
   if(!gl){failure='2D';return}
   function compile(type,source){
    const sh=gl.createShader(type);gl.shaderSource(sh,source);gl.compileShader(sh);
    gl.attachShader(shader,sh);gl.deleteShader(sh)
   }
   shader=gl.createProgram();
   compile(gl.VERTEX_SHADER,'#version 300 es\nvoid main(){vec2 v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(2.*v-1.,0.,1.);}');
   compile(gl.FRAGMENT_SHADER,document.getElementById('peakGL').textContent.trim());
   const bindings=[];
   const tex=(name,unit,img)=>{
     const id=gl.createTexture();gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,id);
     for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
     for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);
     gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);bindings.push([name,unit])
   };
   tex('drawing',0,img);tex('mats',1,materials());
   const program=shader;
   function finish(){
   gl.useProgram(shader);
   for(const [name,unit] of bindings)gl.uniform1i(gl.getUniformLocation(shader,name),unit);
   time=gl.getUniformLocation(shader,'clock');events=gl.getUniformLocation(shader,'pulses');reply=gl.getUniformLocation(shader,'ring');
   gl.viewport(0,0,W,H);gl.disable(gl.DITHER);ready=true;failure='';
   draw(img,0,Array(5).fill(100),1);
   }
   if(typeof linkSceneProgram==='function')linkSceneProgram(gl,program,finish,failed,()=>!lost&&program===shader);
   else {gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));finish()}
 }
 function failed(e){ready=false;failure=String(e);console.error(e)}
 function warm(img){if(!prepared&&!lost)try{prepare(img)}catch(err){failed(err)}}
 c.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;ready=false});
 c.addEventListener('webglcontextrestored',()=>{lost=false;prepared=false});
 function draw(img,t,hits,dir){
   warm(img);
   if(!prepared)return img;
   if(ready){
     gl.uniform1f(time,t);gl.uniform4f(events,hits[0],hits[1],hits[2],hits[3]);gl.uniform1f(reply,hits[4]);
     gl.drawArrays(gl.TRIANGLES,0,3);
   }
   ctx.drawImage(ready?c:img,0,0);
   if(hits[4]<7){ctx.save();ctx.scale(1,941/940);passBell.draw(ctx,t,hits[4],dir);ctx.restore()}
   return out;
 }
 return {draw,warm,check:()=>({ready,failure,gl:gl?.getError()??0,lost}),materials}
})();
;
;/* Clock Cove, 1672 × 941. Source masks are in the approved painting's pixel coordinates. */
