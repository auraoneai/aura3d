import { expectTypeOf, it } from "vitest";
import type {
  GLTFAssetInspectionReport, GLTFRenderResourceDiagnostics,
  createGLTFRenderResourceDiagnostics, inspectGLTFAsset
} from "../../../packages/assets/src/index";
import type {
  LDrawEdge, LegacySceneImport, LoadedLegacySceneAsset, MergedLDrawObject,
  mergeLDrawObject, parseLDraw
} from "../../../packages/assets/src/importers";

it("accepts pre-draw reports and guarantees draw arrays on fresh inspections", () => {
  type StoredDiagnostics = Omit<GLTFRenderResourceDiagnostics, "textureDraws">;
  type StoredReport = Omit<GLTFAssetInspectionReport, "extensionDraws" | "renderResources"> & {
    readonly renderResources?: StoredDiagnostics;
  };
  expectTypeOf<StoredDiagnostics>().toMatchTypeOf<GLTFRenderResourceDiagnostics>();
  expectTypeOf<StoredReport>().toMatchTypeOf<GLTFAssetInspectionReport>();
  type Inspection = ReturnType<typeof inspectGLTFAsset>;
  expectTypeOf<Inspection["extensionDraws"]>().toMatchTypeOf<readonly unknown[]>();
  expectTypeOf<NonNullable<Inspection["renderResources"]>["textureDraws"]>().toMatchTypeOf<readonly unknown[]>();
  expectTypeOf<ReturnType<typeof createGLTFRenderResourceDiagnostics>["textureDraws"]>().toMatchTypeOf<readonly unknown[]>();
});

it("accepts original edge records and preserves resolved provenance on freshly parsed LDraw", () => {
  type StoredMerge = Omit<MergedLDrawObject, "lines" | "conditionalEdges" | "surfaces"> & {
    readonly lines: readonly LDrawEdge[];
    readonly conditionalEdges: readonly Required<LDrawEdge>[];
  };
  type StoredEdges = { readonly edges?: readonly LDrawEdge[] };
  expectTypeOf<StoredMerge>().toMatchTypeOf<MergedLDrawObject>();
  expectTypeOf<StoredEdges>().toMatchTypeOf<Pick<LegacySceneImport, "edges">>();
  expectTypeOf<StoredEdges>().toMatchTypeOf<Pick<LoadedLegacySceneAsset["legacyScene"], "edges">>();
  type Merged = Awaited<ReturnType<typeof mergeLDrawObject>>;
  type Parsed = Awaited<ReturnType<typeof parseLDraw>>;
  expectTypeOf<Merged["surfaces"]>().toMatchTypeOf<readonly unknown[]>();
  expectTypeOf<Merged["lines"][number]["instance"]>().toEqualTypeOf<number>();
  expectTypeOf<Merged["conditionalEdges"][number]["subfile"]>().toEqualTypeOf<string>();
  expectTypeOf<Parsed["edges"][number]["rgba"]>().toMatchTypeOf<readonly number[]>();
});
