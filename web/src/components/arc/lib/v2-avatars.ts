const people = [
  "emma-collins", "marcus-johnson", "jasmine-brooks", "olivia-bennett",
  "sofia-ramirez", "ryan-sullivan", "hannah-walsh", "chloe-nguyen",
  "ava-mitchell", "daniel-kim", "jordan-reyes", "mateo-alvarez",
  "tyler-hayes", "andre-williams", "nathan-cole", "diane-foster",
];

export const v2Avatars = people.map(id => `https://uiarc.dev/v2/avatars/${id}-96.webp`);

/** Use a stable person ID, full name or integer seat. Request 192 for display above 48 CSS px. */
export function v2Avatar(seed: string | number, size: 96 | 192 = 96): string {
  let index: number;
  if (typeof seed === "number") {
    index = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  } else {
    const key = seed.trim().toLowerCase().replace(/\s+/g, "-");
    index = people.indexOf(key);
    if (index < 0) {
      index = 0;
      for (const char of key) index = (Math.imul(index, 31) + char.charCodeAt(0)) >>> 0;
    }
  }
  return `https://uiarc.dev/v2/avatars/${people[index % people.length]}-${size}.webp`;
}
