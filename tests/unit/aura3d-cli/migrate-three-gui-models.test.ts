import { describe, expect, it, vi } from "vitest";
import { emitMigratedSource } from "../../../packages/aura3d-cli/src/migrate-three/emit.js";

const guiImport = 'import { GUI } from "three/addons/libs/lil-gui.module.min.js";';

describe("lil-gui source models", () => {
  it("writes nested literal booleans to the original model", () => {
    const { code } = emitMigratedSource(`${guiImport}
const params = { axis: { visible: false }, grid: { visible: true } };
const panel = new GUI();
const axis = panel.addFolder("Axis");
axis.add(params.axis, "visible").onChange(record);
panel.add(params.grid, "visible");
read(params);`);
    expect(code).not.toContain("lil-gui.module");
    const overlay = ({ schema, onChange }: { schema: unknown; onChange: (event: unknown) => void }) => {
      expect(schema).toEqual({
        visible: { value: "Off", options: ["Off", "On"], label: "Axis / visible" },
        a3d_control_1: { value: "On", options: ["Off", "On"], label: "visible" },
      });
      return { open: () => onChange({ key: "visible", value: "On" }) };
    };
    const record = vi.fn();
    const read = vi.fn();
    new Function("a3d_tuneOverlay", "record", "read", code.replace(/^import .*\n/, ""))(overlay, record, read);
    expect(record).toHaveBeenCalledWith(true);
    expect(read).toHaveBeenCalledWith({ axis: { visible: true }, grid: { visible: true } });
  });

  it("ports colors initialized by a simple constructor between controls", () => {
    const source = `${guiImport}
const panel = new GUI();
const params = { strength: 0.5 };
panel.add(params, "strength", 0, 1);
function Configuration() { this.tint = "#ff0000"; }
const config = new Configuration();
panel.addColor(config, "tint").onChange(record);
read(config);`;
    const { code } = emitMigratedSource(source);
    expect(code).not.toContain("lil-gui.module");
    const events = new Map<string, () => void>();
    const input = { type: "", value: "", addEventListener: (type: string, fn: () => void) => events.set(type, fn) };
    const label = { textContent: "", style: {}, append: vi.fn() };
    const element = { ownerDocument: { createElement: (tag: string) => tag === "label" ? label : input }, append: vi.fn() };
    const read = vi.fn();
    const record = vi.fn();
    new Function("a3d_tuneOverlay", "record", "read", code.replace(/^import .*\n/, ""))(
      () => ({ element, open() {} }), record, read);
    expect(input.value).toBe("#ff0000");
    input.value = "#0000ff";
    events.get("input")?.();
    expect(record).toHaveBeenCalledWith("#0000ff");
    expect(read.mock.calls[0]?.[0].tint).toBe("#0000ff");
    expect(emitMigratedSource(source.replace('"#ff0000"', "getTint()")).code).toContain("lil-gui.module");
  });
});
