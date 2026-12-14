import { describe, expect, it } from "vitest";
import { emitPort, ports } from "../../../packages/aura3d-cli/src/migrate-three/ports.audio";

describe("shared-context audio migrations", () => {
  it("binds each constructor to the same context and evaluates listener references once", () => {
    for (const name of ["Audio", "AudioListener", "PositionalAudio"]) {
      const expression = emitPort(name, name === "AudioListener" ? "" : "app.ears");
      expect(ports[name]?.extraImports).toContain("AudioContextManager");
      expect(expression).toContain("AudioContextManager.getContext()");
      if (name !== "AudioListener") expect(expression?.match(/app\.ears/g)).toHaveLength(1);
    }
    expect(emitPort("PositionalAudio", "ears")).toContain("doppler: { enabled: false }");
  });

  it("declines ambiguous argument forms without discarding source", () => {
    expect(emitPort("AudioListener", "context")).toBeNull();
    for (const name of ["Audio", "PositionalAudio"]) {
      for (const args of ["", "null", "undefined", "new THREE.AudioListener()", "ears, clip", "a[b]"]) {
        expect(emitPort(name, args)).toBeNull();
      }
    }
  });
});
