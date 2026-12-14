// Constructor-state comparisons, using actual r187 addon instances and the
// migration expression emitted against the public Aura API. GPU image error
// is a separate, hardware-bound measurement.
const post = async (addon, name, file = name) => (await addon(`postprocessing/${file}.js`))[name];
const byte = (flag) => Number(flag);
const input = () => new Uint8Array([76, 128, 190, 96]);
const animate = (pass) => {
  const result = [];
  for (const dt of [0, 1 / 60, 0.125]) {
    pass.render({ setRenderTarget() {}, render() {} }, {}, { texture: {} }, dt);
    result.push(pass.uniforms.time.value);
  }
  return result;
};
const filmCases = [[], [0, true], [0.37, false], [1, true]];
const bloomCases = [[], [0.4, 7, 1], [1.35, 13, 2], [0, 25, 6]];

const inlineCases = [["tDiffuse", 0.7, [1.2, 0.3, 0.7]], ["colorTexture", 0, [1, 0, 1]], ["sceneImage", -0.25, [0.8, 1, 0.2]]];
const inlineShader = (sampler, amount, tint) => ({
  uniforms: { [sampler]: { value: null }, amount: { value: amount }, tint: { value: tint } },
  vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `varying vec2 vUv; uniform sampler2D ${sampler}; uniform float amount; uniform vec3 tint;
    void main() { vec4 c = texture2D(${sampler}, vUv); gl_FragColor = vec4(c.rgb * tint + vec3(amount), c.a); }`
});
// Compare the actual fragment computation after normalizing the two APIs' built-in names.
const fragmentCode = (source, sampler) => Array.from(source.slice(source.indexOf("void main"))
  .replaceAll(sampler, "inputMap").replaceAll("texture2D", "texture")
  .replaceAll("vUv", "v_uv").replaceAll("gl_FragColor", "outColor").replace(/\s/g, ""), (s) => s.charCodeAt(0));

export const portCases = {
  ShaderPass: {
    three: async ({ addon }) => {
      const Shader = await post(addon, "ShaderPass");
      return inlineCases.flatMap(([sampler, amount, tint]) => {
        const pass = new Shader(inlineShader(sampler, amount, tint), sampler);
        const texture = {};
        pass.render({ setRenderTarget() {}, render() {} }, {}, { texture });
        const values = [byte(pass.uniforms[sampler].value === texture), pass.uniforms.amount.value, ...pass.uniforms.tint.value,
          ...fragmentCode(pass.material.fragmentShader, sampler)];
        pass.dispose();
        return values;
      });
    },
    aura: ({ emit }) => inlineCases.flatMap(([sampler, amount, tint]) => {
      const literal = JSON.stringify(inlineShader(sampler, amount, tint));
      const pass = emit("ShaderPass", sampler === "tDiffuse" ? literal : `${literal}, "${sampler}"`);
      return [byte(pass.fragment.glsl.includes("texture(u_color,")), pass.uniforms.amount, ...pass.uniforms.tint,
        ...fragmentCode(pass.fragment.glsl, "u_color")];
    })
  },
  ClearMaskPass: {
    three: async ({ addon }) => {
      const Clear = await post(addon, "ClearMaskPass", "MaskPass");
      const pass = new Clear();
      const states = [byte(pass.needsSwap)];
      for (const initial of [false, true]) {
        let masked = initial;
        pass.render({ state: { buffers: { stencil: { setLocked() {}, setTest(value) { masked = value; } } } } });
        states.push(byte(masked));
      }
      return states;
    },
    aura: ({ emit, engine }) => {
      const texture = engine.texture.data({ width: 1, height: 1, data: input() });
      const clear = emit("ClearMaskPass", "").toJSON();
      const states = [byte(clear.effect !== "clear-mask")];
      for (const chain of [[clear], [engine.effects.mask({ texture }).toJSON(), clear]]) {
        let masked = false;
        for (const node of chain) {
          if (node.effect === "mask") masked = true;
          if (node.effect === "clear-mask") masked = false;
        }
        states.push(byte(masked));
      }
      texture.dispose();
      return states;
    }
  },
  DotScreenPass: {
    three: async ({ addon, THREE }) => {
      const Dots = await post(addon, "DotScreenPass");
      return [[], [new THREE.Vector2(32, -16), -0.2, 0.75], [new THREE.Vector2(1, 9), 0, 2]].flatMap((args) => {
        const pass = new Dots(...args);
        const u = pass.uniforms;
        const data = [...u.center.value.toArray(), u.angle.value, u.scale.value];
        pass.dispose();
        return data;
      });
    },
    aura: ({ emit }) => ["", "new THREE.Vector2(32, -16), -0.2, 0.75", "point, 0, 2"].flatMap((args) => {
      const u = emit("DotScreenPass", args, { point: { x: 1, y: 9 } }).uniforms;
      return [...u.u_origin, u.u_radians, u.u_frequency];
    })
  },
  FilmPass: {
    three: async ({ addon }) => {
      const Film = await post(addon, "FilmPass");
      return filmCases.flatMap((args) => {
        const pass = new Film(...args);
        const data = [pass.uniforms.intensity.value, byte(pass.uniforms.grayscale.value), ...animate(pass)];
        pass.dispose();
        return data;
      });
    },
    aura: ({ emit }) => filmCases.flatMap((args) => {
      const pass = emit("FilmPass", args.join(", "));
      if (!pass.fragment.glsl.includes("u_time")) throw new Error("Missing frame-clock input");
      return [pass.uniforms.u_gain, pass.uniforms.u_mono, 0, 1 / 60, 1 / 60 + 0.125];
    })
  },
  LUTPass: {
    three: async ({ THREE, addon }) => {
      const LUT = await post(addon, "LUTPass");
      return [2, 4, 8].flatMap((size, i) => {
        const lut = new THREE.Data3DTexture(new Uint8Array(size ** 3 * 4), size, size, size);
        const pass = new LUT(i ? { lut, intensity: i === 1 ? 0 : 0.625 } : { lut });
        const values = [byte(pass.lut === lut), pass.uniforms.lutSize.value, pass.intensity];
        pass.dispose();
        lut.dispose();
        return values;
      });
    },
    aura: ({ emit, engine }) => [2, 4, 8].flatMap((size, i) => {
      const lut = engine.texture.data3d({ width: size, height: size, depth: size, data: new Uint8Array(size ** 3 * 4) });
      const pass = emit("LUTPass", ["{ lut }", "{ lut: volume, intensity: 0 }", "{ intensity: .625, lut }"][i], { lut, volume: lut });
      const values = [byte(pass.textures.u_table === lut), pass.textures.u_table.texture.width, pass.uniforms.u_mix];
      lut.dispose();
      return values;
    })
  },
  TexturePass: {
    three: async ({ THREE, addon }) => {
      const Overlay = await post(addon, "TexturePass");
      return [undefined, 0, 0.4, 1].flatMap((opacity) => {
        const tex = new THREE.DataTexture(input(), 1, 1);
        const pass = new Overlay(tex, opacity);
        pass.render({ autoClear: true, setRenderTarget() {}, render() {} }, {}, {});
        const sample = [byte(pass.uniforms.tDiffuse.value === tex), pass.uniforms.opacity.value, byte(pass.material.transparent)];
        pass.dispose();
        tex.dispose();
        return sample;
      });
    },
    aura: ({ emit, engine }) => ["img", "img, 0", "img, 0.4", "img, 1"].flatMap((args) => {
      const img = engine.texture.data({ width: 1, height: 1, data: input() });
      const pass = emit("TexturePass", args, { img });
      const sample = [byte(pass.textures.u_overlay === img), pass.uniforms.u_opacity, byte(pass.uniforms.u_opacity < 1)];
      img.dispose();
      return sample;
    })
  },
  SavePass: {
    three: async ({ addon }) => {
      const Save = await post(addon, "SavePass");
      const pass = new Save();
      const read = { texture: {} };
      let target;
      pass.render({ setRenderTarget(v) { target = v; }, render() {} }, {}, read);
      const result = [byte(pass.needsSwap), byte(target === pass.renderTarget), byte(pass.uniforms.tDiffuse.value === read.texture),
        ...Array.from(target.texture.name, (char) => char.charCodeAt(0))];
      pass.dispose();
      return result;
    },
    aura: ({ emit, engine }) => {
      const saved = emit("SavePass", "");
      const chain = engine.effects.chain({ passes: [saved, engine.effects.pass.copy()] });
      const first = chain.passes[0];
      return [byte(first.swap !== false), byte(first.saveAs !== undefined), byte(first.fragment.glsl.includes("texture(u_color,")),
        ...Array.from(saved.saveAs, (char) => char.charCodeAt(0))];
    }
  },
  LensflareElement: {
    three: async ({ THREE, addon }) => {
      const { LensflareElement } = await addon("objects/Lensflare.js");
      const tex = new THREE.DataTexture(input(), 1, 1);
      const result = [[], [128, 0.25], [15.5, 1]].flatMap((args) => {
        const item = new LensflareElement(tex, ...args);
        return [byte(item.texture === tex), item.size, item.distance, ...item.color.toArray()];
      });
      tex.dispose();
      return result;
    },
    aura: ({ emit, engine }) => {
      const tex = engine.texture.data({ width: 1, height: 1, data: input() });
      const elements = ["tex", "tex,128,0.25", "tex,15.5,1"].map((args) => emit("LensflareElement", args, { tex }));
      const flare = engine.lights.lensFlare({ elements }).toJSON();
      const result = flare.elements.flatMap((item) => [byte(item.texture === tex), item.size, item.distance, ...(item.color ?? [1, 1, 1])]);
      tex.dispose();
      return result;
    }
  },
  BloomPass: {
    three: async ({ addon }) => {
      const Bloom = await post(addon, "BloomPass");
      return bloomCases.flatMap((args) => {
        const pass = new Bloom(...args);
        const result = [pass.combineUniforms.strength.value, ...Bloom.blurX.toArray(), ...Bloom.blurY.toArray(),
          ...pass.convolutionUniforms.cKernel.value];
        pass.dispose();
        return result;
      });
    },
    aura: ({ emit, engine }) => bloomCases.flatMap((args) => {
      const group = emit("BloomPass", args.join(", "));
      const [x, y, add] = engine.effects.chain({ passes: [group] }).passes;
      if (x.swap !== false || y.swap !== false || y.source !== x.saveAs || add.reads.u_blurred !== y.saveAs ||
          x.fragment.glsl !== y.fragment.glsl) throw new Error("Broken convolution graph");
      const weights = [...x.fragment.glsl.matchAll(/\) \* ([0-9.e+-]+);/g)].map((m) => Number(m[1]));
      return [add.uniforms.u_gain, ...x.uniforms.u_step, ...y.uniforms.u_step, ...weights];
    })
  }
};
