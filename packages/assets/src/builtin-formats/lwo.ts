import { LWOLoader } from "../loaders/LWOLoader.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits, entry) =>
  adaptBuiltinFormat(entry, new LWOLoader(limits));
