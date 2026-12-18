// The interactive viewer: a point cloud of the scene, the people as meshes and the
// cameras as frustums. The data comes in one of two forms, chosen on the player:
//
// data-scene: one packed file (see static/js/scene_codec.js and the README next to
//   the data) with a point cloud shared by all frames, the people per frame and the
//   cameras. It is already upright (y up) and brings its own frame count and rate;
//   data-fps overrides the rate.
// data-frames + data-count: one GLB per time step, each holding a scene_points node
//   and human_N nodes, in the first camera's frame.
//
// The optional camera file (data-cameras on the player) is JSON in the same world
// frame as the GLB files (y up, cameras looking down -z):
//   { "width": 640, "height": 360,
//     "cameras": [ { "name": "View 1", "color": "#45d685",
//                    "K": [fx, fy, cx, cy],
//                    "c2w": [ [16 numbers, row-major], ...one per time step ] } ] }
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadScene, srgbToLinear } from './scene_codec.js';

const player = document.getElementById('player');
const stage = player.querySelector('.stage');
const loading = player.querySelector('.loading');
const range = player.querySelector('.scrub-range');
const out = player.querySelector('.scrub-out');
const playBtn = player.querySelector('.scrub-play');
// With a packed scene both are replaced by what the file says once it has loaded.
let count = Number(player.dataset.count) || 0;
let fps = Number(player.dataset.fps) || 5;
const CAMERA_COLORS = ['#45d685', '#ffd84a', '#e58cff', '#4aa3ff', '#ff9a3d', '#ff5f7e'];

let started = false;

function start() {
  if (started) return;
  started = true;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch (err) {
    loading.textContent = 'This browser cannot show the 3D view.';
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x0b0b0d);
  stage.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  // Everything reconstructed hangs from one root, which is turned to stand upright.
  const world = new THREE.Group();
  scene.add(world);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 200);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3a40, 2.4));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 8, 6);
  scene.add(sun);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  // The wheel scrolls the page until the visitor clicks into the view.
  controls.enableZoom = false;
  stage.addEventListener('pointerdown', () => {
    controls.enableZoom = true;
    stage.classList.add('engaged');
  });
  const release = () => {
    controls.enableZoom = false;
    stage.classList.remove('engaged');
  };
  stage.addEventListener('pointerleave', release);
  stage.addEventListener('blur', release);

  const layers = { points: true, humans: true, cameras: true };
  const frames = new Array(count).fill(null); // one THREE.Group per time step
  const cameraRigs = []; // one Group per time step, holding that step's frustums
  let packed = null; // a packed scene: { data, cloud, people }
  let current = 0;
  let playing = false;
  let timer = 0;
  let home = null;

  function layerOf(node) {
    for (let n = node; n; n = n.parent) {
      if (n.name === 'scene_points') return 'points';
      if (n.name.startsWith('human')) return 'humans';
    }
    return null;
  }

  function applyVisibility() {
    frames.forEach((group, i) => {
      if (!group) return;
      group.visible = i === current;
      group.children.forEach((child) => {
        child.visible = layers[child.userData.layer] !== false;
      });
    });
    if (packed) {
      packed.cloud.visible = layers.points;
      packed.people.forEach((mesh) => {
        mesh.visible = layers.humans;
      });
    }
    cameraRigs.forEach((rig, i) => {
      rig.visible = layers.cameras && i === Math.min(current, cameraRigs.length - 1);
    });
  }

  // A packed scene keeps one mesh per person and moves its vertices to the frame.
  function pose(i) {
    packed.people.forEach((mesh, p) => {
      const position = mesh.geometry.attributes.position;
      position.array.set(packed.data.humans.frames[i][p]);
      position.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    });
  }

  function show(i) {
    current = i;
    range.value = i;
    out.textContent = `Frame ${i + 1} / ${count}`;
    if (packed) pose(i);
    applyVisibility();
  }

  // The data sits in the first camera's frame, which looks down at the room, so the
  // floor comes tilted. People stand along the vertical: the long axis of each body
  // in the first frame, averaged, is taken as up.
  function longAxis(geometry) {
    const pos = geometry.attributes.position;
    const mean = new THREE.Vector3();
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 1) mean.add(v.fromBufferAttribute(pos, i));
    mean.divideScalar(pos.count);
    const c = [0, 0, 0, 0, 0, 0]; // xx xy xz yy yz zz
    for (let i = 0; i < pos.count; i += 1) {
      v.fromBufferAttribute(pos, i).sub(mean);
      c[0] += v.x * v.x;
      c[1] += v.x * v.y;
      c[2] += v.x * v.z;
      c[3] += v.y * v.y;
      c[4] += v.y * v.z;
      c[5] += v.z * v.z;
    }
    const axis = new THREE.Vector3(0, 1, 0);
    for (let k = 0; k < 24; k += 1) {
      axis
        .set(
          c[0] * axis.x + c[1] * axis.y + c[2] * axis.z,
          c[1] * axis.x + c[3] * axis.y + c[4] * axis.z,
          c[2] * axis.x + c[4] * axis.y + c[5] * axis.z
        )
        .normalize();
    }
    return axis.y < 0 ? axis.negate() : axis;
  }

  function standUpright(group) {
    const up = new THREE.Vector3();
    group.children.forEach((child) => {
      if (child.userData.layer === 'humans') up.add(longAxis(child.geometry));
    });
    if (up.lengthSq() === 0) return;
    world.quaternion.setFromUnitVectors(up.normalize(), new THREE.Vector3(0, 1, 0));
    world.updateMatrixWorld(true);
  }

  // The opening view looks at the people from in front of them and a little above.
  function frameView(group, upright = false) {
    if (!upright) standUpright(group);
    const box = new THREE.Box3();
    group.children.forEach((child) => {
      if (child.userData.layer === 'humans') box.expandByObject(child);
    });
    if (box.isEmpty()) box.setFromObject(group);
    const centre = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    home = {
      target: centre.clone(),
      position: centre.clone().add(new THREE.Vector3(0.25, 0.42, 1).multiplyScalar(size * 1.55)),
    };
    resetView();
  }

  function resetView() {
    if (!home) return;
    controls.target.copy(home.target);
    camera.position.copy(home.position);
    controls.update();
  }

  const loader = new GLTFLoader();
  const pad = (n) => String(n).padStart(4, '0');
  // How much of each file has arrived, 0 to 1; together they give the percentage.
  const progress = new Array(count).fill(0);
  let failed = 0;

  function report() {
    const done = progress.reduce((a, b) => a + b, 0) / count;
    loading.textContent = `Loading 3D… ${Math.floor(done * 100)}%`;
  }

  function loadFrame(i) {
    const url = player.dataset.frames.replace('{i}', pad(i));
    return loader
      .loadAsync(url, (event) => {
        // Without a known size the file counts only once it is whole.
        if (event.lengthComputable && event.total > 0) {
          progress[i] = Math.min(event.loaded / event.total, 0.99);
          report();
        }
      })
      .then((gltf) => {
        const group = new THREE.Group();
        const parts = [];
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((node) => {
          if (node.isPoints || node.isMesh) parts.push(node);
        });
        parts.forEach((node) => {
          node.userData.layer = layerOf(node);
          if (node.isPoints) {
            node.material = new THREE.PointsMaterial({
              size: 0.022,
              sizeAttenuation: true,
              vertexColors: true,
            });
          } else {
            node.geometry.computeVertexNormals();
            node.material = new THREE.MeshStandardMaterial({
              vertexColors: !!node.geometry.attributes.color,
              color: node.geometry.attributes.color ? 0xffffff : 0xff9966,
              roughness: 0.55,
              metalness: 0,
            });
          }
          group.attach(node);
        });
        group.visible = false;
        frames[i] = group;
        world.add(group);
      })
      .catch(() => {
        failed += 1;
      })
      .finally(() => {
        progress[i] = 1;
        report();
      });
  }

  // A packed scene: the cloud once, a mesh per person, and the cameras from the file.
  function loadPacked() {
    loading.textContent = 'Loading 3D… 0%';
    return loadScene(player.dataset.scene, (share) => {
      loading.textContent = `Loading 3D… ${Math.floor(share * 99)}%`;
    }).then((data) => {
      const group = new THREE.Group();

      const cloudGeometry = new THREE.BufferGeometry();
      cloudGeometry.setAttribute('position', new THREE.BufferAttribute(data.points.positions, 3));
      cloudGeometry.setAttribute('color', new THREE.BufferAttribute(srgbToLinear(data.points.colors), 3));
      const cloud = new THREE.Points(
        cloudGeometry,
        new THREE.PointsMaterial({
          // The cloud is thinned to a grid; at this size neighbouring points just touch.
          size: data.points.spacing * 2.2,
          sizeAttenuation: true,
          vertexColors: true,
        })
      );
      cloud.name = 'scene_points';
      cloud.userData.layer = 'points';
      group.add(cloud);

      const index = new THREE.BufferAttribute(data.humans.index, 1);
      const people = data.humans.frames[0].map((vertices, p) => {
        const geometry = new THREE.BufferGeometry();
        geometry.setIndex(index);
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices), 3));
        geometry.computeVertexNormals();
        const mesh = new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({
            color: (data.humans.colors && data.humans.colors[p]) || 0xff9966,
            roughness: 0.55,
            metalness: 0,
          })
        );
        mesh.name = `human_${p + 1}`;
        mesh.userData.layer = 'humans';
        // The vertices move every frame; the bounds of the first would cull the mesh wrongly.
        mesh.frustumCulled = false;
        group.add(mesh);
        return mesh;
      });
      world.add(group);

      if (data.cameras && data.cameras.list.length) {
        const rig = new THREE.Group();
        data.cameras.list.forEach((cam, k) => {
          const colour = cam.color || CAMERA_COLORS[k % CAMERA_COLORS.length];
          const lines = frustum(cam.K, data.cameras.width, data.cameras.height, colour);
          lines.applyMatrix4(new THREE.Matrix4().fromArray(cam.c2w).transpose());
          rig.add(lines);
        });
        cameraRigs.push(rig);
        world.add(rig);
        player.querySelector('[data-layer="cameras"]').hidden = false;
      }

      packed = { data, cloud, people };
      count = data.frameCount;
      fps = Number(player.dataset.fps) || data.fps || fps;
      range.max = count - 1;
      frameView(group, true);
      show(0);
      loading.hidden = true;
      player.classList.add('ready');
    });
  }

  if (player.dataset.scene) {
    loadPacked().catch(() => {
      loading.textContent = 'The 3D data could not be loaded.';
    });
  } else {
    // The view stays hidden until every frame is in, then opens on the first.
    report();
    Promise.all(frames.map((_, i) => loadFrame(i))).then(() => {
      const first = frames.find(Boolean);
      if (!first) {
        loading.textContent = 'The 3D data could not be loaded.';
        return;
      }
      frameView(first);
      applyVisibility();
      loading.hidden = true;
      player.classList.add('ready');
    });
  }

  // Cameras: one wire frustum per view, moved to its pose at each time step.
  function frustum(K, width, height, colour) {
    const [fx, fy, cx, cy] = K;
    const depth = 0.35;
    const corner = (u, v) =>
      new THREE.Vector3(((u - cx) / fx) * depth, (-(v - cy) / fy) * depth, -depth);
    const o = new THREE.Vector3();
    const c = [corner(0, 0), corner(width, 0), corner(width, height), corner(0, height)];
    const points = [];
    c.forEach((p, k) => points.push(o, p, p, c[(k + 1) % 4]));
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: colour }));
  }

  if (player.dataset.cameras) {
    fetch(player.dataset.cameras)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => {
        const steps = Math.max(...data.cameras.map((cam) => cam.c2w.length));
        for (let t = 0; t < steps; t += 1) {
          const rig = new THREE.Group();
          data.cameras.forEach((cam, k) => {
            const pose = cam.c2w[Math.min(t, cam.c2w.length - 1)];
            const colour = cam.color || CAMERA_COLORS[k % CAMERA_COLORS.length];
            const lines = frustum(cam.K, data.width, data.height, colour);
            lines.applyMatrix4(new THREE.Matrix4().fromArray(pose).transpose());
            rig.add(lines);
          });
          rig.visible = false;
          cameraRigs.push(rig);
          world.add(rig);
        }
        player.querySelector('[data-layer="cameras"]').hidden = false;
        applyVisibility();
      })
      .catch(() => {});
  }

  // Controls under and over the view.
  player.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const on = chip.getAttribute('aria-pressed') !== 'true';
      chip.setAttribute('aria-pressed', on);
      layers[chip.dataset.layer] = on;
      applyVisibility();
    });
  });

  function setPlaying(on) {
    playing = on;
    playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
    playBtn.querySelector('use').setAttribute('href', on ? '#pause' : '#play');
    clearInterval(timer);
    if (on) timer = setInterval(() => show((current + 1) % count), 1000 / fps);
  }
  playBtn.addEventListener('click', () => setPlaying(!playing));
  range.addEventListener('input', () => {
    setPlaying(false);
    show(Number(range.value));
  });

  player.querySelector('[data-tool="reset"]').addEventListener('click', resetView);
  player.querySelector('[data-tool="full"]').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (player.requestFullscreen) player.requestFullscreen();
  });

  function resize() {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(stage);
  resize();

  // Draw only while the view is on screen.
  let visible = true;
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (!visible) setPlaying(false);
  }).observe(stage);
  renderer.setAnimationLoop(() => {
    if (!visible) return;
    controls.update();
    renderer.render(scene, camera);
  });
}

// The 3D data is large, so it is fetched only as the viewer comes near the screen.
new IntersectionObserver(
  (entries, observer) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      start();
    }
  },
  { rootMargin: '600px 0px' }
).observe(player);
