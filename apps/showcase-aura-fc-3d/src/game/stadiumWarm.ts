/**
 * A moving skin alternates current and previous palette textures. Repeated
 * zero-time draws can share just one texture for an unchanged pose. Submit
 * two distinct animation frames while the wide stadium camera is active.
 * The match clock is held independently by boot or the venue card.
 */
export async function warmStadiumMotion(
  app: { stepAsync(dt: number): Promise<void> },
  covered: () => boolean
): Promise<void> {
  for (let pose = 0; pose < 2 && covered(); pose++) {
    await app.stepAsync(1 / 30);
  }
}
