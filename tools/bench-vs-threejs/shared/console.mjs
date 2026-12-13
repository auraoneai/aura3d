const READ_PIXELS = /^\[\.WebGL-0x[\da-f]+\]GL Driver Message \(OpenGL, Performance, GL_CLOSE_PATH_NV, High\): GPU stall due to ReadPixels(?: \(this message will no longer repeat\))?$/i;

export function isHarnessReadPixels(message) {
  return /^(warning|warn)$/.test(message.type) && message.source === "browser" && READ_PIXELS.test(message.text);
}
