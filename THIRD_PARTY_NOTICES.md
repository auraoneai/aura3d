# Third-Party Notices

Aura3D incorporates procedural graphics algorithms and surface microstructure
techniques adapted from the following MIT-licensed open-source works.

## GLSL Studies (`gokayfem/glsl-studies`)

Procedural surface microstructure generators in
`packages/rendering/src/ProceduralMicrostructureTextures.ts` and TSL solid nodes
in `packages/engine/src/agent-api/nodes/proceduralStudies.ts` (metallic
car-paint micro-flakes, forged layered Damascus steel, galvanized zinc spangle,
concentric lathe-turned radial brushed metal, anodized titanium interference
finish, industrial powder-coat orange peel, sand-cast iron stipple, pebbled
tooled leather, asphalt aggregate, copper verdigris oxidation runoff, precious
opal play-of-color, and raindrop pond ripples) are adapted from MIT-licensed
studies in [gokayfem/glsl-studies](https://github.com/gokayfem/glsl-studies).

```text
MIT License

Copyright (c) gokayfem (glsl-studies contributors)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Upstream Mathematical Primitives Cited by `glsl-studies`

- **David Hoskins — Hash without Sine** (MIT, 2014): Hash constants and structure
  referenced in toroidal procedural noise utilities.
- **Inigo Quilez — Voronoi Edges & Smooth Distance Blends** (MIT, 2013): Nearest
  and second-nearest Voronoi cell edge distance formulation used in metallic
  platelet, zinc spangle, leather grain, and stone aggregate generators.
