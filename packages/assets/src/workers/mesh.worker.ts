import { handleMeshDecodeMessage, type MeshDecodeMessage } from "../MeshDecodeProtocol.js";

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<MeshDecodeMessage>) => void;
  postMessage(reply: unknown, transfer: ArrayBuffer[]): void;
};
scope.onmessage = ({ data }) => {
  void handleMeshDecodeMessage(data, (reply, transfer) => scope.postMessage(reply, transfer));
};
