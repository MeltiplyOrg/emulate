export function buildPermalinkForSeed(shortcode: string, productType: "FEED" | "STORY" | "REELS" = "FEED"): string {
  const surface = productType === "REELS" ? "reel" : "p";
  return `https://www.instagram.com/${surface}/${shortcode}/`;
}

export function randomSeedShortcode(seed: string): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  let output = "";
  for (let index = 0; index < 11; index += 1) {
    output += alphabet[(hash + index * 17) % alphabet.length];
  }
  return output;
}

export function seedTimestamp(input: string | undefined): string {
  if (!input) return new Date().toISOString().replace(/\.\d{3}Z$/, "+0000");
  return input.replace(/Z$/, "+0000");
}
