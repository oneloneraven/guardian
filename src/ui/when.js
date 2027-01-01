/** @param {string} iso */
const utc = iso => new Date(iso.endsWith("Z") ? iso : `${iso}Z`);

/** @param {string} iso */
export const when = iso =>
  utc(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });

/**
 * London time as `yyyy-MM-dd HH:mm`, which is how Sweden writes it.
 * @param {string} iso
 */
export const whenShort = iso =>
  utc(iso).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/London" });
