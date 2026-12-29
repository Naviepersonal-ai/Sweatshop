import { covered } from './speech.js'
import { fitName } from './format.js'
import { location, supervisor } from './patrol.js'
import { createRoutes } from './entrance3d.js'
// A rigidly skinned, faceted figure with a shadow, optional label and crown.
// Models never need network resources.
import * as THREE from 'three'

const poses = {
  manager: ['Manager', '#ffd287'],
  slacking: ['Zzz · In game', '#e8beff'],
  cuffed: ['Cuffed · In game', '#ffcc86'],
  starting: ['Starting', '#b5a6ff'],
  working: ['Working', '#51e6be'],
  editing: ['Editing', '#54e2da'],
  running: ['Running', '#82bdff'],
  testing: ['Testing', '#93cffb'],
  approval: ['Approval', '#ffbe68'],
  waiting: ['Waiting', '#ffc584'],
  stopped: ['Stopped', '#c2bed5'],
  completed: ['Completed', '#9be49a'],
  failed: ['Failed', '#ff8b89'],
  disconnected: ['Offline', '#a7aec9'],
  unknown: ['Unknown', '#cbcfdc'],
}
const active = new Set(['working', 'editing', 'running', 'testing'])
const settled = new Set(['failed', 'disconnected', 'completed', 'stopped'])
const complexions = [0xb2704c, 0xf5b485, 0xe29d6d, 0x7f452e, 0xe5a684, 0xc28761, 0x975430, 0xecb68a]
const hairstyles = [0x2c2332, 0x883927, 0xd58b3d, 0x332332, 0x241d35, 0x50382c, 0x2c2021, 0x92959e]
const ink = 0x242138,
  white = 0xfff9ea,
  gold = 0xffbc54
const { sin, cos, max, min, PI } = Math
const clamp = (v) => min(1, max(0, v))
const smooth = (v) => {
  const u = clamp(v)
  return u * u * (3 - 2 * u)
}
const blend = (a, b, t) => a + (b - a) * t

// Normalized profiles for tailoring a low-poly silhouette with rounded bevels.
// Curvature is the exponent of each cross section's superellipse.
function profile(n, curve, rows) {
  const pow = (x) => Math.sign(x) * Math.abs(x) ** curve
  const rings = rows.map(([y, r]) =>
    Array.from({ length: n }, (_, i) => {
      const a = (2 * PI * i) / n
      return [pow(sin(a)) * r, y, pow(cos(a)) * r]
    })
  )
  const points = []
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    for (let k = 1; k < rings.length; k++) {
      const p = rings[k - 1],
        q = rings[k]
      points.push(...p[i], ...p[j], ...q[i], ...q[i], ...p[j], ...q[j])
    }
    const low = rings[0],
      top = rings.at(-1)
    points.push(0, low[i][1], 0, ...low[j], ...low[i], 0, top[i][1], 0, ...top[i], ...top[j])
  }
  return points
}
const box = Array.from(new THREE.BoxGeometry().toNonIndexed().attributes.position.array)
const soft = profile(8, 0.48, [
  [-0.5, 0.34],
  [-0.32, 0.5],
  [0.3, 0.5],
  [0.5, 0.35],
])
const orb = profile(8, 1, [
  [-0.5, 0.16],
  [-0.25, 0.43],
  [0.05, 0.5],
  [0.34, 0.39],
  [0.5, 0.12],
])
const cloth = profile(8, 0.66, [
  [-0.5, 0.39],
  [-0.37, 0.44],
  [0.32, 0.5],
  [0.5, 0.37],
])
const band = profile(8, 0.88, [
  [-0.5, 0.5],
  [0.5, 0.5],
])
const hairCap = profile(10, 0.68, [
  [-0.5, 0.48],
  [-0.12, 0.5],
  [0.3, 0.42],
  [0.5, 0.2],
])

// Parts are expressed relative to their joint, baked into the bind geometry,
// and colored per vertex. There are no material groups or per-frame rebuilds.
function model(look, color, material, manager = false, clipboard = false) {
  const mia = look === 'mia'
  const skin = manager ? 0xedb583 : mia ? 0xda9168 : complexions[look],
    hair = manager ? 0x443040 : mia ? 0x1d1828 : hairstyles[look]
  const shirt = new THREE.Color(color)
  const trim = shirt.clone().multiplyScalar(0.53)
  const highlight = shirt.clone().lerp(new THREE.Color(white), 0.32)
  const hairLight = new THREE.Color(hair).lerp(new THREE.Color(0xffddba), 0.08)
  const pants = mia ? 0x292437 : [0x283451, 0x3b2e48, 0x325171, 0x292b39][look % 4]
  const sleeve = mia ? 0xb798ef : shirt
  const vertex = new THREE.Vector3(),
    tint = new THREE.Color(),
    rot = new THREE.Euler()
  const positions = [],
    colors = [],
    weights = [],
    indices = [],
    bones = [],
    origins = []
  function joint(parent, name, x = 0, y = 0, z = 0) {
    const bone = new THREE.Bone()
    bone.name = name
    bone.position.set(x, y, z)
    bone.userData.joint = bones.length
    const origin = bone.position.clone()
    if (parent) {
      parent.add(bone)
      origin.add(origins[parent.userData.joint])
    }
    origins.push(origin)
    bones.push(bone)
    return bone
  }
  function part(j, shape, c, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
    const index = j.userData.joint,
      o = origins[index]
    tint.set(c)
    if (rx || ry || rz) rot.set(rx, ry, rz)
    for (let i = 0; i < shape.length; i += 3) {
      vertex.set(shape[i] * w, shape[i + 1] * h, shape[i + 2] * d)
      if (rx || ry || rz) vertex.applyEuler(rot)
      positions.push(vertex.x + x + o.x, vertex.y + y + o.y, vertex.z + z + o.z)
      colors.push(tint.r, tint.g, tint.b)
      weights.push(1, 0, 0, 0)
      indices.push(index, 0, 0, 0)
    }
  }
  const hip = joint(null, 'pelvis')
  const torso = joint(hip, 'spine')
  const head = joint(torso, 'neck', 0, 0.495, -0.01)
  const eyes = joint(head, 'eyes', 0, 0.173, -0.177)
  const limbs = []
  const hoodie = !manager && (mia || [0, 3, 5].includes(look))
  const glasses = manager || [1, 6, 7].includes(look)
  const headphones = !manager && [0, 3, 5].includes(look)
  const shortSleeves = [2, 4, 6].includes(look)
  part(hip, soft, pants, 0, 0.002, 0, 0.354, 0.204, 0.239)
  part(torso, cloth, shirt, 0, 0.257, 0, 0.427, 0.444, 0.276)
  part(torso, band, trim, 0, 0.065, 0, 0.356, 0.057, 0.231)
  part(torso, band, skin, 0, 0.507, -0.01, 0.153, 0.159, 0.148)
  part(torso, band, highlight, 0, 0.47, -0.01, 0.197, 0.047, 0.19)
  if (hoodie) {
    part(torso, soft, trim, 0, 0.422, 0.103, 0.393, 0.186, 0.165, 0.19)
    part(torso, soft, shirt, 0, 0.455, 0.114, 0.388, 0.139, 0.16, 0.16)
    part(torso, soft, trim, 0, 0.165, -0.121, 0.24, 0.102, 0.03)
    for (const s of [-1, 1])
      part(torso, box, white, 0.047 * s, 0.377, -0.139, 0.011, 0.123, 0.012, 0, 0, 0.16 * s)
    if (mia) {
      // A pixel heart patch matches the one on her sprite.
      for (const s of [-1, 1]) part(torso, box, 0xff82ac, s * 0.036, 0.314, -0.153, 0.052, 0.024, 0.009)
      for (let i = 0; i < 4; i++)
        part(torso, box, 0xff82ac, 0, 0.292 - 0.023 * i, -0.153, 0.161 - i * 0.045, 0.024, 0.009)
    }
  } else {
    part(torso, box, trim, 0, 0.265, -0.134, 0.024, 0.341, 0.013)
    for (const s of [-1, 1]) {
      part(torso, box, white, 0.06 * s, 0.437, -0.107, 0.085, 0.073, 0.036, -0.33, 0, 0.52 * s)
      if (look === 6) part(torso, box, ink, 0.127 * s, 0.26, -0.113, 0.034, 0.38, 0.045, 0, 0, -0.1 * s)
    }
    part(torso, box, white, -0.1, 0.31, -0.141, 0.086, 0.057, 0.011)
    part(torso, box, trim, -0.089, 0.316, -0.15, 0.047, 0.015, 0.01)
  }

  if (manager) {
    part(torso, box, white, 0, 0.318, -0.14, 0.108, 0.25, 0.016)
    part(torso, box, 0xe45033, 0, 0.286, -0.152, 0.046, 0.179, 0.017)
    part(torso, soft, 0xf47542, 0, 0.389, -0.152, 0.059, 0.054, 0.027)
    for (const side of [-1, 1])
      part(torso, cloth, trim, 0.073 * side, 0.312, -0.137, 0.054, 0.29, 0.046, 0, 0, -0.307 * side)
    part(torso, box, gold, -0.095, 0.314, -0.15, 0.084, 0.024, 0.021)
  }

  // Warm carved faces with hair, brows, cheeks and a blink joint.
  part(head, soft, skin, 0, 0.184, 0, 0.4, 0.401, 0.355)
  part(head, soft, skin, 0, 0.132, -0.183, 0.047, 0.048, 0.046)
  part(head, box, 0x6c3931, 0, 0.082, -0.177, manager || mia ? 0.077 : 0.045, 0.012, 0.011)
  if (manager || mia)
    for (const s of [-1, 1])
      part(head, box, 0x6c3931, 0.042 * s, 0.088, -0.177, 0.024, 0.013, 0.012, 0, 0, 0.56 * s)
  for (const s of [-1, 1]) {
    part(head, orb, skin, 0.204 * s, 0.158, 0.006, 0.083, 0.106, 0.075)
    part(eyes, soft, ink, 0.084 * s, 0, 0, 0.034, 0.058, 0.022)
    part(eyes, box, white, 0.084 * s - 0.004, 0.01, -0.013, 0.01, 0.012, 0.008)
    part(head, box, hair, 0.084 * s, mia ? 0.216 : 0.223, -0.18, 0.067, 0.014, 0.011, 0, 0, 0.085 * s)
    if (!glasses)
      part(
        head,
        soft,
        new THREE.Color(skin).lerp(new THREE.Color(0xff6f62), 0.26),
        0.124 * s,
        0.122,
        -0.171,
        0.052,
        0.023,
        0.01,
        0,
        -0.14 * s
      )
    if (glasses) {
      for (const k of [-1, 1]) {
        part(head, box, ink, (0.084 + 0.06 * k) * s, 0.174, -0.198, 0.011, 0.088, 0.014)
        part(head, box, ink, 0.084 * s, 0.174 + 0.044 * k, -0.198, 0.128, 0.012, 0.014)
      }
      part(head, box, ink, 0.172 * s, 0.184, -0.102, 0.014, 0.013, 0.207, 0, 0.29 * s)
    }
    if ([1, 4, 6].includes(look)) part(head, orb, gold, 0.216 * s, 0.124, -0.019, 0.032, 0.032, 0.033)
  }
  if (glasses) part(head, box, ink, 0, 0.19, -0.2, 0.055, 0.011, 0.015)

  part(head, hairCap, hair, 0, 0.328, 0.014, 0.46, 0.205, 0.447)
  part(head, soft, hair, 0, 0.226, 0.127, 0.394, 0.255, 0.143)
  for (const s of [-1, 1]) {
    part(head, soft, hair, s * 0.191, 0.242, -0.009, 0.044, 0.127, 0.215)
  }
  if (mia) {
    // Long locks, swept bangs and streaks. The hoops are part of the same
    // skinned draw call and move with her ears when she turns her head.
    const hoop = new THREE.TorusGeometry(1, 0.19, 5, 14).toNonIndexed().attributes.position.array
    const mauve = 0xbc7fac
    part(head, cloth, hair, 0, -0.011, 0.169, 0.463, 0.696, 0.185, -0.09)
    for (const s of [-1, 1]) {
      part(head, cloth, hair, s * 0.187, -0.026, 0.084, 0.129, 0.691, 0.235, -0.12, 0, s * 0.026)
      part(head, cloth, mauve, s * 0.16, -0.036, 0.23, 0.039, 0.628, 0.052, -0.115, 0, 0.11 * s)
      part(head, soft, hair, s * 0.181, 0.169, -0.106, 0.07, 0.281, 0.161, 0.05, 0, s * 0.13)
      part(head, hoop, gold, s * 0.23, 0.083, -0.144, 0.036, 0.047, 0.036, 0, -0.26 * s)
      part(head, orb, gold, s * 0.223, 0.13, -0.141, 0.028, 0.028, 0.03)
    }
    part(head, soft, hair, 0.061, 0.314, -0.146, 0.296, 0.136, 0.142, 0, 0, -0.31)
    part(head, soft, hair, -0.128, 0.307, -0.138, 0.153, 0.142, 0.123, 0, 0, 0.53)
    part(head, soft, mauve, 0.113, 0.316, -0.203, 0.16, 0.036, 0.034, 0, 0, -0.49)
    part(head, soft, mauve, 0.184, 0.174, -0.18, 0.027, 0.224, 0.03, 0, 0, 0.081)
    for (let i = 0; i < 2; i++)
      part(head, box, gold, -0.151, 0.241 + i * 0.026, -0.195, 0.062, 0.012, 0.013, 0, 0, 0.39)
  } else if (look === 0 || look === 2 || look === 7) {
    for (const s of [-1, 0, 1]) {
      part(
        head,
        soft,
        s === 1 ? hairLight : hair,
        0.112 * s,
        0.325 + s * 0.026,
        -0.144,
        0.175,
        0.13,
        0.139,
        -0.23,
        0,
        0.39
      )
    }
    if (look === 7) {
      part(head, soft, 0x62575c, 0, 0.046, -0.126, 0.252, 0.079, 0.099)
      for (const s of [-1, 1])
        part(head, soft, 0x62575c, 0.134 * s, 0.069, -0.121, 0.065, 0.112, 0.092, 0, 0, -0.39 * s)
    }
  } else if (look === 1) {
    part(head, band, gold, 0, 0.42, 0.081, 0.177, 0.08, 0.17)
    part(head, orb, hairLight, 0, 0.49, 0.079, 0.259, 0.195, 0.222)
    part(head, soft, hair, -0.073, 0.314, -0.152, 0.281, 0.111, 0.103, 0, 0, 0.42)
  } else if (look === 3) {
    for (let i = 0; i < 10; i++) {
      const a = (i * PI) / 5
      part(
        head,
        orb,
        i % 3 === 0 ? hairLight : hair,
        0.177 * sin(a),
        0.353 + 0.016 * sin(3 * a),
        0.167 * cos(a),
        0.171,
        0.183,
        0.167
      )
    }
    part(head, orb, hair, 0, 0.42, 0.013, 0.359, 0.167, 0.31)
  } else if (look === 4) {
    part(head, soft, hair, 0, 0.151, 0.162, 0.438, 0.322, 0.136)
    for (const s of [-1, 1])
      part(head, soft, hair, 0.197 * s, 0.154, 0.015, 0.084, 0.351, 0.343, 0, 0, 0.04 * s)
    part(head, soft, hairLight, 0, 0.295, -0.158, 0.394, 0.115, 0.103)
    for (let i = 0; i < 2; i++)
      part(head, box, gold, 0.151, 0.257 + i * 0.025, -0.205, 0.061, 0.013, 0.014, 0, 0, -0.25)
  } else if (look === 5) {
    part(head, hairCap, shirt, 0, 0.371, 0.009, 0.491, 0.205, 0.469)
    part(head, soft, trim, 0, 0.283, -0.189, 0.469, 0.037, 0.271)
    part(head, box, white, 0, 0.352, -0.222, 0.073, 0.046, 0.011)
    part(head, orb, trim, 0, 0.476, 0.011, 0.056, 0.031, 0.055)
  } else {
    for (const s of [-1, 1]) {
      for (let k = 0; k < 4; k++)
        part(
          head,
          orb,
          k % 2 ? hairLight : hair,
          0.177 * s,
          0.233 - 0.058 * k,
          0.147,
          0.127,
          0.138,
          0.122
        )
      part(head, band, gold, 0.177 * s, 0.005, 0.147, 0.09, 0.033, 0.092)
    }
  }
  if (headphones) {
    const bandY = look === 5 ? 0.475 : look === 3 ? 0.496 : 0.443
    part(head, soft, ink, 0, bandY, 0.006, 0.381, 0.04, 0.089)
    for (const s of [-1, 1]) {
      part(head, box, ink, 0.211 * s, bandY - 0.088, 0.006, 0.038, 0.202, 0.083, 0, 0, 0.36 * s)
      part(head, soft, ink, 0.238 * s, 0.189, 0.006, 0.087, 0.198, 0.178)
      part(head, soft, highlight, 0.28 * s, 0.191, 0.006, 0.029, 0.131, 0.112)
      part(head, box, trim, 0.296 * s, 0.189, 0.006, 0.01, 0.052, 0.026)
    }
  }
  for (const s of [-1, 1]) {
    const tag = s > 0 ? 'R' : 'L'
    const thigh = joint(hip, 'hip' + tag, 0.097 * s, 0, 0)
    const shin = joint(thigh, 'knee' + tag, 0, -0.427, 0)
    const foot = joint(shin, 'ankle' + tag, 0, -0.452, 0)
    part(thigh, cloth, pants, 0, -0.189, 0, 0.167, 0.514, 0.182)
    part(shin, cloth, pants, 0, -0.177, 0, 0.142, 0.475, 0.162)
    part(shin, band, ink, 0, -0.368, 0, 0.14, 0.047, 0.142)
    part(shin, band, white, 0, -0.414, 0, 0.117, 0.063, 0.127)
    part(foot, soft, white, 0, -0.055, -0.059, 0.161, 0.048, 0.278)
    part(foot, soft, ink, 0, -0.01, -0.059, 0.163, 0.119, 0.272)
    part(foot, box, mia ? sleeve : highlight, 0.077 * s, -0.007, -0.057, 0.014, 0.021, 0.105)
    if (mia) {
      part(thigh, box, sleeve, s * 0.076, -0.191, 0, 0.012, 0.425, 0.028, 0, 0, -s * 0.02)
      part(shin, box, sleeve, s * 0.064, -0.178, 0, 0.012, 0.372, 0.028, 0, 0, -s * 0.02)
      for (let i = 0; i < 3; i++)
        part(foot, box, white, 0, 0.048, -0.083 - i * 0.022, 0.094, 0.012, 0.011)
    }
    const arm = joint(torso, 'shoulder' + tag, 0.214 * s, 0.432, -0.014)
    const elbow = joint(arm, 'elbow' + tag, 0, -0.263, 0)
    const hand = joint(elbow, 'wrist' + tag, 0, -0.252, 0)
    part(arm, soft, sleeve, 0, -0.074, 0, 0.161, 0.282, 0.182)
    part(arm, band, highlight, 0, -0.178, 0, 0.143, 0.031, 0.159)
    part(arm, band, shortSleeves ? skin : sleeve, 0, -0.239, 0, 0.121, 0.133, 0.125)
    part(elbow, cloth, shortSleeves ? skin : sleeve, 0, -0.103, 0, 0.133, 0.318, 0.136)
    part(
      elbow,
      band,
      shortSleeves ? skin : trim,
      0,
      -0.211,
      0,
      mia ? 0.135 : 0.111,
      0.062,
      mia ? 0.137 : 0.122
    )
    if (s < 0) {
      part(elbow, band, ink, 0, -0.231, 0, 0.111, 0.03, 0.113)
      part(elbow, box, gold, -0.05, -0.231, 0, 0.015, 0.045, 0.048)
    }
    part(hand, soft, skin, 0, -0.051, 0, 0.112, 0.153, 0.079)
    part(hand, orb, skin, -0.056 * s, -0.059, 0.013, 0.049, 0.085, 0.047)
    if (mia)
      for (let i = 0; i < 4; i++)
        part(
          hand,
          soft,
          skin,
          0.029 * (i - 1.5),
          -0.136,
          0,
          0.025,
          0.084 - 0.006 * i,
          0.039,
          0,
          0,
          0.095 * (i - 1.5)
        )
    if (clipboard && s === 1) {
      part(hand, soft, 0xad722f, -0.088, 0, -0.052, 0.31, 0.384, 0.032)
      part(hand, box, white, -0.09, -0.003, -0.07, 0.262, 0.334, 0.009)
      part(hand, box, ink, -0.09, 0.161, -0.076, 0.127, 0.051, 0.018)
      for (let i = 0; i < 4; i++) {
        part(hand, box, 0x30ab89, -0.004, 0.082 - i * 0.062, -0.077, 0.028, 0.028, 0.006)
        part(hand, box, 0x857795, -0.109, 0.082 - i * 0.062, -0.077, 0.135, 0.014, 0.006)
      }
      part(torso, box, gold, -0.086, 0.354, -0.15, 0.097, 0.025, 0.022)
    }
    limbs.push({ s, thigh, shin, foot, arm, elbow, hand })
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
  geometry.computeVertexNormals()
  const mesh = new THREE.SkinnedMesh(geometry, material)
  mesh.name = 'Employee'
  mesh.add(hip)
  mesh.bind(new THREE.Skeleton(bones))
  // Covers all poses, so the renderer never measures every vertex on a frame.
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.975, 0), 1.18)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return { mesh, hip, torso, head, eyes, limbs }
}

// A hollow gold band with eight pointed facets and ruby inlays. One mesh
// per visible crown, with the geometry and material shared across the floor.
function crownGeometry() {
  const positions = [],
    colors = []
  function face(a, b, c, d, hex) {
    const tint = new THREE.Color(hex)
    for (const p of [a, b, c, c, d, a]) {
      positions.push(...p)
      colors.push(tint.r, tint.g, tint.b)
    }
  }
  const ring = (i, r, y) => [r * sin((i * PI) / 8), y, r * cos((i * PI) / 8)]
  const peak = (i, inset) => (i % 2 ? ring(i, 0.263 - inset, 0.135) : ring(i, 0.327 - inset, 0.31))
  for (let i = 0; i < 16; i++) {
    const j = i + 1
    face(ring(i, 0.252, 0), ring(j, 0.252, 0), ring(j, 0.26, 0.04), ring(i, 0.26, 0.04), 0xda7416)
    face(ring(i, 0.26, 0.04), ring(j, 0.26, 0.04), peak(j, 0), peak(i, 0), i % 2 ? 0xffb315 : 0xffdc4e)
    face(peak(i, 0), peak(j, 0), peak(j, 0.038), peak(i, 0.038), 0xfff6b2)
    face(peak(i, 0.038), peak(j, 0.038), ring(j, 0.214, 0), ring(i, 0.214, 0), 0xc65c14)
    face(ring(i, 0.214, 0), ring(j, 0.214, 0), ring(j, 0.252, 0), ring(i, 0.252, 0), 0x914613)
    if (!(i % 2))
      face(
        ring(i, 0.284, 0.046),
        ring(i + 0.36, 0.284, 0.1),
        ring(i, 0.3, 0.154),
        ring(i - 0.36, 0.284, 0.1),
        0xe03355
      )
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  return geometry
}

// Same skeleton and shader as the crew. The manager’s blazer, signet crown
// and articulated hands are independent of the activity leaderboard.
export function createManager() {
  const rig = model(
    0,
    0x387687,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      flatShading: true,
    }),
    true
  )
  rig.mesh.name = 'Floor manager'
  const crown = new THREE.Mesh(
    crownGeometry(),
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
  )
  crown.name = 'Manager crown'
  crown.position.set(0, 0.37, 0.014)
  crown.scale.set(0.87, 0.72, 0.87)
  rig.head.add(crown)
  return rig
}

// Reuse the floor gait and blink cycle without assigning a seat or putting
// Mia in the roster used for picking, conversation and equipment.
export function createCompanionRig() {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.87,
    flatShading: true,
  })
  const rig = model('mia', 0x231f32, material)
  const { mesh, head, eyes, limbs } = rig
  mesh.name = 'Mia'
  mesh.raycast = () => {}
  mesh.scale.setScalar(0.96)
  const body = { rig, offset: 1.22, sit: 0, walk: 0, stride: 0, motion: {} }
  function animate(t, dt, walk, stride, selfie, compact) {
    body.walk = selfie ? 0 : walk
    body.stride = stride
    pose(body, t, dt, 'idle')
    const { arm, elbow, hand } = limbs[1]
    elbow.rotation.z = hand.rotation.z = 0
    if (selfie) {
      head.rotation.set(0.044, -0.016, 0.11)
      eyes.scale.y = 1
      arm.rotation.set(0.17, 0.17, compact ? 1 : 1.1)
      elbow.rotation.set(0.14, 0, compact ? 2.11 : 1.71)
      hand.rotation.set(0, 0, 0.24 + 0.24 * sin(t * 5))
    }
  }
  return { mesh, animate }
}

function makeLabel() {
  if (typeof document === 'undefined') return
  const canvas = document.createElement('canvas')
  canvas.width = 384
  canvas.height = 120
  const ctx = canvas.getContext('2d')
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const label = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, depthWrite: false, toneMapped: false, fog: false })
  )
  label.center.set(0.5, 0)
  label.renderOrder = 3
  let lastName, lastState, lastSelected, lastCompact
  function paint(name, state, selected, compact) {
    if (lastName === name && lastState === state && lastSelected === selected && lastCompact === compact)
      return
    lastName = name
    lastState = state
    lastSelected = selected
    lastCompact = compact
    const [caption, accent] = poses[state] || poses.unknown
    ctx.clearRect(0, 0, 384, 120)
    ctx.beginPath()
    ctx.roundRect(4, 4, 376, 112, 26)
    ctx.fillStyle = selected ? '#102c34' : state === 'manager' ? '#54367f' : 'rgba(20,24,42,.94)'
    ctx.fill()
    ctx.strokeStyle = selected ? '#64f4c3' : state === 'manager' ? '#ffd287' : 'rgba(229,236,255,.36)'
    ctx.lineWidth = selected ? 7 : 3
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.fillStyle = '#ffffff'
    ctx.font = compact ? 'bold 56px "DM Sans", sans-serif' : 'bold 47px "DM Sans", sans-serif'
    const limit = compact ? 303 : 343
    const short = fitName(ctx, String(name || 'Agent'), limit)
    ctx.fillText(short, compact ? 213 : 192, compact ? 79 : 55)
    ctx.fillStyle = accent
    if (!compact) {
      ctx.font = 'bold 37px "DM Sans", sans-serif'
      ctx.fillText(caption, 207, 99)
    }
    ctx.beginPath()
    ctx.arc(
      182 - ctx.measureText(compact ? short : caption).width / 2,
      compact ? 60 : 86,
      compact ? 15 : 9,
      0,
      2 * PI
    )
    ctx.fill()
    texture.needsUpdate = true
  }
  function dispose() {
    texture.dispose()
    label.material.dispose()
  }
  return { label, paint, dispose }
}

// Follow a column aisle before turning sideways into the open workstation.
// Stagger the four possible arrivals to a column, keeping their paths apart.
function route(worker, t) {
  const { desk, seat, root, born } = worker
  if (born === null) {
    root.position.set(desk.x, 0, desk.z + 0.94)
    root.rotation.y = 0
    return
  }
  const elapsed = max(0, t - born)
  const time = max(0, elapsed - Math.floor(seat / 5) * 0.57)
  root.visible = time > 0 || seat < 5
  const stand = desk.z + 1.115
  const north = 8.02 - stand
  const aisle = 1.73
  const speed = 1.95
  const done = (north + aisle) / speed
  const dist = min(north + aisle, time * speed)
  const settle = smooth((time - done - 0.04) / 0.58)
  const slide = smooth((time - done - 0.6) / 0.68)
  const roll = 0.6 * smooth((time - done + 1.08) / 0.63) * (1 - slide)
  worker.walk = smooth((done - time) / 0.23) * smooth(time / 0.13)
  worker.sit = settle
  worker.stride = dist * 5.12
  // The full pelvis translation is supplied by the thigh when sitting down.
  root.position.x = desk.x - aisle + max(0, dist - north)
  root.position.z = 8.02 - min(north, dist) + 0.425 * settle - 0.6 * slide
  root.rotation.y =
    -PI * 0.5 * smooth((dist - north + 0.28) / 0.5) * (1 - smooth((time - done + 0.21) / 0.28))
  if (desk.chair) desk.chair.position.z = 0.94 + roll
  if (slide === 1) worker.born = null
}

// Solve the two rotating arm segments in the user's sagittal plane. Keeping
// wrists near keyboard height avoids the desk penetration of a simple swing.
function pose(worker, t, dt, state) {
  const { rig, walk, sit, stride, offset, motion } = worker
  const { hip, torso, head, eyes, limbs } = rig
  const phase = offset + t
  const k = 1 - Math.exp(-max(0, dt) * 7)
  const blendTo = (key, target) => {
    motion[key] = motion[key] === undefined ? target : blend(motion[key], target, k)
    return motion[key]
  }
  const seated = smooth((sit - 0.3) / 0.7)
  const work = blendTo('work', active.has(state) ? 1 : 0) * seated
  const typing =
    blendTo(
      'type',
      state === 'editing'
        ? 1
        : state === 'working'
          ? 0.69
          : state === 'testing'
            ? 0.34
            : state === 'running'
              ? 0.26
              : 0
    ) * seated
  const wave = blendTo('wave', state === 'approval' ? 1 : 0) * seated
  const think = blendTo('think', state === 'waiting' ? 1 : 0) * seated
  const droop = blendTo('droop', state === 'failed' || state === 'slacking' ? 1 : 0) * seated
  const rest = blendTo('rest', state === 'completed' ? 1 : 0) * seated
  const breath = sin(phase * 2.6)
  const swing = sin(stride) * walk
  const bend = 1.453 * sit
  // Plant the stance sole against the floor. The other knee bends as it
  // passes, producing foot clearance even during the turn into the desk.
  let hipY = 0
  for (const { s, thigh, shin, foot } of limbs) {
    const lift = max(0, s * cos(stride)) * walk
    const upper = bend + 0.43 * s * swing + 0.29 * lift
    const lower = -bend - 0.69 * lift - 0.06 * walk
    const toe = 0.125 * lift
    thigh.rotation.x = upper
    shin.rotation.x = lower
    foot.rotation.x = -(upper + lower) + toe
    const length = 0.427 * cos(upper) + 0.452 * cos(upper + lower) + 0.08 * (cos(toe) + sin(toe))
    hipY = max(hipY, length)
  }
  hip.position.set(0.013 * swing, hipY, 0.427 * sin(bend) - 0.425 * sit)
  hip.rotation.y = 0.077 * swing
  const lean =
    -0.045 - 0.126 * work - 0.104 * think - 0.157 * droop + 0.065 * rest - 0.048 * walk + 0.011 * breath
  torso.rotation.set(lean, -0.158 * swing + 0.047 * sin(phase * 0.93) * seated, 0.013 * breath)
  head.rotation.set(
    0.035 + 0.088 * work - 0.132 * droop + 0.126 * wave + 0.04 * think + 0.026 * sin(phase * 2.7),
    0.09 * swing + sin(phase * 0.88) * (0.24 - 0.162 * work) + 0.28 * wave,
    0.035 * sin(phase * 1.5) + 0.071 * think - 0.051 * droop
  )
  eyes.scale.y = 1 - 0.93 * max(0, 1 - Math.abs((phase % 3.83) - 0.063) / 0.063)
  for (const { s, arm, elbow, hand } of limbs) {
    const tap = typing * sin(phase * 16 + s * 1.55) * (0.66 + 0.34 * sin(phase * 2.1))
    const raised = s < 0 ? wave : 0,
      chin = s > 0 ? think : 0
    const transition = smooth((sit - 0.1) / 0.9)
    // Wrist targets are relative to the pelvis. The palm extends to the keys.
    const wristY =
      0.142 +
      0.181 * work +
      0.013 * tap +
      0.601 * raised +
      0.342 * chin +
      0.002 * breath +
      0.26 * work * (1 - work) // lift over the desk edge before reaching forward
    const wristZ = -0.246 - 0.308 * work * work - 0.011 * tap - 0.084 * raised - 0.046 * chin
    const dy = wristY - (0.432 * cos(lean) + 0.014 * sin(lean))
    const dz = wristZ - (0.432 * sin(lean) - 0.014 * cos(lean))
    const distance = min(0.514, Math.hypot(dy, dz))
    const shoulder =
      Math.atan2(-dz, -dy) -
      Math.acos((distance * distance + 0.263 ** 2 - 0.252 ** 2) / (2 * 0.263 * distance))
    const joint = PI - Math.acos((0.263 ** 2 + 0.252 ** 2 - distance * distance) / (2 * 0.263 * 0.252))
    const theta = blend(-0.11 - 0.39 * s * swing, shoulder, transition)
    const flex = blend(0.214 + 0.21 * walk, joint, transition)
    arm.rotation.set(theta - lean, s * (0.105 * work + 0.38 * chin), 0.066 * s * (1 - work), 'YXZ')
    elbow.rotation.x = flex
    hand.rotation.x = blend(
      0,
      1.428 + 0.054 * tap + 1.59 * raised + 1.05 * chin - theta - flex,
      transition
    )
  }
  if (state === 'slacking') {
    head.rotation.x -= 0.25 * seated
    eyes.scale.y = 0.085
  }
  return hipY
}

// A desk assignment pauses the patrol in its aisle. Follow that same
// obstacle-free path in reverse when sent back to the floor.
function deskRun(start, chair, route) {
  const approach = route(start, { x: chair.x + 2.19, z: chair.z })
  if (!approach) return null
  const points = [...approach, chair]
  let travelled = 0,
    length = 0
  const spans = points.slice(1).map((b, i) => {
    const a = points[i],
      from = length
    length += Math.hypot(a.x - b.x, a.z - b.z)
    return { a, b, from, to: length }
  })
  return function advance(forward, dt) {
    const direction = forward ? 1 : -1
    travelled = max(0, min(length, travelled + direction * dt * max(4.2, length / 3.4)))
    const { a, b, from, to } = spans.find((edge) => edge.to >= travelled) || spans.at(-1)
    const blend = to === from ? 1 : clamp((travelled - from) / (to - from))
    return {
      x: a.x + (b.x - a.x) * blend,
      z: a.z + (b.z - a.z) * blend,
      dx: (b.x - a.x) * direction,
      dy: (b.z - a.z) * direction,
      walking: travelled > 0 && travelled < length,
      stride: travelled * 4.8,
      sit: smooth(1 - (length - travelled) / 0.92),
      done: !forward && travelled === 0,
    }
  }
}
function rounds(w, state, desks, t, dt, camera, travel) {
  const { x, z } = travel || location(state, desks)
  if (travel) state = travel
  w.sit = travel?.sit || 0
  w.root.position.set(x, 0, z)
  // The manager yields to the first-person camera as it passes through
  // the same narrow aisle, avoiding a view through the inside of a head.
  w.root.visible =
    camera?.userData?.mode !== 'first' || Math.hypot(camera.position.x - x, camera.position.z - z) > 0.8
  const target = Math.atan2(-state.dx, -state.dy) * (1 - w.sit)
  const delta = target - w.root.rotation.y
  w.root.rotation.y += Math.atan2(sin(delta), cos(delta)) * (1 - Math.exp(-12 * dt))
  w.walk = blend(w.walk, state.walking ? 1 : 0, 1 - Math.exp(-13 * dt))
  w.stride = state.stride
  const y = pose(w, t, dt, supervisor.state)
  const { head, limbs } = w.rig
  const lift = state.checking ? 0.23 + sin(t * 3.6) * 0.05 : 0
  head.rotation.x -= lift
  const hand = limbs[1]
  hand.arm.rotation.set(0.32 + lift, 0.11, 0.05)
  hand.elbow.rotation.x = 1.27
  hand.hand.rotation.x = -1.82 - 2 * lift
  return y
}

export function createPeople(scene, world, patrol) {
  const team = new THREE.Group()
  team.name = 'Office staff'
  scene.add(team)
  const workers = new Map()
  const aisle = createRoutes(world.colliders || [])
  const projected = new THREE.Vector3()
  const labels = []
  const goldBand = crownGeometry()
  const wristBand = new THREE.TorusGeometry(0.076, 0.022, 6, 14)
  const links = new THREE.TorusGeometry(0.031, 0.009, 5, 10)
  const steel = new THREE.MeshStandardMaterial({
    color: 0xd2eaff,
    flatShading: true,
    roughness: 0.31,
    metalness: 0.4,
  })
  const left = new THREE.Vector3(),
    right = new THREE.Vector3()
  function cuffs(w, show) {
    if (!w.bands && !show) return
    if (!w.bands) {
      const group = new THREE.Group()
      group.name = 'Wrist cuffs'
      for (let i = 0; i < 8; i++) {
        const ring = new THREE.Mesh(i < 2 ? wristBand : links, steel)
        group.add(ring)
      }
      w.root.add(group)
      w.bands = group
    }
    w.bands.visible = show
    if (!show) return
    const rings = w.bands.children
    for (const [i, limb] of w.rig.limbs.entries()) {
      const { arm, hand, elbow, s } = limb
      arm.rotation.set(0.12, 0.62 * s, -0.06 * s, 'YXZ')
      elbow.rotation.x = 1.5
      hand.rotation.x = -0.12
      hand.localToWorld(rings[i].position.set(0, 0, 0))
      w.root.worldToLocal(rings[i].position)
      rings[i].rotation.set(0, 0.62 * s, 0)
    }
    left.copy(rings[0].position)
    right.copy(rings[1].position)
    for (let i = 0; i < 6; i++) {
      const ring = rings[i + 2],
        u = (i + 1) / 7
      ring.position.lerpVectors(left, right, u)
      ring.position.y -= 0.13 * Math.sin(Math.PI * u)
      ring.rotation.x = i % 2 ? 0.78 : -0.78
    }
  }
  const enamel = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    toneMapped: false,
  })
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.87,
    flatShading: true,
  })
  function addCrown(rig, look) {
    const crown = new THREE.Mesh(goldBand, enamel)
    crown.name = 'Activity crown'
    crown.position.y = look === 1 ? 0.52 : look === 3 || look === 5 ? 0.46 : 0.398
    rig.head.add(crown)
    return crown
  }

  // Photograph a neutral copy of the same figure, even for speakers on other
  // floors. Never move a live worker or read the office framebuffer.
  let studio
  function portrait(renderer, { look, color, crowned }) {
    if (disposed || renderer.getContext().isContextLost()) return null
    studio ??= portraitStudio()
    const rig = model(look, color, material)
    const crown = crowned ? addCrown(rig, look) : null
    try {
      return studio.take(renderer, rig.mesh, color, crown)
    } finally {
      rig.mesh.geometry.dispose()
      rig.mesh.skeleton.dispose()
    }
  }
  const shadowGeometry = new THREE.CircleGeometry(0.31, 16)
  const shadowMaterial = new THREE.MeshBasicMaterial({
    color: 0x291a32,
    transparent: true,
    opacity: 0.21,
    depthWrite: false,
  })
  const pointer = new THREE.Mesh(
    new THREE.RingGeometry(0.48, 0.52, 36),
    new THREE.MeshBasicMaterial({ color: 0x6bffca, toneMapped: false })
  )
  pointer.rotation.x = -PI / 2
  pointer.visible = false
  pointer.raycast = () => {}
  team.add(pointer)
  let initialized = false,
    priorFloor = null,
    disposed = false
  function add(a, seat, born) {
    const desk = world.desks[seat]
    const root = new THREE.Group()
    const isManager = a === supervisor
    if (isManager) root.userData.manager = true
    else root.userData.seat = seat
    root.name = isManager ? 'Ellis' : 'Desk ' + (seat + 1)
    const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial)
    shadow.rotation.x = -PI / 2
    shadow.position.y = 0.022
    shadow.scale.y = 0.73
    shadow.raycast = () => {}
    const label = makeLabel()
    const rig = model(a.look, a.color, material, false, isManager)
    root.add(rig.mesh, shadow)
    if (label) root.add(label.label)
    team.add(root)
    const w = {
      root,
      rig,
      label,
      seat,
      desk,
      born,
      look: a.look,
      color: a.color,
      offset: seat * 1.312,
      sit: !isManager && born === null ? 1 : 0,
      walk: 0,
      stride: 0,
      motion: {},
    }
    workers.set(a.key, w)
    return w
  }
  function remove(w) {
    if (w.desk?.chair) w.desk.chair.position.z = 0.94
    w.rig.mesh.geometry.dispose()
    w.rig.mesh.skeleton.dispose()
    w.label?.dispose()
    team.remove(w.root)
  }
  function update(t, dt, agents, selectedKey, camera, guest, order = {}, pauseEllis = false) {
    if (disposed) return
    const floor = agents.length ? agents[0].room + '/' + Math.floor(agents[0].seat / 20) : null
    const sameFloor = initialized && (priorFloor === null || priorFloor === floor)
    const staff = agents.filter((a) => !a.dismissed)
    if (patrol && !order.dismissed) staff.push(supervisor)
    const roster = new Map(staff.map((a) => [a.key, a]))
    const changed = new Set()
    // Free prior assignments before making swaps, so a moved chair can never
    // inherit another worker's offset.
    for (const [key, w] of workers) {
      if (w.root.userData.manager && !order.dismissed) continue
      const a = roster.get(key)
      if (!a || a.seat % 20 !== w.seat || a.look !== w.look || a.color !== w.color) {
        changed.add(key)
        remove(w)
        workers.delete(key)
      }
    }
    pointer.visible = false
    labels.length = 0
    for (const a of staff) {
      const isManager = a === supervisor
      const seat = isManager ? -1 : a.seat % 20
      if (!isManager && !world.desks[seat]) continue
      let w = workers.get(a.key)
      if (!w) {
        const arrival =
          (sameFloor || a.state === 'starting') && !changed.has(a.key) && !settled.has(a.state)
        w = add(a, seat, arrival ? t : null)
      }
      const selected = a.key === selectedKey
      const visiting = guest?.key === a.key
      if (visiting) {
        w.born = null
        w.root.position.set(guest.x, 0, guest.z)
        w.root.rotation.y = guest.yaw
        w.root.visible =
          camera?.userData?.mode !== 'first' ||
          Math.hypot(camera.position.x - guest.x, camera.position.z - guest.z) > 0.76
        w.sit = guest.sit
        w.walk = guest.walk
        w.stride = guest.stride
        if (w.desk.chair) w.desk.chair.position.z = 0.94
        w.visiting = true
      } else if (!isManager) {
        if (w.visiting) {
          w.visiting = false
          w.root.visible = true
          w.sit = 1
          w.walk = 0
        }
        route(w, t)
      }
      const cuffed = isManager ? !!order.cuffed : !!a.cuffed
      const state = a.slacking ? 'slacking' : cuffed ? 'cuffed' : a.state
      let travel
      if (isManager) {
        if (order.atDesk && !w.commute && world.privateDesks)
          w.commute = deskRun(location(patrol.state, world.desks), world.privateDesks.ellis.chair, aisle)
        travel = w.commute?.(!!order.atDesk, pauseEllis ? 0 : dt)
        if (travel?.done) w.commute = null
      }
      const y = isManager
        ? rounds(w, patrol.state, world.desks, t, dt, camera, travel)
        : pose(w, t, dt, state)
      cuffs(w, cuffed)
      const crowned = a.crowned === true
      if (crowned && !w.crown) {
        w.crown = addCrown(w.rig, w.look)
      }
      if (w.crown) w.crown.visible = crowned
      if (w.label) {
        const { label, paint } = w.label
        const d = camera?.isPerspectiveCamera ? camera.position.distanceTo(w.root.position) : Infinity
        const mode = camera?.userData?.mode
        const firstPerson = mode ? mode === 'first' : d < 30
        const compact = !selected && !firstPerson
        label.visible =
          !camera?.userData?.photo &&
          mode !== 'focus' &&
          w.root.visible &&
          (d < 6.6 || !firstPerson) &&
          !(isManager && w.sit > 0.75 && compact)
        if (label.visible) {
          let width = selected ? 2.98 : 2.78
          // In management view, put the label just above the farther of the
          // worker and display. This keeps monitor faces clear as the camera orbits.
          const back =
            !isManager && !visiting && !firstPerson && camera && w.born === null
              ? smooth(-camera.matrixWorld.elements[6] * 4)
              : 0
          label.position.set(0, y + (crowned ? 1.47 : 1.09), -1.09 * back)
          if (firstPerson) {
            // Perspective labels occupy at most a quarter of the view height
            // in width. Hide farther labels when two project onto one another.
            projected.copy(w.root.position).add(label.position).applyMatrix4(camera.matrixWorldInverse)
            const depth = -projected.z
            const h = camera.projectionMatrix.elements[5]
            width = min(width, (depth * (selected ? 0.46 : 0.384)) / h)
            label.visible = depth > 0.1
            if (!label.visible) continue
            projected.applyMatrix4(camera.projectionMatrix)
            const rect = w.label
            rect.x = projected.x
            rect.hw = (width * h) / (2 * depth * camera.aspect) + 0.01
            rect.hh = (width * h * 120) / (2 * depth * 384) + 0.01
            rect.y = projected.y + rect.hh
            rect.distance = selected ? 0 : d
            labels.push(rect)
          }
          const caption =
            isManager && compact
              ? cuffed
                ? '⛓ Ellis'
                : 'Ellis'
              : compact && a.slacking
                ? 'Zzz · ' + a.name
                : compact && a.cuffed
                  ? '⛓ ' + a.name
                  : a.name
          paint(caption, state, selected, compact)
          label.scale.set(width, (width * (compact ? 94 : 120)) / 384, 1)
        }
      }
      if (selected && w.born !== null && !camera?.userData?.photo) {
        pointer.position.set(w.root.position.x, 0.031, w.root.position.z)
        pointer.visible = true
      }
    }
    labels.sort((a, b) => a.distance - b.distance)
    for (let i = 1; i < labels.length; i++) {
      const a = labels[i]
      for (let j = 0; j < i; j++) {
        const b = labels[j]
        if (b.label.visible && Math.abs(a.x - b.x) < a.hw + b.hw && Math.abs(a.y - b.y) < a.hh + b.hh) {
          a.label.visible = false
          break
        }
      }
    }
    priorFloor = floor
    initialized = true
  }
  // Use the upper sleeve of the live rig, including its arrival walk. Poses
  // are rebuilt each tick so a one-shot flinch cannot change the worker state.
  function sleeve(key, point, flinch = 0, reflex = 0, targetManager = false) {
    const w = workers.get(key)
    if (!w?.root.visible || (w.root.userData.manager && !targetManager)) return false
    if (flinch > 0) {
      const { torso, head, eyes, limbs } = w.rig
      torso.rotation.x -= [0.22, 0.29, -0.12, 0.13, -0.15][reflex] * flinch
      torso.rotation.z += [0.14, -0.08, 0.21, -0.24, 0.19][reflex] * flinch
      head.rotation.x += [0.24, 0.09, -0.31, -0.17, 0.32][reflex] * flinch
      head.rotation.y += [0.05, -0.4, 0.17, 0.44, -0.34][reflex] * flinch
      eyes.scale.y *= 1 - 0.95 * flinch
      for (const limb of limbs) {
        const reach = (limb.s < 0 ? [0.4, 0.9, 0.12, 0.54, 0.76] : [0.4, 0.14, 0.6, 0.82, 0.27])[reflex]
        limb.arm.rotation.z += reach * limb.s * flinch
      }
    }
    if (flinch > 0 && w.bands?.visible) cuffs(w, true)
    w.rig.limbs[1].arm.localToWorld(point.set(0.052, -0.013, 0.055))
    return true
  }
  // Project the animated head bone so a reply follows a walking worker,
  // including the turn to sit down. Leave clearance for the activity crown.
  function headPosition(key, camera) {
    const w = workers.get(key)
    if (!w?.root.visible) return null
    const top = w.crown?.visible ? w.crown.position.y + 0.34 : 0.54
    projected.set(0, top, 0)
    w.rig.head.localToWorld(projected).project(camera)
    if (Math.abs(projected.z) > 1) return null
    return {
      x: ((1 + projected.x) * camera.userData.viewportWidth) / 2,
      y: ((1 - projected.y) * camera.userData.viewportHeight) / 2,
    }
  }
  function hideCoveredLabels(boxes, camera) {
    const { viewportWidth: width, viewportHeight: height, mode, photo } = camera.userData
    if (photo || mode === 'focus') return
    // A foreground nameplate should not cut through the moving manager.
    const top = mode === 'iso' ? headPosition(supervisor.key, camera) : null
    let managerBox
    if (top) {
      workers.get(supervisor.key).root.getWorldPosition(projected).project(camera)
      const h = ((1 - projected.y) * height) / 2 - top.y
      managerBox = [{ x: top.x - 0.26 * h, y: top.y, w: 0.52 * h, h }]
    }
    if (!boxes.length && !managerBox) return
    for (const w of workers.values()) {
      const label = w.label?.label
      if (!label?.visible) continue
      label.getWorldPosition(projected).applyMatrix4(camera.matrixWorldInverse)
      if (projected.z >= 0) continue
      const scale = (height * camera.projectionMatrix.elements[5]) / (-2 * projected.z)
      projected.applyMatrix4(camera.projectionMatrix)
      const x = ((1 + projected.x) * width) / 2
      const y = ((1 - projected.y) * height) / 2
      const sw = label.scale.x * scale,
        sh = label.scale.y * scale
      if (
        covered(boxes, x - sw / 2, y - sh, sw, sh, 4) ||
        (managerBox && !w.root.userData.manager && covered(managerBox, x - sw / 2, y - sh, sw, sh))
      )
        label.visible = false
    }
  }
  function dispose() {
    if (disposed) return
    disposed = true
    for (const w of workers.values()) remove(w)
    workers.clear()
    shadowGeometry.dispose()
    shadowMaterial.dispose()
    studio?.dispose()
    goldBand.dispose()
    wristBand.dispose()
    links.dispose()
    steel.dispose()
    enamel.dispose()
    pointer.geometry.dispose()
    pointer.material.dispose()
    material.dispose()
    scene.remove(team)
  }
  function managerGrip(wind, cast, point) {
    const w = workers.get(supervisor.key)
    if (!w || !patrol.state.checking) return false
    const { arm, elbow, hand } = w.rig.limbs[0]
    arm.rotation.set(0.32 + 1.12 * cast + 0.36 * wind, -0.28, -0.24 - 0.92 * wind)
    elbow.rotation.x = 1.22 + 0.61 * wind - 0.92 * cast
    hand.rotation.x = 0
    hand.localToWorld(point.set(0, -0.055, 0))
    return w.root.rotation.y
  }
  function guestLocation(key) {
    const worker = workers.get(key)
    if (!worker?.root.visible) return null
    const { x, z } = worker.root.position
    return { x, z }
  }
  return {
    update,
    sleeve,
    headPosition,
    hideCoveredLabels,
    portrait,
    dispose,
    arriving: (key) => workers.get(key)?.born != null,
    guestLocation,
    commuting: () => !!workers.get(supervisor.key)?.commute,
    managerLocation: () => {
      const w = workers.get(supervisor.key)
      if (!w) return null
      const { x, z } = w.root.position
      return { x, z, sit: w.sit }
    },
    managerGrip,
  }
}

// One small offscreen target per 3D view. The UI caches the resulting images
// by appearance, so a message or animation frame doesn't trigger a new render.
function portraitStudio() {
  const size = 144
  const target = new THREE.WebGLRenderTarget(size, size, {
    colorSpace: THREE.SRGBColorSpace,
  })
  const camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 5)
  const set = new THREE.Scene()
  const key = new THREE.DirectionalLight(0xffe4cc, 2.12)
  key.position.set(-2, 4, -4)
  const fill = new THREE.DirectionalLight(0xd5edff, 0.78)
  fill.position.set(4, 1, -2)
  set.add(key, fill, new THREE.HemisphereLight(0xfff5ec, 0xd6daee, 1.71))
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const pixels = new Uint8Array(size * size * 4)
  const image = ctx.createImageData(size, size)
  function take(renderer, mesh, color, crown) {
    // Fit the bun, headphones or crown and keep the shirt collar in frame.
    if (!crown) mesh.geometry.computeBoundingBox()
    const top = crown ? crown.position.y + 0.85 : mesh.geometry.boundingBox.max.y + 0.045
    const bottom = 0.26
    const mid = (top + bottom) / 2
    camera.zoom = 1 / (top - bottom)
    camera.updateProjectionMatrix()
    camera.position.set(0.78, mid + 0.22, -2)
    camera.lookAt(0, mid, 0)
    set.background = new THREE.Color(0x192338).lerp(new THREE.Color(color), 0.14)
    const previous = renderer.getRenderTarget()
    set.add(mesh)
    try {
      renderer.setRenderTarget(target)
      renderer.render(set, camera)
      renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
    } finally {
      renderer.setRenderTarget(previous)
      set.remove(mesh)
    }
    // WebGL rows start at the bottom. Canvas rows start at the top.
    const stride = size * 4
    for (let y = 0; y < size; y++)
      image.data.set(pixels.subarray(y * stride, (y + 1) * stride), (size - 1 - y) * stride)
    ctx.putImageData(image, 0, 0)
    return canvas.toDataURL('image/webp', 0.94)
  }
  return { take, dispose: () => target.dispose() }
}
