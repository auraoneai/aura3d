interface AudioLinkSource {
  connect(destination: AudioNode): unknown;
  disconnect(destination: AudioNode): void;
}

export type AudioLink = readonly [AudioLinkSource, AudioNode];

/** Check native connect requirements before touching any borrowed edges. */
export function validateAudioFilter(filter: AudioNode, context: object): void {
  if (filter.context && filter.context !== context) {
    throw new DOMException("Audio filter belongs to a different context", "InvalidAccessError");
  }
  if (filter.numberOfInputs === 0 || filter.numberOfOutputs === 0) {
    throw new DOMException("Audio filters must have an input and output", "IndexSizeError");
  }
}

export function disconnectAudioLink([source, destination]: AudioLink): void {
  try {
    source.disconnect(destination);
  } catch {
    // An owner can independently detach an exposed or borrowed node.
  }
}

/** Install all new links before removing any of the active ones. */
export function replaceAudioLinks(previous: readonly AudioLink[], next: readonly AudioLink[]): void {
  const hasLink = (links: readonly AudioLink[], [source, destination]: AudioLink): boolean =>
    links.some(([from, to]) => from === source && to === destination);
  const added: AudioLink[] = [];
  try {
    for (const link of next) {
      if (hasLink(previous, link)) continue;
      const [source, destination] = link;
      source.connect(destination);
      added.push(link);
    }
  } catch (error) {
    for (const link of added.reverse()) disconnectAudioLink(link);
    throw error;
  }
  for (const link of previous) {
    if (!hasLink(next, link)) disconnectAudioLink(link);
  }
}
